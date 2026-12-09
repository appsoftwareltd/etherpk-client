/**
 * The arithmetic of the [[Lightbox]]'s zoom. A picture opens fitted whole inside the stage, and can
 * be shown at any scale up to its own size: by a click or the Full size button (straight to its own
 * size), or by a pinch or a ctrl-wheel (a trackpad pinch), in steps. Larger than its own size is not
 * offered: the stage only shows what the picture holds.
 *
 * Every scale is the displayed size over the picture's own pixels. A picture smaller than the stage
 * along a side is centred on that side and cannot scroll along it; a larger one scrolls from its
 * edge. A zoom about a point keeps the part of the picture under that point where it is, as far as
 * the scroll can reach, so a click lands the eye where it was looking.
 *
 * Pure, so the rules are unit- and property-tested (`lightbox-zoom.test.ts`,
 * `lightbox-zoom.property.test.ts`); `Lightbox.svelte` reads sizes from the page and applies these.
 */

export interface Size {
    width: number
    height: number
}

export interface Scroll {
    left: number
    top: number
}

export interface Point {
    x: number
    y: number
}

/** The scale that shows the whole picture inside the stage, never above its own size. */
export function fitScale(picture: Size, stage: Size): number {
    if (picture.width <= 0 || picture.height <= 0) return 1
    return Math.min(1, stage.width / picture.width, stage.height / picture.height)
}

/**
 * Whether there is anything to zoom to: fitting the picture shrank it. A picture with no size of
 * its own (an SVG without width and height reads as 0) has nothing to show larger.
 */
export function canZoom(picture: Size, stage: Size): boolean {
    if (picture.width <= 0 || picture.height <= 0 || stage.width <= 0 || stage.height <= 0) return false
    // A hair under 1: a picture that fits to a fraction of a pixel is not worth a button.
    return fitScale(picture, stage) < 0.995
}

/** The scale a pinch or a wheel step of `factor` reaches from `from`, held between fitted and full size. */
export function zoomStep(picture: Size, stage: Size, from: number, factor: number): number {
    return Math.min(1, Math.max(fitScale(picture, stage), from * factor))
}

/** Where the centred picture starts along one side, when it is narrower than the stage there. */
function offset(shown: number, side: number): number {
    return shown < side ? (side - shown) / 2 : 0
}

/** The scroll along one side that keeps the picture's point under `point` there after the zoom. */
function axisScroll(natural: number, side: number, scroll: number, before: number, after: number, point: number): number {
    const onPicture = (scroll + point - offset(natural * before, side)) / before
    const shown = natural * after
    const wanted = onPicture * after + offset(shown, side) - point
    return Math.min(Math.max(0, shown - side), Math.max(0, wanted))
}

/**
 * The scroll for a zoom from scale `before` (with `scroll` as it was) to `after`, about `anchor`, a
 * point on the stage measured from its top-left corner.
 */
export function zoomScroll(picture: Size, stage: Size, scroll: Scroll, before: number, after: number, anchor: Point): Scroll {
    return {
        left: axisScroll(picture.width, stage.width, scroll.left, before, after, anchor.x),
        top: axisScroll(picture.height, stage.height, scroll.top, before, after, anchor.y),
    }
}
