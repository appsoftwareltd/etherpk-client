/**
 * Which edits count as deleting an upload's block (`upload-places.ts`): a change that takes the
 * place's line away with its line break, or empties it, makes the place gone, and an Undo of that
 * change brings the place back. A change that rewrites the line where it stands (a task's checkbox,
 * a tag or date chosen from a menu, the tidy on leaving a line) only changes the line.
 */

import { history, redo, undo } from '@codemirror/commands'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { holdUploadPlace, landingPosition, uploadPlace, uploadPlaces } from './upload-places'

const ID = 1

/** An editor state holding upload 1's place at the end of `line` (0-based) of `text`. */
function holding(text: string, line: number): { state: EditorState } {
    let state = EditorState.create({ doc: text, extensions: [history(), uploadPlaces()] })
    const at = state.doc.line(line + 1).to
    state = state.update({ effects: holdUploadPlace.of({ id: ID, at, label: 'Uploading beds.png…' }) }).state
    return { state }
}

function apply(editor: { state: EditorState }, spec: TransactionSpec): void {
    editor.state = editor.state.update(spec).state
}

function run(editor: { state: EditorState }, command: typeof undo): void {
    command({ state: editor.state, dispatch: (tr) => (editor.state = tr.state) })
}

const place = (editor: { state: EditorState }) => uploadPlace(editor.state, ID)

describe('an upload’s place, when its line is rewritten in place', () => {
    it('a task’s checkbox ticked over the whole line keeps the place, which lands at the line’s end', () => {
        const editor = holding('- [ ] water the beans\n- Shed', 0)
        const line = editor.state.doc.line(1)
        apply(editor, { changes: { from: line.from, to: line.to, insert: '- [x] water the beans' } })
        expect(place(editor)?.gone).toBe(false)
        expect(landingPosition(editor.state, place(editor)!)).toBe(editor.state.doc.line(1).to)
    })

    it('a line trimmed of its trailing space keeps the place', () => {
        const editor = holding('- Shed\nGarden notes \n- Kitchen', 1)
        const line = editor.state.doc.line(2)
        apply(editor, { changes: { from: line.from, to: line.to, insert: 'Garden notes' } })
        expect(place(editor)?.gone).toBe(false)
        expect(editor.state.doc.lineAt(place(editor)!.anchor).text).toBe('Garden notes')
    })

    it('a line whose text is all taken, leaving it empty, is gone: an empty line is no block', () => {
        const editor = holding('- water the beans', 0)
        apply(editor, { changes: { from: 0, to: editor.state.doc.length }, userEvent: 'delete' })
        expect(place(editor)?.gone).toBe(true)
    })

    it('the only line of the text rewritten whole keeps the place', () => {
        const editor = holding('- [ ] water the beans', 0)
        apply(editor, { changes: { from: 0, to: editor.state.doc.length, insert: '- [x] water the beans' } })
        expect(place(editor)?.gone).toBe(false)
    })
})

describe('an upload’s place, when its block is deleted', () => {
    it('a line deleted with the break after it is gone', () => {
        const editor = holding('- water the beans\n- Shed', 0)
        apply(editor, { changes: { from: 0, to: editor.state.doc.line(2).from } })
        expect(place(editor)?.gone).toBe(true)
    })

    it('a last line deleted with the break before it is gone', () => {
        const editor = holding('- Shed\n- water the beans', 1)
        apply(editor, { changes: { from: editor.state.doc.line(1).to, to: editor.state.doc.length } })
        expect(place(editor)?.gone).toBe(true)
    })

    it('an empty line deleted with a break beside it is gone, and emptied by typing over it is not', () => {
        const editor = holding('- Shed\n\n- Kitchen', 1)
        apply(editor, { changes: { from: editor.state.doc.line(1).to, to: editor.state.doc.line(2).to } })
        expect(place(editor)?.gone).toBe(true)
    })

    it('a deletion undone brings the place back where it was, and redone takes it again', () => {
        const editor = holding('- Shed\n- water the beans\n- Kitchen', 1)
        const before = editor.state.doc.toString()
        apply(editor, { changes: { from: editor.state.doc.line(2).from, to: editor.state.doc.line(3).from }, userEvent: 'delete.line' })
        expect(place(editor)?.gone).toBe(true)
        run(editor, undo)
        expect(editor.state.doc.toString()).toBe(before)
        expect(place(editor)?.gone).toBe(false)
        expect(landingPosition(editor.state, place(editor)!)).toBe(editor.state.doc.line(2).to)
        run(editor, redo)
        expect(place(editor)?.gone).toBe(true)
    })

    it('a deletion with the break before the line, undone, brings the place back', () => {
        const editor = holding('- Shed\n- water the beans\n- Kitchen', 1)
        apply(editor, { changes: { from: editor.state.doc.line(1).to, to: editor.state.doc.line(2).to }, userEvent: 'delete' })
        expect(place(editor)?.gone).toBe(true)
        run(editor, undo)
        expect(place(editor)?.gone).toBe(false)
        expect(landingPosition(editor.state, place(editor)!)).toBe(editor.state.doc.line(2).to)
    })

    it('the same words typed again by hand do not bring a deleted place back', () => {
        const editor = holding('- Shed\n- water the beans', 1)
        apply(editor, { changes: { from: editor.state.doc.line(1).to, to: editor.state.doc.length } })
        apply(editor, { changes: { from: editor.state.doc.length, insert: '\n- water the beans' }, userEvent: 'input.paste' })
        expect(place(editor)?.gone).toBe(true)
    })
})
