/**
 * The two parts of one bullet [[Block]] a Block Editor shows, each in an editor of its own (ADR
 * 0224): its **own lines**, the bullet's first line as written and its [[Continuation Line]]s, and
 * the Blocks **nested** under it, as the outline has them. Flashcards' Flashcard Editor shows a
 * Flashcard's Question and Answer this way, through `context.dialogs.editBlock`. For
 * `shown-range.ts`, as `task-part-range.ts` is for a task's parts.
 *
 * Both are read afresh from the Block on the editor's anchored line (`line-anchor.ts`) after every
 * change, so they follow the Block through lines added above it, and the nested part shows a Block
 * another member writes under it at once. An edit that would change the first line's indent, leave
 * a second Block among the own lines, or delete them is refused (`wholeBlock`, `ownLines`): the
 * Block's place in the outline is not this editor's to change, and its own lines are one Block. The
 * own lines are drawn as the Block's text alone (the amendment of ADR 0224, 2026-12-08): its bullet
 * is hidden, so there is no dot, no guide and no indent, and a link the field hides
 * (`hidden-link.ts`, Flashcards' marker in the Question) is kept in the document and not shown. The
 * nested part is drawn from the level below the Block, as a task's description is.
 */
import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state'

import { blockBodyEnd, firstChildIndentation, isBulletLine, MARKER_WIDTH } from '../outliner'
import { analysisFor } from './analysis/editor-analysis'
import { blockRange } from './block-actions'
import type { ShownPartNames } from './edit-refused'
import { hiddenLinkSpans } from './hidden-link'
import { anchoredLine } from './line-anchor'
import type { HiddenSpan, ShownRange, ShownRangeOf } from './shown-range'

/** Which part of a Block an editor shows: its own lines, or the Blocks nested under it. */
export type BlockPart = 'own' | 'nested'

/** A field's label as a sentence reads it: "Question" becomes "question". */
function inSentence(label: string): string {
    return label.charAt(0).toLowerCase() + label.slice(1)
}

/**
 * How a refused edit's notice names each part (`edit-refused.ts`), from the labels of the fields
 * that show them: "Kept in the answer", "That would join this line onto the question". The nested
 * part's first line sits under the own lines' last, so the line above it is the own part's.
 */
export function blockPartNames(labels: { own?: string; nested?: string }): Record<BlockPart, ShownPartNames> {
    const own = labels.own === undefined ? 'block' : inSentence(labels.own)
    return {
        own: { field: own, line: 'line', above: 'the line above it', owner: 'block' },
        nested: { field: labels.nested === undefined ? 'blocks under it' : inSentence(labels.nested), line: 'line', above: `the ${own}`, owner: 'block' },
    }
}

/**
 * The lines of `part` of the Block on the anchored line: null when that line is no bullet (it was
 * deleted, or is a paragraph or a heading), or the part has no lines (a Block with nothing nested
 * under it).
 */
function partOf(state: EditorState, part: BlockPart, hides?: (concept: string) => boolean): ShownRange | null {
    const line = anchoredLine(state)
    if (line === null) return null
    const block = blockRange(state, line)
    if (block === null) return null
    const { lines, fencedBlocks } = analysisFor(state)
    const ownEnd = blockBodyEnd([...lines], block.start, [...fencedBlocks])
    if (part === 'own') {
        const first = state.doc.line(block.start + 1)
        return { from: first.from, to: state.doc.line(ownEnd + 1).to, nestedUnder: line, wholeBlock: true, ownLines: true, hidden: ownHidden(first.text, first.from, hides) }
    }
    if (block.end <= ownEnd) return null
    return { from: state.doc.line(ownEnd + 2).from, to: state.doc.line(block.end + 1).to, nestedUnder: line }
}


/**
 * What a field of the Block's own lines hides of its first line `text`, at `from` in the document:
 * the bullet's indentation and marker, so the words start at the field's left edge with no dot; and
 * each link `hides` accepts, with the space beside it (`hidden-link.ts`).
 */
function ownHidden(text: string, from: number, hides: ((concept: string) => boolean) | undefined): HiddenSpan[] {
    // The bullet's indentation and its `- `, as the outliner reads a bullet line.
    const prefix = isBulletLine(text) ? (/^[ \t]*/.exec(text)?.[0].length ?? 0) + MARKER_WIDTH : 0
    const links = hides ? hiddenLinkSpans(text, prefix, hides) : []
    return [{ from, to: from + prefix }, ...links.map((span) => ({ from: from + span.from, to: from + span.to, link: true }))]
}

/**
 * Where `part` of the Block on the anchored line is, with the names a refused edit's notice gives it.
 * `hides` names the links the own lines keep and do not show (`BlockEditorField.hiddenLink`).
 */
export function blockPartRange(part: BlockPart, names: ShownPartNames, hides?: (concept: string) => boolean): ShownRangeOf {
    return Object.assign((state: EditorState) => partOf(state, part, hides), { names })
}

/** Where `part` of the Block on the anchored line is now, read from the state: what a host reads to tell an empty part. */
export function blockPartIn(state: EditorState, part: BlockPart): ShownRange | null {
    return partOf(state, part)
}

/**
 * The change that adds a Block under the Block on the anchored line, after everything nested under
 * it, with `text` in it and the caret at its end: the first Block of an empty nested part, as the
 * Flashcard Editor's empty Answer starts one when it is pressed or typed into, or one more, as its
 * Add file puts a file in. At the indentation of the Block's first nested Block, or of a first child
 * when it has none (`firstChildIndentation`). Null where the line holds no bullet.
 */
export function newNestedBlock(state: EditorState, text = ''): TransactionSpec | null {
    const line = anchoredLine(state)
    const block = line === null ? null : blockRange(state, line)
    if (block === null) return null
    const { lines, fencedBlocks } = analysisFor(state)
    const indent = firstChildIndentation([...lines], block.start, [...fencedBlocks])
    const at = state.doc.line(block.end + 1).to
    const insert = `\n${indent}- ${text}`
    return { changes: { from: at, insert }, selection: EditorSelection.cursor(at + insert.length) }
}

/** A line of a nested part with nothing in it: a bare `- ` (or `* `, `+ `), or a blank line. */
const EMPTY_LINE = /^[ \t]*(?:[-*+](?:[ \t]*))?$/

/**
 * The change that takes out the part nested under the Block on the anchored line when every line of
 * it is empty: the Flashcard Editor's Answer, started with its button and left with nothing typed,
 * which the dialog takes out again as it closes (`BlocksField.svelte`, `dropStartedEmptyPart`). The
 * Block is left as it was before the part was started. Null while any line of the part holds words,
 * a file or a checkbox, or when nothing is nested under the Block.
 */
export function emptyNestedRemoval(state: EditorState): TransactionSpec | null {
    const nested = partOf(state, 'nested')
    if (nested === null) return null
    const first = state.doc.lineAt(nested.from).number
    const last = state.doc.lineAt(nested.to).number
    for (let n = first; n <= last; n++) if (!EMPTY_LINE.test(state.doc.line(n).text)) return null
    // From the end of the Block's own lines, so the line break before the part goes with it.
    return { changes: { from: state.doc.line(first - 1).to, to: nested.to } }
}
