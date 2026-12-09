/**
 * What an editor inside a dialog draws differently (Editor Content Rules → Editors inside a dialog,
 * 2026-12-08): the [[Flashcard Editor]]'s Question and Answer, Create a Flashcard's fields and the
 * [[Task Editor]]'s parts, each an [[Embedded Editor]] in a box that may be a line tall.
 *
 * - **Popups at full size.** A completion, the Command Menu, the Date Picker, the table size and the
 *   concept picker are bounded by the window, never by the field's own scroller, which held a popup
 *   in the Question to 40px (`popover-menu.ts`, `tooltipsOverWindow`). CodeMirror still flips each
 *   one above or below the text, and keeps it inside the window.
 * - **No fold chevron.** The fold column is not kept (`--gk-fold-column`, app.css), as on a phone: a
 *   chevron in the dialog's narrow margin sat beside the Question, which has nothing to fold. The dot
 *   and Ctrl+. still fold in the Answer.
 * - **The Question's words at the box's edge.** With no bookmark band and no fold column, a field of
 *   one Block's words keeps a text box's padding, so its words start where a text box's do.
 *
 * The {@link editorInDialog} facet says the rest of the stack is in a dialog: a link to a file and a
 * picture leave out the buttons that open the file in the workspace behind the dialog, and Delete
 * (`asset-link.ts`, `image-embed.ts`).
 */
import { type EditorState, type Extension, Facet, Prec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import { tooltipsOverWindow } from './augmentations/popover-menu'

/** Whether the editor is inside a dialog. */
export const editorInDialog = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/** Whether `state`'s editor is inside a dialog. */
export function isInDialog(state: EditorState): boolean {
    return state.facet(editorInDialog)
}

/** No fold column: no chevron is drawn in it, and the padding does not keep room for one. */
const noFoldColumn = EditorView.theme({ '&': { '--gk-fold-column': '0px' } })

/**
 * A field of one Block's words keeps a text box's padding (`gk-input`, controls.css): its words start
 * at the box's edge, as a text box's do. Highest, over the document's own padding (`cm-document.ts`).
 */
const textBoxPadding = Prec.highest(EditorView.theme({ '.cm-content': { padding: '0.5rem 0.75rem' } }))

/** The editor inside a dialog; `words` for a field of one Block's words, the Question. */
export function inDialog(words: boolean): Extension {
    return [editorInDialog.of(true), tooltipsOverWindow.of(true), noFoldColumn, words ? textBoxPadding : []]
}
