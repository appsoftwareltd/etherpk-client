/**
 * The geometry of a [[Mind Map]]'s [[Pen Line]]s (ADR 0239), beyond drawing one (`pen/`): where a
 * line's points stand after it was moved, scaled or turned; a move of several lines together, written
 * as each line's own move; what the lasso picks; what an eraser leaves of a line; and which [[Node]] a
 * line was drawn on.
 *
 * A Pen Line's points are written once, in map units from its Node's top left corner, or from the
 * map's origin when it belongs to no Node. A move turns and scales them about the middle of their own
 * bounds and then shifts them, so it reads the same wherever the Node stands. Pure, so it tests
 * without a page.
 */

import { boundsOf, strokeHit } from '../pen/pen-geometry'
import type { Box } from './layout'

/** A shift, a scale and a turn (in degrees, clockwise on screen) of one Pen Line's points. */
export interface Move {
    dx: number
    dy: number
    scale: number
    turn: number
}

export const NO_MOVE: Move = { dx: 0, dy: 0, scale: 1, turn: 0 }

export type Point = [x: number, y: number]

/** An affine matrix as SVG writes one: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number]

/** Points as they are written: x and y in turn, one decimal, space separated. */
export function formatPoints(points: readonly number[]): string {
    return points.map((value) => String(Math.round(value * 10) / 10)).join(' ')
}

/** Written points or pressures as numbers. */
export function parseNumbers(text: string | undefined): number[] {
    return text?.trim() ? text.trim().split(/\s+/).map(Number) : []
}

/** The middle of the bounds of `points`: what a move turns and scales about. */
export function centreOf(points: readonly number[]): Point {
    const [x1, y1, x2, y2] = boundsOf(points)
    return [(x1 + x2) / 2, (y1 + y2) / 2]
}

/** `move` about `centre`, as a matrix. */
export function matrixOf(move: Move, centre: Point): Matrix {
    const angle = (move.turn * Math.PI) / 180
    const a = Math.cos(angle) * move.scale
    const b = Math.sin(angle) * move.scale
    // p' = centre + S·R·(p - centre) + shift
    return [a, b, -b, a, centre[0] - a * centre[0] + b * centre[1] + move.dx, centre[1] - b * centre[0] - a * centre[1] + move.dy]
}

export function applyMatrix(points: readonly number[], [a, b, c, d, e, f]: Matrix): number[] {
    const out: number[] = []
    for (let i = 0; i + 1 < points.length; i += 2) out.push(a * points[i] + c * points[i + 1] + e, b * points[i] + d * points[i + 1] + f)
    return out
}

/** `points` as `move` leaves them. */
export function movedPoints(points: readonly number[], move: Move): number[] {
    return applyMatrix(points, matrixOf(move, centreOf(points)))
}

/**
 * The one move of `points` that is `move` followed by `then` about the point `about`: how a line
 * already moved takes a further move, scale or turn of a selection it is part of, whose middle is
 * `about`. All in the line's own frame.
 */
export function composeMove(points: readonly number[], move: Move, then: Move, about: Point): Move {
    const centre = centreOf(points)
    // Where the line's own middle ends up fixes the shift; the scale and the turn add up.
    const [x, y] = applyMatrix([centre[0] + move.dx, centre[1] + move.dy], matrixOf(then, about))
    return { dx: x - centre[0], dy: y - centre[1], scale: move.scale * then.scale, turn: move.turn + then.turn }
}

/**
 * `move` for points that now count from `to` on the map where they counted from `from`: the same line
 * in the same place, written as another Node's or as the canvas's. A move turns and scales about the
 * points' own middle, so its shift alone takes up the difference.
 */
export function rehomed(move: Move, from: Point, to: Point): Move {
    return { ...move, dx: move.dx + from[0] - to[0], dy: move.dy + from[1] - to[1] }
}

/** Whether the point is inside the closed shape through `polygon`'s points (even-odd). */
export function pointInPolygon(x: number, y: number, polygon: readonly number[]): boolean {
    let inside = false
    const count = polygon.length / 2
    for (let i = 0, j = count - 1; i < count; j = i++) {
        const [xi, yi, xj, yj] = [polygon[i * 2], polygon[i * 2 + 1], polygon[j * 2], polygon[j * 2 + 1]]
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
    return inside
}

/** Whether a lasso drawn through `polygon` picks the line through `points`: more than half of it is inside. */
export function lassoed(points: readonly number[], polygon: readonly number[]): boolean {
    if (polygon.length < 6 || points.length < 2) return false
    let inside = 0
    for (let i = 0; i + 1 < points.length; i += 2) if (pointInPolygon(points[i], points[i + 1], polygon)) inside++
    return inside * 2 > points.length / 2
}

/** Whether the segments a to b and c to d cross. */
function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
    const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px))
    return side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy) && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by)
}

