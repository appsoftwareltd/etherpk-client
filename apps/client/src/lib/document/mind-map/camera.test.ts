import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fitCamera, revealBox, showsWhole, toMap, toView, zoomAbout } from './camera'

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
