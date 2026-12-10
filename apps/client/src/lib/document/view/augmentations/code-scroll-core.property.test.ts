import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { clampScroll, PAN_LOCK_PX, panAxis, scrollForPan, startsAtScreenEdge } from './code-scroll-core'

/**
 * A finger's pan on a code block (code-scroll.ts): for any move, nothing is decided until the finger
 * has gone the lock distance; a block pans only for a move further across than down, so a swipe that
 * is as much down as across is the document's; and which way the finger went does not change which
 * axis it took. For any pan of an overflowing block: the block stays scrolled within its line, the
 * code follows the finger (further left never shows less), and a finger brought back to where it
 * went down puts the block back where it was.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const move = fc.integer({ min: -400, max: 400 })

describe('the axis a pan on a code block takes', () => {
    it('is undecided until the lock distance, then the axis the finger moved further along, whichever way', () => {
        fc.assert(
            fc.property(move, move, (dx, dy) => {
                const axis = panAxis(dx, dy)
                if (Math.abs(dx) < PAN_LOCK_PX && Math.abs(dy) < PAN_LOCK_PX) expect(axis).toBeNull()
                else expect(axis).not.toBeNull()
                if (axis === 'x') {
                    expect(Math.abs(dx)).toBeGreaterThan(Math.abs(dy))
                    expect(Math.abs(dx)).toBeGreaterThanOrEqual(PAN_LOCK_PX)
                }
                expect(panAxis(-dx, dy)).toBe(axis)
                expect(panAxis(dx, -dy)).toBe(axis)
            }),
            fuzz(1000),
        )
    })
})

describe('the edge of the screen', () => {
    it('is the same width at either side, whatever the screen', () => {
        fc.assert(
            fc.property(fc.integer({ min: 200, max: 2000 }), fc.integer({ min: 0, max: 2000 }), (width, x) => {
                fc.pre(x <= width)
                expect(startsAtScreenEdge(x, width)).toBe(startsAtScreenEdge(width - x, width))
            }),
            fuzz(500),
        )
    })
})

describe('the scroll a pan reaches', () => {
    const overflow = fc.integer({ min: 0, max: 3000 })
    const x = fc.integer({ min: 0, max: 1000 })

    it('stays within the line, follows the finger, and comes back with it', () => {
        fc.assert(
            fc.property(overflow, fc.integer({ min: 0, max: 3000 }), x, x, x, (over, start, startX, at, further) => {
                const startScroll = clampScroll(start, over)
                const scroll = scrollForPan(startScroll, startX, at, over)
                expect(scroll).toBeGreaterThanOrEqual(0)
                expect(scroll).toBeLessThanOrEqual(Math.max(0, over))
                // A finger further left never shows less of the line.
                const left = Math.min(at, further)
                expect(scrollForPan(startScroll, startX, left, over)).toBeGreaterThanOrEqual(scrollForPan(startScroll, startX, Math.max(at, further), over))
                // Back where it went down: the block where it was.
                expect(scrollForPan(startScroll, startX, startX, over)).toBe(startScroll)
            }),
            fuzz(1000),
        )
    })
})
