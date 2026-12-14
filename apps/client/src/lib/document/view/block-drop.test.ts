import { describe, expect, it } from 'vitest'

import { blockViewRange } from './block-view-range'
import { dragRoots, dropChoices, planDrop } from './block-drop'
import { anchorLine, lineAnchor } from './line-anchor'
import { shownRange } from './shown-range'
import { taskPartRange } from './task-part-range'
import { editorFixture } from './testing/editor-state-fixture'

const page = ['- Garden', '  - Beans', '    - Runner', '  - Peas', '- Shed']

describe('where a dragged Block can land from a row (Logseq)', () => {
    it('the top half of a row is before its bullet, at its depth', () => {
        expect(dropChoices(page, 3, 'top', true).map((c) => c.slot)).toEqual([{ before: 3 }])
    })

    it('the bottom half of a bullet with its children showing is its first child only', () => {
        expect(dropChoices(page, 1, 'bottom', true).map((c) => c.slot)).toEqual([{ firstChildOf: 1 }])
    })

    it('the bottom half of a leaf offers its child, its next sibling, and every ancestor it ends', () => {
        // "Runner" ends "Beans" but not "Garden" (Peas follows), so the climb stops at Beans.
        expect(dropChoices(page, 2, 'bottom', true).map((c) => c.slot)).toEqual([{ firstChildOf: 2 }, { after: 2 }, { after: 1 }])
        // "Peas" ends "Garden" too.
        expect(dropChoices(page, 3, 'bottom', true).map((c) => c.slot)).toEqual([{ firstChildOf: 3 }, { after: 3 }, { after: 0 }])
    })

    it('a folded bullet takes no child, and the drop goes after its hidden children', () => {
        const choices = dropChoices(page, 1, 'bottom', false)
        expect(choices.map((c) => c.slot)).toEqual([{ after: 1 }])
        expect(choices[0].line).toBe(1)
    })

    it('each choice says the column its bullet takes', () => {
        expect(dropChoices(page, 3, 'bottom', true).map((c) => c.indent)).toEqual([4, 2, 0])
    })

    it('the pointer’s depth picks the place nearest it, deeper on a tie', () => {
        const editor = editorFixture('|' + page.join('\n'))
        const slotAt = (depth: number) => planDrop(editor.state, [1], 3, 'bottom', depth)?.choice.slot
        expect(slotAt(0)).toEqual({ after: 0 })
        expect(slotAt(1.1)).toEqual({ after: 3 })
        expect(slotAt(2.4)).toEqual({ firstChildOf: 3 })
        expect(slotAt(0.5)).toEqual({ after: 3 })
    })
})

describe('what a drag carries', () => {
    it('the pressed bullet’s Block, or every Block of a Block Selection that holds it', () => {
        expect(dragRoots(editorFixture('|' + page.join('\n')).state, 4)).toEqual([3])
        const selected = editorFixture('- Garden\n  - «Beans\n    - Runner\n  - Peas»\n- Shed')
        expect(dragRoots(selected.state, 4)).toEqual([1, 3])
        expect(dragRoots(selected.state, 5)).toEqual([4])
    })
})

describe('a drop in an editor that shows one run of lines', () => {
    const text = ['- [ ] #P1 water the beans', '  - Garden', '  - Shed', '- Kitchen'].join('\n')

    it('in a Block View, nothing lands beside the Block shown, only inside it', () => {
        const editor = editorFixture('|' + ['- Garden', '  - Beans', '  - Peas', '- Shed'].join('\n'), { extensions: [lineAnchor(), shownRange(blockViewRange())] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        expect(planDrop(editor.state, [2], 0, 'top', 0)).toBeNull()
        expect(planDrop(editor.state, [2], 1, 'top', 1)?.choice.slot).toEqual({ before: 1 })
    })

    it('in a task’s description, the top bullets are reordered among themselves', () => {
        const editor = editorFixture('|' + text, { extensions: [lineAnchor(), shownRange(taskPartRange('description'))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        expect(planDrop(editor.state, [2], 1, 'top', 1)?.choice.slot).toEqual({ before: 1 })
    })
})
