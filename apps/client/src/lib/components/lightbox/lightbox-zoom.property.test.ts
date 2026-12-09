import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fitScale, zoomScroll, zoomStep, type Size } from './lightbox-zoom'

/**
 * The [[Lightbox]]'s zoom, over any picture and stage: a zoom about a point keeps the point of the
 * picture under it wherever the scroll can reach, the scroll never leaves the picture, and the
 * scale never leaves the range between fitted and the picture's own size.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LIGHTBOX_FUZZ_SEED
    return { numRuns: Number(process.env.LIGHTBOX_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const size: fc.Arbitrary<Size> = fc.record({ width: fc.integer({ min: 1, max: 8000 }), height: fc.integer({ min: 1, max: 8000 }) })
const stage: fc.Arbitrary<Size> = fc.record({ width: fc.integer({ min: 100, max: 2500 }), height: fc.integer({ min: 100, max: 1500 }) })

/**
 * A picture, a stage, two scales in its range, a scroll the first scale allows, and a point on the
 * stage. The picture's sides are drawn as multiples of the stage's, from a fifth to six times, so a
 * picture smaller than the stage along one side and larger along the other (the tall drawing that
 * is centred across and scrolls down) comes up often rather than by luck.
 */
// fc.double draws evenly over the floats, nearly all of them tiny; even steps cover the range.
const unit = fc.integer({ min: 0, max: 1000 }).map((n) => n / 1000)
const times = fc.integer({ min: 20, max: 600 }).map((n) => n / 100)
const zoom = fc
    .record({ stage, wide: times, tall: times, a: unit, b: unit, fx: unit, fy: unit, sx: unit, sy: unit })
    .map(({ stage, wide, tall, a, b, fx, fy, sx, sy }) => {
        const picture = { width: Math.max(1, Math.round(stage.width * wide)), height: Math.max(1, Math.round(stage.height * tall)) }
        const fit = fitScale(picture, stage)
        const before = fit + (1 - fit) * a
        const after = fit + (1 - fit) * b
        const room = { left: Math.max(0, picture.width * before - stage.width), top: Math.max(0, picture.height * before - stage.height) }
        return { picture, stage, before, after, scroll: { left: room.left * sx, top: room.top * sy }, anchor: { x: stage.width * fx, y: stage.height * fy } }
    })

/** Where a stage point lands in the picture's own pixels, along one axis. */
function onPicture(point: number, scroll: number, scale: number, natural: number, stageSide: number): number {
    const shown = natural * scale
    const offset = shown < stageSide ? (stageSide - shown) / 2 : 0
    return (scroll + point - offset) / scale
}

describe('the Lightbox zoom', () => {
    it('keeps the scroll inside the picture at the new scale', () => {
        fc.assert(
            fc.property(zoom, ({ picture, stage, before, after, scroll, anchor }) => {
                const next = zoomScroll(picture, stage, scroll, before, after, anchor)
                expect(next.left).toBeGreaterThanOrEqual(0)
                expect(next.top).toBeGreaterThanOrEqual(0)
                expect(next.left).toBeLessThanOrEqual(Math.max(0, picture.width * after - stage.width) + 1e-6)
                expect(next.top).toBeLessThanOrEqual(Math.max(0, picture.height * after - stage.height) + 1e-6)
            }),
            fuzz(500),
        )
    })

    it('keeps the point of the picture under the anchor, unless the scroll had to stop at an edge', () => {
        fc.assert(
            fc.property(zoom, ({ picture, stage, before, after, scroll, anchor }) => {
                const next = zoomScroll(picture, stage, scroll, before, after, anchor)
                const axes = [
                    [anchor.x, scroll.left, next.left, picture.width, stage.width],
                    [anchor.y, scroll.top, next.top, picture.height, stage.height],
                ] as const
                for (const [point, from, to, natural, side] of axes) {
                    const room = Math.max(0, natural * after - side)
                    const was = onPicture(point, from, before, natural, side)
                    const now = onPicture(point, to, after, natural, side)
                    if (room <= 1e-6) continue // Smaller than the stage: centred, nothing to scroll.
                    // Stopped at an edge only because keeping the point would need scroll past it:
                    // at the start, the point now under the anchor is at or beyond the one wanted;
                    // at the end, at or before it.
                    if (to <= 1e-6) expect(now).toBeGreaterThanOrEqual(was - 1e-6)
                    else if (to >= room - 1e-6) expect(now).toBeLessThanOrEqual(was + 1e-6)
                    else expect(now).toBeCloseTo(was, 4)
                }
            }),
            fuzz(500),
        )
    })

    it('holds any pinch or wheel step between fitted and the picture own size', () => {
        fc.assert(
            fc.property(size, stage, unit.map((u) => 0.01 + u * 0.99), fc.integer({ min: 1, max: 10_000 }).map((n) => n / 100), (picture, stage, from, factor) => {
                const scale = zoomStep(picture, stage, from, factor)
                expect(scale).toBeGreaterThanOrEqual(fitScale(picture, stage) - 1e-9)
                expect(scale).toBeLessThanOrEqual(1)
            }),
            fuzz(500),
        )
    })
})
