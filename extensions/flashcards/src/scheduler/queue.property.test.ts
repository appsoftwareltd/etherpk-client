import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { localDay, MS_PER_DAY, MS_PER_MINUTE, startOfLocalDay } from './days'
import { isDue, type FlashcardState } from './fsrs'
import { buildQueue, comingTomorrow, keepSiblingsApart, type DoneToday, type QueueFlashcard, type QueueSettings } from './queue'

/**
 * Rules today's queue keeps for any set of Flashcards, moment, allowance and day so far. Fixed
 * seed; `FLASHCARDS_FUZZ_RUNS` and `FLASHCARDS_FUZZ_SEED` hunt further or replay a failure. The
 * Flashcards share a handful of bullets, so siblings meet often, and their due moments fall within
 * a few days and an hour of now, so ties and the edge of a step's moment come up.
 */
function fuzz(runs = 200): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const BULLETS = ['Garden:1', 'Garden:2', 'Kitchen:1', 'Kitchen:5', 'Shed:3']

const sketch = fc.record({
    sibling: fc.constantFrom(...BULLETS),
    phase: fc.constantFrom('new' as const, 'review' as const, 'learning' as const, 'relearning' as const),
    dueDay: fc.integer({ min: -5, max: 5 }),
    dueMinute: fc.integer({ min: -60, max: 60 }),
    lapses: fc.integer({ min: 0, max: 12 }),
    suspended: fc.boolean(),
    skipMinutes: fc.option(fc.integer({ min: -120, max: 120 }), { nil: undefined }),
    // A narrow range, so two Flashcards found at the same moment, which only their ids order, are common.
    firstSeen: fc.integer({ min: 0, max: 5 }),
})
type Sketch = typeof sketch extends fc.Arbitrary<infer T> ? T : never

/** A Flashcard from its sketch: a review due on a day near today, a step due near now, or new. */
function flashcardAt(now: number, s: Sketch, index: number): QueueFlashcard {
    let state: FlashcardState | null = null
    if (s.phase !== 'new') {
        const due = s.phase === 'review' ? startOfLocalDay(localDay(now) + s.dueDay) : now + s.dueMinute * MS_PER_MINUTE
        state = { v: 1, phase: s.phase, stability: 5, difficulty: 5, due, lastReview: now - 3 * MS_PER_DAY, step: 0, reps: 3 + s.lapses, lapses: s.lapses }
    }
    const skippedUntil = s.skipMinutes === undefined ? undefined : now + s.skipMinutes * MS_PER_MINUTE
    return { id: `flashcard-${index}`, sibling: s.sibling, state, suspended: s.suspended, skippedUntil, firstSeen: s.firstSeen }
}

const scene = fc
    .record({
        now: fc.integer({ min: Date.UTC(2010, 0, 1), max: Date.UTC(2080, 0, 1) }),
        sketches: fc.array(sketch, { maxLength: 40 }),
        settings: fc.record({ newPerDay: fc.integer({ min: 0, max: 10 }), reviewsPerDay: fc.integer({ min: 0, max: 15 }), buryRelated: fc.boolean() }),
        // Mostly within the allowances, so the queue has room to order, and sometimes past them.
        newDone: fc.integer({ min: 0, max: 6 }),
        reviewsDone: fc.integer({ min: 0, max: 8 }),
        // Flashcards reviewed today, by index into the sketches: their bullets are taken.
        reviewedToday: fc.uniqueArray(fc.integer({ min: 0, max: 39 }), { maxLength: 6 }),
    })
    .map(({ now, sketches, settings, newDone, reviewsDone, reviewedToday }) => {
        const flashcards = sketches.map((s, i) => flashcardAt(now, s, i))
        const reviewedSiblingsToday = new Map<string, Set<string>>()
        for (const index of reviewedToday) {
            const flashcard = flashcards[index]
            if (!flashcard) continue
            const ids = reviewedSiblingsToday.get(flashcard.sibling) ?? new Set<string>()
            ids.add(flashcard.id)
            reviewedSiblingsToday.set(flashcard.sibling, ids)
        }
        return { now, flashcards, settings: settings as QueueSettings, done: { newDone, reviewsDone, reviewedSiblingsToday } as DoneToday }
    })

