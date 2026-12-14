import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { draggedWidth, type DisplayWidthLimits } from './resize-handle'

/**
 * The width a drag of the resize handle reaches (`draggedWidth`), for any picture, any travel of
 * the pointer and any scale the picture is drawn at: a zoomed [[Mind Map]] draws its Nodes, and the
 * editor of the Node typed in, at the zoom's scale.
 */
/**
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261213 : Number(seed) }
}

const limits: fc.Arbitrary<DisplayWidthLimits> = fc
    .record({ narrowest: fc.integer({ min: 16, max: 200 }), room: fc.integer({ min: 0, max: 2000 }) })
    .map(({ narrowest, room }) => ({ narrowest, widest: narrowest + room }))
const start = fc.double({ min: 1, max: 2400, noNaN: true })
const travel = fc.integer({ min: -3000, max: 3000 })
/** A map's zoom, from its least to its greatest, and past both. */
const scale = fc.double({ min: 0.05, max: 6, noNaN: true })

describe('the width a drag of the resize handle reaches', () => {
    it('is a whole number of px between the narrowest and the widest', () => {
        fc.assert(
            fc.property(start, travel, scale, limits, (from, by, at, within) => {
                const width = draggedWidth(from, by, at, within)
                expect(Number.isInteger(width)).toBe(true)
                expect(width).toBeGreaterThanOrEqual(within.narrowest)
                expect(width).toBeLessThanOrEqual(within.widest)
            }),
            fuzz(500),
        )
    })

    it('is the same at every scale for the same travel in the picture’s own px', () => {
        fc.assert(
            fc.property(start, fc.integer({ min: -2000, max: 2000 }), scale, limits, (from, own, at, within) => {
                // The pointer goes `own * at` px across the screen to take the picture `own` px of its own.
                expect(draggedWidth(from, own * at, at, within)).toBe(draggedWidth(from, own, 1, within))
            }),
            fuzz(500),
        )
    })

    it('begins at the width the picture has: a pointer that has not travelled changes nothing within the limits', () => {
        fc.assert(
            fc.property(fc.integer({ min: 16, max: 2000 }), scale, (from, at) => {
                expect(draggedWidth(from, 0, at, { narrowest: 16, widest: 2000 })).toBe(from)
            }),
            fuzz(300),
        )
    })

    it('never goes down as the pointer goes right, nor up as it goes left', () => {
        fc.assert(
            fc.property(start, travel, fc.integer({ min: 0, max: 500 }), scale, limits, (from, by, more, at, within) => {
                expect(draggedWidth(from, by + more, at, within)).toBeGreaterThanOrEqual(draggedWidth(from, by, at, within))
            }),
            fuzz(500),
        )
    })

    it('takes the travel one for one, in the picture’s own px, while it is clear of the limits', () => {
        fc.assert(
            fc.property(fc.integer({ min: 300, max: 900 }), fc.integer({ min: -200, max: 200 }), scale, (from, own, at) => {
                expect(Math.abs(draggedWidth(from, own * at, at, { narrowest: 48, widest: 1200 }) - (from + own))).toBeLessThanOrEqual(1)
            }),
            fuzz(500),
        )
    })
})
