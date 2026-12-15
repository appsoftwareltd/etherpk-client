import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { boundsOf, firstCamera, fitCamera, revealBox, showsAny, showsWhole, toMap, toView, zoomAbout } from './camera'
import type { Box } from './layout'

describe('the Mind Map camera', () => {
    it('zooming about a point keeps that point over the same place on the map', () => {
        fc.assert(
            fc.property(fc.double({ min: 0.2, max: 2, noNaN: true }), fc.double({ min: 0.5, max: 1.5, noNaN: true }), fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 800 }), (zoom, factor, x, y) => {
                const camera = { left: 40, top: -20, zoom }
                const before = toMap(camera, x, y)
                const after = toMap(zoomAbout(camera, x, y, factor), x, y)
                if (zoom * factor > 3 || zoom * factor < 0.1) return
                expect(after[0]).toBeCloseTo(before[0], 6)
                expect(after[1]).toBeCloseTo(before[1], 6)
            }),
            { seed: 20261210, numRuns: 300 },
        )
    })

    it('fit shows the whole map, centred, never past 100%', () => {
        const camera = fitCamera({ x: -100, y: -50, w: 2000, h: 400 }, 1000, 800)
        const [x1, y1] = toView(camera, -100, -50)
        const [x2, y2] = toView(camera, 1900, 350)
        expect(x1).toBeGreaterThanOrEqual(23.99)
        expect(x2).toBeLessThanOrEqual(976.01)
        expect((y1 + y2) / 2).toBeCloseTo(400)
        expect(fitCamera({ x: 0, y: 0, w: 100, h: 40 }, 1000, 800).zoom).toBe(1)
    })

    it('reveal moves only as far as it takes to show a box', () => {
        const camera = { left: 0, top: 0, zoom: 1 }
        expect(revealBox(camera, { x: 10, y: 10, w: 100, h: 40 }, 500, 400)).toEqual({ left: 14, top: 14, zoom: 1 })
        expect(revealBox(camera, { x: 100, y: 100, w: 100, h: 40 }, 500, 400)).toEqual(camera)
        expect(revealBox(camera, { x: 100, y: 500, w: 100, h: 40 }, 500, 400).top).toBe(400 - 24 - 540)
    })

    it('a box shows whole only when none of it is past an edge of the View, at any zoom', () => {
        const camera = { left: 20, top: 10, zoom: 0.5 }
        // On screen the box is 50 by 20 at (70, 60).
        expect(showsWhole(camera, { x: 100, y: 100, w: 100, h: 40 }, 500, 400)).toBe(true)
        // Flush with the right and the bottom edges still shows whole.
        expect(showsWhole(camera, { x: 100, y: 100, w: 100, h: 40 }, 120, 80)).toBe(true)
        expect(showsWhole(camera, { x: 100, y: 100, w: 100, h: 40 }, 119, 400)).toBe(false)
        expect(showsWhole(camera, { x: 100, y: 100, w: 100, h: 40 }, 500, 79)).toBe(false)
        expect(showsWhole(camera, { x: -50, y: 100, w: 100, h: 40 }, 500, 400)).toBe(false)
        expect(showsWhole(camera, { x: 100, y: -30, w: 100, h: 40 }, 500, 400)).toBe(false)
    })
})

describe('the view a Mind Map opens with the first time', () => {
    const W = 1000
    const H = 800
    const middleOf = (box: Box) => [box.x + box.w / 2, box.y + box.h / 2]

    it('is the whole map at 100% when it fits the View at that size', () => {
        const boxes = [{ x: 0, y: 0, w: 120, h: 40 }, { x: 200, y: -60, w: 100, h: 40 }]
        const camera = firstCamera(boxes, boundsOf(boxes), boxes[0], W, H)
        expect(camera.zoom).toBe(1)
        for (const box of boxes) expect(showsWhole(camera, box, W, H)).toBe(true)
    })

    it('stands the middle of everything drawn in the middle of the View at 100% when the map is larger', () => {
        // A centre at the left, a tall column of children, and a free-standing Node far below:
        // the middle of the map is to the right of the centre and below it.
        const centre = { x: 0, y: 0, w: 200, h: 40 }
        const boxes = [centre, ...Array.from({ length: 30 }, (_, i) => ({ x: 300, y: -600 + i * 50, w: 400, h: 40 })), { x: 0, y: 1400, w: 150, h: 40 }]
        const drawn = boundsOf(boxes)!
        const camera = firstCamera(boxes, drawn, centre, W, H)
        expect(camera.zoom).toBe(1)
        const [x, y] = toView(camera, ...(middleOf(drawn) as [number, number]))
        expect(x).toBeCloseTo(W / 2)
        expect(y).toBeCloseTo(H / 2)
    })

    it('counts what is drawn beyond the Nodes, such as a Pen Line, in the middle', () => {
        const centre = { x: 0, y: 0, w: 200, h: 40 }
        const boxes = [centre, { x: 900, y: 0, w: 200, h: 40 }]
        // A long Pen Line above the Nodes, wider than the View: it moves the middle up.
        const drawn = boundsOf([...boxes, { x: 0, y: -700, w: 2000, h: 10 }])!
        const camera = firstCamera(boxes, drawn, centre, W, H)
        const [, y] = toView(camera, 0, drawn.y + drawn.h / 2)
        expect(y).toBeCloseTo(H / 2)
    })

    it('stands the centre Node in the middle instead when no Node is near the middle of the map', () => {
        // Two groups far apart: the middle between them is empty canvas, which would look like an empty map.
        const centre = { x: 0, y: 0, w: 200, h: 40 }
        const boxes = [centre, { x: 6000, y: 0, w: 200, h: 40 }]
        const camera = firstCamera(boxes, boundsOf(boxes), centre, W, H)
        expect(camera.zoom).toBe(1)
        const [x, y] = toView(camera, ...(middleOf(centre) as [number, number]))
        expect(x).toBeCloseTo(W / 2)
        expect(y).toBeCloseTo(H / 2)
    })

    it('always opens at 100%, with a Node in view, whatever the map', () => {
        const box = fc.record({ x: fc.integer({ min: -5000, max: 5000 }), y: fc.integer({ min: -5000, max: 5000 }), w: fc.integer({ min: 20, max: 600 }), h: fc.integer({ min: 20, max: 400 }) })
        const runs = Number(process.env.EDITOR_FUZZ_RUNS ?? 300)
        const seed = process.env.EDITOR_FUZZ_SEED === undefined ? 20261215 : Number(process.env.EDITOR_FUZZ_SEED)
        fc.assert(
            fc.property(fc.array(box, { minLength: 1, maxLength: 30 }), fc.integer({ min: 300, max: 1600 }), fc.integer({ min: 300, max: 1000 }), (boxes, width, height) => {
                const camera = firstCamera(boxes, boundsOf(boxes), boxes[0], width, height)
                // 100% is the size words are read at: a map that does not fit is never shrunk, which Fit does when asked.
                expect(camera.zoom).toBe(1)
                expect(showsAny(camera, boxes, width, height)).toBe(true)
            }),
            { seed, numRuns: runs },
        )
    })
})
