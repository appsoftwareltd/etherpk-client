/**
 * How a move to any slot (`moveBranchTo`) is written into the document: as changes that re-insert
 * whichever is smaller, the moved branch or the lines it passes over.
 *
 * In a synced graph a text CRDT has no "move": the lines written again are deleted and inserted, and
 * a word another person types into them at the same moment is misplaced, as are a [[Fold]], a
 * [[Bookmark]] or a peer's caret in them (see `anchored-move.ts`). A long drag of a short branch
 * would rewrite hundreds of passed lines if the branch were always kept in place, and a short hop of
 * a long branch would rewrite the whole branch if it never were. Writing the smaller part again
 * keeps the most text where it is. A branch written again keeps its Folds and Bookmarks all the
 * same: both find a line written elsewhere in the same change by its text (`outline-folds.ts`,
 * `bookmark-marks.ts`).
 *
 * Pure: strings and line numbers in, changes out.
 */

import type { BranchMove } from '../branch-move'
import { anchoredMove, type MoveChange } from './anchored-move'

export interface BranchMoveChanges {
    changes: MoveChange[]
    /** Which part was deleted and inserted again: the branch, or the lines it passed over. */
    rewritten: 'branch' | 'passed'
}

/** The changes that turn `lines` into `move.lines`, writing again the smaller of the two parts. */
export function branchMoveChanges(lines: readonly string[], move: BranchMove): BranchMoveChanges {
    const { branch, at } = move
    const fromLine = Math.min(branch.start, at)
    const toLine = Math.max(branch.end, at - 1)
    const length = branch.end - branch.start + 1
    const passed = toLine - fromLine + 1 - length
    if (length >= passed) {
        const insert = move.lines.slice(fromLine, toLine + 1).join('\n')
        const kept = anchoredMove(lines, fromLine, toLine, insert, branch.start, branch.end)
        if (kept) return { changes: kept, rewritten: 'passed' }
    }
    return { changes: reinsertBranch(lines, move), rewritten: 'branch' }
}

/** The branch deleted as whole lines and inserted, re-indented, in front of line `at`. */
function reinsertBranch(lines: readonly string[], move: BranchMove): MoveChange[] {
    const { branch, at } = move
    const starts: number[] = []
    let offset = 0
    for (const line of lines) {
        starts.push(offset)
        offset += line.length + 1
    }
    const endOf = (i: number) => starts[i] + lines[i].length
    const length = branch.end - branch.start + 1
    const landed = at > branch.end ? at - length : at
    const text = move.lines.slice(landed, landed + length).join('\n')
    // Only its depth changes, in a way the line-at-a-time re-indent cannot write (tabs): its lines replaced where they are.
    if (at === branch.start || at === branch.end + 1) return [{ from: starts[branch.start], to: endOf(branch.end), insert: text }]
    // A branch that ends the document takes the line break before it, so no blank line is left.
    const deletion = branch.end + 1 < lines.length ? { from: starts[branch.start], to: starts[branch.end + 1], insert: '' } : { from: endOf(branch.start - 1), to: endOf(branch.end), insert: '' }
    const insertion = at < lines.length ? { from: starts[at], to: starts[at], insert: text + '\n' } : { from: endOf(lines.length - 1), to: endOf(lines.length - 1), insert: '\n' + text }
    return [deletion, insertion].sort((a, b) => a.from - b.from)
}
