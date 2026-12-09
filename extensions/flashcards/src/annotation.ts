/**
 * Create a Flashcard from a PDF annotation or an EBook highlight, from selected words, or from the page
 * in view with nothing selected (the button on a reader's toolbar). The selected words are where the
 * Flashcard links to, and not always its question, so the Client's form asks for both: a Question
 * and an Answer, each an outline in the Client's document editor on a draft held in the dialog
 * (ADR 0224), each with a button that puts the selected words at its caret. The Question is one
 * Block on one line, drawn as its text with no bullet: Enter moves to the Answer, and words
 * highlighted with `==` make it a Cloze, whose answer is shown with the hidden words. The Answer is any number of Blocks, nested as the person likes, pictures and files
 * among them. The answer starts with a highlight's own note when it has one.
 *
 * Nothing is written until the form is submitted. What is written to today's journal then is the
 * question, the link Copy to journal writes for the annotation (the page of a PDF, the passage of an
 * EBook) and the marker on its first line, the question's later lines under that as its
 * Continuation Lines, and the answer's Blocks nested under it as the person nested them. With the
 * selected words as the question, the first line is the line Copy to journal writes with the marker
 * on it. With the answer left empty the Flashcard is an Unfinished Flashcard: the person highlights
 * the words to hide, or adds the answer under it, later. Closed with a question, the Flashcard is
 * made as on submit; cancelled or discarded, nothing is written. A drawing has no words to ask
 * about, so the button is not drawn for one.
 */
import type { AnnotationSnapshot, FormField, FormOptions } from '@appsoftwareltd/etherpk-extension-api'

import { FLASHCARD_MARKER } from './cards/scan'

/** How much of the words the dialog quotes, so a long highlight does not fill the screen. */
const WORDS_SHOWN = 160

/** The question and the answer the person gave in the form, each as markdown: the question one Block, the answer an outline. */
export interface FlashcardWords {
    question: string
    answer: string
}

/**
 * Whether a Flashcard can be made of it: an annotation with words (highlighted words, or a note typed
 * on a page), or the page in view, whose question the person writes.
 */
export function annotationHasWords(annotation: AnnotationSnapshot): boolean {
    return annotation.subject === 'page' || annotation.quote.trim() !== '' || (annotation.note ?? '').trim() !== ''
}

/** The words an annotation offers for the question or the answer: its highlighted words, or else a typed note's. None for a page. */
function offeredWords(annotation: AnnotationSnapshot): string {
    return (annotation.quote.trim() || annotation.note?.trim() || '').replace(/\s+/g, ' ')
}

/** Whether the words offered are a note typed on a page, which nobody selected. */
const isTypedNote = (annotation: AnnotationSnapshot): boolean => annotation.quote.trim() === '' && (annotation.note ?? '').trim() !== ''

/** The note that starts the answer: a highlight's own note, never a note typed on a page, whose words are offered instead. */
function noteAnswer(annotation: AnnotationSnapshot): string {
    const note = annotation.note?.trim() ?? ''
    return annotation.quote.trim() !== '' ? note : ''
}

/** Where the Flashcard will link, as a sentence under the fields. */
function linkSentence(annotation: AnnotationSnapshot): string {
    if (annotation.page !== null) return `The Flashcard links to page ${annotation.page} of ${annotation.file}.`
    const chapter = annotation.chapter ? `“${annotation.chapter}”` : null
    if (annotation.subject === 'page') return chapter ? `The Flashcard links to the page in view, in ${chapter} of ${annotation.file}.` : `The Flashcard links to the page in view of ${annotation.file}.`
    return chapter ? `The Flashcard links to the passage in ${chapter} of ${annotation.file}.` : `The Flashcard links to the passage in ${annotation.file}.`
}

/** The form's Concept field: the concept the Flashcard goes under in today's journal, which the person may change or clear. */
export function conceptField(concept: string | null): FormField {
    return {
        id: 'concept',
        label: 'Concept',
        kind: 'concept',
        value: concept ?? '',
        placeholder: 'No concept',
        hint: "The Flashcard goes in today's journal, under a block linking this concept.",
    }
}

/**
 * What the form asks: a question and an answer, each an outline with a button for the words on
 * offer, and where the Flashcard will link. With `concept` given (a name or null), a Concept field
 * after them, starting with it.
 */
