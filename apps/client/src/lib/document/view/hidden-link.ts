/**
 * A link a field keeps in the document but does not show: Flashcards' `[[Flashcard]]` marker in the
 * Question of the Flashcard Editor (`BlockEditorField.hiddenLink`, the amendment of ADR 0224 of
 * 2026-12-08). The field cannot take children and the marker cannot be pressed there, so showing it
 * only says something the field already is.
 *
 * - **What is hidden** ({@link hiddenLinkSpans}): each top-level link on the Block's first line whose
 *   concept the field hides (the concept itself, or another name of its page), with one space beside
 *   it, so the words either side keep one space between them: the space before it, or the space after
 *   it when it starts the words, or none when it is written against a word. A link inside code is text, and a scoped link that holds the concept
 *   (`[[[[Flashcard]] Tips]]`) names another concept, so neither is hidden.
 * - **Where it goes** ({@link linksMovedToEnd}): the person cannot see where the link stands, so it
 *   is put at the end of the line when the dialog closes, as one write, in the form the person wrote
 *   it. Nothing in the format must stay after it: a link to a PDF page that Create a Flashcard writes
 *   comes before the marker already, and a free tag may stand anywhere. Never while they type: a
 *   write in the middle of their own editing would tangle with their undo.
 *
 * What a key does around the hidden text is `around-hidden.ts`'s, which the shown range runs on each of the person's edits.
 */
import type { EditorState, TransactionSpec } from '@codemirror/state'

import { codeRanges, isInCode } from '../wikilink/code-ranges'
import { parseWikilinks } from '../wikilink/parser'
import { shownRangeIn } from './shown-range'

/** Text a field hides, as offsets into the text it was found in: `[from, to)`. */
export interface TextSpan {
    from: number
    to: number
}

/** The top-level links of `content` that `hides` accepts, outside its code, as offsets into it: `[start, end)`. */
function hiddenLinksIn(content: string, hides: (concept: string) => boolean): { start: number; end: number; text: string }[] {
    const links = parseWikilinks(content)
    const code = codeRanges(content)
    return links
        .filter((link) => !links.some((other) => other !== link && other.start <= link.start && link.end <= other.end))
        .filter((link) => !isInCode(code, link.start, link.end + 1) && hides(link.concept))
        .map((link) => ({ start: link.start, end: link.end + 1, text: link.text }))
}

/**
 * What a field hides of a Block's first line `text`, whose words start at `contentFrom` (after its
 * bullet): each link `hides` accepts, with the space before it (or after it, when the link starts the
 * words), in order. Offsets into `text`.
 */
export function hiddenLinkSpans(text: string, contentFrom: number, hides: (concept: string) => boolean): TextSpan[] {
    const content = text.slice(contentFrom)
    const spans: TextSpan[] = []
    for (const link of hiddenLinksIn(content, hides)) {
        let from = contentFrom + link.start
        let to = contentFrom + link.end
        const taken = spans.at(-1)?.to ?? contentFrom
        // The space before it, where a space or the line's end follows it; or, where the link starts
        // the words, the space after it. A link written against a word keeps the space on its other
        // side, which then parts the two words.
        const freeAfter = to === text.length || text[to] === ' '
        if (from - 1 >= taken && text[from - 1] === ' ' && freeAfter) from -= 1
        else if (from === taken && text[to] === ' ') to += 1
        spans.push({ from, to })
    }
    return spans
}

/**
 * The Block's first line `text` with each link `hides` accepts moved to its end, in the order written
 * and as written, after one space; or null when there is nothing to move: no such link, or only
 * spaces after every one of them (a line of nothing but the link included). A question emptied down
 * to its link loses the spaces left before it. `contentFrom` is where the words start, after the
 * bullet, which is kept as it is.
 */
export function linksMovedToEnd(text: string, contentFrom: number, hides: (concept: string) => boolean): string | null {
    const content = text.slice(contentFrom)
    const links = hiddenLinksIn(content, hides)
    if (links.length === 0) return null
    // The words, with each link and the space it takes cut out, as the field shows them.
    const spans = hiddenLinkSpans(text, contentFrom, hides)
    let words = ''
    let at = contentFrom
    for (const span of spans) {
        words += text.slice(at, span.from)
        at = span.to
    }
    words += text.slice(at)
    const written = links.map((link) => link.text).join(' ')
    const bare = words.trim()
    if (bare === '') {
        const alone = text.slice(0, contentFrom) + written
        return content.trimEnd() === written || alone === text ? null : alone
    }
    // Every link already after the last of the words: from the first link on, nothing but links and spaces.
    let after = ''
    let next = links[0].start
    for (const link of links) {
        after += content.slice(next, link.start)
        next = link.end
    }
    if (!/\S/.test(after + content.slice(next))) return null
    return `${text.slice(0, contentFrom)}${words.trimEnd()} ${written}`
}

/**
 * The change that moves each hidden link of the field's Block to the end of its first line
 * ({@link linksMovedToEnd}), as the Block Editor writes it when it closes: the smallest replacement
 * that gives the new line, so a peer's caret elsewhere on it stays put. Null when nothing moves, or
 * the field shows no Block. Not the person's own edit: the shown range lets it through as it is.
 */
export function hiddenLinksToEnd(state: EditorState, hides: (concept: string) => boolean): TransactionSpec | null {
    const range = shownRangeIn(state)
    if (!range?.hidden?.some((span) => span.link)) return null
    const line = state.doc.lineAt(range.from)
    // The bullet's own hidden text ends where the words start.
    const bullet = range.hidden.find((span) => !span.link && span.from === line.from)
    const moved = linksMovedToEnd(line.text, bullet ? bullet.to - line.from : 0, hides)
    if (moved === null) return null
    const { start, end } = sharedEnds(line.text, moved)
    return { changes: { from: line.from + start, to: line.to - end, insert: moved.slice(start, moved.length - end) } }
}

/** How many characters `before` and `after` share at their start, and after that at their end. */
function sharedEnds(before: string, after: string): { start: number; end: number } {
    const most = Math.min(before.length, after.length)
    let start = 0
    while (start < most && after[start] === before[start]) start++
    let end = 0
    while (end < most - start && after[after.length - 1 - end] === before[before.length - 1 - end]) end++
    return { start, end }
}
