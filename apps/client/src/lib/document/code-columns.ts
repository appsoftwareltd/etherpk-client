/**
 * The column selection of a [[Fenced Code Block]], as Notepad++ has it (Editor Content Rules →
 * Fenced Code Blocks → Several carets): what every key does to a rectangle of selections or to
 * several carets, over plain text and with no editor.
 *
 * The rules are read from the source of Notepad++ 8.9.9 and the Scintilla it ships (`Editor.cxx`,
 * `Selection.cxx`, `ScintillaEditView.cpp`), with its default settings. The names here are
 * Scintilla's, so a rule can be checked against its function there:
 *
 * - **A position** is a place in the text and a count of columns past the end of its line, the
 *   **virtual space** a rectangle may reach into. A caret there fills the gap with spaces when
 *   something is typed.
 * - **A rectangle** is two corners, its anchor and its caret, and one range for each line between
 *   them, each from the anchor's column to the caret's. Columns are counted as the text is drawn,
 *   a tab filling to its stop. A **thin** rectangle has no width and follows its anchor's column:
 *   what is left after typing.
 * - **A stream** selection is ranges that each move alone. Notepad++ turns a rectangle into one when
 *   an arrow, Home, End, Enter or Backspace is pressed without Alt, and so does this.
 *
 * The text is the code of one block: its lines without the fence column, joined by line feeds. The
 * block is the whole document to these rules, so no key takes a caret out of it. The editor's side
 * (which keys, the changes, the selection drawn) is `view/code-carets.ts`.
 *
 * Where this departs from Notepad++, each for a reason the rules give: ranges never overlap, since
 * CodeMirror's cannot, so Shift+Up and Down trim a neighbour as Shift+Left and Right do; Enter keeps the code's
 * indentation at every caret, as it does with one; virtual space is always filled with spaces; and
 * a rectangle stops at the block's first and last line.
 */

import { countColumn, findClusterBreak } from '@codemirror/state'

// ── The state ────────────────────────────────────────────────────────────────────────────────

/** A place in the text, and how many columns past the end of its line (only ever at a line end). */
export interface Pos {
    pos: number
    vs: number
}

/** One range: its fixed end and its moving end. */
export interface Rng {
    anchor: Pos
    caret: Pos
}

export type SelType = 'stream' | 'rectangle' | 'thin'

export interface ColumnSel {
    type: SelType
    /** In the order of the text. A rectangle has one for each of its lines. */
    ranges: readonly Rng[]
    main: number
    /** The rectangle's two corners; null for a stream selection. */
    rect: Rng | null
    /** The column a move up or down aims for: set by sideways moves and edits, kept by vertical ones. */
    lastX: number
}

/** One change to the text: `from`…`to` replaced by `insert`. */
export interface ColumnEdit {
    from: number
    to: number
    insert: string
}

export interface ColumnState {
    text: string
    sel: ColumnSel
    /** The changes that made this text from the state the key was pressed on, in order, each placed in the text as it then stood. */
    edits?: readonly ColumnEdit[]
}

export interface ColumnOptions {
    tabSize: number
    /** The columns one press of Tab indents by. */
    indentUnit: number
    /** A line whose indentation Tab and Shift+Tab must leave alone (a fence of a code sample). */
    keepIndent?: (line: string) => boolean
}

const at = (pos: number, vs = 0): Pos => ({ pos, vs })
const cursor = (p: Pos): Rng => ({ anchor: p, caret: p })
const cmp = (a: Pos, b: Pos) => a.pos - b.pos || a.vs - b.vs
const startOf = (r: Rng) => (cmp(r.anchor, r.caret) <= 0 ? r.anchor : r.caret)
const endOf = (r: Rng) => (cmp(r.anchor, r.caret) <= 0 ? r.caret : r.anchor)
const isEmpty = (r: Rng) => cmp(r.anchor, r.caret) === 0

// ── The text ─────────────────────────────────────────────────────────────────────────────────

