/**
 * How a [[Connector]] of a [[Mind Map]] is drawn (ADR 0238): a line from one [[Node]] to another that
 * is not its parent or child, curved or straight, with an arrow head at either end or at both, and where
 * its label stands. Its own curve maths, as the plan chose over a routing library: a line leaves and
 * arrives a little way off each Node's edge, on the side that faces the other. An end a person pinned
 * meets its Node at that point of the edge instead, and leaves square to the side. Pure: boxes in, SVG
 * paths out.
 */

import type { Box } from './layout'
import type { LinkRecord, Side } from './map-block'

/** A pinned end: the side of its Node it meets, and how far along that side, from 0 at the side's left or top end to 1 at its right or bottom end. */
export interface Pin {
    side: Side
    at: number
}

/** How a Connector is drawn between its two Nodes: what its record says, and its lane among the Connectors of the same two Nodes. */
export interface ConnectorStyle {
    path?: LinkRecord['path']
    ends?: LinkRecord['ends']
    /** Where a person put its middle ({@link bendTo}). Without one the map chooses the curve. */
    bend?: number | null
    /** Where each end is pinned. Without a pin the map places that end. */
    fromPin?: Pin | null
    toPin?: Pin | null
    /**
     * Its place among the Connectors that join the same two Nodes: 0 for the first, which is drawn
     * as it would be alone, then 1, 2 and so on to the left of its travel and -1, -2 to the right.
     * A bend or a pinned end is the person's own, and the lane is then not used.
     */
    lane?: number
}

export interface ConnectorShape {
    /** The line itself. */
    d: string
    /** Its arrow heads, each an open V. */
    heads: string[]
    /** Where its label stands: the middle of the line. */
    label: { x: number; y: number }
    /** Where each end meets its Node's edge: where its handle stands. */
    start: { x: number; y: number }
    end: { x: number; y: number }
}

/**
 * Where a Connector's end stands from its Node's edge. An end with an arrow head stops this far short
 * of the edge, so the head's point reads against the canvas. An end without one runs this far under
 * the Node, which is drawn over it: the line then meets the Node whatever the angle it leaves at and
 * however round the Node's corner is, where a line that stopped short of the edge looked cut off.
 */
const HEAD_GAP = 3
const UNDER = 3
/** How far a Connector that goes round the side of other Nodes keeps from them. */
const CLEAR = 6
/** How long an arrow head's two strokes are, and how far each spreads from the line, in degrees. */
const HEAD = 10
const SPREAD = 26
/** How far apart the map draws the curved Connectors of the same two Nodes, at their middles. */
const LANE_GAP = 28
/** How far apart it draws the straight ones. */
const LANE_STRAIGHT = 12
/** How near the end of a side a pinned end may stand: clear of the Node's round corner. */
const CORNER = 10

const r = (n: number) => Math.round(n * 10) / 10
type Pt = [number, number]

const centre = (box: Box): Pt => [box.x + box.w / 2, box.y + box.h / 2]
const xy = (point: Pt) => ({ x: r(point[0]), y: r(point[1]) })
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

/** The way each side of a Node faces. */
const FACES: Record<Side, Pt> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] }

/** The point of `box`'s edge a pin stands at. */
export function pinPoint(box: Box, pin: Pin): Pt {
    const at = clamp(pin.at, 0, 1)
    if (pin.side === 'top' || pin.side === 'bottom') return [box.x + box.w * at, pin.side === 'top' ? box.y : box.y + box.h]
    return [pin.side === 'left' ? box.x : box.x + box.w, box.y + box.h * at]
}

/** A pin `along` a side of `length`: kept clear of the Node's corners, and the side's middle within `snap` of it. */
function pinOn(side: Side, along: number, length: number, snap: number): Pin {
    const low = Math.min(CORNER, length / 2)
    const stood = clamp(along, low, length - low)
    return { side, at: Math.abs(stood - length / 2) <= snap ? 0.5 : Math.round((stood / (length || 1)) * 100) / 100 }
}

