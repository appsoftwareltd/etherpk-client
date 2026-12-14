/**
 * The [[Node]]s a lasso holds on a [[Mind Map]]: which it picks, which of them a move or a delete
 * acts on, and which Nodes go with those. A Node under a picked Node goes where that one goes, so
 * only the picked Nodes with no picked Node above them are moved or deleted themselves. Pure.
 */

import type { Box } from './layout'
import type { NodeTree } from './node-tree'
import { pointInPolygon } from './pen-lines'

/** The lines of the Nodes whose middle is inside the loop through `polygon`, a list of x, y, in page order. */
export function nodesInLoop(boxes: ReadonlyMap<number, Box>, polygon: readonly number[]): number[] {
    if (polygon.length < 6) return []
    return [...boxes].filter(([, box]) => pointInPolygon(box.x + box.w / 2, box.y + box.h / 2, polygon)).map(([line]) => line).sort((a, b) => a - b)
}

/** The Node drawn at a point of the map, by its line: the last drawn, which is on top. */
export function nodeAtPoint(boxes: ReadonlyMap<number, Box>, x: number, y: number): number | null {
    let found: number | null = null
    for (const [line, box] of boxes) if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) found = line
    return found
}

/** Of the picked Nodes on `lines`, those with no picked Node above them, in page order. */
export function topNodes(tree: NodeTree, lines: Iterable<number>): number[] {
    const picked = new Set(lines)
    const tops: number[] = []
    for (const line of picked) {
        const node = tree.byLine.get(line)
        if (!node) continue
        let above = node.parent
        while (above && !picked.has(above.line)) above = above.parent
        if (!above) tops.push(line)
    }
    return tops.sort((a, b) => a - b)
}

/** The lines of the Nodes on `tops` and of every Node under them: what moves or goes with them. */
export function carriedBy(tree: NodeTree, tops: Iterable<number>): Set<number> {
    const out = new Set<number>()
    const walk = (line: number) => {
        const node = tree.byLine.get(line)
        if (!node || out.has(line)) return
        out.add(line)
        for (const child of node.children) walk(child.line)
    }
    for (const line of tops) walk(line)
    return out
}
