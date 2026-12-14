/**
 * The Logseq-style outliner keyboard layer (Dual Mode Editor.md → Keyboard scheme).
 * These are CodeMirror commands operating on the active EditorView — editor ops are
 * CM-native, not routed through the app command registry (they need synchronous view
 * access + a boolean return). The structural logic lives in the pure `../outliner`
 * module; this file is the thin CM adapter.
 */

import { foldedRanges, unfoldEffect } from '@codemirror/language'
import { insertNewlineAndIndent } from '@codemirror/commands'
import { type Annotation, ChangeSet, type ChangeSpec, EditorSelection, type EditorState, type Extension, MapMode, type StateCommand, StateEffect, Transaction, type TransactionSpec } from '@codemirror/state'
import { type Command, type KeyBinding, keymap } from '@codemirror/view'

import { frontmatterLines } from '#lib/storage/fs/frontmatter-span.js'

import { getActiveGraphSettings } from '../active-graph-settings'
import {
    applyLeaveListCuts,
    blockBodyEnd,
    branchRange,
    bulletContent,
    canIndent,
    canLeaveList,
    canOutdent,
    computeMove,
    contentColumn,
    contentStart,
    continuationColumn,
    cutsAfterBulletIntoProse,
    cycleTask,
    formOneOpeners,
    healAfterRangeDelete,
    healOrphanIndent,
    healSpan,
    opaqueLineFlags,
    isBulletLine,
    isHeadingLine,
    isMergeableSource,
    leaveListCuts,
    lineIndent,
    MARKER_WIDTH,
    markerLength,
    mergeTargetAbove,
    mergeWouldStrand,
    newBulletMarker,
    outdentTarget,
    ownerBulletIndex,
    prevSiblingRange,
    shiftLines,
    treeRootIndex,
} from '../outliner'
import { buildFenceCompletion, codeOutdentRange, type FencedBlockRange, fencedBlocks, fencedBlocksAtLine, fenceLineInfo, tidiedFenceLine } from '../fenced-code'
import { INDENT, INDENT_UNIT } from '../indent-unit'
import { deletionBreaksFence } from './fence-guard'
import { minimalReplacement } from './minimal-replacement'
import { foldOfBullet, isFoldableBullet, outlineFolds, toggleBulletFoldSpec } from './augmentations/outline-folds'
import { lineWriteChanges, nestedTaskWrites } from '../task-cascade'
import { toggleBold, toggleHighlight, toggleItalic } from './wrap-selection'
import { codeCaretBindings } from './code-carets'
import { isBlockSelection, rangeBlockOwner, selectedBranches, shrinkBlockSelectionDown, shrinkBlockSelectionUp, snappedBlockSelection } from './block-select'
import { analysisFor } from './analysis/editor-analysis'
import { anchoredMove } from './anchored-move'
import { frontmatterEnter } from './frontmatter-keys'
import { caretContext, type FencedBlock, fencedBlockAt, lineInFrontmatter, outermostFencedBlockAt, unterminatedFenceOpenerAt } from './outliner-context'
import { plainLists } from './list-items-keymap'
import { oneBlockBreaks, oneBlockEnter, softBreakKey } from './one-block'
import { shownRangeIn } from './shown-range'
import { blockSelectionTaskLines, bulletToggleable, taskToggleable, toggledBullet } from './task-toggleable'

/**
 * What a command needs: the state and a way to dispatch a transaction. Every structural command is
 * a CodeMirror `StateCommand` (not a `Command`) on purpose - it touches no DOM, so the keyboard rules
 * run in plain Node against `EditorState` (see `testing/editor-state-fixture.ts`) as well as inside
 * a live `EditorView`. A `StateCommand` is assignable wherever a `Command` is expected.
 */
type Target = Parameters<StateCommand>[0]

/** Apply a transaction spec to a command target (an `EditorView` or a bare state holder). */
function dispatch(target: Target, spec: TransactionSpec): void {
    target.dispatch(target.state.update(spec))
}

/**
 * Whether `tr`, filters included (the fence guard and pad may correct a change), keeps the document's
 * structure. Every fenced block whose two fence lines it keeps still pairs them, no two kept fence lines
 * newly pair, and no kept line changes between code, frontmatter and neither (`opaqueLineFlags`). A line
 * is kept when its start and end map through the change onto one line; a line deleted, replaced or
 * carried away (a branch move, Ctrl+Enter) is judged by what it leaves behind, where a re-pairing shows, and
 * a block carried away whole must land as a block. A line whose text is a fence or a `---` can pair with
 * another fence, or close a frontmatter block, once a key moves it, joins it onto another line or
 * carries it out to the margin, and inside a code sample an inner pair can dissolve with every line
 * still code: the pair check sees that, the line check alone would not.
 */
export function keepsStructure(state: EditorState, tr: Transaction): boolean {
    const before = state.doc
    const after = tr.state.doc
    const beforeLines = before.toString().split('\n')
    const afterLines = after.toString().split('\n')
    const beforeBlocks = fencedBlocks(beforeLines)
    const afterBlocks = fencedBlocks(afterLines)
    const was = opaqueLineFlags(beforeLines, beforeBlocks)
    const now = opaqueLineFlags(afterLines, afterBlocks)
    // Where each line goes, 0-based, or null where the change deletes, replaces or carries it away: a
    // line is kept when its start and its end both survive the change and land on one line.
    const kept = beforeLines.map((_, n) => {
        const line = before.line(n + 1)
        const start = tr.changes.mapPos(line.from, 1, MapMode.TrackDel)
        const end = tr.changes.mapPos(line.to, -1, MapMode.TrackDel)
        if (start === null || end === null) return null
        const at = after.lineAt(start).number - 1
        return after.lineAt(end).number - 1 === at ? at : null
    })
    if (kept.some((m, n) => m !== null && now[m] !== was[n])) return false
    const pair = (start: number, end: number) => `${start}:${end}`
    const pairedAfter = new Set(afterBlocks.map((block) => pair(block.start, block.end)))
    const pairedBefore = new Set(beforeBlocks.map((block) => pair(block.start, block.end)))
    let carried = 0
    for (const block of beforeBlocks) {
        const start = kept[block.start]
        const end = kept[block.end]
        // A block carried away whole is judged where it lands; one fence kept without the other is broken.
        if (start === null || end === null) {
            if (start !== end) return false
            carried += 1
            continue
        }
        if (!pairedAfter.has(pair(start, end))) return false
    }
    const origin = new Map<number, number>()
    kept.forEach((m, n) => {
        if (m !== null) origin.set(m, n)
    })
    let landed = 0
    const paired = afterBlocks.every((block) => {
        const start = origin.get(block.start)
        const end = origin.get(block.end)
        if (start === undefined && end === undefined) landed += 1
        // A fence the change wrote or carried here pairs as it may; two kept ones must have paired before.
        return start === undefined || end === undefined || pairedBefore.has(pair(start, end))
    })
    // Every block carried away whole lands as a block. Carried out to the margin below a longer fence
    // with no closer, its fences are that fence's content and pair with nothing: the block was lost.
    return paired && landed >= carried
}

/**
 * Dispatch `spec` only where the transaction it makes keeps the document's structure
 * ({@link keepsStructure}). The keys that move or join text (an outdent, leaving the list, Ctrl+Enter,
 * the Backspace and Delete joins, Tab and Shift+Tab in code, Alt+Up and Alt+Down on a bullet's branch)
 * dispatch through here, and are consumed without a change where it would not. Alt+Up and Alt+Down in
 * code or prose are CodeMirror's own line move, which `moveBranch` judges before letting it run.
 * Returns whether it dispatched.
 */
function dispatchKeeping(target: Target, spec: TransactionSpec): boolean {
    const tr = target.state.update(spec)
    if (!keepsStructure(target.state, tr)) return false
    target.dispatch(tr)
    return true
}

interface Ctx {
    lines: string[]
    /** 0-based index of the line holding the cursor. */
    index: number
    /** Cursor head offset. */
    head: number
    line: string
    /** Document-offset of the start of line `index`. */
    lineFrom: number
    empty: boolean // selection is empty (a caret)
}

function ctx(view: Target): Ctx {
    const { state } = view
    const sel = state.selection.main
    const lineObj = state.doc.lineAt(sel.head)
    const lines = state.doc.toString().split('\n')
    return {
        lines,
        index: lineObj.number - 1,
        head: sel.head,
        line: lines[lineObj.number - 1],
        lineFrom: lineObj.from,
        empty: sel.empty,
    }
}

/** Document offset of the start of 0-based line `n`. */
function offsetOfLine(view: Target, n: number): number {
    return view.state.doc.line(n + 1).from
}

/**
 * Apply a shift of every selected branch and keep the selection on the same whole lines. Mapping
 * the selection through the change would leave its start after the inserted indent (a range's
 * `from` maps forward past an insertion at its position), so it is re-anchored explicitly. Then it is
 * snapped in the shifted document, in the same transaction: an outdent can make the block after the
 * selection a child of its last block, and a block selection takes every selected block's children.
 */
function dispatchBranchShift(view: Target, changes: ChangeSpec[], firstLine: number, lastLine: number, userEvent: ShiftEvent): void {
    const { state } = view
    const set = state.changes(changes)
    const from = set.mapPos(state.doc.line(firstLine + 1).from, -1)
    const to = set.mapPos(state.doc.line(lastLine + 1).to, 1)
    const forward = state.selection.main.head >= state.selection.main.anchor
    const kept = EditorSelection.single(forward ? from : to, forward ? to : from)
    const shifted = state.update({ changes: set, selection: kept }).state
    dispatchKeeping(view, { changes: set, selection: snappedBlockSelection(shifted, kept.main) ?? kept, userEvent })
}

/**
 * The user event an indent or outdent carries, CodeMirror's own names for the two (`indentMore`,
 * `indentLess`). Marked, Tab and Shift+Tab read as this person's editing to every guard, which in a
 * shared document is how a change is told from a member's (`isOwnEditing`).
 */
type ShiftEvent = 'input.indent' | 'delete.dedent'

function shiftEvent(delta: number): ShiftEvent {
    return delta > 0 ? 'input.indent' : 'delete.dedent'
}

/**
 * The columns Tab adds to the branch rooted at `root`: onto the grid one Indent Unit under its
 * previous sibling (ADR 0067). On two-space text that is exactly one unit; on foreign text (a
 * four-space child) it is whatever lands the root at sibling + 2, the descendants keeping their
 * own offsets. Only for a root that {@link canIndent}.
 */
function indentDelta(lines: string[], root: number): number {
    const sibling = prevSiblingRange(lines, root)!
    return lineIndent(lines[sibling.start]) + INDENT_UNIT - lineIndent(lines[root])
}

/** Changes shifting every line of the branch rooted at `root` by `delta` columns (never below 0). */
function branchShift(view: Target, lines: string[], root: number, delta: number): ChangeSpec[] {
    return linesShift(view, lines, branchRange(lines, root), delta)
}

/** Changes shifting every line from `start` to `end` by `delta` columns (never below 0). */
function linesShift(view: Target, lines: string[], { start, end }: { start: number; end: number }, delta: number): ChangeSpec[] {
    const changes: ChangeSpec[] = []
    for (let j = start; j <= end; j++) {
        const from = offsetOfLine(view, j)
        if (delta > 0) changes.push({ from, insert: ' '.repeat(delta) })
        else if (delta < 0) {
            const n = Math.min(-delta, lineIndent(lines[j]))
            if (n > 0) changes.push({ from, to: from + n })
        }
    }
    return changes
}

export const indentBranch: StateCommand = declinesAsFocusKey((view) => {
    const { lines, index } = ctx(view)
    // A block selection's branches (block-select.ts), the ones it highlights: Tab moves all of them
    // together, the way Logseq moves a multi-block selection, not the line the head happens to sit on.
    // A caret, a text range and a prose selection keep the caret-line rule below.
    const selected = selectedBranches(view.state)
    if (selected) {
        // Every selected branch nests one level, or none does: each needs a previous sibling to
        // nest under, judged in the document as it stands — a later selected sibling's previous
        // sibling is the earlier one, which moves with it, so the pair keeps its shape.
        if (!selected.branches.every((branch) => canIndent(lines, branch.start))) return true // consume — never move focus
        const changes: ChangeSpec[] = []
        for (const branch of selected.branches) changes.push(...linesShift(view, lines, branch, indentDelta(lines, branch.start)))
        dispatchBranchShift(view, changes, selected.firstLine, selected.lastLine, 'input.indent')
        return true
    }
    // A range across lines of one block acts on the block, as a caret on its bullet line does
    // (Logseq): read from the head's line alone, a continuation would become a child of its own block.
    // The range is mapped through the shift, so it stays on its text.
    const at = rangeBlockOwner(view.state) ?? index
    if (!isBulletLine(lines[at])) {
        // Prose: Tab makes the line a block. Leading spaces in markdown prose are meaningless at best
        // and an indented code block at four, so "indent" here means "enter the list" (enterList).
        // Headings, code and frontmatter are refused; the key is still consumed so focus never leaves
        // the editor. This is also the Command Bar's indent button on mobile, where there is no other
        // way into block mode than positioning the caret by touch.
        if (!taskToggleable(view.state)) return true
        // In a Plain Folder a line that is no list item stays as it is (ADR 0195 §5): the file was
        // written elsewhere, and a bullet is the person's to type.
        if (view.state.facet(plainLists)) return true
        enterList(view, '- ')
        return true
    }
    if (!canIndent(lines, at)) return true // consume — never move focus
    dispatch(view, { changes: branchShift(view, lines, at, indentDelta(lines, at)), userEvent: 'input.indent' })
    return true
})

