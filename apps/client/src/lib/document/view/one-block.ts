/**
 * An editor that holds one [[Block]] (ADR 0224): a field of a Block Editor showing a Block's own
 * lines, such as the Question of Create a Flashcard and of the Flashcard Editor. Enter there never
 * starts a second Block: the outliner's Enter (`outliner-keymap.ts`) hands the keyboard to the
 * host's next field instead, and writes nothing, as Enter in the Task Editor's title saves rather
 * than splitting the task.
 *
 * The field is one line (the amendment of 2026-12-08, the owner's choice): Shift+Enter moves on as
 * Enter does, as in a text field, and a line break the person types or pastes, or a field's button
 * puts in, is a space ({@link oneLine}). A [[Mind Map]]'s Node editor is the exception (`breaks`, the
 * owner's choice of 2026-12-11): Shift+Enter there adds a [[Continuation Line]], a second line of the
 * Node's words, as it does in a document. A break pasted is still a space. The [[Continuation Line]]s a Block already has stay, shown
 * and editable: they are words of the question, which the Review shows, and joining them would
 * rewrite the person's text unasked. Enter, and a line break pasted, in a code block of the Block
 * are the code block's own.
 *
 * Where the field shows a Block of a document (`block-part-range.ts`), the run's own guard also
 * refuses any other edit that would leave a second Block among its lines: a `- ` typed at the
 * start of a Continuation Line, say.
 */
import { Annotation, ChangeSet, type ChangeSpec, EditorState, type Extension, Facet, Transaction } from '@codemirror/state'

import { analysisFor } from './analysis/editor-analysis'

/** What Enter does in an editor of one Block: the host's move to its next field. */
const oneBlockFacet = Facet.define<() => void, (() => void) | null>({ combine: (values) => values[0] ?? null })

/** Whether Shift+Enter adds a Continuation Line in an editor of one Block. */
const breaksFacet = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

/** Mark the editor as holding one Block, with what Enter does there. With `breaks`, Shift+Enter adds a Continuation Line. */
export function oneBlock(onEnter: () => void, options: { breaks?: boolean } = {}): Extension {
    return [oneBlockFacet.of(onEnter), breaksFacet.of(options.breaks === true), oneLine]
}

/** Whether Shift+Enter adds a Continuation Line in `state`'s editor of one Block, where it otherwise moves on as Enter does. */
export function oneBlockBreaks(state: EditorState): boolean {
    return state.facet(breaksFacet)
}

/**
 * Marks the transaction Shift+Enter makes over a selection (`lineBreakOverRange`, `outliner-keymap.ts`):
 * where the field takes line breaks, its break is the person's second line and stands. A break that
 * arrives any other way (a paste, a drop, a field's button) is a space, whatever the field.
 */
export const softBreakKey = Annotation.define<boolean>()

/** A line break and the indentation either side of it, as text put in a field of one line has them. */
const LINE_BREAK = /[ \t]*\r?\n[ \t]*/g

/**
 * Text the person puts in (typed, pasted, dropped, or put by a field's button) with its line breaks
 * made spaces, so the Block stays on its lines: one line, for a field of one Block. Text put inside a
 * code block of the Block keeps its line breaks, as a code line does. Another member's change is the
 * document's and stands.
 */
function oneLineEdit(tr: Transaction): ChangeSpec[] | null {
    if (!tr.docChanged || !tr.isUserEvent('input')) return null
    // Shift+Enter over a selection, in a field that takes line breaks: the editor's own soft line, left as it is.
    if (tr.annotation(softBreakKey) && tr.startState.facet(breaksFacet)) return null
    const blocks = analysisFor(tr.startState).fencedBlocks
    // A line of a code block from its opener on: a break put after the opener starts its first code line.
    const inCode = (index: number) => blocks.some((block) => index >= block.start && index < block.end)
    const changes: ChangeSpec[] = []
    let joined = false
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        const text = inserted.toString()
        const line = tr.startState.doc.lineAt(fromA).number - 1
        if (!text.includes('\n') || inCode(line)) {
            changes.push({ from: fromA, to: toA, insert: text })
            return
        }
        joined = true
        changes.push({ from: fromA, to: toA, insert: text.replace(LINE_BREAK, ' ') })
    })
    return joined ? changes : null
}

/** {@link oneLineEdit} as a filter: the edit with its line breaks made spaces, the caret after what was put in. */
const oneLine = EditorState.transactionFilter.of((tr) => {
    const changes = oneLineEdit(tr)
    if (!changes) return tr
    const set = ChangeSet.of(changes, tr.startState.doc.length)
    // The selection the edit asked for, carried back through its own changes and on through these.
    return { changes: set, selection: tr.newSelection.map(tr.changes.invertedDesc, -1).map(set, 1), effects: tr.effects, userEvent: tr.annotation(Transaction.userEvent), scrollIntoView: tr.scrollIntoView }
})

/** What Enter does in `state`'s editor when it holds one Block, or null in any other editor. */
export function oneBlockEnter(state: EditorState): (() => void) | null {
    return state.facet(oneBlockFacet)
}
