import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { MIN_DISPLAY_WIDTH, draggedWidth } from '../view/augmentations/resize-handle'
import { MAX_MEDIA_WIDTH } from './body-width'
import { gripLimits } from './picture-grip'

const RUNS = Number(process.env.EDITOR_FUZZ_RUNS ?? 300)

describe('a drag of a picture’s grip on a Mind Map', () => {
    it('never writes a width past the map’s widest or the file’s own, wherever the pointer goes and whatever the zoom', () => {
        fc.assert(
            fc.property(
                fc.integer({ min: 0, max: 5000 }),
                fc.double({ min: 1, max: 2400, noNaN: true }),
                fc.double({ min: -6000, max: 6000, noNaN: true }),
                fc.double({ min: 0.05, max: 5, noNaN: true }),
                (natural, start, travel, scale) => {
                    const limits = gripLimits(natural)
                    const width = draggedWidth(start, travel, scale, limits)
                    expect(Number.isInteger(width)).toBe(true)
                    expect(width).toBeLessThanOrEqual(MAX_MEDIA_WIDTH)
                    if (natural > 0) expect(width).toBeLessThanOrEqual(Math.max(1, natural))
                    // No narrower than the narrowest, but for a file that is narrower still, which is left at its width.
                    expect(width).toBeGreaterThanOrEqual(Math.min(MIN_DISPLAY_WIDTH, limits.widest))
                },
            ),
            { numRuns: RUNS, seed: 20261213 },
        )
    })

    it('goes as far as the pointer at any zoom: the same travel in map units ends at the same width', () => {
        fc.assert(
            fc.property(fc.integer({ min: 48, max: 600 }), fc.integer({ min: -600, max: 600 }), fc.double({ min: 0.1, max: 4, noNaN: true }), (start, units, scale) => {
                expect(draggedWidth(start, units * scale, scale, gripLimits(1200))).toBe(draggedWidth(start, units, 1, gripLimits(1200)))
            }),
            { numRuns: RUNS, seed: 20261213 },
        )
    })
})