export const outdentBranch: StateCommand = declinesAsFocusKey((view) => {
    const { lines, index, line, lineFrom } = ctx(view)
    // [[Frontmatter]] is YAML: a `- alias` there is a list entry, and stripping its marker breaks the
    // list. The key is still consumed, as Alt+Up and Alt+Down consume it there.
    const context = caretContext(view.state)
    if (context === 'frontmatter') return true
    // Shift-Tab lands the root on its parent's indent (column 0 without one): one press is one level
    // on any grid (ADR 0067), the descendants keeping their own offsets.
    const outdentDelta = (root: number) => outdentTarget(lines, root) - lineIndent(lines[root])
    const selected = selectedBranches(view.state)
    if (selected) {
        // Every selected branch lifts one level, or none does. A root at the top level is refused
        // rather than turned into prose: the caret-line rule's exit from the list would leave the
        // other selected blocks under a prose line, split from their group.
        if (!selected.branches.every((branch) => canOutdent(lines, branch.start))) return true // consume
        const changes: ChangeSpec[] = []
        for (const branch of selected.branches) changes.push(...linesShift(view, lines, branch, outdentDelta(branch.start)))
        dispatchBranchShift(view, changes, selected.firstLine, selected.lastLine, 'delete.dedent') // refused where a fence would pair anew
        return true
    }
    const at = rangeBlockOwner(view.state) ?? index // a range inside one block lifts the block, as for Tab
    // A code line is code: Shift+Tab reaches the code handlers first, and the Command Bar's Outdent,
    // which runs this command alone, leaves it be. A form-1 opener is its bullet, and outdents.
    // The analysis's pairing, a fence just typed held pending, as the Command Bar's Outdent gate reads it.
    const analysis = analysisFor(view.state)
    if (at === index && context === 'fenced-code' && !formOneOpeners(analysis.lines, analysis.fencedBlocks).has(index)) return true
    if (!isBulletLine(lines[at])) {
        // A continuation line under a bullet can't outdent past the content column (bullet + space);
        // a line short of the column is prose, and outdents like prose.
        const floor = continuationColumn(lines, index)
        const n = Math.max(0, Math.min(INDENT_UNIT, lineIndent(line) - floor))
        if (n > 0) dispatch(view, { changes: { from: lineFrom, to: lineFrom + n }, userEvent: 'delete.dedent' })
        return true
    }
    if (!canOutdent(lines, at)) {
        outdentPastRoot(view, lines, at)
        return true
    }
    // A bullet whose text is a fence pairs at its new column, perhaps with another block's fence.
    dispatchKeeping(view, { changes: branchShift(view, lines, at, outdentDelta(at)), userEvent: 'delete.dedent' })
    return true
})

/**
 * Outdent the branch at `root` PAST the root. The bullet line becomes prose (marker and any checkbox
 * removed, the caret staying on its character), its own continuation lines and fenced block go to
 * column 0 with it, and its descendants come up one level so none is left under a prose line
 * ({@link leaveListCuts}). With Tab on prose, this is how the mobile Command Bar's Indent and Outdent
 * buttons enter and leave block mode, and the bullet toggle does both. Ctrl+Enter is the keyboard's
 * exit. Refused, returning false, where the line's text at the margin would pair with another fence or
 * close a frontmatter block ({@link canLeaveList}). Reached from the root line, and from a fence line
 * of the root's block ({@link shiftTabInCode}), so the caret is mapped through the removals rather
 * than assumed to be on the root.
 */
function outdentPastRoot(view: Target, lines: string[], root: number): boolean {
    if (!canLeaveList(lines, root)) return false
    const { state } = view
    const changes: ChangeSpec[] = leaveListCuts(lines, root).map(({ line, count }) => {
        const from = offsetOfLine(view, line)
        return { from, to: from + count }
    })
    const set = state.changes(changes)
    const sel = state.selection.main
    return dispatchKeeping(view, { changes: set, selection: EditorSelection.range(set.mapPos(sel.anchor, -1), set.mapPos(sel.head, -1)), userEvent: 'delete.dedent' })
}

/** The caret's line as a continuation of a block: its owner and floor, or null on a bullet, prose or code line. */
function continuationAt(view: Target): { lines: string[]; index: number; line: string; lineFrom: number; head: number; owner: number; floor: number } | null {
    if (!view.state.selection.main.empty || caretContext(view.state) === 'fenced-code') return null
    const c = ctx(view)
    if (isBulletLine(c.line)) return null
    const owner = ownerBulletIndex(c.lines, c.index)
    const floor = continuationColumn(c.lines, c.index)
    if (owner === null || floor <= 0) return null
    return { ...c, owner, floor }
}

/**
 * Enter on a [[Continuation Line]] splits the block there (CONTEXT.md → Continuation Line): the caret's
 * line from the caret on, and every line after it up to the block's last own line, become a new block
 * of the same kind (unchecked). A sibling at the same indent, or the first child when the block has
 * children (ADR 0019's rule for Enter at the end of a bullet with children), so existing children are
 * never re-parented. Travelling lines shift with the new content column, a fence as a unit.
 */
const splitContinuation: StateCommand = (view) => {
    const cont = continuationAt(view)
    if (!cont) return false
    const { lines, index, line, lineFrom, head, owner, floor } = cont
    const { state } = view
    const ownerIndent = lineIndent(lines[owner])
    const bodyEnd = blockBodyEnd(lines, owner)
    const branchEnd = branchRange(lines, owner).end
    const hasChildren = branchEnd > bodyEnd
    // A continuation after the block's children (a paragraph after a sublist, as CommonMark writes it)
    // is past the body: the new block is the owner's next sibling and takes the rest of the branch.
    const afterChildren = index > bodyEnd
    const last = afterChildren ? branchEnd : bodyEnd
    // A first child matches the existing children's indent (as Enter at the end of a bullet does), so a
    // document on a foreign grid keeps its shape (ADR 0067).
    const newIndent = hasChildren && !afterChildren ? lineIndent(lines[bodyEnd + 1]) : ownerIndent
    const marker = newBulletMarker(lines[owner])
    const col = head - lineFrom
    const keepBefore = line.slice(0, col).trim() !== ''
    const moved = [' '.repeat(newIndent) + marker + line.slice(col), ...shiftLines(lines.slice(index + 1, last + 1), newIndent + MARKER_WIDTH - floor)]
    // Replace from the caret (keeping the text before it as the last continuation) or, when nothing
    // precedes the caret, from the end of the previous line so no blank continuation is left behind.
    const from = keepBefore ? head : state.doc.line(index).to
    const to = state.doc.line(last + 1).to
    const insert = '\n' + moved.join('\n')
    dispatch(view, { changes: { from, to, insert }, selection: { anchor: from + 1 + newIndent + marker.length }, userEvent: 'input' })
    return true
}

const enterBullet: StateCommand = (view) => {
    const { lines, index, line, head, lineFrom, empty } = ctx(view) // `empty` = a bare caret (NOT "empty bullet")
    if (!empty || !isBulletLine(line)) return false // a real selection → let the default split handle it

    // At the end of a bullet that HAS children → a new FIRST child, matching the children's indent
    // (ADR 0019). Otherwise → a sibling at the same indent (covers empty-content and mid-line splits;
    // the empty→outdent arm is gone — outdent is Shift-Tab, leaving the list is Mod-Enter breakout).
    const atLineEnd = head === lineFrom + line.length
    const next = lines[index + 1]
    const hasChildren = next !== undefined && isBulletLine(next) && lineIndent(next) > lineIndent(line)
    if (enterOnBlockViewLine(view, index, hasChildren)) return true
    if (atLineEnd && hasChildren) {
        const insert = '\n' + ' '.repeat(lineIndent(next)) + newBulletMarker(next)
        dispatch(view, { changes: { from: head, insert }, selection: { anchor: head + insert.length } })
        return true
    }
    const indent = line.slice(0, lineIndent(line))
    const insert = '\n' + indent + newBulletMarker(line)
    dispatch(view, { changes: { from: head, insert }, selection: { anchor: head + insert.length } })
    return true
}

/**
 * Enter on a [[Block View]]'s own line (ADR 0209): a sibling would land among the lines the editor
 * hides, so Enter anywhere on it starts the Block's first child, at its children's indent when it has
 * some, carrying the text after the caret, as Logseq does in a block zoomed into. False on any other
 * line, and in an editor that shows the whole document.
 */
function enterOnBlockViewLine(view: Target, index: number, hasChildren: boolean): boolean {
    const range = shownRangeIn(view.state)
    if (!range?.wholeBlock || index !== range.nestedUnder - 1) return false
    const { lines, head } = ctx(view)
    const line = lines[index]
    const indent = hasChildren ? lineIndent(lines[index + 1]) : lineIndent(line) + INDENT_UNIT
    const insert = '\n' + ' '.repeat(indent) + newBulletMarker(line)
    dispatch(view, { changes: { from: head, insert }, selection: { anchor: head + insert.length } })
    return true
}

const softNewline: StateCommand = (view) => {
    // Over a block selection a line break replaces the blocks, as Enter does (block-select.ts), wherever
    // the head is: CodeMirror's own newline below reaches the deleteHeal filter, which leaves one block.
    if (isBlockSelection(view.state)) return false
    const { line, head } = ctx(view)
    const cont = continuationAt(view)
    if (cont) {
        // On a continuation line, another continuation at the block's floor (not the line's own indent).
        const insert = '\n' + ' '.repeat(cont.floor)
        dispatch(view, { changes: { from: head, insert }, selection: { anchor: head + insert.length } })
        return true
    }
    if (!isBulletLine(line)) return false
    // Continuation aligns to the marker's content column (one space right of the bullet, ADR 0020).
    const insert = '\n' + ' '.repeat(contentColumn(line))
    dispatch(view, { changes: { from: head, insert }, selection: { anchor: head + insert.length } })
    return true
}

/**
 * Break out of the outliner (ADR 0019): open a prose line at column 0 *after the whole tree* the
 * caret's block belongs to (its top-level ancestor's branch), carrying any text right of the caret
 * out to it. After the branch alone, a nested block's following siblings would be cut off from their
 * parent by the prose line and, in CommonMark, an indented line after a paragraph is that
 * paragraph's continuation, not a list item, so the exit point is the tree's end and no key ever
 * leaves an orphan. In prose this returns false so the default newline applies.
 *
 * The line carried out starts at its first character: whitespace right of the caret is dropped. Under
 * the tree an indented line is the tree's own (indent decides, ADR 0021), so carried spaces would make
 * the new line a blank soft line of the tree, which tidy on leave removes once the caret leaves it, or
 * make the text a continuation of the block above instead of prose.
 */
const breakoutToProse: StateCommand = (view) => {
    const cont = continuationAt(view)
    if (cont) {
        // On a continuation line everything from the caret on leaves as prose after the branch, dedented
        // by the floor (a trailing fence as a unit); the block keeps the text before the caret.
        const { lines, index, line, lineFrom, head, owner, floor } = cont
        const { state } = view
        const bodyEnd = blockBodyEnd(lines, owner)
        // From a continuation after the block's children the rest of the branch leaves with the text.
        const last = index > bodyEnd ? branchRange(lines, owner).end : bodyEnd
        const col = head - lineFrom
        const keepBefore = line.slice(0, col).trim() !== ''
        const leaving = [line.slice(col).trimStart(), ...shiftLines(lines.slice(index + 1, last + 1), -floor)]
        const from = keepBefore ? head : state.doc.line(index).to
        const to = state.doc.line(last + 1).to
        const branchEndTo = state.doc.line(branchRange(lines, treeRootIndex(lines, owner)).end + 1).to
        const insert = '\n' + leaving.join('\n')
        const changes = [
            { from, to, insert: '' },
            { from: branchEndTo, insert },
        ]
        // The text leaves for the margin, where it is refused as leaving the list is: a fence there
        // would pair with another fence, a `---` close a frontmatter block.
        const anchor = branchEndTo - (to - from) + 1 // start of the first leaving line
        dispatchKeeping(view, { changes, selection: { anchor }, userEvent: 'input' })
        return true
    }
    const { lines, index, line, head } = ctx(view)
    if (!isBulletLine(line)) return false
    const { end } = branchRange(lines, treeRootIndex(lines, index))
    const curLineTo = view.state.doc.line(index + 1).to
    const branchEndTo = view.state.doc.line(end + 1).to
    const tail = view.state.sliceDoc(head, curLineTo).trimStart() // text right of the caret on this line
    const changes = [
        { from: head, to: curLineTo, insert: '' }, // lift the tail, and any spaces before it, off the current line
        { from: branchEndTo, insert: '\n' + tail }, // …and re-lay it on a fresh col-0 line after the branch
    ]
    const anchor = branchEndTo - (curLineTo - head) + 1 // start of the tail on the new line
    dispatchKeeping(view, { changes, selection: { anchor }, userEvent: 'input' }) // refused where the tail would pair or close a block
    return true
}

