import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { clearSpot, spotsIn, standsClear } from './clear-spot'
import { NEW_NODE } from './layout'

/**
 * Where a paste with nothing selected puts its Nodes (`clear-spot.ts`): inside the view, clear of the Nodes there whenever
 * the view has a clear place, the nearest such place to the middle, and the same every time.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261212 : Number(seed) }
}

const box = fc.record({ x: fc.integer({ min: -1500, max: 1500 }), y: fc.integer({ min: -1500, max: 1500 }), w: fc.integer({ min: 40, max: 900 }), h: fc.integer({ min: 24, max: 700 }) })
const view = fc.record({ x: fc.integer({ min: -800, max: 800 }), y: fc.integer({ min: -800, max: 800 }), w: fc.integer({ min: 200, max: 6000 }), h: fc.integer({ min: 120, max: 4000 }) })
const far = (at: { x: number; y: number }, middle: { x: number; y: number }) => (at.x - middle.x) ** 2 + (at.y - middle.y) ** 2

describe('the place a paste with nothing selected finds', () => {
    it('is inside the view, clear of every Node when the view has a clear place, and no further from the middle than any other clear place', () => {
        fc.assert(
            fc.property(fc.array(box, { maxLength: 30 }), view, (boxes, seen) => {
                const at = clearSpot(boxes, seen, NEW_NODE)
                expect(at.x).toBeGreaterThanOrEqual(seen.x - 1)
                expect(at.y).toBeGreaterThanOrEqual(seen.y - 1)
                expect(at.x + NEW_NODE.w).toBeLessThanOrEqual(seen.x + seen.w + 1)
                expect(at.y + NEW_NODE.h).toBeLessThanOrEqual(seen.y + seen.h + 1)
                const spots = spotsIn(seen, NEW_NODE)
                const clear = spots.filter((spot) => standsClear(spot, NEW_NODE, boxes))
                if (clear.length === 0) {
                    expect(at).toEqual(spots[0])
                    return
                }
                expect(standsClear(at, NEW_NODE, boxes)).toBe(true)
                for (const spot of clear) expect(far(at, spots[0])).toBeLessThanOrEqual(far(spot, spots[0]))
            }),
            fuzz(400),
        )
    })

    it('is clear and about as near the middle as any roomy clear place, judged by the test’s own geometry', () => {
        // Nothing of `clear-spot.ts` judges here. A place is roomy when a new Node there, grown by a
        // pitch of the grid (24) on every side, is inside the view and further than the gap (12) from
        // every Node. A view up to 1152 across is searched on that pitch, so a place the search tries
        // lies within half a pitch of any roomy one, and is clear too.
        const [GAP, PITCH] = [12, 24]
        const size = NEW_NODE
        const apart = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x >= b.x + b.w + GAP || a.x + a.w + GAP <= b.x || a.y >= b.y + b.h + GAP || a.y + a.h + GAP <= b.y
        const small = fc.record({ x: fc.integer({ min: -400, max: 400 }), y: fc.integer({ min: -400, max: 400 }), w: fc.integer({ min: 400, max: 1152 }), h: fc.integer({ min: 300, max: 1152 }) })
        const part = fc.double({ min: 0, max: 1, noNaN: true })
        fc.assert(
            fc.property(fc.array(box, { maxLength: 8 }), small, part, part, (boxes, seen, across, down) => {
                const at = clearSpot(boxes, seen, size)
                const roomy = { x: seen.x + PITCH + across * (seen.w - size.w - 2 * PITCH), y: seen.y + PITCH + down * (seen.h - size.h - 2 * PITCH), w: size.w, h: size.h }
                const grown = { x: roomy.x - PITCH, y: roomy.y - PITCH, w: size.w + 2 * PITCH, h: size.h + 2 * PITCH }
                fc.pre(boxes.every((each) => apart(grown, each)))
                expect(boxes.every((each) => apart({ ...at, ...size }, each))).toBe(true)
                const middle = { x: seen.x + seen.w / 2 - size.w / 2, y: seen.y + seen.h / 2 - size.h / 2 }
                const off = (place: { x: number; y: number }) => Math.hypot(place.x - middle.x, place.y - middle.y)
                // Half a pitch each way to the nearest place tried, and the rounding of the middle.
                expect(off(at)).toBeLessThanOrEqual(off(roomy) + Math.hypot(PITCH / 2, PITCH / 2) + 1)
            }),
            fuzz(600),
        )
    })

    it('is the same place for the same Nodes and the same view, in whatever order the Nodes come', () => {
        fc.assert(
            fc.property(fc.array(box, { maxLength: 30 }), view, (boxes, seen) => {
                expect(clearSpot([...boxes].reverse(), seen, NEW_NODE)).toEqual(clearSpot(boxes, seen, NEW_NODE))
            }),
            fuzz(200),
        )
    })
})

describe('where a paste with nothing selected goes', () => {
    const seen = { x: 0, y: 0, w: 1000, h: 600 }

    it('is the middle of an empty view', () => {
        expect(clearSpot([], seen, NEW_NODE)).toEqual({ x: 440, y: 280 })
    })

    it('is beside a Node that covers the middle, on whichever side is nearer, not a row lower each time', () => {
        // A wide Node across the middle, whose top edge is nearer the middle than its bottom edge.
        const wide = { x: 100, y: 270, w: 800, h: 300 }
        const at = clearSpot([wide], seen, NEW_NODE)
        expect(at.y + NEW_NODE.h).toBeLessThanOrEqual(wide.y - 12)
        expect(at.x).toBe(440)
    })

    it('is the middle, over what is there, when the view has no clear place', () => {
        expect(clearSpot([{ x: -100, y: -100, w: 1200, h: 800 }], seen, NEW_NODE)).toEqual({ x: 440, y: 280 })
    })

    it('tries a view zoomed far out on a coarser pitch, so a large map is not searched place by place', () => {
        expect(spotsIn({ x: 0, y: 0, w: 12_000, h: 7000 }, NEW_NODE).length).toBeLessThan(100 * 100)
    })
})
