/**
 * Writing a line about a PDF into the graph: a quote from **Copy to journal**, the link **Add to
 * graph** writes, or the bullets an extension's annotation action answers. Today's [[Journal Entry]]
 * is created when the day has none. Otherwise the text is one `external` change, so an editor open on
 * the entry shows it land, as Quick Notes do.
 */
import type { AnnotationSnapshot } from '@appsoftwareltd/etherpk-extension-api'

import { sameConcept } from '../concept-rules'
import { canCreateDocuments, whenDocumentText } from '../draft'
import { addToJournal } from '../journal-placement'
import { type FencedBlockRange, fencedBlocks } from '../fenced-code'
import { markdownLinks } from '../markdown-link-target'
import { firstChildSpot, opaqueLineFlags, ownerBulletIndex } from '../outliner'
import { frontmatterLineOffset } from '../reveal'
import { codeRanges, isInCode } from '../wikilink/code-ranges'
import { journalSeparator } from '../quick-notes-journal'
import type { DocumentStore } from '../types'
import type { PdfAnnotation } from './pdf-state'

/** Append to the entry for `day`. Answers the entry's concept. */
export async function appendToJournal(store: DocumentStore, day: string, text: string): Promise<string> {
    if (!canCreateDocuments(store)) throw new Error('This graph cannot create a journal entry.')
    try {
        await store.createJournal(day, text)
        return day
    } catch {
        // Exists already, or the store refused. `open` below decides which.
    }
    const document = store.open(day)
    const existing = await whenDocumentText(store, document, day)
    document.applyChange({ from: existing.length, to: existing.length, insert: `${journalSeparator(existing)}${text}` }, 'external')
    return day
}

/**
 * The last line of the reference to follow: the one the person clicked when it still holds one, or else
 * the first. Only a real link counts, so not a file's name in a sentence, and not code or frontmatter.
 */
function referenceLine(text: string, lines: readonly string[], blocks: FencedBlockRange[], needles: readonly string[], near?: number): number | null {
    const code = codeRanges(text)
    const opaque = opaqueLineFlags([...lines], blocks)
    const body = frontmatterLineOffset(text)
    const lineOf = (offset: number) => text.slice(0, offset).split('\n').length - 1
    const spans = [...markdownLinks(text)]
        .filter((link) => needles.some((needle) => link.target.includes(needle)) && !isInCode(code, link.from, link.to))
        .map((link) => ({ first: lineOf(link.from), last: lineOf(link.to) }))
        .filter(({ first }) => first >= body && !opaque[first])
    const clicked = near === undefined ? undefined : spans.find(({ first, last }) => first <= near - 1 && near - 1 <= last)
    return (clicked ?? spans[0])?.last ?? null
}

/** What starts a quote or indents a line, which the line after it repeats. */
const leadOf = (line: string) => /^\s*(?:>\s?)*/.exec(line)?.[0] ?? ''

/**
 * Where a line goes to follow an existing reference (`near` is the 1-based line a person clicked):
 * the first child of the bullet that owns it, or a new line after prose. A checkbox is never repeated,
 * because that would make a new task, and a table's rows stay together, because a line between them
 * ends the table.
 */
export function placeAfterLink(text: string, needles: readonly string[], line: string, near?: number): { at: number; insert: string } | null {
    const lines = text.split('\n')
    const blocks = fencedBlocks(lines)
    const held = referenceLine(text, lines, blocks, needles, near)
    if (held === null) return null
    const endOf = (at: number) => lines.slice(0, at + 1).join('\n').length
    const bullet = ownerBulletIndex(lines, held, blocks)
    if (bullet !== null) {
        const { after, indent } = firstChildSpot(lines, bullet, blocks)
        return { at: endOf(after), insert: `\n${' '.repeat(indent)}- ${line}` }
    }
    const lead = leadOf(lines[held])
    const inTable = (at: number) => lines[at]?.slice(leadOf(lines[at]).length).startsWith('|') ?? false
    let last = held
    while (inTable(held) && inTable(last + 1)) last++
    return { at: endOf(last), insert: `\n${lead}${line}` }
}

/** Write a line after a reference in a Document. False when the reference has gone. */
export async function insertAfterReference(store: DocumentStore, concept: string, needles: readonly string[], line: string, near?: number): Promise<boolean> {
    const document = store.open(concept)
    const existing = await whenDocumentText(store, document, concept)
    const placement = placeAfterLink(existing, needles, line, near)
    if (!placement) return false
    document.applyChange({ from: placement.at, to: placement.at, insert: placement.insert }, 'external')
    return true
}