/** The pin of a point outside `box`, at `px`, `py` from its corner: on the side it is `across` from, or else over or under. Past a corner that is the side it is further out from. */
function pinFromOutside(box: Box, px: number, py: number, across: boolean, snap: number): Pin {
    return across ? pinOn(px < 0 ? 'left' : 'right', py, box.h, snap) : pinOn(py < 0 ? 'top' : 'bottom', px, box.w, snap)
}

/**
 * Where an end pointed at `point` is pinned on `box`, or null where the map places it. Inside the
 * Node the end is pinned within `reach` of an edge, and never across more than a quarter of the
 * Node, so its middle always leaves the end to the map. Outside it, the end is pinned from as far as
 * `far`. The pin is the nearest point of the nearest side, kept clear of the Node's corners, and
 * within `snap` of the side's middle it is the middle.
 */
export function pinAt(box: Box, point: { x: number; y: number }, reach: number, snap: number, far = reach): Pin | null {
    const [px, py] = [point.x - box.x, point.y - box.y]
    const [outX, outY] = [Math.max(-px, 0, px - box.w), Math.max(-py, 0, py - box.h)]
    if (outX > 0 || outY > 0) return Math.hypot(outX, outY) > far ? null : pinFromOutside(box, px, py, outX > outY, snap)
    const near: [Side, number][] = [
        ['top', py],
        ['right', box.w - px],
        ['bottom', box.h - py],
        ['left', px],
    ]
    const [side, away] = near.reduce((best, each) => (each[1] < best[1] ? each : best))
    if (away > Math.min(reach, box.w / 4, box.h / 4)) return null
    return side === 'top' || side === 'bottom' ? pinOn(side, px, box.w, snap) : pinOn(side, py, box.h, snap)
}

/** How far inside a Node's edge a press of a mouse or a pen pins an end there, how far outside it a press of any kind does, and how near the middle of a side the pin is the middle: px on screen. */
export const PIN_INSIDE = 5
export const PIN_OUTSIDE = 10
export const PIN_SNAP = 8

/**
 * Where an end pressed, or let go, at `point` of the map goes on `box`: a pin, or null where the map
 * places the end. `zoom` is how far the map is zoomed, since the bands are measured on screen.
 *
 * A mouse or a pen pins the end from {@link PIN_INSIDE} px inside an edge to {@link PIN_OUTSIDE} px
 * outside it, so most of a Node, even one of a single row, leaves the end to the map. A finger is
 * not exact enough to choose a band of 5px, or a point of an edge: anywhere inside the Node it leaves
 * the end to the map, and just outside an edge it pins the middle of that side. `far` is how far
 * outside the edge still pins, where it is not {@link PIN_OUTSIDE}: the handle of an end never leaves
 * its Node, so it pins from any distance.
 */
export function pinForPress(box: Box, point: { x: number; y: number }, how: { touch: boolean; zoom: number; far?: number }): Pin | null {
    const onMap = (px: number) => px / how.zoom
    const pin = pinAt(box, point, how.touch ? 0 : onMap(PIN_INSIDE), onMap(PIN_SNAP), how.far ?? onMap(PIN_OUTSIDE))
    if (!pin || !how.touch) return pin
    // On the edge itself is inside the Node.
    const inside = point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h
    return inside ? null : { side: pin.side, at: 0.5 }
}

/** Whether two ends are pinned alike: at the same place of the same side, or both left to the map. */
export function samePin(a: Pin | null, b: Pin | null): boolean {
    return a === null || b === null ? a === b : a.side === b.side && a.at === b.at
}

/** Where the line from `box`'s middle toward `toward` leaves the box, `gap` outside its edge, or inside it when negative. */
function leave(box: Box, toward: Pt, gap: number): Pt {
    const [cx, cy] = centre(box)
    const [dx, dy] = [toward[0] - cx, toward[1] - cy]
    if (dx === 0 && dy === 0) return [cx, cy]
    // Never past the middle: a Node thinner than the line runs under keeps the line's end inside it.
    const halfW = Math.max(0, box.w / 2 + gap)
    const halfH = Math.max(0, box.h / 2 + gap)
    // The nearer of the two edges the line crosses.
    const scale = Math.min(dx === 0 ? Infinity : halfW / Math.abs(dx), dy === 0 ? Infinity : halfH / Math.abs(dy))
    return [cx + dx * scale, cy + dy * scale]
}

