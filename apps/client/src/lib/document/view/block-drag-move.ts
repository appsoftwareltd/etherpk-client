/**
 * Dragged Blocks dropped on a slot (Editor Content Rules → Dragging a Block): one transaction that
 * moves each dragged branch, in document order, to the slot and then after the one moved before it,
 * as one step of Undo. Each branch's move writes again the smaller of the branch and the lines it
 * passes (`branch-move-changes.ts`), and the steps are composed into one change.
 *
 * A [[Fold]] in a branch written again is found again by its text (`outline-folds.ts`), and a
 * [[Bookmark]] by its line's words (`bookmark-marks.ts`), so both stay on the moved lines.
 */

import { ChangeSet, EditorSelection, type EditorState, type Transaction } from '@codemirror/state'

import { type BranchSlot, landedAt, lineAfterMove, moveBranchTo, slotAllowed } from '../branch-move'
import { branchRange, contentStart } from '../outliner'
import { branchMoveChanges } from './branch-move-changes'
import { keepsStructure } from './outliner-keymap'

/**
 * The transaction that moves the branches rooted at 0-based lines `roots` to `slot` (0-based lines
 * of the document as it is), or null when none would move, a branch may not go there (the slot
 * inside a dragged branch, a line that is no bullet), or the move would break a fenced block or the
 * frontmatter.
 */
export function moveBlocksTransaction(state: EditorState, roots: readonly number[], slot: BranchSlot): Transaction | null {
    let lines = state.doc.toString().split('\n')
    let changes = ChangeSet.empty(state.doc.length)
    let pending = outermost(lines, roots)
    let next: BranchSlot = slot
    let first: number | null = null
    let moved = false
    while (pending.length > 0) {
        const [root, ...rest] = pending
        if (!slotAllowed(lines, root, next)) return null
        const move = moveBranchTo(lines, root, next)
        if (move === null) {
            // Already in the slot: the next branch goes after it.
            first ??= root
            next = { after: root }
            pending = rest
            continue
        }
        changes = changes.compose(ChangeSet.of(branchMoveChanges(lines, move).changes, lines.join('\n').length))
        lines = move.lines
        const map = (i: number) => lineAfterMove(move, i)
        first = first === null ? landedAt(move) : map(first)
        next = { after: landedAt(move) }
        pending = rest.map(map)
        moved = true
    }
    if (!moved || first === null) return null
    const line = changes.apply(state.doc).line(first + 1)
    const tr = state.update({ changes, selection: EditorSelection.cursor(line.from + contentStart(line.text)), userEvent: 'move.drop', scrollIntoView: true })
    // A filter (the fence guard, a shown range) that changed or refused the move refuses the drop: the
    // caret and the lines would no longer be the ones worked out here.
    if (tr.newDoc.toString() !== lines.join('\n')) return null
    return keepsStructure(state, tr) ? tr : null
}

/** The roots in document order, less any inside an earlier one's branch, which moves with it. */
function outermost(lines: string[], roots: readonly number[]): number[] {
    const out: number[] = []
    let end = -1
    for (const root of [...new Set(roots)].sort((a, b) => a - b)) {
        if (root <= end) continue
        out.push(root)
        end = branchRange(lines, root).end
    }
    return out
}
