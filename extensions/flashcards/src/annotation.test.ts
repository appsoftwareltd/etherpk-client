import type { PromptOptions } from '@appsoftwareltd/etherpk-extension-api'
import { describe, expect, it, vi } from 'vitest'

import { annotationHasWords, askForFlashcard, flashcardAddedWords, flashcardFromAnnotation, flashcardQuestion } from './annotation'

const line = 'water the beans at dawn [Garden Guide p.3](../assets/garden-guide.pdf#page=3)'
const highlight = { kind: 'pdf' as const, quote: 'water the beans at dawn', note: null, file: 'Garden Guide', line }

/** A dialog the person answers with `answer`, or cancels with undefined. */
const answering = (answer: string | undefined) => vi.fn(async (_options: PromptOptions) => answer)

describe('Make a Flashcard from an annotation', () => {
    it('asks for the answer first, quoting the words the Flashcard will ask about', async () => {
        const prompt = answering('so the leaves dry by noon')
        expect(await askForFlashcard(highlight, prompt)).toEqual([`${line} [[Flashcard]]`, '  so the leaves dry by noon'])
        const asked = prompt.mock.calls[0][0]
        expect(asked.title).toBe('Make a Flashcard')
        expect(asked.label).toContain('“water the beans at dawn”')
        expect(asked.submitLabel).toBe('Make a Flashcard')
        expect(asked.value).toBe('')
        // The instruction is help under the field, not part of its label, and the answer may be several lines.
        expect(asked.label).toBe('Answer to “water the beans at dawn”')
        expect(asked.hint).toMatch(/Leave it empty to finish the Flashcard later/)
        expect(asked.multiline).toBe(true)
    })

    it("starts the answer with the highlight's own note, for the person to keep or change", () => {
        expect(flashcardQuestion({ ...highlight, kind: 'ebook', note: 'so the leaves dry by noon' }).value).toBe('so the leaves dry by noon')
    })

    it('writes an Unfinished Flashcard when the answer is left empty, and says what it still needs', async () => {
        const lines = await askForFlashcard(highlight, answering('   '))
        expect(lines).toEqual([`${line} [[Flashcard]]`])
        expect(flashcardAddedWords(highlight, lines!)).toMatch(/Highlight the words to hide, or add the answer under the Flashcard/)
        expect(flashcardAddedWords(highlight, [...lines!, '  an answer'])).toBe("Flashcard added to today's journal, with its answer.")
    })

    it('writes nothing when the person cancels', async () => {
        expect(await askForFlashcard(highlight, answering(undefined))).toBeNull()
    })

    it('asks about a note typed on a page by its words, which are the line, and never offers the note as its own answer', async () => {
        const note = { kind: 'pdf' as const, quote: '', note: 'compost in autumn', file: 'Garden Guide', line: 'compost in autumn [Garden Guide p.5](../assets/garden-guide.pdf#page=5)' }
        expect(annotationHasWords(note)).toBe(true)
        const asked = flashcardQuestion(note)
        expect(asked.label).toContain('“compost in autumn”')
        expect(asked.value).toBe('')
        expect(await askForFlashcard(note, answering(''))).toEqual([`${note.line} [[Flashcard]]`])
    })

    it('quotes a long highlight in part, so the dialog stays small', () => {
        const long = { ...highlight, quote: 'water '.repeat(60).trim() }
        expect(flashcardQuestion(long).label.length).toBeLessThan(260)
        expect(flashcardQuestion(long).label).toContain('…”')
    })

    it('writes each line of the answer as a bullet of its own, leaving out empty lines', () => {
        expect(flashcardFromAnnotation(highlight, 'at dawn,\n\n  before   the sun ')).toEqual([`${line} [[Flashcard]]`, '  at dawn,', '  before the sun'])
    })

    it('is not offered for a drawing, which has no words, and asks nothing for one', async () => {
        const drawing = { kind: 'pdf' as const, quote: '', note: null, file: 'Garden Guide', line: '[Garden Guide p.3](../assets/garden-guide.pdf#page=3)' }
        expect(annotationHasWords(drawing)).toBe(false)
        const prompt = answering('anything')
        expect(await askForFlashcard(drawing, prompt)).toBeNull()
        expect(prompt).not.toHaveBeenCalled()
    })
})
