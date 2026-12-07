/**
 * Today's Review queue: which Flashcards to show now, in what order, and how many of each kind are
 * left, from the Flashcards' states and what the person has done today. Pure: the moment and the
 * day's tallies are passed in, so the queue is rebuilt after every answer from fresh inputs.
 *
 * The rules, decided with the owner and following Anki's defaults:
 * - Learning and relearning steps whose moment has come go first, earliest first, with no limit.
 * - Then the due reviews, longest-waiting first, up to the day's review allowance, with new
 *   Flashcards spread evenly among them, first-found first, up to the day's new allowance.
 * - A step is never shown before its moment by itself. The steps waiting later today are listed
 *   apart (`waiting`), so the Review can offer them early when the person asks, and the counts say
 *   when the next one comes. (Anki shows a step up to 20 minutes early once nothing else is left;
 *   the owner chose to wait and offer instead, since a Flashcard answered Good coming straight back
 *   reads as a fault.)
 * - A suspended Flashcard never comes; a skipped one waits until its hour is up.
 * - With burying on, the other Flashcards of a bullet (its Clozes share a sibling) wait until
 *   tomorrow once one of them is reviewed or picked today. A Flashcard never buries itself, so one
 *   Reset after its Review today comes back. Learning steps are never held back.
 * - A leech (forgotten 8 times or more) is marked, still shown, and never suspended by itself.
 */
import { localDay } from './days'
import { isDue, type FlashcardState } from './fsrs'

/** A Flashcard as the queue sees it. */
export interface QueueFlashcard {
    readonly id: string
    /** The document and line of the Flashcard's bullet: the Clozes of one bullet share it. */
    readonly sibling: string
    /** Null for a Flashcard never reviewed. */
    readonly state: FlashcardState | null
    readonly suspended: boolean
    /** Skip puts a Flashcard back for an hour, with no answer: it waits until this moment. */
    readonly skippedUntil?: number
    /** When the Flashcard was first found, so new ones come in the order they were written. */
    readonly firstSeen: number
}

export interface QueueSettings {
    readonly newPerDay: number
    readonly reviewsPerDay: number
    /** Leave a bullet's other Flashcards until tomorrow once one has come up today. */
    readonly buryRelated: boolean
}

/** What the person has already done today. */
export interface DoneToday {
    readonly newDone: number
    readonly reviewsDone: number
    /** The bullets reviewed today, each with the ids of its Flashcards reviewed today. */
    readonly reviewedSiblingsToday: ReadonlyMap<string, ReadonlySet<string>>
}

export type QueueKind = 'learning' | 'review' | 'new'

export interface QueueEntry {
    readonly flashcard: QueueFlashcard
    readonly kind: QueueKind
    /** Forgotten `LEECH_LAPSES` times or more: worth rewording. */
    readonly leech: boolean
}

export interface QueueCounts {
    /** Reviews in the queue. */
    readonly due: number
    /** New Flashcards in the queue. */
    readonly new: number
    /** Learning and relearning steps due now. */
    readonly learning: number
    /**
     * When the next Flashcard not in the queue comes back today: a step due later, or a skipped one
     * whose hour runs out. Null when none will.
     */
    readonly nextAt: number | null
    /** Reviews due and new Flashcards held back for another day, by the day's limits or by burying. */
    readonly held: number
    /** Of `held`, the reviews due. */
    readonly heldReviews: number
    /** Of `held`, the new Flashcards. */
    readonly heldNew: number
}

export interface Queue {
    /** What to show now, in order. */
    readonly entries: readonly QueueEntry[]
    /** Steps due later today, earliest first: shown only when the person asks to see them early. */
    readonly waiting: readonly QueueEntry[]
    readonly counts: QueueCounts
}

export const LEECH_LAPSES = 8

export function isLeech(state: FlashcardState | null): boolean {
    return state !== null && state.lapses >= LEECH_LAPSES
}

function assertCount(value: number, name: string): void {
    if (!Number.isInteger(value) || value < 0) throw new RangeError(`${name} must be a whole number of 0 or more, not ${value}.`)
}

/** Earliest due first; then first found, then id, so equal inputs in any order give one queue. */
function byDue(a: QueueFlashcard, b: QueueFlashcard): number {
    return a.state!.due - b.state!.due || byFirstSeen(a, b)
}

