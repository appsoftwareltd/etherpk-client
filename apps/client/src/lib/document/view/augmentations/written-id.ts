/**
 * Augmentation: a [[Mind Map]]'s written id (` ^k3j9a`, ADR 0238) at the end of the bullet that
 * carries it. In a document that is a Mind Map the id is drawn as a small pill that says what it is,
 * a Node of the map: letters such as `^q2nzz` after a block mean nothing to a reader, and deleting
 * them loses the Node's place, its Connectors and its Pen Lines. The pill is one unit: the caret
 * steps over it, Backspace takes it whole, and a press opens the map at that Node. Words typed after
 * the pill go before it, so the id still ends its line, and a join or a paste that would leave words
 * after it puts it back at the end ({@link keepIdLast}). In a page that is not a Mind Map the same
 * letters are a person's own text and are left as written. A Mind Map's Node editor hides the id and
 * guards it instead ({@link writtenIdGuard}).
 */

import { ChangeSet, type ChangeSpec, EditorSelection, EditorState, type Extension, Facet, type Line, Prec, type Range, type StateCommand, StateField, type Text, Transaction, type TransactionSpec } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view'

import { setTrustedMarkup } from '#lib/security/trusted-types.js'
import { iconSvg } from '#lib/surface/icons.js'

import { fencedBlocks } from '../../fenced-code'
import { isMindMapText } from '../../mind-map/map-picture'
import { nameable } from '../../mind-map/map-records'
import { WRITTEN_ID } from '../../mind-map/written-id'
import { openConceptAtDocumentLine } from '../../open-concept'
import { contentColumn, contentStart, isBulletLine, lineIndent, opaqueLineFlags, ownerBulletIndex } from '../../outliner'
import { analysisFor } from '../analysis/editor-analysis'
import { editorDocument } from '../editor-document'
import { isInDialog } from '../in-dialog'
import { shownRangeIn } from '../shown-range'
import { type HiddenSyntaxSpec, hiddenSyntaxPieces, treeChanged } from './base-renderer'

/** Whether an editor guards its written ids ({@link writtenIdGuard}), and so hides them itself. */
const guarded = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/** How far down a page its frontmatter is looked for: a block longer than this is no frontmatter a person wrote. */
const FRONTMATTER_LINES = 200

/** The document's frontmatter block as text with its two fence lines, and where it ends, or null when it has none that closes. */
function frontmatterOf(doc: Text): { text: string; end: number } | null {
    if (doc.lines < 2 || doc.line(1).text.trim() !== '---') return null
    for (let n = 2; n <= Math.min(doc.lines, FRONTMATTER_LINES); n++) {
        const line = doc.line(n)
        if (line.text.trim() === '---') return { text: doc.sliceString(0, line.to), end: line.to }
    }
    return null
}

/**
 * Whether the document is marked as a [[Mind Map]], as every reader of the mark reads it
 * (`isMindMapText`): `mindmap: true` in its frontmatter. The map writes the mark with the first id
 * it writes, so a page whose ids are a map's has it. Read again only when a change reaches the
 * frontmatter, so typing in the body costs nothing.
 */
const mapPage = StateField.define<{ map: boolean; end: number }>({
    create: (state) => readMark(state.doc),
    update(value, tr) {
        if (!tr.docChanged) return value
        let reached = false
        // A change at or before the block's end, or on the first line of a page with no block yet.
        tr.changes.iterChangedRanges((from) => {
            if (from <= Math.max(value.end, tr.startState.doc.line(1).to) + 1) reached = true
        })
        return reached ? readMark(tr.state.doc) : value
    },
})

function readMark(doc: Text): { map: boolean; end: number } {
    const block = frontmatterOf(doc)
    return block ? { map: isMindMapText(block.text), end: block.end } : { map: false, end: 0 }
}

/** Whether `state`'s document draws its written ids as pills: a page marked as a Mind Map, in an editor that does not guard them itself. */
/** Whether the editor is a Mind Map's Node editor: it guards its written ids ({@link writtenIdGuard}), and its line is a Node. */
export function guardsWrittenIds(state: EditorState): boolean {
    return state.facet(guarded)
}

export function drawsIdPills(state: EditorState): boolean {
    return !state.facet(guarded) && (state.field(mapPage, false)?.map ?? false)
}

const PILL_HELP = 'The mind map names this node by an id kept here, for where the node was put, a connector or a pen line. The id stays when they are removed.'

