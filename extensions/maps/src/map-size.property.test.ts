import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { clampedMapSize, dragMapSize, MAP_MAX_HEIGHT, MAP_MIN_HEIGHT, MAP_MIN_HEIGHT_NARROW, mapHeight, writtenMapSize } from './map-size'

/**
 * A Map Block's Display Size (CONTEXT.md): exact on a wide screen, and never shorter than a narrow
 * screen's controls need. The floor changes how a map is drawn, never what is written. Fixed seed;
 * `MAPS_FUZZ_RUNS` and `MAPS_FUZZ_SEED` hunt further.
 */
const options = (runs: number) => {
    const seed = process.env.MAPS_FUZZ_SEED
    return { numRuns: Number(process.env.MAPS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261130 : Number(seed) }
}

const size = fc.record({ width: fc.option(fc.integer({ min: 1, max: 5000 }), { nil: null }), height: fc.integer({ min: 1, max: 5000 }) })
const sizeOrNone = fc.option(size, { nil: null })

describe('the height a map is drawn at', () => {
    it('is the size’s own height on a wide screen, within the limits', () => {
        fc.assert(
            fc.property(size, (written) => {
                expect(mapHeight(written, false)).toBe(clampedMapSize(written).height)
            }),
            options(500),
        )
    })

    it('is never below the floor on a narrow screen, and the size’s own height above it', () => {
        fc.assert(
            fc.property(size, (written) => {
                const drawn = mapHeight(written, true)
                expect(drawn).toBe(Math.max(clampedMapSize(written).height, MAP_MIN_HEIGHT_NARROW))
            }),
            options(500),
        )
    })

    it('is within the limits on every screen, with or without a size', () => {
        fc.assert(
            fc.property(sizeOrNone, fc.boolean(), (written, narrow) => {
                const drawn = mapHeight(written, narrow)
                expect(drawn).toBeGreaterThanOrEqual(narrow ? MAP_MIN_HEIGHT_NARROW : MAP_MIN_HEIGHT)
                expect(drawn).toBeLessThanOrEqual(MAP_MAX_HEIGHT)
            }),
            options(500),
        )
    })
})

describe('a drag on a narrow screen', () => {
    const start = fc.record({ width: fc.integer({ min: 200, max: 500 }), height: fc.integer({ min: MAP_MIN_HEIGHT_NARROW, max: MAP_MAX_HEIGHT }) })
    const delta = fc.record({ x: fc.integer({ min: -2000, max: 2000 }), y: fc.integer({ min: -2000, max: 2000 }) })

    it('shows the height that is then drawn, and writes it', () => {
        fc.assert(
            fc.property(start, delta, sizeOrNone, (from, by, stored) => {
                const shown = dragMapSize(from, by, from.width, true)
                const written = writtenMapSize(shown, stored, from.width, true)
                expect(mapHeight(written, true)).toBe(shown.height)
            }),
            options(500),
        )
    })
})