// `lastIndexOf` reads a start before the text as its first character, which an empty first line is a line feed at.
export const lineStart = (text: string, pos: number) => (pos <= 0 ? 0 : text.lastIndexOf('\n', pos - 1) + 1)
export function lineEnd(text: string, pos: number): number {
    const end = text.indexOf('\n', pos)
    return end < 0 ? text.length : end
}
const next = (text: string, pos: number) => (pos >= text.length ? pos : findClusterBreak(text, pos, true))
const prev = (text: string, pos: number) => (pos <= 0 ? 0 : findClusterBreak(text, pos, false))

/** The end of the leading spaces and tabs of the line that starts at `start`. */
function indentEnd(text: string, start: number): number {
    let pos = start
    while (text[pos] === ' ' || text[pos] === '\t') pos++
    return pos
}

/** The drawn column of `p`: tabs filled to their stops, plus its virtual space. */
export function columnOf(text: string, p: Pos, tabSize: number): number {
    return countColumn(text.slice(lineStart(text, p.pos), p.pos), tabSize) + p.vs
}

/**
 * The position on the line starting at `start` nearest to drawn column `x`: the nearer edge of the
 * character under it, and past the end of the line the line's end, with the columns left over as
 * virtual space when `virtual` allows it (`SPositionFromLineX`).
 */
export function posAtColumn(text: string, start: number, x: number, tabSize: number, virtual: boolean): Pos {
    const end = lineEnd(text, start)
    let pos = start
    let col = 0
    while (pos < end) {
        const after = text[pos] === '\t' ? col + tabSize - (col % tabSize) : col + 1
        if (x < (col + after) / 2) break
        pos = next(text, pos)
        col = after
    }
    return at(pos, virtual && pos === end ? Math.max(0, Math.round(x - col)) : 0)
}

type CharClass = 'line' | 'space' | 'word' | 'punctuation'

function classOf(char: string | undefined): CharClass {
    if (char === undefined || char === '\n') return 'line'
    if (/\s/.test(char)) return 'space'
    return /[\p{L}\p{N}_]/u.test(char) ? 'word' : 'punctuation'
}

/** `Document::NextWordStart`: the start of the word before `pos`, or of the one after it. */
export function wordStart(text: string, pos: number, forward: boolean): number {
    if (forward) {
        const kind = classOf(text[pos])
        while (pos < text.length && classOf(text[pos]) === kind) pos++
        while (pos < text.length && classOf(text[pos]) === 'space') pos++
        return pos
    }
    while (pos > 0 && classOf(text[pos - 1]) === 'space') pos--
    const kind = classOf(text[pos - 1])
    while (pos > 0 && classOf(text[pos - 1]) === kind) pos--
    return pos
}

/** `Document::NextWordEnd` forwards: past the spaces, then to the end of the word after them. */
export function wordEnd(text: string, pos: number): number {
    while (pos < text.length && classOf(text[pos]) === 'space') pos++
    const kind = classOf(text[pos])
    while (pos < text.length && classOf(text[pos]) === kind) pos++
    return pos
}

/** `VCHome`: the first character of the line that is no space, or the line's start when already there. */
function softHome(text: string, pos: number): number {
    const start = lineStart(text, pos)
    const soft = indentEnd(text, start)
    return pos === soft ? start : soft
}

/** One line up or down from `p`, at drawn column `x`, never into virtual space. Past the first line is the text's start, and past the last its end. */
function lineAway(text: string, p: Pos, down: boolean, x: number, tabSize: number): Pos {
    if (down) {
        const end = lineEnd(text, p.pos)
        return end === text.length ? at(text.length) : posAtColumn(text, end + 1, x, tabSize, false)
    }
    const start = lineStart(text, p.pos)
    return start === 0 ? at(0) : posAtColumn(text, lineStart(text, start - 1), x, tabSize, false)
}

// ── Selections ───────────────────────────────────────────────────────────────────────────────

