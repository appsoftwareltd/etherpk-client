/**
 * The button after a `[[Flashcard]]` marker in the editor (`context.editor.registerLinkActions`):
 *
 * - On a Flashcard that can be reviewed, **Review**: the Review tab with this bullet's Flashcards
 *   alone, a Cloze bullet's in turn. Each new or due one is reviewed, and each one not due or
 *   suspended is previewed, with nothing saved. The tooltip says which, and when one not due comes due.
 * - On an [[Unfinished Flashcard]] that is a bullet, **Add an answer**: an empty bullet under it,
 *   with the caret in it. A paragraph has no bullets under it, so one gets no button: its Flashcard
 *   is finished by highlighting the words to hide.
 * - On a bullet, **Edit Flashcard** as a row of the marker's Context Menu, with no button: the
 *   Flashcard Editor, its Question and Answer each in an editor of their own (ADR 0224).
 * - On a Flashcard that can be reviewed, **Suspend Flashcard** while any of the bullet's Flashcards
 *   is not suspended, and **Resume Flashcard** while any is: rows of the menu, never buttons.
 * - Nothing where the line holds no Flashcard: a heading or a task with the marker, say.
 *
 * They are about the Flashcard the marker makes, not the link alone (`forLine`), so a right-click
 * anywhere on the Question's line, or on another link in it, offers them as rows of its menu too,
 * as a task's rows are offered anywhere on its line.
 */
import type { LinkAction, LinkActionEditor, LinkActions } from '@appsoftwareltd/etherpk-extension-api'

import { FLASHCARD_MARKER } from '../cards/scan'
import type { BulletFlashcards } from '../model/model'
import { dueWords } from './words'

export const REVIEW_ACTION = 'flashcards.review-bullet'
export const ADD_ANSWER_ACTION = 'flashcards.add-answer'
export const EDIT_ACTION = 'flashcards.edit'
export const SUSPEND_ACTION = 'flashcards.suspend'
export const RESUME_ACTION = 'flashcards.resume'

export interface MarkerActionRuns {
    /** Open the Review tab on these Flashcards, titled with the Question's words. */
    review(ids: string[], words: string): void
    /** Add the empty answer bullet, in the editor the button was pressed in. */
    addAnswer(editor: LinkActionEditor): void
    /** Open the Flashcard Editor on the bullet at `line` of `document`. */
    edit(document: string, line: number): void
    /** Take these Flashcards out of every Review until they are resumed. */
    suspend(ids: string[]): void
    /** Bring these suspended Flashcards back into their Reviews. */
    resume(ids: string[]): void
}

/** The marker's registration: its buttons, offered on the menu of its whole line too. */
export function markerLinkActions(actions: LinkActions['actions'], subscribe: NonNullable<LinkActions['subscribe']>): LinkActions {
    return { concept: FLASHCARD_MARKER, forLine: true, actions, subscribe }
}

/** Whether a line of a document, as the editor holds it, is a bullet: what an answer can be nested under. */
export function isBulletLine(text: string): boolean {
    return /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(text)
}

export function markerActions(here: BulletFlashcards | null, runs: MarkerActionRuns, now = Date.now(), bullet = true): LinkAction[] {
    if (!here) return []
    // A row of the marker's menu, never a button: editing is now and then, and the line has its button.
    const edit: LinkAction[] = bullet ? [{ id: EDIT_ACTION, icon: 'rename', label: 'Edit Flashcard', menuOnly: true, run: (target) => runs.edit(target.document, target.line) }] : []
    if (here.unfinished) {
        if (!bullet) return []
        return [{ id: ADD_ANSWER_ACTION, icon: 'plus', label: 'Add an answer', run: (_target, editor) => runs.addAnswer(editor) }, ...edit]
    }
    const active = here.ids.filter((id) => !here.suspendedIds.includes(id))
    const suspension: LinkAction[] = [
        ...(active.length > 0 ? [{ id: SUSPEND_ACTION, icon: 'hide', label: active.length === 1 ? 'Suspend Flashcard' : `Suspend ${active.length} Flashcards`, menuOnly: true, run: () => runs.suspend(active) }] : []),
        ...(here.suspendedIds.length > 0 ? [{ id: RESUME_ACTION, icon: 'refresh', label: here.suspendedIds.length === 1 ? 'Resume Flashcard' : `Resume ${here.suspendedIds.length} Flashcards`, menuOnly: true, run: () => runs.resume(here.suspendedIds) }] : []),
    ]
    return [{ id: REVIEW_ACTION, icon: 'flashcards', label: reviewLabel(here, now), run: () => runs.review(here.ids, here.words) }, ...edit, ...suspension]
}

/** What the Review button does, as its tooltip says it: review now, or preview and why. */
function reviewLabel(here: BulletFlashcards, now: number): string {
    const what = here.ids.length === 1 ? 'this Flashcard' : `these ${here.ids.length} Flashcards`
    if (here.dueNow) return `Review ${what}`
    if (here.suspended) return `Preview ${what}: suspended`
    if (here.nextDue !== null) return `Preview ${what}: due ${dueWords(here.nextDue, now)}`
    return `Preview ${what}`
}
