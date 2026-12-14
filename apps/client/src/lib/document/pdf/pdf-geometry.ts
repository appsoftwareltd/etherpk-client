/**
 * Between PDF points, where annotations are stored, and a page as it is shown. Pure, so the
 * arithmetic tests without a viewer. A {@link PageFrame} is the page's viewport at scale 1: the
 * overlay's SVG uses those units as its viewBox, so it follows any zoom without being redrawn.
 */

export { averageStrokeWidth, boundsOf, createStreamline, pressureOutline, pressureWidth, settleStroke, smoothPath, smoothPoints, strokeHit, strokeShape, type Streamline } from '../pen/pen-geometry'

export interface PageFrame {
    /** The page's size at scale 1, with its rotation applied. */
    width: number
    height: number
    /** pdf.js's viewport transform at scale 1: PDF points to frame units. */
    transform: readonly [number, number, number, number, number, number]
}

export type Point = readonly [x: number, y: number]

/** A rectangle in frame units, as a selection's client rectangles give once scaled. */
export interface Box {
    left: number
    top: number
    right: number
    bottom: number
}

export function pdfToFrame(frame: PageFrame, x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = frame.transform
    return [a * x + c * y + e, b * x + d * y + f]
}

export function frameToPdf(frame: PageFrame, x: number, y: number): [number, number] {
    const [a, b, c, d, e, f] = frame.transform
    const det = a * d - b * c
    return [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det]
}

/**
 * Join a selection's rectangles line by line. A browser reports one rectangle per text run, often
 * many on a line and sometimes one inside another, and each drawn separately would darken where they
 * overlap. Rectangles join when they share most of a line's height.
 */
export function mergeLineBoxes(boxes: readonly Box[]): Box[] {
    const sorted = boxes
        .filter((box) => box.right > box.left && box.bottom > box.top)
        .toSorted((a, b) => a.top - b.top || a.left - b.left)
    const lines: Box[] = []
    for (const box of sorted) {
        const line = lines.find((held) => sameLine(held, box))
        if (line) {
            line.left = Math.min(line.left, box.left)
            line.right = Math.max(line.right, box.right)
            line.top = Math.min(line.top, box.top)
            line.bottom = Math.max(line.bottom, box.bottom)
        } else {
            lines.push({ ...box })
        }
    }
    return lines
}

function sameLine(a: Box, b: Box): boolean {
    const overlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return overlap > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)
}

/** Frame boxes to the flat quads a highlight stores: top left, top right, bottom left, bottom right. */
export function boxesToQuads(frame: PageFrame, boxes: readonly Box[]): number[] {
    return boxes.flatMap((box) => [
        ...frameToPdf(frame, box.left, box.top),
        ...frameToPdf(frame, box.right, box.top),
        ...frameToPdf(frame, box.left, box.bottom),
        ...frameToPdf(frame, box.right, box.bottom),
    ])
}

/** Points in frame units, converted from a stroke's stored PDF points. */
export function strokeToFrame(frame: PageFrame, points: readonly number[]): number[] {
    const out: number[] = []
    for (let i = 0; i < points.length; i += 2) out.push(...pdfToFrame(frame, points[i], points[i + 1]))
    return out
}

/** Whether a highlight's quads cover a point, within `tolerance`. All in PDF points. */
export function quadsHit(quads: readonly number[], x: number, y: number, tolerance: number): boolean {
    for (let i = 0; i + 7 < quads.length; i += 8) {
        const xs = [quads[i], quads[i + 2], quads[i + 4], quads[i + 6]]
        const ys = [quads[i + 1], quads[i + 3], quads[i + 5], quads[i + 7]]
        if (x >= Math.min(...xs) - tolerance && x <= Math.max(...xs) + tolerance && y >= Math.min(...ys) - tolerance && y <= Math.max(...ys) + tolerance) {
            return true
        }
    }
    return false
}
