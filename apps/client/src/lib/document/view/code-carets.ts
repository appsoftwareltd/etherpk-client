/**
 * Several carets in the code of a [[Fenced Code Block]] (Editor Content Rules → Fenced Code Blocks →
 * Several carets): a column of carets or a rectangle of selections, as Notepad++ has, for typing or
 * deleting the same thing on several lines.
 *
 * What each key does is `../code-columns.ts`, read from Notepad++'s source and tried there over plain
 * text. This file is the editor's side of it:
 *
 * - **The selection held** ({@link columnField}). CodeMirror's selection has no rectangle and no
 *   place past the end of a line, so the rules' own selection is kept beside it for as long as the
 *   two agree: any transaction that leaves another selection, or changes the block's text without
 *   saying what the selection becomes, lets it go. With none held, several ranges are read as a
 *   stream selection.
 * - **The keys** ({@link codeCaretBindings}), first in the outliner's key list. With several ranges,
 *   or a caret past the end of its line, each key is answered by the rules and nothing reaches
 *   CodeMirror's own commands, which would join the ranges into one. The keys that make a
 *   rectangle start from one caret in code.
 * - **The confinement** ({@link confineCarets}), a transaction filter: whatever else leaves more
 *   than one range (a click, another member's edit, a command of an extension), the ranges outside
 *   the block's code are let go, and with no block there is one range again. A paste that holds a
 *   line break goes to the main caret alone ({@link pasteAtOneCaret}).
 * - **The pointer** ({@link codeCaretPointer}): a rectangle with Alt and a drag, and a caret added
 *   or taken away with Ctrl and a click (Cmd on a Mac), both only in code.
 * - **What is drawn** ({@link virtualSpaceLayer}): a caret or a selection past the end of its line,
 *   which CodeMirror has no place for.
 *
 * The block's code is the whole document to the rules: the fence lines and the fence column are its
 * edges, so no key takes one of several carets out of it. The Text Editor has several carets
 * everywhere and its own keys (text-file.ts), and none of this runs in it.
 */

import { ChangeSet, type ChangeSpec, EditorSelection, EditorState, type Extension, Prec, type SelectionRange, type StateCommand, StateEffect, StateField, type Text, Transaction, type TransactionSpec } from '@codemirror/state'
import { invertedEffects } from '@codemirror/commands'
import { EditorView, type KeyBinding, type LayerMarker, type MouseSelectionStyle, ViewPlugin, keymap, layer } from '@codemirror/view'

import { isApplePlatform } from '../../surface'
import { type FencedBlockRange, fenceLineInfo } from '../fenced-code'
import { INDENT_UNIT } from '../indent-unit'
import { codeClipInset } from './augmentations/code-number-column'
import { shownCodeBlocks } from './augmentations/rendered-common'
import { type ColumnEdit, type ColumnOptions, type ColumnSel, type ColumnState, columnOf, inVirtualSpace, lineStart, posAtColumn, pressColumnKey, projected, rectangleOf, streamOf, typeText } from '../code-columns'
import { isTextFile } from './text-file-facet'

// ── The code of a block ──────────────────────────────────────────────────────────────────────

/** The lines of code of one block, as 1-based line numbers, and the column its code starts at. */
interface CodeBody {
    first: number
    last: number
    column: number
}

/** The code that holds 1-based line `line`: the lines between the fences of the block shown as text around it. */
function bodyAtLine(blocks: readonly FencedBlockRange[], line: number): CodeBody | null {
    const block = blocks.find((found) => line - 1 > found.start && line - 1 < found.end)
    return block ? { first: block.start + 2, last: block.end, column: block.fenceColumn } : null
}

/**
 * The code the position `pos` is in, or null on a fence line and outside any block. The blocks are
 * the ones drawn as code (`shownCodeBlocks`): a fence still being typed is text, and a fence pair
 * inside the frontmatter is YAML.
 */
export function codeBodyAt(state: EditorState, pos: number): CodeBody | null {
    return bodyAtLine(shownCodeBlocks(state), state.doc.lineAt(pos).number)
}

const sameBody = (a: CodeBody | null, b: CodeBody | null) => a !== null && b !== null && a.first === b.first && a.last === b.last

/** Where the code of the line starting at `from` with text `text` begins: the fence column, or the end of a line written short of it. */
const codeStart = (from: number, text: string, column: number) => from + Math.min(column, text.length)

// ── The confinement ──────────────────────────────────────────────────────────────────────────

/** `pos` held inside its line's code: never left of the fence column. */
function heldInCode(doc: Text, pos: number, column: number): number {
    const line = doc.lineAt(pos)
    return Math.max(pos, codeStart(line.from, line.text, column))
}

/**
 * More than one range is kept only in the code of one block. The block is the one the carets were
 * in before, while any is still in it, so a rectangle dragged past the block's last line stops at
 * that line; otherwise the block the main range is in. The ranges outside it are let go, each kept
 * one is held right of the fence column, and with no block the main range is left alone.
 */
function confineCarets(tr: Transaction): TransactionSpec | readonly TransactionSpec[] {
    const selection = tr.newSelection
    if (selection.ranges.length === 1 || tr.startState.facet(isTextFile)) return tr
    if (!tr.docChanged && !tr.selection) return tr
    const doc = tr.newDoc
    const body = bodyToKeep(tr)
    const kept = body ? selection.ranges.filter((range) => insideBody(doc, body, range)) : []
    if (!body || kept.length === 0) return [tr, { selection: EditorSelection.create([selection.main]), sequential: true }]
    const held = kept.map((range) => EditorSelection.range(heldInCode(doc, range.anchor, body.column), heldInCode(doc, range.head, body.column), range.goalColumn))
    const unchanged = kept.length === selection.ranges.length && held.every((range, i) => range.eq(selection.ranges[i]))
    return unchanged ? tr : [tr, { selection: EditorSelection.create(held, nearestTo(kept, selection.main)), sequential: true }]
}

/** Whether both ends of `range` are on lines of `body`. */
function insideBody(doc: Text, body: CodeBody, range: SelectionRange): boolean {
    return doc.lineAt(range.from).number >= body.first && doc.lineAt(range.to).number <= body.last
}

/**
 * The code a transaction's ranges are kept in: the block the main caret was in before it, where a
 * range is still in that block's code after it, and otherwise the block the main range is in now.
 */
function bodyToKeep(tr: Transaction): CodeBody | null {
    const before = tr.startState.selection.main
    const was = codeBodyAt(tr.startState, before.head)
    const still = was ? bodyAfter(tr, was, before.head) : null
    if (still && tr.newSelection.ranges.some((range) => insideBody(tr.newDoc, still, range))) return still
    return codeBodyAt(tr.state, tr.newSelection.main.head)
}