/** The pill a written id is drawn as: the Mind Map's icon and what the block is to the map. */
class WrittenIdWidget extends WidgetType {
    eq(): boolean {
        return true
    }

    toDOM(view: EditorView): HTMLElement {
        // Inside a dialog nothing opens behind it: the pill says what the id is and does nothing.
        const opens = !isInDialog(view.state) && view.state.facet(editorDocument)?.concept !== undefined
        const pill = document.createElement(opens ? 'button' : 'span')
        pill.className = 'cm-asset-extension cm-written-id-pill'
        pill.setAttribute('data-testid', 'written-id-pill')
        pill.setAttribute('data-tooltip', opens ? `${PILL_HELP} Press to open the map at this node.` : PILL_HELP)
        const icon = pill.appendChild(document.createElement('span'))
        icon.className = 'cm-written-id-icon'
        icon.setAttribute('aria-hidden', 'true')
        setTrustedMarkup(icon, iconSvg('mindmap', { size: 14 }))
        // Not "Node": every block of the page is a node, and only those the map keeps something for carry an id.
        pill.append('Map')
        if (!opens) return pill
        pill.setAttribute('type', 'button')
        pill.setAttribute('aria-label', 'Kept by the mind map: open the map at this node')
        // mousedown, as the file pills take it, before the editor would place the caret.
        pill.addEventListener('mousedown', (event) => {
            if ((event as MouseEvent).button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            const shown = view.state.facet(editorDocument)
            if (shown?.concept === undefined) return
            // The line the pill is on now, read when it is pressed: lines above it may have come and gone.
            const line = view.state.doc.lineAt(view.posAtDOM(pill)).number - 1
            openConceptAtDocumentLine(shown.concept, line, shown.panelId)
        })
        return pill
    }

    ignoreEvent(): boolean {
        return true
    }
}

const pill = Decoration.replace({ widget: new WrittenIdWidget() })

/** The pills on the lines of `[from, to]`: one over each written id that ends a bullet, with the space before it. */
export function writtenIdPieces(state: EditorState, from: number, to: number): Range<Decoration>[] {
    if (!drawsIdPills(state)) return []
    const out: Range<Decoration>[] = []
    for (let pos = from; pos <= to; ) {
        const line = state.doc.lineAt(pos)
        const range = idRangeAt(state.doc, line.from)
        if (range) out.push(pill.range(range.from, range.to))
        pos = line.to + 1
    }
    return out
}

const pillSpec: HiddenSyntaxSpec = { pieces: writtenIdPieces }

/**
 * The pills over the lines in view, built as the editor's other hidden syntax is
 * (`hiddenSyntaxPieces`, which keeps them off the lines of a code block), and given to the editor as
 * atomic ranges too: the caret steps over a pill, and a delete beside it takes the id whole.
 */
const pills = ViewPlugin.fromClass(
    class {
        decorations: DecorationSet
        constructor(view: EditorView) {
            this.decorations = this.build(view)
        }
        build(view: EditorView): DecorationSet {
            return Decoration.set(hiddenSyntaxPieces(pillSpec, view.state, view.visibleRanges), true)
        }
        update(update: ViewUpdate) {
            const marked = update.state.field(mapPage, false)?.map !== update.startState.field(mapPage, false)?.map
            if (update.docChanged || update.viewportChanged || marked || treeChanged(update)) this.decorations = this.build(update.view)
        }
    },
    {
        decorations: (plugin) => plugin.decorations,
        provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations ?? Decoration.none),
    },
)

/**
 * What typing `text` at `from` writes when the caret stands after a written id's pill, or on a block
 * with no words before one: the text goes before the id, so the id still ends its line and the
 * records that name the Node still find it. Null anywhere else, where typing is typing. Text with a
 * line break is not typing, and is left to the paste and Enter rules.
 */
export function typedBeforeId(state: EditorState, from: number, to: number, text: string): TransactionSpec | null {
    if (from !== to || text.includes('\n') || !drawsIdPills(state)) return null
    const range = idRangeAt(state.doc, from)
    if (!range || !(from > range.from || (range.shared && from === range.from))) return null
    // Only where the id is drawn as a pill: on a line of a code block the letters are the code's own.
    const line = state.doc.lineAt(from)
    if (hiddenSyntaxPieces(pillSpec, state, [{ from: line.from, to: line.to }]).length === 0) return null
    // Before an id that had only the bullet's own space before it, the words bring the id's space.
    return {
        changes: { from: range.from, insert: range.shared ? `${text} ` : text },
        selection: EditorSelection.cursor(range.from + text.length),
        userEvent: 'input.type',
        scrollIntoView: true,
    }
}

