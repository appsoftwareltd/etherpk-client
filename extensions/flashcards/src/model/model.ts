/**
 * What the Flashcards views read and call: the side bar's counts and lists, and a Review of one
 * scope. The live model (`flashcards-model.svelte.ts`) implements it over the graph's backlinks and
 * the person's Review History; the views know nothing of either.
 */
import type { QuotedBlock } from '@appsoftwareltd/etherpk-extension-api'

import type { Rating } from '../scheduler/fsrs'
import type { ReviewScope } from './scope'

/** How many Flashcards of a scope wait now, and what holds back the rest. */
export interface ScopeCounts {
    /** Review-phase Flashcards due today, within the daily limit. */
    due: number
    /** Flashcards never reviewed that today's limit lets through. */
    new: number
    /** Flashcards in a learning step due now. */
    learning: number
    /** Flashcards in a learning step due later today: shown early only when the person asks. */
    later: number
    /** When the next Flashcard not waiting now comes back today (a step, or a skipped one), or null. */
    nextAt: number | null
    /** Reviews due and new Flashcards held for another day, by the daily limits or by burying. */
    held: number
    /** Of `held`, the ones tomorrow's limits will not let through either. */
    limited: number
    /** Every Flashcard in the scope that can be reviewed, suspended ones included. */
    total: number
    /** Of those, the suspended ones. */
    suspended: number
    /** Marked bullets in the scope with nothing to ask yet (To finish), not counted in `total`. */
    unfinished: number
}

/** A Flashcard named in a list of the side bar: its Question's words and where it is. */
export interface ListedFlashcard {
    id: string
    document: string
    line: number
    words: string
}

/**
 * Why a Flashcard is shown as a Preview rather than reviewed, so that no answer is saved and its
 * schedule does not change: a chosen bullet's Flashcard that is not due or is suspended, or any
 * Flashcard of a Preview all.
 */
export type PreviewReason = { kind: 'not-due'; due: number } | { kind: 'suspended' } | { kind: 'all' }

/** What Review Ahead would bring: the Flashcards due on the next day that has any. */
export interface AheadOffer {
    /** That day, as the scheduler counts local days. */
    day: number
    /** The moment the first of them comes due, for naming the day. */
    at: number
    /** How many: due that day, not suspended and not reviewed today. */
    count: number
}

/** The Flashcards of one bullet, as the button after its marker in the editor describes them. */
export interface BulletFlashcards {
    /** The ids of its Flashcards that can be reviewed, in order: one, or one for each Cloze. */
    ids: string[]
    /** The bullet has nothing to ask yet: no answer and nothing highlighted. */
    unfinished: boolean
    /** The Question's words, for the Review tab's title. */
    words: string
    /** One of them is new or due, so the button reviews rather than previews. */
    dueNow: boolean
    /** When the first of them comes due, while none is due now; null otherwise. */
    nextDue: number | null
    /** Every one of them is suspended. */
    suspended: boolean
    /** Those of them that are suspended, in order: what Resume Flashcard on the marker's menu resumes. */
    suspendedIds: string[]
}

/** The Flashcard a Review shows now. */
export interface ReviewCard {
    id: string
    document: string
    line: number
    /** Its Block is a bullet, which the Flashcard Editor edits; false for a paragraph, which opens in its document. */
    bullet: boolean
    /** The bullets above it that do not give the Answer away, outermost first. */
    context: string[]
    /** What is shown before the Answer: the Question, with a Cloze's words as a blank. */
    question: QuotedBlock[]
    /** The Question once the answer is shown: a Cloze's words in place. */
    revealed: QuotedBlock[]
    /**
     * The Answer's blocks, shown under the Question once it is revealed: a Cloze's are extra
     * information, shown with the words it hides. Empty when it has none.
     */
    answer: QuotedBlock[]
    cloze: boolean
    /** When its schedule says it is due (ms since the epoch); null for a Flashcard never reviewed. */
    due: number | null
    /** Forgotten eight times or more: the Review asks the person to rewrite it. */
    leech: boolean
    lapses: number
    /** The next interval each answer would give, as its button says it. */
    intervals: Record<Rating, string>
    /** Shown as a Preview, with no answer saved, and why. Null when it is reviewed. */
    preview: PreviewReason | null
    /** Reviewed ahead of the day it is due, because the person asked: when it is due. Null otherwise. */
    ahead: { due: number } | null
}