// ── Fenced code blocks (ADR 0018 / 0020) ──────────────────────────────────────────────────

// No default info-string unless the graph configures one — a bare fence (no tag) is the default.
const defaultCodeLang = (): string => getActiveGraphSettings().defaultCodeLanguage ?? ''

/**
 * On Enter, complete an unterminated fence opener: append the default info-string (if bare), an
 * empty middle line, and a balanced closer — all clamped to the fence column (the backtick column,
 * which equals the content column for `- ``` ` inside a bullet).
 *
 * The open/closed decision is a pure line-scan ({@link unterminatedFenceOpenerAt}), NOT the global
 * Lezer tree — and it uses the same column-scoped, pending-aware pairing as the visual layer, so
 * fences belonging to *other* blocks (stray bullets, unterminated prose fences anywhere above) never
 * make a fresh opener look paired, while Enter on a fence of an already complete block — its opener,
 * empty or holding content, its closer, or a shorter content fence — never generates another pair.
 */
const completeFence: StateCommand = (view) => {
    const { state } = view
    const sel = state.selection.main
    if (!sel.empty) return false
    const lineObj = state.doc.lineAt(sel.head)
    // Only at the end of the line, and spaces right of the caret are nothing a person can see.
    if (/[^ \t]/.test(state.sliceDoc(sel.head, lineObj.to))) return false
    const text = tidiedFenceLine(lineObj.text)
    const opener = fenceLineInfo(text)
    if (!opener) return false // not a fence line (also skips task bullets, which the regex rejects)
    // The balance check: a fence a complete block already accounts for — its opener, empty or holding
    // content, its closer, or a shorter fence that is content — never grows a second closer. Enter
    // there is enterInCode's: the first content line, or the new block below the closer.
    if (!unterminatedFenceOpenerAt(state, sel.head, text)) return false

    const { insert, caretOffset } = buildFenceCompletion({
        indent: ' '.repeat(opener.col),
        ticks: opener.run,
        info: opener.info,
        defaultLang: defaultCodeLang(),
    })
    // The opener goes in as tidied, because the pairing scan reads `-  ``` ` as no fence and would see
    // no block. On a line with nothing to tidy this is a plain insert at the caret.
    const change = minimalReplacement(lineObj.text, text + insert)!
    dispatch(view, {
        changes: { from: lineObj.from + change.from, to: lineObj.from + change.to, insert: change.insert },
        selection: { anchor: lineObj.from + text.length + caretOffset },
        userEvent: 'input.complete',
    })
    return true
}

/**
 * Enter or Shift+Enter with the caret inside the backticks or info string of a fence line that is in
 * no complete block (an opener with no closer yet, or a stray fence): the caret moves to the line's
 * end and the key runs on from there, so the fence is never split. Enter on an opener with no closer
 * then completes it ({@link completeFence}), as at its end. A fence line of a block is enterInCode's
 * and shiftEnterInCode's, which act at its end the same way, and a fence-like line inside a block is
 * code, where Enter is the code's newline.
 */
const caretToLoneFenceEnd: StateCommand = (view) => {
    const { state } = view
    const sel = state.selection.main
    if (!sel.empty || isBlockSelection(state)) return false
    const line = state.doc.lineAt(sel.head)
    const fence = fenceLineInfo(line.text)
    if (!fence) return false
    const runStart = line.from + fence.col
    if (sel.head <= runStart || sel.head >= line.from + line.text.trimEnd().length) return false
    const index = line.number - 1
    if (analysisFor(state).fencedBlocks.some((b) => index >= b.start && index <= b.end)) return false
    view.dispatch(state.update({ selection: { anchor: line.to }, userEvent: 'select' }))
    // Not handled: the rest of the chain runs with the caret at the line's end.
    return false
}

/** The lead for a fresh line opened AFTER a block's closing fence: a sibling bullet marker when the
 *  block lives in a bullet (the opener itself for form-1, else the owning bullet above the opener),
 *  otherwise `''` — a column-0 prose line.
 *
 *  The owner is the nearest bullet above whose CONTENT column is the fence column or left of it — a
 *  fence is that bullet's content only when it sits at the bullet's clamp. A deeper bullet above is
 *  skipped, never adopted: it is a descendant of something, not the block this fence belongs to. That
 *  matters most for a column-0 prose fence, which no bullet can own (a bullet's content column is at
 *  least the marker width) — reading the nearest bullet as its owner turned Enter after a prose
 *  block's closer into a bullet, or a task checkbox, copied from whatever bullet stood anywhere above
 *  (found live, 2026-09-12). A non-bullet line left of the fence column still ends the search. */
function leadAfterBlock(lines: string[], openerIdx: number, fenceColumn: number): string {
    let ownerIdx = isBulletLine(lines[openerIdx]) ? openerIdx : -1
    if (ownerIdx < 0)
        for (let j = openerIdx - 1; j >= 0; j--) {
            if (lines[j].trim() === '') continue
            if (isBulletLine(lines[j])) {
                if (contentColumn(lines[j]) > fenceColumn) continue
                ownerIdx = j
                break
            }
            if (lineIndent(lines[j]) < fenceColumn) break
        }
    return ownerIdx >= 0 ? lines[ownerIdx].slice(0, lineIndent(lines[ownerIdx])) + newBulletMarker(lines[ownerIdx]) : ''
}

/**
 * Enter inside a code block: a new line of code at the fence column, with the indentation of the
 * line it was pressed on ({@link codeLineBreak}), and never a sibling bullet.
 * Two ways OUT go through Enter: at the END of the closing-fence line (right of the closing ticks),
 * which opens a fresh block below — a sibling bullet when the block lives in a bullet, otherwise a
 * prose line (Shift-Enter there is the multiline continuation instead) — and before the opener's
 * backticks, which opens one above ({@link enterBeforeOpener}). From the content, leaving is
 * Mod+Enter ({@link breakoutFromCode}).
 */
const enterInCode: StateCommand = (view) => {
    const { state } = view
    // A block selection whose head reached code is the outliner's: Enter replaces its blocks (softNewline).
    if (isBlockSelection(state)) return false
    if (caretContext(state) !== 'fenced-code') return false
    const head = state.selection.main.head
    const block = fencedBlockAt(state, head)
    if (!block) return false
    const line = state.doc.lineAt(head)
    const closerLine = state.doc.lineAt(block.to)
    const openerLine = state.doc.lineAt(block.from)
    if (line.number === openerLine.number && enterBeforeOpener(view, block, line, head)) return true
    // A fence line is structure: Enter anywhere else on it acts as Enter at its end, so a caret inside
    // the backtick run can never split the fence (found by the outliner invariant property test).
    if (line.number === openerLine.number && head < line.to) {
        const insert = '\n' + ' '.repeat(block.fenceColumn)
        dispatch(view, { changes: { from: line.to, insert }, selection: { anchor: line.to + insert.length }, userEvent: 'input' })
        return true
    }
    if (line.number === closerLine.number) {
        // Caret right of the closing ticks → a new block below the fence. After an inner pair of a code
        // sample the line below is the sample's code, at the pair's column: never a bullet or prose.
        const lines = state.doc.toString().split('\n')
        const lead = block.enclosed ? ' '.repeat(block.fenceColumn) : leadAfterBlock(lines, openerLine.number - 1, block.fenceColumn)
        const insert = '\n' + lead
        dispatch(view, {
            changes: { from: closerLine.to, insert },
            selection: { anchor: closerLine.to + insert.length },
            userEvent: 'input',
        })
        return true
    }
    // Inside the content Enter is always a line of code, never a sibling bullet. Leaving the block is
    // Mod+Enter's job (below); an empty last row is not an exit, which is how Obsidian behaves too.
    dispatch(view, codeLineBreak(state, block, head))
    return true
}

/**
 * A line break at `head` in a line of code: the new line starts at the fence column and keeps the
 * indentation the code has left of the caret, spaces and tabs as written (VS Code). Nothing follows
 * the language, so a line ending in `{` or `:` opens no deeper level. A line the break leaves
 * holding indentation alone is cut back to the fence column: the indentation Enter carried down a
 * line that was then left empty would otherwise stay as spaces at its end.
 */
function codeLineBreak(state: EditorState, block: FencedBlock, head: number): TransactionSpec {
    const line = state.doc.lineAt(head)
    const col = head - line.from
    // Where the line's text starts, and where the code's own indentation does: at the fence column,
    // or nowhere on a line written short of it, whose spaces are none of the code's.
    const textFrom = line.text.length - line.text.trimStart().length
    const ownFrom = Math.min(block.fenceColumn, textFrom)
    const carried = line.text.slice(ownFrom, Math.max(ownFrom, Math.min(col, textFrom)))
    const insert = '\n' + ' '.repeat(block.fenceColumn) + carried
    const leavesIndentAlone = line.text.slice(0, col).trim() === ''
    const from = leavesIndentAlone ? line.from + Math.min(ownFrom, col) : head
    return { changes: { from, to: head, insert }, selection: { anchor: from + insert.length }, userEvent: 'input' }
}

/**
 * Enter with a caret at or left of a block opener's backticks: a new block above it, the caret in it.
 * A fence is never split, so the line above is the only place the key can open. On a bullet's own
 * opener line (form 1) the new block is a sibling bullet at its indent; above a prose block at the
 * margin it is an empty prose line. The caret goes onto the new line, unlike a plain bullet's Enter at
 * its start, because nothing can be typed at the start of a fence. Every other opener keeps the
 * in-block Enter: a block under a bullet's text (form 2), where a line above would be a blank soft
 * line of that bullet, and an inner pair of a code sample, whose surroundings are code.
 */
function enterBeforeOpener(view: Target, block: FencedBlock, line: { from: number; text: string }, head: number): boolean {
    if (!view.state.selection.main.empty || block.enclosed) return false
    const fence = fenceLineInfo(line.text)
    if (!fence || head > line.from + fence.col) return false
    const bullet = isBulletLine(line.text)
    if (!bullet && fence.col > 0) return false
    const lead = bullet ? line.text.slice(0, lineIndent(line.text)) + newBulletMarker(line.text) : ''
    dispatch(view, { changes: { from: line.from, insert: lead + '\n' }, selection: { anchor: line.from + lead.length }, userEvent: 'input' })
    return true
}

/** Shift-Enter inside a code block: the multiline continuation — in the code, the line break
 *  Enter makes. On the closing-fence line this opens a soft line AFTER the block (still the same bullet),
 *  the deliberate alternative to Enter's new-block-below. */
const shiftEnterInCode: StateCommand = (view) => {
    const { state } = view
    if (isBlockSelection(state)) return false // as for Enter
    if (caretContext(state) !== 'fenced-code') return false
    const head = state.selection.main.head
    const block = fencedBlockAt(state, head)
    if (!block) return false
    // On a fence line the newline goes after the fence, never inside its backticks.
    if (onFenceLine(view, block, head)) {
        const at = state.doc.lineAt(head).to
        const insert = '\n' + ' '.repeat(block.fenceColumn)
        dispatch(view, { changes: { from: at, insert }, selection: { anchor: at + insert.length }, userEvent: 'input' })
        return true
    }
    // In the code it is the line break Enter makes, the code's indentation kept.
    dispatch(view, codeLineBreak(state, block, head))
    return true
}

/** The 1-based line numbers of a block's opening and closing fences. */
function fenceLines(view: Target, block: FencedBlock): { opener: number; closer: number } {
    return { opener: view.state.doc.lineAt(block.from).number, closer: view.state.doc.lineAt(block.to).number }
}

/** Whether `pos` sits on a block's opening or closing fence line (as opposed to its content). */
function onFenceLine(view: Target, block: FencedBlock, pos: number): boolean {
    const n = view.state.doc.lineAt(pos).number
    const { opener, closer } = fenceLines(view, block)
    return n === opener || n === closer
}

/**
 * The 1-based lines the main selection covers. A caret covers its line; a range that ends at a
 * line's start has not reached that line (CodeMirror's `changeBySelectedLine` convention, and
 * the shape Shift+Down leaves: the head at column 0 of the line below the last one selected).
 */
function selectedLines(view: Target): { first: number; last: number } {
    const { state } = view
    const sel = state.selection.main
    const first = state.doc.lineAt(sel.from).number
    const toLine = state.doc.lineAt(sel.to)
    const last = !sel.empty && sel.to === toLine.from && toLine.number > first ? toLine.number - 1 : toLine.number
    return { first, last }
}

/**
 * Shift the whole fenced block (opener, content, closer) by `delta` columns, never below `floor`. A
 * fence pairs only with a closer at its own column, so indenting one fence line on its own dissolves
 * the block (found by the outliner invariant property test): on a fence line, Tab and Shift-Tab move
 * the block as a unit instead. The caret keeps its place on its line.
 */