/** Several carets or ranges that each move alone, made from positions with no virtual space. */
export function streamOf(text: string, ranges: readonly { anchor: number; head: number }[], main: number, tabSize: number): ColumnSel {
    const made = ranges.map((range) => ({ anchor: at(range.anchor), caret: at(range.head) }))
    return tidy({ type: 'stream', ranges: made, main, rect: null, lastX: columnOf(text, made[main].caret, tabSize) })
}

/** The rectangle between two corners (`SetRectangularRange`): one range a line, the caret's line the main one. */
export function rectangleOf(text: string, rect: Rng, type: 'rectangle' | 'thin', lastX: number, tabSize: number): ColumnSel {
    const xAnchor = columnOf(text, rect.anchor, tabSize)
    const xCaret = type === 'thin' ? xAnchor : columnOf(text, rect.caret, tabSize)
    const first = lineStart(text, Math.min(rect.anchor.pos, rect.caret.pos))
    const last = lineStart(text, Math.max(rect.anchor.pos, rect.caret.pos))
    const ranges: Rng[] = []
    for (let start = first; ; start = lineEnd(text, start) + 1) {
        ranges.push({ caret: posAtColumn(text, start, xCaret, tabSize, true), anchor: posAtColumn(text, start, xAnchor, tabSize, true) })
        if (start >= last) break
    }
    const caretFirst = rect.caret.pos < rect.anchor.pos && lineStart(text, rect.caret.pos) !== lineStart(text, rect.anchor.pos)
    return { type, ranges, main: caretFirst ? 0 : ranges.length - 1, rect, lastX }
}

/**
 * A stream selection as CodeMirror will hold it: in the order of the text, a caret that touches the
 * range before it dropped (CodeMirror would join the two, and take the caret's direction for both),
 * and two ranges that overlap joined into one. A move that extends a range trims its neighbours
 * first ({@link trimmed}), so ranges overlap only when they were handed over that way.
 */
function tidy(sel: ColumnSel): ColumnSel {
    if (sel.type !== 'stream') return sel
    const mainRange = sel.ranges[sel.main]
    const sorted = [...sel.ranges].sort((a, b) => startOf(a).pos - startOf(b).pos)
    let main = sorted.indexOf(mainRange)
    for (let i = 1; i < sorted.length; i++) {
        const before = sorted[i - 1]
        const range = sorted[i]
        const empty = range.anchor.pos === range.caret.pos
        const meets = empty ? startOf(range).pos <= endOf(before).pos : startOf(range).pos < endOf(before).pos
        if (!meets) continue
        if (i <= main) main--
        sorted.splice(--i, 2, empty ? before : joined(before, range))
    }
    return { ...sel, ranges: sorted, main }
}

/** Two ranges that overlap as one, in the direction of the later, as CodeMirror joins them. */
function joined(before: Rng, range: Rng): Rng {
    const from = startOf(before)
    const to = endOf(range).pos >= endOf(before).pos ? endOf(range) : endOf(before)
    return range.anchor.pos > range.caret.pos ? { anchor: to, caret: from } : { anchor: from, caret: to }
}

/**
 * `range` with the part `by` covers taken away (`SelectionRange::Trim`): cut back at the end `by`
 * reaches, and left empty at its start when one of the two holds the other whole. So a range
 * extended over its neighbour pushes the neighbour's edge along, and the two never overlap.
 */
function trimmed(range: Rng, by: Rng): Rng {
    const [byStart, byEnd] = [startOf(by), endOf(by)]
    let [start, end] = [startOf(range), endOf(range)]
    if (cmp(byStart, end) > 0 || cmp(byEnd, start) < 0) return range
    const within = cmp(start, byStart) > 0 && cmp(end, byEnd) < 0
    const around = cmp(start, byStart) < 0 && cmp(end, byEnd) > 0
    if (within || around) end = start
    else if (cmp(start, byStart) <= 0) end = byStart
    else start = byEnd
    return cmp(range.anchor, range.caret) > 0 ? { caret: start, anchor: end } : { anchor: start, caret: end }
}