/**
 * The block `was`, which held the main caret at `head`, as it stands after `tr`.
 *
 * - With no change to the text it is the same lines, while they are still drawn as one block's
 *   code: a caret that moves next to a fence still being typed can change which fences pair.
 * - After a change it is read from the changed text, at the place the main caret was: a fence typed
 *   inside the block, here or by another member, ends the block there, and the lines past it are
 *   no longer its code.
 * - A paste or a drop of this editor's own is the exception. It is padded out to the fence column
 *   by a later filter (fence-guard.ts), and until then a pasted line can sit left of the column,
 *   where the fence scan reads no block at all. So the block is carried through the change
 *   ({@link carriedBody}), not found again.
 */
function bodyAfter(tr: Transaction, was: CodeBody, head: number): CodeBody | null {
    if (!tr.docChanged) return stillDrawn(tr.state, was)
    if (tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop')) return carriedBody(tr, was)
    return codeBodyAt(tr.state, tr.changes.mapPos(head, 1))
}

/** `body` when the same lines are still drawn as one block's code. Which fences pair follows the caret while a fence is being typed, so a move alone can change it. */
function stillDrawn(state: EditorState, body: CodeBody): CodeBody | null {
    const now = bodyAtLine(shownCodeBlocks(state), body.first)
    return now && sameBody(now, body) ? body : null
}

/**
 * `body` with its lines carried through the changes of `tr`. Null when a change touched one of its
 * fence lines, which may have dissolved the block.
 */
function carriedBody(tr: Transaction, body: CodeBody): CodeBody | null {
    const opener = tr.startState.doc.line(body.first - 1)
    const closer = tr.startState.doc.line(body.last + 1)
    let fenceEdited = false
    tr.changes.iterChangedRanges((from, to) => {
        if ((from <= opener.to && to >= opener.from) || (from <= closer.to && to >= closer.from)) fenceEdited = true
    })
    if (fenceEdited) return null
    const first = tr.newDoc.lineAt(tr.changes.mapPos(opener.to, 1)).number + 1
    const last = tr.newDoc.lineAt(tr.changes.mapPos(closer.from, -1)).number - 1
    return first <= last ? { first, last, column: body.column } : null
}

/**
 * A paste or a drop that holds a line break, made with several carets, lands at the main caret
 * alone, as a paste at one caret: CodeMirror would put the whole text at every caret, and the
 * paste clamp, which keeps a fragment's indentation inside a block (paste-clamp.ts), places one
 * fragment at one caret. Text of one line, and text with a line for each caret, lands at every
 * caret as CodeMirror makes it.
 */
function pasteAtOneCaret(tr: Transaction): TransactionSpec | readonly TransactionSpec[] {
    const before = tr.startState.selection
    if (before.ranges.length === 1 || tr.startState.facet(isTextFile)) return tr
    if (!tr.isUserEvent('input.paste') && !tr.isUserEvent('input.drop')) return tr
    const text = multiLinePasteAt(tr, before.main)
    if (text === null) return tr
    return {
        changes: { from: before.main.from, to: before.main.to, insert: text },
        selection: { anchor: before.main.from + text.length },
        userEvent: tr.annotation(Transaction.userEvent),
        scrollIntoView: true,
    }
}

/** The text `tr` puts in place of `range`, when the transaction inserts a line break anywhere; null otherwise. */
function multiLinePasteAt(tr: Transaction, range: SelectionRange): string | null {
    let text: string | null = null
    let breaks = false
    tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
        if (inserted.lines > 1) breaks = true
        if (from === range.from && to === range.to) text = inserted.toString()
    })
    return breaks ? text : null
}

/** The index in `kept` of `main`, or of the range nearest to it when it was let go. */
function nearestTo(kept: readonly SelectionRange[], main: SelectionRange): number {
    const at = kept.indexOf(main)
    if (at >= 0) return at
    return kept.reduce((best, range, i) => (Math.abs(range.head - main.head) < Math.abs(kept[best].head - main.head) ? i : best), 0)
}

// ── The selection held ───────────────────────────────────────────────────────────────────────

/** The rules' selection, the code it was counted in, the editor's selection it stands for, and where its block's code starts and ends. */
interface Held {
    sel: ColumnSel
    text: string
    projection: EditorSelection
    from: number
    to: number
}

const holdColumns = StateEffect.define<Held | null>()

/**
 * The rules' selection, while it stands for the editor's. An effect sets it. Without one it lasts
 * only while the selection stays what it was and the block's code is untouched: a change elsewhere
 * in the document carries it along, and any other change lets it go, since its places were counted
 * in the text as it was (`spec/code-carets`: Held). A change can also alter the block's code and
 * touch neither of its ends (a line added under the opening fence, a fence typed around the block),
 * so the code is kept with the selection and compared when it is read ({@link columnsOf}).
 */
const columnField = StateField.define<Held | null>({
    create: () => null,
    update(value, tr) {
        let held = value
        let set = false
        for (const effect of tr.effects) {
            if (!effect.is(holdColumns)) continue
            held = effect.value
            set = true
        }
        if (!held) return null
        if (!set && tr.docChanged) held = carriedHeld(held, tr)
        return held && tr.newSelection.eq(held.projection) ? held : null
    },
})

/** `held` after a change that named no selection: carried past a change outside its block, and null when the block's code was touched. */
function carriedHeld(held: Held, tr: Transaction): Held | null {
    let touched = false
    tr.changes.iterChangedRanges((from, to) => {
        if (from <= held.to && to >= held.from) touched = true
    })
    if (touched) return null
    return { ...held, projection: held.projection.map(tr.changes), from: tr.changes.mapPos(held.from, 1), to: tr.changes.mapPos(held.to, -1) }
}

/** The code of `body` as the rules read it: each line from the fence column on, joined by line feeds. */
function codeText(doc: Text, body: CodeBody): string {
    const lines: string[] = []
    for (let n = body.first; n <= body.last; n++) lines.push(doc.line(n).text.slice(body.column))
    return lines.join('\n')
}

/** The place in the document of place `flat` of the code's text. */
function toDoc(doc: Text, body: CodeBody, text: string, flat: number): number {
    const start = lineStart(text, flat)
    const line = doc.line(body.first + (text.slice(0, start).split('\n').length - 1))
    return codeStart(line.from, line.text, body.column) + (flat - start)
}

/** The place in the code's text of document position `pos`, which is on a line of `body`. */
function toFlat(doc: Text, body: CodeBody, pos: number): number {
    const line = doc.lineAt(pos)
    let flat = Math.max(0, pos - codeStart(line.from, line.text, body.column))
    for (let n = body.first; n < line.number; n++) flat += doc.line(n).text.slice(body.column).length + 1
    return flat
}

/** The editor's selection for the rules' selection `sel` over `text`. */
function projectionOf(doc: Text, body: CodeBody, text: string, sel: ColumnSel): EditorSelection {
    const { ranges, main } = projected(sel)
    return EditorSelection.create(
        ranges.map((range) => EditorSelection.range(toDoc(doc, body, text, range.anchor), toDoc(doc, body, text, range.head))),
        main,
    )
}

/** The block every range of the selection is in, its code, and the rules' selection there. */
export interface Columns {
    body: CodeBody
    state: ColumnState
    options: ColumnOptions
}

/**
 * The selection as the rules read it: the one held, or the editor's ranges as a stream selection.
 * Null in the Text Editor, and unless every range is in the code of one block.
 */