function shiftFencedBlock(view: Target, block: FencedBlock, delta: number, floor: number): void {
    const { state } = view
    const first = state.doc.lineAt(block.from).number
    const last = state.doc.lineAt(block.to).number
    // As a unit: every line moves as far as the fence itself can, so the block keeps its shape. At its
    // floor the fence cannot move, and neither does anything in the block (a code line deeper than the
    // fence losing its indent alone could turn a fence-like line of a code sample into a closer).
    const amount = delta > 0 ? delta : -Math.min(-delta, Math.max(0, block.fenceColumn - floor))
    if (amount === 0) return
    const changes: ChangeSpec[] = []
    for (let n = first; n <= last; n++) {
        const line = state.doc.line(n)
        if (amount > 0) {
            changes.push({ from: line.from, insert: ' '.repeat(amount) })
        } else {
            // Only a blank line written without the column's spaces has less indent to give.
            const removable = Math.min(-amount, lineIndent(line.text))
            if (removable > 0) changes.push({ from: line.from, to: line.from + removable })
        }
    }
    if (changes.length === 0) return
    // Map the selection through the change set (assoc 1 keeps an end after spaces inserted at it).
    const set = state.changes(changes)
    const sel = state.selection.main
    dispatchKeeping(view, { changes: set, selection: EditorSelection.range(set.mapPos(sel.anchor, 1), set.mapPos(sel.head, 1)), userEvent: shiftEvent(delta) })
}

/** Whether the main selection (a caret included) reaches the block's opening or closing fence line. */
function selectionReachesFence(view: Target, block: FencedBlock): boolean {
    const { first, last } = selectedLines(view)
    const { opener, closer } = fenceLines(view, block)
    return (opener >= first && opener <= last) || (closer >= first && closer <= last)
}

/** Whether the main selection runs outside `block` (into prose above, or another block below). */
function selectionLeavesBlock(view: Target, block: FencedBlock): boolean {
    const sel = view.state.selection.main
    return sel.from < block.from || sel.to > block.to
}

/**
 * Whether 1-based lines `first`..`last` hold one fence of a block nested in `block` (an inner pair
 * of a code sample) without its partner.
 */
function splitsInnerPair(view: Target, block: FencedBlock, first: number, last: number): boolean {
    const { state } = view
    const outerStart = state.doc.lineAt(block.from).number - 1
    const outerEnd = state.doc.lineAt(block.to).number - 1
    const holds = (index: number) => index >= first - 1 && index <= last - 1
    return analysisFor(state).fencedBlocks.some((b) => b.start > outerStart && b.end < outerEnd && holds(b.start) !== holds(b.end))
}

/**
 * Tab / Shift+Tab over code (VS Code): at a caret, Tab inserts the indent where the caret is and
 * Shift+Tab removes one from the line; over a selection, every line it touches indents or outdents
 * and the selection stays on its text. Never replaces the selection, and never left of the fence
 * column.
 */
function indentCodeLines(view: Target, block: FencedBlock, delta: number): void {
    const { state } = view
    const sel = state.selection.main
    if (sel.empty && delta > 0) {
        // A blank line short of the fence column (written without the column's spaces, as other tools
        // write it) is drawn from the column, the caret at the code's start: the spaces it lacks go in
        // first, so Tab indents the code as it would on the padded line instead of pressing dead.
        const line = state.doc.lineAt(sel.head)
        const lacking = line.text.trim() === '' ? Math.max(0, block.fenceColumn - lineIndent(line.text)) : 0
        // A fence-like line of a code sample, indented past its partner's column, would stop pairing.
        dispatchKeeping(view, state.replaceSelection(' '.repeat(lacking) + INDENT))
        return
    }
    const { first, last } = selectedLines(view)
    // A range holding one fence of an inner pair without its partner is refused whole, by Tab and
    // Shift+Tab alike: moving the lines around the fence would change what the pair holds, and
    // moving the fence would stop it pairing.
    if (splitsInnerPair(view, block, first, last)) return
    const changes: ChangeSpec[] = []
    for (let n = first; n <= last; n++) {
        const line = state.doc.line(n)
        if (delta > 0) {
            changes.push({ from: line.from, insert: ' '.repeat(delta) })
        } else {
            const take = codeOutdentRange(line.text, block.fenceColumn, -delta)
            if (take) changes.push({ from: line.from + take.from, to: line.from + take.to })
        }
    }
    if (changes.length === 0) return
    const set = state.changes(changes)
    // Re-indenting code edits code, but never which lines are code: a fence-like line of a code sample
    // moved onto or off its partner's column would pair the fences differently.
    dispatchKeeping(view, { changes: set, selection: EditorSelection.range(set.mapPos(sel.anchor, 1), set.mapPos(sel.head, 1)), userEvent: shiftEvent(delta) })
}

/**
 * Tab inside a code block: code indentation ({@link indentCodeLines}). A fence line of a bullet's
 * block, or a selection reaching one, is the bullet's structure (Editor Content Rules → Keys inside
 * a block): a block never indents on its own, so the owning branch nests, fence and all, or nothing
 * moves when it has no previous sibling. A prose block's fence line moves the block as a unit.
 */
const tabInCode: StateCommand = declinesAsFocusKey((view) => {
    const { state } = view
    // A block selection is the outliner's, whichever line its head reached: replacing it with
    // code indentation would delete every selected block.
    if (isBlockSelection(state)) return false
    if (caretContext(state) !== 'fenced-code') return false
    const block = fencedBlockAt(state, state.selection.main.head)
    if (!block) return false
    // A range running out of the code: from its own block's bullet or continuation lines it is the
    // outliner's, and the block nests (indentBranch). Out into prose, or from prose into a bullet's
    // code, only this block would move; consumed, so focus never leaves the editor. In a code sample
    // that holds a fenced block of its own the code is the whole sample: a range leaving an inner pair
    // but not the sample is code indentation of every line it touches, held to the structure guard.
    const sample = block.enclosed ? (outermostFencedBlockAt(state, state.selection.main.head) ?? block) : block
    if (selectionLeavesBlock(view, sample)) return rangeBlockOwner(state) === null
    if (selectionLeavesBlock(view, block)) {
        indentCodeLines(view, sample, INDENT_UNIT)
        return true
    }
    if (selectionReachesFence(view, block)) {
        const { lines } = ctx(view)
        // An inner pair of a code sample belongs to no bullet: its lines are the sample's code.
        const owner = block.enclosed ? null : ownerBulletIndex(lines, state.doc.lineAt(block.from).number - 1)
        if (owner === null) {
            shiftFencedBlock(view, block, INDENT_UNIT, 0)
            return true
        }
        if (!canIndent(lines, owner)) return true // consume — never move focus
        dispatch(view, { changes: branchShift(view, lines, owner, indentDelta(lines, owner)), userEvent: 'input.indent' })
        return true
    }
    indentCodeLines(view, block, INDENT_UNIT)
    return true
})

/**
 * Shift-Tab inside a code block: remove code indentation ({@link indentCodeLines}), never left of
 * the fence column. On a fence line of a bullet's block, or a selection reaching one, the owning
 * branch outdents (a top-level owner becomes prose, its fence at column 0), after a block that a
 * paste left deeper than the owner's content column has first come back to it. A prose block's
 * fence line moves the block as a unit, never past column 0.
 */
const shiftTabInCode: StateCommand = declinesAsFocusKey((view) => {
    const { state } = view
    if (isBlockSelection(state)) return false // the outliner's selection, as for Tab
    if (caretContext(state) !== 'fenced-code') return false
    const block = fencedBlockAt(state, state.selection.main.head)
    if (!block) return false
    const sample = block.enclosed ? (outermostFencedBlockAt(state, state.selection.main.head) ?? block) : block
    if (selectionLeavesBlock(view, sample)) return rangeBlockOwner(state) === null // as for Tab
    if (selectionLeavesBlock(view, block)) {
        indentCodeLines(view, sample, -INDENT_UNIT)
        return true
    }
    if (selectionReachesFence(view, block)) {
        const { lines, index } = ctx(view)
        const openerIdx = state.doc.lineAt(block.from).number - 1
        // A caret on a form-1 opener (`- \`\`\``) is on the bullet line itself, which outdents as a
        // branch (outdentBranch); from the closer the owner path below reaches the same branch.
        if (!block.enclosed && index === openerIdx && isBulletLine(lines[openerIdx])) return false
        // An inner pair of a code sample belongs to no bullet: it moves as a unit or not at all.
        const owner = block.enclosed ? null : ownerBulletIndex(lines, openerIdx)
        // The floor is the owner's content column, never a shallower continuation line's indent:
        // a block sits at that column or comes back to it, whatever lies between it and its bullet.
        const floor = owner === null ? 0 : contentColumn(lines[owner])
        if (owner === null || block.fenceColumn > floor) {
            shiftFencedBlock(view, block, -INDENT_UNIT, floor)
            return true
        }
        if (canOutdent(lines, owner)) {
            dispatchKeeping(view, { changes: branchShift(view, lines, owner, outdentTarget(lines, owner) - lineIndent(lines[owner])), userEvent: 'delete.dedent' })
        } else {
            outdentPastRoot(view, lines, owner)
        }
        return true
    }
    indentCodeLines(view, block, -INDENT_UNIT)
    return true
})

/** The indent of the block a merge onto line `j` joins: the owning bullet's when `j` is a
 *  continuation line, else the line's own. Measuring a strand against a continuation's deeper indent
 *  let a merge orphan the removed bullet's child (found by the outliner invariant property test). */
function mergeTargetIndent(lines: string[], j: number): number {
    const owner = isBulletLine(lines[j]) ? j : ownerBulletIndex(lines, j)
    return lineIndent(lines[owner ?? j])
}

/** Merge the line at `head` (its caret position) up into the previous line: delete from the end of
 *  the previous line to `head`, landing the caret at that previous line's end (the text right of the
 *  caret rides up). Refused where the joined line pairs a fence differently: an opener with the joined
 *  text for its info string takes the next block's fence for its closer. The caller consumes the key. */
function mergeUp(view: Target, lineNumber: number, head: number): void {
    const prev = view.state.doc.line(lineNumber - 1)
    dispatchKeeping(view, { changes: { from: prev.to, to: head }, selection: { anchor: prev.to }, userEvent: 'delete' })
}

/** {@link mergeUp} between two lines of one code block: joining code edits the code on purpose, so it
 *  is not held to the check a join of two blocks is. */
function joinCodeUp(view: Target, lineNumber: number, head: number): void {
    const prev = view.state.doc.line(lineNumber - 1)
    dispatch(view, { changes: { from: prev.to, to: head }, selection: { anchor: prev.to }, userEvent: 'delete' })
}

/**
 * Merge the bullet at line `index` up into the block above ({@link mergeUp} from its content start),
 * carrying its own continuation lines and fenced block along: they are pulled right to the target's
 * content column when it is deeper than the merged bullet's, so they stay that block's content. On
 * text on the grid the target is never deeper (it is a sibling or the parent's line); on foreign text
 * a bullet can merge onto a deeper sibling (`    - x` above `  - c`), and without the shift the
 * merged block's soft line was left below the new content column and fell to the grandparent
 * (found by the foreign-grid invariant property test, ADR 0067).
 */
function mergeBlockUp(view: Target, lines: string[], index: number, targetContentColumn: number): void {
    const { state } = view
    const line = state.doc.line(index + 1)
    const contentFrom = line.from + contentStart(lines[index])
    const prev = state.doc.line(index)
    const changes: ChangeSpec[] = [{ from: prev.to, to: contentFrom }]
    const delta = targetContentColumn - contentColumn(lines[index])
    if (delta > 0) {
        const bodyEnd = blockBodyEnd(lines, index)
        for (let j = index + 1; j <= bodyEnd; j++) changes.push({ from: offsetOfLine(view, j), insert: ' '.repeat(delta) })
    }
    dispatchKeeping(view, { changes, selection: { anchor: prev.to }, userEvent: 'delete' }) // refused where a fence would pair differently
}

/**
 * A fence line is structure, not content: joining a neighbouring line onto it (or it onto a
 * neighbour) turns a bare closer into an info-string opener, or splices a bullet into the fence, and
 * the block dissolves. So at a fence edge the joining keys are consumed: Backspace at the clamp of an
 * opener or closer line, and Delete at the end of an opener, a closer, or the last content line
 * before the closer. Found by the outliner invariant property test; Logseq likewise never lets a
 * join cross a code block's edge. A delete in a fence line's indent, the word and line deletes and a
 * selection are held to the same rule by the fence delete guard (`deletionBreaksFence`,
 * fence-guard.ts). A fence-like line in the [[Frontmatter]] is YAML text, which these rules leave to
 * the frontmatter's own keys and the defaults.
 */
function fenceEdges(view: Target): { block: FencedBlock; lineNumber: number; first: number; last: number } | null {
    const { state } = view
    if (!state.selection.main.empty) return null
    const head = state.selection.main.head
    const block = fencedBlockAt(state, head)
    if (!block) return null
    return {
        block,
        lineNumber: state.doc.lineAt(head).number,
        first: state.doc.lineAt(block.from).number,
        last: state.doc.lineAt(block.to).number,
    }
}

