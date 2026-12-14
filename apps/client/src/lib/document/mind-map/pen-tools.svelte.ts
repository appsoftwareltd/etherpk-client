/**
 * The tools that draw and change a [[Mind Map]]'s [[Pen Line]]s (ADR 0239): the pen and the
 * highlighter, the two erasers, and the lasso that picks lines to move, scale, turn, copy or remove.
 * The lasso picks [[Node]]s too, to move or delete with the lines: a Node moved is put by hand where
 * it lands, and the Nodes under it go with it. The pointer picks one line, by a press on it, and
 * moves, scales and turns it as the lasso does.
 *
 * A line is its [[Node]]'s when it was drawn on the Node, and the canvas's otherwise (`nodeUnder`). A
 * line moved is written as the line of what it stands on after: moved off its Node it stays behind
 * when the Node moves, and moved onto one it goes with it.
 * Each is a gesture started from a press (`map-gesture.ts`, `map-gestures.ts`). Nothing is written until the
 * pointer lifts, and then as one undo step of the page.
 *
 * The pen captures with the PDF reader's own code (`pen/pen-stroke.ts`), in the map's units.
 */

import { DEFAULT_HIGHLIGHT, knownColour } from '../pdf/annotation-palette'
import { boundsOf, strokeHit, strokeShape } from '../pen/pen-geometry'
import { PenStroke, samplesOf } from '../pen/pen-stroke'
import type { TextChange } from '../types'
import { carriedBy, nodeAtPoint, nodesInLoop, topNodes } from './lasso-nodes'
import type { Box } from './layout'
import { deleteNodes } from './map-edits'
import type { Gesture } from './map-gesture'
import { inkOnMap, inkOrigin, type MapInk } from './map-inks'
import { addInk, duplicateInks, type InkCut, moveSelection, removeInks, replaceInks, restack, restyleInks } from './map-records'
import type { NodeTree } from './node-tree'
import { applyMatrix, composeMove, eraseFrom, eraserTouches, lassoed, type Matrix, matrixOf, type Move, movedPoints, nodeUnder, type Point, rehomed, shifted } from './pen-lines'

export type DrawTool = 'pen' | 'highlighter'
export type MapTool = 'select' | DrawTool | 'eraser' | 'lasso' | 'connect'

/** Line widths in map units, thin to thick. A highlighter's cover a row of words. */
export const PEN_WIDTHS: Record<DrawTool, readonly number[]> = {
    pen: [1.5, 2.5, 4, 6],
    highlighter: [10, 16, 24, 32],
}

/** Red: ink that reads on the light surface and the dark one, where the PDF pen's black would not. */
const DEFAULT_PEN = '#dc2626'
const STORE_KEY = 'etherpk:mindmap-pen'

/** What the tools remember on this device. */
interface Remembered {
    colour: Record<DrawTool, string>
    width: Record<DrawTool, number>
    /** Whether the eraser takes whole lines, or only the part it passes over. */
    eraser: 'line' | 'part'
    /** Whether a finger draws with the tool in hand. Off, a finger pans and a pen or a mouse draws. */
    fingerDraws: boolean
}

function remembered(): Remembered {
    let held: Partial<Remembered> = {}
    try {
        held = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Partial<Remembered>
    } catch {
        // Unreadable storage: the defaults.
    }
    const width = (tool: DrawTool, fallback: number) => (PEN_WIDTHS[tool].includes(held.width?.[tool] as number) ? (held.width![tool] as number) : fallback)
    return {
        colour: { pen: knownColour(held.colour?.pen, DEFAULT_PEN), highlighter: knownColour(held.colour?.highlighter, DEFAULT_HIGHLIGHT) },
        width: { pen: width('pen', 2.5), highlighter: width('highlighter', 16) },
        eraser: held.eraser === 'part' ? 'part' : 'line',
        fingerDraws: held.fingerDraws === true,
    }
}

/** What the tools need of the View they draw on. */
export interface PenHost {
    /** The map point under a pointer event. */
    toMap(event: PointerEvent): Point
    zoom(): number
    /** The Nodes' boxes where the layout and their places put them, by line: without a move the lasso has in hand. */
    boxes(): ReadonlyMap<number, Box>
    /** The page's Nodes. */
    tree(): NodeTree
    inks(): readonly MapInk[]
    /** Whether a Pen Line or a place can belong to the Node on `line`: whether its bullet can carry an id. With `say`, the map says why not. */
    nameable(line: number, say?: boolean): boolean
    /** Write the changes worked out from the page's lines as they are now, as one undo step. */
    write(make: (lines: string[]) => TextChange[]): void
    /** The path a pen in hand draws on. */
    livePath(): SVGPathElement | undefined
}

