import { describe, expect, it } from 'vitest'

import { outlineBaseIn } from './augmentations/outline-base'
import { guideThreadsFor } from './augmentations/outline-guides'
import { blockPartNames, type BlockPart, blockPartRange, emptyNestedRemoval, newNestedBlock } from './block-part-range'
import { EXTERNAL } from './cm-document'
import { refusalIn } from './edit-refused'
import { anchorLine, lineAnchor } from './line-anchor'
import { lineShownIn, shownRange, shownRangeIn } from './shown-range'
import { editorFixture } from './testing/editor-state-fixture'

// The two parts of one Block a Block Editor shows (`block-part-range.ts`): its own lines (its first
// line and its Continuation Lines) and every Block nested under it. The key rules are rows in
// outliner-keymap.rules.test.ts; these are the ranges, their drawing and the changes that are not keys.

const NAMES = blockPartNames({ own: 'Question', nested: 'Answer' })

/** An editor on `text` showing `part` of the Block on 1-based `line`, the caret at `caret`. */
function showing(text: string, part: BlockPart, line: number, hides?: (concept: string) => boolean) {
    // The caret at the end of the Block's first line, where it is shown in either part or none.
    const at = text.split('\n').slice(0, line).join('\n').length
    const editor = editorFixture(text.slice(0, at) + '¦' + text.slice(at), { caret: '¦', extensions: [lineAnchor(), shownRange(blockPartRange(part, NAMES[part], hides))] })
    editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(line).from) }))
    return editor
}

const shownLines = (editor: ReturnType<typeof showing>) => editor.text().split('\n').filter((_line, i) => lineShownIn(editor.state, i + 1))

const garden = (block: string) => ['- [[Garden]]', block, '  - Shed', '- Kitchen'].join('\n')

describe("a Block's own lines", () => {
    it('are its first line, as written, and its Continuation Lines, drawn from its own level', () => {
        const text = garden('  - When do beans want water? [Guide p.3](../assets/guide.pdf#page=3) [[Flashcard]]\n    at dawn or at dusk?\n    - at dawn\n      - before the sun')
        const editor = showing(text, 'own', 2)
        expect(shownLines(editor)).toEqual(['  - When do beans want water? [Guide p.3](../assets/guide.pdf#page=3) [[Flashcard]]', '    at dawn or at dusk?'])
        expect(shownRangeIn(editor.state)).toMatchObject({ nestedUnder: 2, wholeBlock: true })
        expect(outlineBaseIn(editor.state)).toMatchObject({ depth: 1, indent: 2 })
    })

    it('are the first line alone for a Block with no Continuation Line', () => {
        const editor = showing(garden('  - Beds ==water== them [[Flashcard]]\n    - daily'), 'own', 2)
        expect(shownLines(editor)).toEqual(['  - Beds ==water== them [[Flashcard]]'])
    })

    it('hold a fenced block written as a Continuation Line, a `- ` inside it being code', () => {
        const text = garden('  - What does this print? [[Flashcard]]\n    ```js\n    - 1\n    ```\n    - one')
        expect(shownLines(showing(text, 'own', 2))).toEqual(['  - What does this print? [[Flashcard]]', '    ```js', '    - 1', '    ```'])
    })

    it('are nothing on a line that is not a bullet, or past the end', () => {
        expect(shownRangeIn(showing('# Garden\n- Beds', 'own', 1).state)).toBeNull()
        expect(shownRangeIn(showing('Beds are dug [[Flashcard]]\n- Kitchen', 'own', 1).state)).toBeNull()
    })
})