/**
 * What the last action did that the person cannot see on the Flashcard now shown, until the next
 * action: `suspended`, so the tab confirms a Suspend, which takes the Flashcard out of view; and
 * `undone-gone`, an Undo that took back a change of a Flashcard no longer in the text, so another
 * one is shown.
 */
export type ReviewNotice = 'suspended' | 'undone-gone'

/**
 * Why the Review before this one ended without the person ending it: `deleted-elsewhere`, the
 * Review History was deleted in another tab or on another device while it was open.
 */
export type ReviewEnd = 'deleted-elsewhere'

/** The Review to offer where one ends: the Flashcards waiting now in a scope, and how many. */
export interface NextReview {
    scope: ReviewScope
    count: number
}

/** A Review of one scope, as the Review tab drives it. */
export interface ReviewSession {
    readonly scope: ReviewScope
    /** The Flashcard to show, or null when nothing is left for now. */
    readonly current: ReviewCard | null
    /** How many are left in this Review, the one shown included. */
    readonly remaining: number
    /**
     * When the next Flashcard not waiting now comes back today (a learning step, or a skipped one), or
     * null. In a chosen bullet's Review, when the first one answered Again comes back.
     */
    readonly nextAt: number | null
    /** Learning steps due later today, which `reviewEarly` shows now; in a chosen bullet's Review, those answered Again. */
    readonly early: number
    /** What `reviewAhead` would add now, or null when no later day has any. */
    readonly ahead: AheadOffer | null
    /** How many Flashcards `previewAll` would show. */
    readonly previewable: number
    /** A Preview all is running. */
    readonly previewingAll: boolean
    /** The Preview all that just ended, and how many it showed, until the person asks for something else. Null otherwise. */
    readonly previewed: { shown: number } | null
    /** A chosen bullet's Flashcards are not in the text any more, so there was nothing to show. */
    readonly lost: boolean
    /** How many Reviews of this session can be undone. */
    readonly undoable: number
    /** Why the last action did not happen, in words for the person, until the next action. */
    readonly failure: string | null
    /** What the last action did out of sight, for the tab to confirm, until the next action. */
    readonly notice: ReviewNotice | null
    /**
     * Why the Review open before this one ended, until the person starts this one (`startAgain`):
     * nothing is shown meanwhile. Null for every other Review.
     */
    readonly ended: ReviewEnd | null
    /** Start this Review, after the tab has said why the one before it ended. */
    startAgain(): void
    answer(rating: Rating): Promise<void>
    undo(): Promise<void>
    /** Show the learning steps waiting later today now, once nothing else is left: the person asked. */
    reviewEarly(): void
    /**
     * Review the Flashcards of the next day that has any, after what waits today: the person asked.
     * Each answer is saved, and the day's limits leave it alone.
     */
    reviewAhead(): void
    /** Preview every Flashcard of the scope that is not suspended, in a shuffled order, saving nothing. */
    previewAll(): void
    /** End the Preview all, or put away what it said when it ended. */
    stopPreviewAll(): void
    /** The person has seen the Preview on screen: on to the next, with nothing saved. */
    finishPreview(): void
    /** Put the current Flashcard back for an hour, with no answer. */
    skip(): void
    suspend(): Promise<void>
    /** Start the current Flashcard's schedule again, as if it were new. */
    reset(): Promise<void>
    /** Stop: the Review tab closed or changed scope. */
    close(): void
}