/** The input handler: words typed after a pill go before it. A composition is left whole, as every input handler leaves it. */
const typeBeforeId = EditorView.inputHandler.of((view, from, to, text) => {
    if (view.composing || view.state.readOnly) return false
    const spec = typedBeforeId(view.state, from, to, text)
    if (!spec) return false
    view.dispatch(spec)
    return true
})

/**
 * Whether a person's own keys or pointer made the transaction: typed, deleted, pasted, cut, dropped,
 * dragged or moved (`own-editing.ts`). Not an undo or a redo, which puts back what stood and is let through.
 */
const byHand = (tr: Transaction) => ['input', 'delete', 'move'].some((event) => tr.isUserEvent(event))

/**
 * Whether `tr` is an edit the person made in this document, which the id's rule on a Mind Map's page
 * judges ({@link keepIdLast}). Every other change stands as it is: the map's own (`mindmap.edit`) and
 * another device's, which keep the id last themselves, an undo or a redo, a change kept out of the
 * history, and a word being composed, whose text the keyboard still holds.
 */
function ownEdit(tr: Transaction): boolean {
    return tr.docChanged && byHand(tr) && !tr.isUserEvent('input.type.compose') && tr.annotation(Transaction.addToHistory) !== false
}

/**
 * A written id, or a run of them, that a change left whole: where it stands in the document the
 * change leaves, its text with no space either side, and where the line it was on now starts.
 */
interface KeptId {
    from: number
    to: number
    text: string
    lineFrom: number
}

/** A range of the document a transaction changes, in the document it starts from. */
interface ChangedRange {
    from: number
    to: number
}

/**
 * Whether a change of `changed`, the ranges a transaction changes in the order of the document,
 * deletes any of `[from, to)` or puts text inside it. The first change that ends after `from` is the
 * only one that can, and a replace of every match of a search has thousands: found by halving.
 */
function reaches(changed: readonly ChangedRange[], from: number, to: number): boolean {
    let low = 0
    let high = changed.length
    while (low < high) {
        const mid = (low + high) >> 1
        if (changed[mid].to > from) high = mid
        else low = mid + 1
    }
    return low < changed.length && changed[low].from < to
}

/**
 * The written id on `line`, a line of the document `tr` starts from, as it stands once `tr` has run,
 * or null: the line has none, or it is a line of a code block, where no pill is drawn and the letters
 * are the code's own, or the change reaches into the id, which is then the person's own delete.
 *
 * The space before an id is not the id: a change may take it and leave the id whole, as the heal
 * after a delete does when it closes up the spaces after a bullet's mark. It goes with the id only
 * while it still stands right before it.
 */
function keptIdOn(tr: Transaction, line: Line, changed: readonly ChangedRange[]): KeptId | null {
    const state = tr.startState
    const range = idRangeAt(state.doc, line.from)
    if (!range || hiddenSyntaxPieces(pillSpec, state, [{ from: line.from, to: line.to }]).length === 0) return null
    // From the first `^` to the last letter: spaces after the id are the line's own, and stay where they are.
    const first = range.shared ? range.from : range.from + 1
    const text = state.doc.sliceString(first, range.to).trimEnd()
    const end = first + text.length
    if (reaches(changed, first, end)) return null
    // Text put in where the id starts is before it, and text put in where it ends is after it.
    const from = tr.changes.mapPos(first, 1)
    const spaced = first > range.from && !reaches(changed, range.from, first) && tr.changes.mapPos(range.from, 1) === from - 1
    return { from: spaced ? from - 1 : from, to: tr.changes.mapPos(end, -1), text, lineFrom: tr.changes.mapPos(line.from, 1) }
}

/**
 * The written ids `tr` could have taken off the end of their line, each as it stands once `tr` has
 * run ({@link keptIdOn}). Only the line a change starts on and the line it ends on are read: a line
 * between the two is deleted whole, and a line no change touches is as it was.
 */
function idsKept(tr: Transaction): KeptId[] {
    const changed: ChangedRange[] = []
    tr.changes.iterChangedRanges((from, to) => void changed.push({ from, to }))
    const read = new Set<number>()
    const kept: KeptId[] = []
    for (const pos of changed.flatMap((change) => [change.from, change.to])) {
        const line = tr.startState.doc.lineAt(pos)
        if (read.has(line.from)) continue
        read.add(line.from)
        const id = keptIdOn(tr, line, changed)
        if (id) kept.push(id)
    }
    return kept
}

