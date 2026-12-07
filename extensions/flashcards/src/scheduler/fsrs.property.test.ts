import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { localDay, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE } from './days'
import {
    constrainInterval,
    forgettingCurve,
    FSRS6_DEFAULT_WEIGHTS,
    fuzzFactor,
    isFlashcardState,
    MAXIMUM_INTERVAL_DAYS,
    MAXIMUM_STABILITY,
    MINIMUM_STABILITY,
    previewIntervals,
    RATINGS,
    schedule,
    type FlashcardState,
    type Rating,
    type SchedulerOptions,
} from './fsrs'

/**
 * Rules FSRS-6 and its scheduler keep for every state, answer and moment, not only the published
 * vectors. Fixed seed; `FLASHCARDS_FUZZ_RUNS` and `FLASHCARDS_FUZZ_SEED` hunt further or replay a
 * failure. The states come two ways: replayed from a random run of answers at random times, as a
 * person makes them, and drawn directly anywhere in the model's range, which reaches stabilities
 * near the 100-year limit that no replay of a few answers does.
 */
function fuzz(runs = 200): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const rating = fc.constantFrom<Rating>(1, 2, 3, 4)
const moment = fc.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2090, 0, 1) })
const retention = fc.integer({ min: 70, max: 99 }).map((percent) => percent / 100)
const options = fc.record({
    desiredRetention: retention,
    weights: fc.constant(FSRS6_DEFAULT_WEIGHTS),
    fuzzSeed: fc.option(fc.string({ minLength: 1, maxLength: 12 }), { nil: null }),
})

/** The wait before an answer: when it falls due, a few minutes, or any number of days. */
const wait = fc.oneof(
    fc.constant('when due' as const),
    fc.integer({ min: 0, max: 30 * MS_PER_MINUTE }),
    // Seven hours on top of whole days, so the time of day drifts from one answer to the next.
    fc.integer({ min: 0, max: 800 }).map((days) => days * MS_PER_DAY + 7 * MS_PER_HOUR),
)

/** A state reached by answering a new Flashcard `answers` times, and the moment after the last. */
const replayed = fc
    .record({ start: moment, answers: fc.array(fc.record({ wait, rating }), { minLength: 1, maxLength: 25 }), options })
    .map(({ start, answers, options }) => {
        let now = start
        let state: FlashcardState | null = null
        for (const answer of answers) {
            if (state !== null) now = answer.wait === 'when due' ? Math.max(now, state.due) : now + answer.wait
            state = schedule(state, answer.rating, now, options)
        }
        return { state: state!, now, options }
    })

/** A state drawn directly from the model's range, reviewed again 0 to 2000 days later. */
const drawn = fc
    .record({
        phase: fc.constantFrom('learning' as const, 'review' as const, 'relearning' as const),
        stability: fc.double({ min: MINIMUM_STABILITY, max: MAXIMUM_STABILITY, noNaN: true }),
        difficulty: fc.double({ min: 1, max: 10, noNaN: true }),
        lastReview: moment,
        step: fc.integer({ min: 0, max: 1 }),
        reps: fc.integer({ min: 1, max: 200 }),
        lapses: fc.integer({ min: 0, max: 30 }),
        later: fc.integer({ min: 0, max: 2000 * MS_PER_DAY }),
        options,
    })
    .map(({ later, options, ...rest }) => {
        const state: FlashcardState = { v: 1, ...rest, step: rest.phase === 'learning' ? rest.step : 0, due: rest.lastReview + 10 * MS_PER_MINUTE }
        return { state, now: rest.lastReview + later, options }
    })

const anyState = fc.oneof(replayed, drawn)