/** Not suspended and not skipped past now: what the queue may draw from. */
const available = (flashcard: QueueFlashcard, now: number) =>
    !flashcard.suspended && !(flashcard.skippedUntil !== undefined && flashcard.skippedUntil > now)
const inSteps = (flashcard: QueueFlashcard) => flashcard.state?.phase === 'learning' || flashcard.state?.phase === 'relearning'

describe('today’s queue', () => {
    it('never holds a suspended Flashcard, one skipped past now, or one Flashcard twice', () => {
        fc.assert(
            fc.property(scene, ({ now, flashcards, settings, done }) => {
                const { entries } = buildQueue(flashcards, now, settings, done)
                for (const { flashcard } of entries) expect(available(flashcard, now)).toBe(true)
                expect(new Set(entries.map((entry) => entry.flashcard.id)).size).toBe(entries.length)
            }),
            fuzz(),
        )
    })

    it('never holds more new Flashcards or reviews than are left of the day’s allowances', () => {
        fc.assert(
            fc.property(scene, ({ now, flashcards, settings, done }) => {
                const { entries, counts } = buildQueue(flashcards, now, settings, done)
                const newCount = entries.filter((entry) => entry.kind === 'new').length
                const reviewCount = entries.filter((entry) => entry.kind === 'review').length
                expect(newCount).toBeLessThanOrEqual(Math.max(0, settings.newPerDay - done.newDone))
                expect(reviewCount).toBeLessThanOrEqual(Math.max(0, settings.reviewsPerDay - done.reviewsDone))
                expect(counts.new).toBe(newCount)
                expect(counts.due).toBe(reviewCount)
                expect(counts.learning).toBe(entries.length - newCount - reviewCount)
                // Whatever was due or new and is not in the queue was held back, and says so.
                const ready = flashcards.filter((f) => available(f, now) && (f.state === null || f.state.phase === 'new' || (f.state.phase === 'review' && isDue(f.state, now))))
                expect(counts.held).toBe(ready.length - newCount - reviewCount)
            }),
            fuzz(),
        )
    })

    it('with burying on, holds one new or review Flashcard of a bullet at most, and none of a bullet another Flashcard took today', () => {
        fc.assert(
            fc.property(scene, ({ now, flashcards, settings, done }) => {
                const { entries } = buildQueue(flashcards, now, { ...settings, buryRelated: true }, done)
                const otherThan = (ids: Iterable<string>, id: string) => [...ids].some((other) => other !== id)
                const learnt = flashcards.filter((f) => available(f, now) && inSteps(f))
                const seen = new Set<string>()
                for (const { flashcard, kind } of entries) {
                    if (kind === 'learning') continue
                    expect(seen.has(flashcard.sibling)).toBe(false)
                    expect(otherThan(done.reviewedSiblingsToday.get(flashcard.sibling) ?? [], flashcard.id)).toBe(false)
                    expect(otherThan(learnt.filter((f) => f.sibling === flashcard.sibling).map((f) => f.id), flashcard.id)).toBe(false)
                    seen.add(flashcard.sibling)
                }
            }),
            fuzz(),
        )
    })

    it('shows every step whose moment has come, whatever the allowances and burying', () => {
        fc.assert(
            fc.property(scene, ({ now, flashcards, settings, done }) => {
                const queued = new Set(buildQueue(flashcards, now, settings, done).entries.map((entry) => entry.flashcard.id))
                for (const flashcard of flashcards) {
                    if (available(flashcard, now) && inSteps(flashcard) && flashcard.state!.due <= now) expect(queued.has(flashcard.id)).toBe(true)
                }
            }),
            fuzz(),
        )
    })

    it('holds only Flashcards that are ready, steps first, and never a step before its moment', () => {
        fc.assert(
            fc.property(scene, ({ now, flashcards, settings, done }) => {
                const { entries, waiting, counts } = buildQueue(flashcards, now, settings, done)
                let pastSteps = false
                for (const { flashcard, kind } of entries) {
                    const state = flashcard.state
                    if (kind === 'learning') {
                        expect(pastSteps).toBe(false)
                        expect(state!.due).toBeLessThanOrEqual(now)
                    } else {
                        pastSteps = true
                        if (kind === 'review') expect(isDue(state!, now)).toBe(true)
                        else expect(state === null || state.phase === 'new').toBe(true)
                    }
                }
                // Every step due later is waiting, apart from the queue, and the next moment is the earliest.
                const later = flashcards.filter((f) => available(f, now) && inSteps(f) && f.state!.due > now)
                expect(waiting.map((entry) => entry.flashcard.id).sort()).toEqual(later.map((f) => f.id).sort())
                const skippedBack = flashcards.filter((f) => !f.suspended && f.skippedUntil !== undefined && f.skippedUntil > now).map((f) => f.skippedUntil!)
                const moments = [...later.map((f) => f.state!.due), ...skippedBack]
                expect(counts.nextAt).toBe(moments.length > 0 ? Math.min(...moments) : null)
            }),
            fuzz(),
        )
    })

    it('is the same queue for the same Flashcards given in any order', () => {
        const shuffled = scene.chain((s) =>
            fc.shuffledSubarray(s.flashcards, { minLength: s.flashcards.length, maxLength: s.flashcards.length }).map((order) => ({ ...s, order })),
        )
        fc.assert(
            fc.property(shuffled, ({ now, flashcards, order, settings, done }) => {
                const ids = (list: readonly QueueFlashcard[]) => buildQueue(list, now, settings, done).entries.map((entry) => entry.flashcard.id)
                expect(ids(order)).toEqual(ids(flashcards))
                // Reversed as well: that swaps every pair of tied Flashcards, which a shuffle often leaves.
                expect(ids([...flashcards].reverse())).toEqual(ids(flashcards))
            }),
            fuzz(),
        )
    })
})