/** The markdown link to an Asset, at a page when one is named. */
export function pdfLinkMarkdown(label: string, ref: string, page?: number): string {
    const safe = label.replace(/[[\]]/g, '').trim() || 'PDF'
    return `[${safe}](${ref}${page ? `#page=${page}` : ''})`
}

/** Words from a PDF on one line, as a bullet holds them. */
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The words Copy to journal quotes for an annotation: a highlight's or a note's, and none for a drawing. */
export function pdfAnnotationWords(annotation: PdfAnnotation): string {
    if (annotation.kind === 'note') return annotation.text
    return annotation.kind === 'highlight' ? (annotation.text ?? '') : ''
}

/** The bullet's words for a highlight or note quoted into the journal: the quote, then a link back to its page. */
function quoteLine(quote: string, label: string, ref: string, page: number): string {
    const text = oneLine(quote)
    const link = pdfLinkMarkdown(`${label} p.${page}`, ref, page)
    return text === '' ? link : `${text} ${link}`
}

/** A highlight or note quoted into the journal, with a link back to its page. */
export function quoteMarkdown(quote: string, label: string, ref: string, page: number): string {
    return `- ${quoteLine(quote, label, ref, page)}\n`
}

/** The link back to a page of a PDF, as Copy to journal writes it: the PDF's name and the page. */
function pageLink(label: string, ref: string, page: number): string {
    return pdfLinkMarkdown(`${label} p.${page}`, ref, page)
}

/**
 * An annotation as an extension's annotation action is told of it (`surface/annotation-actions.ts`):
 * its highlighted words, its note, the PDF's name, the line Copy to journal writes for it, and the
 * link in that line by itself. A note typed on the page has no highlighted words: its words are its note.
 */
export function pdfAnnotationSnapshot(annotation: PdfAnnotation, file: string, ref: string): AnnotationSnapshot {
    return {
        kind: 'pdf',
        subject: 'annotation',
        quote: annotation.kind === 'highlight' ? oneLine(annotation.text ?? '') : '',
        note: annotation.kind === 'note' ? oneLine(annotation.text) || null : null,
        file,
        line: quoteLine(pdfAnnotationWords(annotation), file, ref, annotation.page),
        link: pageLink(file, ref, annotation.page),
        page: annotation.page,
        chapter: null,
    }
}

/**
 * Selected words on a page as an extension's annotation action is told of them: what
 * `pdfAnnotationSnapshot` answers for the highlight they would make. A reader asks which actions
 * apply to a selection with it, before anything is highlighted.
 */
export function pdfSelectionSnapshot(words: string, page: number, file: string, ref: string): AnnotationSnapshot {
    const quote = oneLine(words)
    return { kind: 'pdf', subject: 'annotation', quote, note: null, file, line: quoteLine(quote, file, ref, page), link: pageLink(file, ref, page), page, chapter: null }
}

/**
 * The page in view as an extension's annotation action is told of it, from the button the action
 * has on the reader's toolbar: no words and no note, and the link Copy to journal writes to that page.
 */
export function pdfPageSnapshot(page: number, file: string, ref: string): AnnotationSnapshot {
    const link = pageLink(file, ref, page)
    return { kind: 'pdf', subject: 'page', quote: '', note: null, file, line: link, link, page, chapter: null }
}

/** Writes to today's [[Journal Entry]], and names the day it wrote to. */
export interface JournalWriter {
    /** Write the bullets at the end of today's entry, or under the Block linking `concept` (`journal-placement.ts`). */
    write(text: string, concept?: string | null): Promise<void>
    /** The entry written to, or null while nothing has been written. */
    day(): string | null
}

/**
 * A writer for today's journal, for words that are written after the person has answered a question,
 * as an extension's annotation action asks one. The graph's store is taken as the writer is made, so
 * an answer given once another graph is open is not written into that one. The day is read as the
 * words are written, so a question left open past midnight goes into the entry of the day it was
 * answered, and `day()` names that entry for the notice that follows.
 */
export function journalWriter(openStore: () => DocumentStore, today: () => string): JournalWriter {
    let store: DocumentStore | null = null
    let fault: unknown
    try {
        store = openStore()
    } catch (error) {
        // Told when the words are written, which is where a failure has a notice to go in.
        fault = error
    }
    let written: string | null = null
    return {
        async write(text, concept = null) {
            if (!store) throw fault
            const day = today()
            if (concept === null) await appendToJournal(store, day, text)
            else await addToJournal(store, { day, concept, sameConcept: sameConcept(concept), lines: text.replace(/\n+$/, '').split('\n') })
            written = day
        },
        day: () => written,
    }
}
