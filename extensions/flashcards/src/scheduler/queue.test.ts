import { describe, expect, it } from 'vitest'

import { localDay, MS_PER_DAY, MS_PER_HOUR, MS_PER_MINUTE, startOfLocalDay } from './days'
import { DEFAULT_OPTIONS, schedule, type FlashcardState } from './fsrs'
import { buildQueue, comingTomorrow, forecast, keepSiblingsApart, LEECH_LAPSES, type DoneToday, type QueueFlashcard, type QueueSettings } from './queue'

/**
 * Today's Review queue. The Flashcards are made up: ids name a garden job, and the sibling is the
 * document and line of the bullet they come from.
 */

const now = new Date(2026, 5, 10, 14).getTime()
const today = localDay(now)
const settings: QueueSettings = { newPerDay: 20, reviewsPerDay: 200, buryRelated: false }
const nothingDone: DoneToday = { newDone: 0, reviewsDone: 0, reviewedSiblingsToday: new Map() }
const noFuzz = { ...DEFAULT_OPTIONS, fuzzSeed: null }

/** A Flashcard in review, due `daysAgo` days ago (0: due today; negative: not due yet). */
function review(id: string, daysAgo: number, extra: Partial<FlashcardState> = {}, sibling = `Garden:${id}`): QueueFlashcard {
    const state: FlashcardState = {
        v: 1,
        phase: 'review',
        stability: 10,
        difficulty: 5,
        due: startOfLocalDay(today - daysAgo),
        lastReview: startOfLocalDay(today - daysAgo - 10) + 9 * MS_PER_HOUR,
        step: 0,
        reps: 4,
        lapses: 0,
        ...extra,
    }
    return { id, sibling, state, suspended: false, firstSeen: 0 }
}

/** A Flashcard in its learning steps, due `inMinutes` from now (negative: overdue). */
function learning(id: string, inMinutes: number, sibling = `Garden:${id}`): QueueFlashcard {
    const state = schedule(null, 3, now - 10 * MS_PER_MINUTE, noFuzz)
    return { id, sibling, state: { ...state, due: now + inMinutes * MS_PER_MINUTE }, suspended: false, firstSeen: 0 }
}

/** A Flashcard never reviewed, first found `firstSeen` ms after the epoch of this test. */
function fresh(id: string, firstSeen: number, sibling = `Garden:${id}`): QueueFlashcard {
    return { id, sibling, state: null, suspended: false, firstSeen }
}

const ids = (queue: ReturnType<typeof buildQueue>) => queue.entries.map((entry) => entry.flashcard.id)

describe('the order of the queue', () => {
    it('puts the due Flashcards that have waited longest first, and leaves out those not due', () => {
        const queue = buildQueue([review('water-beans', 1), review('weed-carrots', 5), review('prune-roses', -2), review('mulch-beds', 0)], now, settings, nothingDone)
        expect(ids(queue)).toEqual(['weed-carrots', 'water-beans', 'mulch-beds'])
        expect(queue.entries.every((entry) => entry.kind === 'review')).toBe(true)
    })

    it('puts learning steps whose moment has come before everything else, earliest first', () => {
        const queue = buildQueue([review('weed-carrots', 5), learning('sow-peas', -1), learning('sow-leeks', -6), fresh('dig-pond', 1)], now, settings, nothingDone)
        expect(ids(queue)).toEqual(['sow-leeks', 'sow-peas', 'weed-carrots', 'dig-pond'])
        expect(queue.entries.map((entry) => entry.kind)).toEqual(['learning', 'learning', 'review', 'new'])
    })

    it('spreads new Flashcards evenly among the reviews', () => {
        const reviews = ['r1', 'r2', 'r3', 'r4'].map((id, i) => review(id, 4 - i))
        const queue = buildQueue([...reviews, fresh('n1', 1), fresh('n2', 2)], now, settings, nothingDone)
        expect(ids(queue)).toEqual(['r1', 'n1', 'r2', 'r3', 'n2', 'r4'])
    })

    it('takes the new Flashcards found first', () => {
        const queue = buildQueue([fresh('plant-garlic', 30), fresh('order-seeds', 10), fresh('fix-fence', 20)], now, settings, nothingDone)
        expect(ids(queue)).toEqual(['order-seeds', 'fix-fence', 'plant-garlic'])
    })

    it('gives the same order for the same Flashcards in any order, ties broken by id', () => {
        const flashcards = [review('b-hedge', 2), review('a-hedge', 2), fresh('c-shed', 5), fresh('d-shed', 5), learning('e-path', -1)]
        const forwards = ids(buildQueue(flashcards, now, settings, nothingDone))
        expect(ids(buildQueue([...flashcards].reverse(), now, settings, nothingDone))).toEqual(forwards)
        expect(forwards).toEqual(['e-path', 'a-hedge', 'c-shed', 'b-hedge', 'd-shed'])
    })
})

