/**
 * The [[Branch Line]]s of a [[Mind Map]]: the tree's own lines, from a Node to each child. A smooth
 * S that leaves and arrives square to the side it joins. Pure: boxes in, SVG paths out.
 */

import type { Box } from './layout'
import type { MapNode, NodeTree } from './node-tree'

const r = (n: number) => Math.round(n * 10) / 10

/**
 * The path from `parent` to `child`, between the sides that face each other. A child to the right,
 * where the layout puts one, leaves the parent's right edge and arrives at its own left edge. One
 * put by hand to the left mirrors that, and one put above or below, where the two overlap across,
 * runs from the parent's bottom or top to the child's top or bottom.
 */
export function branchLinePath(parent: Box, child: Box): string {
    const right = child.x >= parent.x + parent.w
    const left = child.x + child.w <= parent.x
    if (right || left) {
        const x1 = right ? parent.x + parent.w : parent.x
        const x2 = right ? child.x : child.x + child.w
        const y1 = parent.y + parent.h / 2
        const y2 = child.y + child.h / 2
        const mid = (x1 + x2) / 2
        return `M${r(x1)} ${r(y1)}C${r(mid)} ${r(y1)} ${r(mid)} ${r(y2)} ${r(x2)} ${r(y2)}`
    }
    const below = child.y >= parent.y
    const x1 = parent.x + parent.w / 2
    const x2 = child.x + child.w / 2
    const y1 = below ? parent.y + parent.h : parent.y
    const y2 = below ? child.y : child.y + child.h
    const mid = (y1 + y2) / 2
    return `M${r(x1)} ${r(y1)}C${r(x1)} ${r(mid)} ${r(x2)} ${r(mid)} ${r(x2)} ${r(y2)}`
}

/** A Branch Line as drawn: `key` is the child's line and `from` its parent's. */
export interface BranchLine {
    key: number
    from: number
    d: string
}

/** Every Branch Line drawn: one for each laid-out child, keyed by the child's line. */
export function branchLinePaths(tree: NodeTree, boxes: ReadonlyMap<number, Box>): BranchLine[] {
    const out: BranchLine[] = []
    const walk = (node: MapNode) => {
        const box = boxes.get(node.line)
        if (!box) return
        for (const child of node.children) {
            const to = boxes.get(child.line)
            if (!to) continue
            out.push({ key: child.line, from: node.line, d: branchLinePath(box, to) })
            walk(child)
        }
    }
    for (const root of tree.roots) walk(root)
    return out
}
