/**
 * Putting a block at the caret: `context.editor.insertBlock`, by the rule a code block
 * (`insertCodeBlock`, editor-commands.ts), a table (`table-insert.ts`) and a Map Block follow:
 *
 * - an empty bullet takes the block's first line as its content, so a fence opens beside the bullet's
 *   dot (form 1);
 * - an empty line is replaced, the block at the line's own indentation;
 * - after any other line the block goes on new lines beneath it at the line's content column, so
 *   beneath a bullet it is the bullet's own.
 *
 * A block that is a fence leaves the caret outside it, since the caret touching a fence shows its
 * text (or, beside an [[Extension Fence]], could not rest on it at all). Put after a line with text,
 * the caret stays at that line's end. A fence that took the line has a line added under it for the
 * caret, in the bullet or at the indentation of the line it took, so the caret stays where the
 * person was typing rather than moving on to whatever comes next (decided 2026-11-30): beside a
 * bullet that was its parent's last child, that was the parent's next sibling, or a block in it.
 * Where the bullet has text of its own under that line, the caret goes to the start of that text
 * instead, and no line is added. Under a bullet the added line is an empty soft line, which Tidy on
 * leave removes if the caret leaves it untyped (`leave-tidy.ts`), unless a block of the bullet's
 * own follows it. On a line in no bullet it is an empty line, which stays. Any other block leaves
 * the caret at its end.
 *
 * `planBlockInsert` is pure over the caret's line and the line after it, so the rule is tested in Node.
 */
import { isolateHistory } from '@codemirror/commands'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import { fenceLineInfo } from '../fenced-code'
import { bulletContent, contentColumn, indentBlock, isBulletLine, keepsOutline, lineIndent, taskDone, withoutEdgeBlankLines } from '../outliner'
import { analysisFor } from './analysis/editor-analysis'
import { requestFenceFocus, settleFenceFocus } from './augmentations/interactive-fence'
import { isProtectedDocumentFacet } from './augmentations/protected-document'
import { bodyWritable } from './body-writable'

/** Where a block goes at a line: the edit alone, with no caret. */
export interface BlockPlacement {
    from: number
    to: number
    insert: string
    /** Where the block's first line starts once it is in: a fence's opener line. */
    blockStart: number
}

export interface BlockInsertPlan extends BlockPlacement {
    /** Where the caret goes once the block is in. */
    caret: number
}

/** Whether a line is an empty bullet, which a block opens beside the dot of. A task's is not. */
function isEmptyBullet(text: string): boolean {
    // A task's marker is no fence's bullet: `- [ ] ` before the backticks is not an opener.
    return isBulletLine(text) && taskDone(text) === undefined && bulletContent(text).trim() === ''
}

/** Whether a block put at a line takes the line's place: an empty line (spaces at most) or an empty bullet. */
export function blockTakesLine(text: string): boolean {
    return isEmptyBullet(text) || text.trim() === ''
}

/** The column the lines of a block that takes this line start at: an empty bullet's content column, else the line's indentation. */
function takenLineColumn(text: string): number {
    return isEmptyBullet(text) ? contentColumn(text) : lineIndent(text)
}

/**
 * The edit that puts `lines` (without indentation) as a block at `line`, and nothing more: an inline
 * panel places its blocks by it, and leaves the caret where it was.
 */
export function placeBlock(line: { from: number; to: number; text: string }, lines: readonly string[]): BlockPlacement {
    if (blockTakesLine(line.text)) {
        // The block takes the line: an empty bullet keeps its marker and opens the block after it.
        const column = takenLineColumn(line.text)
        const opener = isEmptyBullet(line.text) ? line.text.slice(0, column) : ' '.repeat(column)
        const block = [opener + lines[0], ...indentBlock(lines, ' '.repeat(column)).slice(1)].join('\n')
        return { from: line.from, to: line.to, insert: block, blockStart: line.from }
    }
    const indent = ' '.repeat(contentColumn(line.text))
    return { from: line.to, to: line.to, insert: `\n${indentBlock(lines, indent).join('\n')}`, blockStart: line.to + 1 }
}