/** The ranges as plain positions, virtual space left out: what the editor's own selection holds. */
export function projected(sel: ColumnSel): { ranges: { anchor: number; head: number }[]; main: number } {
    return { ranges: sel.ranges.map((range) => ({ anchor: range.anchor.pos, head: range.caret.pos })), main: sel.main }
}

/** Whether any end of any range stands in virtual space. */
export const inVirtualSpace = (sel: ColumnSel) => sel.ranges.some((range) => range.anchor.vs > 0 || range.caret.vs > 0)

// ── Edits ────────────────────────────────────────────────────────────────────────────────────

/** A state being edited: the text and every position move together through each change. */
interface Work {
    text: string
    readonly ranges: Rng[]
    readonly edits: ColumnEdit[]
    readonly tabSize: number
}

function moved(p: Pos, from: number, to: number, length: number): Pos {
    if (p.pos >= to && !(from === to && p.pos === from)) return at(p.pos + length - (to - from), p.vs)
    return p.pos > from ? at(from) : p
}

/** Replace `from`…`to` with `insert`, and carry every range through it. */
function splice(work: Work, from: number, to: number, insert: string): void {
    if (from === to && insert === '') return
    work.text = work.text.slice(0, from) + insert + work.text.slice(to)
    work.edits.push({ from, to, insert })
    // In place: a caller may be half way through assigning to one of the ranges.
    work.ranges.forEach((range, i) => {
        work.ranges[i] = { anchor: moved(range.anchor, from, to, insert.length), caret: moved(range.caret, from, to, insert.length) }
    })
}

/** `ClearSelection` for one range: its text deleted, the caret at its start. A range of virtual space alone keeps the lesser of its two columns. */
function clearRange(work: Work, i: number): void {
    const range = work.ranges[i]
    const from = startOf(range)
    const to = endOf(range)
    if (from.pos < to.pos) splice(work, from.pos, to.pos, '')
    work.ranges[i] = cursor(from.pos < to.pos ? at(from.pos) : from)
}

/** `RealizeVirtualSpace`: the gap before a caret in virtual space filled with spaces, the caret after them. */
function fill(work: Work, i: number): void {
    const { pos, vs } = work.ranges[i].caret
    if (vs === 0) return
    splice(work, pos, pos, ' '.repeat(vs))
    work.ranges[i] = cursor(at(pos + vs))
}

function insert(work: Work, i: number, text: string): void {
    const { pos } = work.ranges[i].caret
    splice(work, pos, pos, text)
    work.ranges[i] = cursor(at(pos + text.length))
}

/** Delete `from`…`to` for range `i`, which is left as a caret at `from`. */
function cut(work: Work, i: number, from: number, to: number): void {
    if (from < to) splice(work, from, to, '')
    work.ranges[i] = cursor(at(from))
}

/** The ranges' indexes, last in the text first, so an edit never moves a range still to be edited. */
const lastFirst = (work: Work) => work.ranges.map((_, i) => i).reverse()

/**
 * The state after an edit. A rectangle becomes a thin one at the column of the caret on its
 * anchor's line (`ThinRectangularRange`), so every caret lines up again under the first; a stream
 * selection is tidied.
 */
function settle(before: ColumnState, work: Work): ColumnState {
    const { sel } = before
    let next: ColumnSel
    if (sel.type !== 'stream' && sel.rect) {
        const anchorFirst = lineStart(before.text, sel.rect.anchor.pos) <= lineStart(before.text, sel.rect.caret.pos)
        const [first, last] = [work.ranges[0].caret, work.ranges[work.ranges.length - 1].caret]
        next = rectangleOf(work.text, anchorFirst ? { anchor: first, caret: last } : { anchor: last, caret: first }, 'thin', 0, work.tabSize)
    } else {
        next = tidy({ type: 'stream', ranges: work.ranges, main: sel.main, rect: null, lastX: 0 })
    }
    return { text: work.text, sel: { ...next, lastX: columnOf(work.text, next.ranges[next.main].caret, work.tabSize) }, edits: work.edits }
}

