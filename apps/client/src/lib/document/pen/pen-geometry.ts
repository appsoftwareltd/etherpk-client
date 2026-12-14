/**
 * The geometry of a line drawn with a pen, in any one unit: steadying the points as they arrive,
 * settling a finished stroke, a smooth path through it, its outline when its width follows the pen's
 * pressure, and hit testing. The PDF reader's pen (`document/pdf/`, `view/viewers/pdf/`) and a
 * [[Mind Map]]'s [[Pen Line]]s (ADR 0239) draw with it. Pure, so it tests without a page.
 */

/** A smoothed SVG path through points in any one unit, a list of x, y. Midpoint quadratics. */
export function smoothPath(points: readonly number[]): string {
    if (points.length < 2) return ''
    const x = (i: number) => round(points[i * 2])
    const y = (i: number) => round(points[i * 2 + 1])
    const count = points.length / 2
    if (count === 1) return `M${x(0)} ${y(0)}L${x(0)} ${y(0)}`
    let path = `M${x(0)} ${y(0)}`
    for (let i = 1; i < count - 1; i++) {
        path += `Q${x(i)} ${y(i)} ${round((points[i * 2] + points[i * 2 + 2]) / 2)} ${round((points[i * 2 + 1] + points[i * 2 + 3]) / 2)}`
    }
    return `${path}L${x(count - 1)} ${y(count - 1)}`
}

const round = (value: number) => Math.round(value * 100) / 100

/** Points along each of {@link smoothPath}'s curves, enough that a saved copy draws no corners. */
const POINTS_PER_CURVE = 4

/** One value along {@link smoothPath}'s curves: x, y or a pressure. */
function smoothSeries(values: readonly number[]): number[] {
    const count = values.length
    if (count < 3) return [...values]
    const smooth = [values[0]]
    let from = values[0]
    for (let i = 1; i < count - 1; i++) {
        const control = values[i]
        const to = (control + values[i + 1]) / 2
        for (let step = 1; step <= POINTS_PER_CURVE; step++) {
            const t = step / POINTS_PER_CURVE
            smooth.push(round((1 - t) * (1 - t) * from + 2 * (1 - t) * t * control + t * t * to))
        }
        from = to
    }
    smooth.push(values[count - 1])
    return smooth
}

const everySecond = (points: readonly number[], offset: number) => points.filter((_, i) => i % 2 === offset)

/**
 * The same line as {@link smoothPath}, as a list of points, for what can only hold straight lines:
 * the ink annotation in a saved copy.
 */
export function smoothPoints(points: readonly number[]): number[] {
    const [xs, ys] = [smoothSeries(everySecond(points, 0)), smoothSeries(everySecond(points, 1))]
    return xs.flatMap((x, i) => [x, ys[i]])
}

/** How much of each step the steadied line keeps of where it was. Mild: a signature keeps its character. */
const STREAMLINE_HOLD = 0.55

export interface Streamline {
    /** The steadied point for where the pointer is, or null when it has barely moved. */
    next(x: number, y: number): [number, number] | null
}

/**
 * StreamLine, as drawing apps call it: the line follows the pointer part of the way at each step, so
 * a hand's wobble averages out. The line trails slightly, so a finished stroke ends with the point the
 * pointer really reached. `minStep` drops movements too small to be anything but the hand settling.
 */
export function createStreamline(minStep: number): Streamline {
    let held: [number, number] | null = null
    return {
        next(x, y) {
            if (!held) return (held = [x, y])
            if (Math.hypot(x - held[0], y - held[1]) < minStep) return null
            held = [held[0] + (x - held[0]) * (1 - STREAMLINE_HOLD), held[1] + (y - held[1]) * (1 - STREAMLINE_HOLD)]
            return held
        },
    }
}

/** How many times a finished stroke is settled. More would round off the corners of handwriting. */
const SETTLE_PASSES = 2

/**
 * One last pass over a finished stroke, which can look at the points after each one as a live line
 * cannot: each moves toward the middle of its neighbours. The stroke keeps its ends and its number of
 * points, so a pressure still belongs to the point it was read at.
 */
export function settleStroke(points: readonly number[]): number[] {
    let settled = [...points]
    for (let pass = 0; pass < SETTLE_PASSES; pass++) {
        settled = settled.map((value, i) => (i < 2 || i >= settled.length - 2 ? value : round((settled[i - 2] + 2 * value + settled[i + 2]) / 4)))
    }
    return settled
}

