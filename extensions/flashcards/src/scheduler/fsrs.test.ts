import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { localDay, MS_PER_DAY, MS_PER_MINUTE } from './days'
import {
    constrainInterval,
    DEFAULT_OPTIONS,
    forgettingCurve,
    formatInterval,
    FSRS6_DEFAULT_WEIGHTS,
    fuzzFactor,
    initialDifficulty,
    isDue,
    isFlashcardState,
    MAXIMUM_INTERVAL_DAYS,
    newFlashcardState,
    nextDifficulty,
    nextIntervalDays,
    nextMemory,
    previewIntervals,
    retrievability,
    schedule,
    shortTermStability,
    stabilityAfterLapse,
    stabilityAfterSuccess,
    type FlashcardState,
    type Rating,
    type SchedulerOptions,
} from './fsrs'

/**
 * FSRS-6 checked against the published test vectors of ts-fsrs, py-fsrs and fsrs-rs, as collected
 * in the research for this extension (numbered V1 to V7 there and here). The vectors assume the
 * default weights, desired retention 0.9, learning steps 1 and 10 minutes, a relearning step of 10
 * minutes and no fuzz.
 *
 * The times are local, at half past noon, so a 10-minute learning step never crosses midnight and
 * the day counts are those of the vectors in any time zone the runner has.
 */

const noFuzz: SchedulerOptions = { ...DEFAULT_OPTIONS, fuzzSeed: null }
const w = FSRS6_DEFAULT_WEIGHTS

/** `value` rounded to `places` decimals: the vectors are printed to a fixed number of decimals. */
function rounded(value: number, places: number): number {
    const scale = 10 ** places
    return Math.round(value * scale) / scale
}

/** Whole days from the review to the due day; 0 while the Flashcard is in its (re)learning steps. */
function scheduledDays(state: FlashcardState, now: number): number {
    return state.phase === 'review' ? localDay(state.due) - localDay(now) : 0
}

describe('V1: the first Review of a new Flashcard, for each answer', () => {
    const now = new Date(2022, 11, 29, 12, 30).getTime()

    it('Again: S 0.212, D 6.4133, back in 1 minute', () => {
        const state = schedule(null, 1, now, noFuzz)
        expect(state.stability).toBe(0.212)
        expect(state.difficulty).toBe(6.4133)
        expect(state.phase).toBe('learning')
        expect(state.due - now).toBe(MS_PER_MINUTE)
    })

    it('Hard: S 1.2931, D 5.11217071, back in 5.5 minutes (between the two steps)', () => {
        const state = schedule(null, 2, now, noFuzz)
        expect(state.stability).toBe(1.2931)
        expect(rounded(state.difficulty, 8)).toBe(5.11217071)
        expect(state.phase).toBe('learning')
        expect(state.due - now).toBe(5.5 * MS_PER_MINUTE)
    })

    it('Good: S 2.3065, D 2.11810397, back in 10 minutes at the second step', () => {
        const state = schedule(null, 3, now, noFuzz)
        expect(state.stability).toBe(2.3065)
        expect(rounded(state.difficulty, 8)).toBe(2.11810397)
        expect(state).toMatchObject({ phase: 'learning', step: 1 })
        expect(state.due - now).toBe(10 * MS_PER_MINUTE)
    })

    it('Easy: S 8.2956, D 1 (clamped), straight to review in 8 days', () => {
        const state = schedule(null, 4, now, noFuzz)
        expect(state.stability).toBe(8.2956)
        expect(state.difficulty).toBe(1)
        expect(state.phase).toBe('review')
        expect(scheduledDays(state, now)).toBe(8)
    })
})

describe('V2: the intervals of Good ×6, Again ×2, Good ×5, each answered when due', () => {
    it('are 0, 2, 11, 46, 163, 498, 0, 0, 2, 4, 7, 12, 21 days', () => {
        const ratings: Rating[] = [3, 3, 3, 3, 3, 3, 1, 1, 3, 3, 3, 3, 3]
        let now = new Date(2022, 10, 29, 12, 30).getTime()
        let state: FlashcardState | null = null
        const intervals: number[] = []
        for (const rating of ratings) {
            state = schedule(state, rating, now, noFuzz)
            intervals.push(scheduledDays(state, now))
            now = state.due
        }
        expect(intervals).toEqual([0, 2, 11, 46, 163, 498, 0, 0, 2, 4, 7, 12, 21])
        expect(state).toMatchObject({ phase: 'review', reps: 13, lapses: 1 })
    })
})