const backspaceAtFenceEdge: StateCommand = (view) => {
    const { state } = view
    const sel = state.selection.main
    if (lineInFrontmatter(state, sel.head) || !sel.empty) return false
    const head = sel.head
    const line = state.doc.lineAt(head)
    // Only a caret in the structural margin (at or left of the first content character) is a join.
    const margin = lineIndent(line.text) + (isBulletLine(line.text) ? markerLength(line.text) : 0)
    if (head - line.from > margin) return false
    const edges = fenceEdges(view)
    if (edges && (edges.lineNumber === edges.first || edges.lineNumber === edges.last)) return true
    // The line after a closer: joining its CONTENT onto the closer would turn the closer into an
    // opener. A line with nothing after its margin (an empty bullet, a blank soft line) has nothing
    // to join, so its own rule applies: the empty bullet deletes as a block, caret at the closer's end.
    if (line.text.slice(margin).trim() === '') return false
    if (line.number > 1) {
        const previous = state.doc.line(line.number - 1)
        const block = fencedBlockAt(state, previous.from)
        if (block && state.doc.lineAt(block.to).number === previous.number) return true
    }
    return false
}

const deleteAtFenceEdge: StateCommand = (view) => {
    const { state } = view
    const sel = state.selection.main
    if (lineInFrontmatter(state, sel.head) || !sel.empty) return false
    const head = sel.head
    const line = state.doc.lineAt(head)
    if (head !== line.to) return false
    const edges = fenceEdges(view)
    if (edges) {
        const { lineNumber, first, last } = edges
        if (lineNumber === first || lineNumber === last || lineNumber === last - 1) return true
    }
    // The line before an opener: joining the opener onto it would move the fence off its column.
    if (line.number < state.doc.lines) {
        const next = state.doc.line(line.number + 1)
        const block = fencedBlockAt(state, next.from)
        if (block && state.doc.lineAt(block.from).number === next.number) return true
    }
    return false
}

/**
 * Backspace inside a code block. At/left of the fence column (cursor in the leading whitespace) it
 * MERGES the line up — the text right of the caret rides up to the end of the line above — rather than
 * deleting the indent (which would pull content left of the fence). Within extra code indentation it
 * falls through to the default (delete one space, still ≥ the fence column). It never merges non-empty
 * content into the opening fence line (that would corrupt the fence).
 */
const backspaceInCode: StateCommand = (view) => {
    const { state } = view
    if (caretContext(state) !== 'fenced-code') return false
    const sel = state.selection.main
    if (!sel.empty) return false // let the default delete the selection
    const block = fencedBlockAt(state, sel.head)
    if (!block) return false
    const line = state.doc.lineAt(sel.head)
    const caretColumn = sel.head - line.from
    if (line.text.slice(0, caretColumn).trim() !== '') return false // text to the left → normal delete
    if (caretColumn > block.fenceColumn) return false // extra code indent → default deletes one space
    if (line.number <= 1) return true // nothing above to merge into
    const openerLineNumber = state.doc.lineAt(block.from).number
    const previousIsOpener = line.number - 1 === openerLineNumber
    if (previousIsOpener && line.text.trim() !== '') return true // don't append content onto the fence
    // Merge from the content boundary (first non-whitespace), not the raw caret — so a caret parked in
    // the leading indent of an empty/under-typed row can't leave that whitespace dangling on the line
    // above (it would surface as a stray trailing space).
    joinCodeUp(view, line.number, line.from + lineIndent(line.text))
    return true
}

/**
 * Backspace at the content-column boundary of an outliner continuation line (a non-bullet line under
 * a bullet — e.g. a Shift+Enter soft line). Mirrors the code-block rule: the caret can never delete
 * left of the content-column clamp. Within the content it deletes normally; in any extra indent it
 * deletes one space down to the clamp; at (or anywhere left of) the clamp it MERGES the line's content
 * up to the end of the line above — dropping the structural indent so nothing strays into the margin.
 */
const backspaceInContinuation: StateCommand = (view) => {
    const { state } = view
    const sel = state.selection.main
    if (!sel.empty) return false
    const cont = continuationAt(view)
    if (!cont) return false // a bullet's own line, code, or standalone prose → default (or backspaceInCode)
    const { index, line, lineFrom, head, floor } = cont
    const indentLen = line.length - line.trimStart().length // first non-whitespace column
    const caretColumn = head - lineFrom
    if (caretColumn > indentLen) return false // caret is within the content → normal delete
    if (caretColumn > floor) return false // extra indent above the clamp → default deletes one space
    if (index < 1) return false
    // Merge from the content boundary (not the raw caret): joins the content to the end of the line
    // above and removes the whole indent, so a caret parked left of the clamp can't leave stray spaces.
    mergeUp(view, index + 1, lineFrom + indentLen)
    return true
}

/**
 * An empty bullet with a subtree and no block above to re-flow it under: the line goes and the
 * subtree is pulled up to the top level, the caret at its first line's content start (the same
 * landing as deleting the group's first block line). Healed from the line down: the line above is a
 * boundary or prose, never a parent.
 *
 * Folded, the children that would be pulled up are hidden: the fold opens and nothing else
 * happens, and the next Backspace pulls them up where the person can see them (Editor Content
 * Rules → Folds). No key changes hidden lines.
 */
function pullSubtreeUp(view: Parameters<StateCommand>[0], lines: readonly string[], index: number, lineFrom: number): void {
    const fold = foldOfBullet(view.state, index + 1)
    if (fold) {
        dispatch(view, { effects: unfoldEffect.of(fold), userEvent: 'fold' })
        return
    }
    const rest = healAfterRangeDelete(lines.slice(index + 1), 0).lines
    // The heal moves a form-2 fence with its owner; with the owner gone and nothing above, the
    // fence would keep the owner's column. It is top-level code now: to column 0, fences paired.
    const fence = fencedBlocks(rest).find((b) => b.start === 0)
    if (fence && !isBulletLine(rest[0]) && lineIndent(rest[0]) > 0) {
        rest.splice(0, fence.end + 1, ...shiftLines(rest.slice(0, fence.end + 1), -lineIndent(rest[0])))
    }
    const healed = [...lines.slice(0, index), ...rest]
    const first = rest[0]
    const anchor = lineFrom + lineIndent(first) + (isBulletLine(first) ? markerLength(first) : 0)
    const change = minimalReplacement(view.state.doc.toString(), healed.join('\n'))
    dispatch(view, { changes: change ?? [], selection: { anchor }, userEvent: 'delete' })
}

/**
 * Backspace on an **empty bullet** (no content after the `- ` / `- [ ] ` marker, caret at its end):
 * delete the whole bullet as a block rather than nibbling the marker character-by-character, and land
 * the caret at the end of the previous line's content (its sibling or parent block above) — the
 * standard outliner merge-up. Any descendant lines below are left in place (they re-flow under the
 * block above). A non-empty bullet, or a caret not at the marker end, falls through to the default.
 *
 * With **nothing mergeable above** — the top of the document, or a group boundary (a blank line, a
 * heading, prose, a fence) on the line above — there is no block for the children to re-flow under.
 * An empty bullet **with a subtree** is then removed and its subtree healed up a level, exactly as
 * deleting the line as a selection would ({@link healAfterRangeDelete}); one with no subtree drops
 * its marker at the top of the document, and elsewhere joins the boundary line as before. Dropping
 * the marker, or merging the line away onto a blank, used to leave the children under a line that
 * is no parent, an orphan (indented, then the parent backspaced away — seen on a phone, 2026-09-13
 * at the top of the document and 2026-09-14 under a blank line).
 *
 * The first body line under the [[Frontmatter]] is the top of the document here. The block above
 * it is opaque, so it is never a merge target, and its closer may not be joined onto at all
 * (`frontmatter-boundary.ts`) - so the join the boundary case falls back to was refused, and the
 * last bullet under a block could not be deleted (2026-09-15). Dropping the marker leaves the
 * caret on its own line below the closer, which the YAML never notices.
 */
const backspaceEmptyBullet: StateCommand = (view) => {
    const { lines, index, line, lineFrom, head } = ctx(view)
    if (!view.state.selection.main.empty) return false
    // A bullet-shaped line of a code block is code: the default deletes a character, as in any code.
    if (caretContext(view.state) === 'fenced-code') return false
    if (!isBulletLine(line) || bulletContent(line) !== '') return false // only a truly empty bullet
    if (head !== lineFrom + line.length) return false // caret must be at the marker's end
    const top = index < 1 || index === frontmatterLines(lines)
    if (top || !mergeTargetAbove(lines, index)) {
        const { end } = branchRange(lines, index)
        if (lines.slice(index + 1, end + 1).some((l) => l.trim() !== '')) {
            pullSubtreeUp(view, lines, index, lineFrom)
            return true
        }
        if (top) {
            // Nothing above to merge into: drop the marker so the line becomes empty prose. Letting the
            // default nibble one character would leave `-` or `- [x]`, a line that is no longer a bullet
            // but still looks like one (found by the outliner invariant property test).
            dispatch(view, { changes: { from: lineFrom, to: lineFrom + line.length, insert: '' }, selection: { anchor: lineFrom }, userEvent: 'delete' })
            return true
        }
    }
    if (mergeWouldStrand(lines, index, mergeTargetIndent(lines, index - 1))) return true // refuse: would orphan a child
    mergeUp(view, index + 1, head)
    return true
}

/**
 * Backspace at the content-column start of a **non-empty** bullet (ADR 0021, Logseq-style merge): join
 * the bullet's content onto the block on the line directly above — dropping this bullet's marker — as
 * long as that line is a mergeable member of the same [[Outliner Block Group]]. Descendant lines keep
 * their indentation and re-derive their parent. At the group's top boundary the key is consumed (the
 * merge never crosses a heading / prose / blank), rather than nibbling the marker.
 */
const backspaceMergeBullet: StateCommand = (view) => {
    const { state } = view
    if (!state.selection.main.empty) return false
    if (caretContext(state) === 'fenced-code') return false
    const { lines, index, line, lineFrom, head } = ctx(view)
    if (!isBulletLine(line) || bulletContent(line) === '') return false // empty bullet → backspaceEmptyBullet
    const contentFrom = lineFrom + contentStart(line)
    if (head !== contentFrom) return false // caret must be exactly at the content start
    if (!mergeTargetAbove(lines, index)) return true // group boundary — consume, no cross-boundary merge
    const targetIndent = mergeTargetIndent(lines, index - 1)
    if (mergeWouldStrand(lines, index, targetIndent)) return true // refuse: would orphan a child
    mergeBlockUp(view, lines, index, targetIndent + MARKER_WIDTH)
    return true
}

/**
 * Delete at the end of a block's line (ADR 0021): pull the next block's content up onto this line —
 * the forward twin of {@link backspaceMergeBullet} — when the next line is a mergeable member of the same
 * [[Outliner Block Group]]. Its descendants re-flow under this block. Consumed at the group's bottom edge.
 * The line may be the bullet's own line or one of its continuations: a soft line is still part of the
 * block, and letting the default join splice the next bullet's indent and marker into it produced an
 * orphan (found by the outliner invariant property test).
 */
const deleteMergeNext: StateCommand = (view) => {
    const { state } = view
    if (!state.selection.main.empty) return false
    if (caretContext(state) === 'fenced-code') return false
    const { lines, index, line, lineFrom, head } = ctx(view)
    const owner = isBulletLine(line) ? index : ownerBulletIndex(lines, index)
    if (owner === null) return false // prose, not part of a block
    if (head !== lineFrom + line.length) return false // caret must be at the end of the line
    const nextIdx = index + 1
    if (!mergeTargetAbove(lines, nextIdx) || !isMergeableSource(lines, nextIdx)) return true // boundary → consume
    if (fencedBlockAt(state, state.doc.line(nextIdx + 1).from)) return true // a fence opener is structure, never content
    // The merged content joins the OWNER block, so its children are measured against the owner's indent.
    if (mergeWouldStrand(lines, nextIdx, lineIndent(lines[owner]))) return true // refuse: would orphan a child
    if (isBulletLine(lines[nextIdx])) {
        mergeBlockUp(view, lines, nextIdx, contentColumn(lines[owner]))
        return true
    }
    const nextLine = state.doc.line(nextIdx + 1)
    mergeUp(view, nextIdx + 1, nextLine.from + lineIndent(nextLine.text))
    return true
}

/**
 * Backspace/Delete over a selection that lies on the code lines of one fenced block, between its
 * fences: the plain delete, which the fence pad holds to the fence column. Code is not an outline.
 * Healed as one ({@link healRangeDelete}), a range starting on an empty code line written without the
 * column's spaces left the code at column 0, where it ended the block, and the heal then re-indented
 * the closer and the lines around the block. A range that would break an inner pair's fence is left
 * to the heal, which refuses it.
 */
const deleteRangeInCode: StateCommand = (view) => {
    const { state } = view
    const sel = state.selection.main
    if (state.selection.ranges.length !== 1 || sel.empty) return false
    const first = state.doc.lineAt(sel.from)
    const last = state.doc.lineAt(sel.to)
    if (first.number === last.number) return false // within one line: the ordinary delete
    const block = outermostFencedBlockAt(state, sel.from)
    if (!block || first.from <= block.from || last.to >= block.to) return false
    if (deletionBreaksFence(state, sel.from, sel.to)) return false
    view.dispatch(state.update(state.replaceSelection(''), { userEvent: 'delete.selection' }))
    return true
}