/** How near a press must be to a line to pick it or rub it out, in px on screen. */
const REACH_PX = 10
/** How far a copy stands from the line it was made from, in map units. */
const COPY_SHIFT = 16

export class PenTools {
    tool = $state<MapTool>('select')
    private readonly held = $state(remembered())
    /** Whether the colour and thickness panel is open. */
    optionsOpen = $state(false)
    /** The ids of the lines the lasso holds. */
    picked = $state.raw<ReadonlySet<string>>(new Set())
    /** The lines of the Nodes the lasso holds. */
    nodes = $state.raw<ReadonlySet<number>>(new Set())
    /** The ids of the lines an eraser has touched and takes when it lifts. */
    fading = $state.raw<ReadonlySet<string>>(new Set())
    /** The move of the picked lines in hand, about {@link pickedCentre}, before it is written. */
    live = $state.raw<Move | null>(null)
    /** The lasso's loop as it is drawn, in map units. */
    loop = $state.raw<number[] | null>(null)

    constructor(private readonly host: PenHost) {}

    get drawTool(): DrawTool | null {
        return this.tool === 'pen' || this.tool === 'highlighter' ? this.tool : null
    }
    get colour(): string {
        return this.held.colour[this.drawTool ?? 'pen']
    }
    get eraser(): 'line' | 'part' {
        return this.held.eraser
    }
    get fingerDraws(): boolean {
        return this.held.fingerDraws
    }
    widthOf(tool: DrawTool): number {
        return this.held.width[tool]
    }

    private remember(): void {
        try {
            localStorage.setItem(STORE_KEY, JSON.stringify(this.held))
        } catch {
            // Private browsing: the choice holds for this visit.
        }
    }

    setTool(tool: MapTool): void {
        // The pointer and the lasso each keep what the other held: a line picked with one is moved with either.
        const holding = (each: MapTool) => each === 'lasso' || each === 'select'
        // The pointer holds Pen Lines alone: a Node is selected with it, one at a time.
        if (!holding(tool) || !holding(this.tool) || (tool === 'select' && this.nodes.size > 0)) this.letGo()
        this.tool = tool
        if (!this.drawTool && tool !== 'eraser' && tool !== 'lasso') this.optionsOpen = false
    }

    /** A colour chosen: for the lines the lasso holds, else for the tool in hand. */
    pickColour(colour: string): void {
        if (this.tool === 'lasso') return this.restyle({ colour })
        if (!this.drawTool) return
        this.held.colour[this.drawTool] = colour
        this.remember()
    }

    pickWidth(tool: DrawTool, width: number): void {
        if (this.tool === 'lasso') return this.restyle({ width })
        this.held.width[tool] = width
        this.remember()
    }

    setEraser(mode: 'line' | 'part'): void {
        this.held.eraser = mode
        this.remember()
    }

    setFingerDraws(on: boolean): void {
        this.held.fingerDraws = on
        this.remember()
    }

    /** Whether this pointer works the tool in hand: a pen or a mouse always, a finger when it is set to. */
    works(event: PointerEvent): boolean {
        return event.pointerType !== 'touch' || this.held.fingerDraws
    }

    // ── What the lasso holds ────────────────────────────────────────────────────────────────

    private pickedInks(): MapInk[] {
        return this.host.inks().filter((ink) => this.picked.has(ink.id))
    }

    /** Whether the lasso holds anything. */
    get holds(): boolean {
        return this.picked.size > 0 || this.nodes.size > 0
    }

    /** The picked Nodes a move or a delete acts on: those with no picked Node above them. */
    get movedNodes(): number[] {
        return topNodes(this.host.tree(), this.nodes)
    }

    /** Nothing is held any more. */
    letGo(): void {
        if (this.picked.size > 0) this.picked = new Set()
        if (this.nodes.size > 0) this.nodes = new Set()
    }

    /** Everything on the map held at once: the Nodes on `nodes` (by line) and the Pen Lines `inks`. */
    holdAll(nodes: Iterable<number>, inks: Iterable<string>): void {
        this.nodes = new Set(nodes)
        this.picked = new Set(inks)
    }

    /** The Pen Line under the map point `at`, the one in front where several are, or null. */
    lineAt(at: Point): MapInk | null {
        const boxes = this.host.boxes()
        const reach = REACH_PX / this.host.zoom()
        // The lines come from the one furthest back to the one in front.
        return (
            this.host.inks().findLast((ink) => {
                const points = inkOnMap(ink, boxes)
                return points !== null && strokeHit(points, at[0], at[1], reach + (ink.width * ink.move.scale) / 2)
            }) ?? null
        )
    }

