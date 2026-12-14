import { describe, expect, it } from 'vitest'

import { EXTERNAL } from '../view/cm-document'
import { anchorLine, lineAnchor } from '../view/line-anchor'
import { shownRange } from '../view/shown-range'
import { editorFixture } from '../view/testing/editor-state-fixture'
import { nodeEditRange, nodeLineGone } from './node-range'

// The Mind Map's one editor while a Node is typed in: it is anchored on the Node's line, and says
// when a change took that line out of the page. The anchor alone would slide onto the line after it,
// which is another Node's, and the next key would be typed there.

const GARDEN = ['- Garden', '  - Beans', '    - Runner', '  - Peas', '  - Leeks', ''].join('\n')

/** The map's editor on `text`, typing in the Node on 1-based `line`. */
function typingIn(text: string, line: number) {
    const editor = editorFixture(`|${text}`, { extensions: [lineAnchor(), shownRange(nodeEditRange())] })
    editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(line).from) }))
    return editor
}

/** A change from elsewhere: another device's, or the page's own tab's. */
const elsewhere = (editor: ReturnType<typeof typingIn>, changes: { from: number; to?: number; insert?: string }) =>
    editor.dispatch(editor.state.update({ changes, annotations: EXTERNAL.of(true) }))

describe('the Node being typed in, through changes from elsewhere', () => {
    it('is gone once its line is taken out of the page, and stays gone', () => {
        const editor = typingIn(GARDEN, 4)
        expect(nodeLineGone(editor.state)).toBe(false)
        const from = GARDEN.indexOf('  - Peas')
        elsewhere(editor, { from, to: from + '  - Peas\n'.length })
        expect(nodeLineGone(editor.state)).toBe(true)
        // The anchor is on the next Node's line now: what follows there does not bring the Node back.
        elsewhere(editor, { from: editor.text().indexOf('Leeks'), insert: 'Baby ' })
        expect(nodeLineGone(editor.state)).toBe(true)
    })

    it('is gone when another device takes it while letters typed here are still on their way there', () => {
        // The other device deletes the line it knows of: `  - Peas` and its line break. The letter typed here is left.
        const typedAtEnd = typingIn(GARDEN, 4)
        const from = GARDEN.indexOf('  - Peas')
        typedAtEnd.dispatch(typedAtEnd.state.update({ changes: { from: from + 8, insert: 'x' }, userEvent: 'input.type' }))
        typedAtEnd.dispatch(typedAtEnd.state.update({ changes: [{ from, to: from + 8 }, { from: from + 9, to: from + 10 }], annotations: EXTERNAL.of(true) }))
        expect(typedAtEnd.text()).toContain('x  - Leeks')
        expect(nodeLineGone(typedAtEnd.state)).toBe(true)

        const typedInside = typingIn(GARDEN, 4)
        typedInside.dispatch(typedInside.state.update({ changes: { from: from + 5, insert: 'x' }, userEvent: 'input.type' }))
        typedInside.dispatch(typedInside.state.update({ changes: [{ from, to: from + 5 }, { from: from + 6, to: from + 10 }], annotations: EXTERNAL.of(true) }))
        expect(nodeLineGone(typedInside.state)).toBe(true)

        // The page's last Node, taken with the line break before it: the letter is left on the Node above, and typing stops.
        const page = GARDEN.trimEnd()
        const last = typingIn(page, 5)
        const leeks = page.indexOf('  - Leeks')
        last.dispatch(last.state.update({ changes: { from: page.length, insert: 'x' }, userEvent: 'input.type' }))
        last.dispatch(last.state.update({ changes: { from: leeks - 1, to: page.length }, annotations: EXTERNAL.of(true) }))
        expect(last.text().endsWith('  - Peasx')).toBe(true)
        expect(nodeLineGone(last.state)).toBe(true)
    })

    it('is still there, an empty Node, when one write from elsewhere changes lines above it and below it and writes it again', () => {
        // A folder graph written by another program is heard as one replacement of everything between the two changes.
        const page = ['- Garden', '  - Beans', '  - ', '  - Leeks', ''].join('\n')
        const editor = typingIn(page, 3)
        const from = page.indexOf('Beans')
        elsewhere(editor, { from, to: page.indexOf('Leeks') + 5, insert: 'Broad beans\n  - \n  - Baby leeks' })
        expect(editor.text()).toBe(['- Garden', '  - Broad beans', '  - ', '  - Baby leeks', ''].join('\n'))
        expect(nodeLineGone(editor.state)).toBe(false)
    })

    it('is gone when it goes with the Node it is under', () => {
        const editor = typingIn(GARDEN, 3)
        const from = GARDEN.indexOf('  - Beans')
        elsewhere(editor, { from, to: from + '  - Beans\n    - Runner\n'.length })
        expect(nodeLineGone(editor.state)).toBe(true)
    })

    it('is still there when lines are written or taken above it, its words change, or a Node is put under it', () => {
        const editor = typingIn(GARDEN, 4)
        elsewhere(editor, { from: GARDEN.indexOf('  - Peas'), insert: '    - Broad\n' })
        elsewhere(editor, { from: editor.text().indexOf('    - Runner'), to: editor.text().indexOf('    - Broad') })
        elsewhere(editor, { from: editor.text().indexOf('Peas'), to: editor.text().indexOf('Peas') + 4, insert: 'Sugar snap peas' })
        elsewhere(editor, { from: editor.text().indexOf('\n  - Leeks'), insert: '\n    - Mangetout' })
        expect(nodeLineGone(editor.state)).toBe(false)
        expect(editor.text()).toBe(['- Garden', '  - Beans', '    - Broad', '  - Sugar snap peas', '    - Mangetout', '  - Leeks', ''].join('\n'))
    })

    it('is still there when the Node after it is deleted, and when it is typed in', () => {
        const editor = typingIn(GARDEN, 4)
        const from = GARDEN.indexOf('  - Leeks')
        elsewhere(editor, { from, to: from + '  - Leeks\n'.length })
        editor.dispatch(editor.state.update({ changes: { from: editor.text().indexOf('Peas') + 4, insert: ' and carrots' } }))
        expect(nodeLineGone(editor.state)).toBe(false)
    })

    it('is there again once the editor is put on another Node', () => {
        const editor = typingIn(GARDEN, 4)
        const from = GARDEN.indexOf('  - Peas')
        elsewhere(editor, { from, to: from + '  - Peas\n'.length })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        expect(nodeLineGone(editor.state)).toBe(false)
        editor.dispatch(editor.state.update({ effects: anchorLine.of(null) }))
        expect(nodeLineGone(editor.state)).toBe(false)
    })
})
