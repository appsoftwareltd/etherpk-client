import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { DARK_INK, LIGHT_INK, inkFor, paperFor, relativeLuminance } from './contrast-ink'

describe('relativeLuminance', () => {
    it('spans 0 (black) to 1 (white)', () => {
        expect(relativeLuminance('#000000')).toBe(0)
        expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 6)
    })

    it('is the WCAG value, not a perceived-brightness estimate', () => {
        // The lightest grey that still passes AA against white (4.54:1 needs L = 0.1811).
        expect(relativeLuminance('#767676')).toBeCloseTo(0.1811, 3)
        // A saturated blue is brighter to the formula than its red and green components
        // suggest, and darker than a green of the same hex would be.
        expect(relativeLuminance('#1e90ff')).toBeCloseTo(0.2744, 3)
    })

    it('reads a hex colour whatever its case', () => {
        expect(relativeLuminance('#7DD3FC')).toBe(relativeLuminance('#7dd3fc'))
    })
})

describe('inkFor', () => {
    it('puts dark ink on every ready-made pastel', () => {
        // The eight PRESENCE_PALETTE swatches the settings dialog offers. A perceived-brightness
        // threshold (the agent-kanban precedent, 200 on the YIQ scale) would have given six of
        // these white text at under 2:1.
        for (const pastel of ['#7dd3fc', '#fcd34d', '#6ee7b7', '#fca5a5', '#c4b5fd', '#f9a8d4', '#fdba74', '#bef264']) {
            expect(inkFor(pastel), pastel).toBe(DARK_INK)
        }
    })

    it('puts light ink on a dark pick', () => {
        expect(inkFor('#1e3a8a')).toBe(LIGHT_INK)
        expect(inkFor('#000000')).toBe(LIGHT_INK)
    })

    it('switches where black and white contrast equally against the background', () => {
        // The crossover is a luminance of ~0.179: (L + 0.05) / 0.05 = 1.05 / (L + 0.05).
        expect(inkFor('#767676')).toBe(DARK_INK) // L 0.1811: black wins 4.62:1 to 4.54:1
        expect(inkFor('#747474')).toBe(LIGHT_INK) // L 0.1746: white wins 4.67:1 to 4.49:1
    })

    it('keeps dodger blue readable with dark ink, where white would fall short of AA', () => {
        expect(inkFor('#1e90ff')).toBe(DARK_INK)
    })
})

describe('paperFor', () => {
    const hex = (channels: number[]) => `#${channels.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
    const channels = (colour: string) => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16))
    /** `share` of `paper` mixed into `colour`, channel by channel, as CSS `color-mix(in srgb, ...)` mixes two opaque colours. */
    const mixed = (paper: string, share: number, colour: string) => hex(channels(colour).map((c, i) => c + (channels(paper)[i] - c) * share))
    const contrast = (a: string, b: string) => {
        const [la, lb] = [relativeLuminance(a), relativeLuminance(b)]
        return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    }

    it('is white under dark ink and black under light ink', () => {
        expect(paperFor('#f9a8d4')).toBe('#ffffff')
        expect(paperFor('#1e3a8a')).toBe('#000000')
    })

    it('for any colour, the ink reads no worse on the colour with any share of paper mixed in than on the colour itself', () => {
        fc.assert(
            fc.property(fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 })), fc.double({ min: 0, max: 1, noNaN: true }), (rgb, share) => {
                const colour = hex(rgb)
                const ink = inkFor(colour)
                const onColour = contrast(ink, colour)
                // The worst colour for either ink is at the crossover: 4.3:1, the dark ink being a shade off black.
                expect(onColour).toBeGreaterThanOrEqual(4.3)
                // Rounding a mixed channel to a whole number can cost a hair of contrast.
                expect(contrast(ink, mixed(paperFor(colour), share, colour))).toBeGreaterThanOrEqual(onColour - 0.05)
            }),
            { numRuns: Number(process.env.FUZZ_RUNS ?? 500), seed: 20261212 },
        )
    })
})

