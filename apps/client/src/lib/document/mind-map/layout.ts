/**
 * Where each [[Node]] of a [[Mind Map]] is drawn: a tidy tree growing to the right, for Nodes of any
 * size. A Node's children stand in a column to its right, top to bottom in the outline's order, and
 * the Node is centred against them. Siblings are {@link SIBLING_GAP} apart and a subtree never
 * overlaps its neighbour's.
 *
 * A Node with a hand-set position (a `place` record) stands where it was put, with its subtree laid
 * out from there, and takes no room in its parent's column. The first root is the map's centre at
 * the origin; the other roots stack below its tree unless placed. A folded Node's children are not
 * laid out.
 *
 * Pure: sizes in, positions out, in map units.
 */

import type { MapNode, NodeTree } from './node-tree'

/** The space between two siblings, and between a Node and its children's column. */
export const SIBLING_GAP = 24
export const LEVEL_GAP = 64
/** The space between one root's tree and the next root below it. */
export const ROOT_GAP = 48

/** The size a new Node is taken to have where one is put under the pointer: about an empty Node's. */
export const NEW_NODE = { w: 120, h: 40 }

/**
 * The size of an empty Node, at rest and typed in, in map units: a Node's least width (4.5rem) and
 * one row of words with the Node's room and border round it, at the editor's default text size. New
 * node centres a Node of this size on the middle of the View.
 */
export const EMPTY_NODE = { w: 72, h: 41 }

/**
 * The size of the centre Node while it is empty: taller than {@link EMPTY_NODE} by the room the
 * centre has round its words. The first Node of a map with none is its centre, and New node centres
 * a Node of this size then.
 */
export const EMPTY_CENTRE = { w: 72, h: 49 }

export interface Size {
    w: number
    h: number
    /**
     * The width before it was rounded to a whole unit, where a Node's drawing was measured. A box that
     * is to be as wide as that drawing takes this one (`restWidth` in the View): a browser that lays
     * words out in fractions of a pixel would otherwise make it up to half a unit wider than its words.
     */
    exactW?: number
}

export interface Box {
    x: number
    y: number
    w: number
    h: number
}

export interface LayoutInput {
    tree: NodeTree
    /** Each Node's drawn size, by its line. A Node with none takes 160 by 40. */
    sizes: ReadonlyMap<number, Size>
    /** Hand-set positions of a Node's top left corner, by its line. */
    placed?: ReadonlyMap<number, { x: number; y: number }>
    /** Lines of folded Nodes. */
    folded?: ReadonlySet<number>
}

const DEFAULT_SIZE: Size = { w: 160, h: 40 }

/** Each laid-out Node's box, by its line. A folded Node's hidden descendants have none. */
export function layoutMap({ tree, sizes, placed = new Map(), folded = new Set() }: LayoutInput): Map<number, Box> {
    const boxes = new Map<number, Box>()
    const size = (node: MapNode) => sizes.get(node.line) ?? DEFAULT_SIZE
    const shown = (node: MapNode) => (folded.has(node.line) ? [] : node.children)
    const flowing = (node: MapNode) => shown(node).filter((child) => !placed.has(child.line))
    /** The height of `node`'s subtree in its parent's column. */
    const heights = new Map<number, number>()
    const height = (node: MapNode): number => {
        const known = heights.get(node.line)
        if (known !== undefined) return known
        const kids = flowing(node)
        const column = kids.reduce((sum, kid) => sum + height(kid), 0) + Math.max(0, kids.length - 1) * SIBLING_GAP
        const result = Math.max(size(node).h, column)
        heights.set(node.line, result)
        return result
    }
    /** Lay `node`'s subtree out with the top of its band at `top` and the Node's left edge at `left`. */
    const place = (node: MapNode, left: number, top: number): void => {
        const own = size(node)
        const band = height(node)
        boxes.set(node.line, { x: left, y: top + (band - own.h) / 2, w: own.w, h: own.h })
        const kids = flowing(node)
        const column = kids.reduce((sum, kid) => sum + height(kid), 0) + Math.max(0, kids.length - 1) * SIBLING_GAP
        let y = top + (band - column) / 2
        const x = left + own.w + LEVEL_GAP
        for (const kid of kids) {
            place(kid, x, y)
            y += height(kid) + SIBLING_GAP
        }
        for (const kid of shown(node)) if (placed.has(kid.line)) placeAt(kid)
    }
    /** A hand-placed Node: its subtree laid out from where it was put. */
    const placeAt = (node: MapNode): void => {
        const at = placed.get(node.line)!
        const band = height(node)
        place(node, at.x, at.y - (band - size(node).h) / 2)
    }
    let top = 0
    tree.roots.forEach((root, i) => {
        if (placed.has(root.line)) return placeAt(root)
        const band = height(root)
        // The first root's own box is centred on the origin's line; the others stack below.
        const start = i === 0 ? -band / 2 : top
        place(root, 0, start)
        top = start + band + ROOT_GAP
    })
    return boxes
}

/**
 * `boxes` with the Node on line `root` and every laid-out Node under it moved by `dx`, `dy`: a
 * branch following the pointer that drags it.
 */
export function offsetSubtree(tree: NodeTree, boxes: ReadonlyMap<number, Box>, root: number, dx: number, dy: number): Map<number, Box> {
    const out = new Map(boxes)
    const walk = (node: MapNode | undefined): void => {
        const box = node && boxes.get(node.line)
        if (!node || !box) return
        out.set(node.line, { ...box, x: box.x + dx, y: box.y + dy })
        node.children.forEach(walk)
    }
    walk(tree.byLine.get(root))
    return out
}
