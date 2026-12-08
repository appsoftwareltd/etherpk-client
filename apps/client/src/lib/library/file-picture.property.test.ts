import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fitWithin } from './file-picture'

const runs = Number(process.env.LIBRARY_FUZZ_RUNS ?? 300)
const seed = 20261207

describe('fitWithin, over many sizes', () => {
    it('never passes the edge, never enlarges, and keeps the shape to within a pixel', () => {
        fc.assert(
            fc.property(fc.integer({ min: 1, max: 20_000 }), fc.integer({ min: 1, max: 20_000 }), fc.integer({ min: 1, max: 4000 }), (width, height, edge) => {
                const fitted = fitWithin(width, height, edge)
                expect(Math.max(fitted.width, fitted.height)).toBeLessThanOrEqual(Math.max(edge, 1))
                expect(fitted.width).toBeLessThanOrEqual(width)
                expect(fitted.height).toBeLessThanOrEqual(height)
                expect(fitted.width).toBeGreaterThanOrEqual(1)
                expect(fitted.height).toBeGreaterThanOrEqual(1)
                const scale = Math.min(1, edge / Math.max(width, height))
                expect(Math.abs(fitted.width - width * scale)).toBeLessThanOrEqual(1)
                expect(Math.abs(fitted.height - height * scale)).toBeLessThanOrEqual(1)
            }),
            { numRuns: runs, seed },
        )
    })
})
