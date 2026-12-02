import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { scrollAfterResize, scrollToShow, wholePixelScroll, type StripResize, type TabReveal } from './tab-strip-anchor'

/**
 * For any resize of a tab strip: the scroll stays within the strip and is a whole number of
 * pixels; an active tab in view before is in view after, when it fits; with no active tab to
 * keep, the edge that moved carries the tabs beside it as far as the strip allows; and a strip
 * that only moved keeps its scroll.
 *
 * Edges, widths and tabs fall on tenths of a pixel, as layout puts them between pixels. A scroll
 * going in is whole, as a browser keeps it.
 */

/** A length on a tenth of a pixel. */
const tenths = (min: number, max: number) => fc.integer({ min: min * 10, max: max * 10 }).map((n) => n / 10)

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LAYOUT_FUZZ_SEED
    return { numRuns: Number(process.env.LAYOUT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261120 : Number(seed) }
}

describe('scrollAfterResize properties', () => {
    const edge = tenths(0, 2000)
    const resize = fc
        .record({
            left: edge,
            width: tenths(1, 1200),
            dLeft: tenths(-400, 400),
            dRight: tenths(-400, 400),
            contentWidth: fc.integer({ min: 0, max: 4000 }),
            scrollFraction: fc.double({ min: 0, max: 1, noNaN: true }),
            activeStart: fc.option(tenths(0, 4000), { nil: null }),
            activeWidth: tenths(40, 300),
        })
        .filter((r) => r.width + r.dRight - r.dLeft >= 1)
        .map((r): StripResize => {
            const before = { left: r.left, right: r.left + r.width }
            const after = { left: r.left + r.dLeft, right: r.left + r.width + r.dRight }
            const maxBefore = Math.max(0, r.contentWidth - r.width)
            const start = r.activeStart === null ? null : Math.min(r.activeStart, Math.max(0, r.contentWidth - r.activeWidth))
            return {
                before,
                after,
                scroll: Math.round(maxBefore * r.scrollFraction),
                contentWidth: r.contentWidth,
                active: start === null || r.contentWidth < r.activeWidth ? null : { start, end: start + r.activeWidth },
            }
        })

    const widthOf = (s: { left: number; right: number }) => s.right - s.left
    const inView = (scroll: number, width: number, tab: { start: number; end: number }) =>
        tab.start >= scroll - 0.5 && tab.end <= scroll + width + 0.5

    it('the scroll stays within the strip, on a whole pixel', () => {
        fc.assert(
            fc.property(resize, (r) => {
                const next = scrollAfterResize(r)
                expect(Number.isInteger(next)).toBe(true)
                expect(next).toBeGreaterThanOrEqual(0)
                // A strip whose width falls between pixels ends its scroll on the next whole one.
                expect(next).toBeLessThanOrEqual(Math.ceil(Math.max(0, r.contentWidth - widthOf(r.after))))
            }),
            fuzz(500),
        )
    })

    it('an active tab in view before stays in view after, when it fits', () => {
        fc.assert(
            fc.property(resize, (r) => {
                fc.pre(r.active !== null && inView(r.scroll, widthOf(r.before), r.active))
                fc.pre(r.active!.end - r.active!.start <= widthOf(r.after))
                expect(inView(scrollAfterResize(r), widthOf(r.after), r.active!)).toBe(true)
            }),
            fuzz(500),
        )
    })

    it('with no active tab to keep, the moved edge carries the tabs beside it, as far as the strip allows', () => {
        fc.assert(
            fc.property(resize, (r) => {
                const plain = { ...r, active: null }
                const max = Math.ceil(Math.max(0, r.contentWidth - widthOf(r.after)))
                const clamp = (x: number) => Math.max(0, Math.min(max, Math.round(x)))
                const rightMoved = Math.abs(r.after.right - r.before.right) > Math.abs(r.after.left - r.before.left)
                const expected = rightMoved ? clamp(r.scroll + widthOf(r.before) - widthOf(r.after)) : clamp(r.scroll)
                expect(scrollAfterResize(plain)).toBe(expected)
            }),
            fuzz(500),
        )
    })

    it('a strip that kept its width keeps its scroll', () => {
        fc.assert(
            fc.property(resize, fc.integer({ min: -400, max: 400 }), (r, shift) => {
                const after = { left: r.before.left + shift, right: r.before.right + shift }
                expect(scrollAfterResize({ ...r, after })).toBe(r.scroll)
            }),
            fuzz(300),
        )
    })
})

/**
 * For any strip and any tab in it: the scroll stays within the strip, on a whole pixel; the tab
 * is in view afterwards, when it fits; a tab already in view moves nothing; and the scroll never
 * moves further than the tab was out of view, to the whole pixel.
 */