describe('V3: memory after Again then Good ×5, at gaps of 0, 0, 1, 3, 8 and 21 days', () => {
    const gaps = [0, 0, 1, 3, 8, 21]
    const ratings: Rating[] = [1, 3, 3, 3, 3, 3]

    function replay(weights: readonly number[]) {
        let memory = nextMemory(null, 0, ratings[0], weights)
        for (let i = 1; i < ratings.length; i++) memory = nextMemory(memory, gaps[i], ratings[i], weights)
        return memory
    }

    // The published values come from fsrs-rs, which computes in float32, so they hold to the 4
    // decimals ts-fsrs checks them to (`toBeCloseTo(…, 4)` in its FSRS-6 tests), not to every digit
    // printed. Replaying the chain with each step rounded to float32 moves S by up to 4e-5. The
    // float64 values are pinned as well: the research's own implementation, written separately
    // from this one, gives S 53.626902917 and D 6.357487084.

    it('is S 53.62691 and D 6.3574867 (float64: 53.6269029 and 6.3574871)', () => {
        const memory = replay(w)
        expect(memory.stability).toBeCloseTo(53.62691, 4)
        expect(memory.difficulty).toBeCloseTo(6.3574867, 4)
        expect(rounded(memory.stability, 7)).toBe(53.6269029)
        expect(rounded(memory.difficulty, 7)).toBe(6.3574871)
    })

    it('is S 53.335106 with the same-day terms switched off, w17 = w18 = w19 = 0 (float64: 53.3350641)', () => {
        const weights = w.map((value, i) => (i >= 17 && i <= 19 ? 0 : value))
        const memory = replay(weights)
        expect(memory.stability).toBeCloseTo(53.335106, 4)
        expect(memory.difficulty).toBeCloseTo(6.3574867, 4)
        expect(rounded(memory.stability, 7)).toBe(53.3350641)
    })

    it('is the same through schedule, which counts the gaps in local days', () => {
        let now = new Date(2026, 0, 5, 12, 30).getTime()
        let state: FlashcardState | null = null
        for (let i = 0; i < ratings.length; i++) {
            now += gaps[i] * MS_PER_DAY + (i > 0 && gaps[i] === 0 ? 10 * MS_PER_MINUTE : 0)
            state = schedule(state, ratings[i], now, noFuzz)
        }
        expect(state!.stability).toBe(replay(w).stability)
        expect(state!.difficulty).toBe(replay(w).difficulty)
    })
})

describe('V4: retrievability', () => {
    it('is 1, 0.9, 0.84588465 and 0.8093881 after 0 to 3 days at S 1', () => {
        expect([0, 1, 2, 3].map((t) => rounded(forgettingCurve(t, 1, w), 8))).toEqual([1, 0.9, 0.84588465, 0.8093881])
    })

    it('is 0.9024733 on the due day of a first Easy (S 8.2956, 8 days)', () => {
        const now = new Date(2022, 11, 29, 12, 30).getTime()
        const state = schedule(null, 4, now, noFuzz)
        expect(rounded(retrievability(state, state.due), 7)).toBe(0.9024733)
    })
})

describe('V5: the interval for each desired retention from 0.1 to 1, at S 1', () => {
    it('is 3116769, 34793, 2508, 387, 90, 27, 9, 3, 1, 1 days', () => {
        const retentions = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]
        const intervals = retentions.map((r) => Math.max(1, Math.round(nextIntervalDays(r, 1, w))))
        expect(intervals).toEqual([3116769, 34793, 2508, 387, 90, 27, 9, 3, 1, 1])
    })
})

