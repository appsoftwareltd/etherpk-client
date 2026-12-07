/**
 * A [[Flashcard]]'s marker on a published site and on paper (ADR 0222). A bullet or paragraph with a link to
 * Flashcard on its first line is a Flashcard, which the person reviews in EtherPK. The marker is a
 * note to EtherPK, not a link a reader can follow, so the publisher and a print take it out, with
 * the one space beside it, and the Flashcard reads as the ordinary bullets it is written as. Taken out
 * before rendering, so a published page has no link to a missing Flashcard page and the publish
 * report names none.
 *
 * Only a marker counts: a link to Flashcard on a later line, in a heading (a heading written inside
 * a bullet, `- ## Topic`, and a setext heading too), on a task, in code or inside another link makes
 * no Flashcard and stays a link, as the Flashcards extension's scan reads it. The marker is `[[Flashcard]]`, or a link to
 * another name of the document that answers to Flashcard (`[[fc]]` where the page Flashcard has the
 * alias `fc`). Which blocks are bullets and paragraphs is the derived-block model's call
 * (`block-model.ts`), the outline the index and the editor read.
 */

import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'

import { buildBacklinkIndex, canonicalKey, conceptKey } from '../backlinks/backlink-index'
import { type Block, parseBlocks } from '../block-model'
import { fencedBlocks } from '../fenced-code'
import { containsCipherFence } from '../protection/fence-info'
import { type CodeRange, codeRanges, isInCode } from '../wikilink/code-ranges'
import type { Wikilink } from '../wikilink/model'
import { parseWikilinks } from '../wikilink/parser'
import type { PublishDocument } from './types'

/** The concept a Flashcard's marker links to. */
export const FLASHCARD_CONCEPT = 'Flashcard'

/** Whether a link's concept marks a Flashcard. */
export type FlashcardMarker = (concept: string) => boolean

/**
 * The marker test for a graph that names a concept with `canonicalName`: a concept's own name for a
 * document, an alias followed to it. A link is a marker when it names the same document as Flashcard.
 */
export function flashcardMarkerOf(canonicalName: (concept: string) => string): FlashcardMarker {
    const flashcard = conceptKey(canonicalName(FLASHCARD_CONCEPT))
    return (concept) => conceptKey(canonicalName(concept)) === flashcard
}

/** `body` with the marker taken out of each Flashcard's first line. Every other line is left as written. */
export function withoutFlashcardMarkers(body: string, isMarker: FlashcardMarker): string {
    if (!body.includes('[[')) return body
    const lines = body.split('\n')
    const fenceOpeners = new Set(fencedBlocks(lines).map((fence) => fence.start))
    // Code is found in `body` as written, so each line's offset is taken before any line changes.
    const lineStarts: number[] = []
    lines.reduce((offset, line) => (lineStarts.push(offset), offset + line.length + 1), 0)
    let code: CodeRange[] | null = null
    let changed = false
    for (const block of firstLinesOf(parseBlocks(body))) {
        const n = block.startLine
        // A bullet that opens a fence on its own line holds code there, never a marker.
        if (fenceOpeners.has(n)) continue
        if (isHeadingText(block.type === 'bullet' ? block.text.replace(/^\s*-\s+/, '') : block.text)) continue
        const markers = outermost(parseWikilinks(lines[n])).filter((link) => isMarker(link.concept))
        if (markers.length === 0) continue
        code ??= codeRanges(body)
        const outsideCode = markers.filter((link) => !isInCode(code!, lineStarts[n] + link.start, lineStarts[n] + link.end + 1))
        if (outsideCode.length === 0) continue
        lines[n] = withoutLinks(lines[n], outsideCode, contentStart(lines[n], block.type))
        changed = true
    }
    return changed ? lines.join('\n') : body
}

/**
 * For a publish: a function that takes the markers out of a document's body, the frontmatter left as
 * it is. `documents` is the whole graph, so a marker written as an alias of a page outside the
 * publication still counts. A document with no marker, and a protected one, comes back as it was.
 */
export function flashcardMarkerRemover(documents: readonly PublishDocument[]): (doc: PublishDocument) => PublishDocument {
    const names = buildBacklinkIndex(documents.map((doc) => ({ concept: doc.concept, kind: doc.kind, aliases: [...doc.aliases], text: '' })))
    const isMarker = flashcardMarkerOf((concept) => canonicalKey(names, concept))
    // Each marker as it can be written, so a document holding none of them is passed over unparsed.
    const written = [...new Set([conceptKey(FLASHCARD_CONCEPT), ...names.existing])].filter(isMarker).map((key) => `[[${key}]]`)
    return (doc) => {
        const lower = doc.text.toLowerCase()
        if (!written.some((marker) => lower.includes(marker)) || containsCipherFence(doc.text)) return doc
        const { body } = parseFrontmatter(doc.text)
        const stripped = withoutFlashcardMarkers(body, isMarker)
        return stripped === body ? doc : { ...doc, text: doc.text.slice(0, doc.text.length - body.length) + stripped }
    }
}

/** Every bullet and paragraph in the tree, the blocks whose first line can mark a Flashcard. */
function firstLinesOf(blocks: readonly Block[], out: Block[] = []): Block[] {
    for (const block of blocks) {
        if (block.type === 'bullet' || block.type === 'paragraph') out.push(block)
        firstLinesOf(block.children, out)
    }
    return out
}

/**
 * Whether a block's own text is a heading's: an ATX heading written inside a bullet (`## Topic`), or
 * a setext heading (its second line all `=` or all `-`). Neither is a Flashcard.
 */
function isHeadingText(text: string): boolean {
    const [first = '', second] = text.split('\n')
    if (/^#{1,6}(?:[ \t]|$)/.test(first)) return true
    return second !== undefined && first.trim() !== '' && /^ {0,3}(?:=+|-+)[ \t]*$/.test(second)
}

/** The links not inside another: `[[[[Flashcard]] Notes]]` is a link to a scoped concept, not a marker. */
function outermost(links: readonly Wikilink[]): Wikilink[] {
    return links.filter((link) => !links.some((other) => other !== link && other.start <= link.start && other.end >= link.end))
}

/** Where a block's words start on its first line: after a bullet's dash and spaces, or a paragraph's indent. */
function contentStart(line: string, type: Block['type']): number {
    const lead = type === 'bullet' ? /^\s*-\s+/.exec(line) : /^\s*/.exec(line)
    return lead?.[0].length ?? 0
}

/**
 * `line` without `links`, each with one space beside it where taking the link alone would leave two
 * spaces together, a space at the end of the line, or a space before the block's words. A link
 * written against a word on either side goes alone, so the words keep their spacing.
 */
function withoutLinks(line: string, links: readonly Wikilink[], start: number): string {
    let out = line
    // Last first, so each earlier link keeps its offsets.
    for (const link of [...links].sort((a, b) => b.start - a.start)) {
        const from = link.start
        const to = link.end + 1
        const end = out.endsWith('\r') ? out.length - 1 : out.length
        const spaceAfter = out[to] === ' '
        if (from > start && out[from - 1] === ' ' && (spaceAfter || to >= end)) out = out.slice(0, from - 1) + out.slice(to)
        else if (from === start && spaceAfter) out = out.slice(0, from) + out.slice(to + 1)
        else out = out.slice(0, from) + out.slice(to)
    }
    return out
}
