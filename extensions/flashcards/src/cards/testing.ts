/**
 * For tests only: a document's markdown read into the {@link FlashcardSource}s the Client gives for
 * it, so a test can be written as the markdown a person types. A small outline reader for the shapes
 * the tests use (headings, bullets two spaces a level, tasks, Continuation Lines, fenced code and
 * one-line paragraphs), not the Client's. Like the Client's Backlinks, it gives every Block that links
 * to the marker's concept on any of its own lines, at any nesting level of a link; the scan decides
 * which of them are Flashcards.
 */
import { fencedLineFlags, inlineMarks } from './markdown'
import type { FlashcardSource } from './scan'

/** The test graph's aliases: `[[fc]]` opens Flashcard, `[[veg]]` opens Vegetables. */
const ALIASES: Record<string, string> = { fc: 'flashcard', veg: 'vegetables' }

/** The test graph's `aliasKey`: a name's lower-case form, or the page an alias names. */
export function testAliasKey(name: string): string {
    const key = name.normalize('NFC').toLowerCase()
    return ALIASES[key] ?? key
}

interface OutlineBlock {
    shape: FlashcardSource['shape']
    line: number
    /** Heading level for a heading; bullet indentation level for a bullet or task; -1 for a paragraph. */
    level: number
    /** The column a Continuation Line is indented to. */
    contentColumn: number
    lines: string[]
    parent: OutlineBlock | null
    children: OutlineBlock[]
}

const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^( *)- (.*)$/

/** The sources for one document of the test graph. */
export function sourcesOf(document: string, markdown: string, documentKind: 'page' | 'journal' = 'page'): FlashcardSource[] {
    const blocks = outline(markdown)
    const markerKey = testAliasKey('Flashcard')
    const sources: FlashcardSource[] = []
    for (const block of blocks) {
        const own = block.lines.join('\n')
        if (!inlineMarks(own).wikilinks.some((link) => testAliasKey(link.concept) === markerKey)) continue
        sources.push({
            document,
            documentKind,
            line: block.line,
            shape: block.shape,
            breadcrumb: ancestors(block).map(label),
            blocks: [{ text: own, depth: 0 }, ...descendants(block, 1)],
        })
    }
    return sources
}

/** Every Block of `markdown`, in document order. */
function outline(markdown: string): OutlineBlock[] {
    const lines = markdown.split('\n')
    const fenced = fencedLineFlags(lines)
    const blocks: OutlineBlock[] = []
    let stack: OutlineBlock[] = []
    let current: OutlineBlock | null = null
    for (let i = 0; i < lines.length; i++) {
        const text = lines[i]
        const indent = text.length - text.trimStart().length
        // A fenced line, an indented blank line, or a non-bullet line at the content column continues the Block above.
        const continues = current !== null && (fenced[i] || (text.trim() === '' ? text.length > 0 : indent >= current.contentColumn && !BULLET.test(text)))
        if (current !== null && continues) {
            current.lines.push(text.slice(Math.min(indent, current.contentColumn)))
            continue
        }
        if (text.trim() === '') {
            current = null
            continue
        }
        const heading = HEADING.exec(text)
        const bullet = BULLET.exec(text)
        let block: OutlineBlock
        if (heading) {
            const level = heading[1].length
            stack = stack.filter((b) => b.shape === 'heading' && b.level < level)
            block = { shape: 'heading', line: i, level, contentColumn: Infinity, lines: [heading[2]], parent: stack.at(-1) ?? null, children: [] }
        } else if (bullet) {
            const level = bullet[1].length / 2
            const task = /^\[[ xX]\] /.test(bullet[2])
            stack = stack.filter((b) => b.shape === 'heading' || ((b.shape === 'bullet' || b.shape === 'task') && b.level < level))
            block = { shape: task ? 'task' : 'bullet', line: i, level, contentColumn: bullet[1].length + 2, lines: [bullet[2]], parent: stack.at(-1) ?? null, children: [] }
        } else {
            stack = stack.filter((b) => b.shape === 'heading')
            block = { shape: 'paragraph', line: i, level: -1, contentColumn: Infinity, lines: [text], parent: stack.at(-1) ?? null, children: [] }
        }
        block.parent?.children.push(block)
        stack.push(block)
        blocks.push(block)
        current = block
    }
    return blocks
}

/** The Blocks above `block`, outermost first. */
function ancestors(block: OutlineBlock): OutlineBlock[] {
    const chain: OutlineBlock[] = []
    for (let at = block.parent; at; at = at.parent) chain.unshift(at)
    return chain
}

/** A Block's label: its first line, as the breadcrumb shows it. */
function label(block: OutlineBlock): string {
    return block.lines[0]
}

/** Every Block under `block`, in order, with its depth below it. */
function descendants(block: OutlineBlock, depth: number): { text: string; depth: number }[] {
    return block.children.flatMap((child) => [{ text: child.lines.join('\n'), depth }, ...descendants(child, depth + 1)])
}