    /** What is held put in front of everything else on the map, or behind it. */
    stackPicked(to: 'front' | 'back'): void {
        const inks = [...this.picked]
        const nodes = this.movedNodes
        if (inks.length > 0 || nodes.length > 0) this.host.write((lines) => restack(lines, { nodes, inks }, to).changes)
    }

    /** The bounds of what the lasso holds on the map, as x1, y1, x2, y2, or null when none of it is drawn. */
    get pickedBounds(): [number, number, number, number] | null {
        const boxes = this.host.boxes()
        const lines = this.pickedInks().flatMap((ink) => {
            const points = inkOnMap(ink, boxes)
            if (!points) return []
            const [x1, y1, x2, y2] = boundsOf(points, (ink.width * ink.move.scale) / 2)
            return [x1, y1, x2, y2]
        })
        const nodes = [...this.nodes].flatMap((line) => {
            const box = boxes.get(line)
            return box ? [box.x, box.y, box.x + box.w, box.y + box.h] : []
        })
        const all = [...lines, ...nodes]
        return all.length > 0 ? boundsOf(all) : null
    }

    get pickedCentre(): Point | null {
        const bounds = this.pickedBounds
        return bounds ? [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2] : null
    }

    /** The move in hand as a matrix on the map, for what is drawn while it lasts. */
    get liveMatrix(): Matrix | null {
        const centre = this.pickedCentre
        return this.live && centre ? matrixOf(this.live, centre) : null
    }

    /** What the lasso holds taken off the map as one step: its Pen Lines, and its Nodes with everything under them. */
    removePicked(): void {
        const ids = [...this.picked]
        const nodes = this.movedNodes
        if (ids.length === 0 && nodes.length === 0) return
        this.letGo()
        this.host.write((lines) => (nodes.length > 0 ? deleteNodes(lines, nodes, ids) : removeInks(lines, ids)))
    }

    /** The picked Nodes' lines after a change of the page, as `after` gives them; a line it gives null for is let go. */
    followNodes(after: (line: number) => number | null): void {
        if (this.nodes.size === 0) return
        const next = new Set([...this.nodes].flatMap((line) => after(line) ?? []))
        if (next.size !== this.nodes.size || [...next].some((line) => !this.nodes.has(line))) this.nodes = next
    }

    duplicatePicked(): void {
        const ids = [...this.picked]
        let made: string[] = []
        this.host.write((lines) => {
            const copy = duplicateInks(lines, ids, { dx: COPY_SHIFT, dy: COPY_SHIFT })
            made = copy.ids
            return copy.changes
        })
        if (made.length > 0) this.picked = new Set(made)
    }

    private restyle(style: { colour?: string; width?: number }): void {
        const ids = [...this.picked]
        if (ids.length > 0) this.host.write((lines) => restyleInks(lines, ids, style))
    }

    /** Lines that are no longer on the map are no longer held. */
    keepOnly(ids: ReadonlySet<string>): void {
        if ([...this.picked].some((id) => !ids.has(id))) this.picked = new Set([...this.picked].filter((id) => ids.has(id)))
    }

    // ── Gestures ────────────────────────────────────────────────────────────────────────────

    /**
     * A press with the pointer on a handle of the lines it holds, or on a Pen Line: the line is picked,
     * alone, unless it is held already, and a drag moves what is held. Null for a press anywhere else,
     * which is the map's.
     */
    pointerPress(down: PointerEvent, handle: string | null): Gesture | null {
        const at = this.host.toMap(down)
        if (this.pickedBounds && this.nodes.size === 0 && (handle === 'scale' || handle === 'turn')) return this.transform(at, handle)
        const line = this.lineAt(at)
        if (!line) return null
        if (!this.picked.has(line.id)) {
            this.picked = new Set([line.id])
            this.nodes = new Set()
        }
        return this.transform(at, 'move')
    }

    /** The gesture a press with the tool in hand starts, or null when the tool is not one of these. */
    press(event: PointerEvent, handle: string | null): Gesture | null {
        if (this.drawTool) return this.draw(event, this.drawTool)
        if (this.tool === 'eraser') return this.erase(event)
        if (this.tool === 'lasso') return this.lassoPress(event, handle)
        return null
    }