const working = (state: ColumnState, options: ColumnOptions): Work => ({ text: state.text, ranges: [...state.sel.ranges], edits: [], tabSize: options.tabSize })

/** Notepad++'s own step before eight of the keys: a rectangle's ranges become a stream selection as they stand. */
const asStream = (state: ColumnState): ColumnState => (state.sel.type === 'stream' ? state : { text: state.text, sel: { ...state.sel, type: 'stream', rect: null } })

/** Text typed at every range (`InsertCharacter`): the selection replaced, virtual space filled, and a rectangle thin again. */
export function typeText(state: ColumnState, text: string, options: ColumnOptions): ColumnState {
    const work = working(state, options)
    for (const i of lastFirst(work)) {
        clearRange(work, i)
        fill(work, i)
        insert(work, i, text)
    }
    return settle(state, work)
}

/**
 * Enter (`NewLine`, after Notepad++ makes the selection a stream): a line break at every caret.
 * Each new line keeps the indentation the code has left of its caret, and a line left holding
 * indentation alone is emptied, as Enter does with one caret.
 */
function enter(state: ColumnState, options: ColumnOptions): ColumnState {
    const work = working(asStream(state), options)
    for (const i of lastFirst(work)) {
        clearRange(work, i)
        const { pos } = work.ranges[i].caret
        const start = lineStart(work.text, pos)
        const carried = work.text.slice(start, Math.min(pos, indentEnd(work.text, start)))
        const from = work.text.slice(start, pos).trim() === '' ? start : pos
        splice(work, from, pos, '\n' + carried)
        work.ranges[i] = cursor(at(from + 1 + carried.length))
    }
    return settle(asStream(state), work)
}

/** Backspace (`DelCharBack`, as a stream): with every range empty, one character before each caret, a line break included; otherwise the selected text alone. */
function backspace(state: ColumnState, options: ColumnOptions): ColumnState {
    const stream = asStream(state)
    const work = working(stream, options)
    const allEmpty = work.ranges.every(isEmpty)
    for (const i of lastFirst(work)) {
        const range = work.ranges[i]
        if (!allEmpty) {
            if (!isEmpty(range)) clearRange(work, i)
        } else if (range.caret.vs > 0) {
            work.ranges[i] = cursor(at(range.caret.pos, range.caret.vs - 1))
        } else {
            cut(work, i, prev(work.text, range.caret.pos), range.caret.pos)
        }
    }
    return settle(stream, work)
}

/**
 * Delete (`Clear`, with Notepad++'s own handling of line ends). A rectangle with width loses its
 * text. Carets alone each lose the character after them, and one in virtual space has its gap
 * filled. A caret at the end of a line joins the next line to it in a stream selection, and does
 * nothing in a rectangle.
 */
function forwardDelete(state: ColumnState, options: ColumnOptions): ColumnState {
    const work = working(state, options)
    const column = state.sel.type !== 'stream'
    const atLineEnd = (i: number) => isEmpty(work.ranges[i]) && work.text[work.ranges[i].caret.pos] === '\n'
    const some = work.ranges.some((range, i) => !atLineEnd(i))
    const allEmpty = work.ranges.every(isEmpty)
    for (const i of lastFirst(work)) {
        const joins = atLineEnd(i)
        if (some && !allEmpty) {
            if (!isEmpty(work.ranges[i])) clearRange(work, i)
        } else if (some) {
            fill(work, i)
            const { pos } = work.ranges[i].caret
            if (work.text[pos] !== '\n') cut(work, i, pos, next(work.text, pos))
        }
        if (joins && !column) {
            const { pos } = work.ranges[i].caret
            cut(work, i, pos, pos + 1)
        }
    }
    return settle(state, work)
}