function byFirstSeen(a: QueueFlashcard, b: QueueFlashcard): number {
    return a.firstSeen - b.firstSeen || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/**
 * `extra` spread evenly through `main`: each item is placed at its fraction of the way through its
 * own list, and the two lists merged by those fractions, `main` first on a tie. Four reviews and
 * two new Flashcards give review, new, review, review, new, review.
 */
function spread<T>(main: readonly T[], extra: readonly T[]): T[] {
    const merged: T[] = []
    let i = 0
    let j = 0
    while (i < main.length || j < extra.length) {
        const mainAt = i < main.length ? (i + 1) / (main.length + 1) : Number.POSITIVE_INFINITY
        const extraAt = j < extra.length ? (j + 1) / (extra.length + 1) : Number.POSITIVE_INFINITY
        if (mainAt <= extraAt) merged.push(main[i++])
        else merged.push(extra[j++])
    }
    return merged
}

/** The queue at `now`. */
export function buildQueue(flashcards: readonly QueueFlashcard[], now: number, settings: QueueSettings, done: DoneToday): Queue {
    assertCount(settings.newPerDay, 'New Flashcards a day')
    assertCount(settings.reviewsPerDay, 'Reviews a day')
    assertCount(done.newDone, 'New Flashcards done today')
    assertCount(done.reviewsDone, 'Reviews done today')

    const learningNow: QueueFlashcard[] = []
    const learningLater: QueueFlashcard[] = []
    const reviews: QueueFlashcard[] = []
    const fresh: QueueFlashcard[] = []
    /** When each skipped Flashcard's hour runs out. */
    const skippedBack: number[] = []
    for (const flashcard of flashcards) {
        if (flashcard.suspended) continue
        if (flashcard.skippedUntil !== undefined && flashcard.skippedUntil > now) {
            skippedBack.push(flashcard.skippedUntil)
            continue
        }
        const state = flashcard.state
        if (state === null || state.phase === 'new') fresh.push(flashcard)
        else if (state.phase === 'review') {
            if (isDue(state, now)) reviews.push(flashcard)
        } else if (state.due <= now) learningNow.push(flashcard)
        else learningLater.push(flashcard)
    }
    for (const list of [learningNow, learningLater, reviews]) list.sort(byDue)
    fresh.sort(byFirstSeen)

    // The bullets already taken today, each with the Flashcards that took it. Every Flashcard in its
    // steps takes its bullet, whether its step is due now or later today, so a sibling in review or
    // new waits for tomorrow. A Flashcard is held back only by a bullet another Flashcard took.
    const bury = settings.buryRelated
    const taken = new Map<string, Set<string>>()
    const take = (sibling: string, id: string) => {
        const by = taken.get(sibling)
        if (by) by.add(id)
        else taken.set(sibling, new Set([id]))
    }
    if (bury) {
        for (const [sibling, ids] of done.reviewedSiblingsToday) for (const id of ids) take(sibling, id)
        for (const flashcard of [...learningNow, ...learningLater]) take(flashcard.sibling, flashcard.id)
    }
    const buried = (flashcard: QueueFlashcard) => {
        const by = taken.get(flashcard.sibling)
        return by !== undefined && [...by].some((id) => id !== flashcard.id)
    }

    /** Up to `limit` of `candidates`, in order, skipping (and not counting) those buried. */
    const pick = (candidates: readonly QueueFlashcard[], limit: number) => {
        const picked: QueueFlashcard[] = []
        for (const flashcard of candidates) {
            if (picked.length >= limit) break
            if (bury && buried(flashcard)) continue
            picked.push(flashcard)
            if (bury) take(flashcard.sibling, flashcard.id)
        }
        return picked
    }
    // Reviews pick before new ones, so a review holds back a new Cloze of its bullet, not the reverse.
    const dueReviews = pick(reviews, Math.max(0, settings.reviewsPerDay - done.reviewsDone))
    const newOnes = pick(fresh, Math.max(0, settings.newPerDay - done.newDone))

    const entry = (flashcard: QueueFlashcard, kind: QueueKind): QueueEntry => ({ flashcard, kind, leech: isLeech(flashcard.state) })
    const reviewEntries = dueReviews.map((flashcard) => entry(flashcard, 'review'))
    const newEntries = newOnes.map((flashcard) => entry(flashcard, 'new'))
    const entries = [...learningNow.map((flashcard) => entry(flashcard, 'learning')), ...spread(reviewEntries, newEntries)]

    const comingBack = [...learningLater.map((flashcard) => flashcard.state!.due), ...skippedBack]

    return {
        entries,
        waiting: learningLater.map((flashcard) => entry(flashcard, 'learning')),
        counts: {
            due: reviewEntries.length,
            new: newEntries.length,
            learning: learningNow.length,
            nextAt: comingBack.length > 0 ? Math.min(...comingBack) : null,
            held: reviews.length - dueReviews.length + fresh.length - newOnes.length,
            heldReviews: reviews.length - dueReviews.length,
            heldNew: fresh.length - newOnes.length,
        },
    }
}

/**
 * How many Flashcards come due on each of the `days` days from `today` (a local day number), for
 * the side bar's forecast. One overdue counts today. New and suspended Flashcards are left out: a
 * new one comes when the day's allowance lets it, not on a date.
 */
export function forecast(flashcards: readonly QueueFlashcard[], today: number, days = 7): number[] {
    if (!Number.isInteger(days) || days < 1) throw new RangeError(`A forecast covers 1 day or more, not ${days}.`)
    const counts = new Array<number>(days).fill(0)
    for (const { state, suspended } of flashcards) {
        if (suspended || state === null || state.phase === 'new') continue
        const index = Math.max(0, localDay(state.due) - today)
        if (index < days) counts[index]++
    }
    return counts
}

/**
 * `items` in their order, with two of one bullet (the same `sibling`) never next to each other
 * while an item of another bullet is still to come: each place takes the first item left whose
 * bullet differs from the one before it, or the first left when every one shares it.
 */
export function keepSiblingsApart<T>(items: readonly T[], sibling: (item: T) => string): T[] {
    const left = [...items]
    const ordered: T[] = []
    while (left.length > 0) {
        const last = ordered.at(-1)
        const index = last === undefined ? 0 : left.findIndex((item) => sibling(item) !== sibling(last))
        ordered.push(...left.splice(index === -1 ? 0 : index, 1))
    }
    return ordered
}

/**
 * How many Flashcards tomorrow will bring: what comes due then with what today held back, as far as
 * tomorrow's allowances let through. A day never shows more than it can bring.
 */
export function comingTomorrow(dueTomorrow: number, heldReviews: number, heldNew: number, settings: Pick<QueueSettings, 'newPerDay' | 'reviewsPerDay'>): number {
    return Math.min(settings.reviewsPerDay, dueTomorrow + heldReviews) + Math.min(settings.newPerDay, heldNew)
}