/** A path's segments, a path of one point as a segment of no length. */
function* segmentsOf(path: readonly number[]): Generator<[number, number, number, number]> {
    if (path.length === 2) yield [path[0], path[1], path[0], path[1]]
    for (let i = 0; i + 3 < path.length; i += 2) yield [path[i], path[i + 1], path[i + 2], path[i + 3]]
}

/**
 * Whether the eraser's path, a list of x, y, passes within `radius` of the line through `points`:
 * the two cross, or an end of one is that near the other. A fast eraser is a few long segments, so its
 * points alone would step over a thin line.
 */
export function eraserTouches(points: readonly number[], eraser: readonly number[], radius: number): boolean {
    for (const [ax, ay, bx, by] of segmentsOf(points)) {
        for (const [cx, cy, dx, dy] of segmentsOf(eraser)) {
            if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return true
            if (strokeHit([ax, ay, bx, by], cx, cy, radius) || strokeHit([ax, ay, bx, by], dx, dy, radius)) return true
            if (strokeHit([cx, cy, dx, dy], ax, ay, radius) || strokeHit([cx, cy, dx, dy], bx, by, radius)) return true
        }
    }
    return false
}

export interface Piece {
    points: number[]
    pressures?: number[]
}

/**
 * What is left of the line through `points` after an eraser `radius` wide passed along `eraser`: the
 * runs of points it did not reach, each a line of its own with the pressures of its points. Null when
 * the eraser did not touch the line. A run of one point is too short to be a line and is dropped.
 */
export function eraseFrom(points: readonly number[], pressures: readonly number[] | undefined, eraser: readonly number[], radius: number): Piece[] | null {
    const count = points.length / 2
    const reached = (x: number, y: number) => strokeHit(eraser, x, y, radius)
    const gone = Array.from({ length: count }, (_, i) => reached(points[i * 2], points[i * 2 + 1]))
    /** Whether the eraser crossed between point `i` and the next without reaching either. */
    const cut = (i: number) => eraserTouches([points[i * 2], points[i * 2 + 1], points[i * 2 + 2], points[i * 2 + 3]], eraser, radius)
    const pieces: Piece[] = []
    let run: number[] = []
    let touched = false
    const close = () => {
        if (run.length >= 2) pieces.push({ points: run.flatMap((i) => [points[i * 2], points[i * 2 + 1]]), ...(pressures ? { pressures: run.map((i) => pressures[i] ?? 0.5) } : {}) })
        run = []
    }
    for (let i = 0; i < count; i++) {
        if (gone[i]) {
            touched = true
            close()
            continue
        }
        run.push(i)
        if (i + 1 < count && !gone[i + 1] && cut(i)) {
            touched = true
            close()
        }
    }
    close()
    return touched ? pieces : null
}

/** How far outside a Node's box a line can be drawn and still be that Node's. */
export const NODE_REACH = 24

/**
 * The Node a line through `points` (in the map's units) was drawn on, by its line in the page: the
 * one whose box, with {@link NODE_REACH} round it, holds the whole line, and whose middle is nearest
 * the line's. Null for any other line: one that reaches further than a Node, crosses from one to
 * another or stands away from them all is the canvas's, and stays where it is when Nodes move.
 */
export function nodeUnder(boxes: ReadonlyMap<number, Box>, points: readonly number[]): number | null {
    const [x1, y1, x2, y2] = boundsOf(points)
    const [cx, cy] = [(x1 + x2) / 2, (y1 + y2) / 2]
    let best: number | null = null
    let nearest = Infinity
    for (const [line, box] of boxes) {
        const holds = x1 >= box.x - NODE_REACH && x2 <= box.x + box.w + NODE_REACH && y1 >= box.y - NODE_REACH && y2 <= box.y + box.h + NODE_REACH
        if (!holds) continue
        const distance = Math.hypot(box.x + box.w / 2 - cx, box.y + box.h / 2 - cy)
        if (distance < nearest) {
            nearest = distance
            best = line
        }
    }
    return best
}

/** `points` shifted by `dx`, `dy`. */
export function shifted(points: readonly number[], dx: number, dy: number): number[] {
    return points.map((value, i) => value + (i % 2 === 0 ? dx : dy))
}