/** What the side bar shows and the Review tab starts from. */
export interface FlashcardsModel {
    readonly status: 'loading' | 'ready' | 'error'
    /** Why the Flashcards could not be read, in words for the person. */
    readonly error: string | null
    /** Things the person should know: a setting that could not be used, records that cannot be kept. */
    readonly notes: string[]
    /** True while the graph has Protected Documents, whose Flashcards are not reviewed. */
    readonly hasProtected: boolean
    counts(scope: ReviewScope): ScopeCounts
    /** The scope of one concept, by any of its names: an alias's is its page's. */
    conceptScope(name: string): ReviewScope
    /** Marked bullets in the scope with no Answer and no Highlight: listed, never reviewed. */
    unfinished(scope: ReviewScope): ListedFlashcard[]
    /** Flashcards in the scope forgotten eight times or more. */
    leeches(scope: ReviewScope): ListedFlashcard[]
    /** Flashcards in the scope the person suspended: never reviewed until they resume one. */
    suspended(scope: ReviewScope): ListedFlashcard[]
    /**
     * How many of the scope come on each of the next seven days, today first, as the person will
     * see them. Today is what waits now and what comes back later today. Tomorrow is what comes due
     * then with what today's limits and burying held back, as far as tomorrow's limits let through.
     */
    upcoming(scope: ReviewScope): number[]
    /** What Review Ahead would bring in the scope, or null when no later day has any. */
    ahead(scope: ReviewScope): AheadOffer | null
    /** How many Flashcards of the scope a Preview all would show: every one not suspended. */
    previewable(scope: ReviewScope): number
    /** Hear when what a marker's button would say or do changes. Returns the way to stop. */
    subscribeMarkers(listener: () => void): () => void
    /** The scope's Flashcards reviewed today, on any of the person's devices. */
    reviewedToday(scope: ReviewScope): number
    /**
     * The Flashcards of the bullet on a document's body line, or null when it holds none. With the
     * line's text as the editor holds it, null too when the text is not the Flashcard's found there:
     * the line moved, and the next scan will find it.
     */
    flashcardsAt(document: string, line: number, text?: string): BulletFlashcards | null
    /**
     * Where the first of `ids` still in the text is, as the last scan found it: its document and its
     * Block's body line. Null when none is. A chosen bullet's end screens open it (Show in document).
     */
    placeOf(ids: readonly string[]): { document: string; line: number } | null
    /**
     * Where the first of `ids` the last scan found is now, read from its document as it is, edits
     * the scan has not read yet included: the line the scan found while it still reads as the
     * Flashcard's Question, else the nearest line that does. A line typed above it moves it, and
     * the scan follows only a moment later. Null when the last scan found none of `ids`, the
     * document cannot be read, or no line reads as the Question now (its words were changed, and
     * the next scan finds it again). Edit and Show in document open it there.
     */
    placeNow(ids: readonly string[]): Promise<{ document: string; line: number } | null>
    session(scope: ReviewScope): ReviewSession
    /** Bring a suspended Flashcard back into its Reviews. */
    resume(id: string): Promise<void>
    /** Take Flashcards out of every Review until they are resumed, keeping their schedules: the marker's menu. */
    suspend(ids: readonly string[]): Promise<void>
    /**
     * The Review to offer once one of `scope` ends: for a chosen bullet, the Flashcards waiting under
     * its document's concept, else the graph's; for a concept, the graph's. Null when nothing waits
     * there, or the scope is the whole graph, whose Review is the one ending.
     */
    nextReview(scope: ReviewScope): NextReview | null
    /** Delete every Review and schedule of this person in this graph, on all their devices. */
    deleteHistory(): Promise<void>
    /** Moves on each time the Review History is deleted, so a Review started before it ends. */
    readonly generation: number
    /** Look again now, without waiting for the index. */
    refresh(): void
    /** Hear every change to what the model shows. Returns the way to stop. */
    subscribe(listener: () => void): () => void
}