/**
 * The line `id` belongs at the end of in `doc`, the document a change leaves: the first line of the
 * Block its words are in. Its own line when that is a bullet. Else its words were joined onto a
 * second line of another Block, and the line is the bullet that owns that line, as the outline reads
 * it (`ownerBulletIndex`). Null where the id is left as text: on prose, which is no Block, on a line
 * of a code block, and on its own line when only the bullet's mark was taken off it, since the mark
 * typed again makes it the block's id again.
 */
function homeOf(doc: Text, id: KeptId): Line | null {
    const line = doc.lineAt(id.from)
    if (isBulletLine(line.text)) return line
    if (line.from === id.lineFrom) return null
    const lines = doc.toString().split('\n')
    const blocks = fencedBlocks(lines)
    if (opaqueLineFlags(lines, blocks)[line.number - 1]) return null
    const owner = ownerBulletIndex(lines, line.number - 1, blocks)
    return owner === null ? null : doc.line(owner + 1)
}

/** What the id's rule does with the kept ids of one Block: the changes that move them, where carets at the line's end go, or the edit refused. */
type Mend = { changes: ChangeSpec[]; past: number | null } | 'refuse'

const NOTHING: Mend = { changes: [], past: null }

/**
 * What puts the kept ids of one Block back at the end of its first line, `home`. An id with words
 * after it on that line is taken out where it stands and written again after the words, before any
 * ids the line still ends with. An id on a second line of the Block, where a join left it, is taken
 * out and written after them all. Each is led by one space. The words are not rewritten, so the
 * caret stays where the edit put it. Nothing when every id still ends the line.
 *
 * A bullet that must hold one thing only (a picture, a code block's opening line, a task's Comments
 * bullet) carries no id (`nameable`, the one rule for it). An id a join left on a second line of such
 * a bullet stays there as text and the join stands, as on any page. An edit that would make the id's
 * own bullet one of them, with the id's letters in the middle of it, is refused: it would break the
 * id and the bullet both.
 */
function mendOf(home: Line, kept: readonly KeptId[]): Mend {
    const run = WRITTEN_ID.exec(home.text)
    // The space after the bullet's mark is the mark's, also where it was an id's own before the edit: it stays.
    const words = home.from + contentStart(home.text)
    // Where the line's words end: never inside the mark of a bullet with no words.
    const wordsEnd = Math.max(home.from + home.text.trimEnd().length, words)
    // Where the ids the line ends with start, or where its words end.
    const tail = run ? home.from + run.index : wordsEnd
    const ids = kept.map((id) => (id.from < words ? { ...id, from: words } : id))
    const before = ids.filter((id) => id.from <= home.to && id.from < tail)
    const below = ids.filter((id) => id.from > home.to)
    if (before.length + below.length === 0) return NOTHING
    if (!nameable(withoutIds(home, before))) return before.length > 0 ? 'refuse' : NOTHING
    // A stray that reaches the line's end (an id whose own space went) is written again where it ends.
    const at = Math.max(tail, before.at(-1)?.to ?? tail)
    const end = Math.max(wordsEnd, at)
    const written = (strays: readonly KeptId[]) => strays.map((id) => ` ${id.text}`).join('')
    const inserts = at === end ? [{ from: at, insert: written(before) + written(below) }] : [{ from: at, insert: written(before) }, { from: end, insert: written(below) }]
    const changes = [...before, ...below].map(({ from, to }): ChangeSpec => ({ from, to })).concat(inserts.filter((change) => change.insert !== ''))
    // Ids written after a run the line already ends with: a caret that stood after that run stays after them all, outside the pill.
    return { changes, past: run && below.length > 0 ? end : null }
}

/** The text of `home` with the ids `strays` taken out of it: the words the line is left with. */
function withoutIds(home: Line, strays: readonly KeptId[]): string {
    let words = ''
    let pos = home.from
    for (const id of strays) {
        words += home.text.slice(pos - home.from, id.from - home.from)
        pos = id.to
    }
    return words + home.text.slice(pos - home.from)
}

/**
 * `selection` carried through `set`, the ids' moves, with each end that stands at one of `past` put
 * after what is written there, or undefined when no end does and the editor's own mapping is right.
 */