/** An arrow head at `tip`, for a line arriving from `from`. */
function head(tip: Pt, from: Pt): string {
    const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0])
    const wing = (turn: number): Pt => {
        const a = angle + Math.PI + (turn * Math.PI) / 180
        return [tip[0] + Math.cos(a) * HEAD, tip[1] + Math.sin(a) * HEAD]
    }
    const [a, b] = [wing(SPREAD), wing(-SPREAD)]
    return `M${r(a[0])} ${r(a[1])}L${r(tip[0])} ${r(tip[1])}L${r(b[0])} ${r(b[1])}`
}

/** A cubic curve's middle: an eighth of each end and three eighths of each control. */
const midCubic = (p0: number, c0: number, c1: number, p1: number) => (p0 + 3 * c0 + 3 * c1 + p1) / 8

/** The arrow heads of a line from `start` to `end`, each arriving from the control point beside it. */
function headsOf(ends: LinkRecord['ends'], start: Pt, fromStart: Pt, end: Pt, fromEnd: Pt): string[] {
    const heads: string[] = []
    if (headAt(ends, 'end')) heads.push(head(end, fromEnd))
    if (headAt(ends, 'start')) heads.push(head(start, fromStart))
    return heads
}

/** Whether the Connector carries an arrow head at that end. One with no `ends` written has one at its end. */
function headAt(ends: LinkRecord['ends'], at: 'start' | 'end'): boolean {
    return ends === 'both' || (ends ?? 'end') === at
}

/** How far outside its Node's edge that end of the Connector stands. */
const gapAt = (ends: LinkRecord['ends'], at: 'start' | 'end') => (headAt(ends, at) ? HEAD_GAP : -UNDER)

/**
 * A curved Connector between two Nodes that stand one over the other: it leaves the first's right
 * edge, bows out to the right and comes back to the second's right edge, far enough out to go round
 * the Nodes of `others` that stand between them, and not under them. `further` is how many
 * Connectors of the same two Nodes already go round that side: it goes one gap outside each.
 */
function roundTheSide(from: Box, to: Box, ends: LinkRecord['ends'], others: Iterable<Box>, further = 0): ConnectorShape {
    const start: Pt = [from.x + from.w + gapAt(ends, 'start'), from.y + from.h / 2]
    const end: Pt = [to.x + to.w + gapAt(ends, 'end'), to.y + to.h / 2]
    const [top, bottom] = [Math.min(start[1], end[1]), Math.max(start[1], end[1])]
    let clear = Math.max(start[0], end[0])
    for (const box of others) if (box.y < bottom && box.y + box.h > top) clear = Math.max(clear, box.x + box.w + CLEAR)
    // The curve's middle is three quarters of the way to its controls: they stand far enough out for it to pass `clear`.
    const bow = Math.max(40, Math.min(120, (bottom - top) * 0.4))
    const out = (clear + bow + LANE_GAP * further - (start[0] + end[0]) / 8) / 0.75
    const d = `M${r(start[0])} ${r(start[1])}C${r(out)} ${r(start[1])} ${r(out)} ${r(end[1])} ${r(end[0])} ${r(end[1])}`
    return {
        d,
        heads: headsOf(ends, start, [out, start[1]], end, [out, end[1]]),
        label: { x: r(midCubic(start[0], out, out, end[0])), y: r((start[1] + end[1]) / 2) },
        start: xy([from.x + from.w, start[1]]),
        end: xy([to.x + to.w, end[1]]),
    }
}

/**
 * Which Connectors of two Nodes that stand one over the other go round their right side, by lane:
 * how many go round it inside this one, or null for a lane on their left, which is bent between the
 * two Nodes instead. A lane is a side of the travel, and to the left of a line that runs down the map
 * is the map's right.
 */
function roundLane(from: Box, to: Box, lane: number): number | null {
    if (lane === 0) return 0
    return Math.sign(lane) * (to.y > from.y ? 1 : -1) > 0 ? Math.abs(lane) : null
}

