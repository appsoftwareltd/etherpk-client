/**
 * The Review log: every [[Review]] a person gives, kept beside the schedule in [[Personal Records]].
 * It feeds the day's tallies (how many new Flashcards and reviews today), statistics and, later, the
 * parameter optimizer.
 *
 * Each month has a collection of its own, `reviews-YYYY-MM`, named for the local month of the
 * Review, so a month's statistics read one collection and an old month can be dropped whole. An
 * entry's key is the Review's id, random and unique, so only the device that gave the Review ever
 * sets it. An entry is never changed. Only an undo of its Review removes it (review-history.ts).
 */
import type { Rating } from '../scheduler/fsrs'
import { isRecordKeyText, type RecordCollection } from './record-collection'

/** One Review. `before` is the schedule the answer was given on (null for a Flashcard never reviewed), `after` the one it gave. */
export interface ReviewLogEntry<S> {
    flashcard: string
    device: string
    /** When the answer was given, in ms since the epoch, by the device's clock. */
    at: number
    rating: Rating
    /** The local day of the answer, as the scheduler counts days. */
    day: number
    before: S | null
    after: S
    /**
     * The Flashcard was reviewed ahead of the day it was due, because the person asked to: it is
     * reviewed that day, and the day's limits leave it alone. Left out of any other Review.
     */
    ahead?: true
}

const RATINGS: ReadonlySet<unknown> = new Set([1, 2, 3, 4])

/** The name of the log collection that holds a Review given at `ms`: `reviews-` and its local year and month. */
export function reviewLogCollectionName(ms: number): string {
    if (!Number.isFinite(ms)) throw new RangeError(`A Review's time must be a number of milliseconds, not ${ms}.`)
    const date = new Date(ms)
    const month = String(date.getMonth() + 1).padStart(2, '0')
    return `reviews-${String(date.getFullYear()).padStart(4, '0')}-${month}`
}

/** Whether `value` has the shape of a log entry. The schedules are the scheduler's, and are not looked into. */
export function isReviewLogEntry(value: unknown): value is ReviewLogEntry<unknown> {
    if (typeof value !== 'object' || value === null) return false
    const entry = value as Record<string, unknown>
    return (
        typeof entry.flashcard === 'string' &&
        typeof entry.device === 'string' &&
        typeof entry.at === 'number' &&
        Number.isFinite(entry.at) &&
        RATINGS.has(entry.rating) &&
        Number.isInteger(entry.day) &&
        'before' in entry &&
        entry.after !== undefined
    )
}

/**
 * Adds a Review to its month's log under `reviewId`. An id already in the log is refused: an entry
 * is never changed, so a second write under one id is a fault in the caller (an id reused, or one
 * Review written twice), and would leave the log holding one of two Reviews.
 */
export function appendReview<S>(log: RecordCollection, reviewId: string, entry: ReviewLogEntry<S>): void {
    if (!isRecordKeyText(reviewId)) throw new RangeError(`A Review id may hold only letters, digits, ".", "_", ":" and "-", not "${reviewId}".`)
    if (!isReviewLogEntry(entry)) throw new TypeError(`The Review ${reviewId} is not a log entry: it needs a Flashcard, a device, a time, a rating from 1 to 4, a day and the schedule the Review gave.`)
    if (log.get(reviewId) !== undefined) throw new Error(`The Review log already holds a Review with the id ${reviewId}, and an entry is never changed.`)
    log.transact(() => log.set(reviewId, entry))
}

/** Removes a Review's entry, as its undo does. Nothing happens when the log does not hold it. */
export function removeReview(log: RecordCollection, reviewId: string): void {
    if (log.get(reviewId) === undefined) return
    log.transact(() => log.remove(reviewId))
}

/** How a day's tally counts a Review, from the schedule it was given on. */
export type ReviewKind = 'new' | 'review' | 'other'

/** What a person did on one day, for the Review queue. */
export interface DayTally {
    /** Flashcards seen for the first time that day. */
    newDone: number
    /** Other Flashcards that came up for review that day. */
    reviewsDone: number
    /** Every Flashcard reviewed that day. */
    flashcards: Set<string>
}

/**
 * The tally of `day` from its month's log, every device's Reviews together. Each Flashcard counts
 * once: as new when one of its Reviews that day was `'new'`, otherwise as a review when one was
 * `'review'`, and in neither count when every one was `'other'` (a learning step, say), which the
 * day's limits leave alone. A Review given ahead of its day is `'other'` whatever its schedule. `kind` decides from the schedule a Review was given on. By default a
 * Review of a Flashcard with no schedule is new and every other one a review. An entry of another
 * shape (a later version's, say) is left out.
 */
export function reviewsOnDay<S>(log: RecordCollection, day: number, kind: (before: S | null) => ReviewKind = (before) => (before === null ? 'new' : 'review')): DayTally {
    const flashcards = new Set<string>()
    const fresh = new Set<string>()
    const reviewed = new Set<string>()
    for (const key of log.keys()) {
        const entry = log.get(key)
        if (!isReviewLogEntry(entry) || entry.day !== day) continue
        flashcards.add(entry.flashcard)
        const counted = entry.ahead === true ? 'other' : kind(entry.before as S | null)
        if (counted === 'new') fresh.add(entry.flashcard)
        else if (counted === 'review') reviewed.add(entry.flashcard)
    }
    let reviewsDone = 0
    for (const flashcard of reviewed) if (!fresh.has(flashcard)) reviewsDone++
    return { newDone: fresh.size, reviewsDone, flashcards }
}