export function columnsOf(state: EditorState): Columns | null {
    const body = bodyOfCarets(state)
    if (!body) return null
    const text = codeText(state.doc, body)
    const held = state.field(columnField, false)
    const { ranges, mainIndex } = state.selection
    const sel =
        held && held.text === text && held.projection.eq(state.selection)
            ? held.sel
            : streamOf(
                  text,
                  ranges.map((range) => ({ anchor: toFlat(state.doc, body, range.anchor), head: toFlat(state.doc, body, range.head) })),
                  mainIndex,
                  state.tabSize,
              )
    // A fence of a code sample keeps its indentation: moving it would pair the fences differently.
    return { body, state: { text, sel }, options: { tabSize: state.tabSize, indentUnit: INDENT_UNIT, keepIndent: (line) => fenceLineInfo(line) !== null } }
}

/** Whether the rules answer the keys: several ranges, or a caret past the end of its line. One plain caret is the editor's own. */
const answers = (sel: ColumnSel) => sel.ranges.length > 1 || inVirtualSpace(sel)

/** The block's code when every range of the selection is in it. */
function bodyOfCarets(state: EditorState): CodeBody | null {
    if (state.facet(isTextFile)) return null
    const body = codeBodyAt(state, state.selection.main.head)
    if (!body) return null
    const inBody = state.selection.ranges.every((range) => insideBody(state.doc, body, range))
    return inBody ? body : null
}

// ── From the rules to a transaction ──────────────────────────────────────────────────────────

/**
 * The rules' changes to the block's code, as changes to the document. They are composed into the
 * fewest changes that make the new text, each as small as the rules made it, so a member typing
 * elsewhere in the block is not written over and a selection kept across the change (by the
 * history, or by another member's editor) lands where the text it was in went.
 *
 * A place in the code is a place right of the fence column, so text deleted up to the start of a
 * line takes that line's fence column with it, a line break written is followed by the fence
 * column's spaces, and code written on a line that stops short of the column is padded out to it.
 */
function changesFor(doc: Text, body: CodeBody, was: string, edits: readonly ColumnEdit[]): ChangeSpec[] {
    let composed = ChangeSet.empty(was.length)
    for (const edit of edits) composed = composed.compose(ChangeSet.of(edit, composed.newLength))
    const changes: ChangeSpec[] = []
    composed.iterChanges((from, to, _fromNew, _toNew, inserted) => {
        const at = toDoc(doc, body, was, from)
        const line = doc.lineAt(at)
        const written = inserted.toString().replaceAll('\n', '\n' + ' '.repeat(body.column))
        // A line written short of the fence column that is about to hold code, typed or joined onto it.
        const holdsCode = !written.startsWith('\n') && (written !== '' || to > from)
        const pad = holdsCode ? ' '.repeat(Math.max(0, body.column - line.length)) : ''
        changes.push({ from: at, to: toDoc(doc, body, was, to), insert: pad + written })
    })
    return changes
}

/** The transaction that takes the editor from `columns` to `next`, with the rules' selection held. */
function transactionTo(state: EditorState, columns: Columns, next: ColumnState, userEvent: string): TransactionSpec {
    const { body } = columns
    const changes = changesFor(state.doc, body, columns.state.text, next.edits ?? [])
    const doc = state.changes(changes).apply(state.doc)
    const after: CodeBody = { ...body, last: body.first + next.text.split('\n').length - 1 }
    const projection = projectionOf(doc, after, next.text, next.sel)
    const held: Held = { sel: next.sel, text: next.text, projection, from: doc.line(after.first).from, to: doc.line(after.last).to }
    return { changes, selection: projection, effects: holdColumns.of(held), userEvent, scrollIntoView: true }
}

// ── The keys ─────────────────────────────────────────────────────────────────────────────────

const several = (state: EditorState) => state.selection.ranges.length > 1 && !state.facet(isTextFile)

/** A key of the rules. `always` keys act from one caret in code too: the ones that make a rectangle. */
interface ColumnKey {
    /** The chord everywhere, and on a Mac too unless `mac` names another there. One of the two is given. */
    key?: string
    mac?: string
    /** The rule's name in `../code-columns.ts`. */
    rule: string
    /** The user event of an edit; a move has none. */
    edit?: string
    always?: boolean
    /** A page of presses, for Page Up and Page Down. */
    page?: boolean
}

const move = (key: string | undefined, rule: string, mac?: string): ColumnKey[] => [
    { key, rule, mac },
    // Written `Mod-Shift-…`, the order the rest of the editor's key tables use.
    { key: key?.startsWith('Mod-') ? `Mod-Shift-${key.slice(4)}` : key && `Shift-${key}`, rule: `${rule}Extend`, mac: mac && `Shift-${mac}` },
]

/** A rectangle key. Alt and Shift with an arrow selects by word on a Mac, so the sideways ones add Cmd there. */
const rect = (key: string, rule: string, mac = false): ColumnKey => ({ key: `Alt-Shift-${key}`, mac: mac ? `Shift-Alt-Cmd-${key}` : undefined, rule, always: true })

/**
 * Every chord the rules answer, as Notepad++ binds them (`scintKeyDefs` in its Parameters.cpp).
 * Ctrl+Alt+Up and Down are the editor's own second way to the rectangle, as VS Code has it.
 */
export const COLUMN_KEYS: readonly ColumnKey[] = [
    rect('ArrowLeft', 'rectLeft', true),
    rect('ArrowRight', 'rectRight', true),
    rect('ArrowUp', 'rectUp'),
    rect('ArrowDown', 'rectDown'),
    rect('Home', 'rectHome', true),
    rect('End', 'rectEnd', true),
    { ...rect('PageUp', 'rectUp'), page: true },
    { ...rect('PageDown', 'rectDown'), page: true },
    { key: 'Mod-Alt-ArrowUp', rule: 'rectUp', always: true },
    { key: 'Mod-Alt-ArrowDown', rule: 'rectDown', always: true },
    ...move('ArrowLeft', 'left'),
    ...move('ArrowRight', 'right'),
    ...move('ArrowUp', 'up'),
    ...move('ArrowDown', 'down'),
    ...move('Home', 'home'),
    ...move('End', 'end'),
    // A Mac's own way to the ends of a line, beside its Home and End: a `mac` name on the rows above would take their place there.
    ...move(undefined, 'home', 'Cmd-ArrowLeft'),
    ...move(undefined, 'end', 'Cmd-ArrowRight'),
    ...move('Mod-ArrowLeft', 'wordLeft', 'Alt-ArrowLeft'),
    ...move('Mod-ArrowRight', 'wordRight', 'Alt-ArrowRight'),
    { key: 'Enter', rule: 'enter', edit: 'input' },
    { key: 'Shift-Enter', rule: 'enter', edit: 'input' },
    { key: 'Tab', rule: 'tab', edit: 'input.indent' },
    { key: 'Shift-Tab', rule: 'backtab', edit: 'delete.dedent' },
    { key: 'Backspace', rule: 'backspace', edit: 'delete.backward' },
    { key: 'Shift-Backspace', rule: 'backspace', edit: 'delete.backward' },
    { key: 'Mod-Backspace', mac: 'Alt-Backspace', rule: 'wordBackspace', edit: 'delete.backward' },
    { key: 'Mod-Shift-Backspace', mac: 'Cmd-Backspace', rule: 'lineBackspace', edit: 'delete.backward' },
    { key: 'Delete', rule: 'delete', edit: 'delete.forward' },
    { key: 'Mod-Delete', mac: 'Alt-Delete', rule: 'wordDelete', edit: 'delete.forward' },
    { key: 'Mod-Shift-Delete', mac: 'Cmd-Delete', rule: 'lineDelete', edit: 'delete.forward' },
    { key: 'Escape', rule: 'escape' },
]