describe('keeping a bullet’s Flashcards apart, for any list', () => {
    it('keeps every item once, and lets two of one bullet meet only when no other bullet’s item was left', () => {
        fc.assert(
            fc.property(fc.array(fc.record({ sibling: fc.constantFrom(...BULLETS), n: fc.nat() }), { maxLength: 30 }), (items) => {
                const ordered = keepSiblingsApart(items, (item) => item.sibling)
                expect([...ordered].sort((a, b) => items.indexOf(a) - items.indexOf(b))).toEqual(items)
                ordered.forEach((item, index) => {
                    if (index === 0 || ordered[index - 1].sibling !== item.sibling) return
                    // Two of one bullet side by side: everything after them is of that bullet too.
                    expect(ordered.slice(index).every((later) => later.sibling === item.sibling)).toBe(true)
                })
            }),
            fuzz(),
        )
    })
})

describe('what tomorrow brings, for any day', () => {
    it('is never more than tomorrow’s limits allow, and never less than what was coming due within them', () => {
        fc.assert(
            fc.property(fc.nat(500), fc.nat(500), fc.nat(500), fc.nat(300), fc.nat(300), (dueTomorrow, heldReviews, heldNew, newPerDay, reviewsPerDay) => {
                const coming = comingTomorrow(dueTomorrow, heldReviews, heldNew, { newPerDay, reviewsPerDay })
                expect(coming).toBeLessThanOrEqual(newPerDay + reviewsPerDay)
                expect(coming).toBeLessThanOrEqual(dueTomorrow + heldReviews + heldNew)
                expect(coming).toBeGreaterThanOrEqual(Math.min(reviewsPerDay, dueTomorrow))
            }),
            fuzz(),
        )
    })
})