/** Delete at one caret alone, which is no column: it takes the line break too, after filling its gap (`Clear`: `sel.Count() == 1`). */
function deleteAlone(state: ColumnState, options: ColumnOptions): ColumnState {
    const work = working(state, options)
    fill(work, 0)
    const { pos } = work.ranges[0].caret
    cut(work, 0, pos, next(work.text, pos))
    return settle(asStream(state), work)
}

const oneCaretAlone = ({ sel }: ColumnState) => sel.ranges.length === 1 && isEmpty(sel.ranges[0])

/** The deletes that take text from each caret to a place found from it: a word or the rest of a line, either way. */
function deleteTo(target: (text: string, pos: number) => number, backward: boolean) {
    return (state: ColumnState, options: ColumnOptions): ColumnState => {
        const from = backward ? asStream(state) : state
        const work = working(from, options)
        for (const i of lastFirst(work)) {
            work.ranges[i] = cursor(work.ranges[i].caret)
            if (backward) work.ranges[i] = cursor(at(work.ranges[i].caret.pos))
            else fill(work, i)
            const { pos } = work.ranges[i].caret
            const to = target(work.text, pos)
            cut(work, i, Math.min(pos, to), Math.max(pos, to))
        }
        return settle(from, work)
    }
}

/** The lines a range covers, as the start of its first and of its last: a range that ends at the start of a line leaves that line out. */
function linesOf(text: string, range: Rng): [number, number] {
    const first = lineStart(text, startOf(range).pos)
    const end = endOf(range).pos
    const last = lineStart(text, end)
    return last > first && end === last ? [first, lineStart(text, last - 1)] : [first, last]
}

/** Set the indentation of the line starting at `start` to `columns` spaces, where the line allows it. Returns the indentation's end. */
function setIndent(work: Work, start: number, columns: number, options: ColumnOptions): number {
    const end = indentEnd(work.text, start)
    if (options.keepIndent?.(work.text.slice(start, lineEnd(work.text, start)))) return end
    splice(work, start, end, ' '.repeat(Math.max(0, columns)))
    return start + Math.max(0, columns)
}

/** Tab or Shift+Tab for a range on one line (`Indent`). */
function indentCaret(work: Work, i: number, delta: 1 | -1, options: ColumnOptions): void {
    if (delta > 0) clearRange(work, i)
    const { pos } = work.ranges[i].caret
    const start = lineStart(work.text, pos)
    const unit = options.indentUnit
    const column = columnOf(work.text, at(pos), options.tabSize)
    const indent = columnOf(work.text, at(indentEnd(work.text, start)), options.tabSize)
    if (column <= indent) {
        work.ranges[i] = cursor(at(setIndent(work, start, delta > 0 ? indent + unit - (indent % unit) : indent - unit, options)))
    } else if (delta > 0) {
        insert(work, i, ' '.repeat(unit - (column % unit)))
    } else {
        // Shift+Tab right of the indentation changes no text: the caret goes back to the tab stop before it.
        const stop = Math.floor((column - 1) / unit) * unit
        work.ranges[i] = cursor(posAtColumn(work.text, start, stop, options.tabSize, false))
    }
}

/** Tab or Shift+Tab for a range that covers several lines: each is indented or outdented, and the range then covers them whole. */
function indentLines(work: Work, i: number, delta: 1 | -1, options: ColumnOptions): void {
    const range = work.ranges[i]
    const caretFirst = cmp(range.caret, range.anchor) < 0
    const [first, last] = linesOf(work.text, range)
    let count = 0
    // The last line first, so a change never moves the start of a line still to come.
    for (let start = last; ; start = lineStart(work.text, start - 1)) {
        const blank = start === lineEnd(work.text, start)
        const columns = columnOf(work.text, at(indentEnd(work.text, start)), options.tabSize)
        // Tab leaves an empty line empty.
        if (!(delta > 0 && blank)) setIndent(work, start, columns + delta * options.indentUnit, options)
        count++
        if (start <= first) break
    }
    let after = first
    for (let line = 0; line < count; line++) after = Math.min(work.text.length, lineEnd(work.text, after) + 1)
    work.ranges[i] = caretFirst ? { caret: at(first), anchor: at(after) } : { anchor: at(first), caret: at(after) }
}