describe('V6: the formulas one at a time', () => {
    const grades: Rating[] = [1, 2, 3, 4]

    it('next difficulty from D 5 is 8.34176237, 6.66599536, 4.99022837, 3.31446137', () => {
        // Hard's exact value is 6.665995369…, which rounds to …537, as the research's own
        // implementation also gives. ts-fsrs prints …536 because it rounds each intermediate
        // result to 8 decimals first; the two differ by under 1e-8.
        expect(grades.map((g) => rounded(nextDifficulty(5, g, w), 8))).toEqual([8.34176237, 6.66599537, 4.99022837, 3.31446137])
        expect(Math.abs(nextDifficulty(5, 2, w) - 6.66599536)).toBeLessThan(1e-8)
    })

    const difficulties = [1, 2, 3, 4]
    const recalls = [0.9, 0.8, 0.7, 0.6]

    it('stability after a pass at S 5 is 25.60252118, 28.22657096, 58.65599107, 127.2266925', () => {
        const values = grades.map((g, i) => rounded(stabilityAfterSuccess(difficulties[i], 5, recalls[i], g, w), 8))
        expect(values.slice(0, 3)).toEqual([25.60252118, 28.22657096, 58.65599107])
        expect(rounded(values[3], 7)).toBe(127.2266925)
    })

    it('stability after a lapse at S 5 is 1.05253961, 1.18943295, 1.36808387, 1.58498896', () => {
        const values = grades.map((_, i) => rounded(stabilityAfterLapse(difficulties[i], 5, recalls[i], w), 8))
        expect(values).toEqual([1.05253961, 1.18943295, 1.36808387, 1.58498896])
    })

    it('same-day stability from S 5 is 1.596818, 5, 5, 8.12960956', () => {
        expect(grades.map((g) => rounded(shortTermStability(5, g, w), 8))).toEqual([1.596818, 5, 5, 8.12960956])
    })

    it('initial difficulty for Easy is below 1 before it is clamped', () => {
        expect(initialDifficulty(4, w)).toBeLessThan(1)
    })
})

describe('V7: fuzz ranges', () => {
    it('spread 3, 10, 30 and 100 days over 2–4, 8–12, 27–33 and 93–107 (py-fsrs)', () => {
        for (const [days, lower, upper] of [
            [3, 2, 4],
            [10, 8, 12],
            [30, 27, 33],
            [100, 93, 107],
        ]) {
            expect(constrainInterval(days, 0, 1, MAXIMUM_INTERVAL_DAYS)).toBe(lower)
            expect(constrainInterval(days, 0.9999999, 1, MAXIMUM_INTERVAL_DAYS)).toBe(upper)
        }
    })

    it('draws 10 days evenly from 8 to 12 (py-fsrs)', () => {
        const draws = [0, 0.1999, 0.2, 0.7999, 0.8, 0.9999999].map((u) => constrainInterval(10, u, 1, MAXIMUM_INTERVAL_DAYS))
        expect(draws).toEqual([8, 8, 9, 11, 12, 12])
    })

    it('gives the low, middle and high of Anki’s ranges, the maximum included', () => {
        const cases: Array<[days: number, maximum: number, expected: number[]]> = [
            [3, 1000, [2, 3, 4]],
            [7, 1000, [5, 7, 9]],
            [17, 1000, [14, 17, 20]],
            [37, 1000, [33, 37, 41]],
            [100, 99, [92, 96, 99]],
        ]
        for (const [days, maximum, expected] of cases) {
            expect([0, 0.5, 0.9999999].map((u) => constrainInterval(days, u, 1, maximum))).toEqual(expected)
        }
    })

    it('leaves an interval under 2.5 days alone', () => {
        expect(constrainInterval(2, 0, 1, MAXIMUM_INTERVAL_DAYS)).toBe(2)
        expect(constrainInterval(2, 0.9999999, 1, MAXIMUM_INTERVAL_DAYS)).toBe(2)
    })

    it('never draws past the top of its range, even for a draw a hair under 1', () => {
        // Found by the fuzz property: 33020 + 0.9999999999999989 × 3481 rounds to 36501.
        expect(constrainInterval(34760, 0.9999999999999989, 1, MAXIMUM_INTERVAL_DAYS)).toBe(MAXIMUM_INTERVAL_DAYS)
    })

    it('never draws below the minimum it is given', () => {
        expect(constrainInterval(10, 0, 11, MAXIMUM_INTERVAL_DAYS)).toBe(11)
        expect(constrainInterval(10, 0, 20, MAXIMUM_INTERVAL_DAYS)).toBe(20)
    })
})