/** Whether two Nodes stand one over the other: their spans across overlap, and their spans down do not. */
function stacked(from: Box, to: Box): boolean {
    return from.x < to.x + to.w && to.x < from.x + from.w && (from.y + from.h <= to.y || to.y + to.h <= from.y)
}

/**
 * How far the point `at` stands from the straight line between the middles of `from` and `to`, to the
 * left of the travel from the one to the other when positive: the bend a Connector's middle is given
 * when it is dragged to `at`.
 */
export function bendTo(from: Box, to: Box, at: { x: number; y: number }): number {
    const [a, b] = [centre(from), centre(to)]
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    const length = Math.hypot(dx, dy) || 1
    return r(((at.x - (a[0] + b[0]) / 2) * dy - (at.y - (a[1] + b[1]) / 2) * dx) / length)
}

/**
 * The two ends and the control point of the line from `from` to `to`. With `bow` it is the control's
 * distance from the straight line, to the left of the travel. Without one a curve bows more the longer
 * it is, so it clears the tree's own lines, or, with `bend`, as far as puts its middle there.
 */
function curveThrough(from: Box, to: Box, bow: number | null, bend: number | null, ends: LinkRecord['ends']): { control: Pt; start: Pt; end: Pt } {
    const [a, b] = [centre(from), centre(to)]
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
    const length = Math.hypot(dx, dy) || 1
    const controlAt = (out: number): Pt => [(a[0] + b[0]) / 2 + (dy / length) * out, (a[1] + b[1]) / 2 - (dx / length) * out]
    const through = (control: Pt) => ({ control, start: leave(from, control, gapAt(ends, 'start')), end: leave(to, control, gapAt(ends, 'end')) })
    // A curve's middle is half way to its control, so a bend is drawn with the control twice as far out.
    let out = bow ?? (bend !== null ? bend * 2 : Math.max(16, Math.min(80, length * 0.18)))
    let curve = through(controlAt(out))
    // The line starts at each Node's edge, not its middle, which pulls the curve's middle off the bend
    // asked for. The control is moved by what is missing, a few times, so the middle stands close to
    // where a person dragged it.
    for (let i = 0; bend !== null && bow === null && i < 12; i++) {
        const middle = { x: curve.start[0] / 4 + curve.control[0] / 2 + curve.end[0] / 4, y: curve.start[1] / 4 + curve.control[1] / 2 + curve.end[1] / 4 }
        out += bend - bendTo(from, to, middle)
        curve = through(controlAt(out))
    }
    return curve
}

/** A bend smaller than this draws as a straight line, and is written as one. */
export const STRAIGHT_BEND = 6

/**
 * The bend of the Connector `style` between `from` and `to` when its middle is dragged to `at`, or
 * null where it is straight again: within {@link STRAIGHT_BEND} of the Connector's own straight line.
 * That is the line between the two Nodes' middles for one the map places, and the line from pin to
 * pin for one with a pinned end, which runs elsewhere.
 */
export function bendAt(from: Box, to: Box, style: Pick<ConnectorStyle, 'fromPin' | 'toPin'>, at: { x: number; y: number }): number | null {
    const bend = bendTo(from, to, at)
    const pinned = style.fromPin || style.toPin
    const straight = pinned ? bendTo(from, to, connectorShape(from, to, { ...style, path: 'straight', ends: 'none' }).label) : 0
    return Math.abs(bend - straight) < STRAIGHT_BEND ? null : bend
}

/**
 * The bend the map gives a curved Connector in a lane of its own: one gap for each lane, to the side
 * the lane is on, past the middle of the curve the map draws for the first Connector of the two
 * Nodes where that curve is on the same side. The first may run either way, and its curve bows to the
 * left of its own travel, or round the right of two Nodes that stand one over the other, so both
 * ways are looked at.
 */
function laneBend(from: Box, to: Box, lane: number, others: Iterable<Box>): number | null {
    if (lane === 0) return null
    const round = [...others]
    const side = Math.sign(lane)
    const first = (a: Box, b: Box) => side * bendTo(from, to, connectorShape(a, b, { ends: 'none' }, round).label)
    return side * (Math.max(0, first(from, to), first(to, from)) + LANE_GAP * Math.abs(lane))
}