function indent(delta: 1 | -1) {
    return (state: ColumnState, options: ColumnOptions): ColumnState => {
        const work = working(state, options)
        for (const i of lastFirst(work)) {
            const range = work.ranges[i]
            const oneLine = lineStart(work.text, range.anchor.pos) === lineStart(work.text, range.caret.pos)
            if (oneLine) indentCaret(work, i, delta, options)
            else indentLines(work, i, delta, options)
        }
        return settle(state, work)
    }
}

// ── Moves ────────────────────────────────────────────────────────────────────────────────────

type Step = (text: string, range: Rng, x: number, tabSize: number) => Pos

/** One character left: out of virtual space a column at a time, and from the start of a line to the end of the one before. */
const charLeft: Step = (text, { caret }) => (caret.vs > 0 ? at(caret.pos, caret.vs - 1) : at(prev(text, caret.pos)))
/** One character right: from the end of a line, virtual space or not, to the start of the next. */
const charRight: Step = (text, { caret }) => at(next(text, caret.pos))

const STEPS: Record<string, { step: Step; sideways: boolean }> = {
    left: { step: charLeft, sideways: true },
    right: { step: charRight, sideways: true },
    wordLeft: { step: (text, { caret }) => at(wordStart(text, caret.pos, false)), sideways: true },
    wordRight: { step: (text, { caret }) => at(wordStart(text, caret.pos, true)), sideways: true },
    wordRightEnd: { step: (text, { caret }) => at(wordEnd(text, caret.pos)), sideways: true },
    home: { step: (text, { caret }) => at(softHome(text, caret.pos)), sideways: true },
    end: { step: (text, { caret }) => at(lineEnd(text, caret.pos)), sideways: true },
    up: { step: (text, { caret }, x, tabSize) => lineAway(text, caret, false, x, tabSize), sideways: false },
    down: { step: (text, { caret }, x, tabSize) => lineAway(text, caret, true, x, tabSize), sideways: false },
}

/**
 * A move of every range, each alone (`HorizontalMove`, `CursorUpOrDown` on a stream selection).
 * Left and Right without Shift take a range with text to its edge. Up and Down aim the main caret
 * at the remembered column and every other at its own. With Shift a range that grows over a
 * neighbour trims it (`TrimOtherSelections`); Scintilla leaves that out for Shift+Up and Down,
 * where its ranges overlap, which CodeMirror's cannot.
 */
function move(name: string, extend: boolean) {
    const { step, sideways } = STEPS[name]
    const collapses = !extend && (name === 'left' || name === 'right')
    return (state: ColumnState, options: ColumnOptions): ColumnState => {
        const { text, sel } = asStream(state)
        const ranges = [...sel.ranges]
        // Each in turn, so a range a neighbour has trimmed moves from where that left it.
        ranges.forEach((_, i) => {
            const range = ranges[i]
            if (collapses && !isEmpty(range)) {
                ranges[i] = cursor(name === 'left' ? startOf(range) : endOf(range))
                return
            }
            const x = i === sel.main ? sel.lastX : columnOf(text, range.caret, options.tabSize)
            const grown = { anchor: range.anchor, caret: step(text, range, x, options.tabSize) }
            if (extend) ranges.forEach((other, j) => (ranges[j] = j === i ? grown : trimmed(other, grown)))
            else ranges[i] = cursor(grown.caret)
        })
        const next = tidy({ ...sel, ranges })
        return { text, sel: { ...next, lastX: sideways ? columnOf(text, next.ranges[next.main].caret, options.tabSize) : sel.lastX } }
    }
}