describe('steps due later today', () => {
    it('never shows a step before its moment, even when nothing else is left, and lists it as waiting', () => {
        const queue = buildQueue([learning('sow-peas', 10), learning('sow-leeks', 45)], now, settings, nothingDone)
        expect(queue.entries).toEqual([])
        expect(queue.waiting.map((entry) => entry.flashcard.id)).toEqual(['sow-peas', 'sow-leeks'])
        expect(queue.counts).toEqual({ due: 0, new: 0, learning: 0, nextAt: now + 10 * MS_PER_MINUTE, held: 0, heldReviews: 0, heldNew: 0 })
    })

    it('shows the step once its moment has come', () => {
        expect(ids(buildQueue([learning('sow-peas', 10)], now + 10 * MS_PER_MINUTE, settings, nothingDone))).toEqual(['sow-peas'])
    })

    it('says when the next step is due while other Flashcards are due', () => {
        const queue = buildQueue([learning('sow-peas', 15), review('weed-carrots', 1)], now, settings, nothingDone)
        expect(ids(queue)).toEqual(['weed-carrots'])
        expect(queue.counts.nextAt).toBe(now + 15 * MS_PER_MINUTE)
    })

    it('says when a skipped Flashcard comes back, as it says for a step', () => {
        const skipped = { ...review('weed-carrots', 3), skippedUntil: now + 50 * MS_PER_MINUTE }
        const queue = buildQueue([skipped, learning('sow-leeks', 70)], now, settings, nothingDone)
        expect(queue.entries).toEqual([])
        expect(queue.counts.nextAt).toBe(now + 50 * MS_PER_MINUTE)
    })

    it('has no next moment when nothing is being learnt or skipped', () => {
        expect(buildQueue([review('prune-roses', -2)], now, settings, nothingDone).counts.nextAt).toBeNull()
    })
})

describe('the daily limits', () => {
    it('stop new Flashcards at the day’s allowance, less those seen already today', () => {
        const flashcards = ['n1', 'n2', 'n3', 'n4'].map((id, i) => fresh(id, i))
        const queue = buildQueue(flashcards, now, { ...settings, newPerDay: 3 }, { ...nothingDone, newDone: 1 })
        expect(ids(queue)).toEqual(['n1', 'n2'])
        expect(queue.counts.new).toBe(2)
        expect(queue.counts.held).toBe(2)
    })

    it('stop reviews at the day’s allowance, and never let learning steps wait for it', () => {
        const flashcards = [review('r1', 3), review('r2', 2), review('r3', 1), learning('sow-peas', -1)]
        const queue = buildQueue(flashcards, now, { ...settings, reviewsPerDay: 2 }, { ...nothingDone, reviewsDone: 1 })
        expect(ids(queue)).toEqual(['sow-peas', 'r1'])
        expect(queue.counts).toMatchObject({ due: 1, new: 0, learning: 1, nextAt: null, held: 2 })
    })

    it('give none once more were done than allowed (the allowance was lowered today)', () => {
        const queue = buildQueue([review('r1', 1), fresh('n1', 0)], now, { ...settings, newPerDay: 1, reviewsPerDay: 1 }, { ...nothingDone, newDone: 5, reviewsDone: 5 })
        expect(queue.entries).toEqual([])
    })

    it('refuses a limit that is not a whole number of 0 or more', () => {
        expect(() => buildQueue([], now, { ...settings, newPerDay: -1 }, nothingDone)).toThrow(RangeError)
        expect(() => buildQueue([], now, { ...settings, reviewsPerDay: Number.NaN }, nothingDone)).toThrow(RangeError)
        expect(() => buildQueue([], now, settings, { ...nothingDone, newDone: 1.5 })).toThrow(RangeError)
    })
})

describe('suspended and skipped Flashcards', () => {
    it('never shows a suspended one', () => {
        const queue = buildQueue([{ ...review('weed-carrots', 3), suspended: true }, { ...fresh('dig-pond', 0), suspended: true }], now, settings, nothingDone)
        expect(queue.entries).toEqual([])
    })

    it('holds a skipped one back until its hour is up, with its state unchanged', () => {
        const skipped = { ...review('weed-carrots', 3), skippedUntil: now + 30 * MS_PER_MINUTE }
        expect(buildQueue([skipped], now, settings, nothingDone).entries).toEqual([])
        expect(ids(buildQueue([skipped], now + 30 * MS_PER_MINUTE, settings, nothingDone))).toEqual(['weed-carrots'])
    })
})