describe('scrollToShow properties', () => {
    const reveal = fc
        .record({
            width: tenths(1, 1200),
            contentWidth: fc.integer({ min: 40, max: 4000 }),
            scrollFraction: fc.double({ min: 0, max: 1, noNaN: true }),
            startFraction: fc.double({ min: 0, max: 1, noNaN: true }),
            tabWidth: tenths(40, 300),
        })
        .map((r): TabReveal => {
            const tabWidth = Math.min(r.tabWidth, r.contentWidth)
            const start = Math.round((r.contentWidth - tabWidth) * r.startFraction * 10) / 10
            return {
                width: r.width,
                contentWidth: r.contentWidth,
                scroll: Math.round(Math.max(0, r.contentWidth - r.width) * r.scrollFraction),
                tab: { start, end: start + tabWidth },
            }
        })

    const inView = (scroll: number, width: number, tab: { start: number; end: number }) =>
        tab.start >= scroll - 0.5 && tab.end <= scroll + width + 0.5

    it('the scroll stays within the strip, on a whole pixel', () => {
        fc.assert(
            fc.property(reveal, (r) => {
                const next = scrollToShow(r)
                expect(Number.isInteger(next)).toBe(true)
                expect(next).toBeGreaterThanOrEqual(0)
                expect(next).toBeLessThanOrEqual(Math.ceil(Math.max(0, r.contentWidth - r.width)))
            }),
            fuzz(500),
        )
    })

    it('the tab is in view afterwards, when it fits', () => {
        fc.assert(
            fc.property(reveal, (r) => {
                fc.pre(r.tab.end - r.tab.start <= r.width)
                expect(inView(scrollToShow(r), r.width, r.tab)).toBe(true)
            }),
            fuzz(500),
        )
    })

    it('a tab already in view moves nothing', () => {
        fc.assert(
            fc.property(reveal, (r) => {
                fc.pre(inView(r.scroll, r.width, r.tab))
                expect(scrollToShow(r)).toBe(r.scroll)
            }),
            fuzz(500),
        )
    })

    it('the scroll moves no further than the tab was out of view', () => {
        fc.assert(
            fc.property(reveal, (r) => {
                fc.pre(r.tab.end - r.tab.start <= r.width)
                const hiddenLeft = Math.max(0, r.scroll - r.tab.start)
                const hiddenRight = Math.max(0, r.tab.end - (r.scroll + r.width))
                // Less than a pixel further: to the whole pixel that shows the tab's edge.
                expect(Math.abs(scrollToShow(r) - r.scroll)).toBeLessThan(Math.max(hiddenLeft, hiddenRight) + 1)
            }),
            fuzz(500),
        )
    })
})

/**
 * For any strip laid out at fractions of a pixel: the scroll is a whole pixel within the strip and
 * within a pixel of the one asked for; and a tab the asked-for scroll shows, to within a pixel, is
 * shown whole, with nothing cut off either edge, when it fits.
 */
describe('wholePixelScroll properties', () => {
    const fraction = fc.integer({ min: 0, max: 9 }).map((tenths) => tenths / 10)
    const strip = fc
        .record({
            width: fc.integer({ min: 120, max: 1200 }),
            widthFraction: fraction,
            contentWidth: fc.integer({ min: 200, max: 9000 }),
            scrollFraction: fc.double({ min: 0, max: 1, noNaN: true }),
            startFraction: fc.double({ min: 0, max: 1, noNaN: true }),
            tabWidth: fc.integer({ min: 40, max: 300 }),
            tabFraction: fraction,
            // Where the tab sits against the view: at its left edge, at its right edge, or anywhere.
            placed: fc.constantFrom('left', 'right', 'anywhere'),
            nudge: fc.double({ min: -0.9, max: 0.9, noNaN: true }),
        })
        .map((r) => {
            const width = r.width + r.widthFraction
            const tabWidth = Math.min(r.tabWidth + r.tabFraction, r.contentWidth)
            const max = Math.max(0, r.contentWidth - width)
            const scroll = max * r.scrollFraction
            const start =
                r.placed === 'left' ? scroll + r.nudge : r.placed === 'right' ? scroll + width - tabWidth + r.nudge : (r.contentWidth - tabWidth) * r.startFraction
            const clamped = Math.max(0, Math.min(r.contentWidth - tabWidth, start))
            return { scroll, width, contentWidth: r.contentWidth, tab: { start: clamped, end: clamped + tabWidth } }
        })

    it('is a whole pixel within the strip, within a pixel of the scroll asked for', () => {
        fc.assert(
            fc.property(strip, (s) => {
                const next = wholePixelScroll(s)
                expect(Number.isInteger(next)).toBe(true)
                expect(next).toBeGreaterThanOrEqual(0)
                expect(next).toBeLessThanOrEqual(Math.ceil(Math.max(0, s.contentWidth - s.width)))
                expect(Math.abs(next - s.scroll)).toBeLessThan(2)
            }),
            fuzz(1000),
        )
    })

    it('shows whole a tab the scroll asked for shows to within a pixel, when it fits and the strip can scroll that far', () => {
        fc.assert(
            fc.property(strip, (s) => {
                const { tab } = s
                fc.pre(tab.end - tab.start <= Math.floor(s.width))
                fc.pre(tab.start >= s.scroll - 1 && tab.end <= s.scroll + s.width + 1)
                const next = wholePixelScroll(s)
                expect(tab.start).toBeGreaterThanOrEqual(next - 1e-9)
                expect(tab.end).toBeLessThanOrEqual(next + s.width + 1e-9)
            }),
            fuzz(1000),
        )
    })

    it('rounds to the nearest pixel with no tab to keep', () => {
        fc.assert(
            fc.property(strip, (s) => {
                const max = Math.ceil(Math.max(0, s.contentWidth - s.width))
                expect(wholePixelScroll({ ...s, tab: null })).toBe(Math.max(0, Math.min(max, Math.round(s.scroll))))
            }),
            fuzz(300),
        )
    })
})
