/**
 * A [[Mind Map]]'s tree, read from its page's outline (ADR 0238): each bullet is a [[Node]], its
 * first line the title and the other lines of its block (a picture, a player, a paragraph, code)
 * its body, and the bullets nested under it its child Nodes. The top-level bullets are the map's
 * roots: the first is drawn as the map's centre, the others as loose Nodes. Prose, headings and the
 * [[Mind Map Block]] outside every bullet are no Nodes: they stay in the page and its outline.
 *
 * Pure over the page's lines, read with the same outline walk the editor uses (`indent-unit.ts`), so
 * the map and the editor never disagree on what is under what.
 */

import { fencedBlocks } from '../fenced-code'
import { outlineLines } from '../indent-unit'
import { formOneOpeners, isBulletLine, opaqueLineFlags } from '../outliner'
import { namedBullets, ownId } from './named-nodes'

export interface MapNode {
    /** The bullet's 0-based line: what a Node is known by while the text stands still. */
    line: number
    /** Its written id: the one new records name it by. Null when it has none, or carries only a copy of another bullet's. */
    id: string | null
    depth: number
    /** The 0-based lines of its body, after its own line, in order. */
    body: number[]
    children: MapNode[]
    parent: MapNode | null
}

export interface NodeTree {
    roots: MapNode[]
    /** Every Node, in page order. */
    nodes: MapNode[]
    /** Each Node by its line. */
    byLine: Map<number, MapNode>
}

/** The Nodes of the page whose lines are `lines`. */
export function nodeTree(lines: string[]): NodeTree {
    const blocks = fencedBlocks(lines)
    const outline = outlineLines(lines, blocks)
    const opaque = opaqueLineFlags(lines, blocks)
    const openers = formOneOpeners(lines, blocks)
    const named = namedBullets(lines)
    const roots: MapNode[] = []
    const nodes: MapNode[] = []
    const byLine = new Map<number, MapNode>()
    /** The open Node at each depth. */
    const open: MapNode[] = []
    for (let i = 0; i < lines.length; i++) {
        const { owner, depth } = outline[i] ?? { owner: -1, depth: 0 }
        if (owner === i && isNodeLine(lines[i], opaque[i], openers.has(i))) {
            open.length = depth
            const parent = depth > 0 ? (open[depth - 1] ?? null) : null
            const node: MapNode = { line: i, id: ownId(named, lines[i], i), depth, body: [], children: [], parent }
            ;(parent ? parent.children : roots).push(node)
            open[depth] = node
            nodes.push(node)
            byLine.set(i, node)
            continue
        }
        const holder = owner >= 0 ? byLine.get(owner) : undefined
        if (holder) holder.body.push(i)
    }
    return { roots, nodes, byLine }
}

/**
 * Whether line `line` of the page is a Node. A line number the map holds can go stale (a Node that
 * went while a press was on its way), and what stands on it then may be frontmatter, a blank line or
 * a line of the Mind Map Block: every edit that takes a Node's line asks here first, so none of them
 * acts on such a line.
 */
export function isNode(lines: readonly string[], line: number): boolean {
    return nodeTree([...lines]).byLine.has(line)
}

/** How a Node is drawn when it has no colour of its own: the centre filled dark, a main Node grey, a leaf outlined. */
export type NodeKind = 'centre' | 'main' | 'leaf'

/**
 * How the Node `node` is drawn, in a tree whose centre is `centre` (its first top Node). The Nodes
 * next to the centre are main Nodes, and so is every other top Node, which starts a tree of its own.
 * Every Node under a main Node is a leaf, so a Node never looks the same as the Node it is under.
 */
export function nodeKind(node: MapNode, centre: MapNode | undefined): NodeKind {
    if (node === centre) return 'centre'
    return node.parent === null || node.parent === centre ? 'main' : 'leaf'
}

/** Whether a line the outline walk reads as a bullet is a Node: not code or frontmatter, unless it opens a fence. */
function isNodeLine(line: string, opaque: boolean, opensFence: boolean): boolean {
    return isBulletLine(line) && (!opaque || opensFence)
}
