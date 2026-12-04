import { describe, expect, it } from 'vitest'

import { editorFixture } from '../testing/editor-state-fixture'
import { blocksWithButton, codeAt, hoverField, lineCodeAt, setHover } from './code-copy'

/**
 * What the copy controls of a Fenced Code Block read from the editor's state (Editor Content Rules →
 * Fenced Code Blocks → Copying code): which code a place names, which blocks show Copy code, and
 * where the pointer's line is after an edit. The buttons themselves, and the clipboard, are in
 * `tests-client/fenced-code-copy.test.ts`.
 */

/** The state over `text` (`|` is the caret), with the copy controls' own field. */
const stateOf = (text: string) => editorFixture(text, { extensions: [hoverField] }).state
const startOf = (state: ReturnType<typeof stateOf>, text: string) => state.doc.lineAt(state.doc.toString().indexOf(text)).from

describe('the code a place names', () => {
    const state = stateOf('prose|\n\n- item\n  ```js\n  const beans = 3\n\n      water(beans)\n  ```\n- next')

    it('is the whole block from any line of it, a fence line included, without the fence column', () => {
        const code = 'const beans = 3\n\n    water(beans)'
        expect(codeAt(state, startOf(state, '```js'))).toBe(code)
        expect(codeAt(state, startOf(state, 'water(beans)'))).toBe(code)
        expect(codeAt(state, state.doc.toString().lastIndexOf('```'))).toBe(code)
    })

    it('is nothing outside a block', () => {
        expect(codeAt(state, 0)).toBeNull()
        expect(codeAt(state, startOf(state, '- next'))).toBeNull()
    })

    it('is nothing in a block with no code, or with blank lines alone', () => {
        expect(codeAt(stateOf('|```\n```'), 0)).toBeNull()
        expect(codeAt(stateOf('|```\n\n   \n```'), 4)).toBeNull()
    })

    it('is nothing in a fence pair inside the frontmatter, which is YAML', () => {
        const yaml = stateOf('---\na: >\n  ```\n  x\n  ```\n---\n|- b')
        expect(codeAt(yaml, startOf(yaml, '  x'))).toBeNull()
    })
})

describe('the line a line number names', () => {
    const state = stateOf('|```\nconst beans = 3\n\n    water(beans)\n```')

    it("is the line with the code's own indentation", () => {
        expect(lineCodeAt(state, startOf(state, 'const'))).toBe('const beans = 3')
        expect(lineCodeAt(state, startOf(state, '    water'))).toBe('    water(beans)')
    })

    it('is nothing for a blank line, a fence line, or a place that is not the start of a line', () => {
        expect(lineCodeAt(state, startOf(state, 'const') + 'const beans = 3'.length + 1)).toBeNull()
        expect(lineCodeAt(state, 0)).toBeNull()
        expect(lineCodeAt(state, startOf(state, 'const') + 2)).toBeNull()
    })
})

describe('the blocks that show Copy code', () => {
    const text = 'prose\n\n```\none\n```\n\n```\ntwo\n```'

    it('are none with the caret and the pointer outside every block', () => {
        expect([...blocksWithButton(stateOf(`|${text}`))]).toEqual([])
    })

    it('are the block the caret is in, on its code or on a fence line', () => {
        const first = text.indexOf('```')
        expect([...blocksWithButton(stateOf(text.replace('one', 'o|ne')))]).toEqual([first])
        expect([...blocksWithButton(stateOf(text.replace('```\none', '``|`\none')))]).toEqual([first])
    })

    it('are the block the pointer is over too', () => {
        const state = stateOf(text.replace('one', 'o|ne'))
        const second = text.lastIndexOf('```\ntwo')
        const hovered = state.update({ effects: setHover.of({ block: second, line: null }) }).state
        expect([...blocksWithButton(hovered)]).toEqual([text.indexOf('```'), second])
    })

    it('leave out a block with no code to copy', () => {
        expect([...blocksWithButton(stateOf('```\n|\n```'))]).toEqual([])
    })
})

describe('the pointer’s block and line after an edit', () => {
    it('are still the same block and line when text is typed above them', () => {
        const text = '|prose\n\n```\none\ntwo\n```'
        const state = stateOf(text)
        const block = startOf(state, '```')
        const line = startOf(state, 'two')
        const hovered = state.update({ effects: setHover.of({ block, line }) }).state
        const edited = hovered.update({ changes: { from: 0, insert: 'more\n' } }).state
        expect(edited.field(hoverField)).toEqual({ block: block + 5, line: line + 5 })
        expect(lineCodeAt(edited, edited.field(hoverField).line!)).toBe('two')
    })

    it('stay at the start of their lines when text is typed at that start', () => {
        const state = stateOf('|prose\n\n```\none\n```')
        const line = startOf(state, 'one')
        const hovered = state.update({ effects: setHover.of({ block: startOf(state, '```'), line }) }).state
        const edited = hovered.update({ changes: { from: line, insert: 'x' } }).state
        expect(edited.field(hoverField).line).toBe(line)
    })
})
