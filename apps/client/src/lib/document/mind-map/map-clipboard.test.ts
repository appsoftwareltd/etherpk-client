import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { TextChange } from '../types'
import { readMapBlock } from './map-block'
import { copyNodes, duplicateNodes, pastedOutline, pasteOnCanvas, pasteUnder } from './map-clipboard'
import { namedBullets } from './named-nodes'
import { nodeTree } from './node-tree'

function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

const seeded = (seed: number) => () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
}

const PAGE = ['---', 'mindmap: true', '---', '- Garden', '  - Beans ^b2n6d', '    - Runner', '    ![Rows](../assets/rows.png)', '  - Peas', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 400, py: 40}', '- {place: b2n6d, v: 1, px: 10, py: 20}', '```']

describe('a Node copied', () => {
    it('is its branch of the outline, from column 0, with no written id', () => {
        expect(copyNodes(PAGE, [4]).text).toBe('- Beans\n  - Runner\n  ![Rows](../assets/rows.png)')
        expect(copyNodes(PAGE, [8]).text).toBe('- Shed')
    })

    it('several are copied in page order, and a Node under another of them once', () => {
        expect(copyNodes(PAGE, [8, 5, 4]).text).toBe('- Beans\n  - Runner\n  ![Rows](../assets/rows.png)\n- Shed')
        expect(copyNodes(PAGE, []).text).toBe('')
    })
})

describe('text pasted on a map', () => {
    it('an outline keeps its shape, on the grid from column 0, without ids', () => {
        expect(pastedOutline('    - Beans ^b2n6d\n        - Runner\n    - Peas')).toEqual(['- Beans', '  - Runner', '- Peas'])
    })

    it('words with no bullets are a Node to each line', () => {
        expect(pastedOutline('Compost\n\nWater butt\r\n')).toEqual(['- Compost', '- Water butt'])
    })

    it('a whole Mind Map pasted leaves its frontmatter and its block behind', () => {
        expect(pastedOutline(PAGE.join('\n'))).toEqual(['- Garden', '  - Beans', '    - Runner', '    ![Rows](../assets/rows.png)', '  - Peas', '- Shed'])
    })

    it('a code block in no bullet is a Node that holds it', () => {
        expect(pastedOutline('```js\nlet a = 1\n```')).toEqual(['- ```js', '  let a = 1', '  ```'])
    })

    it('nothing to paste is no Node', () => {
        expect(pastedOutline(' \n\n')).toEqual([])
    })

    it('goes under the selected Node, as its last Nodes', () => {
        const step = pasteUnder(PAGE, 4, ['- Broad', '  - Dwarf', '- French'])
        const after = apply(PAGE, step.changes)
        expect(after.slice(3, 11)).toEqual(['- Garden', '  - Beans ^b2n6d', '    - Runner', '    ![Rows](../assets/rows.png)', '    - Broad', '      - Dwarf', '    - French', '  - Peas'])
        expect(step.made).toEqual([7, 9])
    })

    it('with nothing selected, makes Nodes on the canvas, each put by hand one under the other', () => {
        const step = pasteOnCanvas(PAGE, ['- Pond', '  - Frogs', '- Hedge'], { x: 100, y: 200 }, 56, [], seeded(2))
        const after = apply(PAGE, step.changes)
        const pond = /^- Pond \^(\w{5})$/.exec(after[9])![1]
        const hedge = /^- Hedge \^(\w{5})$/.exec(after[11])![1]
        expect(after[10]).toBe('  - Frogs')
        expect(step.made).toEqual([9, 11])
        const block = readMapBlock(after)!
        expect(block.records.get(`place:${pond}`)).toMatchObject({ px: 100, py: 200 })
        expect(block.records.get(`place:${hedge}`)).toMatchObject({ px: 100, py: 256 })
        expect(block.damaged).toEqual([])
    })

    it('on a page with no Node, the first Node is the page’s first block, above the block', () => {
        const empty = ['---', 'mindmap: true', '---', '', '```mindmap.map', '- {map: 1, layout: right}', '```']
        const step = pasteOnCanvas(empty, ['- Pond'], { x: 1, y: 2 }, 56, [], seeded(2))
        const after = apply(empty, step.changes)
        expect(after[3]).toMatch(/^- Pond \^\w{5}$/)
        expect(step.made).toEqual([3])
        expect(readMapBlock(after)!.damaged).toEqual([])
    })
})

describe('a Node duplicated', () => {
    it('is written after it at its depth, with everything under it and no id', () => {
        const step = duplicateNodes(PAGE, [4], () => null)
        const after = apply(PAGE, step.changes)
        expect(after.slice(4, 11)).toEqual(['  - Beans ^b2n6d', '    - Runner', '    ![Rows](../assets/rows.png)', '  - Beans', '    - Runner', '    ![Rows](../assets/rows.png)', '  - Peas'])
        expect(step.made).toEqual([7])
    })

    it('at the top of the outline is put by hand where it is told, under an id of its own', () => {
        const step = duplicateNodes(PAGE, [8], () => ({ x: 424, y: 64 }), seeded(4))
        const after = apply(PAGE, step.changes)
        const id = /^- Shed \^(\w{5})$/.exec(after[9])![1]
        expect(id).not.toBe('s2222')
        expect(readMapBlock(after)!.records.get(`place:${id}`)).toMatchObject({ px: 424, py: 64 })
        expect(step.made).toEqual([9])
    })

    it('keeps the colour of each Node it was made from, under ids of the copy’s own', () => {
        const coloured = [...PAGE.slice(0, -1), '- {fill: b2n6d, v: 1, colour: "#7dd3fc"}', '```']
        const step = duplicateNodes(coloured, [4], () => null, seeded(6))
        const after = apply(coloured, step.changes)
        const id = /^ {2}- Beans \^(\w{5})$/.exec(after[7])![1]
        expect(id).not.toBe('b2n6d')
        expect(readMapBlock(after)!.records.get(`fill:${id}`)).toMatchObject({ colour: '#7dd3fc' })
        expect(readMapBlock(after)!.records.get('fill:b2n6d')).toMatchObject({ colour: '#7dd3fc' })
    })

    it('several at once: each after its own, and a Node under another of them once', () => {
        const step = duplicateNodes(PAGE, [5, 7, 4], () => null)
        const after = apply(PAGE, step.changes)
        expect(after.slice(3, 13)).toEqual(['- Garden', '  - Beans ^b2n6d', '    - Runner', '    ![Rows](../assets/rows.png)', '  - Beans', '    - Runner', '    ![Rows](../assets/rows.png)', '  - Peas', '  - Peas', '- Shed ^s2222'])
        expect(step.made).toEqual([7, 11])
    })
})