describe('the learning and relearning steps', () => {
    const now = new Date(2026, 3, 14, 9).getTime()
    const learning = schedule(null, 3, now, noFuzz)

    it('Again from the second learning step goes back to the first, 1 minute', () => {
        const again = schedule(learning, 1, now + 10 * MS_PER_MINUTE, noFuzz)
        expect(again).toMatchObject({ phase: 'learning', step: 0, lapses: 0 })
        expect(again.due).toBe(now + 11 * MS_PER_MINUTE)
    })

    it('Hard on the second learning step repeats it, 10 minutes', () => {
        const hard = schedule(learning, 2, now + 10 * MS_PER_MINUTE, noFuzz)
        expect(hard).toMatchObject({ phase: 'learning', step: 1 })
        expect(hard.due).toBe(now + 20 * MS_PER_MINUTE)
    })

    it('Again in review counts a lapse and relearns in 10 minutes; Hard there waits 15 minutes', () => {
        const review = schedule(null, 4, now, noFuzz)
        const lapse = schedule(review, 1, review.due, noFuzz)
        expect(lapse).toMatchObject({ phase: 'relearning', step: 0, lapses: 1, reps: 2 })
        expect(lapse.due).toBe(review.due + 10 * MS_PER_MINUTE)
        expect(lapse.stability).toBeLessThan(review.stability)
        const hard = schedule(lapse, 2, lapse.due, noFuzz)
        expect(hard).toMatchObject({ phase: 'relearning', step: 0, lapses: 1 })
        expect(hard.due).toBe(lapse.due + 15 * MS_PER_MINUTE)
        const good = schedule(hard, 3, hard.due, noFuzz)
        expect(good).toMatchObject({ phase: 'review', step: 0, lapses: 1 })
    })

    it('Easy from any step goes to review, at least a day after Good would', () => {
        const preview = previewIntervals(learning, now + 10 * MS_PER_MINUTE, noFuzz)
        expect(preview[4]).toBeGreaterThanOrEqual(preview[3] + MS_PER_DAY)
        expect(schedule(learning, 4, now + 10 * MS_PER_MINUTE, noFuzz).phase).toBe('review')
    })

    it('treats a state in the new phase as a Flashcard never reviewed', () => {
        expect(schedule(newFlashcardState(), 3, now, noFuzz)).toEqual(schedule(null, 3, now, noFuzz))
    })
})

describe('a review is due at local midnight starting its due day', () => {
    it('so a Review at 23:50 with a 1-day interval is due 10 minutes later', () => {
        const lateEvening = new Date(2026, 3, 14, 23, 50).getTime()
        const learning = schedule(null, 3, new Date(2026, 3, 14, 23, 30).getTime(), noFuzz)
        const review = schedule(learning, 3, lateEvening, noFuzz)
        expect(review.phase).toBe('review')
        expect(review.due).toBe(new Date(2026, 3, 14 + scheduledDays(review, lateEvening)).getTime())
        expect(isDue(review, review.due - 1)).toBe(false)
        expect(isDue(review, review.due)).toBe(true)
    })

    it('and its button label still names whole days', () => {
        const lateEvening = new Date(2026, 3, 14, 23, 50).getTime()
        const review = schedule(null, 4, new Date(2026, 3, 1, 12).getTime(), noFuzz)
        const preview = previewIntervals(review, lateEvening, noFuzz)
        for (const rating of [2, 3, 4] as const) expect(preview[rating] % MS_PER_DAY).toBe(0)
    })
})

describe('isDue', () => {
    it('is false for a Flashcard never reviewed: new ones wait for the day’s allowance', () => {
        expect(isDue(newFlashcardState(), Date.now())).toBe(false)
    })

    it('is true for a learning step once its moment has come, and not a minute before', () => {
        const now = new Date(2026, 3, 14, 9).getTime()
        const learning = schedule(null, 1, now, noFuzz)
        expect(isDue(learning, learning.due - MS_PER_MINUTE)).toBe(false)
        expect(isDue(learning, learning.due)).toBe(true)
    })
})

describe('fuzz', () => {
    const now = new Date(2026, 3, 14, 9).getTime()
    const review = schedule(null, 4, now, noFuzz)

    it('gives one interval for one Flashcard and review count, and draws again on the next review', () => {
        const seeded = { ...DEFAULT_OPTIONS, fuzzSeed: 'flashcard-garden' }
        const first = schedule(review, 3, review.due, seeded)
        expect(schedule(review, 3, review.due, seeded)).toEqual(first)
        expect(fuzzFactor('flashcard-garden:1')).not.toBe(fuzzFactor('flashcard-garden:2'))
    })

    it('spreads its draws over [0, 1)', () => {
        const draws = Array.from({ length: 2000 }, (_, i) => fuzzFactor(`flashcard-${i}:3`))
        expect(Math.min(...draws)).toBeGreaterThanOrEqual(0)
        expect(Math.max(...draws)).toBeLessThan(1)
        const tenths = new Array<number>(10).fill(0)
        for (const draw of draws) tenths[Math.floor(draw * 10)]++
        for (const count of tenths) expect(count).toBeGreaterThan(140)
    })
})