function selectionPast(selection: EditorSelection, set: ChangeSet, past: readonly number[]): EditorSelection | undefined {
    if (!selection.ranges.some((range) => past.includes(range.anchor) || past.includes(range.head))) return undefined
    const end = (pos: number, mapped: number) => (past.includes(pos) ? set.mapPos(pos, 1) : mapped)
    const ranges = selection.ranges.map((range) => {
        const mapped = range.map(set)
        return EditorSelection.range(end(range.anchor, mapped.anchor), end(range.head, mapped.head))
    })
    return EditorSelection.create(ranges, selection.mainIndex)
}

/** The kept ids of `tr`, by the Block each belongs to: the first line of the Block, and its ids in the order of the document. */
function idsByBlock(tr: Transaction): { home: Line; ids: KeptId[] }[] {
    const blocks = new Map<number, { home: Line; ids: KeptId[] }>()
    for (const id of idsKept(tr)) {
        const home = homeOf(tr.newDoc, id)
        if (!home) continue
        const block = blocks.get(home.from) ?? { home, ids: [] }
        block.ids.push(id)
        blocks.set(home.from, block)
    }
    return [...blocks.values()]
}

/**
 * A change by hand that would take a written id off the end of its Block's first line, on a page that
 * is a Mind Map: a block joined onto the id's line with Backspace or Delete, a selection deleted or
 * typed over from the line's end, text pasted or dropped after the pill, a block with an id joined
 * onto another's second line. The id is put back at the end of the first line of the Block its words
 * are now in, in the same transaction, so one Undo takes back the edit and the move together. When
 * both joined blocks have an id the line keeps both, in order: every id of a run names the block, so
 * no record of the map loses its Node.
 *
 * The edit itself is kept as it was made and the move is added after it, so its effects and
 * annotations are the edit's own, and its selection but for a caret the ids are written before
 * ({@link selectionPast}). Only a person's own edit is judged ({@link ownEdit}).
 *
 * `Prec.highest`, so it runs after the paste and delete rules and reads the text they leave (filters
 * run from the last registered back, and the highest precedence is registered first). Run before
 * them, the id's move would be part of the paste they then place: a code block pasted after the pill
 * would take the id onto its opening line. An editor that shows part of a page registers its own
 * `Prec.highest` filters before this one (`shown-range.ts`, `text-arriving.ts`), so those run after
 * it and judge the edit with the id's move in it: a join whose id belongs on a line outside the part
 * shown is refused there, as an edit that reaches a hidden line.
 */
const keepIdLast = Prec.highest(
    EditorState.transactionFilter.of((tr) => {
        if (!ownEdit(tr) || !drawsIdPills(tr.startState)) return tr
        const mends = idsByBlock(tr).map(({ home, ids }) => mendOf(home, ids))
        if (mends.includes('refuse')) return []
        const moved = mends.filter((mend) => mend !== 'refuse')
        const changes = moved.flatMap((mend) => mend.changes)
        if (changes.length === 0) return tr
        const set = ChangeSet.of(changes, tr.newDoc.length)
        const past = moved.flatMap((mend) => (mend.past === null ? [] : [mend.past]))
        return [tr, { changes: set, selection: selectionPast(tr.newSelection, set, past), sequential: true }]
    }),
)

const theme = EditorView.baseTheme({
    // The file pills' box (`.cm-asset-extension`), with the map's icon before its word.
    '.cm-written-id-pill': { gap: '4px', fontWeight: '500', color: 'var(--gk-text-muted, currentColor)' },
    '.cm-written-id-icon': { display: 'inline-flex' },
    'button.cm-written-id-pill': { cursor: 'pointer' },
})

/** In a document that is a Mind Map the id is a pill that ends its line through a person's edits. A Mind Map's Node editor guards it instead ({@link writtenIdGuard}). */
export function writtenIdAugmentation(): Extension {
    return [mapPage, pills, typeBeforeId, keepIdLast, theme]
}

/**
 * The id's range on the line at `pos`, with the space before it, or null. On a bullet with no words
 * the space before the id is the bullet's own (`- ^k3j9a`): the range then starts at the `^`, and
 * `shared` says that words put in before the id have to bring a space of their own.
 */
function idRangeAt(doc: Text, pos: number): { from: number; to: number; shared: boolean } | null {
    const line = doc.lineAt(pos)
    const match = isBulletLine(line.text) ? WRITTEN_ID.exec(line.text) : null
    if (!match) return null
    const words = contentStart(line.text)
    return { from: line.from + Math.max(match.index, words), to: line.to, shared: match.index < words }
}

/** Every written id of the document, with the space before it. */
export function hiddenWrittenIds(state: EditorState): { from: number; to: number }[] {
    const out: { from: number; to: number }[] = []
    for (let n = 1; n <= state.doc.lines; n++) {
        const range = idRangeAt(state.doc, state.doc.line(n).from)
        if (range) out.push(range)
    }
    return out
}