describe('copy then paste, over many outlines', () => {
    const outlineArb = fc.array(fc.tuple(fc.constantFrom(-1, 0, 1), fc.constantFrom('Beans', 'Peas', 'Shed ^s2222', '[ ] Sow ^k3j9a ^w9x3f', 'Runner beans', '')), { minLength: 1, maxLength: 8 }).map((steps) => {
        let depth = -1
        return steps.map(([step, words]) => {
            depth = depth < 0 ? 0 : Math.max(0, Math.min(depth + 1, depth + step))
            return `${'  '.repeat(depth)}- ${words}`
        })
    })

    it('a branch copied and pasted under a Node is the same tree there, and carries no id', () => {
        fc.assert(
            fc.property(outlineArb, fc.nat(), fc.nat(), (page, pick, onto) => {
                const from = pick % page.length
                const under = onto % page.length
                const copied = copyNodes(page, [from]).text
                const outline = pastedOutline(copied)
                // What is pasted reads as what was copied.
                expect(outline.join('\n')).toBe(copied)
                const step = pasteUnder(page, under, outline)
                const after = apply(page, step.changes)
                const shape = (lines: string[], root: number) => {
                    const tree = nodeTree(lines)
                    const walk = (line: number): unknown => [lines[line].trim().replace(/( \^\w{5})+$/, ''), tree.byLine.get(line)!.children.map((child) => walk(child.line))]
                    return walk(root)
                }
                expect(shape(after, step.made[0])).toEqual(shape(page, from))
                expect(nodeTree(after).byLine.get(step.made[0])!.parent?.line).toBe(under)
                // The paste puts no id on a second bullet: each id is on as many bullets as it was.
                const before = namedBullets(page)
                for (const [id, holders] of namedBullets(after)) expect(holders).toHaveLength(before.get(id)!.length)
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })
})

describe('text pasted on a map that holds the lines of a Mind Map Block', () => {
    it('leaves out a block inside a block, and an opening line that nothing closes', () => {
        const text = ['- Looks harmless', '  ```mindmap.map', '  - {map: 99, layout: down}', '  - {ink: zzzzz, v: 1, tool: pen, colour: red, width: 40, d: "0 0 500 500"}', '  ```mindmap.map', '  ```', '  ```'].join('\n')
        const outline = pastedOutline(text)
        expect(outline.some((line) => line.includes('mindmap.map'))).toBe(false)
        const after = apply(PAGE, pasteUnder(PAGE, 7, outline).changes)
        expect(readMapBlock(after)!.records.size).toBe(readMapBlock(PAGE)!.records.size)
        expect(readMapBlock(after)!.others).toEqual([])
    })

    it('keeps a bullet whose words are the opening line: that is a Node with those words', () => {
        expect(pastedOutline('- ```mindmap.map\n- Peas')).toEqual(['- ```mindmap.map', '- Peas'])
    })
})
