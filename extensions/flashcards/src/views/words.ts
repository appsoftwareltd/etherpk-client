/**
 * The words the side bar, the Review tab and the editor's buttons share for times and counts, so the
 * same state reads the same wherever it is said.
 */
import type { AheadOffer, NextReview, ScopeCounts } from '../model/model'

/**
 * How long until something comes back, as the Review tab and the side bar say it ("comes back in
 * 10 minutes"): whole minutes, rounded up so a step never reads as due sooner than it is, then hours.
 * The answer buttons say their intervals with `formatInterval`, whose "5.5 minutes" is the step itself.
 */
export function comesBackIn(ms: number): string {
    const minutes = Math.max(1, Math.ceil(ms / 60_000))
    if (minutes < 60) return minutes === 1 ? '1 minute' : `${minutes} minutes`
    const hours = Math.round((minutes / 60) * 10) / 10
    return hours === 1 ? '1 hour' : `${hours} hours`
}

const HOUR = 3_600_000

function dayStart(ms: number, daysOn = 0): number {
    const date = new Date(ms)
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysOn).getTime()
}

/** When a moment is, in parts: a time of day today, tomorrow, or a day and date. */
function dueParts(due: number, now: number): { preposition: 'at' | 'on' | ''; words: string } {
    // A time today, and a step that crosses midnight within a few hours: "tomorrow" would read as a day away.
    if (dayStart(due) <= dayStart(now) || due - now < 3 * HOUR) return { preposition: 'at', words: new Date(due).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }
    if (dayStart(due) === dayStart(now, 1)) return { preposition: '', words: 'tomorrow' }
    return { preposition: 'on', words: new Date(due).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) }
}

/**
 * When a Flashcard that is not due comes due, as the button after its marker says it: "at 14:35"
 * today, "tomorrow", then the day and date ("on Friday 11 December"), written as the device's
 * calendar writes them. A time of day and not "in 10 minutes", so the words stay true while they
 * are on screen.
 */
export function dueWords(due: number, now: number): string {
    const { preposition, words } = dueParts(due, now)
    return preposition === '' ? words : `${preposition} ${words}`
}

/** The same moment after "until": "14:35", "tomorrow", "Friday 11 December". */
export function untilWords(due: number, now: number): string {
    return dueParts(due, now).words
}

/** Whose Flashcards Review Ahead brings, as its button says it: "tomorrow's", "Friday's", "19 December's". */
export function aheadDayWords(at: number, now: number): string {
    if (dayStart(at) <= dayStart(now, 1)) return "tomorrow's"
    const date = new Date(at)
    if (dayStart(at) <= dayStart(now, 6)) return `${date.toLocaleDateString(undefined, { weekday: 'long' })}'s`
    return `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}'s`
}

/**
 * The Review Ahead button: "Review tomorrow's 3 now", or "… too" while Flashcards still wait today,
 * which come first in the same Review.
 */
export function aheadButtonWords(offer: AheadOffer, now: number, waitingToday: boolean): string {
    return `Review ${aheadDayWords(offer.at, now)} ${offer.count} ${waitingToday ? 'too' : 'now'}`
}

/** The button that shows the learning steps waiting later today now. */
export function earlyButtonWords(early: number): string {
    return early === 1 ? 'Review it now' : `Review those ${early} now`
}

/** When the Flashcards not waiting now come back today: the steps counted, or a skipped one alone. */
export function comesBackWords(later: number, nextAt: number, now: number): string {
    const wait = comesBackIn(nextAt - now)
    if (later > 1) return `${later} Flashcards come back today, the first in ${wait}.`
    if (later === 1) return `1 Flashcard comes back in ${wait}.`
    return `The next Flashcard comes back in ${wait}.`
}

/**
 * Why nothing waits in a scope now, and when the next come: one sentence, the same in the side bar
 * and at the end of a Review.
 */
export function restWords(counts: ScopeCounts, upcoming: readonly number[], ahead: AheadOffer | null, now: number): string {
    if (counts.total === 0) return counts.unfinished > 0 ? 'Nothing here can be reviewed yet.' : 'There are no Flashcards here yet.'
    if (counts.suspended === counts.total) return 'Every Flashcard here is suspended.'
    if (counts.nextAt !== null) return comesBackWords(counts.later, counts.nextAt, now)
    const first = upcoming.slice(1).findIndex((count) => count > 0)
    if (first !== -1) {
        const count = upcoming[first + 1]
        const noun = count === 1 ? 'Flashcard comes' : 'Flashcards come'
        return first === 0 ? `${count} ${noun} tomorrow.` : `${count} ${noun} in ${first + 1} days.`
    }
    if (ahead) return `The next Flashcard comes on ${new Date(ahead.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.`
    return 'Nothing comes due in the next week.'
}

/** What a Review says when nothing is left for now: that it is over, then why and when the next come. */
export function doneWords(counts: ScopeCounts, upcoming: readonly number[], ahead: AheadOffer | null, now: number): string {
    const rest = restWords(counts, upcoming, ahead, now)
    if (counts.total === 0) return counts.unfinished > 0 ? rest : `${rest} To make one, add [[Flashcard]] to the end of a block.`
    if (counts.suspended === counts.total) return `${rest} Resume one from the side bar to review it.`
    return `${counts.nextAt !== null ? 'Nothing else is due now.' : 'Nothing else is due here today.'} ${rest}`
}

/** What the daily limits hold past tomorrow, or null when they hold nothing. */
export function limitWords(limited: number): string | null {
    if (limited <= 0) return null
    return limited === 1 ? '1 more waits for the daily limits.' : `${limited} more wait for the daily limits.`
}

/**
 * What a Review of chosen Flashcards (the button after a marker) says when nothing is left for now:
 * when the ones answered Again come back, while any waits, or that it is done. `count` is how many
 * were chosen, `waiting` how many answered Again wait for their step, and `nextAt` when the first comes.
 */
export function chosenDoneWords(count: number, waiting: number, nextAt: number | null, now: number): string {
    if (waiting > 0 && nextAt !== null) return count === 1 ? `This Flashcard comes back in ${comesBackIn(nextAt - now)}.` : comesBackWords(waiting, nextAt, now)
    return count === 1 ? 'Done with this Flashcard.' : `Done with these ${count} Flashcards.`
}

/** The button that starts the Review of what waits elsewhere: "Review the 3 due under Garden". */
export function nextReviewWords(next: NextReview): string {
    const count = next.count === 1 ? 'one' : String(next.count)
    return next.scope.kind === 'concept' ? `Review the ${count} due under ${next.scope.name}` : `Review the ${count} due in this graph`
}

/**
 * What Suspend or Resume did, said where nothing else shows it: the Review tab after Suspend, and a
 * notice after the marker's menu rows.
 */
export function suspendedWords(count: number, suspended: boolean): string {
    if (suspended) return count === 1 ? 'Suspended. It will not come up until you resume it.' : `Suspended ${count} Flashcards. They will not come up until you resume them.`
    return count === 1 ? 'Resumed. It comes up for review again.' : `Resumed ${count} Flashcards. They come up for review again.`
}

/**
 * What the Review tab says after the Review History was deleted in another tab or on another device
 * while a Review was open: that Review ended, and every Flashcard is new again.
 */
export const DELETED_ELSEWHERE_WORDS = 'Your Review History was deleted in another tab or on another device, so this Review ended. Every Flashcard starts again as new.'

/** What the Review tab says after an Undo of a change to a Flashcard that is no longer in the notes. */
export const UNDONE_GONE_WORDS = 'Undone. That Flashcard is no longer in your notes, so the Review goes on with the next one.'
