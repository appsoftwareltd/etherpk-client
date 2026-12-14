import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { bendAt, bendTo, connectorShape, type Pin, pinAt, pinForPress, pinPoint, samePin } from './connectors'
import type { Box } from './layout'
import { SIDES } from './map-block'

const A: Box = { x: 0, y: 0, w: 100, h: 40 }
const B: Box = { x: 300, y: 0, w: 100, h: 40 }

/** The numbers of a path, in order. */
const numbers = (d: string) => d.match(/-?\d+(\.\d+)?/g)!.map(Number)
/** How far the point stands outside `box`'s edge: below zero, that far inside it. */
function outsideBy(box: Box, x: number, y: number): number {
    const dx = Math.max(box.x - x, x - (box.x + box.w))
    const dy = Math.max(box.y - y, y - (box.y + box.h))
    return dx <= 0 && dy <= 0 ? Math.max(dx, dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
}

describe('a Connector’s line', () => {
    it('straight, runs between the two edges that face each other: under the edge with no arrow head, a little short of the one with a head', () => {
        expect(connectorShape(A, B, { path: 'straight', ends: 'none' })).toEqual({ d: 'M97 20L303 20', heads: [], label: { x: 200, y: 20 }, start: { x: 100, y: 20 }, end: { x: 300, y: 20 } })
        expect(connectorShape(A, B, { path: 'straight', ends: 'end' }).d).toBe('M97 20L297 20')
        expect(connectorShape(A, B, { path: 'straight', ends: 'start' }).d).toBe('M103 20L303 20')
        expect(connectorShape(A, B, { path: 'straight', ends: 'both' }).d).toBe('M103 20L297 20')
    })

    it('curved, bows away from the straight line, with its label on the curve', () => {
        const shape = connectorShape(A, B, { path: 'curved', ends: 'none' })
        expect(shape.d.startsWith('M')).toBe(true)
        expect(shape.d).toContain('Q')
        // Left of its travel: above a line that runs left to right.
        expect(shape.label.y).toBeLessThan(20)
        expect(shape.label.x).toBe(200)
    })

    it('between two Nodes one over the other, goes out to the right and round, never under what stands between', () => {
        const below: Box = { x: 20, y: 200, w: 140, h: 40 }
        const shape = connectorShape(A, below, { path: 'curved', ends: 'end' })
        // Its middle stands 80 out from the further right edge, half way down.
        expect(shape.label).toEqual({ x: 243, y: 120 })
        expect(shape.d).toMatch(/^M97 20C(\d+(\.\d+)?) 20 \1 220 163 220$/)
        // A wide Node between the two pushes the middle out past its own right edge.
        const between: Box = { x: 40, y: 100, w: 400, h: 40 }
        expect(connectorShape(A, below, { path: 'curved', ends: 'end' }, [between]).label.x).toBeGreaterThan(between.x + between.w)
        // One that stands clear of the span between them does not.
        expect(connectorShape(A, below, { path: 'curved', ends: 'end' }, [{ ...between, y: 400 }]).label.x).toBe(243)
        // Straight is the person's choice, and stays straight.
        expect(connectorShape(A, below, { path: 'straight', ends: 'none' }).d).toMatch(/^M[^CQ]*L[^CQ]*$/)
    })

    it('has an arrow head at its end, at its start, at both ends, or none', () => {
        expect(connectorShape(A, B, { path: 'straight', ends: 'end' }).heads).toHaveLength(1)
        expect(connectorShape(A, B, { path: 'straight', ends: 'both' }).heads).toHaveLength(2)
        expect(connectorShape(A, B, { path: 'straight', ends: 'none' }).heads).toHaveLength(0)
        // At its start alone: the tip is at the Node it runs from.
        const atStart = connectorShape(A, B, { path: 'straight', ends: 'start' }).heads
        expect(atStart).toHaveLength(1)
        expect(numbers(atStart[0]).slice(2, 4)).toEqual([103, 20])
        const [tipX, tipY] = numbers(connectorShape(A, B, { path: 'straight', ends: 'end' }).heads[0]).slice(2, 4)
        expect([tipX, tipY]).toEqual([297, 20])
    })

    it('with a bend, curves to the side its middle was dragged to', () => {
        // Above a line that runs left to right is the left of its travel: a positive bend.
        expect(bendTo(A, B, { x: 200, y: -40 })).toBe(60)
        expect(bendTo(A, B, { x: 200, y: 90 })).toBe(-70)
        expect(connectorShape(A, B, { path: 'curved', ends: 'none', bend: 60 }).label.y).toBeLessThan(20)
        expect(connectorShape(A, B, { path: 'curved', ends: 'none', bend: -70 }).label.y).toBeGreaterThan(20)
        // Two Nodes one over the other: a bend to the left takes the line round their left, where the map alone goes right.
        const below: Box = { x: 0, y: 200, w: 100, h: 40 }
        expect(connectorShape(A, below, { path: 'curved', ends: 'none' }).label.x).toBeGreaterThan(100)
        expect(connectorShape(A, below, { path: 'curved', ends: 'none', bend: -120 }).label.x).toBeLessThan(0)
        // Straight is still straight, whatever bend the record keeps.
        expect(connectorShape(A, B, { path: 'straight', ends: 'none', bend: 60 }).d).toBe('M97 20L303 20')
    })

    it('with a bend, its middle stands where it was dragged, whatever the Nodes and the bend', () => {
        const boxArb = fc.record({ x: fc.integer({ min: -500, max: 500 }), y: fc.integer({ min: -500, max: 500 }), w: fc.integer({ min: 40, max: 320 }), h: fc.integer({ min: 30, max: 160 }) })
        fc.assert(
            fc.property(boxArb, boxArb, fc.integer({ min: -300, max: 300 }), (from, to, bend) => {
                // With room between the two for a curve. Nodes nearly touching leave the line no steady edge to start from.
                fc.pre(from.x + from.w + 60 < to.x || to.x + to.w + 60 < from.x || from.y + from.h + 60 < to.y || to.y + to.h + 60 < from.y)
                const shape = connectorShape(from, to, { path: 'curved', ends: 'none', bend })
                expect(Math.abs(bendTo(from, to, shape.label) - bend)).toBeLessThan(4)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })

    it('meets both Nodes wherever they stand: an end with an arrow head just outside its Node, an end without one just under its edge', () => {
        const boxArb = fc.record({ x: fc.integer({ min: -500, max: 500 }), y: fc.integer({ min: -500, max: 500 }), w: fc.integer({ min: 40, max: 320 }), h: fc.integer({ min: 30, max: 160 }) })
        const endsArb = fc.constantFrom('none' as const, 'end' as const, 'start' as const, 'both' as const)
        fc.assert(
            fc.property(boxArb, boxArb, fc.constantFrom('curved' as const, 'straight' as const), endsArb, fc.option(fc.integer({ min: -200, max: 200 }), { nil: null }), (from, to, path, ends, bend) => {
                // Two Nodes never stand on each other: the layout keeps them apart.
                fc.pre(from.x + from.w + 20 < to.x || to.x + to.w + 20 < from.x || from.y + from.h + 20 < to.y || to.y + to.h + 20 < from.y)
                const all = numbers(connectorShape(from, to, { path, ends, bend }).d)
                const check = (box: Box, x: number, y: number, head: boolean) => {
                    const by = outsideBy(box, x, y)
                    // A head's point is clear of the edge by 3, or a little more at a corner. A plain end is 3 under it, so no gap shows.
                    if (head) expect(by > 0 && by < 4.4).toBe(true)
                    else expect(by <= 0 && by > -3.2).toBe(true)
                }
                check(from, all[0], all[1], ends === 'start' || ends === 'both')
                check(to, all.at(-2)!, all.at(-1)!, ends === 'end' || ends === 'both')
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })
})

const boxArb = fc.record({ x: fc.integer({ min: -500, max: 500 }), y: fc.integer({ min: -500, max: 500 }), w: fc.integer({ min: 40, max: 320 }), h: fc.integer({ min: 30, max: 160 }) })
const pinArb: fc.Arbitrary<Pin> = fc.record({ side: fc.constantFrom(...SIDES), at: fc.integer({ min: 0, max: 100 }).map((n) => n / 100) })
const endsArb = fc.constantFrom('none' as const, 'end' as const, 'start' as const, 'both' as const)
const apart = (from: Box, to: Box, by: number) => from.x + from.w + by < to.x || to.x + to.w + by < from.x || from.y + from.h + by < to.y || to.y + to.h + by < from.y
const runs = { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) }

describe('a Connector’s pinned end', () => {
    it('meets its Node at the pin: a point of that side, as far along it as the pin says', () => {
        expect(pinPoint(A, { side: 'top', at: 0.25 })).toEqual([25, 0])
        expect(pinPoint(A, { side: 'right', at: 0.5 })).toEqual([100, 20])
        expect(pinPoint(A, { side: 'bottom', at: 1 })).toEqual([100, 40])
        expect(pinPoint(A, { side: 'left', at: 0 })).toEqual([0, 0])
    })

    it('straight, runs from the pin to the pin, and to the edge the map chooses where one end is not pinned', () => {
        const both = connectorShape(A, B, { path: 'straight', ends: 'none', fromPin: { side: 'top', at: 0.5 }, toPin: { side: 'bottom', at: 0.5 } })
        // No arrow head: each end runs 3 under its Node's edge, square to the side.
        expect(both.d).toBe('M50 3L350 37')
        expect([both.start, both.end]).toEqual([
            { x: 50, y: 0 },
            { x: 350, y: 40 },
        ])
        // With a head the line stops 3 short of the edge instead.
        expect(connectorShape(A, B, { path: 'straight', ends: 'both', fromPin: { side: 'top', at: 0.5 }, toPin: { side: 'bottom', at: 0.5 } }).d).toBe('M50 -3L350 43')
        const one = connectorShape(A, B, { path: 'straight', ends: 'none', fromPin: { side: 'right', at: 0.5 } })
        expect(one.d).toBe('M97 20L303 20')
    })

    it('curved, leaves square to its side', () => {
        const shape = connectorShape(A, B, { ends: 'none', fromPin: { side: 'top', at: 0.5 }, toPin: { side: 'top', at: 0.5 } })
        const [x0, y0, cx0, cy0, cx1, cy1, x1, y1] = numbers(shape.d)
        expect(shape.d).toMatch(/^M[^C]+C[^CLQ]+$/)
        // Straight up out of each top side: each control stands over its own end.
        expect([x0, y0, x1, y1]).toEqual([50, 3, 350, 3])
        expect([cx0, cx1]).toEqual([50, 350])
        expect(cy0).toBeLessThan(0)
        expect(cy1).toBeLessThan(0)
        expect(shape.label.y).toBeLessThan(0)
    })

    it('stands on its side wherever the Nodes are, whatever the path, the arrow heads and the bend', () => {
        const onSide = (box: Box, pin: Pin, x: number, y: number, head: boolean) => {
            const [px, py] = pinPoint(box, pin)
            const face = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }[pin.side]
            const gap = head ? 3 : -3
            expect(Math.abs(x - (px + face[0] * gap))).toBeLessThan(0.11)
            expect(Math.abs(y - (py + face[1] * gap))).toBeLessThan(0.11)
        }
        fc.assert(
            fc.property(boxArb, boxArb, fc.constantFrom('curved' as const, 'straight' as const), endsArb, fc.option(fc.integer({ min: -200, max: 200 }), { nil: null }), fc.option(pinArb, { nil: null }), fc.option(pinArb, { nil: null }), (from, to, path, ends, bend, fromPin, toPin) => {
                fc.pre(apart(from, to, 20) && (fromPin !== null || toPin !== null))
                const shape = connectorShape(from, to, { path, ends, bend, fromPin, toPin })
                const all = numbers(shape.d)
                if (fromPin) {
                    onSide(from, fromPin, all[0], all[1], ends === 'start' || ends === 'both')
                    expect([shape.start.x, shape.start.y]).toEqual(pinPoint(from, fromPin).map((n) => Math.round(n * 10) / 10))
                }
                if (toPin) {
                    onSide(to, toPin, all.at(-2)!, all.at(-1)!, ends === 'end' || ends === 'both')
                    expect([shape.end.x, shape.end.y]).toEqual(pinPoint(to, toPin).map((n) => Math.round(n * 10) / 10))
                }
                // An end the map places still meets its Node: just outside it with a head, just under its edge without.
                if (!fromPin) {
                    const by = outsideBy(from, all[0], all[1])
                    expect(ends === 'start' || ends === 'both' ? by > 0 && by < 4.4 : by <= 0 && by > -3.2).toBe(true)
                }
                if (!toPin) {
                    const by = outsideBy(to, all.at(-2)!, all.at(-1)!)
                    expect(ends === 'end' || ends === 'both' ? by > 0 && by < 4.4 : by <= 0 && by > -3.2).toBe(true)
                }
            }),
            runs,
        )
    })

    it('with a bend, has its middle where it was dragged, as a Connector with no pin has', () => {
        fc.assert(
            fc.property(boxArb, boxArb, fc.integer({ min: -300, max: 300 }), fc.option(pinArb, { nil: null }), fc.option(pinArb, { nil: null }), (from, to, bend, fromPin, toPin) => {
                fc.pre(apart(from, to, 60) && (fromPin !== null || toPin !== null))
                const shape = connectorShape(from, to, { ends: 'none', bend, fromPin, toPin })
                expect(Math.abs(bendTo(from, to, shape.label) - bend)).toBeLessThan(4)
            }),
            runs,
        )
    })
})

describe('where an end pointed at a Node is pinned', () => {
    const wide: Box = { x: 0, y: 0, w: 200, h: 40 }
    it('is the nearest point of the nearest edge, within reach of the edge, inside the Node or just outside it', () => {
        expect(pinAt(wide, { x: 50, y: 4 }, 10, 0)).toEqual({ side: 'top', at: 0.25 })
        expect(pinAt(wide, { x: 50, y: -6 }, 10, 0)).toEqual({ side: 'top', at: 0.25 })
        expect(pinAt(wide, { x: 150, y: 37 }, 10, 0)).toEqual({ side: 'bottom', at: 0.75 })
        expect(pinAt(wide, { x: 3, y: 20 }, 10, 0)).toEqual({ side: 'left', at: 0.5 })
        expect(pinAt(wide, { x: 207, y: 30 }, 10, 0)).toEqual({ side: 'right', at: 0.75 })
    })

    it('is nowhere in the Node’s middle, and nowhere out of reach: the map places the end', () => {
        expect(pinAt(wide, { x: 100, y: 20 }, 10, 0)).toBeNull()
        expect(pinAt(wide, { x: 50, y: 12 }, 10, 0)).toBeNull()
        expect(pinAt(wide, { x: 50, y: -11 }, 10, 0)).toBeNull()
        // A small Node keeps a middle: an edge reaches a quarter of the way across it at most.
        const small: Box = { x: 0, y: 0, w: 60, h: 24 }
        expect(pinAt(small, { x: 30, y: 12 }, 10, 0)).toBeNull()
        expect(pinAt(small, { x: 30, y: 7 }, 10, 0)).toBeNull()
        expect(pinAt(small, { x: 30, y: 5 }, 10, 0)).toEqual({ side: 'top', at: 0.5 })
    })

    it('snaps to the middle of the side, and stays clear of the Node’s corners', () => {
        expect(pinAt(wide, { x: 106, y: 2 }, 10, 8)).toEqual({ side: 'top', at: 0.5 })
        expect(pinAt(wide, { x: 110, y: 2 }, 10, 8)).toEqual({ side: 'top', at: 0.55 })
        expect(pinAt(wide, { x: 1, y: 1 }, 10, 0)).toEqual({ side: 'top', at: 0.05 })
        // Past a corner, the side the point is further out from.
        expect(pinAt(wide, { x: 206, y: -2 }, 10, 0)).toEqual({ side: 'right', at: 0.25 })
    })

    it('from as far as it is asked to reach outside the Node: a handle dragged away still has its end on the nearest side', () => {
        expect(pinAt(wide, { x: 100, y: -300 }, 10, 8, Infinity)).toEqual({ side: 'top', at: 0.5 })
        expect(pinAt(wide, { x: 900, y: 30 }, 10, 0, Infinity)).toEqual({ side: 'right', at: 0.75 })
        expect(pinAt(wide, { x: 100, y: 20 }, 10, 8, Infinity)).toBeNull()
    })

    it('is always a point of the Node’s edge, for any Node and any point', () => {
        fc.assert(
            fc.property(boxArb, fc.integer({ min: -700, max: 700 }), fc.integer({ min: -700, max: 700 }), (box, x, y) => {
                const pin = pinAt(box, { x, y }, 10, 8, Infinity)
                if (pin === null) {
                    // Only in the Node's middle.
                    expect(x > box.x && x < box.x + box.w && y > box.y && y < box.y + box.h).toBe(true)
                    return
                }
                expect(pin.at).toBeGreaterThanOrEqual(0)
                expect(pin.at).toBeLessThanOrEqual(1)
                const [px, py] = pinPoint(box, pin)
                expect(outsideBy(box, px, py)).toBe(0)
            }),
            runs,
        )
    })
})

describe('the Connectors of the same two Nodes', () => {
    it('curved, are drawn apart: each lane’s middle clear of the first one’s and of every other lane’s', () => {
        fc.assert(
            fc.property(boxArb, boxArb, (from, to) => {
                fc.pre(apart(from, to, 60))
                const lanes = [0, -1, 1, -2, 2]
                const middles = lanes.map((lane) => connectorShape(from, to, { ends: 'none', lane }).label)
                for (const [i, a] of middles.entries()) for (const b of middles.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(20)
                // A lane is a side of the travel: below zero to its right, above to its left.
                expect(bendTo(from, to, middles[1])).toBeLessThan(0)
                expect(bendTo(from, to, middles[2])).toBeGreaterThan(0)
            }),
            runs,
        )
    })

    it('straight, run side by side', () => {
        const [first, right, left] = [0, -1, 1].map((lane) => connectorShape(A, B, { path: 'straight', ends: 'none', lane }))
        expect(first.d).toBe('M97 20L303 20')
        expect(right.d).toBe('M97 32L303 32')
        expect(left.d).toBe('M97 8L303 8')
    })

    it('that stand one over the other: the first goes round their right, the next is bent a little to their left between them, and the one after goes round the right further out', () => {
        const below: Box = { x: 0, y: 200, w: 100, h: 40 }
        const [first, left, right, further] = [0, -1, 1, -2].map((lane) => connectorShape(A, below, { ends: 'none', lane }))
        expect(first.label.x).toBe(177)
        // To the right of a travel down the map is the map's left: a small bend from the line between their middles, not a way round.
        expect(left.label.x).toBe(22)
        expect(left.d).toContain('Q')
        expect(further.label.x).toBe(-6)
        // Round the right again, one gap outside the first.
        expect(right.label.x).toBe(205)
        expect(right.d).toMatch(/^M97 20C(\d+(\.\d+)?) 20 \1 220 97 220$/)
        // One that runs up the map has its lanes on the other sides of its travel: the same sides of the map.
        expect(connectorShape(below, A, { ends: 'none', lane: 1 }).label.x).toBe(22)
        expect(connectorShape(below, A, { ends: 'none', lane: -1 }).label.x).toBe(205)
    })

    it('with a bend, are drawn as the person put them: the lane is not used', () => {
        expect(connectorShape(A, B, { ends: 'none', bend: 60, lane: 2 })).toEqual(connectorShape(A, B, { ends: 'none', bend: 60 }))
        const pinned = { ends: 'none' as const, fromPin: { side: 'top' as const, at: 0.5 }, bend: 40 }
        expect(connectorShape(A, B, { ...pinned, lane: -1 })).toEqual(connectorShape(A, B, pinned))
    })

    it('pinned to the same points, curve apart: each lane a step to its side, with the same ends', () => {
        for (const pins of [{ fromPin: { side: 'top' as const, at: 0.5 }, toPin: { side: 'top' as const, at: 0.5 } }, { fromPin: { side: 'bottom' as const, at: 0.25 } }, { toPin: { side: 'left' as const, at: 0.5 } }]) {
            const [first, right, left] = [0, -1, 1].map((lane) => connectorShape(A, B, { ends: 'none', ...pins, lane }))
            // A travels to the right: its right is down the map.
            expect(right.label.y - first.label.y).toBeGreaterThan(15)
            expect(first.label.y - left.label.y).toBeGreaterThan(15)
            // A pinned end stays on its pin.
            if (pins.fromPin) expect([right.start, left.start]).toEqual([first.start, first.start])
            if (pins.toPin) expect([right.end, left.end]).toEqual([first.end, first.end])
        }
    })

    it('that are straight and have no room left beside the first bow round it, each apart from the others', () => {
        // A Node 40 high has room for one straight line each side of the first. The next ones bow.
        const middles = [0, -1, 1, -2, 2].map((lane) => connectorShape(A, B, { ends: 'none', path: 'straight', lane }).label.y)
        for (const [i, a] of middles.entries()) for (const b of middles.slice(i + 1)) expect(Math.abs(a - b)).toBeGreaterThanOrEqual(10)
        expect(connectorShape(A, B, { ends: 'none', path: 'straight', lane: -1 }).d).toMatch(/^M[^QC]+L[^QC]+$/)
        expect(connectorShape(A, B, { ends: 'none', path: 'straight', lane: 2 }).d).toContain('Q')
    })
})

describe('whether two ends are pinned alike', () => {
    it('is so for the same side and place, and for two ends the map places', () => {
        expect(samePin({ side: 'top', at: 0.5 }, { side: 'top', at: 0.5 })).toBe(true)
        expect(samePin(null, null)).toBe(true)
        expect(samePin({ side: 'top', at: 0.5 }, { side: 'top', at: 0.25 })).toBe(false)
        expect(samePin({ side: 'top', at: 0.5 }, { side: 'left', at: 0.5 })).toBe(false)
        expect(samePin({ side: 'top', at: 0.5 }, null)).toBe(false)
    })
})

describe('a press with the Connector tool on a Node', () => {
    const wide: Box = { x: 0, y: 0, w: 200, h: 40 }
    const at = (x: number, y: number, how: { touch?: boolean; zoom?: number } = {}) => pinForPress(wide, { x, y }, { touch: how.touch ?? false, zoom: how.zoom ?? 1 })

    it('with a mouse or a pen pins the end within 5px inside an edge and 10px outside it, and leaves the rest of the Node to the map', () => {
        expect(at(50, 4)).toEqual({ side: 'top', at: 0.25 })
        expect(at(50, 6)).toBeNull()
        expect(at(50, -9)).toEqual({ side: 'top', at: 0.25 })
        expect(at(50, -11)).toBeNull()
        expect(at(196, 20)).toEqual({ side: 'right', at: 0.5 })
        expect(at(100, 20)).toBeNull()
        // Most of a Node of one row is the map's to place: a band of 5px at each edge is a quarter of its height.
        let free = 0
        for (let y = 0.5; y < 40; y++) if (at(100, y) === null) free++
        expect(free).toBe(30)
    })

    it('measures the band on screen, whatever the zoom', () => {
        // At 50% the 5px inside the edge are 10 of the map's units.
        expect(at(50, 9, { zoom: 0.5 })).toEqual({ side: 'top', at: 0.25 })
        expect(at(50, 4, { zoom: 2 })).toBeNull()
    })

    it('with a finger leaves every point inside the Node to the map, and pins the middle of the side a press just outside is beside', () => {
        for (const [x, y] of [[50, 1], [50, 4], [3, 20], [197, 38], [100, 20]]) expect(at(x, y, { touch: true })).toBeNull()
        expect(at(50, -6, { touch: true })).toEqual({ side: 'top', at: 0.5 })
        expect(at(206, 30, { touch: true })).toEqual({ side: 'right', at: 0.5 })
        expect(at(50, -11, { touch: true })).toBeNull()
    })
})

describe('the middle of a Connector dragged', () => {
    it('is a bend, and straight again within 6 of the straight line between the Nodes’ middles', () => {
        expect(bendAt(A, B, {}, { x: 200, y: 60 })).toBe(-40)
        expect(bendAt(A, B, {}, { x: 200, y: 24 })).toBeNull()
    })

    it('of a Connector with a pinned end is straight again on its own straight line, which runs from pin to pin', () => {
        const pins = { fromPin: { side: 'bottom' as const, at: 0.5 }, toPin: { side: 'bottom' as const, at: 0.5 } }
        // From the bottom of A to the bottom of B: the line runs under the middles, a little inside the bottom edges.
        const line = connectorShape(A, B, { ...pins, path: 'straight', ends: 'none' }).label
        expect(line.y).toBe(37)
        expect(bendAt(A, B, pins, { x: 200, y: 42 })).toBeNull()
        expect(bendAt(A, B, pins, { x: 200, y: 35 })).toBeNull()
        // On the line between the middles, which is not this Connector's straight line, it is a bend.
        expect(bendAt(A, B, pins, { x: 200, y: 20 })).toBe(0)
        expect(bendAt(A, B, pins, { x: 200, y: 80 })).toBe(-60)
    })
})