/** How many lines a page is, for a rectangle taken a page up or down. */
function pageOf(target: unknown): number {
    const view = target as Partial<EditorView>
    return view.scrollDOM && view.defaultLineHeight ? Math.max(1, Math.floor(view.scrollDOM.clientHeight / view.defaultLineHeight) - 1) : 10
}

const columnCommands = new WeakSet<object>()

/** Whether `run` is the Command of a column key: one that acts only in code, with several carets or to make a rectangle, and hands the key on anywhere else. */
export const isColumnCommand = (run: unknown): boolean => typeof run === 'function' && columnCommands.has(run)

/** The Command of one key: the rule pressed over the selection as the rules read it, and the result dispatched. */
function columnCommand(spec: ColumnKey): StateCommand {
    const run: StateCommand = (target) => {
        const { state, dispatch } = target
        const columns = columnsOf(state)
        if (!columns || !(spec.always || answers(columns.state.sel))) return false
        if (spec.edit && state.readOnly) return true
        let next = columns.state
        for (let press = spec.page ? pageOf(target) : 1; press > 0; press--) next = pressColumnKey(next, spec.rule, columns.options)
        dispatch(state.update(transactionTo(state, columns, next, spec.edit ?? 'select')))
        return true
    }
    columnCommands.add(run)
    return run
}

/**
 * Text typed with a rectangle or with a caret past the end of its line, as the transaction that
 * puts it on every row; null for any other selection, which CodeMirror types into itself.
 */
export function columnTyping(state: EditorState, text: string): TransactionSpec | null {
    const columns = columnsOf(state)
    if (!columns || state.readOnly || text.includes('\n')) return null
    const { sel } = columns.state
    if (sel.type === 'stream' && !inVirtualSpace(sel)) return null
    return transactionTo(state, columns, typeText(columns.state, text, columns.options), 'input.type')
}

/** With several carets, back to the main one. */
const oneCaret: StateCommand = ({ state, dispatch }) => {
    if (!several(state)) return false
    dispatch(state.update({ selection: EditorSelection.create([state.selection.main]), userEvent: 'select' }))
    return true
}

/**
 * For a key that leaves the block: with several carets, back to the main one, and then on to the
 * key's usual command, which acts there.
 */
const oneCaretFirst: StateCommand = (target) => {
    oneCaret(target)
    return false
}

/** The keys that take one caret out of the block, or act on the outline: a page, the ends of the document. */
const LEAVING_KEYS = ['Mod-Enter', 'Mod-Shift-Enter', 'PageUp', 'PageDown', 'Shift-PageUp', 'Shift-PageDown', 'Mod-Home', 'Mod-End', 'Mod-Shift-Home', 'Mod-Shift-End']

/**
 * The keys of several carets, for the head of the outliner's key list (outliner-keymap.ts). Each
 * yields with one caret, but the ones that make a rectangle, which start from one caret in code.
 */
export function codeCaretBindings(): readonly KeyBinding[] {
    return [...COLUMN_KEYS.map((spec) => ({ key: spec.key, mac: spec.mac, run: columnCommand(spec) })), ...LEAVING_KEYS.map((key) => ({ key, run: oneCaretFirst }))]
}

// ── Every other chord ────────────────────────────────────────────────────────────────────────

type Pressed = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>

const chordOf = (mods: { alt: boolean; ctrl: boolean; meta: boolean; shift: boolean }, key: string) =>
    [mods.alt && 'Alt', mods.ctrl && 'Ctrl', mods.meta && 'Meta', mods.shift && 'Shift', key.length === 1 ? key.toLowerCase() : key].filter(Boolean).join('-')

/** A chord by its name in a key table, as one string the pressed chord can be compared with. */
function chordOfName(name: string, mac: boolean): string {
    const parts = name.split(/-(?!$)/)
    const key = parts.pop() ?? ''
    const has = (pattern: RegExp) => parts.some((part) => pattern.test(part))
    const mod = has(/^mod$/i)
    return chordOf({ alt: has(/^a(lt)?$/i), ctrl: has(/^(c|ctrl|control)$/i) || (mod && !mac), meta: has(/^(m|meta|cmd)$/i) || (mod && mac), shift: has(/^s(hift)?$/i) }, key)
}

/** The chord pressed. A letter or a digit is read from its place on the keyboard, since Option with a letter types another character on a Mac. */
function chordOfEvent(event: Pressed): string {
    const placed = /^(?:Key([A-Z])|Digit(\d))$/.exec(event.code)
    return chordOf({ alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey }, placed ? (placed[1] ?? placed[2]) : event.key)
}

/** The chords that act on the clipboard or the history, which several carets are kept through. */
const KEPT_CHORDS = ['Mod-c', 'Mod-x', 'Mod-v', 'Mod-Shift-v', 'Mod-z', 'Mod-y', 'Mod-Shift-z', 'Mod-a']

/**
 * Whether a chord pressed with several carets goes back to the main caret first: one held with Ctrl,
 * Alt or Cmd that some keymap binds and the column rules do not answer. The commands behind such
 * chords (select the line, a syntax unit, the next match) were written for one selection, and one
 * that joins the ranges into one leaves no way back to the column. A chord nothing binds here, such
 * as one of the window's, leaves the carets as they are.
 */
export function chordLeavesColumn(event: Pressed, bindings: readonly KeyBinding[], mac: boolean): boolean {
    if (!(event.ctrlKey || event.altKey || event.metaKey) || ['Alt', 'Control', 'Meta', 'Shift'].includes(event.key)) return false
    const chord = chordOfEvent(event)
    const names = (binding: { key?: string; mac?: string }) => (mac ? [binding.mac ?? binding.key] : [binding.key]).filter((name): name is string => name !== undefined)
    const answered = [...COLUMN_KEYS.flatMap(names), ...KEPT_CHORDS].some((name) => chordOfName(name, mac) === chord)
    return !answered && bindings.some((binding) => names(binding).some((name) => chordOfName(name, mac) === chord))
}

/** Ahead of every keymap: a chord the rules have no answer for is pressed at the main caret alone. */
const leaveColumnFirst = Prec.highest(
    EditorView.domEventHandlers({
        keydown(event, view) {
            if (drawsColumnSelection(view.state) && chordLeavesColumn(event, view.state.facet(keymap).flat(), isApplePlatform())) oneCaret(view)
            return false
        },
    }),
)