const hidden = Decoration.replace({})
const hiddenIds = StateField.define<DecorationSet>({
    create: (state) => Decoration.set(hiddenWrittenIds(state).map((range) => hidden.range(range.from, range.to))),
    update: (set, tr) => (tr.docChanged ? Decoration.set(hiddenWrittenIds(tr.state).map((range) => hidden.range(range.from, range.to))) : set),
    provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
})

/** A position past the start of the id on its line, put at the id's start: the end of the Node's words. */
function beforeId(doc: Text, pos: number): number {
    const range = idRangeAt(doc, pos)
    return range && pos > range.from ? range.from : pos
}

/**
 * The selection of `state` with every end that stands in a written id or after it put before the id, or
 * null when none does. The guard's caret filter keeps this so for every transaction it sees. An undo
 * and a redo pass no filter, so the editor asks again after each update ({@link writtenIdGuard}).
 */
export function settledCaret(state: EditorState): EditorSelection | null {
    const selection = state.selection
    const clamped = EditorSelection.create(
        selection.ranges.map((range) => EditorSelection.range(beforeId(state.doc, range.anchor), beforeId(state.doc, range.head))),
        selection.mainIndex,
    )
    return clamped.eq(selection) ? null : clamped
}

/** Whether 1-based `line` is a line of a code block: its fence lines and its code. The keys below leave those to the code block's own rules. */
function inCode(state: EditorState, line: number): boolean {
    return analysisFor(state).fencedBlocks.some((block) => line - 1 >= block.start && line - 1 <= block.end)
}

/**
 * Shift+Enter on the line that carries a written id, in a Node's editor: the words right of the caret
 * go to a new line of the Node (a Continuation Line), and the id stays where it must be, last on the
 * Node's own line. The editor's own soft line would carry the id down with the words. False on any
 * other line, where the editor's own applies.
 *
 * Written as the smallest changes that do it (the id and the break put in at the caret, the old id
 * taken out), so the words either side stand where they stood: an undo and a redo put the caret back
 * where it was, and a letter another device types in those words at the same moment is kept.
 */
const breakBeforeId: StateCommand = ({ state, dispatch }) => {
    // An undo or a redo can leave the caret past the id, since no rule filters them: it is read as before the id.
    const main = { from: beforeId(state.doc, state.selection.main.from), to: beforeId(state.doc, state.selection.main.to) }
    const line = state.doc.lineAt(main.from)
    const range = idRangeAt(state.doc, main.from)
    if (!range || inCode(state, line.number)) return false
    // Never from inside the bullet's own mark.
    const from = Math.max(main.from, line.from + contentStart(line.text))
    const id = state.doc.sliceString(range.from, line.to).trim()
    // As the editor's soft line does it: the words either side keep their own spaces.
    const lead = ` ${id}\n${' '.repeat(contentColumn(line.text))}`
    // Among the words, what is right of the caret goes down as it is. A selection that runs past the id
    // is taken out, the id excepted, and what is left of the line it ends on is the new line's words.
    const changes = main.to <= range.from ? [{ from, to: main.to, insert: lead }, { from: range.from, to: line.to }] : [{ from, to: Math.max(main.to, line.to), insert: lead }]
    // No `userEvent`: the change is whole as it is, and the filters that correct a person's typing leave it alone.
    dispatch(state.update({ changes, selection: { anchor: from + lead.length }, scrollIntoView: true }))
    return true
}

/**
 * Backspace at the start of a Node's second line, or Delete at the end of its words on the first, in
 * a Node's editor: the second line's words join the first's before the written id, which stays last
 * on its line. The editor's own join would put them after the id. A second line that cannot join the
 * words (a code block's fence) stays, and the key does nothing. False anywhere else.
 */
function joinBeforeId(key: 'Backspace' | 'Delete'): StateCommand {
    return ({ state, dispatch }) => {
        const join = joinAt(state, key)
        if (!join) return false
        const { first, second, range, indent } = join
        // A code block's lines keep to themselves: joined to the words they would be no code block, and after the id they would break it.
        if (inCode(state, second.number)) return true
        // A second line with no words is taken away. Else the id, the break and the indentation between the two
        // lines' words go, and the id is written again after the second line's words. The words stand where they
        // stood, so the caret is at the join after an undo and a redo too, and never past the id.
        const id = state.doc.sliceString(range.from, first.to).trim()
        const changes = second.text.slice(indent).trim() === '' ? [{ from: first.to, to: second.to }] : [{ from: range.from, to: second.from + indent }, { from: second.to, insert: ` ${id}` }]
        dispatch(state.update({ changes, selection: { anchor: range.from }, scrollIntoView: true }))
        return true
    }
}

