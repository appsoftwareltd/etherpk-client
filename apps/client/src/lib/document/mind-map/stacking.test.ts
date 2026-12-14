import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { MAX_Z, readMapBlock } from './map-block'
import { namedBullets, nodeStack } from './named-nodes'
import { layerOf, lineDepth, nodeOnTop, stackOf, zPast } from './stacking'

const PAGE = ['- Garden', '  - Beans ^b2n6d', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: i1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '- {stack: b2n6d, v: 1, z: 2}', '- {stack: i1abc, v: 1, z: -1}', '```']

describe('what a Mind Map draws over what', () => {
    it('reads each `stack` record as the Node’s or the Pen Line’s it names, and zero for what has none', () => {
        const block = readMapBlock(PAGE)
        expect(stackOf(block, 'i1abc')).toBe(-1)
        expect(stackOf(block, 's2222')).toBe(0)
        // The Node on line 1 alone: a record that names a Pen Line is not a Node's.
        expect([...nodeStack(block, namedBullets(PAGE), PAGE)]).toEqual([[1, 2]])
        expect(stackOf(null, 'b2n6d')).toBe(0)
    })

    it('with no record, draws every Pen Line over every Node, as a map always did', () => {
        expect(layerOf(0, 'ink')).toBeGreaterThan(layerOf(0, 'node'))
    })

    it('finds the Node on top at a point: the furthest forward of those there, and of equals the one drawn last', () => {
        const boxes: [number, { x: number; y: number; w: number; h: number }][] = [
            [0, { x: 0, y: 0, w: 100, h: 40 }],
            [1, { x: 50, y: 20, w: 100, h: 40 }],
            [2, { x: 60, y: 30, w: 100, h: 40 }],
        ]
        const none = () => 0
        // All three hold the point. With no record the last drawn is on top.
        expect(nodeOnTop(boxes, none, 70, 35)).toBe(2)
        // The first brought to the front is the one a press there lands on.
        expect(nodeOnTop(boxes, (line) => (line === 0 ? 2 : 0), 70, 35)).toBe(0)
        // One sent to the back is under the others, and still found where it stands alone.
        expect(nodeOnTop(boxes, (line) => (line === 2 ? -1 : 0), 70, 35)).toBe(1)
        expect(nodeOnTop(boxes, (line) => (line === 2 ? -1 : 0), 155, 60)).toBe(2)
        expect(nodeOnTop(boxes, none, 300, 300)).toBeNull()
    })

    it('orders any two things by their `z`, and within one `z` a Branch Line or a Connector under a Node under a Pen Line', () => {
        const KINDS = ['line', 'node', 'ink'] as const
        const thing = fc.record({ z: fc.integer({ min: -50, max: 50 }), kind: fc.constantFrom(...KINDS) })
        fc.assert(
            fc.property(thing, thing, (a, b) => {
                const [la, lb] = [layerOf(a.z, a.kind), layerOf(b.z, b.kind)]
                if (a.z !== b.z) expect(la < lb).toBe(a.z < b.z)
                else if (a.kind !== b.kind) expect(la < lb).toBe(KINDS.indexOf(a.kind) < KINDS.indexOf(b.kind))
                else expect(la).toBe(lb)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })

    it('draws a line between two Nodes at the depth of the one nearer the front', () => {
        expect(lineDepth(0, 0)).toBe(0)
        expect(lineDepth(3, 0)).toBe(3)
        expect(lineDepth(0, 3)).toBe(3)
        // One end sent to the back: the line stays with the Node in front of it.
        expect(lineDepth(-2, 0)).toBe(0)
        expect(lineDepth(-2, -5)).toBe(-2)
    })

    // What the owner asked: a Node brought to the front or sent to the back takes its lines with it.
    it('keeps every line just under the nearer-front Node it joins, and over everything that Node is over', () => {
        const map = fc.record({
            nodes: fc.array(fc.integer({ min: -6, max: 6 }), { minLength: 2, maxLength: 8 }),
            inks: fc.array(fc.integer({ min: -6, max: 6 }), { maxLength: 6 }),
            ends: fc.array(fc.tuple(fc.nat(7), fc.nat(7)), { minLength: 1, maxLength: 8 }),
        })
        fc.assert(
            fc.property(map, ({ nodes, inks, ends }) => {
                for (const [a, b] of ends) {
                    const [from, to] = [nodes[a % nodes.length], nodes[b % nodes.length]]
                    const front = Math.max(from, to)
                    const line = layerOf(lineDepth(from, to), 'line')
                    // Under the Node nearer the front, so that Node's box covers the line's end.
                    expect(line).toBeLessThan(layerOf(front, 'node'))
                    // Over every Node and Pen Line that Node is in front of.
                    for (const z of nodes) if (z < front) expect(line).toBeGreaterThan(layerOf(z, 'node'))
                    for (const z of inks) if (z < front) expect(line).toBeGreaterThan(layerOf(z, 'ink'))
                    // And under whatever is in front of that Node.
                    for (const z of nodes) if (z > front) expect(line).toBeLessThan(layerOf(z, 'line'))
                    // The same for the ends given the other way round.
                    expect(lineDepth(to, from)).toBe(lineDepth(from, to))
                }
            }),
            { seed: 20261213, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })

    it('puts something in front of all the rest, or behind it, and of what has no record too', () => {
        fc.assert(
            fc.property(fc.array(fc.integer({ min: -1000, max: 1000 }), { maxLength: 12 }), fc.constantFrom('front' as const, 'back' as const), (others, to) => {
                const z = zPast(others, to)!
                for (const other of [0, ...others]) expect(to === 'front' ? z > other : z < other).toBe(true)
                expect(z).not.toBe(0)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
        // Never past what a record can hold.
        expect(zPast([MAX_Z], 'front')).toBeNull()
        expect(zPast([-MAX_Z], 'back')).toBeNull()
    })
})