/** A line that opens a block of its own (a fence, a table, a picture), where the caret would show the block's text. */
const BLOCK_OPENER = /^(?:```|~~~|\||!\[)/

/**
 * Whether `next` is text of the bullet a block took the line of, written under it: a soft line at or
 * past the bullet's content column, that is no bullet, no blank and no block of its own.
 */
function ownTextUnder(next: string | null, column: number): boolean {
    if (next === null || column === 0 || next.trim() === '' || isBulletLine(next)) return false
    const indent = lineIndent(next)
    return indent >= column && !BLOCK_OPENER.test(next.slice(indent))
}

/**
 * The edit that puts `lines` (without indentation) as a block at the caret's line, and where the
 * caret goes after it. `next` is the text of the line after the caret's, null at the document's end.
 */
export function planBlockInsert(line: { from: number; to: number; text: string }, lines: readonly string[], next: string | null): BlockInsertPlan {
    const placed = placeBlock(line, lines)
    const fence = lines.length > 0 && fenceLineInfo(lines[0]) !== null
    if (!fence) return { ...placed, caret: placed.from + placed.insert.length }
    // Beneath a line with text, the caret stays at the end of that text.
    if (!blockTakesLine(line.text)) return { ...placed, caret: line.to }
    const column = takenLineColumn(line.text)
    // The bullet's own text under the line it took is where the caret goes, with no line added:
    // a blank line between the fence and that text would stay as a paragraph break.
    if (ownTextUnder(next, column)) return { ...placed, caret: placed.from + placed.insert.length + 1 + lineIndent(next!) }
    // Else a line of its own under the fence, in the bullet or at the indentation of the line it took.
    const insert = `${placed.insert}\n${' '.repeat(column)}`
    return { ...placed, insert, caret: placed.from + insert.length }
}

/** The text of the line after `line` in `state`, or null at the document's end. */
export function lineAfter(state: EditorState, line: { to: number }): string | null {
    return line.to < state.doc.length ? state.doc.lineAt(line.to + 1).text : null
}

/**
 * {@link keepsOutline} for a change to `state`'s document that puts whole lines in: after a line's
 * end (`insert` starting with a line break), or over whole lines.
 */
export function changeKeepsOutline(state: EditorState, change: { from: number; to: number; insert: string }): boolean {
    const { lines, outline } = analysisFor(state)
    const start = state.doc.lineAt(change.from)
    if (change.from === change.to && change.insert.startsWith('\n')) return keepsOutline(lines, start.number, 0, change.insert.slice(1).split('\n'), outline)
    return keepsOutline(lines, start.number - 1, state.doc.lineAt(change.to).number - start.number + 1, change.insert.split('\n'), outline)
}

/**
 * Whether a block can go at the caret of `state`: the body can be written, and the caret is not in
 * the frontmatter, where its lines would be YAML, nor in a fenced block at any depth or a table,
 * where they would be code or cells. Never in a [[Protected Document]], even unlocked: it draws no
 * fence widget, and an extension's block would sit in its plaintext as text.
 */
export function blockInsertable(state: EditorState): boolean {
    return blockInsertableAt(state, state.selection.main.head)
}

/**
 * {@link blockInsertable} for the line at `pos` rather than the caret's: an inline panel asks it of
 * its own line when it puts a block in, since that line can have become code or a table since the
 * panel opened.
 */
export function blockInsertableAt(state: EditorState, pos: number): boolean {
    if (state.readOnly || state.facet(isProtectedDocumentFacet)() || !bodyWritable(state)) return false
    const analysis = analysisFor(state)
    if (pos <= analysis.frontmatterEnd) return false
    const line = state.doc.lineAt(pos).number - 1
    if (analysis.fencedBlocks.some((block) => block.start <= line && line <= block.end)) return false
    return !analysis.tables.some((table) => table.startLine <= line && line <= table.endLine)
}

/**
 * Whether new lines can go straight after the line at `pos` without landing inside a fenced block
 * or a table: the line is past the frontmatter, and is no block's line but its last. Lines put after
 * a fence's closer, or a table's last row, are outside it.
 */
export function blockInsertableAfter(state: EditorState, pos: number): boolean {
    if (state.readOnly || state.facet(isProtectedDocumentFacet)() || !bodyWritable(state)) return false
    const analysis = analysisFor(state)
    if (pos <= analysis.frontmatterEnd) return false
    const line = state.doc.lineAt(pos).number - 1
    if (analysis.fencedBlocks.some((block) => block.start <= line && line < block.end)) return false
    return !analysis.tables.some((table) => table.startLine <= line && line < table.endLine)
}

/** The plan for putting `text` at the caret of `state`, or null where no block can go. */
export function blockInsertPlan(state: EditorState, text: string): BlockInsertPlan | null {
    if (!blockInsertable(state)) return null
    // Blank lines before the block and after it are no part of it: a trailing newline adds none.
    const lines = withoutEdgeBlankLines(text.replace(/\r\n?/g, '\n').split('\n'))
    if (lines.every((line) => line.trim() === '')) return null
    const line = state.doc.lineAt(state.selection.main.head)
    const plan = planBlockInsert(line, lines, lineAfter(state, line))
    // Any extension can put a block in: one that would rearrange the outline around it is refused.
    return changeKeepsOutline(state, plan) ? plan : null
}

/**
 * Put `text` as a block at the caret of `view`, as one undoable change. With `focus`, the widget of a
 * fence it puts in is told to take the keyboard. False where nothing was put in.
 */
export function insertBlock(view: EditorView, text: string, options: { focus?: boolean } = {}): boolean {
    const plan = blockInsertPlan(view.state, text)
    if (!plan) return false
    // Asked before the dispatch: a widget can mount, and ask, inside the very update that wrote it.
    if (options.focus) requestFenceFocus(view, plan.blockStart)
    // Its own undo step: typing straight after it would otherwise join it, as typing next to typing does.
    view.dispatch({ changes: { from: plan.from, to: plan.to, insert: plan.insert }, selection: { anchor: plan.caret }, userEvent: 'input.complete', annotations: isolateHistory.of('after'), scrollIntoView: true })
    if (options.focus) settleFenceFocus(view)
    return true
}