describe('the forgetting curve', () => {
    it('gives exactly 90% recall after S days, and 100% at once, for any S and any trainable decay', () => {
        fc.assert(
            fc.property(fc.double({ min: MINIMUM_STABILITY, max: MAXIMUM_STABILITY, noNaN: true }), fc.double({ min: 0.1, max: 0.8, noNaN: true }), (s, decay) => {
                const w = FSRS6_DEFAULT_WEIGHTS.map((value, i) => (i === 20 ? decay : value))
                expect(Math.abs(forgettingCurve(s, s, w) - 0.9)).toBeLessThan(1e-9)
                expect(forgettingCurve(0, s, w)).toBe(1)
            }),
            fuzz(),
        )
    })
})

describe('after any answer', () => {
    it('the state is one the model wrote: D in 1..10, S in [0.001, 36500], nothing NaN', () => {
        fc.assert(
            fc.property(anyState, rating, ({ state, now, options }, answer) => {
                const next = schedule(state, answer, now, options)
                expect(isFlashcardState(next)).toBe(true)
                expect(next.difficulty).toBeGreaterThanOrEqual(1)
                expect(next.difficulty).toBeLessThanOrEqual(10)
                expect(next.stability).toBeGreaterThanOrEqual(MINIMUM_STABILITY)
                expect(next.stability).toBeLessThanOrEqual(MAXIMUM_STABILITY)
            }),
            fuzz(),
        )
    })

    it('reads back the same from JSON, as it is stored and synced', () => {
        fc.assert(
            fc.property(anyState, rating, ({ state, now, options }, answer) => {
                const next = schedule(state, answer, now, options)
                const copy: unknown = JSON.parse(JSON.stringify(next))
                expect(copy).toStrictEqual(next)
                expect(isFlashcardState(copy)).toBe(true)
            }),
            fuzz(),
        )
    })

    it('is the same on every device: one Flashcard, moment, answer and seed give one state', () => {
        fc.assert(
            fc.property(anyState, rating, ({ state, now, options }, answer) => {
                const seeded = { ...options, fuzzSeed: options.fuzzSeed ?? 'flashcard-garden' }
                expect(schedule(state, answer, now, seeded)).toStrictEqual(schedule(structuredClone(state), answer, now, { ...seeded }))
            }),
            fuzz(),
        )
    })
})

describe('stability', () => {
    it('never falls after a pass in review', () => {
        const inReview = anyState.filter(({ state }) => state.phase === 'review')
        fc.assert(
            fc.property(inReview, fc.constantFrom<Rating>(2, 3, 4), ({ state, now, options }, pass) => {
                expect(schedule(state, pass, now, options).stability).toBeGreaterThanOrEqual(state.stability)
            }),
            fuzz(),
        )
    })

    it('never rises after Again, in any phase, with the default weights', () => {
        fc.assert(
            fc.property(anyState, ({ state, now, options }) => {
                expect(schedule(state, 1, now, options).stability).toBeLessThanOrEqual(state.stability)
            }),
            fuzz(),
        )
    })
})

