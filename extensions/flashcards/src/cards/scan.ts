/**
 * Finding the [[Flashcard]]s of a graph in its text. The Client answers with the [[Block]]s that link
 * to the Flashcard concept (its [[Backlink]]s, which pool the concept's [[Alias]]es and leave out
 * every [[Protected Document]]), each as a {@link FlashcardSource}; this module decides which of them
 * are Flashcards and reads each one's [[Question]], [[Answer]] or [[Cloze]]s, its [[Block Concept]]
 * and the context the Review tab shows above it.
 *
 * The rules, as decided with the owner:
 *
 * - A Flashcard is a bullet or a paragraph with the marker (a top-level `[[Flashcard]]`, or a link to
 *   one of its aliases) anywhere on its first line. A heading, a task or a page title with the marker
 *   is not one, and a marker on a parent makes none of its children Flashcards.
 * - Its Question is its first line without the marker, and its Continuation Lines (a picture under
 *   the question stays in the Question). Its Answer is every Block nested under it, as an outline.
 * - Each `==highlight==` of the Question is a Cloze, and the Blocks nested under it are extra
 *   information shown with the hidden words (ADR 0226, Anki's Back Extra). With no Highlight, the
 *   Blocks nested under it are its Answer; with neither, it is an [[Unfinished Flashcard]]: listed,
 *   never reviewed. A Cloze shows the bullet's other Highlights
 *   as plain words, before and after its answer, so only its own blank stands out (Anki's way, chosen
 *   by the owner); burying keeps the others for another day.
 * - A heading written inside a bullet (`- ## Topic`) or as a setext heading (a line of `=` or `-`
 *   under it) is a heading, as the format says, and so not a Flashcard.
 *
 * Pure and synchronous; the extension may not import the Client, so it reads the text itself
 * (`markdown.ts`).
 */
import { containsWords, inlineMarks, normaliseWords, removeMarkers, type HighlightSpan } from './markdown'

/** One Block that links to the Flashcard concept, as the Client describes it. */
export interface FlashcardSource {
    /** The document's name. */
    document: string
    documentKind: 'page' | 'journal'
    /** The 0-based body line of the marked Block. */
    line: number
    /** The labels of the Blocks above it, outermost first, wikilinks kept as written. */
    breadcrumb: string[]
    shape: 'bullet' | 'paragraph' | 'heading' | 'task' | 'title'
    /**
     * `[0]` is the marked Block's content: its first line without its bullet marker, then its
     * Continuation Lines and any fenced code, indentation trimmed. Then every Block nested under it,
     * in order, with its depth below it (1 for a child).
     */
    blocks: { text: string; depth: number; done?: boolean }[]
}

/** What the scan needs from the Client besides the sources. */
export interface FlashcardScanOptions {
    /** The case-insensitive key of the concept a name or alias opens (its lower-case name when it has no page). */
    aliasKey(name: string): string
    /** Whether a document is protected: nothing of one is read, whatever the sources hold. */
    isProtected(document: string): boolean
}

/** The concept a Block links to to become a Flashcard. It is fixed (ADR 0222): a short form is an alias of its page. */
export const FLASHCARD_MARKER = 'Flashcard'

/**
 * What a Cloze's hidden Highlight shows in its Question: a highlight holding an ellipsis in
 * brackets, the same whatever it hides, so the blank never gives away the answer's length. The
 * brackets and the ellipsis are punctuation, so a renderer draws it as a highlight wherever the
 * Highlight it replaces had a space or punctuation outside each `==`.
 */
export const CLOZE_BLANK = '==[…]=='

/**
 * How a Flashcard is reviewed: `answer` shows the Question, then its Answer; `cloze` hides one
 * Highlight of the Question, and shows the Blocks under it with the hidden words; `unfinished` has
 * neither yet, and is listed but never reviewed.
 */
export type FlashcardKind = 'answer' | 'cloze' | 'unfinished'

/** One Block of an Answer: its text and its depth below the Flashcard (1 for a child). */
export interface AnswerBlock {
    text: string
    depth: number
    /** For a task, whether it is ticked, so the Answer draws its checkbox. Absent for any other block. */
    done?: boolean
}