    /** A line drawn with the pen or the highlighter, written when the pointer lifts. */
    private draw(down: PointerEvent, tool: DrawTool): Gesture {
        const host = this.host
        const [x, y] = host.toMap(down)
        // A stylus's pressure shapes a pen's line. A mouse reports one pressure, and a highlighter has one width.
        const stroke = new PenStroke(x, y, 1 / host.zoom(), tool === 'pen' && down.pointerType === 'pen' ? down.pressure : null)
        const colour = this.held.colour[tool]
        const width = this.held.width[tool]
        const path = host.livePath()
        // The line as it will be kept (`map-inks.ts`): a stylus's line is the outline its pressure gives,
        // filled, from the first point. Drawn at one width until the pen lifted, it changed width then.
        const drawLive = () => {
            if (!path) return
            const shape = strokeShape(stroke.points, stroke.pressures, width)
            path.setAttribute('d', shape.d)
            path.setAttribute('fill', shape.filled ? colour : 'none')
            path.setAttribute('stroke', shape.filled ? 'none' : colour)
            path.setAttribute('stroke-width', String(width))
            const opacity = tool === 'highlighter' ? '0.4' : '1'
            path.setAttribute('stroke-opacity', opacity)
            path.setAttribute('fill-opacity', opacity)
        }
        drawLive()
        const clear = () => path?.removeAttribute('d')
        return {
            immediate: true,
            move: (_at, event) => {
                for (const sample of samplesOf(event)) stroke.add(...host.toMap(sample), sample.pressure)
                drawLive()
            },
            up: () => {
                clear()
                const { points, pressures } = stroke.finish()
                const boxes = host.boxes()
                const node = this.homeOf(points, boxes)
                const origin = node === null ? null : boxes.get(node)
                const local = origin ? shifted(points, -origin.x, -origin.y) : points
                host.write((lines) => addInk(lines, { tool, colour, width, points: local, pressures }, node))
            },
            cancel: clear,
        }
    }

    /** The Node a line through `points` on the map is on, by its line, or null for the canvas's: also over a Node that can carry no id. */
    private homeOf(points: readonly number[], boxes: ReadonlyMap<number, Box>): number | null {
        const under = nodeUnder(boxes, points)
        return under !== null && this.host.nameable(under) ? under : null
    }

    /** The eraser: every line it passes over fades, and goes, whole or in part, when it lifts. */
    private erase(down: PointerEvent): Gesture {
        const host = this.host
        const trail = [...host.toMap(down)]
        const radius = REACH_PX / host.zoom()
        const touch = (from: number) => {
            const boxes = host.boxes()
            const segment = trail.slice(from)
            const hit = host.inks().filter((ink) => {
                if (this.fading.has(ink.id)) return false
                const points = inkOnMap(ink, boxes)
                return points !== null && eraserTouches(points, segment, radius + (ink.width * ink.move.scale) / 2)
            })
            if (hit.length > 0) this.fading = new Set([...this.fading, ...hit.map((ink) => ink.id)])
        }
        touch(0)
        return {
            immediate: true,
            move: (_at, event) => {
                trail.push(...host.toMap(event))
                touch(trail.length - 4)
            },
            up: () => {
                const ids = [...this.fading]
                this.fading = new Set()
                if (ids.length === 0) return
                if (this.held.eraser === 'line') return host.write((lines) => removeInks(lines, ids))
                const cuts = this.cuts(ids, trail, radius)
                if (cuts.size > 0) host.write((lines) => replaceInks(lines, cuts))
            },
            cancel: () => (this.fading = new Set()),
        }
    }

    /** What the eraser's `trail` leaves of each line of `ids`, in the line's own frame with its move applied. */
    private cuts(ids: readonly string[], trail: readonly number[], radius: number): Map<string, InkCut> {
        const boxes = this.host.boxes()
        const cuts = new Map<string, InkCut>()
        for (const ink of this.host.inks()) {
            const origin = inkOrigin(ink, boxes)
            if (!ids.includes(ink.id) || !origin) continue
            const pieces = eraseFrom(applyMatrix(ink.points, ink.matrix), ink.pressures ?? undefined, shifted(trail, -origin[0], -origin[1]), radius + (ink.width * ink.move.scale) / 2)
            if (pieces) cuts.set(ink.id, { pieces, scale: ink.move.scale })
        }
        return cuts
    }

