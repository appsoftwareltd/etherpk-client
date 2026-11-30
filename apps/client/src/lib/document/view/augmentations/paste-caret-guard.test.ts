import { EditorSelection, Transaction } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { editorFixture } from '../testing/editor-state-fixture'
import { keepCaretAfterPaste, PASTE_SETTLE_MS, PasteMoment } from './paste-caret-guard'

// Straight after a paste the caret stays where the paste left it, whatever the page's selection
// does, until the person presses a key or touches the page. Chrome on Android moves the page's
// selection a few milliseconds after Paste from its long-press menu, and the editor followed it.

/** An editor with the guard, a clock the test moves, and a paste already made at the caret. */
function pasted(doc: string, text: string) {
    const moment = new PasteMoment()
    const clock = { now: 1000 }
    const editor = editorFixture(doc, { extensions: [keepCaretAfterPaste(moment, () => clock.now)] })
    moment.pasted(clock.now)
    editor.paste(text)
    return { editor, moment, clock }
}

/** A caret move as CodeMirror dispatches one it read from the page's selection. */
const pageMoves = (editor: ReturnType<typeof editorFixture>, to: number) => editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(to), userEvent: 'select' }))

describe('the caret after a paste', () => {
    it('stays where the paste left it when the page reports a move with no key or touch in between', () => {
        const { editor, clock } = pasted('- Trip\n  - map\n  - |', 'beans')
        clock.now += 8
        pageMoves(editor, '- Trip\n  - '.length)
        expect(editor.fixture()).toBe('- Trip\n  - map\n  - beans|')
    })

    it('is set again by the refused move, so the view writes it back over the page’s selection', () => {
        const { editor } = pasted('- Trip\n  - |', 'beans')
        const before = editor.state.selection
        let last: Transaction | null = null
        const dispatch = editor.dispatch.bind(editor)
        editor.dispatch = (tr) => {
            last = tr
            dispatch(tr)
        }
        pageMoves(editor, 2)
        expect(last!.selection?.eq(before)).toBe(true)
        expect(last!.annotation(Transaction.addToHistory)).toBe(false)
    })

    it('follows the page again once the person presses a key or touches it', () => {
        const { editor, moment } = pasted('- Trip\n  - |', 'beans')
        moment.gesture()
        pageMoves(editor, 2)
        expect(editor.fixture()).toBe('- |Trip\n  - beans')
    })

    it('follows the page again once the paste has settled, gesture or not', () => {
        const { editor, clock } = pasted('- Trip\n  - |', 'beans')
        clock.now += PASTE_SETTLE_MS + 1
        pageMoves(editor, 2)
        expect(editor.fixture()).toBe('- |Trip\n  - beans')
    })

    it('lets through a move that is not the page’s: an edit, a pointer’s move, a command’s own caret', () => {
        const { editor } = pasted('- Trip\n  - |', 'beans')
        editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(2), userEvent: 'select.pointer' }))
        expect(editor.state.selection.main.head).toBe(2)
        editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(4) }))
        expect(editor.state.selection.main.head).toBe(4)
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: 'x' }, selection: EditorSelection.cursor(1), userEvent: 'select' }))
        expect(editor.state.selection.main.head).toBe(1)
    })

    it('does nothing where no paste was made', () => {
        const editor = editorFixture('- Trip\n  - beans|', { extensions: [keepCaretAfterPaste(new PasteMoment(), () => 1000)] })
        pageMoves(editor, 2)
        expect(editor.fixture()).toBe('- |Trip\n  - beans')
    })
})