/** One Flashcard of a scan. A bullet with three Highlights and no Answer gives three. */
export interface Flashcard {
    /** Its identity within one scan: document, line and Cloze. Not stable across edits (see `match.ts`). */
    key: string
    document: string
    documentKind: 'page' | 'journal'
    /** The 0-based body line of its Block. */
    line: number
    /** Its Block is a bullet, which Blocks can be nested under; false for a paragraph. */
    bullet: boolean
    kind: FlashcardKind
    /** For a Cloze, which of its Block's Clozes it is, from 0 in order; null otherwise. */
    cloze: number | null
    /** Markdown shown first: the Question, with a Cloze's hidden Highlight as {@link CLOZE_BLANK}. */
    question: string
    /**
     * Markdown shown with the answer: the Question with every Highlight in place, or for a Cloze,
     * with its own Highlights in place and the others as plain words.
     */
    revealed: string
    /** The markdown a Cloze hides (its Highlight's text); null for any other kind. */
    hidden: string | null
    /** The Answer's Blocks as an outline: a Cloze's extra information; empty for an Unfinished Flashcard. */
    answer: AnswerBlock[]
    /** The labels above it to show as context, outermost first, leaving out any that would give the answer away. */
    context: string[]
    /** Its Block Concept: the keys (`aliasKey`) of every concept it answers to. */
    concepts: string[]
    /** The Question's words (`normaliseWords`): what its Review History is found by after an edit. */
    words: string
    /** The words of the Block it sits under (the breadcrumb's last label), or '' at the top. */
    parentWords: string
}

/**
 * Every Flashcard the sources hold, in the order given. A source that is not a Flashcard (a task, a
 * heading, a title, a Block whose marker is not on its first line, a protected document's) gives
 * none; one that is gives one Flashcard, or one for each Cloze.
 */
export function scanFlashcards(sources: readonly FlashcardSource[], options: FlashcardScanOptions): Flashcard[] {
    const markerKey = options.aliasKey(FLASHCARD_MARKER)
    const isMarker = (concept: string) => options.aliasKey(concept) === markerKey
    const seen = new Set<string>()
    const flashcards: Flashcard[] = []
    for (const source of sources) {
        if (source.shape !== 'bullet' && source.shape !== 'paragraph') continue
        if (options.isProtected(source.document)) continue
        // A Block with two markers can come back as two backlinks.
        const place = `${source.document.toLowerCase()}\n${source.line}`
        if (seen.has(place)) continue
        seen.add(place)
        flashcards.push(...readSource(source, isMarker, options.aliasKey))
    }
    return flashcards
}

/** The Flashcards of one source: none when its first line has no marker. */
function readSource(source: FlashcardSource, isMarker: (concept: string) => boolean, aliasKey: (name: string) => string): Flashcard[] {
    const content = source.blocks[0]?.text ?? ''
    if (isHeadingText(content)) return []
    const firstLineEnd = content.indexOf('\n') === -1 ? content.length : content.indexOf('\n')
    const links = inlineMarks(content).wikilinks
    if (!links.some((link) => link.topLevel && link.to <= firstLineEnd && isMarker(link.concept))) return []

    const question = trimBlankLines(removeMarkers(content, isMarker))
    const answer = source.blocks.slice(1).map((block) => ({ text: removeMarkers(block.text, isMarker), depth: block.depth, ...(block.done !== undefined ? { done: block.done } : {}) }))
    const labels = source.breadcrumb.map((label) => removeMarkers(label, isMarker))
    const base = {
        document: source.document,
        documentKind: source.documentKind,
        line: source.line,
        bullet: source.shape === 'bullet',
        revealed: question,
        concepts: blockConcept(source, links, isMarker, aliasKey),
        words: normaliseWords(question),
        parentWords: normaliseWords(labels.at(-1) ?? ''),
    }

    const hasAnswer = answer.some((block) => block.text.trim() !== '')
    const clozes = clozeGroups(question)
    if (clozes.length === 0) {
        if (!hasAnswer) return [{ ...base, key: flashcardKey(source.document, source.line, null), kind: 'unfinished', cloze: null, question, hidden: null, answer: [], context: contextFor(labels, '') }]
        const answerWords = normaliseWords(answer.map((block) => block.text).join('\n'))
        return [{ ...base, key: flashcardKey(source.document, source.line, null), kind: 'answer', cloze: null, question, hidden: null, answer, context: contextFor(labels, answerWords) }]
    }
    // Highlights are always Clozes (ADR 0226). The Blocks nested under them are extra information,
    // shown with the hidden words, so a label they hold gives no blank away and stays in the context.
    const extra = hasAnswer ? answer : []
    return clozes.map((group, index) => {
        // Its own Highlights, by where they start: blanked in the Question, kept in the answer.
        const own = new Set(group.highlights.map((highlight) => highlight.from))
        return {
            ...base,
            key: flashcardKey(source.document, source.line, index),
            kind: 'cloze' as const,
            cloze: index,
            question: rewriteHighlights(question, (highlight) => (own.has(highlight.from) ? CLOZE_BLANK : null)),
            revealed: rewriteHighlights(question, (highlight) => (own.has(highlight.from) ? undefined : null)),
            hidden: question.slice(group.highlights[0].innerFrom, group.highlights[0].innerTo),
            answer: extra,
            context: contextFor(labels, group.words),
        }
    })
}

