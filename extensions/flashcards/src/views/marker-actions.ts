/**
 * The button after a `[[Flashcard]]` marker in the editor (`context.editor.registerLinkActions`):
 *
 * - On a Flashcard that can be reviewed, **Review**: the Review tab with this bullet's Flashcards
 *   alone, a Cloze bullet's in turn. Each new or due one is reviewed, and each one not due or
 *   suspended is previewed, with nothing saved. The tooltip says which, and when one not due comes due.
 * - On an [[Unfinished Flashcard]] that is a bullet, **Add an answer**: an empty bullet under it,
 *   with the caret in it. A paragraph has no bullets under it, so one gets no button: its Flashcard
 *   is finished by highlighting the words to hide.
 * - Nothing where the line holds no Flashcard: a heading or a task with the marker, say.
 */
import type { LinkAction, LinkActionEditor } from '@appsoftwareltd/etherpk-extension-api'

import type { BulletFlashcards } from '../model/model'
import { dueWords } from './words'

export const REVIEW_ACTION = 'flashcards.review-bullet'
export const ADD_ANSWER_ACTION = 'flashcards.add-answer'

export interface MarkerActionRuns {
    /** Open the Review tab on these Flashcards, titled with the Question's words. */
    review(ids: string[], words: string): void
    /** Add the empty answer bullet, in the editor the button was pressed in. */
    addAnswer(editor: LinkActionEditor): void
}

/** Whether a line of a document, as the editor holds it, is a bullet: what an answer can be nested under. */
export function isBulletLine(text: string): boolean {
    return /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(text)
}

export function markerActions(here: BulletFlashcards | null, runs: MarkerActionRuns, now = Date.now(), bullet = true): LinkAction[] {
    if (!here) return []
    if (here.unfinished) {
        if (!bullet) return []
        return [{ id: ADD_ANSWER_ACTION, icon: 'plus', label: 'Add an answer', run: (_target, editor) => runs.addAnswer(editor) }]
    }
    return [{ id: REVIEW_ACTION, icon: 'flashcards', label: reviewLabel(here, now), run: () => runs.review(here.ids, here.words) }]
}

/** What the Review button does, as its tooltip says it: review now, or preview and why. */
function reviewLabel(here: BulletFlashcards, now: number): string {
    const what = here.ids.length === 1 ? 'this Flashcard' : `these ${here.ids.length} Flashcards`
    if (here.dueNow) return `Review ${what}`
    if (here.suspended) return `Preview ${what}: suspended`
    if (here.nextDue !== null) return `Preview ${what}: due ${dueWords(here.nextDue, now)}`
    return `Preview ${what}`
}