/**
 * Text typed with a rectangle, as an input handler. Only the plain shape, typed over the selection:
 * an IME or an autocorrect replacing a word hands in a range of its own, which is not the column's.
 */
export const columnInput = (view: EditorView, from: number, to: number, text: string): boolean => {
    const { main } = view.state.selection
    if (view.composing || from !== main.from || to !== main.to) return false
    const typed = columnTyping(view.state, text)
    if (typed) view.dispatch(typed)
    return typed !== null
}

/** Several carets allowed, and held to the code of one block: what any editor state with the outliner's keys needs. */
export function codeCarets(): Extension {
    // The paste filter is registered last, so it runs first: the confinement then reads the paste it left.
    return [
        EditorState.allowMultipleSelections.of(true),
        columnField,
        EditorState.transactionFilter.of(confineCarets),
        EditorState.transactionFilter.of(pasteAtOneCaret),
        columnHistory,
        afterHistory,
        // Ahead of the other input handlers: text typed into a rectangle is the rules' to place.
        Prec.high(EditorView.inputHandler.of(columnInput)),
        leaveColumnFirst,
    ]
}

// ── Undo and redo ────────────────────────────────────────────────────────────────────────────

/**
 * A column selection as a history step keeps it: the rules' selection, and which code of the block
 * it was counted in, as a key of that code ({@link codeKey}) so a step that runs over many keys keeps
 * no copy of the block for each. It holds no place in the document, so nothing has to carry it
 * through the changes made since: it stands again only where the block's code is that code once more.
 */
export interface SavedColumns {
    sel: ColumnSel
    code: string
}

/** A short key for a block's code: its length and a 53-bit hash of it (cyrb53), unequal for any two codes a person would meet. */
export function codeKey(text: string): string {
    let h1 = 0xdeadbeef
    let h2 = 0x41c6ce57
    for (let i = 0; i < text.length; i++) {
        const ch = text.charCodeAt(i)
        h1 = Math.imul(h1 ^ ch, 2654435761)
        h2 = Math.imul(h2 ^ ch, 1597334677)
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
    return `${text.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`
}

/** The column selection before a step and after it, kept with the step. */
interface StepColumns {
    before: SavedColumns | null
    after: SavedColumns | null
}

/**
 * Kept through the history's own joining of steps, which maps a step's effects through the changes
 * of the step it joins, and let go through any change made outside the history (another member's,
 * or the file's on disk), which the history maps its steps through. Holding no place, the columns
 * need no mapping. But a step the history would drop because such a change took all of its text
 * away is kept while it has an effect, and an undo of it would change nothing; letting the columns
 * go lets the step go. The history passes its joins a ChangeSet and an outside change's mapping a
 * ChangeDesc, which is how the two are told apart (`code-carets.test.ts` pins both).
 */
const stepColumns = StateEffect.define<StepColumns>({
    map: (value, mapping) => (mapping instanceof ChangeSet || mapping.empty ? value : undefined),
})

/**
 * The column selection `state` holds, as a history step keeps it, or null where the editor's own
 * selection says all of it: no rectangle and no place past the end of a line is held.
 */
export function savedColumnsOf(state: EditorState): SavedColumns | null {
    const held = state.field(columnField, false)
    if (!held) return null
    const columns = columnsOf(state)
    return columns && columns.state.sel === held.sel ? { sel: held.sel, code: codeKey(held.text) } : null
}

/**
 * What CodeMirror's history keeps with a step, beside the selection it keeps itself (Notepad++'s
 * selection history, `SCI_SETUNDOSELECTIONHISTORY`). An edit keeps the column selection that stood
 * before it and the one the rules left after it. An undo or a redo keeps what it carried, turned
 * the other way, so that the step it puts on the other stack goes back to where this one came from.
 *
 * The history keeps the editor's selection itself, but not a rectangle or a place past the end of
 * a line, and on redo it carries the selection before the step forward through the step's changes,
 * which over text typed in place of selected text is not the selection the step left.
 */
const columnHistory = invertedEffects.of((tr) => {
    if (!tr.docChanged) return []
    if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) {
        return tr.effects.flatMap((effect) => (effect.is(stepColumns) ? [stepColumns.of({ before: effect.value.after, after: effect.value.before })] : []))
    }
    const before = savedColumnsOf(tr.startState)
    const after = columnsLeftBy(tr)
    return before || after ? [stepColumns.of({ before, after })] : []
})

/**
 * The column selection `tr` leaves, as a history step keeps it: what the rules held after their
 * edit, or the editor's own ranges when it typed at several carets itself. Null for one caret, and
 * outside code. Read from the transaction, since the history keeps it while the state after it is
 * still being made: the block is the one the carets were in, its lines carried through the change.
 */
function columnsLeftBy(tr: Transaction): SavedColumns | null {
    const held = tr.effects.reduce<Held | null>((last, effect) => (effect.is(holdColumns) ? effect.value : last), null)
    // As the field takes it: only where it is the selection that results.
    if (held) return tr.newSelection.eq(held.projection) ? { sel: held.sel, code: codeKey(held.text) } : null
    const { ranges, mainIndex } = tr.newSelection
    const was = ranges.length > 1 ? bodyOfCarets(tr.startState) : null
    if (!was) return null
    const doc = tr.newDoc
    const first = doc.lineAt(tr.changes.mapPos(tr.startState.doc.line(was.first).from, -1)).number
    const last = doc.lineAt(tr.changes.mapPos(tr.startState.doc.line(was.last).to, 1)).number
    const body: CodeBody = { first, last, column: was.column }
    if (!ranges.every((range) => insideBody(doc, body, range))) return null
    const text = codeText(doc, body)
    const sel = streamOf(
        text,
        ranges.map((range) => ({ anchor: toFlat(doc, body, range.anchor), head: toFlat(doc, body, range.head) })),
        mainIndex,
        tr.startState.tabSize,
    )
    return { sel, code: codeKey(text) }
}

/**
 * The column selections an undo or a redo can give back: the selection before each step it went
 * back over, or after each step it went forward over. Steps typed one after another undo as one,
 * so there can be several; {@link selectionAfterHistory} takes the one whose code is the code now.
 */
export function columnsGivenBack(tr: Transaction): SavedColumns[] {
    return tr.effects.flatMap((effect) => (effect.is(stepColumns) && effect.value.before ? [effect.value.before] : []))
}

/**
 * After an undo or a redo, the selection it gives back, as Notepad++ gives it back: every caret,
 * and the rectangle with its places past the ends of lines, held again. `columns` are what the step
 * kept, and one of them stands when the block's code at the main caret is the code it was counted
 * in. `selection` is the editor's selection the step restored (the state's own by default).
 *
 * Otherwise the editor's selection stands, held to the code of one block as the confinement holds
 * any other: undo and redo pass no transaction filter, and a step back can restore several carets
 * where the text no longer has their block. A range that ends before it starts becomes a caret:
 * CodeMirror maps the two ends of a range to opposite sides of a replacement, and with touching
 * ranges each typed over, a range inside the one replacement comes out back to front.
 *
 * Null when the selection may stand as it is. What the listener dispatches after an undo or a redo
 * of the local history, and what the collaborative history's selection keeper dispatches
 * (collab-selection-history.ts). `spec/code-carets` models it as the second half of its Undo.
 */
