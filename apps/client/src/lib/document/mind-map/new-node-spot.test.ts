import { describe, expect, it } from 'vitest'

import { cascaded, CASCADE_STEP, middleSpot } from './new-node-spot'

/** Where New node puts a [[Node]] (`new-node-spot.ts`): the middle of the View, and a step on from a Node already made there. */
describe('where New node puts a Node', () => {
    const size = { w: 96, h: 41 }

    it('centres the Node on the middle of the View, wherever the map is panned and zoomed', () => {
        // The map's origin in the middle of an 800 by 600 View at 100%: the Node's middle is the origin.
        expect(middleSpot({ left: 400, top: 300, zoom: 1 }, 800, 600, size)).toEqual({ x: -48, y: -20 })
        // Panned 300 px left and 100 px up at 50%: the middle of the View is map point (600, 200).
        expect(middleSpot({ left: 100, top: 200, zoom: 0.5 }, 800, 600, size)).toEqual({ x: 552, y: 180 })
    })

    /** A Node of words with its corner at `x`, `y`: wider than an empty Node, so it never lies whole under one. */
    const node = (x: number, y: number) => ({ x, y, w: 160, h: 41 })

    it('stays on the spot when it hides no Node there, whatever it stands on', () => {
        const at = { x: 100, y: 100 }
        expect(cascaded(at, size, [])).toEqual(at)
        // A Node a step away, and one half a step away: neither is on the spot.
        expect(cascaded(at, size, [node(100 + CASCADE_STEP, 100 + CASCADE_STEP), node(88, 100)])).toEqual(at)
        // Close across and far down is another spot.
        expect(cascaded(at, size, [node(101, 160)])).toEqual(at)
        // A large Node that covers the spot shows round the new one: its middle is elsewhere.
        expect(cascaded(at, size, [{ x: 0, y: 0, w: 600, h: 400 }])).toEqual(at)
    })

    it('steps down and to the right of a Node made on the spot, and on past each Node made on the steps', () => {
        const at = { x: 100, y: 100 }
        expect(cascaded(at, size, [node(100, 100)])).toEqual({ x: 124, y: 124 })
        expect(cascaded(at, size, [node(103, 97)])).toEqual({ x: 124, y: 124 })
        // Up to half a step off, across or down, is the same spot.
        expect(cascaded(at, size, [node(111, 100)])).toEqual({ x: 124, y: 124 })
        expect(cascaded(at, size, [node(100, 89)])).toEqual({ x: 124, y: 124 })
        expect(cascaded(at, size, [node(148, 148), node(100, 100), node(124, 124)])).toEqual({ x: 172, y: 172 })
        // A gap in the steps is used.
        expect(cascaded(at, size, [node(100, 100), node(148, 148)])).toEqual({ x: 124, y: 124 })
    })

    it('steps off a Node whose middle is the spot’s middle, however large the Node is', () => {
        const at = { x: 100, y: 100 }
        // The new Node's middle is (148, 120.5). A centre Node 120 by 49 about that point: its corner is 12 units off.
        expect(cascaded(at, size, [{ x: 88, y: 96, w: 120, h: 49 }])).toEqual({ x: 124, y: 124 })
        // And a Node 400 by 300 about it, which shows on every side.
        expect(cascaded(at, size, [{ x: -52, y: -29.5, w: 400, h: 300 }])).toEqual({ x: 124, y: 124 })
        // A step off across, its corner and its middle are other spots.
        expect(cascaded(at, size, [{ x: 112, y: 96, w: 120, h: 49 }])).toEqual(at)
    })

    it('steps off a Node that would lie whole under it, wherever that Node’s corner is', () => {
        const at = { x: 100, y: 100 }
        // A Node 60 by 30 in the right of the spot: its corner and its middle are elsewhere, and all of it would be covered.
        expect(cascaded(at, size, [{ x: 134, y: 110, w: 60, h: 30 }])).toEqual({ x: 124, y: 124 })
        // Three units past the new Node's edge, some of it shows.
        expect(cascaded(at, size, [{ x: 139, y: 110, w: 60, h: 30 }])).toEqual(at)
    })
})
