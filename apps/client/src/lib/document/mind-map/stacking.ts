/**
 * The stacking order of a [[Mind Map]]'s [[Node]]s and [[Pen Line]]s: what is drawn over what where
 * they overlap. Each has a `z`, zero unless a `stack` record of the [[Mind Map Block]] gives it one.
 * A higher `z` is in front. Within one `z` a Pen Line is drawn over a Node, and each kind keeps the
 * page's own order, so a map with no `stack` record draws as it always did.
 *
 * A [[Branch Line]] and a [[Connector]] have no record of their own: each goes with the Nodes it
 * joins, at the `z` of the one nearer the front ({@link lineDepth}), just under the Nodes of that
 * `z`. So a Node brought to the front takes its lines over whatever it now covers, and with no
 * record the lines are under everything, as they always were.
 *
 * Pure, over what the block reads as.
 */

import { MAX_Z, type MapBlock } from './map-block'

/** The `z` the record `stack:<id>` gives, or zero. */
export function stackOf(block: MapBlock | null, id: string): number {
    const record = block?.records.get(`stack:${id}`)
    return record?.kind === 'stack' ? record.z : 0
}

/**
 * The `z` that puts something in front of everything whose `z` is in `others`, or behind it all: one
 * past the furthest, and never zero, so it is in front of, or behind, everything that has no record
 * too. Null when it would pass {@link MAX_Z}.
 */
export function zPast(others: Iterable<number>, to: 'front' | 'back'): number | null {
    const all = [0, ...others]
    const z = to === 'front' ? Math.max(...all) + 1 : Math.min(...all) - 1
    return Math.abs(z) <= MAX_Z ? z : null
}

/**
 * The Node drawn on top at a point of the map, by its line, or null where no Node is: of the Nodes
 * whose box holds the point, the one furthest forward, and of several as far forward the one drawn
 * last, which is the last in `boxes`. `z` gives a Node's place in the stack by its line.
 */
export function nodeOnTop(boxes: Iterable<[number, { x: number; y: number; w: number; h: number }]>, z: (line: number) => number, x: number, y: number): number | null {
    let top: number | null = null
    for (const [line, box] of boxes) {
        if (x < box.x || x > box.x + box.w || y < box.y || y > box.y + box.h) continue
        if (top === null || z(line) >= z(top)) top = line
    }
    return top
}

/** What is drawn in the stack: a Branch Line or a Connector (`line`), a Node, or a Pen Line (`ink`). */
export type StackKind = 'line' | 'node' | 'ink'

const KIND_LAYER: Record<StackKind, number> = { line: 0, node: 1, ink: 2 }

/**
 * Where something of `z` is drawn among the layers of the map, as a CSS `z-index`: three layers to
 * each `z`, the Branch Lines and Connectors under the Nodes, and the Nodes under the Pen Lines.
 */
export function layerOf(z: number, kind: StackKind): number {
    return z * 3 + KIND_LAYER[kind]
}

/**
 * The `z` a Branch Line or a Connector is drawn at, from the `z` of the two Nodes it joins: that of
 * the Node nearer the front. The line is then under that Node, whose box covers its end, and over
 * everything the Node is in front of. Sent to the back, a Node leaves a line to a Node in front of
 * it where that Node keeps it.
 */
export function lineDepth(from: number, to: number): number {
    return Math.max(from, to)
}

/** `items` gathered by the `z` each is drawn at, from the furthest back, each group in the order given. */
export function byDepth<T>(items: readonly T[], z: (item: T) => number): { z: number; items: T[] }[] {
    const groups = new Map<number, T[]>()
    for (const item of items) {
        const at = z(item)
        if (!groups.has(at)) groups.set(at, [])
        groups.get(at)!.push(item)
    }
    return [...groups].sort(([a], [b]) => a - b).map(([depth, each]) => ({ z: depth, items: each }))
}