export function selectionAfterHistory(
    state: EditorState,
    given: { selection?: EditorSelection; columns?: readonly SavedColumns[] } = {},
): { selection: EditorSelection; effects?: StateEffect<Held | null> } | null {
    const selection = forwards(given.selection ?? state.selection)
    const back = columnsBack(state, selection, given.columns ?? [])
    if (back) return back
    const kept = confined(state, selection)
    return kept.eq(state.selection) ? null : { selection: kept }
}

/** `selection` with every range that ends before it starts turned into a caret. */
function forwards(selection: EditorSelection): EditorSelection {
    if (!selection.ranges.some((range) => range.from > range.to)) return selection
    return EditorSelection.create(
        selection.ranges.map((range) => (range.from > range.to ? EditorSelection.cursor(range.to) : range)),
        selection.mainIndex,
    )
}

/**
 * `selection` as the confinement leaves the ranges of any transaction ({@link confineCarets}):
 * several only in the code of the block the main caret is in, the others let go, and with no
 * block, or none in it, the main caret alone.
 */
function confined(state: EditorState, selection: EditorSelection): EditorSelection {
    if (selection.ranges.length === 1 || state.facet(isTextFile)) return selection
    const body = codeBodyAt(state, selection.main.head)
    const kept = body ? selection.ranges.filter((range) => insideBody(state.doc, body, range)) : []
    if (kept.length === selection.ranges.length) return selection
    return kept.length === 0 ? EditorSelection.create([selection.main]) : EditorSelection.create(kept, nearestTo(kept, selection.main))
}

/**
 * The column selection of `columns` that stands again: one counted in the code that is now in the
 * block at the main caret of `selection`. Where several do (a step that left the code as it found
 * it), the one the editor's selection already shows.
 */
function columnsBack(state: EditorState, selection: EditorSelection, columns: readonly SavedColumns[]): { selection: EditorSelection; effects: StateEffect<Held | null> } | null {
    if (columns.length === 0 || state.facet(isTextFile)) return null
    const body = codeBodyAt(state, selection.main.head)
    if (!body) return null
    const text = codeText(state.doc, body)
    const code = codeKey(text)
    const standing = columns.filter((saved) => saved.code === code).map((saved) => ({ saved, projection: projectionOf(state.doc, body, text, saved.sel) }))
    if (standing.length === 0) return null
    const { saved, projection } = standing.find((one) => one.projection.eq(selection)) ?? standing[0]
    const held: Held = { sel: saved.sel, text, projection, from: state.doc.line(body.first).from, to: state.doc.line(body.last).to }
    return { selection: projection, effects: holdColumns.of(held) }
}

/**
 * What follows an undo or a redo of CodeMirror's own history, `step`, which left `state`: the
 * selection it gives back ({@link selectionAfterHistory}), in a transaction the history does not
 * keep. Null when the selection the step restored stands.
 */
export function afterHistoryStep(state: EditorState, step: Transaction): TransactionSpec | null {
    const after = selectionAfterHistory(state, { columns: columnsGivenBack(step) })
    return after && { ...after, userEvent: 'select', scrollIntoView: true, annotations: Transaction.addToHistory.of(false) }
}

/** Runs {@link afterHistoryStep} after an undo or a redo: they pass no transaction filter, so this comes after them. */
const afterHistory = EditorView.updateListener.of((update) => {
    const step = update.transactions.findLast((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))
    const after = step && afterHistoryStep(update.state, step)
    if (after) update.view.dispatch(after)
})

// ── The pointer ──────────────────────────────────────────────────────────────────────────────

/** The presses that may start a rectangle: those with Alt held that land in code. */
const rectanglePresses = new WeakSet<MouseEvent>()

/** Ctrl and a click (Cmd on a Mac), which adds a caret or takes one away. On a Mac, Ctrl and a click is a right-click. */
const addsCaret = (event: MouseEvent) => (isApplePlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) && !event.altKey && !event.shiftKey

/** A press with only Alt held: the start of a rectangle. */
const startsRectangle = (event: MouseEvent) => event.altKey && !event.ctrlKey && !event.metaKey

/**
 * Ready the selection for a rectangle from `pos`: one caret in this block. A press on selected text
 * would otherwise start a drag of the text itself, and carets left in another block would hold the
 * rectangle to that one.
 */
function readyRectangle(view: EditorView, pos: number, here: boolean, keep: boolean): void {
    // With Shift, in the block the caret is in, the rectangle runs from the anchor there is, so the selection is left as it stands.
    if (keep && here) return
    const { main, ranges } = view.state.selection
    if (ranges.length > 1 || !main.empty || !here) view.dispatch({ selection: { anchor: pos }, userEvent: 'select.pointer' })
}

/**
 * Ctrl and a click at `pos`: a caret there is taken away while another is left, and anywhere else
 * one is added, which is then the main caret. False when the click is on the only caret.
 */
function toggleCaret(view: EditorView, pos: number, body: CodeBody): boolean {
    const { state } = view
    const { main, ranges } = state.selection
    const held = heldInCode(state.doc, pos, body.column)
    const onCaret = (range: SelectionRange) => range.empty && range.head === held
    const at = ranges.findIndex(onCaret)
    if (at >= 0 && ranges.length === 1) return false
    const next = at >= 0 ? ranges.filter((_, i) => i !== at) : [...ranges, EditorSelection.cursor(held)].sort((a, b) => a.from - b.from)
    const mainIndex = at >= 0 ? Math.max(0, next.indexOf(main)) : next.findIndex(onCaret)
    view.dispatch({ selection: EditorSelection.create(next, mainIndex), userEvent: 'select.pointer' })
    return true
}

const pointerHandlers = EditorView.domEventHandlers({
    mousedown(event, view) {
        if (event.button !== 0 || view.state.facet(isTextFile)) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        const body = pos === null ? null : codeBodyAt(view.state, pos)
        if (pos === null || !body) return false
        const here = sameBody(body, codeBodyAt(view.state, view.state.selection.main.head))
        if (startsRectangle(event)) {
            rectanglePresses.add(event)
            readyRectangle(view, pos, here, event.shiftKey)
            return false
        }
        if (!addsCaret(event) || !here || !toggleCaret(view, pos, body)) return false
        event.preventDefault()
        return true
    },
})

/**
 * A crosshair over the code while Alt is held, where a drag makes a rectangle. The class goes on
 * the scroller, whose attributes CodeMirror leaves alone.
 */