/** A line's width at a pressure from 0 to 1. A middle pressure, what a mouse reports, is the pen's own width. */
export function pressureWidth(width: number, pressure: number): number {
    return width * (0.4 + 1.2 * pressure)
}

/** The one thickness that stands for a stroke, in a saved annotation that can hold only one. */
export function averageStrokeWidth({ width, pressures }: { width: number; pressures?: readonly number[] }): number {
    if (!pressures || pressures.length === 0) return width
    return pressureWidth(width, pressures.reduce((sum, value) => sum + value, 0) / pressures.length)
}

/**
 * A line whose width follows its pressures, as an SVG path to fill: along one edge, around the end,
 * back along the other edge and around the start. A stroked path has one width from end to end, so this
 * is what the screen, a print and a flattened copy all draw.
 */
export function pressureOutline(points: readonly number[], pressures: readonly number[], width: number): string {
    const [xs, ys] = [smoothSeries(everySecond(points, 0)), smoothSeries(everySecond(points, 1))]
    const radii = smoothSeries(pressures).map((pressure) => pressureWidth(width, pressure) / 2)
    const last = xs.length - 1
    const arc = (r: number, x: number, y: number) => `A${round(r)} ${round(r)} 0 0 0 ${round(x)} ${round(y)}`
    if (last === 0) {
        const r = radii[0]
        return `M${round(xs[0] - r)} ${round(ys[0])}${arc(r, xs[0] + r, ys[0])}${arc(r, xs[0] - r, ys[0])}Z`
    }
    const edge = (i: number, side: 1 | -1): [number, number] => {
        const [dx, dy] = [xs[Math.min(i + 1, last)] - xs[Math.max(i - 1, 0)], ys[Math.min(i + 1, last)] - ys[Math.max(i - 1, 0)]]
        const length = Math.hypot(dx, dy) || 1
        return [xs[i] - (dy / length) * radii[i] * side, ys[i] + (dx / length) * radii[i] * side]
    }
    const start = edge(0, 1)
    let path = `M${round(start[0])} ${round(start[1])}`
    for (let i = 1; i <= last; i++) {
        const [x, y] = edge(i, 1)
        path += `L${round(x)} ${round(y)}`
    }
    const turn = edge(last, -1)
    path += arc(radii[last], turn[0], turn[1])
    for (let i = last - 1; i >= 0; i--) {
        const [x, y] = edge(i, -1)
        path += `L${round(x)} ${round(y)}`
    }
    return `${path}${arc(radii[0], start[0], start[1])}Z`
}

/**
 * How a pen line is drawn: one whose width follows the pen's pressure fills its outline
 * ({@link pressureOutline}), and one of a single width strokes its path ({@link smoothPath}). The line
 * being drawn and the line as it is kept are both drawn with this, so a line does not change width as
 * the pen lifts.
 */
export function strokeShape(points: readonly number[], pressures: readonly number[] | null, width: number): { d: string; filled: boolean } {
    return pressures ? { d: pressureOutline(points, pressures, width), filled: true } : { d: smoothPath(points), filled: false }
}

/** The distance from a point to the segment a to b. */
function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax
    const dy = by - ay
    const lengthSquared = dx * dx + dy * dy
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared))
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** Whether a stroke passes within `tolerance` of a point, both in the stroke's own units. */
export function strokeHit(points: readonly number[], x: number, y: number, tolerance: number): boolean {
    if (points.length === 2) return Math.hypot(points[0] - x, points[1] - y) <= tolerance
    for (let i = 0; i + 3 < points.length; i += 2) {
        if (distanceToSegment(x, y, points[i], points[i + 1], points[i + 2], points[i + 3]) <= tolerance) return true
    }
    return false
}

/** The smallest rectangle around a list of x, y: x1, y1, x2, y2 (as pdf.js stores one). */
export function boundsOf(points: readonly number[], pad = 0): [number, number, number, number] {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i + 1 < points.length; i += 2) {
        minX = Math.min(minX, points[i])
        maxX = Math.max(maxX, points[i])
        minY = Math.min(minY, points[i + 1])
        maxY = Math.max(maxY, points[i + 1])
    }
    return [minX - pad, minY - pad, maxX + pad, maxY + pad]
}