/** Where the line from `origin`, inside `box`, leaves the box along `way`: `gap` outside its edge, or inside it when negative. */
function exitOf(box: Box, origin: Pt, way: Pt, gap: number): Pt {
    const reach = (at: number, low: number, high: number, by: number) => (by === 0 ? Infinity : ((by > 0 ? high + gap : low - gap) - at) / by)
    const t = Math.max(0, Math.min(reach(origin[0], box.x, box.x + box.w, way[0]), reach(origin[1], box.y, box.y + box.h, way[1])))
    return [origin[0] + way[0] * t, origin[1] + way[1] * t]
}

/**
 * A straight Connector in a lane of its own: the line between the two Nodes' middles moved to the
 * lane's side, so two straight Connectors of the same two Nodes run side by side. Null where the
 * Nodes are not wide enough to take the lane's step.
 */
function straightBeside(from: Box, to: Box, lane: number, ends: LinkRecord['ends']): ConnectorShape | null {
    const [a, b] = [centre(from), centre(to)]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length === 0) return null
    const way: Pt = [(b[0] - a[0]) / length, (b[1] - a[1]) / length]
    // To the left of the travel, as a bend is.
    const side: Pt = [way[1], -way[0]]
    const room = (box: Box) => Math.max(0, Math.min(side[0] === 0 ? Infinity : box.w / 2 / Math.abs(side[0]), side[1] === 0 ? Infinity : box.h / 2 / Math.abs(side[1])) - 6)
    // With no room left for this lane's step, a line moved as far as there is room would lie on the lane before it.
    if (LANE_STRAIGHT * Math.abs(lane) > Math.min(room(from), room(to))) return null
    const by = Math.sign(lane) * LANE_STRAIGHT * Math.abs(lane)
    const [a2, b2]: Pt[] = [
        [a[0] + side[0] * by, a[1] + side[1] * by],
        [b[0] + side[0] * by, b[1] + side[1] * by],
    ]
    const back: Pt = [-way[0], -way[1]]
    const [start, end] = [exitOf(from, a2, way, gapAt(ends, 'start')), exitOf(to, b2, back, gapAt(ends, 'end'))]
    return {
        d: `M${r(start[0])} ${r(start[1])}L${r(end[0])} ${r(end[1])}`,
        heads: headsOf(ends, start, end, end, start),
        label: xy([(start[0] + end[0]) / 2, (start[1] + end[1]) / 2]),
        start: xy(exitOf(from, a2, way, 0)),
        end: xy(exitOf(to, b2, back, 0)),
    }
}

/** Where the middle of a pinned curve in `lane` stands, given where the first lane's stands (`first`): a gap to the lane's side for each lane, or null in the first lane, which is drawn as it is. */
const besideFirst = (lane: number, first: number): number | null => (lane === 0 ? null : first + Math.sign(lane) * LANE_GAP * Math.abs(lane))

/** One end of a Connector with a pinned end: where the line stops, where it meets the Node's edge, and for a pinned end the way its side faces. */
interface End {
    tip: Pt
    edge: Pt
    face: Pt | null
}

/** The pinned end of `box` at `pin`: its line stops `gap` outside the edge, or inside it when negative. */
function pinnedEnd(box: Box, pin: Pin, gap: number): End {
    const edge = pinPoint(box, pin)
    const face = FACES[pin.side]
    return { tip: [edge[0] + face[0] * gap, edge[1] + face[1] * gap], edge, face }
}

/** The end of `box` the map places, for a line that comes from `toward`. */
const placedEnd = (box: Box, toward: Pt, gap: number): End => ({ tip: leave(box, toward, gap), edge: leave(box, toward, 0), face: null })

/** How far a pinned end's curve runs straight out from its side: further the longer the line is. */
const runOut = (a: Pt, b: Pt) => clamp(Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.4, 20, 120)

