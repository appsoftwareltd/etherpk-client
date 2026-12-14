import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { toView } from './camera'
import { cascaded, CASCADE_STEP, middleSpot } from './new-node-spot'

/**
 * Where New node puts a [[Node]] (`new-node-spot.ts`), over any view and any map: its middle is the
 * middle of the View, and it never hides another Node: one with its corner or its middle on the same
 * spot, or one that lies whole under it.
 */
/**
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261213 : Number(seed) }
}

const camera = fc.record({ left: fc.integer({ min: -4000, max: 4000 }), top: fc.integer({ min: -4000, max: 4000 }), zoom: fc.double({ min: 0.1, max: 3, noNaN: true }) })
const view = fc.record({ width: fc.integer({ min: 200, max: 2400 }), height: fc.integer({ min: 200, max: 1600 }) })
const size = fc.record({ w: fc.integer({ min: 40, max: 320 }), h: fc.integer({ min: 20, max: 200 }) })
const box = fc.record({ x: fc.integer({ min: -300, max: 300 }), y: fc.integer({ min: -300, max: 300 }), w: fc.integer({ min: 40, max: 500 }), h: fc.integer({ min: 24, max: 300 }) })
/** Nodes that crowd the cascade from the origin: each a step along it, a few units off. */
const onTheSteps = fc
    .array(fc.record({ step: fc.integer({ min: 0, max: 12 }), dx: fc.integer({ min: -11, max: 11 }), dy: fc.integer({ min: -11, max: 11 }), w: fc.integer({ min: 40, max: 300 }), h: fc.integer({ min: 24, max: 120 }) }), { maxLength: 14 })
    .map((each) => each.map(({ step, dx, dy, w, h }) => ({ x: step * CASCADE_STEP + dx, y: step * CASCADE_STEP + dy, w, h })))

type Rect = { x: number; y: number; w: number; h: number }
/**
 * The test's own geometry: nothing of `new-node-spot.ts` judges here. A new Node of `size` at `at`
 * hides `other` when their corners, or their middles, are less than half a step apart, across and
 * down, or when all of `other` is under it.
 */
const near = (ax: number, ay: number, bx: number, by: number) => Math.abs(ax - bx) < 12 && Math.abs(ay - by) < 12
const hides = (at: { x: number; y: number }, size: { w: number; h: number }, other: Rect) =>
    near(at.x, at.y, other.x, other.y) ||
    near(at.x + size.w / 2, at.y + size.h / 2, other.x + other.w / 2, other.y + other.h / 2) ||
    (other.x >= at.x && other.y >= at.y && other.x + other.w <= at.x + size.w && other.y + other.h <= at.y + size.h)

describe('where New node puts a Node, over any view', () => {
    it('the Node’s middle is the middle of the View, to the half unit a place is kept to', () => {
        fc.assert(
            fc.property(camera, view, size, (at, seen, node) => {
                const spot = middleSpot(at, seen.width, seen.height, node)
                expect(Number.isInteger(spot.x) && Number.isInteger(spot.y)).toBe(true)
                const [x, y] = toView(at, spot.x + node.w / 2, spot.y + node.h / 2)
                // A whole map unit is `zoom` px on screen, and the corner is within half a unit of where it would be exact.
                expect(Math.abs(x - seen.width / 2)).toBeLessThanOrEqual(at.zoom / 2 + 1e-6)
                expect(Math.abs(y - seen.height / 2)).toBeLessThanOrEqual(at.zoom / 2 + 1e-6)
            }),
            fuzz(300),
        )
    })

    it('the cascade never leaves the Node where it hides another, and steps no further than it must', () => {
        fc.assert(
            fc.property(fc.oneof(fc.array(box, { maxLength: 20 }), onTheSteps), size, (boxes, node) => {
                const at = { x: 0, y: 0 }
                const spot = cascaded(at, node, boxes)
                expect(boxes.some((each) => hides(spot, node, each))).toBe(false)
                // It is a whole number of steps down and to the right, and every step before it hid a Node.
                const steps = spot.x / CASCADE_STEP
                expect(Number.isInteger(steps) && steps >= 0 && spot.y === spot.x).toBe(true)
                for (let k = 0; k < steps; k++) expect(boxes.some((each) => hides({ x: k * CASCADE_STEP, y: k * CASCADE_STEP }, node, each))).toBe(true)
            }),
            fuzz(300),
        )
    })
})