/** Backspace/Delete over a selection: inside one block's code the plain delete, else the outline's heal. */
const rangeDeleteHeal: StateCommand = (view) => deleteRangeInCode(view) || healRangeDelete(view)

/**
 * Backspace/Delete over a MULTI-LINE selection (ADR 0021): after the raw deletion, heal the outliner
 * structure so the delete can't leave orphaned blocks or a blank-line artifact — remove a whitespace-only
 * line formed at the join, and re-indent any block that jumped more than one level below its new parent.
 * Single-line selections (and carets) fall through to the defaults / the caret-specific commands.
 */
const healRangeDelete: StateCommand = (view) => {
    const { state } = view
    if (state.selection.ranges.length !== 1) return false // leave multi-cursor to the default
    const sel = state.selection.main
    if (sel.empty) return false
    if (state.doc.lineAt(sel.from).number === state.doc.lineAt(sel.to).number) return false // within one line → ordinary delete
    // A range ending in a fence's indent, or starting at a code line's end and ending at a closer's
    // indent, would move that fence alone or join a line onto it: refused, as the fence-edge keys
    // refuse a caret there. A range taking any of the fence's own text deletes it on purpose.
    if (deletionBreaksFence(state, sel.from, sel.to)) return true

    const text = state.doc.toString()
    const from = sel.from
    let lines = (text.slice(0, from) + text.slice(sel.to)).split('\n')
    // Line index + column of the caret (the deletion point) in the post-delete text.
    let acc = 0
    let caretLine = 0
    for (let i = 0; i < lines.length; i++) {
        if (acc + lines[i].length >= from) {
            caretLine = i
            break
        }
        acc += lines[i].length + 1
    }
    // A range from prose over a bullet's marker makes that bullet prose: its own lines come to the margin
    // with its text and its children come up a level, as the bullet button leaves the list.
    const toLine = state.doc.lineAt(sel.to)
    const first = state.doc.lineAt(from).number - 1
    lines = applyLeaveListCuts(lines, cutsAfterBulletIntoProse(text.split('\n'), first, toLine.number - 1, sel.to - toLine.from), first - (toLine.number - 1))
    // Drop the blank artifact at the join and heal orphans across the caret's group (shared with cut).
    // A range from one line's start to a later line's start leaves no artifact: the line after it, as it was.
    const wholeLines = from === state.doc.lineAt(from).from && sel.to === toLine.from
    ;({ lines, caretLine } = healAfterRangeDelete(lines, caretLine, wholeLines))

    // Caret lands at the end of the deleted block's previous sibling (same indent) or parent (shallower)
    // — skipping the sibling's own descendants — or at the group start if the first block line was deleted.
    // Resolved in the ORIGINAL doc: the target survives the delete (it sits above `from`), so its offset is
    // unchanged in the result — which is robust whether the deletion was in the middle or at the very end.
    const origLines = text.split('\n')
    const origBlocks = fencedBlocks(origLines)
    const origInFence = opaqueLineFlags(origLines, origBlocks)
    const origOpeners = formOneOpeners(origLines, origBlocks)
    const fromIdx = state.doc.lineAt(from).number - 1
    const R = lineIndent(origLines[fromIdx])
    let target = -1
    for (let j = fromIdx - 1; j >= 0; j--) {
        if (origInFence[j] && !origOpeners.has(j)) continue // fenced content is opaque; a form-1 opener is a bullet
        if (origLines[j].trim() === '' || isHeadingLine(origLines[j])) break // group boundary → before the group
        const ind = lineIndent(origLines[j])
        if (ind > R) continue // a descendant/continuation of an earlier block — skip past it
        if (isBulletLine(origLines[j])) target = j // a sibling (== indent) or parent (< indent) bullet
        break
    }
    const finalText = lines.join('\n')
    let caret: number
    if (target >= 0) {
        let off = 0
        for (let i = 0; i < target; i++) off += origLines[i].length + 1
        caret = off + origLines[target].length // end of the surviving previous sibling / parent
    } else {
        // The first block line was deleted: the caret lands at the content start of the block now
        // heading the group (never in its marker margin, which the caret clamp forbids).
        caret = Math.min(from, finalText.length)
        const headLine = lines[caretLine] ?? ''
        if (isBulletLine(headLine) && caret === finalText.length - lines.slice(caretLine).join('\n').length)
            caret += lineIndent(headLine) + markerLength(headLine)
    }
    // Dispatch a minimal change (shared prefix/suffix trimmed) so scroll/other state isn't disturbed.
    let p = 0
    while (p < text.length && p < finalText.length && text[p] === finalText[p]) p++
    let suf = 0
    while (suf < text.length - p && suf < finalText.length - p && text[text.length - 1 - suf] === finalText[finalText.length - 1 - suf]) suf++
    dispatch(view, {
        changes: { from: p, to: text.length - suf, insert: finalText.slice(p, finalText.length - suf) },
        selection: { anchor: caret },
        userEvent: 'delete',
    })
    return true
}

/**
 * Mod-Enter inside a code block: leave it. In a bullet's block a sibling bullet opens after the
 * closing fence (the same lead Enter-at-the-closer uses). In a prose block the caret moves to the
 * start of the line directly below the closer when that line is empty, otherwise a fresh empty line
 * is inserted there (content directly after the closer, or the end of the document).
 */
const breakoutFromCode: StateCommand = (view) => {
    const { state } = view
    if (caretContext(state) !== 'fenced-code') return false
    // From a code sample that holds a fenced block of its own, leaving is leaving the whole sample: the
    // lines around the inner pair are code too.
    const block = outermostFencedBlockAt(state, state.selection.main.head)
    if (!block) return false
    const closerLine = state.doc.lineAt(block.to)
    const { lines } = ctx(view)
    const lead = leadAfterBlock(lines, state.doc.lineAt(block.from).number - 1, block.fenceColumn)
    if (lead !== '') {
        const insert = '\n' + lead
        dispatch(view, { changes: { from: closerLine.to, insert }, selection: { anchor: closerLine.to + insert.length }, userEvent: 'input' })
        return true
    }
    const below = closerLine.number < state.doc.lines ? state.doc.line(closerLine.number + 1) : null
    if (below && below.text.trim() === '') {
        dispatch(view, { selection: { anchor: below.from }, userEvent: 'select' })
        return true
    }
    dispatch(view, { changes: { from: closerLine.to, insert: '\n' }, selection: { anchor: closerLine.to + 1 }, userEvent: 'input' })
    return true
}


/**
 * A prose line entering the list, as Tab and the task toggle make it, behind `marker` (`- ` or
 * `- [ ] `). A continuation becomes a child of the bullet it continues, one level under it, whatever
 * extra indent it carried (a Tab on a soft line adds code-style indentation, which is not a nesting
 * level); any other line becomes a block at column 0, its spaces dropped (kept, they would make an
 * indented bullet under nothing, or one off the grid). A prose line bounds an outliner group, so the
 * bullets after it may start indented (the "allowable orphan" a Ctrl+Enter split leaves); once the
 * line is a block the two groups are one, and the lines below are healed to one level under it at
 * most, as a range delete heals. The caret keeps its character of the text, or the marker's end when
 * it sat in the indent; a range collapses to its head.
 */
function enterList(view: Target, marker: string): void {
    const { lines, index, line, lineFrom, head } = ctx(view)
    const owner = ownerBulletIndex(lines, index)
    const indent = owner !== null && continuationColumn(lines, index) > 0 ? lineIndent(lines[owner]) + INDENT_UNIT : 0
    const text = line.trimStart()
    const next = `${' '.repeat(indent)}${marker}${text}`
    const merged = lines.slice()
    merged[index] = next
    const blocks = fencedBlocks(merged)
    // To a bare blank line or a heading, as a range delete heals: an indented soft line is inside its block.
    const groupEnd = healSpan(merged, index, blocks).end
    // The heal starts at the new block, whose own ancestors sit above the range: it may keep its indent.
    const healed = healOrphanIndent(merged, index, groupEnd, blocks, indent)
    const changes: ChangeSpec[] = [{ from: lineFrom, to: lineFrom + line.length, insert: next }]
    for (let j = index + 1; j <= groupEnd; j++) {
        if (healed[j] === lines[j]) continue
        const ln = view.state.doc.line(j + 1)
        changes.push({ from: ln.from, to: ln.to, insert: healed[j] })
    }
    const textCaret = Math.max(0, head - lineFrom - (line.length - text.length))
    dispatch(view, { changes, selection: { anchor: lineFrom + indent + marker.length + textCaret } })
}

export const toggleTask: StateCommand = (view) => {
    // A block selection: every block it highlights cycles from its own state, as Logseq's cycle-todos!
    // cycles every selected block, and the selection stays on the same whole lines.
    const selectedTasks = blockSelectionTaskLines(view.state)
    if (selectedTasks) return cycleTasksAt(view, selectedTasks)
    const { index, line } = ctx(view)
    // A range across one block's lines acts on that block, as Tab does (Logseq): its bullet cycles.
    const owner = rangeBlockOwner(view.state)
    if (owner !== null) return cycleTaskAt(view, owner)
    // A heading, a code line, frontmatter, a form-1 opener and an unterminated fence line are refused
    // — see task-toggleable.ts, which the Command Bar shares so its button is disabled exactly where
    // this returns false.
    if (!taskToggleable(view.state)) return false
    if (!isBulletLine(line)) {
        // Prose becomes a task where Tab would make it a block (enterList).
        enterList(view, '- [ ] ')
        return true
    }
    return cycleTaskAt(view, index)
}

/**
 * Cycle the task state of bullet line `index` (plain → `[ ]` → `[x]` → plain), the selection kept
 * on its text through the smallest change. Refused on a form-1 opener: the task marker would push its
 * fence off the content column, where its closer no longer pairs with it.
 *
 * The step to `[x]` ticks every task nested under the line in the same transaction
 * (`task-cascade.ts`); the other two steps make or remove a task and bring nothing with them.
 */
function cycleTaskAt(view: Target, index: number): boolean {
    // The editor analysis's pairing, as the Command Bar's gate reads it: a fence just typed on its own
    // line is held pending, and the form-1 block it would otherwise re-pair is still shown whole.
    const analysis = analysisFor(view.state)
    if (formOneOpeners(analysis.lines, analysis.fencedBlocks).has(index)) return false
    const line = view.state.doc.line(index + 1)
    const next = cycleTask(line.text)
    const change = minimalReplacement(line.text, next)
    if (!change) return true
    const nested = lineWriteChanges(analysis.lines, nestedTaskWrites(analysis.lines, index, next, analysis.fencedBlocks))
    const set = view.state.changes([{ from: line.from + change.from, to: line.from + change.to, insert: change.insert }, ...nested])
    dispatch(view, { changes: set, selection: view.state.selection.map(set, 1) })
    return true
}

/** Cycle the task state of every bullet line in `indexes` together, the block selection kept whole. */
function cycleTasksAt(view: Target, indexes: number[]): boolean {
    if (indexes.length === 0) return false
    const { state } = view
    const changes: ChangeSpec[] = []
    for (const index of indexes) {
        const line = state.doc.line(index + 1)
        const change = minimalReplacement(line.text, cycleTask(line.text))
        if (change) changes.push({ from: line.from + change.from, to: line.from + change.to, insert: change.insert })
    }
    const set = state.changes(changes)
    const main = state.selection.main
    const from = set.mapPos(state.doc.lineAt(main.from).from, -1)
    const to = set.mapPos(state.doc.lineAt(main.to).to, 1)
    const forward = main.head >= main.anchor
    dispatch(view, { changes: set, selection: EditorSelection.single(forward ? from : to, forward ? to : from) })
    return true
}

/**
 * The bullet toggle (`editor.toggleBullet`, the Command Bar's bullet button, which no key runs). A
 * line that is not a bullet becomes one where Tab would make it a block, a blank line included. A
 * bullet at column 0 becomes prose as Shift+Tab past the root makes it, its children coming up a
 * level. Refused on a nested bullet, a heading, code, frontmatter, a table row and a block selection,
 * and where leaving the list would pair a fence differently or move the frontmatter
 * (`canLeaveList`). The Command Bar greys its button by the same predicate (task-toggleable.ts), so
 * a live button always acts.
 */
export const toggleBullet: StateCommand = (view) => {
    if (!bulletToggleable(view.state)) return false
    const bullet = toggledBullet(view.state)
    if (bullet === null) enterList(view, '- ')
    else outdentPastRoot(view, ctx(view).lines, bullet)
    return true
}

/** The 0-based lines a line move carries, first to last. */
interface MovedSpan {
    first: number
    last: number
}

/**
 * The lines CodeMirror's own line move carries: every line the main selection touches
 * ({@link selectedLines}, which reads a range ending at a line's start as CodeMirror's
 * `selectedLineBlocks` does), not only the caret's. So the line it swaps them with lies beyond the range.
 */
function movedSpan(view: Target): MovedSpan {
    const { first, last } = selectedLines(view)
    return { first: first - 1, last: last - 1 }
}

