/**
 * Moving a branch (a bullet and everything nested under it) to any slot in its document: the edit
 * behind block drag in the editor and behind moving a [[Node]] on a [[Mind Map]] (ADR 0238). The
 * one-step Alt+↑/↓ move is `computeMove` in `outliner.ts`; this is its "anywhere" counterpart.
 *
 * Pure and line-based, like the rest of the outliner: the caller turns the result into a
 * transaction, and chooses which lines to write again (`view/branch-move-changes.ts`).
 */

import { fencedBlocks, type FencedBlockRange } from './fenced-code'
import { branchRange, firstChildIndentation, firstChildSpot, formOneOpeners, isBulletLine, lineIndent, opaqueLineFlags } from './outliner'

/**
 * Where a branch goes, named by a bullet line of the document before the move:
 * - `before`: the bullet's previous sibling, at its depth;
 * - `after`: the bullet's next sibling, after everything nested under it;
 * - `firstChildOf` / `lastChildOf`: a child of the bullet, first or last among its children.
 */
export type BranchSlot = { before: number } | { after: number } | { firstChildOf: number } | { lastChildOf: number }

export interface BranchMove {
    /** The moved branch, in the lines before the move. */
    branch: { start: number; end: number }
    /** The line the branch goes in front of, in the lines before the move; `lines.length` for the end. */
    at: number
    /** Columns added to every line of the branch, or taken from it when negative. */
    indentDelta: number
    /** The document's lines after the move. */
    lines: string[]
}

/**
 * The move of the branch rooted at bullet `root` to `slot`, or null when it cannot be made: the
 * root or the slot's bullet is no bullet of the outline (a line of prose, of fenced code or of the
 * frontmatter), the slot is inside the branch itself, or the branch is already there.
 *
 * The branch keeps its own nesting and takes the slot's depth, written as the outline around the slot
 * writes it: with tabs where it is indented with tabs, on its grid where that is not two spaces
 * (`firstChildIndentation`). It never takes another line in as a child: the line after every slot is
 * at the slot's depth or shallower.
 */
export function moveBranchTo(lines: string[], root: number, slot: BranchSlot, blocks: FencedBlockRange[] = fencedBlocks(lines)): BranchMove | null {
    if (!slotAllowed(lines, root, slot, blocks)) return null
    const branch = branchRange(lines, root, blocks)
    const { at, prefix } = slotPlace(lines, slot, blocks)
    const own = leading(lines[root])
    const indentDelta = prefix.length - own.length
    if ((at === branch.start || at === branch.end + 1) && prefix === own) return null
    const moved = reprefix(lines.slice(branch.start, branch.end + 1), own, prefix)
    const before = lines.slice(0, at).filter((_, k) => k < branch.start || k > branch.end)
    const after = lines.slice(at).filter((_, k) => k + at < branch.start || k + at > branch.end)
    return { branch, at, indentDelta, lines: [...before, ...moved, ...after] }
}

/**
 * Whether the branch at `root` may go to `slot` at all: both are bullets of the outline and the slot
 * is outside the branch. A move it allows can still be no move, when the branch is already there.
 */
export function slotAllowed(lines: string[], root: number, slot: BranchSlot, blocks: FencedBlockRange[] = fencedBlocks(lines)): boolean {
    const target = slotBullet(slot)
    if (!isOutlineBullet(lines, root, blocks) || !isOutlineBullet(lines, target, blocks)) return false
    const branch = branchRange(lines, root, blocks)
    return target < branch.start || target > branch.end
}

export function slotBullet(slot: BranchSlot): number {
    if ('before' in slot) return slot.before
    if ('after' in slot) return slot.after
    return 'firstChildOf' in slot ? slot.firstChildOf : slot.lastChildOf
}

/** The line a slot puts the branch in front of, and the indentation, as text, its root takes there. */
function slotPlace(lines: string[], slot: BranchSlot, blocks: FencedBlockRange[]): { at: number; prefix: string } {
    if ('before' in slot) return { at: slot.before, prefix: leading(lines[slot.before]) }
    if ('after' in slot) return { at: branchRange(lines, slot.after, blocks).end + 1, prefix: leading(lines[slot.after]) }
    const parent = 'firstChildOf' in slot ? slot.firstChildOf : slot.lastChildOf
    const at = 'firstChildOf' in slot ? firstChildSpot(lines, parent, blocks).after + 1 : branchRange(lines, parent, blocks).end + 1
    return { at, prefix: firstChildIndentation(lines, parent, blocks) }
}

const leading = (line: string) => /^[ \t]*/.exec(line)![0]

/** Whether line `i` is a bullet the outline reads: not code (a form-1 opener is its bullet), not frontmatter. */
function isOutlineBullet(lines: string[], i: number, blocks: FencedBlockRange[]): boolean {
    if (i < 0 || i >= lines.length || !isBulletLine(lines[i])) return false
    return !opaqueLineFlags(lines, blocks)[i] || formOneOpeners(lines, blocks).has(i)
}

/**
 * The branch's lines with the root's indentation `from` swapped for `to`: each line that starts with
 * `from` keeps what follows it, so a child's own step (two spaces, four, a tab) is kept. A line that
 * does not start with it (a blank line, code written further left) is shifted by the difference in
 * columns instead, as far as its own indentation allows.
 */
function reprefix(branch: string[], from: string, to: string): string[] {
    const delta = to.length - from.length
    return branch.map((line) => {
        if (line === '') return line
        if (line.startsWith(from)) return to + line.slice(from.length)
        return delta >= 0 ? ' '.repeat(delta) + line : line.slice(Math.min(-delta, lineIndent(line)))
    })
}

/** Where line `i` of the document before `move` is after it: a line of the branch goes with the branch. */
export function lineAfterMove(move: BranchMove, i: number): number {
    const { branch, at } = move
    const length = branch.end - branch.start + 1
    const landed = at > branch.end ? at - length : at
    if (i >= branch.start && i <= branch.end) return landed + (i - branch.start)
    const without = i < branch.start ? i : i - length
    return without < landed ? without : without + length
}

/** The first line of the branch after `move`. */
export function landedAt(move: BranchMove): number {
    return lineAfterMove(move, move.branch.start)
}