describe('retrievability', () => {
    it('is 0 for a Flashcard never reviewed and 1 on the day of its last Review', () => {
        const now = new Date(2026, 3, 14, 9).getTime()
        expect(retrievability(newFlashcardState(), now)).toBe(0)
        expect(retrievability(schedule(null, 3, now, noFuzz), now + 5 * MS_PER_MINUTE)).toBe(1)
    })
})

describe('checks on what the scheduler is given', () => {
    const now = new Date(2026, 3, 14, 9).getTime()

    it('refuses a desired retention outside 70% to 99%', () => {
        expect(() => schedule(null, 3, now, { ...noFuzz, desiredRetention: 0.6 })).toThrow(RangeError)
        expect(() => schedule(null, 3, now, { ...noFuzz, desiredRetention: 1 })).toThrow(RangeError)
        expect(() => schedule(null, 3, now, { ...noFuzz, desiredRetention: 0.99 })).not.toThrow()
    })

    it('refuses weights that are not 21 numbers', () => {
        expect(() => schedule(null, 3, now, { ...noFuzz, weights: w.slice(0, 19) })).toThrow(RangeError)
    })

    it('refuses a state that is not one (a damaged record from another device)', () => {
        const damaged = { ...schedule(null, 3, now, noFuzz), difficulty: Number.NaN }
        expect(isFlashcardState(damaged)).toBe(false)
        expect(() => schedule(damaged, 3, now, noFuzz)).toThrow(TypeError)
        expect(isFlashcardState({ ...newFlashcardState(), v: 2 })).toBe(false)
    })
})

describe('formatInterval, for the labels on the four buttons', () => {
    const cases: Array<[ms: number, label: string]> = [
        [30_000, 'under a minute'],
        [MS_PER_MINUTE, '1 minute'],
        [5.5 * MS_PER_MINUTE, '5.5 minutes'],
        [10 * MS_PER_MINUTE, '10 minutes'],
        [15 * MS_PER_MINUTE, '15 minutes'],
        [59.98 * MS_PER_MINUTE, '1 hour'],
        [3 * 60 * MS_PER_MINUTE, '3 hours'],
        [MS_PER_DAY, '1 day'],
        [3 * MS_PER_DAY, '3 days'],
        [29 * MS_PER_DAY, '29 days'],
        [30 * MS_PER_DAY, '1 month'],
        [45 * MS_PER_DAY, '1.5 months'],
        [60 * MS_PER_DAY, '2 months'],
        [345 * MS_PER_DAY, '11.5 months'],
        [359 * MS_PER_DAY, '1 year'],
        [547.5 * MS_PER_DAY, '1.5 years'],
        [MAXIMUM_INTERVAL_DAYS * MS_PER_DAY, '100 years'],
    ]

    it.each(cases)('%d ms reads “%s”', (ms, label) => {
        expect(formatInterval(ms)).toBe(label)
    })

    it('refuses a negative or endless span', () => {
        expect(() => formatInterval(-1)).toThrow(RangeError)
        expect(() => formatInterval(Number.POSITIVE_INFINITY)).toThrow(RangeError)
    })
})

describe('in a zone with daylight saving', () => {
    const runnerZone = process.env.TZ
    beforeEach(() => {
        process.env.TZ = 'Europe/London'
    })
    afterEach(() => {
        if (runnerZone === undefined) delete process.env.TZ
        else process.env.TZ = runnerZone
    })

    it('counts the elapsed days of a review across the change by the calendar', () => {
        // Graduated on the Saturday before the clocks go forward, with Good, 2 days: due Monday at midnight.
        const saturday = new Date(2026, 2, 28, 12).getTime()
        const learning = schedule(null, 3, saturday - 10 * MS_PER_MINUTE, noFuzz)
        const review = schedule(learning, 3, saturday, noFuzz)
        expect(review.due).toBe(new Date(2026, 2, 30).getTime())
        expect(localDay(review.due) - localDay(saturday)).toBe(2)
    })
})