describe('the Blocks nested under a Block', () => {
    it('are every Block under it, nested as written, drawn from the level below it', () => {
        const text = garden('  - When do beans want water? [[Flashcard]]\n    at dawn or at dusk?\n    - at dawn\n      - before the sun\n    - ![Beans](../assets/beans.png)')
        const editor = showing(text, 'nested', 2)
        expect(shownLines(editor)).toEqual(['    - at dawn', '      - before the sun', '    - ![Beans](../assets/beans.png)'])
        expect(shownRangeIn(editor.state)).toMatchObject({ nestedUnder: 2 })
        expect(shownRangeIn(editor.state)?.wholeBlock).toBeUndefined()
        expect(outlineBaseIn(editor.state)).toMatchObject({ depth: 2, indent: 4 })
    })

    it('hold a table and a fence in an answer, as written', () => {
        const text = garden('  - Which bed? [[Flashcard]]\n    - | Bed | Crop |\n      | --- | --- |\n      | north | beans |\n    - ```\n      dig\n      ```')
        expect(shownLines(showing(text, 'nested', 2))).toEqual(['    - | Bed | Crop |', '      | --- | --- |', '      | north | beans |', '    - ```', '      dig', '      ```'])
    })

    it('are nothing for an Unfinished Flashcard, or for a Cloze, which have none', () => {
        expect(shownRangeIn(showing(garden('  - When to sow? [[Flashcard]]'), 'nested', 2).state)).toBeNull()
        expect(shownRangeIn(showing(garden('  - Sow ==beans== in May [[Flashcard]]\n    and water them'), 'nested', 2).state)).toBeNull()
        // The own lines of the same Blocks are there to edit.
        expect(shownLines(showing(garden('  - Sow ==beans== in May [[Flashcard]]\n    and water them'), 'own', 2))).toEqual(['  - Sow ==beans== in May [[Flashcard]]', '    and water them'])
    })

    it('follow the Block when someone else adds a line above it or a Block under it', () => {
        const editor = showing(garden('  - When to sow? [[Flashcard]]\n    - in May'), 'nested', 2)
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- Hall\n' }, annotations: EXTERNAL.of(true) }))
        const end = editor.text().indexOf('in May') + 'in May'.length
        editor.dispatch(editor.state.update({ changes: { from: end, insert: '\n    - after the frost' }, annotations: EXTERNAL.of(true) }))
        expect(shownLines(editor)).toEqual(['    - in May', '    - after the frost'])
    })

    it('show the first Block someone else writes under an Unfinished Flashcard', () => {
        const editor = showing(garden('  - When to sow? [[Flashcard]]'), 'nested', 2)
        const end = editor.text().indexOf('[[Flashcard]]') + '[[Flashcard]]'.length
        editor.dispatch(editor.state.update({ changes: { from: end, insert: '\n    - in May' }, annotations: EXTERNAL.of(true) }))
        expect(shownLines(editor)).toEqual(['    - in May'])
    })
})

describe("a Block's own lines drawn as its text (the amendment of 2026-12-08)", () => {
    const isMarker = (concept: string) => concept.toLowerCase() === 'flashcard'
    /** The text a field shows of its first line: the line less what it hides. */
    function firstLineShown(editor: ReturnType<typeof showing>): string {
        const range = shownRangeIn(editor.state)!
        const line = editor.state.doc.lineAt(range.from)
        let out = ''
        let at = line.from
        for (const span of range.hidden ?? []) {
            out += editor.state.sliceDoc(at, span.from)
            at = span.to
        }
        return out + editor.state.sliceDoc(at, line.to)
    }

    it('hide the bullet and its indentation, and the hidden link with the space before it', () => {
        const editor = showing(garden('  - When do ==beans== want water? [[Flashcard]]\n    at dawn\n    - poles'), 'own', 2, isMarker)
        expect(firstLineShown(editor)).toBe('When do ==beans== want water?')
        expect(shownRangeIn(editor.state)?.hidden?.filter((span) => span.link)).toHaveLength(1)
    })

    it('hide the bullet alone where the field hides no link, as the draft of Create a Flashcard does', () => {
        expect(firstLineShown(showing(garden('  - When to sow? [[Flashcard]]'), 'own', 2))).toBe('When to sow? [[Flashcard]]')
    })

    it('are drawn from the left edge with no dot, and hang no guide, though Blocks are nested under it', () => {
        const editor = showing(garden('  - When to sow? [[Flashcard]]\n    in a warm spring\n    - in May'), 'own', 2, isMarker)
        expect(outlineBaseIn(editor.state)).toMatchObject({ plain: true })
        expect(guideThreadsFor(editor.state)).toEqual([])
    })

    it('the nested part keeps its bullets and its guides', () => {
        const editor = showing(garden('  - When to sow? [[Flashcard]]\n    - in May\n      - late'), 'nested', 2, isMarker)
        expect(outlineBaseIn(editor.state)?.plain).toBeFalsy()
        expect(shownRangeIn(editor.state)?.hidden).toBeUndefined()
        expect(guideThreadsFor(editor.state).length).toBeGreaterThan(0)
    })
})

