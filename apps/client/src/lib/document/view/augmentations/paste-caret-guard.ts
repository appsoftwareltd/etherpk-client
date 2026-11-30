/**
 * Augmentation: straight after a paste, the caret stays where the paste left it until the person
 * moves it.
 *
 * CodeMirror takes any change of the page's selection that it did not make as the person's own, and
 * moves the caret to it. Chrome on Android changes the page's selection by itself a few milliseconds
 * after **Paste** from its long-press menu: with no touch, key or text in between, the selection
 * lands elsewhere in the document. Recorded on a Pixel 8 in Chrome 158 on 2026-11-30, in an editor
 * read through an EditContext (Phone Keyboards In The Editor): a paste left the caret at the end of
 * the pasted text, and 7 ms later the page's selection was beside a map four lines up, whose text the
 * caret then showed. A paste from GBoard's clipboard strip is typed in, raises no paste event and no
 * such move.
 *
 * So a caret move that CodeMirror read from the page (`select`, with no change) is refused while a
 * paste is settling: for {@link PASTE_SETTLE_MS} after the paste event, or until a key goes down or
 * the page is touched, whichever is first. The refused move becomes a transaction that sets the
 * caret where it already is, which makes the view write the caret back over the page's selection.
 * The time limit keeps a move that raises no event in the page (a caret dragged with the keyboard's
 * space bar, an assistive tool) from being refused for long.
 */
import { EditorState, type Extension, Prec, Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

/** How long after a paste event the page's own selection changes are not the person's. Chrome's came 7 to 15 ms after. */
export const PASTE_SETTLE_MS = 1000

/** When the editor last took a paste, with no key or touch since: one for each editor. */
export class PasteMoment {
    private at: number | null = null

    /** A paste event reached the editor. */
    pasted(now: number): void {
        this.at = now
    }

    /** A key went down or the page was touched: what the selection does next is the person's. */
    gesture(): void {
        this.at = null
    }

    /** Whether a paste is still settling at `now`. */
    settling(now: number): boolean {
        return this.at !== null && now - this.at <= PASTE_SETTLE_MS
    }
}

/** Whether a transaction is a caret move CodeMirror read from the page's selection: `select` alone, with no change. */
function pageSelectionMove(tr: Transaction): boolean {
    return tr.selection !== undefined && !tr.docChanged && tr.annotation(Transaction.userEvent) === 'select'
}

/**
 * The filter: while a paste is settling, a caret move read from the page sets the caret where it
 * already is. Out of the history, as a caret the app places is.
 */
export function keepCaretAfterPaste(moment: PasteMoment, now: () => number = Date.now): Extension {
    return EditorState.transactionFilter.of((tr) => {
        if (!pageSelectionMove(tr) || !moment.settling(now())) return tr
        return { selection: tr.startState.selection, annotations: Transaction.addToHistory.of(false) }
    })
}

/** The guard. Mounted in the editor's feature stack (editor-extensions.ts). */
export function pasteCaretGuard(): Extension {
    const moment = new PasteMoment()
    const gesture = () => moment.gesture()
    return [
        // Observers, which run before every handler: the paste routes after this one prevent the
        // event's default, and none of them stops it reaching here.
        EditorView.domEventObservers({
            paste: () => moment.pasted(Date.now()),
            keydown: gesture,
            pointerdown: gesture,
            touchstart: gesture,
            mousedown: gesture,
            compositionstart: gesture,
        }),
        // Lowest precedence runs first among transaction filters, so the move is refused before any
        // other filter acts on a caret that never left.
        Prec.lowest(keepCaretAfterPaste(moment)),
    ]
}
