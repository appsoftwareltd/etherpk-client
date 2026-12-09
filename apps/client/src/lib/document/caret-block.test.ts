import { describe, expect, it } from 'vitest'

import { caretBlock, replaceCaretBlock } from './caret-block'

const doc = (...lines: string[]) => lines.join('\n')
const apply = (text: string, change: { from: number; to: number; insert: string }) => text.slice(0, change.from) + change.insert + text.slice(change.to)

describe('caretBlock', () => {
    it("reads a Block's words, its indentation and the Blocks nested under it, at the left margin", () => {
        const text = doc('- Garden', '  - water the beans #bug', '    - twice a day', '      - before noon', '  - wipe the shelves')
        expect(caretBlock(text, 1)).toEqual({
            line: 1,
            indent: '  ',
            kind: 'words',
            words: 'water the beans #bug',
            nested: '- twice a day\n  - before noon',
            branch: ['  - water the beans #bug', '    - twice a day', '      - before noon'],
        })
    })

    it('reads the Block the caret is in from any of its lines: a nested line belongs to its own Block', () => {
        const text = doc('- Garden', '  - water the beans', '    - twice a day')
        expect(caretBlock(text, 2)?.words).toBe('twice a day')
        expect(caretBlock(text, 0)?.nested).toBe('- water the beans\n  - twice a day')
    })

    it("keeps a Block's continuation lines with its words", () => {
        const text = doc('- water the beans', '  before noon', '  - twice a day')
        const block = caretBlock(text, 1)
        expect(block?.line).toBe(0)
        expect(block?.words).toBe('water the beans\nbefore noon')
        expect(block?.nested).toBe('- twice a day')
    })

    it('tells an empty Block, a task, a heading and a line of fenced code apart from words', () => {
        expect(caretBlock(doc('- '), 0)?.kind).toBe('empty')
        expect(caretBlock(doc(''), 0)?.kind).toBe('empty')
        expect(caretBlock(doc('- [ ] wipe the shelves'), 0)?.kind).toBe('task')
        expect(caretBlock(doc('# Kitchen'), 0)?.kind).toBe('heading')
        expect(caretBlock(doc('```', '- [[Garden]]', '```'), 1)?.kind).toBe('fence')
    })

    it('reads a paragraph as one line of words with nothing nested', () => {
        expect(caretBlock(doc('water the beans', '- Garden'), 0)).toEqual({ line: 0, indent: '', kind: 'words', words: 'water the beans', nested: '', branch: ['water the beans'] })
    })

    it('counts lines from the body, past any frontmatter', () => {
        const text = doc('---', 'title: Garden', '---', '- water the beans')
        expect(caretBlock(text, 0)?.words).toBe('water the beans')
    })

    it('is null past the end of the document', () => {
        expect(caretBlock(doc('- water'), 4)).toBeNull()
    })
})

describe('replaceCaretBlock', () => {
    const text = doc('- Garden', '  - water the beans #bug', '    - twice a day', '  - wipe the shelves')
    const block = caretBlock(text, 1)!

    it('puts the lines in place of the Block and what is nested under it, at its indentation', () => {
        const change = replaceCaretBlock(text, block, ['- [ ] water the beans #bug', '  - twice a day'])!
        expect(apply(text, change)).toBe(doc('- Garden', '  - [ ] water the beans #bug', '    - twice a day', '  - wipe the shelves'))
        expect(change.line).toBe(1)
    })

    it('finds the Block again when lines above it were added or taken out', () => {
        const moved = doc('- Kitchen', '- Garden', '  - water the beans #bug', '    - twice a day', '  - wipe the shelves')
        const change = replaceCaretBlock(moved, block, ['- [ ] water the beans'])!
        expect(apply(moved, change)).toBe(doc('- Kitchen', '- Garden', '  - [ ] water the beans', '  - wipe the shelves'))
        expect(change.line).toBe(2)
    })

    it('refuses when the Block was edited or deleted since it was read, or is there twice and cannot be told apart', () => {
        expect(replaceCaretBlock(doc('- Garden', '  - water the peas #bug', '    - twice a day'), block, ['- [ ] x'])).toBeNull()
        expect(replaceCaretBlock(doc('- Garden'), block, ['- [ ] x'])).toBeNull()
        const twice = doc('- Garden', '  - water the beans #bug', '    - twice a day', '- Kitchen', '  - water the beans #bug', '    - twice a day')
        const elsewhere = { ...block, line: 5 }
        expect(replaceCaretBlock(twice, elsewhere, ['- [ ] x'])).toBeNull()
    })

    it('turns a paragraph into a Block', () => {
        const prose = doc('water the beans', '- Garden')
        const change = replaceCaretBlock(prose, caretBlock(prose, 0)!, ['- [ ] water the beans'])!
        expect(apply(prose, change)).toBe(doc('- [ ] water the beans', '- Garden'))
    })
})
