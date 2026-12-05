/**
 * Where a picture's actions go (its overlay): the one rule the editor's picture
 * (`augmentations/image-embed.ts`) and a quoted reference's picture (`AssetImage.svelte`) share.
 *
 * Over the picture's top-right corner when they fit on it. An overlay wider than its picture would
 * cover it completely (a 40px-wide image against three icons), leaving nothing to hover, press or
 * read, so it goes just beside such a picture instead, where the column has room. Where it has none
 * (a small picture deep in an outline on a phone), the overlay starts at the picture's left edge
 * and runs over it, and never further right than the column's own edge. An overlay past that edge
 * widens what the document scrolls, invisible or not, and a finger then pans the whole document
 * sideways onto empty space.
 */

/**
 * How far left of the picture's right edge the overlay's right edge sits, before the overlay's own
 * inset: the CSS `right` of an overlay positioned against a box that ends where the picture does.
 * Negative is beside the picture.
 *
 * - `pictureWidth`: the picture as drawn.
 * - `overlayWidth`: the overlay with its inset on both sides.
 * - `room`: from the picture's right edge to the column's right edge (negative when the picture
 *   itself runs past it).
 */
export function overlayRightOffset(pictureWidth: number, overlayWidth: number, room: number): number {
    if (overlayWidth <= pictureWidth) return 0
    if (room >= overlayWidth) return -overlayWidth
    return Math.max(pictureWidth - overlayWidth, -room)
}

/**
 * The block a picture is drawn in: its nearest ancestor that is not inline, whose content box is the
 * column the overlay must stay inside.
 */
export function columnOf(picture: HTMLElement): HTMLElement {
    let element = picture.parentElement
    while (element) {
        const display = getComputedStyle(element).display
        if (display !== 'contents' && !display.startsWith('inline')) return element
        element = element.parentElement
    }
    return picture.ownerDocument.documentElement
}

/** Where `column`'s content box ends on the right, in viewport pixels. */
export function columnRight(column: HTMLElement): number {
    const style = getComputedStyle(column)
    return column.getBoundingClientRect().right - (parseFloat(style.borderRightWidth) || 0) - (parseFloat(style.paddingRight) || 0)
}
