/**
 * Make a Flashcard from a PDF annotation or an EBook highlight: the line Copy to journal writes (the
 * quote and its link to the page or passage) with the marker on it. It asks for the answer first, in
 * the Client's dialog, filled with the highlight's own note when it has one. The answer goes nested
 * under the Flashcard, a bullet for each line the person wrote, and the Flashcard is then ready to review. Left empty, the Flashcard is an Unfinished
 * Flashcard: the person highlights the words to hide, or adds the answer under it, later. Cancelled,
 * nothing is written. A drawing has no words to ask about, so the button is not drawn for one.
 */
import type { AnnotationSnapshot, PromptOptions } from '@appsoftwareltd/etherpk-extension-api'

import { FLASHCARD_MARKER } from './cards/scan'

/** How much of the question the dialog quotes, so a long highlight does not fill the screen. */
const QUESTION_SHOWN = 160

/** Whether the annotation has words a Flashcard can ask about: highlighted words, or a note typed on a page. */
export function annotationHasWords(annotation: AnnotationSnapshot): boolean {
    return annotation.quote.trim() !== '' || (annotation.note ?? '').trim() !== ''
}

/** The note that answers a highlight: a highlight's own note, never a note typed on a page, whose words are its question. */
function noteAnswer(annotation: AnnotationSnapshot): string {
    const note = annotation.note?.trim() ?? ''
    return annotation.quote.trim() !== '' ? note : ''
}

/** The bullets to write: the marked line, then a bullet under it for each line of the answer. Null for an annotation with no words. */
export function flashcardFromAnnotation(annotation: AnnotationSnapshot, answer: string): string[] | null {
    const line = annotation.line.trim()
    if (line === '' || !annotationHasWords(annotation)) return null
    const marked = `${line} [[${FLASHCARD_MARKER}]]`
    const written = answer
        .split('\n')
        .map((part) => part.replace(/\s+/g, ' ').trim())
        .filter((part) => part !== '')
    return [marked, ...written.map((part) => `  ${part}`)]
}

/** What the dialog asks: the question it will make, and its answer, the highlight's note to start with. */
export function flashcardQuestion(annotation: AnnotationSnapshot): PromptOptions {
    const words = (annotation.quote.trim() || annotation.note?.trim() || '').replace(/\s+/g, ' ')
    const shown = words.length > QUESTION_SHOWN ? `${words.slice(0, QUESTION_SHOWN).trimEnd()}…` : words
    return {
        title: 'Make a Flashcard',
        label: `Answer to “${shown}”`,
        hint: "Each line becomes a bullet of the answer. Leave it empty to finish the Flashcard later, in today's journal.",
        multiline: true,
        value: noteAnswer(annotation),
        submitLabel: 'Make a Flashcard',
    }
}

/** Ask for the answer, then answer the bullets to write, or null when the person cancelled. */
export async function askForFlashcard(annotation: AnnotationSnapshot, prompt: (options: PromptOptions) => Promise<string | undefined>): Promise<string[] | null> {
    if (!annotationHasWords(annotation)) return null
    const answer = await prompt(flashcardQuestion(annotation))
    return answer === undefined ? null : flashcardFromAnnotation(annotation, answer)
}

/** The notice once written: what the Flashcard still needs, if anything. */
export function flashcardAddedWords(_annotation: AnnotationSnapshot, lines: readonly string[]): string {
    return lines.length > 1
        ? "Flashcard added to today's journal, with its answer."
        : "Flashcard added to today's journal. Highlight the words to hide, or add the answer under the Flashcard."
}
