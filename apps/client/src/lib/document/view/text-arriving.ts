/**
 * An editor drawn before its document's text has arrived takes none of the person's edits until it
 * has. A document opened for the first time is read after its editor is drawn: the editor shows an
 * empty buffer, which is not the document. On a folder graph the text that arrives replaces the
 * buffer (`filesystem-store.ts`, the first read), so a word typed in the wait showed, then went
 * when the text landed, and was never saved (found 2026-12-08). An editor showing part of a document
 * (the Flashcard Editor, the Task Editor) shows nothing in the wait, and refused every key as if its
 * part were gone.
 *
 * So while the text arrives the editor is read-only and drops the person's edits (typing, a paste, a
 * key's command), saying nothing, since nothing was wrong with them: the View's loading state says
 * what is happening once the wait is long enough to notice. The keys that would write keep the
 * keyboard where it is: Tab is the editor's, not the browser's move to the next control, but in a field
 * of one Block's words, where Tab is a focus key. The text
 * arriving passes, and so does a collaborator's change (`notArriving`). `DocumentView.svelte` decides
 * whether an editor waits and ends the wait (`endTextWait`) when the store says the text is there,
 * whether the read worked or not: a file that could not be read leaves the editor as it was before
 * this, with the store refusing to save over it.
 */
import { Compartment, EditorState, type Extension, Facet, Prec, type Transaction, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

import { collaborative, EXTERNAL } from './cm-document'
import { oneBlockEnter } from './one-block'
import { isOwnEditing } from './own-editing'
import { typesCharacter } from './typed-key'

/**
 * The wait, held in a compartment: emptied when the text has arrived (`endTextWait`), so nothing of it
 * is left in the editor afterwards. Nothing it provides can mask a `readOnly` another extension sets
 * (CodeMirror takes the first `readOnly` value, not any of them), and the reconfiguration is what makes
 * a widget drawn read-only in the wait (an Interactive Fence's edit controls, an image's handles) draw
 * itself again, writable.
 */
const wait = new Compartment()

/** Present while the editor waits: what `waitingForText` reads. */
const waitingFacet = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/**
 * Whether an editor waits for its document's text before it takes edits: only while its document
 * shows nothing and the store is still `loading` it. A remount over text that is already there has
 * nothing to wait for. A store that replaces its buffer with the text it reads (a folder graph) would
 * drop what was typed meanwhile. A `shared` text merges it (`server-document-store.test.ts`), so a
 * tab on a synced document does not wait; an editor showing a `part` of a document does, shared or
 * not, since it has no lines to edit until the text is there.
 */
export function editorWaits({ loading, empty, shared, part }: { loading: boolean; empty: boolean; shared: boolean; part: boolean }): boolean {
    return loading && empty && (!shared || part)
}

/** Whether `state`'s editor is still waiting for its document's text. */
export function waitingForText(state: EditorState): boolean {
    return state.facet(waitingFacet)
}

/**
 * Whether a change made while the editor waits is not the text arriving. The store delivers the text
 * marked `EXTERNAL`. In an editor bound to a shared text the binding delivers it, and a
 * collaborator's change, with no mark at all, so there only the person's own editing is known not to
 * be it (`cm-document.ts`, `collaborative`). A key's command there makes a change with no user event
 * too, so the keys that write never reach the commands (`writes`, below), the Command Bar's editing
 * buttons are off while the editor is read-only (`bodyWritable`), and the host's own writes into a
 * part editor wait for the text before they are made (`BlocksField.svelte`, `whenTextArrived`).
 * Elsewhere every other change is dropped, a key's command that names no user event among them.
 */
function notArriving(tr: Transaction): boolean {
    return !tr.startState.facet(collaborative) || isOwnEditing(tr)
}

/** The keys whose default would write, or move the keyboard out of the editor: a character, and the editing keys. */
function writes(event: KeyboardEvent): boolean {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false
    return typesCharacter(event) || ['Enter', 'Tab', 'Backspace', 'Delete'].includes(event.key)
}

/** What the editor is while it waits. */
const waiting: Extension = [
    waitingFacet.of(true),
    Prec.highest(EditorState.readOnly.of(true)),
    Prec.highest(EditorState.transactionFilter.of((tr) => (tr.docChanged && !tr.annotation(EXTERNAL) && notArriving(tr) ? [] : tr))),
    Prec.highest(
        EditorView.domEventHandlers({
            // Escape then Tab still leaves the editor: CodeMirror lets that Tab go before any handler runs.
            // In a field of one Block's words Tab is a focus key in the wait too (`tabIsFocusKey`).
            keydown(event, view) {
                if (!writes(event) || (event.key === 'Tab' && oneBlockEnter(view.state) !== null)) return false
                event.preventDefault()
                return true
            },
        }),
    ),
]

/**
 * The wait for the document's text, from the editor's start when `waiting`; an editor that does not
 * wait holds an empty compartment. Registered after `shown-range` (`editor-extensions.ts`): filters run
 * from the last registered back, so this one drops an edit before an editor showing part of a
 * document would judge it against a part that has no lines yet.
 */
export function textArriving(waitsAtStart: boolean): Extension {
    return wait.of(waitsAtStart ? waiting : [])
}

/** The document's text is there, or could not be read: the editor takes edits from now on. */
export function endTextWait(): TransactionSpec {
    return { effects: wait.reconfigure([]) }
}
