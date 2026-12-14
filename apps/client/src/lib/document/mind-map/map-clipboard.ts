/**
 * Copy, paste and duplicate on a [[Mind Map]] (ADR 0238), as text and as changes to the page's text.
 * A [[Node]] is copied as its branch of the outline: the same text a person would copy from the
 * page's own tab, so it pastes into a document, another map or another app. Its written ids are left
 * out, so a copy pasted beside it never carries the id of the Node it was made from. Text pasted on
 * a map becomes Nodes: under the selected Node, or on the canvas. Pasted on a map, or duplicated, a
 * copy also takes its Nodes' colours, the Pen Lines on them and the Connectors between them
 * (`map-carried.ts`), written under ids of the copy's own.
 *
 * Pure: lines in, text or changes out, in offsets of the text as it was. The one thing read from
 * outside is the last copy kept in memory (`carriedFor`).
 */

import { fencedBlocks, fenceLineInfo } from '../fenced-code'
import { normaliseIndentUnit, outlineLines } from '../indent-unit'
import { branchRange, firstChildIndentation, isBulletLine, lineIndent, opaqueLineFlags } from '../outliner'
import { frontmatterLineOffset } from '../reveal'
import type { TextChange } from '../types'
import { findMapBlocks, MAP_FENCE, type MapRecord, readMapBlock } from './map-block'
import { CARRIED_LIMITS, carriedText, type ClipboardRoute, type CopyIds, copyNamer, recordsOf, rememberedCarried, type Taken, takenFrom, takenWith } from './map-carried'
import { firstBulletWith, markChanges, recordsChanges } from './map-records'
import { namedBullets } from './named-nodes'
import { nodeTree } from './node-tree'
import { newWrittenId, withoutWrittenId } from './written-id'

/** The offset each line starts at. */
function starts(lines: readonly string[]): number[] {
    const out: number[] = []
    let at = 0
    for (const line of lines) {
        out.push(at)
        at += line.length + 1
    }
    return out
}

/** `lines` with the written ids taken off their bullets' first lines, outside code. */
function withoutIds(lines: string[]): string[] {
    const opaque = opaqueLineFlags(lines, fencedBlocks(lines))
    return lines.map((line, i) => (!opaque[i] && isBulletLine(line) ? withoutWrittenId(line) : line))
}

/** Of `nodes` (by line), those with none of the others above them, in page order: each stands for its whole branch. */
function tops(lines: readonly string[], nodes: readonly number[]): number[] {
    const out: number[] = []
    let covered = -1
    for (const node of [...new Set(nodes)].sort((a, b) => a - b)) {
        if (node <= covered) continue
        out.push(node)
        covered = branchRange([...lines], node).end
    }
    return out
}

/** The branch of the Node on line `node`, as lines with its own indentation taken off and no written id. */
function branchLines(lines: readonly string[], node: number): string[] {
    const { end } = branchRange([...lines], node)
    const indent = lineIndent(lines[node])
    return withoutIds(lines.slice(node, end + 1).map((line) => line.slice(Math.min(indent, lineIndent(line)))))
}

/** The lines of the page each of `nodes`' branches runs over, in page order. */
function spansOf(lines: readonly string[], nodes: readonly number[]): { from: number; to: number }[] {
    return nodes.map((node) => ({ from: node, to: branchRange([...lines], node).end }))
}

/**
 * A copy of the Nodes on `nodes`: its `text`, each Node with everything under it as outline text (a
 * Node under another of them once, and empty when there is none), and what it
 * `carried` beside the text for a paste on a map (`carriedText`), empty when the Nodes have no
 * colour, no Pen Line and no Connector between them.
 */
export function copyNodes(lines: readonly string[], nodes: readonly number[]): { text: string; carried: string } {
    const held = tops(lines, nodes)
    const copy = held.flatMap((node) => branchLines(lines, node))
    return { text: copy.join('\n'), carried: carriedText(copy, takenWith(lines, spansOf(lines, held))) }
}

/**
 * Text put on a map as the lines of an outline, its top bullets at column 0: its frontmatter and any
 * [[Mind Map Block]] left out, its bullets on the Indent Unit grid with no written id, and every
 * line that is in no bullet made one, so words with no bullets paste as a Node to each line. Empty
 * when the text holds nothing to make a Node of.
 */
export function pastedOutline(text: string): string[] {
    return withoutIds(outlineWithIds(text))
}

/**
 * `lines` with every [[Mind Map Block]] left out, and every opening line of one that nothing closes.
 * A map's block is that map's: its records name ids the pasted Nodes will not carry, and a page's
 * block is written by the map alone (`map-records.ts`). Taking a block out can leave the fences round
 * it as a block of their own, so blocks are taken until none is found. A bullet whose words are the
 * opening line stays: it is a Node with those words, and opens no block.
 */