/**
 * The join `key` asks for at the caret: the id's line, the Node's line under it, the id's range, and
 * how far the second line is indented under the Node's words (spaces that are not its words). Null
 * when the caret is not where the two lines join, or the line under the id's is not the Node's.
 */
function joinAt(state: EditorState, key: 'Backspace' | 'Delete') {
    const main = state.selection.main
    const pair = main.empty ? linePair(state, main.head, key) : null
    const range = pair ? idRangeAt(state.doc, pair.first.from) : null
    if (!pair || !range || !ownLine(state, pair.first, pair.second)) return null
    const indent = contentColumn(pair.first.text)
    const atJoin = key === 'Backspace' ? main.head <= pair.second.from + indent : beforeId(state.doc, main.head) === range.from
    return atJoin ? { ...pair, range, indent } : null
}

/** The line Backspace at `head` would join onto and the line it is on, or the line Delete is on and the one under it. Null at the document's first or last line. */
function linePair(state: EditorState, head: number, key: 'Backspace' | 'Delete') {
    const here = state.doc.lineAt(head)
    if (key === 'Delete') return here.number < state.doc.lines ? { first: here, second: state.doc.line(here.number + 1) } : null
    return here.number > 1 ? { first: state.doc.line(here.number - 1), second: here } : null
}

/**
 * Whether `second`, the line under the id's line `first`, is a line of the same Node: one the editor
 * shows (`shown-range.ts`, the Node's own lines), indented under the Node's words, and no bullet. Any
 * other line is the page's: a blank line, prose, another Node, the Mind Map Block.
 */
function ownLine(state: EditorState, first: { text: string }, second: { from: number; to: number; text: string }): boolean {
    const run = shownRangeIn(state)
    if (run && (second.from < run.from || second.to > run.to)) return false
    const under = contentColumn(first.text)
    return !isBulletLine(second.text) && second.text.length >= under && second.text.slice(0, under).trim() === ''
}

/**
 * Shift+Enter over a selection that takes in the bullet's own mark, in a Node's editor: the selection
 * is drawn back to the Node's words first, and the key goes on to whatever answers it next. The
 * editor's soft line would otherwise go in before the mark, and the Node would be no bullet of the
 * page any more. Always false: it only moves the selection.
 */
const keepMarkOnBreak: StateCommand = ({ state, dispatch }) => {
    const main = state.selection.main
    const line = state.doc.lineAt(main.from)
    const words = line.from + contentStart(line.text)
    if (main.empty || !isBulletLine(line.text) || main.from >= words) return false
    dispatch(state.update({ selection: EditorSelection.range(Math.max(main.anchor, words), Math.max(main.head, words)) }))
    return false
}

/** The keys a Node's editor answers before the editor's own ({@link writtenIdGuard}): each keeps the id last on the Node's own line, and the Node a bullet. */
export const WRITTEN_ID_KEYS: readonly { key: string; run: StateCommand }[] = [
    { key: 'Shift-Enter', run: keepMarkOnBreak },
    { key: 'Shift-Enter', run: breakBeforeId },
    { key: 'Backspace', run: joinBeforeId('Backspace') },
    { key: 'Delete', run: joinBeforeId('Delete') },
]

/**
 * In a [[Mind Map]]'s Node editor the written id is the map's, not the person's (ADR 0238): it is
 * hidden, the caret never stands in it or after it, words typed at the end of the line or put in past
 * the id's start go before it, and a key that would delete into it does nothing. A letter typed after the id would leave the
 * bullet with no id, and every record that names the Node with nothing to draw on. The map's own
 * edits and another device's are let through.
 */
