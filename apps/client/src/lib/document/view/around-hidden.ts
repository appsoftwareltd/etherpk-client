/**
 * The person's keys around text a shown run keeps and does not draw (`ShownRange.hidden`): a Block's
 * bullet in a field of its own lines, and a link the field hides (`hidden-link.ts`, Flashcards'
 * marker in the Flashcard Editor's Question, the amendment of ADR 0224 of 2026-12-08). The person
 * cannot see that text, so a key of theirs does what it would do were it not there, and nothing is
 * refused because of it. `shown-range.ts` runs this on each of their edits before judging it.
 */
import { ChangeSet, type ChangeSpec, EditorSelection, type EditorState, findClusterBreak, Transaction } from '@codemirror/state'

import type { HiddenSpan, ShownRange } from './shown-range'

/** Where the caret goes after an edit `aroundHidden` wrote: a place before it, and which side of text put there. */
interface CaretAfter {
    pos: number
    assoc: -1 | 1
    /** Characters past the mapped place: the length of text typed in place of a deletion that starts there. */
    past?: number
}

/** One change of an edit, in the document before it: `[from, to)` replaced by `text`. */
interface Change {
    from: number
    to: number
    text: string
}

/** One change written to go around hidden text, or `drop`: what the person meant changes nothing they can see. */
type Rewritten = { changes: ChangeSpec[]; caret: CaretAfter | null; touched: boolean } | 'drop'

/**
 * The person's edit `tr` made to go around the text the run hides: what they would have done had the
 * hidden text not been there. `tr` itself where it touches none of it; `drop` where nothing they can
 * see would change (Backspace at the start of a Block's own lines, whose bullet and the line above
 * are hidden, or Delete at the end of its line with a hidden link last), which is never refused
 * aloud, as Backspace at the start of a text field says nothing. Otherwise a new transaction,
 * unfiltered (the shown range's filter runs last of the filters):
 *
 * - A deletion or a replacement that reaches over hidden text deletes only what is either side of
 *   it, and what was typed goes where the deletion starts, before the hidden text.
 * - Text written over hidden text that writes it again at either end keeps one copy: a field's
 *   button that writes a whole empty Question, `- ` and the words, keeps its bullet.
 * - Text put inside hidden text goes after it, text put after hidden links that end the line's
 *   words goes before them, and text put at either edge of hidden text goes to the side whose words
 *   it joins on screen (`besideHidden`).
 * - Tab or Shift+Tab on the line, which changes the hidden bullet's indentation, is left for the
 *   shown range to judge: it refuses aloud, as it refuses Alt+Up.
 * - A deletion of hidden text alone (Backspace just after it, Delete just before it, which CodeMirror
 *   writes as the whole of an atomic range) deletes the character the person sees beyond it instead,
 *   or, at the end of the line, joins the Continuation Line below as Delete there does.
 * - One that reaches above the run through hidden text (a join onto a hidden line from the start of
 *   the first line, past its hidden bullet) is dropped.
 *
 * The caret goes where the person would expect it: after the text typed, or where the deletion was.
 */
export function aroundHidden(tr: Transaction, range: ShownRange): Transaction | 'drop' {
    const spans = range.hidden ?? []
    if (spans.length === 0) return tr
    const changes: ChangeSpec[] = []
    let caret: CaretAfter | null = null
    let touched = false
    let drop = false
    tr.changes.iterChanges((from, to, _fromB, _toB, inserted) => {
        const one = drop ? 'drop' : rewrite(tr, range, spans, { from, to, text: inserted.toString() })
        if (one === 'drop') {
            drop = true
            return
        }
        changes.push(...one.changes)
        caret = one.caret ?? caret
        touched ||= one.touched
    })
    if (drop) return 'drop'
    return touched ? rewritten(tr, changes, caret) : tr
}