describe('leaving a bullet’s other Flashcards until tomorrow', () => {
    const bury: QueueSettings = { ...settings, buryRelated: true }

    it('shows one Cloze of a bullet a day: the one due longest', () => {
        const flashcards = [review('roses-1', 1, {}, 'Garden:4'), review('roses-2', 3, {}, 'Garden:4'), fresh('roses-3', 0, 'Garden:4')]
        expect(ids(buildQueue(flashcards, now, bury, nothingDone))).toEqual(['roses-2'])
        expect(ids(buildQueue(flashcards, now, settings, nothingDone))).toEqual(['roses-2', 'roses-3', 'roses-1'])
    })

    it('holds back the bullet’s others once one was reviewed today', () => {
        const done = { ...nothingDone, reviewedSiblingsToday: new Map([['Garden:4', new Set(['roses-2'])]]) }
        const flashcards = [review('roses-1', 1, {}, 'Garden:4'), fresh('roses-3', 0, 'Garden:4'), review('beans-1', 1, {}, 'Garden:9')]
        const queue = buildQueue(flashcards, now, bury, done)
        expect(ids(queue)).toEqual(['beans-1'])
        expect(queue.counts.held).toBe(2)
    })

    it('never holds back a Flashcard for its own Review today, so one Reset after it comes back', () => {
        const done = { ...nothingDone, reviewedSiblingsToday: new Map([['Garden:4', new Set(['roses-1'])]]) }
        expect(ids(buildQueue([fresh('roses-1', 0, 'Garden:4'), fresh('roses-2', 1, 'Garden:4')], now, bury, done))).toEqual(['roses-1'])
    })

    it('never holds back the learning steps of the Flashcard being learnt, and holds back its siblings', () => {
        const done = { ...nothingDone, reviewedSiblingsToday: new Map([['Garden:4', new Set(['roses-1'])]]) }
        const flashcards = [learning('roses-1', -1, 'Garden:4'), review('roses-2', 2, {}, 'Garden:4')]
        expect(ids(buildQueue(flashcards, now, bury, done))).toEqual(['roses-1'])
        expect(ids(buildQueue([learning('roses-1', -1, 'Garden:4'), review('roses-2', 2, {}, 'Garden:4')], now, bury, nothingDone))).toEqual(['roses-1'])
    })

    it('does not count a held-back Flashcard against the day’s allowance', () => {
        const flashcards = [review('roses-1', 3, {}, 'Garden:4'), review('roses-2', 2, {}, 'Garden:4'), review('beans-1', 1, {}, 'Garden:9')]
        expect(ids(buildQueue(flashcards, now, { ...bury, reviewsPerDay: 2 }, nothingDone))).toEqual(['roses-1', 'beans-1'])
    })
})

describe('leeches', () => {
    it('marks a Flashcard forgotten 8 times or more, and still shows it', () => {
        const queue = buildQueue([review('stubborn', 1, { lapses: LEECH_LAPSES }), review('easy', 2, { lapses: LEECH_LAPSES - 1 })], now, settings, nothingDone)
        expect(queue.entries.map((entry) => [entry.flashcard.id, entry.leech])).toEqual([
            ['easy', false],
            ['stubborn', true],
        ])
    })
})

describe('forecast', () => {
    it('counts the Flashcards that come due on each of the next 7 days, overdue ones today', () => {
        const flashcards = [
            review('overdue', 4),
            review('today', 0),
            review('tomorrow', -1),
            review('in-six-days', -6),
            review('in-a-week', -7),
            learning('sow-peas', 30),
            fresh('dig-pond', 0),
            { ...review('suspended', -1), suspended: true },
        ]
        expect(forecast(flashcards, today)).toEqual([3, 1, 0, 0, 0, 0, 1])
    })

    it('covers as many days as it is asked for', () => {
        expect(forecast([review('in-a-week', -7)], today, 8)).toEqual([0, 0, 0, 0, 0, 0, 0, 1])
        expect(() => forecast([], today, 0)).toThrow(RangeError)
    })

    it('counts by the person’s local days', () => {
        const nearMidnight = { ...review('late', 0), state: { ...review('late', 0).state!, due: startOfLocalDay(today + 2) - 1 } }
        expect(forecast([nearMidnight], today, 3)).toEqual([0, 1, 0])
        expect(localDay(startOfLocalDay(today) + MS_PER_DAY / 2)).toBe(today)
    })
})

describe('keeping a bullet’s Flashcards apart', () => {
    const bullet = (item: string) => item[0]

    it('puts another bullet’s Flashcard between two of one bullet, keeping the order otherwise', () => {
        expect(keepSiblingsApart(['a1', 'a2', 'b1', 'c1'], bullet)).toEqual(['a1', 'b1', 'a2', 'c1'])
        expect(keepSiblingsApart(['a1', 'b1', 'c1'], bullet)).toEqual(['a1', 'b1', 'c1'])
    })

    it('lets two of one bullet meet only when no other bullet’s is left', () => {
        expect(keepSiblingsApart(['a1', 'a2', 'a3', 'b1'], bullet)).toEqual(['a1', 'b1', 'a2', 'a3'])
        expect(keepSiblingsApart([], bullet)).toEqual([])
    })
})

describe('what tomorrow brings', () => {
    const limits = { newPerDay: 20, reviewsPerDay: 200 }

    it('is what comes due then with what today held back, within tomorrow’s limits', () => {
        expect(comingTomorrow(3, 0, 0, limits)).toBe(3)
        expect(comingTomorrow(3, 4, 5, limits)).toBe(12)
        // 80 new Flashcards held back by a limit of 20: 20 come tomorrow, not 80.
        expect(comingTomorrow(0, 0, 80, limits)).toBe(20)
        expect(comingTomorrow(150, 100, 0, limits)).toBe(200)
    })
})