export function writtenIdGuard(): Extension {
    const refuseDeletes = EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged || !byHand(tr)) return tr
        let into = false
        tr.changes.iterChangedRanges((from, to) => {
            // A change that starts inside the id, or at its start and takes some of it, would break it.
            const range = idRangeAt(tr.startState.doc, from)
            if (range && to > from && from >= range.from && from < range.to) into = true
            // So would one that starts at the id's end and joins what follows onto its line: whole lines taken leave it last.
            if (range && to > from && from === range.to && to !== tr.startState.doc.lineAt(to).to) into = true
        })
        return into ? [] : tr
    })
    const keepWordsBefore = EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged || !byHand(tr)) return tr
        let moved = false
        const changes: ChangeSpec[] = []
        tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
            // Text put in past the start of the id goes in at its start: after the Node's last word.
            const range = from === to ? idRangeAt(tr.startState.doc, from) : null
            if (range && (from > range.from || (range.shared && from === range.from))) {
                moved = true
                // Before an id that had only the bullet's own space before it, the words bring the id's space.
                changes.push({ from: range.from, insert: range.shared ? `${inserted.toString()} ` : inserted })
            } else changes.push({ from, to, insert: inserted })
        })
        if (!moved) return tr
        const set = ChangeSet.of(changes, tr.startState.doc.length)
        // The selection the edit asked for, carried back through its own changes and on through these.
        return { changes: set, selection: tr.newSelection.map(tr.changes.invertedDesc, -1).map(set, 1), effects: tr.effects, userEvent: tr.annotation(Transaction.userEvent), scrollIntoView: tr.scrollIntoView }
    })
    /**
     * A change by hand that runs from the Node's words across the id, such as typing over a selection
     * that reaches into the Node's second line, takes the words either side of the id and leaves the id.
     */
    const keepIdThrough = EditorState.transactionFilter.of((tr) => {
        if (!tr.docChanged || !byHand(tr)) return tr
        /** Where the last change that ran across the id starts, and how much it puts in: the caret goes after that. */
        let across: { from: number; length: number } | null = null
        const changes: ChangeSpec[] = []
        tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
            const range = idRangeAt(tr.startState.doc, from)
            if (!range || from > range.from || to < range.to || to === from) return void changes.push({ from, to, insert: inserted })
            across = { from, length: inserted.length }
            changes.push({ from, to: range.from, insert: inserted })
            const last = tr.startState.doc.lineAt(to)
            // To the end of the line the change ends on: everything after the id goes.
            if (to === last.to || last.from <= range.to) return void changes.push({ from: range.to, to })
            // What is left of that line stays a line under the Node, with its own break and indentation,
            // and never joins the id's line after the id. Only deletions: no line break is put in.
            const indent = Math.min(lineIndent(last.text), to - last.from)
            if (last.from - 1 > range.to) changes.push({ from: range.to, to: last.from - 1 })
            changes.push({ from: last.from + indent, to })
        })
        if (across === null) return tr
        const { from, length } = across as { from: number; length: number }
        const set = ChangeSet.of(changes, tr.startState.doc.length)
        // The caret after what was put in, on the Node's own line: never among what is left of the line below.
        return { changes: set, selection: EditorSelection.cursor(set.mapPos(from, -1) + length), effects: tr.effects, userEvent: tr.annotation(Transaction.userEvent), scrollIntoView: tr.scrollIntoView }
    })
    // An undo and a redo are dispatched past every filter, so one can leave the caret after the id: it is put back at once.
    const settle = EditorView.updateListener.of((update) => {
        if ((!update.selectionSet && !update.docChanged) || !settledCaret(update.state)) return
        queueMicrotask(() => {
            const selection = settledCaret(update.view.state)
            if (selection) update.view.dispatch({ selection })
        })
    })
    // Before the editor's own keys: its soft line and its joins would carry words past the id.
    const keys = Prec.highest(keymap.of(WRITTEN_ID_KEYS.map((binding) => ({ ...binding }))))
    const keepCaretOut = EditorState.transactionFilter.of((tr) => {
        if (!tr.selection && !tr.docChanged) return tr
        const selection = tr.newSelection
        const clamped = EditorSelection.create(
            selection.ranges.map((range) => EditorSelection.range(beforeId(tr.newDoc, range.anchor), beforeId(tr.newDoc, range.head))),
            selection.mainIndex,
        )
        return clamped.eq(selection) ? tr : [tr, { selection: clamped, sequential: true }]
    })
    // The editor runs its transaction filters from the last to the first: the caret is put right after the words are.
    // The caret's own filter is `Prec.highest`, and the guard is registered before the run the editor shows
    // (`shownPart`, `editor-extensions.ts`), so it runs after every other filter: a field of one Block makes a
    // pasted line break a space and places the caret again (`one-block.ts`), and the shown run puts a caret
    // that left it at the run's end (`shown-range.ts`). Either could leave it past the id.
    return [guarded.of(true), hiddenIds, keys, settle, Prec.highest(keepCaretOut), refuseDeletes, keepWordsBefore, keepIdThrough]
}