function withoutMapBlocks(lines: readonly string[]): string[] {
    const out = [...lines]
    for (let blocks = findMapBlocks(out); blocks.length > 0; blocks = findMapBlocks(out)) {
        for (const block of blocks.reverse()) out.splice(block.start, block.end - block.start + 1)
    }
    return out.filter((line) => !opensMapBlock(line))
}

/** Whether `line` is the opening line of a Mind Map Block, at any column: not a bullet with those words. */
function opensMapBlock(line: string): boolean {
    const fence = fenceLineInfo(line)
    return fence !== null && !fence.bullet && fence.info === MAP_FENCE
}

/** {@link pastedOutline} with the written ids left on its bullets: how what a copy carried names its Nodes. */
function outlineWithIds(text: string): string[] {
    let lines = text.replace(/\r\n?/g, '\n').split('\n')
    lines = withoutMapBlocks(lines.slice(frontmatterLineOffset(lines.join('\n'))))
    lines = normaliseIndentUnit(lines.join('\n')).split('\n')
    const blocks = fencedBlocks(lines)
    const outline = outlineLines(lines, blocks)
    const opener = new Map(blocks.map((block) => [block.start, block]))
    const out: string[] = []
    for (let i = 0; i < lines.length; i++) {
        if ((outline[i]?.owner ?? -1) >= 0) {
            out.push(lines[i])
            continue
        }
        const code = opener.get(i)
        if (code) {
            // A code block in no bullet is a Node that holds it: its opener the bullet's own line.
            const indent = lineIndent(lines[i])
            out.push(`- ${lines[i].trimStart()}`, ...lines.slice(i + 1, code.end + 1).map((line) => `  ${line.slice(Math.min(indent, lineIndent(line)))}`))
            i = code.end
        } else if (lines[i].trim() !== '') out.push(`- ${lines[i].trim()}`)
    }
    while (out.length > 0 && out[out.length - 1].trim() === '') out.pop()
    // Nothing above writes an opening line, and this holds whatever the steps above become.
    if (out.some(opensMapBlock)) throw new Error('mind map: a pasted outline holds the opening line of a Mind Map Block')
    return out
}

/**
 * What the clipboard's `carried` holds for `outline`, the outline being pasted ({@link pastedOutline}).
 * Nothing when `carried` was not copied with that outline's text, or is longer than a copy made on a
 * map could be.
 */
export function readCarried(carried: string, outline: readonly string[]): Taken[] {
    if (carried === '' || carried.length > CARRIED_LIMITS.chars || outline.length === 0) return []
    const withIds = outlineWithIds(carried)
    return takenFrom(carried, withIds, withoutIds(withIds), outline)
}

/**
 * What a paste of `outline` made by `route` takes with it: what the clipboard brought beside the text
 * (`fromClipboard`), or else what the last copy made on a map carried where the clipboard could not
 * have brought it (`rememberedCarried`), each only when it was copied with this outline's text.
 */
export function carriedFor(outline: readonly string[], fromClipboard: string, route: ClipboardRoute): Taken[] {
    const brought = readCarried(fromClipboard, outline)
    return brought.length > 0 ? brought : readCarried(rememberedCarried(route), outline)
}

/** New ids for a copy that lands on the page `lines`: none an id of its bullets or of its records, nor one given before. */
function freshIds(lines: readonly string[], random: () => number): CopyIds {
    const taken = new Set([...namedBullets([...lines]).keys(), ...(readMapBlock(lines)?.records.values() ?? [])].map((each) => (typeof each === 'string' ? each : each.id)))
    const fresh = () => {
        const id = newWrittenId(taken, random)
        taken.add(id)
        return id
    }
    return { node: fresh, record: fresh }
}

/** The lines of `outline` that are its top bullets, as indexes into it. */
function topBullets(outline: readonly string[]): number[] {
    const blocks = fencedBlocks([...outline])
    const opaque = opaqueLineFlags([...outline], blocks)
    const openers = new Set(blocks.map((block) => block.start))
    return outline.flatMap((line, i) => (lineIndent(line) === 0 && isBulletLine(line) && (!opaque[i] || openers.has(i)) ? [i] : []))
}

/**
 * `outline` (see {@link pastedOutline}) written as the last Nodes under the Node on line `under`,
 * with what the copy took with it (`taken`) written under ids of the pasted Nodes' own. A page that
 * gets its first record is marked as a Mind Map. `made` are the lines of its top Nodes in the text after.
 */