const altCursor = ViewPlugin.fromClass(
    class {
        private readonly set: (event: KeyboardEvent | MouseEvent) => void
        private readonly clear: () => void

        constructor(private readonly view: EditorView) {
            this.set = (event) => view.scrollDOM.classList.toggle('gk-alt-held', event.altKey && !view.state.facet(isTextFile))
            this.clear = () => view.scrollDOM.classList.remove('gk-alt-held')
            const win = view.dom.ownerDocument.defaultView
            view.dom.addEventListener('keydown', this.set)
            view.dom.addEventListener('keyup', this.set)
            view.dom.addEventListener('mousemove', this.set)
            win?.addEventListener('blur', this.clear)
        }

        destroy(): void {
            const win = this.view.dom.ownerDocument.defaultView
            this.view.dom.removeEventListener('keydown', this.set)
            this.view.dom.removeEventListener('keyup', this.set)
            this.view.dom.removeEventListener('mousemove', this.set)
            win?.removeEventListener('blur', this.clear)
            this.clear()
        }
    },
)

const pointerTheme = EditorView.baseTheme({
    '.cm-scroller.gk-alt-held .cm-line.gk-code-block[data-code-line]': { cursor: 'crosshair' },
})

/** The `.cm-line` element that holds `pos`, or null when it is not drawn. */
function rowAt(view: EditorView, pos: number): HTMLElement | null {
    let node: Node | null = view.domAtPos(pos).node
    while (node && !(node instanceof HTMLElement && node.classList.contains('cm-line'))) node = node.parentNode
    return node as HTMLElement | null
}

/**
 * The width of one column of code. Code has a font of its own, so it is measured where it is drawn:
 * across a run of plain characters on the first line of the block in view that has one. A tab is
 * left out of the run, since the browser sets one from the line's start and the rules count from
 * the fence column, and so is any character that may be wider than a column.
 */
function columnWidth(view: EditorView, body: CodeBody): number {
    const { doc } = view.state
    const first = Math.max(body.first, doc.lineAt(view.viewport.from).number)
    const last = Math.min(body.last, doc.lineAt(view.viewport.to).number)
    for (let n = first; n <= last; n++) {
        const line = doc.line(n)
        const run = /[ -~]{2,}/.exec(line.text.slice(body.column))
        if (!run) continue
        const start = line.from + body.column + run.index
        const from = view.coordsAtPos(start, 1)
        const to = view.coordsAtPos(start + run[0].length, -1)
        if (from && to && to.left > from.left) return (to.left - from.left) / run[0].length
    }
    return view.defaultCharacterWidth
}

/** The place under the pointer, as the rules count it: on a line of the block, at the nearest column, past the end of the line too. */
function placeUnder(view: EditorView, columns: Columns, event: MouseEvent) {
    const { body, state } = columns
    const { doc, tabSize } = view.state
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
    const line = doc.line(Math.max(body.first, Math.min(body.last, doc.lineAt(pos).number)))
    const start = codeStart(line.from, line.text, body.column)
    const left = view.coordsAtPos(start, 1)?.left
    if (left === undefined) return null
    const x = Math.max(0, Math.round((event.clientX - left) / columnWidth(view, body)))
    return posAtColumn(state.text, toFlat(doc, body, start), x, tabSize, true)
}

/**
 * The rectangle a drag has just made, and the state it was made in: CodeMirror dispatches the
 * selection its style returns at once, from that same state, and the transaction that does is the
 * one that takes it. Any later transaction starts from another state, in this editor or in another.
 */
let pendingRectangle: { held: Held; from: EditorState } | null = null

/** The pointer selection that is the rectangle just made holds it, so its corners past the ends of lines are kept. */
const holdPointerRectangle = EditorState.transactionExtender.of((tr) => {
    const pending = pendingRectangle
    if (!pending || pending.from !== tr.startState || !tr.isUserEvent('select.pointer') || !tr.newSelection.eq(pending.held.projection)) return null
    pendingRectangle = null
    return { effects: holdColumns.of(pending.held) }
})

/**
 * Alt and a drag: a rectangle from the place pressed to the place under the pointer, either of
 * which may be past the end of its line. With Shift it runs from the anchor of the selection there
 * is. CodeMirror's own rectangle stops at line ends, which is why this is not it.
 */
const rectangleStyle = EditorView.mouseSelectionStyle.of((view, press): MouseSelectionStyle | null => {
    if (!rectanglePresses.has(press)) return null
    let anchor: ColumnSel['ranges'][number]['anchor'] | null = null
    return {
        update() {},
        get(current, extend) {
            const columns = columnsOf(view.state)
            const here = columns && placeUnder(view, columns, current)
            if (!columns || !here) return view.state.selection
            const { text, sel } = columns.state
            anchor ??= extend ? (sel.rect ?? sel.ranges[sel.main]).anchor : (placeUnder(view, columns, press) ?? here)
            const { tabSize, doc } = view.state
            const next = rectangleOf(text, { anchor, caret: here }, 'rectangle', columnOf(text, here, tabSize), tabSize)
            const projection = projectionOf(doc, columns.body, text, next)
            const held: Held = { sel: next, text, projection, from: doc.line(columns.body.first).from, to: doc.line(columns.body.last).to }
            pendingRectangle = { held, from: view.state }
            // The same ranges with a corner further past a line's end select nothing new, so no
            // transaction follows from CodeMirror: hold the rectangle with one of its own.
            if (projection.eq(view.state.selection)) queueMicrotask(() => view.state.selection.eq(projection) && view.dispatch({ effects: holdColumns.of(held) }))
            return projection
        },
    }
})

// ── What is drawn past the end of a line ─────────────────────────────────────────────────────

/** Whether the selection held has an end past the end of its line. */
function heldInVirtualSpace(state: EditorState): boolean {
    const columns = columnsOf(state)
    return columns !== null && inVirtualSpace(columns.state.sel)
}

/** One caret, or one piece of selection, drawn by the layer. */
class Drawn implements LayerMarker {
    constructor(
        private readonly className: string,
        private readonly left: number,
        private readonly top: number,
        private readonly width: number,
        private readonly height: number,
    ) {}

    eq(other: Drawn): boolean {
        return other.className === this.className && other.left === this.left && other.top === this.top && other.width === this.width && other.height === this.height
    }

    draw(): HTMLElement {
        const element = document.createElement('div')
        element.className = this.className
        element.style.left = `${this.left}px`
        element.style.top = `${this.top}px`
        if (this.width > 0) element.style.width = `${this.width}px`
        element.style.height = `${this.height}px`
        return element
    }
}

/**
 * Whether the selection is drawn here and not by the selection layer: several ranges in code, or
 * an end past the end of a line. The layer draws a range that reaches its line's end out to the
 * panel's edge, which reads as the whole row on a short row of a rectangle, and it knows no column
 * past a line's end.
 */
export function drawsColumnSelection(state: EditorState): boolean {
    const columns = columnsOf(state)
    return columns !== null && answers(columns.state.sel)
}

/** Where the layers draw from: the scroller's own corner, as CodeMirror's layers measure. */
function layerOrigin(view: EditorView): { left: number; top: number } {
    const scroller = view.scrollDOM.getBoundingClientRect()
    return { left: scroller.left - view.scrollDOM.scrollLeft * view.scaleX, top: scroller.top - view.scrollDOM.scrollTop * view.scaleY }
}

