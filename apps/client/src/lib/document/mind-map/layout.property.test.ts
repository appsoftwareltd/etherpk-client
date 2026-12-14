/**
 * Properties of the Mind Map layout over random outlines, Node sizes, folds and hand-set positions:
 * every shown Node has a box, no two Nodes that flow in the tree overlap, children stand to the
 * right of their parent in the outline's order, a hand-set Node stands where it was put, and the
 * same input always gives the same layout.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type Box, layoutMap, type Size } from './layout'
import { type MapNode, nodeTree } from './node-tree'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

const outline = fc.array(fc.constantFrom(-2, -1, 0, 1, 1), { minLength: 1, maxLength: 40 }).map((steps) => {
    let depth = -1
    return steps.map((step, k) => {
        depth = depth < 0 ? 0 : Math.max(0, Math.min(depth + 1, depth + step))
        return `${'  '.repeat(depth)}- node ${k}`
    })
})

const scenario = outline.chain((lines) =>
    fc.tuple(
        fc.constant(lines),
        fc.array(fc.record({ w: fc.integer({ min: 40, max: 300 }), h: fc.integer({ min: 24, max: 200 }) }), { minLength: lines.length, maxLength: lines.length }),
        fc.array(fc.nat(lines.length - 1), { maxLength: 3 }),
        fc.array(fc.tuple(fc.nat(lines.length - 1), fc.integer({ min: -800, max: 800 }), fc.integer({ min: -800, max: 800 })), { maxLength: 2 }),
    ),
)

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

/** Whether `node` or an ancestor is hand-placed: its subtree is laid out apart from the tree's flow. */
function detached(node: MapNode, placed: ReadonlyMap<number, unknown>): boolean {
    for (let n: MapNode | null = node; n; n = n.parent) if (placed.has(n.line)) return true
    return false
}

describe('the Mind Map layout', () => {
    it('gives every shown Node a box, keeps the flowing tree apart, and puts children right of their parent in order', () => {
        fc.assert(
            fc.property(scenario, ([lines, sizeList, foldPicks, placings]) => {
                const tree = nodeTree(lines)
                const sizes = new Map<number, Size>(sizeList.map((s, i) => [i, s]))
                const folded = new Set(foldPicks)
                const placed = new Map(placings.map(([line, x, y]) => [line, { x, y }]))
                const boxes = layoutMap({ tree, sizes, folded, placed })
                const hidden = (node: MapNode) => {
                    for (let n = node.parent; n; n = n.parent) if (folded.has(n.line)) return true
                    return false
                }
                const shown = tree.nodes.filter((node) => !hidden(node))
                for (const node of shown) expect(boxes.has(node.line), `node ${node.line} has a box`).toBe(true)
                for (const node of tree.nodes.filter(hidden)) expect(boxes.has(node.line)).toBe(false)
                const flowing = shown.filter((node) => !detached(node, placed))
                for (let i = 0; i < flowing.length; i++) {
                    for (let j = i + 1; j < flowing.length; j++) {
                        expect(overlaps(boxes.get(flowing[i].line)!, boxes.get(flowing[j].line)!), `${flowing[i].line} and ${flowing[j].line} overlap`).toBe(false)
                    }
                }
                for (const node of shown) {
                    const kids = folded.has(node.line) ? [] : node.children.filter((kid) => !placed.has(kid.line))
                    const parent = boxes.get(node.line)!
                    for (const kid of kids) expect(boxes.get(kid.line)!.x).toBeGreaterThanOrEqual(parent.x + parent.w)
                    for (let k = 1; k < kids.length; k++) expect(boxes.get(kids[k].line)!.y).toBeGreaterThan(boxes.get(kids[k - 1].line)!.y)
                }
                for (const [line, at] of placed) {
                    const node = tree.byLine.get(line)!
                    if (hidden(node)) continue
                    expect(boxes.get(line)).toMatchObject({ x: at.x, y: at.y })
                }
                expect(layoutMap({ tree, sizes, folded, placed })).toEqual(boxes)
            }),
            fuzz(500),
        )
    })
})
