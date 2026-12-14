/**
 * The moves of a [[Pen Line]] (ADR 0239): a line moved, scaled and turned, alone or as part of a
 * selection, always ends where the gesture put it, and what an eraser leaves is always part of the
 * line it cut.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { applyMatrix, centreOf, composeMove, eraseFrom, formatPoints, lassoed, matrixOf, type Move, movedPoints, NODE_REACH, nodeUnder, parseNumbers, pointInPolygon, rehomed } from './pen-lines'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261211 : Number(seed) }
}

const coord = fc.integer({ min: -2000, max: 2000 }).map((n) => n / 4)
const pointsArb = fc.array(fc.tuple(coord, coord), { minLength: 2, maxLength: 12 }).map((pairs) => pairs.flat())
const moveArb: fc.Arbitrary<Move> = fc.record({
    dx: coord,
    dy: coord,
    scale: fc.integer({ min: 20, max: 400 }).map((n) => n / 100),
    turn: fc.integer({ min: -360, max: 360 }),
})

const close = (a: readonly number[], b: readonly number[]) => {
    expect(a.length).toBe(b.length)
    a.forEach((value, i) => expect(Math.abs(value - b[i])).toBeLessThan(1e-6))
}

describe('a Pen Line’s moves', () => {
    it('one move that stands for a move and then a selection’s move puts every point where the two did', () => {
        fc.assert(
            fc.property(pointsArb, moveArb, moveArb, fc.tuple(coord, coord), (points, first, then, about) => {
                const twoSteps = applyMatrix(movedPoints(points, first), matrixOf(then, about))
                close(movedPoints(points, composeMove(points, first, then, about)), twoSteps)
            }),
            fuzz(500),
        )
    })

    it('a move with no shift, scale 1 and no turn leaves the points', () => {
        fc.assert(
            fc.property(pointsArb, (points) => close(movedPoints(points, { dx: 0, dy: 0, scale: 1, turn: 0 }), points)),
            fuzz(100),
        )
    })

    it('turns and scales about the middle of the line’s own bounds, which only the shift moves', () => {
        fc.assert(
            fc.property(pointsArb, moveArb, (points, move) => {
                const centre = centreOf(points)
                close(applyMatrix(centre, matrixOf(move, centre)), [centre[0] + move.dx, centre[1] + move.dy])
            }),
            fuzz(200),
        )
    })

    it('points read back as they were written, to a tenth', () => {
        fc.assert(
            fc.property(pointsArb, (points) => {
                const read = parseNumbers(formatPoints(points))
                expect(read.length).toBe(points.length)
                read.forEach((value, i) => expect(Math.abs(value - points[i])).toBeLessThanOrEqual(0.05 + 1e-9))
            }),
            fuzz(200),
        )
    })
})

describe('an eraser', () => {
    it('leaves only points of the line, in their order, none within its reach, with their own pressures', () => {
        fc.assert(
            fc.property(pointsArb, pointsArb, fc.integer({ min: 1, max: 40 }), (points, eraser, radius) => {
                const pressures = Array.from({ length: points.length / 2 }, (_, i) => i / 100)
                const pieces = eraseFrom(points, pressures, eraser, radius)
                if (pieces === null) return
                let from = 0
                for (const piece of pieces) {
                    expect(piece.points.length).toBeGreaterThanOrEqual(4)
                    for (let i = 0; i < piece.points.length; i += 2) {
                        // Each point of a piece is a point of the line, after the piece's last one.
                        let at = -1
                        for (let k = from; k < points.length / 2 && at < 0; k++) if (points[k * 2] === piece.points[i] && points[k * 2 + 1] === piece.points[i + 1] && pressures[k] === piece.pressures![i / 2]) at = k
                        expect(at).toBeGreaterThanOrEqual(0)
                        from = at + 1
                        for (let e = 0; e < eraser.length; e += 2) expect(Math.hypot(piece.points[i] - eraser[e], piece.points[i + 1] - eraser[e + 1])).toBeGreaterThan(radius)
                    }
                }
            }),
            fuzz(500),
        )
    })

    it('cuts a line in two where it crosses, and leaves a line it does not reach', () => {
        const line = [0, 0, 10, 0, 20, 0, 30, 0, 40, 0]
        expect(eraseFrom(line, undefined, [20, -10, 20, 10], 3)).toEqual([{ points: [0, 0, 10, 0] }, { points: [30, 0, 40, 0] }])
        // Between two points, reaching neither: the line still parts there.
        expect(eraseFrom(line, undefined, [15, -10, 15, 10], 2)).toEqual([{ points: [0, 0, 10, 0] }, { points: [20, 0, 30, 0, 40, 0] }])
        expect(eraseFrom(line, undefined, [20, 50, 30, 50], 3)).toBeNull()
        expect(eraseFrom(line, undefined, [0, 0, 40, 0], 3)).toEqual([])
    })
})

describe('the lasso', () => {
    const square = [0, 0, 100, 0, 100, 100, 0, 100]
    it('knows inside from outside', () => {
        expect(pointInPolygon(50, 50, square)).toBe(true)
        expect(pointInPolygon(150, 50, square)).toBe(false)
        expect(pointInPolygon(-1, 50, square)).toBe(false)
    })
    it('picks a line that is mostly inside it', () => {
        expect(lassoed([10, 10, 20, 20, 30, 30], square)).toBe(true)
        expect(lassoed([10, 10, 120, 20, 130, 30], square)).toBe(false)
        expect(lassoed([10, 10, 20, 20], [0, 0, 100, 0])).toBe(false)
    })
})

describe('the Node a line was drawn over', () => {
    const boxes = new Map([
        [3, { x: 0, y: 0, w: 100, h: 40 }],
        [7, { x: 0, y: 100, w: 100, h: 40 }],
    ])
    it('is the one the whole line was drawn on, within reach of its edges, the nearest when two hold it', () => {
        // A loop round the first Node, and an underline just below the second.
        expect(nodeUnder(boxes, [-10, -10, 110, -10, 110, 50, -10, 50])).toBe(3)
        expect(nodeUnder(boxes, [0, 146, 100, 148])).toBe(7)
        // Between the two, in reach of both: the nearer.
        expect(nodeUnder(boxes, [0, 62, 100, 64])).toBe(3)
    })
    it('is none for a line out on the canvas, and none for one that reaches further than a Node', () => {
        expect(nodeUnder(boxes, [400, 400, 450, 450])).toBeNull()
        // An arrow drawn from one Node to the other, and a scribble across both: the canvas's, so neither Node carries it off.
        expect(nodeUnder(boxes, [50, 20, 50, 120])).toBeNull()
        expect(nodeUnder(boxes, [-200, -200, 300, 300, -100, 250])).toBeNull()
        // Starting on a Node and running off it.
        expect(nodeUnder(boxes, [10, 10, 180, 20])).toBeNull()
    })
    it('holds, whatever the Node and the line: a line is a Node’s only when every point of it is within reach of that Node', () => {
        const boxArb = fc.record({ x: fc.integer({ min: -300, max: 300 }), y: fc.integer({ min: -300, max: 300 }), w: fc.integer({ min: 40, max: 300 }), h: fc.integer({ min: 30, max: 120 }) })
        const pointsArb = fc.array(fc.integer({ min: -500, max: 500 }), { minLength: 4, maxLength: 20 }).map((all) => (all.length % 2 === 0 ? all : all.slice(1)))
        fc.assert(
            fc.property(fc.array(boxArb, { minLength: 1, maxLength: 4 }), pointsArb, (list, points) => {
                const many = new Map(list.map((box, i) => [i, box]))
                const home = nodeUnder(many, points)
                const within = (box: { x: number; y: number; w: number; h: number }) => points.every((value, i) => (i % 2 === 0 ? value >= box.x - NODE_REACH && value <= box.x + box.w + NODE_REACH : value >= box.y - NODE_REACH && value <= box.y + box.h + NODE_REACH))
                if (home === null) expect(list.some(within)).toBe(false)
                else expect(within(many.get(home)!)).toBe(true)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })
})

describe('a Pen Line written as another Node’s, or as the canvas’s', () => {
    it('stands where it stood: only what its points count from changes', () => {
        const moveArb = fc.record({ dx: fc.integer({ min: -200, max: 200 }), dy: fc.integer({ min: -200, max: 200 }), scale: fc.constantFrom(0.5, 1, 1.5, 2), turn: fc.constantFrom(0, 30, 90, 215) })
        const at = fc.tuple(fc.integer({ min: -400, max: 400 }), fc.integer({ min: -400, max: 400 }))
        const pointsArb = fc.array(fc.integer({ min: -100, max: 100 }), { minLength: 4, maxLength: 16 }).map((all) => (all.length % 2 === 0 ? all : all.slice(1)))
        fc.assert(
            fc.property(pointsArb, moveArb, at, at, (points, move, from, to) => {
                const before = movedPoints(points, move).map((value, i) => value + from[i % 2])
                const after = movedPoints(points, rehomed(move, from, to)).map((value, i) => value + to[i % 2])
                after.forEach((value, i) => expect(value).toBeCloseTo(before[i], 6))
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })
})
