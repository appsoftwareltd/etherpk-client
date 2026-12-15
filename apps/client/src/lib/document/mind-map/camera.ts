/**
 * The [[Mind Map]] View's camera: where the map's origin sits on screen and how far it is zoomed.
 * A point on screen is `x * zoom + left` of a point on the map. Pure, so pan, pinch and fit test
 * without a page. The View keeps the camera on the device (`map-view-memory.ts`): it is never part
 * of the page.
 */

import type { Box } from './layout'

export interface Camera {
    /** Where the map's origin is in the View, in px. */
    left: number
    top: number
    zoom: number
}

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 3

const clampZoom = (zoom: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))

/** The map point under View point `x`, `y`. */
export function toMap(camera: Camera, x: number, y: number): [number, number] {
    return [(x - camera.left) / camera.zoom, (y - camera.top) / camera.zoom]
}

/** The View point over map point `x`, `y`. */
export function toView(camera: Camera, x: number, y: number): [number, number] {
    return [x * camera.zoom + camera.left, y * camera.zoom + camera.top]
}

/** The camera moved by `dx`, `dy` px. */
export function panBy(camera: Camera, dx: number, dy: number): Camera {
    return { ...camera, left: camera.left + dx, top: camera.top + dy }
}

/** The camera zoomed by `factor` about View point `x`, `y`, which stays over the same map point. */
export function zoomAbout(camera: Camera, x: number, y: number, factor: number): Camera {
    const zoom = clampZoom(camera.zoom * factor)
    return { zoom, left: x - ((x - camera.left) * zoom) / camera.zoom, top: y - ((y - camera.top) * zoom) / camera.zoom }
}

/** The smallest box around `boxes`, or null for none. */
export function boundsOf(boxes: Iterable<Box>): Box | null {
    let left = Infinity
    let top = Infinity
    let right = -Infinity
    let bottom = -Infinity
    for (const box of boxes) {
        left = Math.min(left, box.x)
        top = Math.min(top, box.y)
        right = Math.max(right, box.x + box.w)
        bottom = Math.max(bottom, box.y + box.h)
    }
    return left === Infinity ? null : { x: left, y: top, w: right - left, h: bottom - top }
}

/**
 * The camera that shows all of `bounds` in a View `width` by `height`, with `margin` px round it,
 * centred, never zoomed past `maxZoom` (100% by default: a small map is not blown up).
 */
export function fitCamera(bounds: Box | null, width: number, height: number, margin = 24, maxZoom = 1): Camera {
    if (!bounds || width <= 0 || height <= 0) return { left: width / 2, top: height / 2, zoom: 1 }
    const zoom = clampZoom(Math.min(maxZoom, (width - 2 * margin) / Math.max(1, bounds.w), (height - 2 * margin) / Math.max(1, bounds.h)))
    return { zoom, left: (width - bounds.w * zoom) / 2 - bounds.x * zoom, top: (height - bounds.h * zoom) / 2 - bounds.y * zoom }
}

/**
 * The camera a map opens with the first time on a device, always at 100%, where words are at a size
 * to read, on a phone as on a desk:
 *
 * - the whole map, when it fits the View at that size;
 * - else the middle of everything drawn (`drawn`: the Nodes and what is drawn beyond them) in the
 *   middle of the View, so a large map shows its middle rather than running off one side;
 * - else, when that middle shows no Node (two groups far apart, with empty canvas between them,
 *   which would look like an empty map), the `centre` Node in the middle of the View.
 *
 * Fit shrinks a large map to show it whole when the person asks.
 */
export function firstCamera(boxes: readonly Box[], drawn: Box | null, centre: Box | undefined, width: number, height: number): Camera {
    const whole = fitCamera(drawn, width, height)
    if (whole.zoom === 1 || !drawn) return whole
    const middle = cameraAbout(drawn.x + drawn.w / 2, drawn.y + drawn.h / 2, 1, width, height)
    if (!centre || showsAny(middle, boxes, width, height)) return middle
    return cameraAbout(centre.x + centre.w / 2, centre.y + centre.h / 2, 1, width, height)
}

/** The camera moved as little as it takes to show `box` whole, `margin` px inside a View `width` by `height`. */
export function revealBox(camera: Camera, box: Box, width: number, height: number, margin = 24): Camera {
    const [x1, y1] = toView(camera, box.x, box.y)
    const [x2, y2] = toView(camera, box.x + box.w, box.y + box.h)
    const dx = x1 < margin ? margin - x1 : x2 > width - margin ? Math.max(margin - x1, width - margin - x2) : 0
    const dy = y1 < margin ? margin - y1 : y2 > height - margin ? Math.max(margin - y1, height - margin - y2) : 0
    return panBy(camera, dx, dy)
}

/** Whether all of `box` shows in a View `width` by `height`. */
export function showsWhole(camera: Camera, box: Box, width: number, height: number): boolean {
    const [x1, y1] = toView(camera, box.x, box.y)
    const [x2, y2] = toView(camera, box.x + box.w, box.y + box.h)
    return x1 >= 0 && y1 >= 0 && x2 <= width && y2 <= height
}

/** The camera at `zoom` with map point `x`, `y` in the middle of a View `width` by `height`. */
export function cameraAbout(x: number, y: number, zoom: number, width: number, height: number): Camera {
    const held = clampZoom(zoom)
    return { zoom: held, left: width / 2 - x * held, top: height / 2 - y * held }
}

/** The map point in the middle of a View `width` by `height`. */
export function viewMiddle(camera: Camera, width: number, height: number): { x: number; y: number } {
    const [x, y] = toMap(camera, width / 2, height / 2)
    return { x, y }
}

/** Whether any of `boxes` shows, in part at least, in a View `width` by `height`. */
export function showsAny(camera: Camera, boxes: Iterable<Box>, width: number, height: number): boolean {
    for (const box of boxes) {
        const [x1, y1] = toView(camera, box.x, box.y)
        const [x2, y2] = toView(camera, box.x + box.w, box.y + box.h)
        if (x2 > 0 && x1 < width && y2 > 0 && y1 < height) return true
    }
    return false
}