/** A Flashcard's identity within one scan. A document's name holds no line break, so the parts cannot run together. */
export function flashcardKey(document: string, line: number, cloze: number | null): string {
    return `${document}\n${line}\n${cloze ?? ''}`
}

/** `text` without blank lines at its start or end: a Question whose marker stood alone on its first line starts at its next. */
function trimBlankLines(text: string): string {
    return text.replace(/^([ \t]*\n)+/, '').replace(/(\n[ \t]*)+$/, '')
}

/** The Highlights one Cloze hides: every Highlight with the same words, so one never shows another's answer. */
interface ClozeGroup {
    words: string
    highlights: HighlightSpan[]
}

/**
 * The Clozes of a Question, in the order their Highlights first appear: one for each Highlight, with
 * Highlights of the same words taken as one (a Cloze that hid one `==Paris==` and showed another
 * would give itself away). A Highlight with no words (`==**==`) hides nothing and is none.
 */
function clozeGroups(question: string): ClozeGroup[] {
    const groups: ClozeGroup[] = []
    for (const highlight of inlineMarks(question).highlights) {
        const words = normaliseWords(question.slice(highlight.innerFrom, highlight.innerTo))
        if (words === '') continue
        const group = groups.find((g) => g.words === words)
        if (group) group.highlights.push(highlight)
        else groups.push({ words, highlights: [highlight] })
    }
    return groups
}

/**
 * `question` with each Highlight rewritten by `as`: a string replaces the whole Highlight, null
 * leaves its words without the marks, and undefined keeps it as written.
 */
function rewriteHighlights(question: string, as: (highlight: HighlightSpan) => string | null | undefined): string {
    let out = question
    const highlights = inlineMarks(question).highlights.filter((highlight) => normaliseWords(question.slice(highlight.innerFrom, highlight.innerTo)) !== '')
    for (const highlight of [...highlights].sort((a, b) => b.from - a.from)) {
        const replacement = as(highlight)
        if (replacement === undefined) continue
        out = out.slice(0, highlight.from) + (replacement ?? question.slice(highlight.innerFrom, highlight.innerTo)) + out.slice(highlight.to)
    }
    return out
}

/**
 * Whether a Block's content is a heading: an ATX heading written inside a bullet (`## Topic`), or a
 * setext heading (its second line all `=` or all `-`). Neither is a Flashcard, as the format says.
 */
function isHeadingText(content: string): boolean {
    const [first = '', second] = content.split('\n')
    if (/^#{1,6}(?:[ \t]|$)/.test(first)) return true
    return second !== undefined && first.trim() !== '' && /^ {0,3}(?:=+|-+)[ \t]*$/.test(second)
}

/**
 * The labels to show above a Flashcard. A label is left out when its words appear in the answer, as
 * RemNote leaves out a parent that appears in the answer, or the answer's words appear in it (a short
 * answer inside a longer label): either would give the answer away. A label with no words says
 * nothing and is left out too.
 */
function contextFor(labels: readonly string[], answerWords: string): string[] {
    return labels.filter((label) => {
        const words = normaliseWords(label)
        if (words === '') return false
        if (answerWords === '') return true
        return !containsWords(answerWords, words) && !containsWords(words, answerWords)
    })
}

/**
 * The Flashcard's [[Block Concept]], as keys: every concept linked in its own text (the marker left
 * out) and on every Block above it, the document's own name, and each [[Scope]] in that name
 * (`[[Acme]] Website` answers to Acme). Links on the Question's Continuation Lines count, as the
 * Client's Block Concept reads every line of a Block.
 */
function blockConcept(source: FlashcardSource, own: readonly { concept: string }[], isMarker: (concept: string) => boolean, aliasKey: (name: string) => string): string[] {
    const keys = new Set<string>()
    const add = (concept: string) => {
        if (!isMarker(concept)) keys.add(aliasKey(concept))
    }
    for (const link of own) add(link.concept)
    for (const label of source.breadcrumb) for (const link of inlineMarks(label).wikilinks) add(link.concept)
    keys.add(aliasKey(source.document))
    for (const scope of inlineMarks(source.document).wikilinks) keys.add(aliasKey(scope.concept))
    return [...keys]
}