/** The line the move swaps `span` with: -1, or past the last line, where there is none. */
function swappedLine(span: MovedSpan, dir: 'up' | 'down'): number {
    return dir === 'up' ? span.first - 1 : span.last + 1
}

/**
 * Whether `span` holds one fence of a block without the other: moving it carries that fence across
 * the swapped line, which leaves the block or enters it.
 */
function carriesFenceAlone(span: MovedSpan, blocks: readonly FencedBlockRange[]): boolean {
    const carried = (line: number) => line >= span.first && line <= span.last
    return blocks.some((block) => carried(block.start) !== carried(block.end))
}

/**
 * Workflowy-style visual-traversal move (ADR 0021), confined to the caret's [[Outliner Block Group]].
 * The structural decision (dive / swap / promote / consume) is the pure {@link computeMove}; this adapter
 * just resolves the branch root (the owning bullet, even when the caret sits on a continuation line) and
 * applies the resulting single-span edit. The caret's line, the selection's head, picks the path: in
 * prose the move is CodeMirror's own line move, judged first from every line it carries, and in a
 * block's code nothing moves.
 */
function moveBranch(view: Target, dir: 'up' | 'down'): boolean {
    const { lines, index, head, lineFrom } = ctx(view)
    // [[Frontmatter]] does not move. The key is still consumed, or CodeMirror's own moveLine
    // would do it instead - and carrying `title:` past the closing delimiter turns it into body
    // text, silently changing the [[Concept]] the document answers to.
    if (caretContext(view.state) === 'frontmatter') return true
    if (caretContext(view.state) === 'fenced-code') {
        // A fence line moves with its owning bullet's branch below; a prose fence's edges consume the key.
        const block = fencedBlockAt(view.state, head)
        if (!block) return false
        const first = view.state.doc.lineAt(block.from).number - 1
        const last = view.state.doc.lineAt(block.to).number - 1
        const onFence = index === first || index === last
        // A line of code is not a block, and no line of it moves (decided 2026-12-03): the key is
        // consumed, or CodeMirror's own line move would swap the code's lines.
        if (!onFence) return true
        // An inner pair's fence belongs to no bullet, so it never moves the outline.
        if (block.enclosed || ownerBulletIndex(lines, index) === null) return true
    }
    const root = ownerBulletIndex(lines, index)
    if (root === null) {
        // Prose: the default moveLine applies, unless it would carry the selected lines across a fence
        // line and dissolve the block (a prose line right after a closer moved up into it, or before an
        // opener moved down), or carry a fence without its partner. Same rule as inside code.
        const span = movedSpan(view)
        const neighbour = swappedLine(span, dir)
        if (neighbour >= 0 && neighbour < lines.length) {
            if (fencedBlockAt(view.state, offsetOfLine(view, neighbour))) return true
            // Nor into an outliner group: swapping a prose line with a bullet or continuation line would
            // drop the prose inside the tree and leave the block below it without its parent.
            if (isBulletLine(lines[neighbour]) || continuationColumn(lines, neighbour) > 0) return true
        }
        // Nor out of one: a range from prose into a tree carries some of its lines raw, and the bullets
        // it takes, or leaves behind, lose their parent. The default move carries prose only, each line
        // read as the swapped line is, and a code block in the range by its opener: a bullet's block,
        // carried without its bullet, would leave it.
        const { fencedBlocks: blocks, outline } = analysisFor(view.state)
        for (let i = span.first; i <= span.last; i++) {
            const around = fencedBlocksAtLine(blocks, i)
            if (around && i !== around.outer.start) continue
            if (isBulletLine(lines[i])) return true
            // A line indented less than the marker reaches no bullet's column (as in the caret clamp).
            if (lineIndent(lines[i]) >= MARKER_WIDTH && continuationColumn(lines, i, outline) > 0) return true
        }
        return carriesFenceAlone(span, blocks)
    }
    const edit = computeMove(lines, root, index, head - lineFrom, dir)
    if (!edit) return true // group boundary — consume, don't move the caret
    const from = offsetOfLine(view, edit.fromLine)
    const to = view.state.doc.line(edit.toLine + 1).to
    // The moved branch stays in the document and the lines it passes go round it (anchored-move.ts), so
    // a word a peer types into it at the same moment stays in it and its fold and bookmarks map through.
    const branch = branchRange(lines, root, [...analysisFor(view.state).fencedBlocks])
    const anchored = anchoredMove(lines, edit.fromLine, edit.toLine, edit.text, branch.start, branch.end)
    const replace: TransactionSpec = { changes: { from, to, insert: edit.text }, selection: { anchor: from + edit.caretOffset }, userEvent: 'move' }
    dispatchMove(view, replace, anchored)
    return true
}

/**
 * Dispatch a branch move as `anchored` changes where they leave the very text `replace` does, and as
 * the replace otherwise: the filters (the fence guard) judge a change by its shape, and may answer
 * line-at-a-time re-indentation of a fence differently from the replace.
 */
function dispatchMove(view: Target, replace: TransactionSpec, anchored: ChangeSpec[] | null): void {
    if (anchored) {
        const tr = view.state.update({ ...replace, changes: anchored })
        if (tr.newDoc.eq(view.state.update(replace).newDoc) && keepsStructure(view.state, tr)) return view.dispatch(tr)
    }
    dispatchKeeping(view, replace)
}

/** Move the caret's branch up one visual row within its group (Command-shaped for reuse). */
export const moveBranchUp: StateCommand = (view) => moveBranch(view, 'up')
/** Move the caret's branch down one visual row within its group (Command-shaped for reuse). */
export const moveBranchDown: StateCommand = (view) => moveBranch(view, 'down')

/**
 * Escape gives the keyboard back to the page (VS Code). Inside a modal dialog (the Task Editor's
 * description and comments) the key is the dialog's to close it, so it is left unhandled: CodeMirror
 * then neither blurs nor prevents it, and the dialog, which ignores an Escape something inside it
 * already took, closes on the one press. A popover open in the editor binds Escape ahead of this, so
 * the first press still closes only that.
 */
const blurEditor: Command = (view) => {
    if (view.dom.closest('[aria-modal="true"]')) return false
    view.contentDOM.blur()
    return true
}

/**
 * Mod+. folds or unfolds the bullet the caret is in, or, on a bullet with no children, the nearest
 * bullet above whose branch holds it (Logseq; Editor Content Rules → Folds). Consumed everywhere, so
 * the browser never acts on the chord.
 */
export const toggleFoldAtCaret: StateCommand = (view) => {
    const { state } = view
    const lines = state.doc.toString().split('\n')
    const index = state.doc.lineAt(state.selection.main.head).number - 1
    const owner = ownerBulletIndex(lines, index)
    if (owner === null) return true
    for (let j = owner; j >= 0; j--) {
        if (!isBulletLine(lines[j]) || (j < owner && branchRange(lines, j).end < owner)) continue
        if (!isFoldableBullet(state, j + 1)) continue
        const spec = toggleBulletFoldSpec(state, j + 1)
        if (spec) dispatch(view, spec)
        return true
    }
    return true
}

/**
 * Enter at the end of a folded bullet's text (its own line, or the last of its soft lines or its code
 * block) starts a sibling below the hidden branch, not a child inside it, where it would be hidden as
 * it is made (Logseq).
 */
const enterAtFold: StateCommand = (view) => {
    const { state } = view
    const range = state.selection.main
    if (!range.empty) return false
    let fold: { from: number; to: number } | null = null
    foldedRanges(state).between(range.head, range.head, (from, to) => {
        if (from === range.head) fold = { from, to }
    })
    if (!fold) return false
    const { from, to } = fold
    const lines = state.doc.toString().split('\n')
    const owner = ownerBulletIndex(lines, state.doc.lineAt(from).number - 1)
    if (owner === null || !foldOfBullet(state, owner + 1)) return false
    const bullet = lines[owner]
    const insert = '\n' + bullet.slice(0, lineIndent(bullet)) + newBulletMarker(bullet)
    dispatch(view, { changes: { from: to, insert }, selection: { anchor: to + insert.length }, userEvent: 'input' })
    return true
}

/** The fold that ends at the end of the line before 1-based line `line`, if one does. */
function foldEndingAbove(state: EditorState, line: number): { from: number; to: number } | null {
    if (line <= 1) return null
    const end = state.doc.line(line - 1).to
    let found: { from: number; to: number } | null = null
    foldedRanges(state).between(end, end, (from, to) => {
        if (to === end) found = { from, to }
    })
    return found
}

/**
 * Backspace at the start of the line below a fold opens the fold, and does nothing else: a merge
 * would join this line to a hidden one out of sight (Editor Content Rules → Folds). "The start" is
 * anywhere up to the line's content column, where Backspace merges.
 */
const backspaceBelowFold: StateCommand = (view) => {
    const { state } = view
    const range = state.selection.main
    if (!range.empty) return false
    const line = state.doc.lineAt(range.head)
    const column = isBulletLine(line.text) ? contentStart(line.text) : lineIndent(line.text)
    if (range.head - line.from > column) return false
    const fold = foldEndingAbove(state, line.number)
    if (!fold) return false
    dispatch(view, { effects: unfoldEffect.of(fold), userEvent: 'fold' })
    return true
}

/** Delete at the end of a folded bullet's text opens the fold, as Backspace below one does. */
const deleteAtFold: StateCommand = (view) => {
    const { state } = view
    const range = state.selection.main
    if (!range.empty) return false
    let fold: { from: number; to: number } | null = null
    foldedRanges(state).between(range.head, range.head, (from, to) => {
        if (from === range.head) fold = { from, to }
    })
    if (!fold) return false
    dispatch(view, { effects: unfoldEffect.of(fold), userEvent: 'fold' })
    return true
}

/**
 * Home and End inside a fenced block are the LOGICAL line ends (Editor Content Rules → Keys inside
 * a block; VS Code). The defaults move to the visual line boundary, found with `posAtCoords` at
 * the editor's edge, and code never soft-wraps: a long line is clipped and scrolls sideways
 * (ADR 0094), so that boundary is the clip edge, and End walked one screen at a time. End is the
 * end of the line; Home is the first non-space character (the caret clamp keeps it right of the
 * fence column). The Shift forms extend the selection to the same places. Each yields outside a
 * block, so prose and bullets keep the defaults.
 */
function lineBoundaryInCode(end: boolean, extend: boolean): StateCommand {
    return (view) => {
        const { state } = view
        if (caretContext(state) !== 'fenced-code') return false
        const range = state.selection.main
        const line = state.doc.lineAt(range.head)
        const target = end ? line.to : line.from + lineIndent(line.text)
        const selection = extend ? EditorSelection.range(range.anchor, target) : EditorSelection.cursor(target, end ? -1 : 1)
        dispatch(view, { selection, scrollIntoView: true, userEvent: 'select' })
        return true
    }
}
const lineEndInCode = lineBoundaryInCode(true, false)
const lineStartInCode = lineBoundaryInCode(false, false)
const selectLineEndInCode = lineBoundaryInCode(true, true)
const selectLineStartInCode = lineBoundaryInCode(false, true)

/**
 * Enter at a caret, in dispatch order. Each yields (returns false) where it does not apply.
 * - caretToLoneFenceEnd first, so that every Enter below sees a caret inside a lone fence's backticks
 *   at the line's end.
 * - enterAtFold before every other Enter: at the end of a folded bullet's text the new bullet goes
 *   below the fold.
 */
const ENTER_AT_CARET: readonly StateCommand[] = [caretToLoneFenceEnd, enterAtFold, completeFence, enterInCode, enterBullet, splitContinuation]

/** Shift+Enter at a caret, in dispatch order. */
const SHIFT_ENTER_AT_CARET: readonly StateCommand[] = [caretToLoneFenceEnd, shiftEnterInCode, softNewline]

/** The plain delete of the selection, as Backspace over a range within one line is. */
const deleteSelection: StateCommand = ({ state, dispatch }) => {
    dispatch(state.update(state.replaceSelection(''), { userEvent: 'delete.selection' }))
    return true
}

/**
 * Run `commands` against `state` in order until one handles the key, collecting the transactions they
 * dispatch (a command may dispatch and still yield, as caretToLoneFenceEnd moves the caret and yields).
 */
function runChain(state: EditorState, commands: readonly StateCommand[]): { trs: Transaction[]; state: EditorState } {
    const trs: Transaction[] = []
    let current = state
    const target: Target = {
        get state() {
            return current
        },
        dispatch: (tr: Transaction) => {
            trs.push(tr)
            current = tr.state
        },
    }
    commands.some((command) => command(target))
    return { trs, state: current }
}

/**
 * Transactions made one after another from `state`, as one: their changes composed, their effects
 * mapped on, the last one's selection and user event. The whole passes the filters again, so a guard
 * that judges an edit against the state before it (the shown range of a part, `shown-range.ts`) judges
 * the edit as the person made it, not only its steps.
 */
