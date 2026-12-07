import { afterEach, describe, expect, it } from 'vitest'

import { appendReview, isReviewLogEntry, removeReview, reviewLogCollectionName, reviewsOnDay, type ReviewLogEntry } from './review-log'
import { ReplicaGroup } from './testing/replica-map'

const runnerZone = process.env.TZ
afterEach(() => {
    if (runnerZone === undefined) delete process.env.TZ
    else process.env.TZ = runnerZone
})

function entry(flashcard: string, day: number, before: string | null, overrides: Partial<ReviewLogEntry<string>> = {}): ReviewLogEntry<string> {
    return { flashcard, device: 'laptop', at: 1_000, rating: 3, day, before, after: `${flashcard} after`, ...overrides }
}

function emptyLog() {
    return new ReplicaGroup([1, 2]).replicas[0]
}

describe('reviewLogCollectionName', () => {
    it('names the local month of the Review', () => {
        process.env.TZ = 'Australia/Sydney'
        // 2026-12-31 13:30 UTC is 00:30 on 1 January 2027 in Sydney.
        expect(reviewLogCollectionName(Date.UTC(2026, 11, 31, 13, 30))).toBe('reviews-2027-01')
        process.env.TZ = 'UTC'
        expect(reviewLogCollectionName(Date.UTC(2026, 11, 31, 13, 30))).toBe('reviews-2026-12')
        expect(reviewLogCollectionName(Date.UTC(2026, 2, 5))).toBe('reviews-2026-03')
    })

    it('refuses a time that is not a number', () => {
        expect(() => reviewLogCollectionName(Number.NaN)).toThrow(RangeError)
    })
})

describe('appendReview', () => {
    it('adds the entry under the Review id', () => {
        const log = emptyLog()
        appendReview(log, 'review-1', entry('garden', 10, null))
        expect(log.get('review-1')).toEqual(entry('garden', 10, null))
    })

    it('refuses an id the log already holds, and leaves the first entry', () => {
        const log = emptyLog()
        appendReview(log, 'review-1', entry('garden', 10, null))
        expect(() => appendReview(log, 'review-1', entry('kitchen', 10, null))).toThrow(/already holds/)
        expect(log.get('review-1')).toEqual(entry('garden', 10, null))
    })

    it('refuses an id with characters a key cannot hold, and an entry with no rating', () => {
        const log = emptyLog()
        expect(() => appendReview(log, 'review 1', entry('garden', 10, null))).toThrow(RangeError)
        expect(() => appendReview(log, 'review-2', { ...entry('garden', 10, null), rating: 5 as never })).toThrow(TypeError)
        expect(log.keys()).toEqual([])
    })
})

describe('removeReview', () => {
    it('removes the entry, and does nothing for an id the log does not hold', () => {
        const log = emptyLog()
        appendReview(log, 'review-1', entry('garden', 10, null))
        removeReview(log, 'review-1')
        removeReview(log, 'review-2')
        expect(log.keys()).toEqual([])
    })
})

describe('reviewsOnDay', () => {
    it('counts each Flashcard once: new when first reviewed that day, otherwise a review', () => {
        const log = emptyLog()
        appendReview(log, 'r1', entry('garden', 10, null))
        appendReview(log, 'r2', entry('garden', 10, 'learning')) // a step of the same new Flashcard
        appendReview(log, 'r3', entry('kitchen', 10, 'review'))
        appendReview(log, 'r4', entry('kitchen', 10, 'relearning'))
        appendReview(log, 'r5', entry('pantry', 9, 'review')) // another day
        const tally = reviewsOnDay(log, 10)
        expect(tally.newDone).toBe(1)
        expect(tally.reviewsDone).toBe(1)
        expect([...tally.flashcards].sort()).toEqual(['garden', 'kitchen'])
    })

    it('leaves out of both counts a Flashcard whose every Review that day was of another kind', () => {
        const log = emptyLog()
        appendReview(log, 'r1', entry('garden', 10, 'learning'))
        appendReview(log, 'r2', entry('kitchen', 10, 'review'))
        const kind = (before: string | null) => (before === null ? 'new' : before === 'review' ? 'review' : 'other')
        expect(reviewsOnDay(log, 10, kind)).toEqual({ newDone: 0, reviewsDone: 1, flashcards: new Set(['garden', 'kitchen']) })
    })

    it('skips a value that is not a log entry', () => {
        const log = emptyLog()
        log.set('stray', { flashcard: 'garden', day: 10 })
        appendReview(log, 'r1', entry('kitchen', 10, null))
        expect(isReviewLogEntry(log.get('stray'))).toBe(false)
        expect(reviewsOnDay(log, 10)).toEqual({ newDone: 1, reviewsDone: 0, flashcards: new Set(['kitchen']) })
    })

    it('counts a Review given ahead of its day as reviewed, and in neither of the day’s limits', () => {
        const log = emptyLog()
        appendReview(log, 'r1', { ...entry('garden', 10, 'review'), ahead: true })
        appendReview(log, 'r2', entry('kitchen', 10, 'review'))
        expect(isReviewLogEntry(log.get('r1'))).toBe(true)
        expect(reviewsOnDay(log, 10)).toEqual({ newDone: 0, reviewsDone: 1, flashcards: new Set(['garden', 'kitchen']) })
    })
})