const RECT_STEPS: Record<string, Step> = {
    left: (text, { caret }) => (caret.vs > 0 && caret.pos === lineEnd(text, caret.pos) ? at(caret.pos, caret.vs - 1) : at(prev(text, caret.pos))),
    right: (text, { caret }) => (caret.pos === lineEnd(text, caret.pos) ? at(caret.pos, caret.vs + 1) : at(next(text, caret.pos))),
    home: STEPS.home.step,
    end: STEPS.end.step,
    up: STEPS.up.step,
    down: STEPS.down.step,
}

/** Whether `pos` is on the last line of the text (`down`) or on its first. */
const atEdge = (text: string, pos: number, down: boolean) => (down ? lineEnd(text, pos) === text.length : lineStart(text, pos) === 0)

/**
 * Alt+Shift and a key (`…RECTEXTEND`): the rectangle's caret corner moves and its anchor stays. From
 * a stream selection the main range becomes the rectangle. Right at the end of the corner's line
 * goes on into virtual space; up and down never do. Up on the first line and Down on the last do
 * nothing: in Notepad++ those are the ends of the file, where the corner jumps to the start or the
 * end of the text, and a block's first and last line of code are no such place to the person typing.
 */
function rectExtend(name: string) {
    const step = RECT_STEPS[name]
    const sideways = name !== 'up' && name !== 'down'
    return (state: ColumnState, options: ColumnOptions): ColumnState => {
        const { text, sel } = state
        const rect = sel.rect ?? sel.ranges[sel.main]
        if (!sideways && atEdge(text, rect.caret.pos, name === 'down')) return state
        const caret = step(text, rect, sel.lastX, options.tabSize)
        const next = rectangleOf(text, { anchor: rect.anchor, caret }, 'rectangle', sel.lastX, options.tabSize)
        return { text, sel: sideways ? { ...next, lastX: columnOf(text, next.ranges[next.main].caret, options.tabSize) } : next }
    }
}

/** Escape: a rectangle goes to one caret at its caret corner, and a stream selection to its main range. */
function escape(state: ColumnState): ColumnState {
    const { text, sel } = state
    const main = sel.ranges[sel.main]
    const kept = sel.type === 'stream' ? main : cursor(at(main.caret.pos))
    return { text, sel: { type: 'stream', ranges: [kept], main: 0, rect: null, lastX: sel.lastX } }
}

// ── The keys ─────────────────────────────────────────────────────────────────────────────────

type Handler = (state: ColumnState, options: ColumnOptions) => ColumnState

const sides = (name: string) => ({ [name]: move(name, false), [`${name}Extend`]: move(name, true) })

const KEYS: Record<string, Handler> = {
    ...sides('left'),
    ...sides('right'),
    ...sides('up'),
    ...sides('down'),
    ...sides('home'),
    ...sides('end'),
    ...sides('wordLeft'),
    wordRight: move('wordRight', false),
    wordRightExtend: move('wordRightEnd', true),
    rectLeft: rectExtend('left'),
    rectRight: rectExtend('right'),
    rectUp: rectExtend('up'),
    rectDown: rectExtend('down'),
    rectHome: rectExtend('home'),
    rectEnd: rectExtend('end'),
    enter,
    tab: indent(1),
    backtab: indent(-1),
    backspace,
    delete: (state, options) => (oneCaretAlone(state) ? deleteAlone(state, options) : forwardDelete(state, options)),
    wordBackspace: deleteTo((text, pos) => wordStart(text, pos, false), true),
    wordDelete: deleteTo((text, pos) => wordStart(text, pos, true), false),
    lineBackspace: deleteTo(lineStart, true),
    lineDelete: deleteTo(lineEnd, false),
    escape,
}

/** The names of every key the rules cover, for a test that presses them all. */
export const COLUMN_KEYS: readonly string[] = Object.keys(KEYS)

/** What the key named `key` does to `state`. */
export function pressColumnKey(state: ColumnState, key: string, options: ColumnOptions): ColumnState {
    return KEYS[key](state, options)
}