describe('the four buttons', () => {
    /** Whole days to the due day of each answer that goes to review. */
    function reviewDays(state: FlashcardState, now: number, options: SchedulerOptions): Array<[Rating, number]> {
        return RATINGS.map((answer) => [answer, schedule(state, answer, now, options)] as const)
            .filter(([, next]) => next.phase === 'review')
            .map(([answer, next]) => [answer, localDay(next.due) - localDay(now)])
    }

    it('never put the Flashcard away for less time after an easier answer: Again ≤ Hard ≤ Good ≤ Easy', () => {
        fc.assert(
            fc.property(anyState, ({ state, now, options }) => {
                for (const chosen of [options, { ...options, fuzzSeed: null }]) {
                    const spans = previewIntervals(state, now, chosen)
                    expect(spans[1]).toBeLessThanOrEqual(spans[2])
                    expect(spans[2]).toBeLessThanOrEqual(spans[3])
                    expect(spans[3]).toBeLessThanOrEqual(spans[4])
                }
            }),
            fuzz(),
        )
    })

    it('give each answer that goes to review at least a day more than the one before, after fuzz too', () => {
        fc.assert(
            fc.property(anyState, ({ state, now, options }) => {
                const days = reviewDays(state, now, options).map(([, d]) => d)
                for (let i = 1; i < days.length; i++) expect(days[i]).toBeGreaterThanOrEqual(Math.min(days[i - 1] + 1, MAXIMUM_INTERVAL_DAYS))
            }),
            fuzz(),
        )
    })

    it('give every interval in review from 1 day to 100 years, and every step a moment after now', () => {
        fc.assert(
            fc.property(anyState, ({ state, now, options }) => {
                for (const [, d] of reviewDays(state, now, options)) {
                    expect(d).toBeGreaterThanOrEqual(1)
                    expect(d).toBeLessThanOrEqual(MAXIMUM_INTERVAL_DAYS)
                }
                for (const answer of RATINGS) expect(schedule(state, answer, now, options).due).toBeGreaterThan(now)
            }),
            fuzz(),
        )
    })

    it('say what the answer then does: the label’s span is the step’s delay, or the days to the due day', () => {
        fc.assert(
            fc.property(anyState, ({ state, now, options }) => {
                const spans = previewIntervals(state, now, options)
                for (const answer of RATINGS) {
                    const next = schedule(state, answer, now, options)
                    const span = next.phase === 'review' ? (localDay(next.due) - localDay(now)) * MS_PER_DAY : next.due - now
                    expect(spans[answer]).toBe(span)
                }
            }),
            fuzz(),
        )
    })
})

describe('the phases', () => {
    it('only Again takes a Flashcard out of review, into relearning with one more lapse; Easy always goes to review', () => {
        fc.assert(
            fc.property(anyState, rating, ({ state, now, options }, answer) => {
                const next = schedule(state, answer, now, options)
                if (answer === 4) expect(next.phase).toBe('review')
                if (state.phase !== 'review') {
                    expect(next.lapses).toBe(state.lapses)
                    return
                }
                expect(next.phase).toBe(answer === 1 ? 'relearning' : 'review')
                expect(next.lapses).toBe(state.lapses + (answer === 1 ? 1 : 0))
            }),
            fuzz(),
        )
    })
})

describe('fuzz', () => {
    const days = fc.integer({ min: 1, max: MAXIMUM_INTERVAL_DAYS })
    const draw = fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true })

    it('moves an interval by at most 15% and a day and a half, and leaves one under 2.5 days alone', () => {
        fc.assert(
            fc.property(days, draw, (d, u) => {
                const fuzzed = constrainInterval(d, u, 1, MAXIMUM_INTERVAL_DAYS)
                expect(Number.isInteger(fuzzed)).toBe(true)
                expect(Math.abs(fuzzed - d)).toBeLessThanOrEqual(1.5 + 0.15 * d)
                if (d < 2.5) expect(fuzzed).toBe(d)
            }),
            fuzz(),
        )
    })

    it('draws a longer interval for a larger draw, within the minimum and maximum it is given', () => {
        fc.assert(
            fc.property(days, draw, draw, fc.integer({ min: 1, max: 400 }), (d, u, v, minimum) => {
                const [low, high] = u <= v ? [u, v] : [v, u]
                const lower = constrainInterval(d, low, minimum, MAXIMUM_INTERVAL_DAYS)
                expect(lower).toBeLessThanOrEqual(constrainInterval(d, high, minimum, MAXIMUM_INTERVAL_DAYS))
                expect(lower).toBeGreaterThanOrEqual(minimum)
                expect(constrainInterval(d, high, minimum, MAXIMUM_INTERVAL_DAYS)).toBeLessThanOrEqual(MAXIMUM_INTERVAL_DAYS)
            }),
            fuzz(),
        )
    })

    it('draws one number for one seed, in [0, 1)', () => {
        fc.assert(
            fc.property(fc.string(), (seed) => {
                const u = fuzzFactor(seed)
                expect(fuzzFactor(`${seed}`)).toBe(u)
                expect(u).toBeGreaterThanOrEqual(0)
                expect(u).toBeLessThan(1)
            }),
            fuzz(),
        )
    })
})