/** The transaction of the changes `aroundHidden` wrote, with the caret where it says. */
function rewritten(tr: Transaction, changes: readonly ChangeSpec[], caret: CaretAfter | null): Transaction {
    const doc = tr.startState.doc
    const set = ChangeSet.of(changes, doc.length)
    const after: CaretAfter = caret ?? { pos: tr.startState.selection.main.head, assoc: -1 }
    // An edit that ends as the person's own would have, as text written over hidden text that keeps
    // it, keeps the selection that edit asked for.
    const same = set.apply(doc).eq(tr.newDoc)
    return tr.startState.update({
        changes: set,
        selection: same ? tr.newSelection : EditorSelection.cursor(set.mapPos(after.pos, after.assoc) + (after.past ?? 0)),
        effects: tr.effects,
        scrollIntoView: tr.scrollIntoView,
        userEvent: tr.annotation(Transaction.userEvent),
        ...(tr.annotation(Transaction.addToHistory) === false ? { annotations: Transaction.addToHistory.of(false) } : {}),
        filter: false,
    })
}

/** One change of the person's edit, written to go around the hidden text (see `aroundHidden`). */
function rewrite(tr: Transaction, range: ShownRange, spans: readonly HiddenSpan[], given: Change): Rewritten {
    const doc = tr.startState.doc
    const change = keptAtEnds(doc, spans, given)
    const touched = change !== given
    if (change.from === change.to) return insertion(doc, spans, change, touched)
    // An indent change on the hidden bullet is the shown range's to judge, and refuse aloud.
    const over = spans.filter((span) => change.from < span.to && change.to > span.from && !indentOnly(doc, span, change))
    if (over.length === 0) return { changes: [{ from: change.from, to: change.to, insert: change.text }], caret: null, touched }
    if (change.from < range.from) return 'drop'
    const parts = outside(over, change)
    if (parts.length > 0) return { changes: parts.map((part, i) => ({ ...part, insert: i === 0 ? change.text : '' })), caret: { pos: parts[0].from, assoc: -1, past: change.text.length }, touched: true }
    if (change.text !== '') {
        // Typed over hidden text alone, as code might: the words go before it.
        const before = Math.min(change.from, over[0].from)
        return { changes: [{ from: before, insert: change.text }], caret: { pos: before, assoc: 1 }, touched: true }
    }
    return stepPast(tr, spans, over)
}

/** `change` less hidden text it writes again at its start or its end; `change` itself when it writes none again. */
function keptAtEnds(doc: EditorState['doc'], spans: readonly HiddenSpan[], change: Change): Change {
    let { from, to, text } = change
    const textOf = (span: HiddenSpan) => doc.sliceString(span.from, span.to)
    const atStart = () => spans.find((span) => span.to > span.from && span.from === from && span.to <= to && text.startsWith(textOf(span)))
    const atEnd = () => spans.find((span) => span.to > span.from && span.to === to && span.from >= from && text.endsWith(textOf(span)))
    for (let span = atStart(); span; span = atStart()) {
        text = text.slice(span.to - span.from)
        from = span.to
    }
    for (let span = atEnd(); span; span = atEnd()) {
        text = text.slice(0, text.length - (span.to - span.from))
        to = span.from
    }
    return from === change.from && to === change.to ? change : { from, to, text }
}

/**
 * Text put in with nothing deleted: as it is, or after the hidden text it was put inside. Text put
 * after hidden links that end the line's words (the caret End, a click past the words or the field's
 * own caret leaves there, drawn at the end of the words) goes before them, where it is drawn.
 */
function insertion(doc: EditorState['doc'], spans: readonly HiddenSpan[], change: Change, touched: boolean): Rewritten {
    if (change.text === '') return { changes: [], caret: null, touched }
    const within = spans.find((span) => change.from > span.from && change.from < span.to)
    const at = within ? within.to : besideHidden(doc, spans, beforeTrailingLinks(doc, spans, change.from))
    if (at === change.from) return { changes: [{ from: change.from, insert: change.text }], caret: null, touched }
    return { changes: [{ from: at, insert: change.text }], caret: { pos: at, assoc: 1 }, touched: true }
}

/**
 * Where text put at an edge of hidden text goes, so it joins the words the caret was drawn beside: a
 * hidden link that takes the space before it is passed from its end to its start, one that takes the
 * space after it from its start to its end, and a hidden bullet from its start to its end. Either
 * edge is the same place on screen; the other would show the link's space as well.
 */
function besideHidden(doc: EditorState['doc'], spans: readonly HiddenSpan[], pos: number): number {
    const bullet = spans.find((span) => !span.link && span.from === pos && span.to > span.from)
    if (bullet) return bullet.to
    const leading = spans.find((span) => span.link && span.to === pos && doc.sliceString(span.from, span.from + 1) === ' ')
    if (leading) return leading.from
    const trailing = spans.find((span) => span.link && span.from === pos && doc.sliceString(span.to - 1, span.to) === ' ')
    return trailing ? trailing.to : pos
}