function asOneTransaction(state: EditorState, trs: readonly Transaction[], annotations: readonly Annotation<unknown>[] = []): Transaction {
    let changes = ChangeSet.empty(state.doc.length)
    let effects: readonly StateEffect<unknown>[] = []
    for (const tr of trs) {
        changes = changes.compose(tr.changes)
        effects = [...StateEffect.mapEffects(effects, tr.changes), ...tr.effects]
    }
    const last = trs[trs.length - 1]
    return state.update({
        changes,
        selection: last.state.selection,
        effects,
        userEvent: last.annotation(Transaction.userEvent) ?? 'input',
        annotations: [...annotations],
        scrollIntoView: true,
    })
}

/** Whether 0-based line `index` is a code line of one of `blocks`, between its fences. */
function inCode(blocks: readonly FencedBlockRange[], index: number): boolean {
    return blocks.some((b) => index > b.start && index < b.end)
}

/**
 * Whether any of the 0-based lines `from` to `to` is a fence line, which is structure, never split:
 * over its text Enter acts at its end (enterInCode, caretToLoneFenceEnd) and the selected backticks
 * stay. A block's opener or closer is one, an inner pair's in a code sample too, and so is a lone fence
 * in no block. A fence-like line inside a longer fence's code is code.
 */
function touchesFenceLine(state: EditorState, blocks: readonly FencedBlockRange[], from: number, to: number): boolean {
    for (let index = from; index <= to; index++) {
        if (blocks.some((b) => b.start === index || b.end === index)) return true
        if (fenceLineInfo(state.doc.line(index + 1).text) && !inCode(blocks, index)) return true
    }
    return false
}

/**
 * Whether the selection is a text range a line break replaces before acting as at a caret: one range,
 * within one line or across the lines of one block, inside the text. A block selection is
 * block-select.ts's, a prose range across lines is the delete heal's (it brings a bullet the range
 * takes the marker of out of the list), and multiple ranges are CodeMirror's.
 */
function isRangeInText(state: EditorState): boolean {
    const range = state.selection.main
    if (state.selection.ranges.length !== 1 || range.empty || isBlockSelection(state)) return false
    const first = state.doc.lineAt(range.from)
    const last = state.doc.lineAt(range.to).number
    if (first.number !== last && rangeBlockOwner(state) === null) return false
    const blocks = analysisFor(state).fencedBlocks
    if (touchesFenceLine(state, blocks, first.number - 1, last - 1)) return false
    // On a code line every character is code, its indent and a `- ` included: the fence pad holds the
    // column. Elsewhere only a selection in the text: one that takes a marker or the indent before it
    // removes or moves the block, which the delete heal judges (a whole line typed over, Select All in
    // a part).
    return inCode(blocks, first.number - 1) || range.from >= first.from + contentStart(first.text)
}

/**
 * Enter or Shift+Enter over a text selection ({@link isRangeInText}): the selection is deleted (the
 * plain delete, which the delete heal and the fence guards judge), then the key acts at the caret that
 * leaves, as one edit and one undo step. Typed over a selection, a line break replaces it as any
 * character does (Obsidian, VS Code), and the break is the outline's own: Enter splits the block,
 * Shift+Enter opens a soft line. CodeMirror's newline over the selection would put the rest of the
 * line at the margin, outside the block.
 */
function lineBreakOverRange(atCaret: readonly StateCommand[], soft = false): StateCommand {
    return (view) => {
        const { state } = view
        if (!isRangeInText(state)) return false
        const deleted = runChain(state, [deleteSelection])
        // A delete the guards refused leaves a selection: it is dispatched as it is, its refusal
        // reported, and no line breaks.
        if (!deleted.state.selection.main.empty) {
            for (const tr of deleted.trs) view.dispatch(tr)
            return true
        }
        // CodeMirror's newline last, as the default keymap under the outliner's runs it at a caret.
        const broken = runChain(deleted.state, [...atCaret, insertNewlineAndIndent])
        // Shift+Enter's break is marked as the key's own, so a field of one Block that takes line breaks keeps it (`one-block.ts`).
        view.dispatch(asOneTransaction(state, [...deleted.trs, ...broken.trs], soft ? [softBreakKey.of(true)] : []))
        return true
    }
}

/**
 * Enter, and Shift+Enter, in an editor that holds one Block (`one-block.ts`, ADR 0224): the host moves
 * the keyboard to its next field, and nothing is written, wherever the caret is and whatever is
 * selected. The field is one line, so Shift+Enter adds none. In a code block of the Block, either is
 * the code block's own: false, so the keys below write the code line.
 */
const enterInOneBlock: StateCommand = ({ state }) => {
    const onEnter = oneBlockEnter(state)
    if (!onEnter) return false
    if (inCode(analysisFor(state).fencedBlocks, state.doc.lineAt(state.selection.main.head).number - 1)) return false
    onEnter()
    return true
}

/**
 * A key that acts on a line or a Block (a task, a fold, the block menu, a move, a new line after the
 * Block), pressed in an editor of one Block's words: the Question (Editor Content Rules →
 * The Question field, 2026-12-08). The field draws only the words, so the key has nothing to act on:
 * it does nothing and says nothing, as such a key does in a text field. It is consumed, and its
 * binding stops it there, so it reaches neither the dialog around the field nor the page behind.
 */
const blockKeyInOneBlock: StateCommand = ({ state }) => oneBlockEnter(state) !== null

/** The keys {@link blockKeyInOneBlock} keeps from a field of one Block's words. */
export const BLOCK_KEYS: readonly string[] = ['Mod-Shift-Enter', 'Mod-.', 'Mod-Shift-.', 'Alt-ArrowUp', 'Alt-ArrowDown', 'Alt-Shift-ArrowUp', 'Alt-Shift-ArrowDown', 'Mod-Enter']

/**
 * Whether Tab and Shift+Tab are focus keys in `state`'s editor: in a field of one Block's words, as in
 * a text input (UI Interaction Quality, rule 8). Their commands then decline, so the browser moves the
 * keyboard to the next control or the one before, and the Question never traps it. Everywhere else
 * they indent and outdent.
 */
function tabIsFocusKey(state: EditorState): boolean {
    return oneBlockEnter(state) !== null
}

/** `run`, declining where Tab is a focus key ({@link tabIsFocusKey}). */
function declinesAsFocusKey(run: StateCommand): StateCommand {
    return (target) => !tabIsFocusKey(target.state) && run(target)
}

// Frontmatter's own Enter first, as its bindings sit above the outliner's for a caret.
const enterOverRange = lineBreakOverRange([frontmatterEnter, ...ENTER_AT_CARET])
const shiftEnterOverRange = lineBreakOverRange(SHIFT_ENTER_AT_CARET, true)

/**
 * The outliner key bindings in dispatch order (Dual Mode Editor.md → Keyboard scheme). Exported on
 * their own so the Node-level rule tests can dispatch by key name through the same yield chain the
 * live keymap uses; {@link outlinerKeymap} is the same list wrapped as an extension.
 */
export function outlinerBindings(): readonly KeyBinding[] {
    return [
        // In a field of one Block's words (the Question) the keys that act on a line or a Block do
        // nothing, before anything below could act on one (`blockKeyInOneBlock`).
        ...BLOCK_KEYS.map((key) => ({ key, run: blockKeyInOneBlock, preventDefault: true, stopPropagation: true })),
        // Several carets in a code block first (code-carets.ts): with more than one caret each of
        // these acts at every caret, so no command below ever reads a selection of several ranges.
        ...codeCaretBindings(),
        // Code-block context first: each consults the syntax tree and yields (returns false)
        // when the caret is not in a fence, so the structural commands below still run.
        { key: 'Tab', run: tabInCode },
        { key: 'Tab', run: indentBranch },
        { key: 'Shift-Tab', run: shiftTabInCode },
        { key: 'Shift-Tab', run: outdentBranch },
        // In a field of one Block, Enter moves on to the next field before anything splits the Block.
        { key: 'Enter', run: enterInOneBlock },
        // Over a text selection first: the selection goes, then Enter acts at the caret it leaves.
        { key: 'Enter', run: enterOverRange },
        ...ENTER_AT_CARET.map((run) => ({ key: 'Enter', run })),
        { key: 'Mod-Enter', run: breakoutFromCode },
        { key: 'Mod-Enter', run: breakoutToProse },
        // Logical line ends inside a block (the defaults find the visual boundary, which under the
        // clip is the visible edge). Mac's Cmd+Arrow pair is the same movement there.
        { key: 'End', run: lineEndInCode },
        { key: 'Shift-End', run: selectLineEndInCode },
        { key: 'Home', run: lineStartInCode },
        { key: 'Shift-Home', run: selectLineStartInCode },
        { mac: 'Cmd-ArrowRight', run: lineEndInCode },
        { mac: 'Shift-Cmd-ArrowRight', run: selectLineEndInCode },
        { mac: 'Cmd-ArrowLeft', run: lineStartInCode },
        { mac: 'Shift-Cmd-ArrowLeft', run: selectLineStartInCode },
        // Multi-line selection delete heals orphans/whitespace first; it yields (false) for carets and
        // single-line selections, so the caret-specific commands and the defaults still run.
        { key: 'Backspace', run: rangeDeleteHeal },
        { key: 'Delete', run: rangeDeleteHeal },
        // Over a multi-line selection Shift+Backspace and the word and line deletes delete the selection,
        // so they heal as Backspace does and land the caret where it does. A caret falls through to their
        // own delete, which the fence delete guard holds to the fence rules.
        { key: 'Shift-Backspace', run: rangeDeleteHeal },
        { key: 'Mod-Backspace', mac: 'Alt-Backspace', run: rangeDeleteHeal },
        { key: 'Mod-Delete', mac: 'Alt-Delete', run: rangeDeleteHeal },
        { mac: 'Mod-Backspace', run: rangeDeleteHeal },
        { mac: 'Mod-Delete', run: rangeDeleteHeal },
        // A join onto a hidden line, from below a fold or from the end of a folded bullet, opens the fold instead.
        { key: 'Backspace', run: backspaceBelowFold },
        { key: 'Delete', run: deleteAtFold },
        // The word and line deletes, and Shift+Backspace, join the same lines from the same places.
        { key: 'Shift-Backspace', run: backspaceBelowFold },
        { key: 'Mod-Backspace', mac: 'Alt-Backspace', run: backspaceBelowFold },
        { mac: 'Mod-Backspace', run: backspaceBelowFold },
        { key: 'Mod-Delete', mac: 'Alt-Delete', run: deleteAtFold },
        { mac: 'Mod-Delete', run: deleteAtFold },
        // A join across a fence edge is consumed before any merge can dissolve the block.
        { key: 'Backspace', run: backspaceAtFenceEdge },
        { key: 'Delete', run: deleteAtFenceEdge },
        { key: 'Backspace', run: backspaceInCode },
        { key: 'Backspace', run: backspaceInContinuation },
        { key: 'Backspace', run: backspaceEmptyBullet },
        { key: 'Backspace', run: backspaceMergeBullet },
        { key: 'Delete', run: deleteMergeNext },
        // In a field of one Block, which is one line, Shift+Enter moves on as Enter does. A Mind Map's
        // Node editor takes a second line: there the keys below write the Continuation Line.
        { key: 'Shift-Enter', run: (target) => !oneBlockBreaks(target.state) && enterInOneBlock(target) },
        { key: 'Shift-Enter', run: shiftEnterOverRange },
        ...SHIFT_ENTER_AT_CARET.map((run) => ({ key: 'Shift-Enter', run })),
        // Consumed where the toggle is refused too, as the format toggles are, so the browser never acts on it.
        { key: 'Mod-Shift-Enter', run: toggleTask, preventDefault: true },
        // Primary chord is Alt-Arrow (shadows CodeMirror's structure-blind moveLineUp/Down, which
        // would otherwise orphan a bullet by swapping raw lines); Alt-Shift-Arrow kept as an alias,
        // but in a block's code, where it adds a caret (code-carets.ts, bound above).
        { key: 'Alt-ArrowUp', run: moveBranchUp },
        { key: 'Alt-ArrowDown', run: moveBranchDown },
        { key: 'Alt-Shift-ArrowUp', run: moveBranchUp },
        { key: 'Alt-Shift-ArrowDown', run: moveBranchDown },
        // A block selection shrinks by a branch or a block (block-select.ts); a growing press, a caret and
        // a text range fall through to CodeMirror's line move, which the block snap then widens.
        { key: 'Shift-ArrowUp', run: shrinkBlockSelectionUp },
        { key: 'Shift-ArrowDown', run: shrinkBlockSelectionDown },
        { key: 'Mod-.', run: toggleFoldAtCaret, preventDefault: true },
        // Format Toggles (wrap-selection.ts, ADR 0077). `preventDefault` so a refused toggle (in a
        // fence, say) still does not reach the browser, where Mod-b opens Firefox's bookmarks.
        { key: 'Mod-b', run: toggleBold, preventDefault: true },
        { key: 'Mod-i', run: toggleItalic, preventDefault: true },
        { key: 'Mod-Shift-h', run: toggleHighlight, preventDefault: true },
        { key: 'Escape', run: blurEditor },
    ]
}

/** The full outliner keyboard extension (Dual Mode Editor.md → Keyboard scheme). */
export function outlinerKeymap(): Extension {
    return [outlineFolds(), keymap.of([...outlinerBindings()])]
}
