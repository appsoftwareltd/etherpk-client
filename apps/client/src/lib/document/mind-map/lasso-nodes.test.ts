import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { carriedBy, nodeAtPoint, nodesInLoop, topNodes } from './lasso-nodes'
import type { Box } from './layout'
import { nodeTree } from './node-tree'

const PAGE = ['- Garden', '  - Beans', '    - Runner', '  - Peas', '- Shed']
const tree = nodeTree(PAGE)
const boxes = new Map<number, Box>([
    [0, { x: 0, y: 0, w: 100, h: 40 }],
    [1, { x: 200, y: 0, w: 100, h: 40 }],
    [2, { x: 400, y: 0, w: 100, h: 40 }],
    [3, { x: 200, y: 100, w: 100, h: 40 }],
    [4, { x: 0, y: 300, w: 100, h: 40 }],
])

describe('the Nodes a lasso holds', () => {
    it('picks the Nodes whose middle is inside the loop', () => {
        // Round Beans and Peas, and the left half of Runner, whose middle is outside.
        expect(nodesInLoop(boxes, [180, -20, 440, -20, 440, 160, 180, 160])).toEqual([1, 3])
        expect(nodesInLoop(boxes, [0, 0, 10, 10])).toEqual([])
    })

    it('finds the Node at a point', () => {
        expect(nodeAtPoint(boxes, 250, 120)).toBe(3)
        expect(nodeAtPoint(boxes, 150, 120)).toBeNull()
    })

    it('moves and deletes only the picked Nodes with no picked Node above them', () => {
        expect(topNodes(tree, [2, 1, 4])).toEqual([1, 4])
        expect(topNodes(tree, [2, 3])).toEqual([2, 3])
        // A line that is no Node is no Node to move.
        expect(topNodes(tree, [9])).toEqual([])
        expect([...carriedBy(tree, [1, 4])].sort()).toEqual([1, 2, 4])
    })

    it('whatever is picked, each picked Node is carried by exactly one of the Nodes moved', () => {
        const outline = fc.array(fc.nat(2), { minLength: 1, maxLength: 10 }).map((steps) => {
            let depth = 0
            return steps.map((step, i) => {
                depth = i === 0 ? 0 : Math.min(depth + 1, step)
                return `${'  '.repeat(depth)}- n${i}`
            })
        })
        fc.assert(
            fc.property(outline, fc.array(fc.nat(9), { maxLength: 6 }), (lines, picks) => {
                const made = nodeTree(lines)
                const picked = [...new Set(picks.filter((line) => line < lines.length))]
                const tops = topNodes(made, picked)
                // No Node moved is under another Node moved.
                for (const top of tops) expect([...carriedBy(made, tops.filter((other) => other !== top))].includes(top)).toBe(false)
                // Every picked Node goes with them.
                const carried = carriedBy(made, tops)
                for (const line of picked) expect(carried.has(line)).toBe(true)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })
})
