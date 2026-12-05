/**
 * Property tests over where a picture's actions go (`overlayRightOffset`, picture-overlay.ts): for
 * any picture, overlay and column, the overlay never ends past the column's right edge when the
 * column holds the picture, which is what keeps a document from scrolling sideways on a phone; it
 * sits on the picture whenever it fits there; and it always touches the picture, so it reads as
 * the picture's.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { overlayRightOffset } from './picture-overlay'

/** A fixed seed keeps CI deterministic; `EDITOR_FUZZ_SEED` and `EDITOR_FUZZ_RUNS` hunt further. */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const size = fc.integer({ min: 1, max: 2000 })
const room = fc.integer({ min: 0, max: 2000 })

describe('overlayRightOffset', () => {
    it('ends the overlay inside the column', () => {
        fc.assert(
            fc.property(size, size, room, (picture, overlay, spare) => {
                // Where the overlay's right edge is, measured from the picture's right edge.
                const end = -overlayRightOffset(picture, overlay, spare)
                expect(end).toBeLessThanOrEqual(spare)
            }),
            fuzz(500),
        )
    })

    it('keeps the overlay on the picture whenever it fits there', () => {
        fc.assert(
            fc.property(size, size, room, (picture, overlay, spare) => {
                fc.pre(overlay <= picture)
                expect(overlayRightOffset(picture, overlay, spare)).toBe(0)
            }),
            fuzz(500),
        )
    })

    it('keeps the overlay touching the picture', () => {
        fc.assert(
            fc.property(size, size, room, (picture, overlay, spare) => {
                const end = -overlayRightOffset(picture, overlay, spare)
                const start = end - overlay
                // From the picture's left edge (-picture) to its right edge plus a beside overlay.
                expect(end).toBeGreaterThanOrEqual(-picture + 0)
                expect(start).toBeLessThanOrEqual(0)
            }),
            fuzz(500),
        )
    })
})