describe("a refused edit names the Block Editor's fields", () => {
    it('in the question: Kept in the question; in the answer: joining onto the question', () => {
        const own = showing(garden('  - When to sow? [[Flashcard]]\n    - in May'), 'own', 2)
        own.dispatch(own.state.update({ selection: { anchor: own.text().indexOf('When') } }))
        own.key('Backspace')
        expect(own.text()).toContain('  - When to sow?')
        const nested = showing(garden('  - When to sow? [[Flashcard]]\n    - in May'), 'nested', 2)
        // Joining the first answer line onto the question's last line, as Backspace at its start would.
        const start = nested.text().indexOf('\n    - in May')
        const tr = nested.state.update({ changes: { from: start, to: start + '\n    - '.length }, userEvent: 'delete.backward' })
        expect(refusalIn(tr)).toMatchObject({ edge: 'join-above', names: { field: 'answer', above: 'the question' } })
    })

    it('says which Block has nothing left to edit', () => {
        expect(NAMES.nested).toEqual({ field: 'answer', line: 'line', above: 'the question', owner: 'block' })
        expect(NAMES.own).toEqual({ field: 'question', line: 'line', above: 'the line above it', owner: 'block' })
    })
})

describe('a new Block at the end of the nested part', () => {
    /** The text after the new Block goes in, with the caret where it lands. */
    function added(text: string, typed = '') {
        const editor = showing(text, 'nested', 2)
        const spec = newNestedBlock(editor.state, typed)!
        editor.dispatch(editor.state.update(spec))
        return editor
    }

    it("starts an Unfinished Flashcard's first Block at the Block's children's level, with the caret in it", () => {
        const editor = added(garden('  - When to sow? [[Flashcard]]'), 'i')
        expect(editor.fixture()).toBe(garden('  - When to sow? [[Flashcard]]\n    - i¦'))
        expect(shownLines(editor)).toEqual(['    - i'])
    })

    it("goes after the Block's last line, its Continuation Lines and its nested Blocks, at its first nested Block's level", () => {
        expect(added(garden('  - When to sow? [[Flashcard]]\n    in a warm spring\n    - in May\n      - late')).fixture()).toBe(garden('  - When to sow? [[Flashcard]]\n    in a warm spring\n    - in May\n      - late\n    - ¦'))
    })

    it('is nothing on a line that holds no bullet', () => {
        expect(newNestedBlock(showing('Beds [[Flashcard]]\n- Kitchen', 'nested', 1).state)).toBeNull()
    })
})

describe('an empty nested part taken out as a Block Editor closes', () => {
    /** The text once the removal is made, or null when there is none to make. */
    function tidied(text: string): string | null {
        const editor = showing(text, 'nested', 2)
        const spec = emptyNestedRemoval(editor.state)
        if (spec === null) return null
        editor.dispatch(editor.state.update(spec))
        return editor.text()
    }

    it('takes out an empty Block started under the Block, leaving the Block as it was before', () => {
        expect(tidied(garden('  - When to sow? [[Flashcard]]\n    - '))).toBe(garden('  - When to sow? [[Flashcard]]'))
    })

    it('takes out every Block of a part that holds no words, nested ones and blank lines too', () => {
        expect(tidied(garden('  - When to sow? [[Flashcard]]\n    - \n      - \n    - '))).toBe(garden('  - When to sow? [[Flashcard]]'))
    })

    it("keeps the Block's Continuation Lines, which are its own lines", () => {
        expect(tidied(garden('  - When to sow? [[Flashcard]]\n    in a warm spring\n    - '))).toBe(garden('  - When to sow? [[Flashcard]]\n    in a warm spring'))
    })

    it('is nothing while any Block of the part holds words or a file, or when nothing is nested', () => {
        expect(tidied(garden('  - When to sow? [[Flashcard]]\n    - \n    - in May'))).toBeNull()
        expect(tidied(garden('  - When to sow? [[Flashcard]]\n    - ![Beans](../assets/beans.png)'))).toBeNull()
        expect(tidied(garden('  - When to sow? [[Flashcard]]'))).toBeNull()
        expect(tidied('Beds [[Flashcard]]\n- Kitchen')).toBeNull()
    })
})