export function flashcardForm(annotation: AnnotationSnapshot, concept?: string | null): FormOptions {
    const words = offeredWords(annotation)
    const shown = words.length > WORDS_SHOWN ? `${words.slice(0, WORDS_SHOWN).trimEnd()}…` : words
    const typedNote = isTypedNote(annotation)
    const fill = words === '' ? {} : { fill: { label: typedNote ? "Use the note's words" : 'Use the selected words', value: words } }
    const question: FormField = {
        id: 'question',
        label: 'Question',
        kind: 'blocks',
        oneBlock: true,
        required: words === '' ? 'Write the question.' : typedNote ? "Write the question, or use the note's words." : 'Write the question, or use the selected words.',
        hint: 'Highlight words with == to hide them. An answer, if you write one, shows with them.',
        ...fill,
    }
    const answer: FormField = {
        id: 'answer',
        label: 'Answer',
        kind: 'blocks',
        addFile: true,
        hint: "The answer's blocks go under the question. Leave the answer empty to finish the Flashcard later, in today's journal.",
        ...(noteAnswer(annotation) === '' ? {} : { value: noteAnswer(annotation) }),
        ...fill,
    }
    return {
        title: 'Create a Flashcard',
        ...(words === '' ? {} : { intro: `${typedNote ? 'Note' : 'Selected'}: “${shown}”` }),
        fields: concept === undefined ? [question, answer] : [question, answer, conceptField(concept)],
        note: linkSentence(annotation),
        submitLabel: 'Create a Flashcard',
        keepOnClose: true,
        discardQuestion: 'Discard this new Flashcard? Nothing of it has been saved.',
    }
}

/** A line that starts a list item: its marker, then a space or nothing. */
const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])(?:\s+|$)/
/** A line that opens or closes a code block. */
const FENCE = /^\s*(?:`{3,}|~{3,})/

/** The columns of a line's indentation, a tab counted as two. */
const indentOf = (line: string): number => /^[ \t]*/.exec(line)![0].replace(/\t/g, '  ').length

/** `line` with up to `columns` of its indentation taken off. */
function dedent(line: string, columns: number): string {
    let taken = 0
    let at = 0
    while (at < line.length && taken < columns && (line[at] === ' ' || line[at] === '\t')) {
        taken += line[at] === '\t' ? 2 : 1
        at += 1
    }
    return line.slice(at)
}

/** One Block of an outline the form answered: its depth, its first line's words, and its later lines. */
interface OutlineBlock {
    depth: number
    lines: string[]
}

/**
 * The Blocks of a field's markdown, in order: each list item starts one, at the depth its
 * indentation gives (two spaces a level), never deeper than one below the Block before it; every
 * other line is a later line of the Block above it, taken from its content column, and words before
 * any list item are a Block of their own. A line inside a code block is code, a `- ` in it too. A
 * blank line that ends a Block is left out; one inside a Block's code or between its lines is kept.
 */
function outlineBlocks(markdown: string): OutlineBlock[] {
    const blocks: OutlineBlock[] = []
    let current: (OutlineBlock & { content: number }) | null = null as (OutlineBlock & { content: number }) | null
    let fence: string | null = null
    let blank = 0
    for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
        const line = raw.trimEnd()
        const item: RegExpExecArray | null = fence === null ? LIST_ITEM.exec(line) : null
        if (item) {
            blank = 0
            const indent = indentOf(item[1])
            const deepest = blocks.length === 0 ? 0 : blocks[blocks.length - 1].depth + 1
            current = { depth: Math.min(Math.floor(indent / 2), deepest), lines: [line.slice(item[0].length)], content: indent + item[0].length - item[1].length }
            blocks.push(current)
        } else if (line.trim() === '' && fence === null) {
            blank += 1
        } else if (current === null) {
            current = { depth: 0, lines: [line.trim()], content: indentOf(line) }
            blocks.push(current)
        } else {
            for (; blank > 0; blank--) current.lines.push('')
            current.lines.push(dedent(line, current.content))
        }
        // A code block opens on a later line, or on a list item's own line after its marker.
        const content: string = item ? line.slice(item[0].length) : line
        if (FENCE.test(content)) {
            const marks: string = content.trim().slice(0, 3)
            fence = fence === null ? marks : marks === fence && /^\s*(?:`{3,}|~{3,})\s*$/.test(content) ? null : fence
        }
    }
    return blocks.filter((block) => block.lines.some((one) => one.trim() !== ''))
}

/**
 * The blocks to write: the question's first line with the link and the marker after it, its later
 * lines under it as its Continuation Lines, then each Block of the answer nested under the question
 * as the person nested it. Null with no question, or for an annotation a Flashcard cannot be made of.
 */
export function flashcardFromAnnotation(annotation: AnnotationSnapshot, words: FlashcardWords): string[] | null {
    const link = annotation.link.trim()
    if (link === '' || !annotationHasWords(annotation)) return null
    return flashcardFromWords(words, link)
}

/**
 * The blocks of a Flashcard from the form's words: the question's first line with `link` (if any)
 * and the marker after it, its later lines under it as its Continuation Lines, then each Block of
 * the answer nested under the question as the person nested it. Null with no question.
 */