/** The x of a place of the rules on the screen: its place in the text, and its columns past the line's end. */
function xOf(view: EditorView, columns: Columns, place: { pos: number; vs: number }, width: number): number | null {
    const at = view.coordsAtPos(toDoc(view.state.doc, columns.body, columns.state.text, place.pos), place.vs > 0 ? -1 : 1)
    return at ? at.left + place.vs * width : null
}

/** The left and right edge of where code is drawn on the row of `pos`: from where a block scrolled sideways is cut off, to the panel's right edge. */
function codeEdges(view: EditorView, pos: number): [number, number] {
    const row = rowAt(view, pos)
    if (!row) return [-Infinity, Infinity]
    const box = row.getBoundingClientRect()
    return [box.left + codeClipInset(row), box.right]
}

/** The carets, each at its column: drawn here only while one stands past the end of its line, when CodeMirror's own are hidden. */
function caretMarkers(view: EditorView): Drawn[] {
    const columns = heldInVirtualSpace(view.state) ? columnsOf(view.state) : null
    if (!columns) return []
    const width = columnWidth(view, columns.body)
    const origin = layerOrigin(view)
    return columns.state.sel.ranges.flatMap((range, i) => {
        const pos = toDoc(view.state.doc, columns.body, columns.state.text, range.caret.pos)
        const at = view.coordsAtPos(pos, range.caret.vs > 0 ? -1 : 1)
        if (!at) return []
        const x = at.left + range.caret.vs * width
        const [left, right] = codeEdges(view, pos)
        // A caret scrolled under the numbers, or past the panel's edge, is not drawn over them.
        if (x < left - 1 || x > right) return []
        const kind = i === columns.state.sel.main ? 'cm-cursor-primary' : 'cm-cursor-secondary'
        return [new Drawn(`cm-cursor ${kind}`, x - origin.left, at.top - origin.top, 0, at.bottom - at.top)]
    })
}

type Place = { pos: number; vs: number }

/** The x of the start of line `n`'s code, and of one column past its end: where a range that runs through the line starts and ends on it. */
function lineSpan(view: EditorView, columns: Columns, width: number, n: number): [number | null, number | null] {
    const line = view.state.doc.line(n)
    const left = view.coordsAtPos(codeStart(line.from, line.text, columns.body.column), 1)?.left ?? null
    const right = view.coordsAtPos(line.to, -1)?.left ?? null
    // One column more than the text, for the line break the range takes with it.
    return [left, right === null ? null : right + width]
}

/** The left and right x of the selected part of line `n`, for a range that runs from `from` on line `first` to `to` on line `last`. */
function selectedSpan(view: EditorView, columns: Columns, width: number, n: number, ends: { from: Place; to: Place; first: number; last: number }): [number, number] | null {
    const [left, right] = lineSpan(view, columns, width, n)
    const start = n === ends.first ? xOf(view, columns, ends.from, width) : left
    const end = n === ends.last ? xOf(view, columns, ends.to, width) : right
    if (start === null || end === null) return null
    // Kept to where code is drawn: nothing over the numbers of a block scrolled sideways, or past the panel.
    const [low, high] = codeEdges(view, view.state.doc.line(n).from)
    const span: [number, number] = [Math.max(start, low), Math.min(end, high)]
    return span[1] > span[0] ? span : null
}

/**
 * The selected part of every range, a piece for each line it is on: from its start's column to its
 * end's, past the end of the line where an end stands there.
 */
function selectionMarkers(view: EditorView): Drawn[] {
    const columns = drawsColumnSelection(view.state) ? columnsOf(view.state) : null
    if (!columns) return []
    const { body, state } = columns
    const { doc } = view.state
    const width = columnWidth(view, body)
    const origin = layerOrigin(view)
    const out: Drawn[] = []
    const before = (a: Place, b: Place) => a.pos < b.pos || (a.pos === b.pos && a.vs <= b.vs)
    for (const range of state.sel.ranges) {
        const [from, to] = before(range.anchor, range.caret) ? [range.anchor, range.caret] : [range.caret, range.anchor]
        const first = doc.lineAt(toDoc(doc, body, state.text, from.pos)).number
        const last = doc.lineAt(toDoc(doc, body, state.text, to.pos)).number
        for (let n = first; n <= last; n++) {
            const span = selectedSpan(view, columns, width, n, { from, to, first, last })
            const row = view.lineBlockAt(doc.line(n).from)
            if (span) out.push(new Drawn('gk-column-selected', span[0] - origin.left, row.top + view.documentTop - origin.top, span[1] - span[0], row.height))
        }
    }
    return out
}

const drawnWhen = (update: { docChanged: boolean; selectionSet: boolean; viewportChanged: boolean; geometryChanged: boolean; startState: EditorState; state: EditorState }) =>
    update.docChanged || update.selectionSet || update.viewportChanged || update.geometryChanged || update.startState.field(columnField, false) !== update.state.field(columnField, false)

const virtualSpaceTheme = EditorView.baseTheme({
    '.gk-column-selected': { position: 'absolute', background: 'var(--gk-selection, #d4d4d4)' },
    '.gk-column-caret-layer': { pointerEvents: 'none' },
    '&.cm-focused > .cm-scroller > .gk-column-caret-layer': { animation: 'steps(1) cm-blink 1.2s infinite' },
    '&:not(.cm-focused) > .cm-scroller > .gk-column-caret-layer': { animationName: 'none !important' },
    '&.cm-focused > .cm-scroller > .gk-column-caret-layer .cm-cursor': { display: 'block' },
    // CodeMirror's own carets stand at the ends of the lines, not at the columns: hidden while these are drawn.
    '&.gk-virtual-carets .cm-cursorLayer': { visibility: 'hidden' },
})

/** The column selection as drawn: its selected columns, and its carets while one stands past the end of a line. */
function virtualSpaceLayer(): Extension {
    return [
        layer({
            above: true,
            class: 'gk-column-caret-layer',
            markers: caretMarkers,
            update(update, dom) {
                // A key restarts the blink, so a caret is never in its hidden half just after it moved (CodeMirror's own do the same).
                if (update.selectionSet || update.docChanged) dom.style.animationName = dom.style.animationName === 'cm-blink' ? 'cm-blink2' : 'cm-blink'
                return drawnWhen(update)
            },
        }),
        layer({ above: false, class: 'gk-column-selection-layer', markers: selectionMarkers, update: drawnWhen }),
        EditorView.editorAttributes.of((view) => ({ class: heldInVirtualSpace(view.state) ? 'gk-virtual-carets' : '' })),
        virtualSpaceTheme,
    ]
}

/**
 * The pointer's part: a rectangle with Alt and a drag, and a caret with Ctrl and a click, in code
 * only. Outside code Alt and a drag stays the plain selection it was, and a click with Ctrl never
 * adds a range of CodeMirror's own.
 */
export function codeCaretPointer(): Extension {
    return [pointerHandlers, rectangleStyle, holdPointerRectangle, EditorView.clickAddsSelectionRange.of(() => false), altCursor, pointerTheme, virtualSpaceLayer()]
}