/**
 * A Connector with one end pinned or both. Straight, it runs from point to point. Curved, a pinned
 * end leaves square to its side and an end the map places meets the line that comes to it. With
 * `bend` the curve is moved sideways until its middle stands that far from the straight line between
 * the two Nodes' middles, as {@link bendTo} measures it. Without a bend, a curve in a lane of its own
 * (one of several Connectors pinned alike, `map-links.ts`) is moved a step to the lane's side for each
 * lane, with its ends where they were. A straight one runs from point to point whatever its lane.
 */
function pinnedShape(from: Box, to: Box, style: Required<ConnectorStyle>): ConnectorShape {
    const { ends, bend, lane } = style
    const [gapStart, gapEnd] = [gapAt(ends, 'start'), gapAt(ends, 'end')]
    const a = style.fromPin ? pinnedEnd(from, style.fromPin, gapStart) : null
    const b = style.toPin ? pinnedEnd(to, style.toPin, gapEnd) : null
    if (style.path === 'straight') {
        const start = a ?? placedEnd(from, b!.edge, gapStart)
        const end = b ?? placedEnd(to, a!.edge, gapEnd)
        return {
            d: `M${r(start.tip[0])} ${r(start.tip[1])}L${r(end.tip[0])} ${r(end.tip[1])}`,
            heads: headsOf(ends, start.tip, end.tip, end.tip, start.tip),
            label: xy([(start.tip[0] + end.tip[0]) / 2, (start.tip[1] + end.tip[1]) / 2]),
            start: xy(start.edge),
            end: xy(end.edge),
        }
    }
    const [ca, cb] = [centre(from), centre(to)]
    const length = Math.hypot(cb[0] - ca[0], cb[1] - ca[1]) || 1
    // To the left of the travel between the two middles: the side a positive bend is on.
    const side: Pt = [(cb[1] - ca[1]) / length, -(cb[0] - ca[0]) / length]
    const moved = (point: Pt, by: number): Pt => [point[0] + side[0] * by, point[1] + side[1] * by]
    const out = (end: End, run: number): Pt => [end.tip[0] + end.face![0] * run, end.tip[1] + end.face![1] * run]
    /** The control of an end the map places: on the line to the other end's control, as far as that end runs out. */
    const toward = (end: End, other: Pt, run: number): Pt => {
        const far = Math.hypot(other[0] - end.tip[0], other[1] - end.tip[1]) || 1
        const by = Math.min(run, far / 2) / far
        return [end.tip[0] + (other[0] - end.tip[0]) * by, end.tip[1] + (other[1] - end.tip[1]) * by]
    }
    const curve = (by: number) => {
        if (a && b) {
            const run = runOut(a.tip, b.tip)
            return { start: a, end: b, c0: moved(out(a, run), by), c1: moved(out(b, run), by) }
        }
        if (a) {
            const run = runOut(a.tip, cb)
            const c0 = moved(out(a, run), by)
            const end = placedEnd(to, c0, gapEnd)
            return { start: a, end, c0, c1: toward(end, c0, run) }
        }
        const run = runOut(b!.tip, ca)
        const c1 = moved(out(b!, run), by)
        const start = placedEnd(from, c1, gapStart)
        return { start, end: b!, c0: toward(start, c1, run), c1 }
    }
    const middle = (each: ReturnType<typeof curve>) => ({ x: midCubic(each.start.tip[0], each.c0[0], each.c1[0], each.end.tip[0]), y: midCubic(each.start.tip[1], each.c0[1], each.c1[1], each.end.tip[1]) })
    let by = 0
    let drawn = curve(by)
    // Where the curve's middle is to stand: the person's bend, or for a lane the middle of the first
    // lane's curve moved a step to the lane's side for each lane.
    const aim = bend ?? besideFirst(lane, bendTo(from, to, middle(drawn)))
    // Both controls moved by one unit move the curve's middle by three quarters of one. An end the
    // map places moves with them, so the step is taken a few times.
    for (let i = 0; aim !== null && i < 12; i++) {
        by += (aim - bendTo(from, to, middle(drawn))) / 0.75
        drawn = curve(by)
    }
    const { start, end, c0, c1 } = drawn
    return {
        d: `M${r(start.tip[0])} ${r(start.tip[1])}C${r(c0[0])} ${r(c0[1])} ${r(c1[0])} ${r(c1[1])} ${r(end.tip[0])} ${r(end.tip[1])}`,
        heads: headsOf(ends, start.tip, c0, end.tip, c1),
        label: xy([middle(drawn).x, middle(drawn).y]),
        start: xy(start.edge),
        end: xy(end.edge),
    }
}