    /**
     * A press with the lasso: on a handle it scales or turns the lines it holds, inside what it holds
     * it moves that, elsewhere it draws a loop. Nodes are moved and never scaled or turned, so a hold
     * with a Node in it has no handles.
     */
    private lassoPress(down: PointerEvent, handle: string | null): Gesture {
        const at = this.host.toMap(down)
        const bounds = this.pickedBounds
        if (bounds && this.nodes.size === 0 && (handle === 'scale' || handle === 'turn')) return this.transform(at, handle)
        if (bounds && at[0] >= bounds[0] && at[0] <= bounds[2] && at[1] >= bounds[1] && at[1] <= bounds[3]) return this.transform(at, 'move')
        return this.drawLoop(at)
    }

    private drawLoop(from: Point): Gesture {
        const host = this.host
        const loop = [...from]
        return {
            move: (_at, event) => {
                loop.push(...host.toMap(event))
                this.loop = [...loop]
            },
            up: (moved) => {
                this.loop = null
                const boxes = host.boxes()
                const reach = REACH_PX / host.zoom()
                const picks = (ink: MapInk) => {
                    const points = inkOnMap(ink, boxes)
                    if (!points) return false
                    // A press alone picks the line under it; a loop picks the lines it holds.
                    return moved ? lassoed(points, loop) : strokeHit(points, from[0], from[1], reach + (ink.width * ink.move.scale) / 2)
                }
                const hit = host.inks().filter(picks)
                // A press alone picks the line under it, or else the Node; a loop picks the Nodes whose middle it holds.
                const under = moved || hit.length > 0 ? null : nodeAtPoint(boxes, from[0], from[1])
                const nodes = moved ? nodesInLoop(boxes, loop) : under === null ? [] : [under]
                // A Pen Line of a Node that goes with a picked Node moves with it, and is not held for itself.
                const carried = carriedBy(host.tree(), topNodes(host.tree(), nodes))
                const free = (ink: MapInk) => ink.node === null || !carried.has(ink.node)
                // Of the lines under a press, the one drawn last is on top.
                this.picked = new Set((moved ? hit : hit.slice(-1)).filter(free).map((ink) => ink.id))
                this.nodes = new Set(nodes)
            },
            cancel: () => (this.loop = null),
        }
    }

    /** The picked lines moved, scaled about their middle, or turned about it. */
    private transform(from: Point, kind: 'move' | 'scale' | 'turn'): Gesture {
        const host = this.host
        const centre = this.pickedCentre!
        const reach = (p: Point) => Math.hypot(p[0] - centre[0], p[1] - centre[1]) || 1
        const angle = (p: Point) => (Math.atan2(p[1] - centre[1], p[0] - centre[0]) * 180) / Math.PI
        const moves: Record<typeof kind, (to: Point) => Move> = {
            move: (to) => ({ dx: to[0] - from[0], dy: to[1] - from[1], scale: 1, turn: 0 }),
            scale: (to) => ({ dx: 0, dy: 0, scale: Math.max(0.1, Math.min(10, reach(to) / reach(from))), turn: 0 }),
            turn: (to) => ({ dx: 0, dy: 0, scale: 1, turn: angle(to) - angle(from) }),
        }
        return {
            move: (_at, event) => (this.live = moves[kind](host.toMap(event))),
            up: () => {
                const live = this.live
                this.live = null
                if (!live) return
                const boxes = host.boxes()
                // Each Node moved is left where it was dragged to: a hand-set place. The Nodes under it follow.
                const places = new Map<number, { x: number; y: number }>()
                for (const line of this.movedNodes) {
                    const box = boxes.get(line)
                    if (box && host.nameable(line, true)) places.set(line, { x: box.x + live.dx, y: box.y + live.dy })
                }
                const moves = new Map<string, Move>()
                const homes = new Map<string, number | null>()
                for (const ink of this.pickedInks()) {
                    const origin = inkOrigin(ink, boxes)
                    if (!origin) continue
                    const move = composeMove(ink.points, ink.move, live, [centre[0] - origin[0], centre[1] - origin[1]])
                    // With Nodes moved in the same step, the boxes a line would be read against are not yet where they will stand: it keeps its Node.
                    const home = places.size === 0 ? this.homeOf(shifted(movedPoints(ink.points, move), origin[0], origin[1]), boxes) : ink.node
                    if (home === ink.node) {
                        moves.set(ink.id, move)
                        continue
                    }
                    // Its points now count from its new Node's corner, or the map's origin.
                    const to = home === null ? { x: 0, y: 0 } : boxes.get(home)!
                    homes.set(ink.id, home)
                    moves.set(ink.id, rehomed(move, origin, [to.x, to.y]))
                }
                host.write((lines) => moveSelection(lines, { places, moves, homes }).changes)
            },
            cancel: () => (this.live = null),
        }
    }
}
