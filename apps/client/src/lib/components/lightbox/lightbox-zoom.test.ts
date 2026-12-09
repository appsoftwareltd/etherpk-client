import { describe, expect, it } from 'vitest'

import { canZoom, fitScale, zoomScroll, zoomStep } from './lightbox-zoom'

/** A drawing taller than the stage, as a long diagram exported from Excalidraw is. */
const TALL = { width: 1200, height: 3000 }
const STAGE = { width: 800, height: 600 }

describe('fitScale', () => {
    it('shrinks a picture larger than the stage to fit it whole, by its tighter side', () => {
        expect(fitScale(TALL, STAGE)).toBeCloseTo(600 / 3000)
    })

    it('never blows a picture up past its own size', () => {
        expect(fitScale({ width: 200, height: 100 }, STAGE)).toBe(1)
    })
})

describe('canZoom', () => {
    it('is true only when fitting shrank the picture', () => {
        expect(canZoom(TALL, STAGE)).toBe(true)
        expect(canZoom({ width: 800, height: 600 }, STAGE)).toBe(false)
        expect(canZoom({ width: 200, height: 100 }, STAGE)).toBe(false)
    })

    it('is false for a picture with no size of its own, as an SVG without width and height has', () => {
        expect(canZoom({ width: 0, height: 0 }, STAGE)).toBe(false)
    })
})

describe('zoomScroll', () => {
    it('zooming from fitted to full size about a point keeps that point of the picture under it', () => {
        const fit = fitScale(TALL, STAGE)
        // The fitted picture is 240 wide, centred: it starts at x = 280. A click 120px into it and
        // 150px down is halfway across and a quarter of the way down.
        const anchor = { x: 280 + 120, y: 150 }
        const scroll = zoomScroll(TALL, STAGE, { left: 0, top: 0 }, fit, 1, anchor)
        // At full size that point is at (600, 750) in the picture, and must sit at the anchor.
        expect(scroll.left).toBeCloseTo(600 - anchor.x)
        expect(scroll.top).toBeCloseTo(750 - anchor.y)
    })

    it('holds the scroll inside the picture when the point is near an edge', () => {
        const fit = fitScale(TALL, STAGE)
        // Near the left edge of the fitted picture, and on the bottom edge of the stage.
        const scroll = zoomScroll(TALL, STAGE, { left: 0, top: 0 }, fit, 1, { x: 281, y: 600 })
        expect(scroll.left).toBe(0)
        expect(scroll.top).toBe(3000 - 600)
    })

    it('back at the fitted size there is nothing to scroll', () => {
        const fit = fitScale(TALL, STAGE)
        expect(zoomScroll(TALL, STAGE, { left: 120, top: 900 }, 1, fit, { x: 400, y: 300 })).toEqual({ left: 0, top: 0 })
    })
})

describe('zoomStep', () => {
    it('holds a pinch or a wheel between the fitted size and the picture own size', () => {
        const fit = fitScale(TALL, STAGE)
        expect(zoomStep(TALL, STAGE, 0.5, 4)).toBe(1)
        expect(zoomStep(TALL, STAGE, 0.5, 0.01)).toBeCloseTo(fit)
        expect(zoomStep(TALL, STAGE, 0.5, 1.5)).toBeCloseTo(0.75)
    })
})