export function pasteUnder(lines: readonly string[], under: number, outline: readonly string[], taken: readonly Taken[] = [], random: () => number = Math.random): { changes: TextChange[]; made: number[] } {
    if (outline.length === 0) return { changes: [], made: [] }
    const end = branchRange([...lines], under).end
    const indent = firstChildIndentation([...lines], under)
    const at = starts(lines)[end] + lines[end].length
    const written = [...outline]
    const ids = freshIds(lines, random)
    const records = recordsOf(taken, copyNamer(written, ids.node), ids.record)
    const mark = records.length > 0 ? markChanges(lines) : { changes: [], shift: 0 }
    const text = written.map((line) => (line === '' ? '' : indent + line)).join('\n')
    return { changes: [...mark.changes, { from: at, to: at, insert: `\n${text}` }, ...recordsChanges(lines, { write: records })], made: topBullets(outline).map((i) => end + 1 + mark.shift + i) }
}

/**
 * `outline` written as new Nodes on the canvas: new top-level blocks at the end of the page's
 * outline, the first put by hand with its top left corner at `at` (map units) and each one after it
 * `gap` further down. A Node that can carry no id is left where the layout puts it. What the copy
 * took with it (`taken`) is written under the pasted Nodes' ids. `made` are the lines of the new top
 * Nodes in the text after.
 */
export function pasteOnCanvas(lines: readonly string[], outline: readonly string[], at: { x: number; y: number }, gap: number, taken: readonly Taken[] = [], random: () => number = Math.random): { changes: TextChange[]; made: number[] } {
    if (outline.length === 0) return { changes: [], made: [] }
    const written = [...outline]
    const ids = freshIds(lines, random)
    const name = copyNamer(written, ids.node)
    const records: MapRecord[] = []
    topBullets(outline).forEach((i, n) => {
        const id = name(i)
        if (id !== null) records.push({ kind: 'place', id, v: 0, px: Math.round(at.x), py: Math.round(at.y + n * gap) })
    })
    records.push(...recordsOf(taken, name, ids.record))
    const mark = markChanges(lines)
    const root = nodeTree([...lines]).roots.at(-1)
    const text = written.join('\n')
    if (!root) {
        const first = firstBulletWith(lines, text, records)
        return { changes: [...mark.changes, ...first.changes], made: topBullets(outline).map((i) => first.line + mark.shift + i) }
    }
    const write = recordsChanges(lines, { write: records })
    const end = branchRange([...lines], root.line).end
    const after = starts(lines)[end] + lines[end].length
    return { changes: [...mark.changes, { from: after, to: after, insert: `\n${text}` }, ...write], made: topBullets(outline).map((i) => end + 1 + mark.shift + i) }
}

/**
 * A copy of each Node of `nodes` (by line) with everything under it, written after it as the next
 * Node at its depth. A copy of a Node at the top of the outline is put by hand at the place `placeOf`
 * gives for it (its top left corner, in map units), since nothing joins it to the map. The copies
 * take what a copy pasted takes (`takenWith`): the colour of each Node, the Pen Lines on them and
 * the Connectors between them, the Connectors between two Nodes duplicated together among them.
 * `made` are the copies' lines in the text after, in page order.
 */
export function duplicateNodes(lines: readonly string[], nodes: readonly number[], placeOf: (line: number) => { x: number; y: number } | null, random: () => number = Math.random): { changes: TextChange[]; made: number[] } {
    const from = starts(lines)
    const held = tops(lines, nodes)
    if (held.length === 0) return { changes: [], made: [] }
    const copies = held.map((node) => branchLines(lines, node))
    // The copies' lines one after the other, as `takenWith` counts them: each record names a Node by its line there.
    const written = copies.flat()
    const ids = freshIds(lines, random)
    const name = copyNamer(written, ids.node)
    const records: MapRecord[] = []
    const changes: TextChange[] = []
    const made: number[] = []
    let first = 0
    held.forEach((node, n) => {
        const place = lineIndent(lines[node]) === 0 ? placeOf(node) : null
        const id = place ? name(first) : null
        if (place && id !== null) records.push({ kind: 'place', id, v: 0, px: Math.round(place.x), py: Math.round(place.y) })
        first += copies[n].length
    })
    records.push(...recordsOf(takenWith(lines, spansOf(lines, held)), name, ids.record))
    first = 0
    held.forEach((node, n) => {
        const { end } = branchRange([...lines], node)
        const copy = written.slice(first, first + copies[n].length)
        const indent = /^[ \t]*/.exec(lines[node])![0]
        const at = from[end] + lines[end].length
        changes.push({ from: at, to: at, insert: `\n${copy.map((line) => (line === '' ? '' : indent + line)).join('\n')}` })
        made.push(end + 1 + first)
        first += copy.length
    })
    const mark = records.length > 0 ? markChanges(lines) : { changes: [], shift: 0 }
    return { changes: [...mark.changes, ...changes, ...recordsChanges(lines, { write: records })], made: made.map((line) => line + mark.shift) }
}
