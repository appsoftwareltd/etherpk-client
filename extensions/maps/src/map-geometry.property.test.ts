import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { circleRing, haversineMeters, ringBounds } from './map-geometry'

/**
 * The circle a Map Block draws round the device's Current Location: as wide as the device says it
 * may be out by, wherever on the earth it is. Fixed seed, so the suite is the same on every run.
 * `MAPS_FUZZ_RUNS` and `MAPS_FUZZ_SEED` hunt further.
 */
const options = (runs: number) => {
    const seed = process.env.MAPS_FUZZ_SEED
    return { numRuns: Number(process.env.MAPS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261130 : Number(seed) }
}

const centre = fc.record({
    // The circle is drawn on a Web Mercator map, which stops short of the poles.
    lat: fc.double({ min: -80, max: 80, noNaN: true }),
    lon: fc.double({ min: -180, max: 180, noNaN: true }),
})
const radius = fc.double({ min: 1, max: 50_000, noNaN: true })

describe('the circle round a location', () => {
    it('has every point the radius away from the centre', () => {
        fc.assert(
            fc.property(centre, radius, (at, metres) => {
                for (const point of circleRing(at, metres)) {
                    expect(Math.abs(haversineMeters(at, point) - metres)).toBeLessThanOrEqual(metres * 1e-6 + 1e-6)
                }
            }),
            options(300),
        )
    })

    it('is a closed ring that goes once round its centre', () => {
        fc.assert(
            fc.property(centre, radius, (at, metres) => {
                const ring = circleRing(at, metres)
                expect(ring[0]).toEqual(ring[ring.length - 1])
                // Bearings from the centre step round the full turn without doubling back.
                let turned = 0
                for (let i = 1; i < ring.length; i++) {
                    const a = Math.atan2(ring[i - 1].lat - at.lat, ring[i - 1].lon - at.lon)
                    const b = Math.atan2(ring[i].lat - at.lat, ring[i].lon - at.lon)
                    turned += ((b - a + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
                }
                expect(Math.abs(Math.abs(turned) - 2 * Math.PI)).toBeLessThan(1e-6)
            }),
            options(300),
        )
    })

    it('lies inside its bounds, which hold the centre', () => {
        fc.assert(
            fc.property(centre, radius, (at, metres) => {
                const ring = circleRing(at, metres)
                const box = ringBounds(ring)
                for (const point of ring) {
                    expect(point.lat).toBeGreaterThanOrEqual(box.south)
                    expect(point.lat).toBeLessThanOrEqual(box.north)
                    expect(point.lon).toBeGreaterThanOrEqual(box.west)
                    expect(point.lon).toBeLessThanOrEqual(box.east)
                }
                expect(at.lat).toBeGreaterThan(box.south)
                expect(at.lat).toBeLessThan(box.north)
                expect(at.lon).toBeGreaterThan(box.west)
                expect(at.lon).toBeLessThan(box.east)
            }),
            options(300),
        )
    })
})
