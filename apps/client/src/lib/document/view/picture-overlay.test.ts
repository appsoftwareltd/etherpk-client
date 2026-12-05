import { describe, expect, it } from 'vitest'

import { overlayRightOffset } from './picture-overlay'

describe('overlayRightOffset', () => {
    it('puts an overlay that fits on the picture over its corner', () => {
        expect(overlayRightOffset(240, 120, 0)).toBe(0)
    })

    it('puts an overlay wider than the picture beside it, where the column has room', () => {
        expect(overlayRightOffset(40, 120, 200)).toBe(-120)
    })

    it('starts an overlay at the picture left edge where the column has no room beside it', () => {
        // 100 wide on a 60px picture with 50px to spare: from the left edge, ending 40 past it.
        expect(overlayRightOffset(60, 100, 50)).toBe(-40)
    })

    it('never runs an overlay past the column edge, even over the picture', () => {
        // A picture 20px from the column's edge: the overlay ends at the edge, over the picture.
        expect(overlayRightOffset(140, 162, 20)).toBe(-20)
    })
})