/** A Connector's style with what the map draws where the style does not say: curved, an arrow at its end, no bend, no pin, the first lane. */
type Drawn = Required<ConnectorStyle>
const drawnAs = (style: ConnectorStyle): Drawn => ({ path: style.path ?? 'curved', ends: style.ends ?? 'end', bend: style.bend ?? null, fromPin: style.fromPin ?? null, toPin: style.toPin ?? null, lane: style.lane ?? 0 })

/** The shape of a line between two Nodes' edges that the map placed: its two ends, and the control it bends toward, or runs straight through. */
function placedShape(from: Box, to: Box, d: string, ends: LinkRecord['ends'], { control, start, end }: { control: Pt; start: Pt; end: Pt }): ConnectorShape {
    return {
        d,
        heads: headsOf(ends, start, control, end, control),
        // The middle of a quadratic curve: a quarter of each end and half the control.
        label: { x: r(start[0] / 4 + control[0] / 2 + end[0] / 4), y: r(start[1] / 4 + control[1] / 2 + end[1] / 4) },
        start: xy(leave(from, control, 0)),
        end: xy(leave(to, control, 0)),
    }
}

/**
 * A straight Connector with no pinned end: between the edges that face each other, or beside that line
 * in a lane of its own. A lane the Nodes have no room for bows round the straight ones, past the
 * furthest of them, so no two of the Connectors lie on each other.
 */
function straightShape(from: Box, to: Box, { ends, lane }: Drawn): ConnectorShape {
    const beside = lane === 0 ? null : straightBeside(from, to, lane, ends)
    if (beside) return beside
    if (lane !== 0 && (from.x !== to.x || from.y !== to.y || from.w !== to.w || from.h !== to.h)) {
        const bowed = curveThrough(from, to, null, Math.sign(lane) * (LANE_STRAIGHT * Math.abs(lane) + LANE_GAP / 2), ends)
        return placedShape(from, to, `M${r(bowed.start[0])} ${r(bowed.start[1])}Q${r(bowed.control[0])} ${r(bowed.control[1])} ${r(bowed.end[0])} ${r(bowed.end[1])}`, ends, bowed)
    }
    const line = curveThrough(from, to, 0, null, ends)
    return placedShape(from, to, `M${r(line.start[0])} ${r(line.start[1])}L${r(line.end[0])} ${r(line.end[1])}`, ends, line)
}

/**
 * A curved Connector with no pinned end. A bend is the person's. Without one, the map bows it, takes
 * it round two Nodes that stand one over the other, and bends one in a lane of its own clear of the
 * Connectors before it.
 */
function curvedShape(from: Box, to: Box, { ends, bend, lane }: Drawn, others: Iterable<Box>): ConnectorShape {
    const round = bend === null && stacked(from, to) ? roundLane(from, to, lane) : null
    if (round !== null) return roundTheSide(from, to, ends, others, round)
    const curve = curveThrough(from, to, null, bend ?? laneBend(from, to, lane, others), ends)
    return placedShape(from, to, `M${r(curve.start[0])} ${r(curve.start[1])}Q${r(curve.control[0])} ${r(curve.control[1])} ${r(curve.end[0])} ${r(curve.end[1])}`, ends, curve)
}

/**
 * The Connector from `from` to `to`, drawn as `style` says. `others` are the Nodes it goes round
 * where the two stand one over the other.
 */
export function connectorShape(from: Box, to: Box, style: ConnectorStyle = {}, others: Iterable<Box> = []): ConnectorShape {
    const drawn = drawnAs(style)
    if (drawn.fromPin || drawn.toPin) return pinnedShape(from, to, drawn)
    return drawn.path === 'straight' ? straightShape(from, to, drawn) : curvedShape(from, to, drawn, others)
}
