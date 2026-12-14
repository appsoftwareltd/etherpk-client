/**
 * The edits a [[Mind Map]] makes to its page's text, as changes for the document: a Node under
 * another, and a Node deleted with its branch. Pure: lines in, changes out, in offsets
 * of the text as it was. A Node is never moved in the outline from the map: dragged, it is put where
 * it is let go (`map-records.ts`), and the outline is rearranged in the page's own tab.
 */

import type { TextChange } from '../types'
import { fencedBlocks } from '../fenced-code'
import { parseImageLine } from '../image-line'
import { parseMediaLine } from '../media-line'
import { branchRange, contentColumn, firstChildIndentation, taskDone } from '../outliner'
import { withDisplayWidth } from '../view/augmentations/image-display-size'
import { readMapBlock } from './map-block'
import { firstBullet, recordKeysNaming, removeRecords } from './map-records'
import { isNode, nodeTree } from './node-tree'
import { namedBullets, ownIds } from './named-nodes'

/** The offset each line starts at, and the text's length. */
function offsets(lines: readonly string[]): { starts: number[]; length: number } {
    const starts: number[] = []
    let at = 0
    for (const line of lines) {
        starts.push(at)
        at += line.length + 1
    }
    return { starts, length: at - 1 }
}

/**
 * A new empty Node as the last child of the Node on line `node`: what Tab makes under a Node, and
 * Enter under its parent. Nothing where the line is not a Node (`isNode`).
 */
export function newNodeUnder(lines: readonly string[], node: number): { changes: TextChange[]; line: number } {
    if (!isNode(lines, node)) return { changes: [], line: node }
    const end = branchRange([...lines], node).end
    return insertLineAfter(lines, end, `${firstChildIndentation([...lines], node)}- `)
}

function insertLineAfter(lines: readonly string[], after: number, text: string): { changes: TextChange[]; line: number } {
    const { starts } = offsets(lines)
    const at = starts[after] + lines[after].length
    return { changes: [{ from: at, to: at, insert: `\n${text}` }], line: after + 1 }
}

/**
 * The Node on line `node` deleted, with every Node and line under it, and the records that named
 * them: their places, their Connectors and the Pen Lines drawn on them.
 */
export function deleteNode(lines: readonly string[], node: number): TextChange[] {
    return deleteNodes(lines, [node])
}

/** Each of `nodes`' branches as a run of lines, in page order, with the runs that touch made one. A Node inside another's branch adds none. */
function branchRuns(lines: readonly string[], nodes: readonly number[]): { from: number; to: number }[] {
    const runs: { from: number; to: number }[] = []
    for (const node of [...new Set(nodes)].sort((a, b) => a - b)) {
        const last = runs.at(-1)
        if (last && node <= last.to) continue
        const end = branchRange([...lines], node).end
        if (last && node === last.to + 1) last.to = end
        else runs.push({ from: node, to: end })
    }
    return runs
}

/**
 * The Nodes on lines `nodes` deleted as one step, each with its branch and the records that named
 * them, and with them the Pen Lines `inks`: what the lasso holds, taken off the map. A Node under
 * another of `nodes` goes with that one.
 *
 * A line of `nodes` that is not a Node is left as it is (`isNode`): its "branch" could be the page's
 * Mind Map Block, or its frontmatter.
 */
export function deleteNodes(lines: readonly string[], nodes: readonly number[], inks: readonly string[] = []): TextChange[] {
    const { starts, length } = offsets(lines)
    const tree = nodeTree([...lines])
    const runs = branchRuns(
        lines,
        nodes.filter((line) => tree.byLine.has(line)),
    )
    const going = (line: number) => runs.some((run) => line >= run.from && line <= run.to)
    const block = readMapBlock(lines)
    const named = namedBullets([...lines])
    const ids = new Set(lines.flatMap((line, i) => (going(i) ? ownIds(named, line, i) : [])))
    const keys = new Set([...(block && ids.size > 0 ? recordKeysNaming(block, ids) : []), ...inks.flatMap((id) => [`ink:${id}`, `move:${id}`, `stack:${id}`])])
    const records = block && keys.size > 0 ? removeRecords(lines, [...keys]) : []
    // The line break after a run goes with it; at the end of the text, the one before it.
    const gone = runs.map((run) => (run.to + 1 < lines.length ? { from: starts[run.from], to: starts[run.to + 1], insert: '' } : { from: Math.max(0, starts[run.from] - 1), to: length, insert: '' }))
    return [...gone, ...records]
}