export function flashcardFromWords({ question, answer }: FlashcardWords, link: string | null = null): string[] | null {
    // The question is one Block: every line after the first is one of its later lines.
    const [asked, ...more] = outlineBlocks(question).flatMap((block, index) => (index === 0 ? block.lines : block.lines.map((one) => one.trim())))
    if (asked === undefined || asked.trim() === '') return null
    const marked = [[asked.trim(), link, `[[${FLASHCARD_MARKER}]]`].filter((part) => part !== null && part !== '').join(' '), ...more].join('\n')
    const answered = outlineBlocks(answer).map((block) => `${'  '.repeat(block.depth + 1)}${block.lines.join('\n')}`)
    return [marked, ...answered]
}

/** What the person asked to create: the Flashcard's blocks, and the concept chosen for it, or null for none. */
export interface AskedFlashcard {
    blocks: string[]
    concept: string | null
}

/** The concept the form answered: its name, or null when the field was left empty. */
const answeredConcept = (given: Record<string, string>): string | null => (given.concept?.trim() ? given.concept.trim() : null)

/**
 * Ask for the question, the answer and the concept (starting with `concept`), then answer the blocks
 * to write and the concept to write them under, or null when the person cancelled.
 */
export async function askForFlashcard(annotation: AnnotationSnapshot, form: (options: FormOptions) => Promise<Record<string, string> | undefined>, concept: string | null = null): Promise<AskedFlashcard | null> {
    if (!annotationHasWords(annotation)) return null
    const given = await form(flashcardForm(annotation, concept))
    if (given === undefined) return null
    const blocks = flashcardFromAnnotation(annotation, { question: given.question ?? '', answer: given.answer ?? '' })
    return blocks === null ? null : { blocks, concept: answeredConcept(given) }
}

/**
 * The form for a Flashcard made outside a reader: from the side bar, for today's journal under a
 * concept (`concept` given, a name or null), or from `/Create a Flashcard`, in place of the line it
 * was typed on (`concept` left out), starting with that line's words and the Blocks under it.
 */
export function newFlashcardForm(start: { concept?: string | null; question?: string; answer?: string }): FormOptions {
    const question: FormField = {
        id: 'question',
        label: 'Question',
        kind: 'blocks',
        oneBlock: true,
        required: 'Write the question.',
        hint: 'Highlight words with == to hide them. An answer, if you write one, shows with them.',
        ...(start.question ? { value: start.question } : {}),
    }
    const answer: FormField = {
        id: 'answer',
        label: 'Answer',
        kind: 'blocks',
        addFile: true,
        hint: "The answer's blocks go under the question. Leave it empty to finish the Flashcard later.",
        ...(start.answer ? { value: start.answer } : {}),
    }
    const inJournal = start.concept !== undefined
    return {
        title: 'Create a Flashcard',
        fields: inJournal ? [question, answer, conceptField(start.concept ?? null)] : [question, answer],
        note: inJournal ? "The Flashcard goes in today's journal." : 'The Flashcard takes the place of the line you typed on.',
        submitLabel: 'Create a Flashcard',
        keepOnClose: true,
        discardQuestion: 'Discard this new Flashcard? Nothing of it has been saved.',
    }
}

/** Ask for a Flashcard made outside a reader, then answer its blocks and its concept, or null when the person cancelled. */
export async function askForNewFlashcard(start: Parameters<typeof newFlashcardForm>[0], form: (options: FormOptions) => Promise<Record<string, string> | undefined>): Promise<AskedFlashcard | null> {
    const given = await form(newFlashcardForm(start))
    if (given === undefined) return null
    const blocks = flashcardFromWords({ question: given.question ?? '', answer: given.answer ?? '' })
    return blocks === null ? null : { blocks, concept: start.concept === undefined ? null : answeredConcept(given) }
}

/** A Highlight in markdown: `==words==`. */
const HIGHLIGHT = /==[^=\s](?:[^=]*[^=\s])?==/

/**
 * The notice once written: what the Flashcard still needs, if anything. A question with highlighted
 * words is a Cloze, ready to review, answer or not, and needs nothing more.
 */
export function flashcardAddedWords(_annotation: AnnotationSnapshot, lines: readonly string[], concept: string | null = null): string {
    return flashcardAdded(lines, concept)
}

/** The notice once a Flashcard is written into `where`, under `concept` in today's journal when it names one. */
export function flashcardAdded(lines: readonly string[], concept: string | null = null, where = "today's journal"): string {
    const added = `Flashcard added to ${where}${concept === null ? '' : ` under ${concept}`}`
    // Highlighted words are always hidden (ADR 0226); an answer under them is shown with them.
    if (HIGHLIGHT.test(lines[0] ?? '')) return lines.length > 1 ? `${added}, with its highlighted words to hide and its answer.` : `${added}, with its highlighted words to hide.`
    if (lines.length > 1) return `${added}, with its answer.`
    return `${added}. Highlight the words to hide, or add the answer under the Flashcard.`
}
