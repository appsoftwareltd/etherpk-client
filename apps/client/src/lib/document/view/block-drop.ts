/**
 * Where a dragged Block can land, read from the row under the pointer (Editor Content Rules →
 * Dragging a Block), as Logseq offers it:
 *
 * - **The top half of a bullet's row**: before that bullet, at its depth.
 * - **The bottom half**: under the bullet's own lines, at one of several depths. When the bullet's
 *   children are showing, only as its first child. Otherwise as its child, as its next sibling, and as
 *   the next sibling of each ancestor whose branch ends with this row, so a drop at the foot of a
 *   nested list can climb out of it. The pointer's horizontal position picks among them.
 *
 * `dropChoices` is pure over lines; `planDrop` reads the editor's state. The gesture
 * (`augmentations/block-drag.ts`) measures the rows, gives the pointer's depth, and draws the line.
 */

import type { EditorState, Transaction } from '@codemirror/state'

import { type BranchSlot, slotAllowed } from '../branch-move'
import { fencedBlocks, type FencedBlockRange } from '../fenced-code'
import { blockBodyEnd, branchRange, contentColumn, lineIndent, parentIndex } from '../outliner'
import { analysisFor } from './analysis/editor-analysis'
import { isFoldedBullet } from './augmentations/outline-folds'
import { moveBlocksTransaction } from './block-drag-move'
import { selectedBranches } from './block-select'
import { lineShownIn, showsPartOfDocument } from './shown-range'

export interface DropChoice {
    slot: BranchSlot
    /** The column the dropped Block's bullet starts at. */
    indent: number
    /**
     * The bullet whose dot the drop line lines up under: the slot's own depth, or `child` one level
     * deeper than it.
     */
    ref: number
    child: boolean
    /** The 0-based line the drop line is drawn under, or above when `above`. */
    line: number
    above: boolean
}

/**
 * The places a Block can land from the row of bullet `row` (0-based), the pointer in its `half`,
 * deepest first. `childrenShown` says whether the bullet's children are on screen (not folded).
 */
export function dropChoices(lines: string[], row: number, half: 'top' | 'bottom', childrenShown: boolean, blocks: FencedBlockRange[] = fencedBlocks(lines)): DropChoice[] {
    if (half === 'top') return [{ slot: { before: row }, indent: lineIndent(lines[row]), ref: row, child: false, line: row, above: true }]
    const own = blockBodyEnd(lines, row, blocks)
    const branchEnd = branchRange(lines, row, blocks).end
    const hasChildren = branchEnd > own
    if (hasChildren && childrenShown) return [{ slot: { firstChildOf: row }, indent: lineIndent(lines[own + 1]), ref: row, child: true, line: own, above: false }]
    const under = hasChildren ? own : branchEnd
    const choices: DropChoice[] = []
    if (!hasChildren) choices.push({ slot: { firstChildOf: row }, indent: contentColumn(lines[row]), ref: row, child: true, line: under, above: false })
    choices.push({ slot: { after: row }, indent: lineIndent(lines[row]), ref: row, child: false, line: under, above: false })
    // Climb out: an ancestor whose branch ends where this row's does takes the drop as its next sibling.
    let child = row
    for (let parent = parentIndex(lines, child, blocks); parent !== null; parent = parentIndex(lines, child, blocks)) {
        if (branchRange(lines, parent, blocks).end !== branchEnd) break
        choices.push({ slot: { after: parent }, indent: lineIndent(lines[parent]), ref: parent, child: false, line: under, above: false })
        child = parent
    }
    return choices
}

/**
 * The roots a press on bullet line `line` (1-based) drags, 0-based: every branch of a Block
 * Selection that holds the pressed bullet's line, or the pressed bullet's own.
 */
export function dragRoots(state: EditorState, line: number): number[] {
    const selected = selectedBranches(state)
    const own = line - 1
    if (selected && selected.branches.some((b) => own >= b.start && own <= b.end)) return selected.branches.map((b) => b.start)
    return [own]
}

/** A drop worked out: where it lands, and the transaction that puts it there. */
export interface DropPlan {
    choice: DropChoice
    transaction: Transaction
}

/**
 * The drop of `roots` from the row of bullet `row` (0-based) at the pointer's `depth` (fractional
 * levels: the row's own depth at its dot, one more a level to the right): of the places the row
 * offers, the one nearest that depth (deeper on a tie) that can be made. A place cannot be made when a
 * dragged branch may not go there, the move would break a fenced block or the frontmatter, or, in an
 * editor showing one run of lines (`shown-range.ts`), the Block would land outside the run.
 */
export function planDrop(state: EditorState, roots: readonly number[], row: number, half: 'top' | 'bottom', depth: number): DropPlan | null {
    const { lines, fencedBlocks: blocks, outline } = analysisFor(state)
    const all = [...lines]
    const fences = [...blocks]
    const depthOf = (choice: DropChoice) => (outline[choice.ref]?.depth ?? 0) + (choice.child ? 1 : 0)
    const choices = dropChoices(all, row, half, !isFoldedBullet(state, row + 1), fences)
        .filter((choice) => roots.every((root) => slotAllowed(all, root, choice.slot, fences)))
        .sort((a, b) => Math.abs(depthOf(a) - depth) - Math.abs(depthOf(b) - depth) || depthOf(b) - depthOf(a))
    for (const choice of choices) {
        const transaction = moveBlocksTransaction(state, roots, choice.slot)
        if (transaction && landsShown(transaction)) return { choice, transaction }
    }
    return null
}

/** Whether the moved Block's first line is one the editor shows, after the move. */
function landsShown(tr: Transaction): boolean {
    const { state } = tr
    return !showsPartOfDocument(state) || lineShownIn(state, state.doc.lineAt(state.selection.main.head).number)
}