/** `pos`, or the start of the hidden links that end its line's words when it stands after them with nothing but spaces. */
function beforeTrailingLinks(doc: EditorState['doc'], spans: readonly HiddenSpan[], pos: number): number {
    const line = doc.lineAt(pos)
    if (doc.sliceString(pos, line.to).trim() !== '') return pos
    let at = pos
    const ending = () => spans.find((span) => span.link && span.from >= line.from && span.to <= at && doc.sliceString(span.to, at).trim() === '')
    for (let span = ending(); span; span = ending()) at = span.from
    return at
}

/** Whether `change` writes only spaces over spaces of a hidden bullet's indentation: Tab or Shift+Tab on the line. */
function indentOnly(doc: EditorState['doc'], span: HiddenSpan, change: Change): boolean {
    if (span.link || change.from < span.from || change.to > span.to || change.text.trim() !== '') return false
    return doc.sliceString(change.from, change.to).trim() === '' && /^[ \t]*$/.test(doc.sliceString(span.from, change.to))
}

/** The parts of `change`'s range that lie outside the hidden text it reaches over, in order. */
function outside(over: readonly HiddenSpan[], change: Change): { from: number; to: number }[] {
    const parts: { from: number; to: number }[] = []
    let at = change.from
    for (const span of over) {
        if (span.from > at) parts.push({ from: at, to: span.from })
        at = Math.max(at, span.to)
    }
    if (at < change.to) parts.push({ from: at, to: change.to })
    return parts
}

/** A deletion of hidden text alone: the character the person sees beyond it, in the key's direction, or `drop` at the line's edge. */
function stepPast(tr: Transaction, spans: readonly HiddenSpan[], over: readonly HiddenSpan[]): Rewritten {
    const doc = tr.startState.doc
    const head = tr.startState.selection.main.head
    const backward = tr.isUserEvent('delete.backward') || (!tr.isUserEvent('delete.forward') && head >= over[over.length - 1].to)
    const step = backward ? charBefore(doc, spans, over[0].from) : (charAfter(doc, spans, over[over.length - 1].to) ?? lineJoined(doc, over[over.length - 1].to))
    if (step === null) return 'drop'
    return { changes: [{ ...step, insert: '' }], caret: { pos: backward ? step.from : head, assoc: -1 }, touched: true }
}

/** The character the person sees just before `pos` on its line, past hidden text that ends there; null at the line's visible start. */
function charBefore(doc: EditorState['doc'], spans: readonly HiddenSpan[], pos: number): { from: number; to: number } | null {
    let at = pos
    for (let span = spans.find((one) => one.to === at); span; span = spans.find((one) => one.to === at)) at = span.from
    const line = doc.lineAt(pos)
    if (at <= line.from) return null
    return { from: line.from + findClusterBreak(line.text, at - line.from, false), to: at }
}

/**
 * At the end of a line the hidden text ends, Delete joins the next line on, as the outliner joins a
 * Continuation Line from the line's end (`mergeUp`): the break and the next line's indentation go.
 * Null on the document's last line, or when the next line is a bullet, which the shown range keeps
 * out of the own lines and the outliner never merges this way.
 */
function lineJoined(doc: EditorState['doc'], pos: number): { from: number; to: number } | null {
    const line = doc.lineAt(pos)
    if (pos !== line.to || line.number === doc.lines) return null
    const next = doc.line(line.number + 1)
    if (/^[ \t]*[-*+][ \t]/.test(next.text)) return null
    return { from: line.to, to: next.from + (/^[ \t]*/.exec(next.text)?.[0].length ?? 0) }
}

/** The character the person sees just after `pos` on its line, past hidden text that starts there; null at the line's end. */
function charAfter(doc: EditorState['doc'], spans: readonly HiddenSpan[], pos: number): { from: number; to: number } | null {
    let at = pos
    for (let span = spans.find((one) => one.from === at); span; span = spans.find((one) => one.from === at)) at = span.to
    const line = doc.lineAt(pos)
    if (at >= line.to) return null
    return { from: at, to: line.from + findClusterBreak(line.text, at - line.from, true) }
}
