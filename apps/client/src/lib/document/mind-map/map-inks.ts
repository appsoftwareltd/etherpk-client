/**
 * The [[Pen Line]]s of a [[Mind Map]] as they are drawn (ADR 0239): each `ink` record of the [[Mind
 * Map Block]] with its `move`, the [[Node]] it belongs to found by its written id, and its SVG path in
 * its own frame. A line whose Node is no longer on the page is not drawn: it is counted, so the map
 * can say so and offer to remove it. Pure, over what the block reads as.
 */

import { strokeShape } from '../pen/pen-geometry'
import type { Box } from './layout'
import type { InkRecord, MapBlock } from './map-block'
import { nodeLine } from './named-nodes'
import { stackOf } from './stacking'
import { applyMatrix, centreOf, type Matrix, matrixOf, type Move, NO_MOVE, parseNumbers, shifted } from './pen-lines'

export interface MapInk {
    id: string
    tool: 'pen' | 'highlighter'
    colour: string
    width: number
    /** Its points as written, x and y in turn, from its Node's corner or the map's origin. */
    points: number[]
    pressures: number[] | null
    move: Move
    /** The line of the Node it belongs to, or null for one on the canvas. */
    node: number | null
    /** Where it stands among what it overlaps (`stack` record): zero without one. */
    z: number
    /** Its path in its own frame, before its move: an outline to fill when its width follows pressure, else a line to stroke. */
    path: string
    filled: boolean
    /** Its move as a matrix. */
    matrix: Matrix
}

/** One `ink` record as it is drawn, on the Node on line `node`, or null when it holds no line to draw. */
function readInk(block: MapBlock, record: InkRecord, node: number | null): MapInk | null {
    const points = parseNumbers(record.d)
    if (points.length < 2) return null
    const read = parseNumbers(record.p)
    const pressures = record.tool === 'pen' && read.length === points.length / 2 ? read : null
    const held = block.records.get(`move:${record.id}`)
    const move: Move = held?.kind === 'move' ? { dx: held.dx, dy: held.dy, scale: held.scale, turn: held.turn } : NO_MOVE
    const shape = strokeShape(points, pressures, record.width)
    return {
        id: record.id,
        tool: record.tool,
        colour: record.colour,
        width: record.width,
        points,
        pressures,
        move,
        node,
        z: stackOf(block, record.id),
        path: shape.d,
        filled: shape.filled,
        matrix: matrixOf(move, centreOf(points)),
    }
}

/** The Pen Lines to draw, from the one furthest back to the one in front (the block's order within one `z`), and the ids of those whose Node is gone. */
export function readInks(block: MapBlock | null, named: ReadonlyMap<string, readonly number[]>): { inks: MapInk[]; lost: string[] } {
    const inks: MapInk[] = []
    const lost: string[] = []
    for (const record of block?.records.values() ?? []) {
        if (record.kind !== 'ink') continue
        const node = record.node === undefined ? null : nodeLine(named, record.node)
        if (record.node !== undefined && node === null) lost.push(record.id)
        else {
            const ink = readInk(block!, record, node)
            if (ink) inks.push(ink)
        }
    }
    // A stable sort: lines of one `z` keep the block's order, the one drawn last on top.
    return { inks: inks.sort((a, b) => a.z - b.z), lost }
}

/** Where `ink`'s frame starts on the map: its Node's top left corner, the origin for one on the canvas, or null while its Node is folded away. */
export function inkOrigin(ink: MapInk, boxes: ReadonlyMap<number, Box>): [number, number] | null {
    if (ink.node === null) return [0, 0]
    const box = boxes.get(ink.node)
    return box ? [box.x, box.y] : null
}

/** `ink`'s points where they stand on the map, after its move, or null while its Node is folded away. */
export function inkOnMap(ink: MapInk, boxes: ReadonlyMap<number, Box>): number[] | null {
    const origin = inkOrigin(ink, boxes)
    return origin ? shifted(applyMatrix(ink.points, ink.matrix), origin[0], origin[1]) : null
}
