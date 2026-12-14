import { describe, expect, it } from 'vitest'

import { moveBranchTo, type BranchSlot } from './branch-move'

const L = (s: string) => s.split('\n')

/** The page after moving the branch at line `root` to `slot`, or null when nothing would move. */
function moved(src: string, root: number, slot: BranchSlot): string | null {
    const move = moveBranchTo(L(src), root, slot)
    return move ? move.lines.join('\n') : null
}

const garden = ['- Garden', '  - Beans', '    - Runner', '  - Peas', '- Shed', '  - Hooks'].join('\n')

describe('moveBranchTo: a branch goes to any slot with everything nested under it', () => {
    it('before a sibling further up keeps its children and its depth', () => {
        expect(moved(garden, 3, { before: 1 })).toBe(['- Garden', '  - Peas', '  - Beans', '    - Runner', '- Shed', '  - Hooks'].join('\n'))
    })

    it('after a branch further down lands past that whole branch', () => {
        expect(moved(garden, 0, { after: 4 })).toBe(['- Shed', '  - Hooks', '- Garden', '  - Beans', '    - Runner', '  - Peas'].join('\n'))
    })

    it('as the first child of another bullet takes that bullet\'s child depth', () => {
        expect(moved(garden, 1, { firstChildOf: 4 })).toBe(['- Garden', '  - Peas', '- Shed', '  - Beans', '    - Runner', '  - Hooks'].join('\n'))
    })

    it('as the last child of another bullet goes after its last descendant', () => {
        expect(moved(garden, 4, { lastChildOf: 1 })).toBe(['- Garden', '  - Beans', '    - Runner', '    - Shed', '      - Hooks', '  - Peas'].join('\n'))
    })

    it('as the child of a bullet with no children goes one level under it', () => {
        expect(moved(garden, 3, { firstChildOf: 2 })).toBe(['- Garden', '  - Beans', '    - Runner', '      - Peas', '- Shed', '  - Hooks'].join('\n'))
    })

    it('carries continuation lines and fenced code with the branch, shifted by the same columns', () => {
        const src = ['- Garden', '  - Beans', '    sown in May', '    ```', '    seeds: 12', '    ```', '- Shed'].join('\n')
        expect(moved(src, 1, { firstChildOf: 6 })).toBe(['- Garden', '- Shed', '  - Beans', '    sown in May', '    ```', '    seeds: 12', '    ```'].join('\n'))
    })

    it('outdents a branch that goes to a shallower slot, keeping its own nesting', () => {
        expect(moved(garden, 1, { after: 4 })).toBe(['- Garden', '  - Peas', '- Shed', '  - Hooks', '- Beans', '  - Runner'].join('\n'))
    })

    it('reports the branch, where it goes and the shift, in the lines before the move', () => {
        const move = moveBranchTo(L(garden), 1, { firstChildOf: 4 })!
        expect(move.branch).toEqual({ start: 1, end: 2 })
        expect(move.at).toBe(5)
        expect(move.indentDelta).toBe(0)
    })
})

describe('moveBranchTo refuses a move that cannot be made', () => {
    it('into its own branch', () => {
        expect(moved(garden, 0, { firstChildOf: 1 })).toBeNull()
        expect(moved(garden, 0, { after: 3 })).toBeNull()
        expect(moved(garden, 1, { lastChildOf: 1 })).toBeNull()
    })

    it('to where it already is', () => {
        expect(moved(garden, 1, { before: 3 })).toBeNull()
        expect(moved(garden, 3, { after: 1 })).toBeNull()
        expect(moved(garden, 1, { firstChildOf: 0 })).toBeNull()
    })

    it('from or to a line that is no bullet', () => {
        const src = ['# Garden', '- Beans', 'prose', '- Shed'].join('\n')
        expect(moved(src, 0, { after: 3 })).toBeNull()
        expect(moved(src, 1, { after: 2 })).toBeNull()
    })

    it('from or to a bullet inside code or the frontmatter', () => {
        const src = ['---', 'tags:', '  - garden', '---', '- Beans', '```', '- not a bullet', '```', '- Shed'].join('\n')
        expect(moved(src, 2, { after: 8 })).toBeNull()
        expect(moved(src, 4, { after: 6 })).toBeNull()
        expect(moved(src, 6, { before: 4 })).toBeNull()
    })
})

describe('moveBranchTo writes the indentation the outline around the slot uses', () => {
    it('tabs where the outline is indented with tabs', () => {
        const src = ['- a', '\t- b', '- c', '\t- c1'].join('\n')
        expect(moved(src, 2, { lastChildOf: 0 })).toBe(['- a', '\t- b', '\t- c', '\t\t- c1'].join('\n'))
        expect(moved(src, 2, { firstChildOf: 1 })).toBe(['- a', '\t- b', '\t\t- c', '\t\t\t- c1'].join('\n'))
    })

    it('a four-space grid where the outline nests by four', () => {
        const src = ['- a', '    - b', '- c'].join('\n')
        expect(moved(src, 2, { after: 1 })).toBe(['- a', '    - b', '    - c'].join('\n'))
    })

    it('out of a tab outline to the margin', () => {
        const src = ['- a', '\t- b', '\t\t- b1', '- c'].join('\n')
        expect(moved(src, 1, { after: 3 })).toBe(['- a', '- c', '- b', '\t- b1'].join('\n'))
    })
})