/** The task on line `node` ticked, or unticked: its checkbox's mark written as the outline writes it. None when it is no task. */
export function toggleTask(lines: readonly string[], node: number): TextChange[] {
    const done = isNode(lines, node) ? taskDone(lines[node]) : undefined
    if (done === undefined) return []
    const at = offsets(lines).starts[node] + lines[node].indexOf('[') + 1
    return [{ from: at, to: at + 1, insert: done ? ' ' : 'x' }]
}

/**
 * A first, empty Node on a page with none: after the frontmatter and anything else on the page,
 * before a Mind Map Block. Its line in the text after.
 */
export function firstNode(lines: readonly string[]): { changes: TextChange[]; line: number } {
    const made = firstBullet(lines, '- ')
    return { changes: [made.change], line: made.line }
}

/** The lines `body` of a Node (0-based lines of the page) as text, without the indentation that puts them under it. */
export function bodyText(lines: readonly string[], body: readonly number[]): string {
    const filled = body.map((i) => lines[i]).filter((line) => line.trim() !== '')
    const indent = Math.min(...filled.map((line) => /^[ \t]*/.exec(line)![0].length))
    return body.map((i) => lines[i].slice(Number.isFinite(indent) ? indent : 0)).join('\n')
}

/**
 * Which ends of a Node's body are a picture or a recording's player, which stand as far from the
 * Node's edge as they do from its sides: `last` when the last of the lines `body` with anything on it
 * is one, and `first` when the first is a picture (a recording's line starts with its name, which is
 * words). A line of a code block is code, whatever it reads as.
 */
export function bodyMedia(lines: readonly string[], body: readonly number[]): { first: boolean; last: boolean } {
    const text = bodyText(lines, body).split('\n')
    const blocks = fencedBlocks(text)
    const filled = text.flatMap((line, index) => (line.trim() === '' ? [] : [index]))
    const code = (index: number) => blocks.some((block) => index >= block.start && index <= block.end)
    const [first, last] = [filled[0], filled.at(-1)]
    if (first === undefined || last === undefined) return { first: false, last: false }
    return {
        first: !code(first) && parseImageLine(text[first]) !== null,
        last: !code(last) && (parseImageLine(text[last]) !== null || parseMediaLine(text[last]) !== null),
    }
}

/**
 * References to files (`references`, each the markdown of one) added to the Node on line `node`: each
 * on a line of its own after the Node's last own line, at its content column, so a picture is drawn
 * as one and the Node's child Nodes stay under it.
 */
export function attachToNode(lines: readonly string[], node: number, references: readonly string[]): TextChange[] {
    if (references.length === 0) return []
    const own = nodeTree([...lines]).byLine.get(node)
    if (!own) return []
    const last = own.body.at(-1) ?? node
    const at = offsets(lines).starts[last] + lines[last].length
    const indent = ' '.repeat(contentColumn(lines[node]))
    return [{ from: at, to: at, insert: references.map((reference) => `\n${indent}${reference}`).join('') }]
}

/** The picture or the recording on line `line` drawn `width` px wide: the width written into its line, as the editor's resize handle writes it. None when the line is neither. */
export function pictureWidth(lines: readonly string[], line: number, width: number): TextChange[] {
    const picture = parseImageLine(lines[line]) ?? parseMediaLine(lines[line])
    if (!picture) return []
    const from = offsets(lines).starts[line] + picture.imageStart + 2
    return [{ from, to: from + picture.alt.length, insert: withDisplayWidth(picture.alt, Math.round(width)) }]
}
