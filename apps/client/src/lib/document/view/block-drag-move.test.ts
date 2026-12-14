import { describe, expect, it } from 'vitest'

import { editorFixture } from './testing/editor-state-fixture'
import { foldedBulletLines, toggleBulletFoldSpec } from './augmentations/outline-folds'
import { moveBlocksTransaction } from './block-drag-move'

const lines = (...all: string[]) => all.join('\n')

describe('moving dragged Blocks to a slot', () => {
    it('moves a branch with its children and puts the caret at the start of its words', () => {
        const editor = editorFixture('|' + lines('- Garden', '  - Beans', '    - Runner', '- Shed', '  - Hooks'))
        const tr = moveBlocksTransaction(editor.state, [1], { firstChildOf: 3 })!
        editor.dispatch(tr)
        expect(editor.fixture()).toBe(lines('- Garden', '- Shed', '  - |Beans', '    - Runner', '  - Hooks'))
    })

    it('moves several selected branches together, in their order, to one slot', () => {
        const editor = editorFixture('|' + lines('- Garden', '- Beans', '- Peas', '- Shed', '  - Hooks'))
        editor.dispatch(moveBlocksTransaction(editor.state, [1, 2], { lastChildOf: 3 })!)
        expect(editor.text()).toBe(lines('- Garden', '- Shed', '  - Hooks', '  - Beans', '  - Peas'))
    })

    it('keeps a folded branch folded when the branch is the part written again', () => {
        // Six lines passed, two moved: the branch is written again at its new place.
        const editor = editorFixture('|' + lines('- Beans', '  - Runner', '- a', '- b', '- c', '- d', '- e', '- f'))
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        editor.dispatch(moveBlocksTransaction(editor.state, [0], { after: 7 })!)
        expect(editor.text()).toBe(lines('- a', '- b', '- c', '- d', '- e', '- f', '- Beans', '  - Runner'))
        expect(foldedBulletLines(editor.state)).toEqual([7])
    })

    it('keeps a folded branch folded when the lines it passes are the part written again', () => {
        const editor = editorFixture('|' + lines('- a', '- Beans', '  - Runner', '  - Dwarf', '  - Broad'))
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 2)!))
        editor.dispatch(moveBlocksTransaction(editor.state, [1], { before: 0 })!)
        expect(editor.text()).toBe(lines('- Beans', '  - Runner', '  - Dwarf', '  - Broad', '- a'))
        expect(foldedBulletLines(editor.state)).toEqual([1])
    })

    it('is one step of Undo', () => {
        const before = lines('- Garden', '  - Beans', '- Shed')
        const editor = editorFixture('|' + before)
        editor.dispatch(moveBlocksTransaction(editor.state, [1], { after: 2 })!)
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('|' + before)
    })

    it('moves a root nested in another dragged root with it, not on its own', () => {
        const editor = editorFixture('|' + lines('- a', '  - a1', '- b', '- c'))
        editor.dispatch(moveBlocksTransaction(editor.state, [0, 1], { after: 3 })!)
        expect(editor.text()).toBe(lines('- b', '- c', '- a', '  - a1'))
    })

    it('moves nothing when the slot is inside a dragged branch or where it already is', () => {
        const editor = editorFixture('|' + lines('- Garden', '  - Beans', '- Shed'))
        expect(moveBlocksTransaction(editor.state, [0], { firstChildOf: 1 })).toBeNull()
        expect(moveBlocksTransaction(editor.state, [1], { firstChildOf: 0 })).toBeNull()
    })
})
