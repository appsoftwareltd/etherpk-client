import type { AnnotationSnapshot, FormOptions } from '@appsoftwareltd/etherpk-extension-api'
import { describe, expect, it, vi } from 'vitest'

import { annotationHasWords, askForFlashcard, askForNewFlashcard, flashcardAddedWords, flashcardForm, flashcardFromAnnotation, newFlashcardForm } from './annotation'

const link = '[Garden Guide p.3](../assets/garden-guide.pdf#page=3)'
const highlight: AnnotationSnapshot = {
    kind: 'pdf',
    subject: 'annotation',
    quote: 'water the beans at dawn',
    note: null,
    file: 'Garden Guide',
    line: `water the beans at dawn ${link}`,
    link,
    page: 3,
    chapter: null,
}
/** The page in view, which the reader's toolbar button is pressed for: no words, and the link as its line. */
const page: AnnotationSnapshot = { ...highlight, subject: 'page', quote: '', line: link }

/** A form the person submits with `fields`, or cancels with undefined. */
const answering = (fields: Record<string, string> | undefined) => vi.fn(async (_options: FormOptions) => fields)
const field = (form: FormOptions, id: string) => form.fields.find((one) => one.id === id)!

describe('the Create a Flashcard form', () => {
    it('quotes the selected words, and offers them for the question or for the answer, each an outline in the editor', () => {
        const form = flashcardForm(highlight)
        expect(form.title).toBe('Create a Flashcard')
        expect(form.submitLabel).toBe('Create a Flashcard')
        expect(form.intro).toBe('Selected: “water the beans at dawn”')
        expect(form.fields.map((one) => one.id)).toEqual(['question', 'answer'])
        for (const one of form.fields) {
            expect(one.kind).toBe('blocks')
            expect(one.value ?? '').toBe('')
            expect(one.fill).toEqual({ label: 'Use the selected words', value: 'water the beans at dawn' })
        }
        expect(field(form, 'question')).toMatchObject({ label: 'Question', oneBlock: true })
        expect(field(form, 'answer')).toMatchObject({ label: 'Answer', addFile: true })
        expect(field(form, 'answer').oneBlock).toBeUndefined()
    })

    it('keeps what was typed when it is closed, and asks before discarding a Flashcard with no question', () => {
        const form = flashcardForm(highlight)
        expect(form.keepOnClose).toBe(true)
        expect(form.discardQuestion).toBe('Discard this new Flashcard? Nothing of it has been saved.')
    })

    it('needs a question, and says how to give one', () => {
        expect(field(flashcardForm(highlight), 'question').required).toBe('Write the question, or use the selected words.')
        expect(field(flashcardForm(page), 'question').required).toBe('Write the question.')
        expect(field(flashcardForm(highlight), 'answer').required).toBeUndefined()
    })

    it('says under each field what it becomes, and that the answer may be left for later', () => {
        expect(field(flashcardForm(highlight), 'question').hint).toBe('Highlight words with == to hide them. An answer, if you write one, shows with them.')
        expect(field(flashcardForm(highlight), 'answer').hint).toBe("The answer's blocks go under the question. Leave the answer empty to finish the Flashcard later, in today's journal.")
    })

    it('says where the Flashcard will link: the page of a PDF, the passage of an EBook with its chapter when it has one', () => {
        expect(flashcardForm(highlight).note).toBe('The Flashcard links to page 3 of Garden Guide.')
        const passage: AnnotationSnapshot = { ...highlight, kind: 'ebook', file: 'Garden Notes', page: null, chapter: 'Beans' }
        expect(flashcardForm(passage).note).toBe('The Flashcard links to the passage in “Beans” of Garden Notes.')
        expect(flashcardForm({ ...passage, chapter: null }).note).toBe('The Flashcard links to the passage in Garden Notes.')
        expect(flashcardForm({ ...passage, subject: 'page', quote: '' }).note).toBe('The Flashcard links to the page in view, in “Beans” of Garden Notes.')
        expect(flashcardForm({ ...passage, subject: 'page', quote: '', chapter: null }).note).toBe('The Flashcard links to the page in view of Garden Notes.')
    })

    it("starts the answer with a highlight's own note, for the person to keep or change", () => {
        const form = flashcardForm({ ...highlight, kind: 'ebook', note: 'so the leaves dry by noon' })
        expect(field(form, 'answer').value).toBe('so the leaves dry by noon')
        expect(field(form, 'question').value ?? '').toBe('')
    })

    it('for the page in view has both fields empty, no quoted words and no button to use them', () => {
        const form = flashcardForm(page)
        expect(form.intro).toBeUndefined()
        expect(form.fields.map((one) => [one.id, one.value ?? '', one.fill])).toEqual([
            ['question', '', undefined],
            ['answer', '', undefined],
        ])
        expect(form.note).toBe('The Flashcard links to page 3 of Garden Guide.')
    })

    it("offers a note typed on a page by its words, as the note's and not as selected words, and never as its own answer", () => {
        const note: AnnotationSnapshot = { ...highlight, quote: '', note: 'compost in autumn', line: `compost in autumn ${link}` }
        const form = flashcardForm(note)
        expect(form.intro).toBe('Note: “compost in autumn”')
        expect(field(form, 'question').fill).toEqual({ label: "Use the note's words", value: 'compost in autumn' })
        expect(field(form, 'question').required).toBe("Write the question, or use the note's words.")
        expect(field(form, 'answer').value ?? '').toBe('')
    })

    it('quotes long words in part, so the dialog stays small, and still offers them whole', () => {
        const long = { ...highlight, quote: 'water '.repeat(60).trim() }
        const form = flashcardForm(long)
        expect(form.intro!.length).toBeLessThan(180)
        expect(form.intro).toMatch(/…”$/)
        expect(field(form, 'question').fill!.value).toBe(long.quote)
    })
})

describe('Create a Flashcard from an annotation', () => {
    it('with the selected words as the question, writes the line Copy to journal writes, with the marker', () => {
        expect(flashcardFromAnnotation(highlight, { question: '- water the beans at dawn', answer: '' })).toEqual([`${highlight.line} [[Flashcard]]`])
    })

    it('with the selected words as the answer, writes the typed question before the link and the words under it', () => {
        expect(flashcardFromAnnotation(highlight, { question: '- When are the beans watered?', answer: '- water the beans at dawn' })).toEqual([
            `When are the beans watered? ${link} [[Flashcard]]`,
            '  water the beans at dawn',
        ])
    })

    it("writes the question's later lines under its first, the link and the marker on the first", () => {
        expect(flashcardFromAnnotation(highlight, { question: '- When are the beans watered?\n  at dawn or at dusk?\n  ![Beans](../assets/beans.png)', answer: '' })).toEqual([
            `When are the beans watered? ${link} [[Flashcard]]\nat dawn or at dusk?\n![Beans](../assets/beans.png)`,
        ])
    })

    it("writes the answer's blocks nested under the question as the person nested them, with formatting, links and pictures", () => {
        const answer = '- **at dawn**, as [[Garden]] says\n  - before the sun\n    - and never at noon\n- ![Beans](../assets/beans.png)'
        expect(flashcardFromAnnotation(highlight, { question: '- When are the beans watered?', answer })).toEqual([
            `When are the beans watered? ${link} [[Flashcard]]`,
            '  **at dawn**, as [[Garden]] says',
            '    before the sun',
            '      and never at noon',
            '  ![Beans](../assets/beans.png)',
        ])
    })

    it("keeps an answer block's own later lines and its code block with it, a `- ` in the code being code", () => {
        const answer = '- run this\n  ```js\n  - 1\n  ```\n- then\n  this'
        expect(flashcardFromAnnotation(highlight, { question: '- What does it print?', answer })).toEqual([`What does it print? ${link} [[Flashcard]]`, '  run this\n```js\n- 1\n```', '  then\nthis'])
        // A code block opened on the block's own line, as the editor writes one.
        expect(flashcardFromAnnotation(highlight, { question: '- What?', answer: '- ```js\n  - 1\n  ```\n- done' })).toEqual([`What? ${link} [[Flashcard]]`, '  ```js\n- 1\n```', '  done'])
    })

    it('takes words written without a bullet as a block of their own', () => {
        expect(flashcardFromAnnotation(highlight, { question: 'When?', answer: 'at dawn' })).toEqual([`When? ${link} [[Flashcard]]`, '  at dawn'])
    })

    it('never nests an answer block deeper than one below the block before it', () => {
        expect(flashcardFromAnnotation(highlight, { question: '- When?', answer: '- at dawn\n      - far in' })).toEqual([`When? ${link} [[Flashcard]]`, '  at dawn', '    far in'])
    })

    it('writes a Cloze as the question with its highlights and no answer', () => {
        expect(flashcardFromAnnotation(highlight, { question: '- Water the ==beans== at ==dawn==', answer: '' })).toEqual([`Water the ==beans== at ==dawn== ${link} [[Flashcard]]`])
    })

    it('for the page in view, writes the question and the link to the page', () => {
        expect(flashcardFromAnnotation(page, { question: '- What does the chart show?', answer: '- days between waterings' })).toEqual([`What does the chart show? ${link} [[Flashcard]]`, '  days between waterings'])
    })

    it('writes nothing without a question', () => {
        expect(flashcardFromAnnotation(highlight, { question: '- ', answer: '- at dawn' })).toBeNull()
        expect(flashcardFromAnnotation(highlight, { question: '  \n ', answer: 'at dawn' })).toBeNull()
    })

    it('asks in the form, and writes what the person gave', async () => {
        const form = answering({ question: '- When are the beans watered?', answer: '- at dawn' })
        expect(await askForFlashcard(highlight, form)).toEqual({ blocks: [`When are the beans watered? ${link} [[Flashcard]]`, '  at dawn'], concept: null })
        expect(form.mock.calls[0][0]).toEqual(flashcardForm(highlight, null))
    })

    it('writes an Unfinished Flashcard when the answer is left empty, and says what it still needs', async () => {
        const lines = (await askForFlashcard(highlight, answering({ question: '- water the beans at dawn', answer: '' })))?.blocks
        expect(lines).toEqual([`${highlight.line} [[Flashcard]]`])
        expect(flashcardAddedWords(highlight, lines!)).toMatch(/Highlight the words to hide, or add the answer under the Flashcard/)
        expect(flashcardAddedWords(highlight, [...lines!, '  an answer'])).toBe("Flashcard added to today's journal, with its answer.")
    })

    it('says a Cloze is ready to review, rather than asking for an answer it does not need', () => {
        const lines = flashcardFromAnnotation(highlight, { question: '- Water the ==beans== at dawn', answer: '' })!
        expect(flashcardAddedWords(highlight, lines)).toBe("Flashcard added to today's journal, with its highlighted words to hide.")
    })

    it('says a Cloze with an answer hides its highlighted words, which the answer is shown with (ADR 0226)', () => {
        const lines = flashcardFromAnnotation(highlight, { question: '- Water the ==beans== at dawn', answer: '- before the sun is high' })!
        expect(flashcardAddedWords(highlight, lines)).toBe("Flashcard added to today's journal, with its highlighted words to hide and its answer.")
    })

    it('writes nothing when the person cancels', async () => {
        expect(await askForFlashcard(highlight, answering(undefined))).toBeNull()
    })

    it('is offered for words and for the page in view, and not for a drawing, which has neither, and asks nothing for one', async () => {
        expect(annotationHasWords(highlight)).toBe(true)
        expect(annotationHasWords(page)).toBe(true)
        const drawing: AnnotationSnapshot = { ...highlight, quote: '', line: link }
        expect(annotationHasWords(drawing)).toBe(false)
        const form = answering({ question: 'anything', answer: '' })
        expect(await askForFlashcard(drawing, form)).toBeNull()
        expect(form).not.toHaveBeenCalled()
    })
})

describe('the concept a Flashcard goes under', () => {
    it("asks for it after the question and the answer, starting with the concept given, and answers it", async () => {
        const form = flashcardForm(highlight, 'Garden')
        expect(form.fields.map((one) => one.id)).toEqual(['question', 'answer', 'concept'])
        expect(field(form, 'concept')).toMatchObject({ label: 'Concept', kind: 'concept', value: 'Garden' })
        const asked = await askForFlashcard(highlight, answering({ question: '- When?', answer: '', concept: 'Kitchen' }), 'Garden')
        expect(asked?.concept).toBe('Kitchen')
    })

    it('answers no concept when the field is left empty', async () => {
        expect((await askForFlashcard(highlight, answering({ question: '- When?', answer: '', concept: '  ' }), 'Garden'))?.concept).toBeNull()
        expect(field(flashcardForm(highlight, null), 'concept').value).toBe('')
    })

    it('says the concept in the notice', () => {
        expect(flashcardAddedWords(highlight, ['When? [[Flashcard]]', '  at dawn'], 'Garden')).toBe("Flashcard added to today's journal under Garden, with its answer.")
    })
})

describe('a Flashcard created outside a reader', () => {
    it("asks for a question, an answer and a concept from the side bar, with no link, for today's journal", async () => {
        const form = newFlashcardForm({ concept: 'Garden' })
        expect(form.fields.map((one) => one.id)).toEqual(['question', 'answer', 'concept'])
        expect(form.note).toBe("The Flashcard goes in today's journal.")
        const asked = await askForNewFlashcard({ concept: 'Garden' }, answering({ question: '- When are the beans watered?', answer: '- at dawn', concept: 'Garden' }))
        expect(asked).toEqual({ blocks: ['When are the beans watered? [[Flashcard]]', '  at dawn'], concept: 'Garden' })
    })

    it("starts from the line `/Create a Flashcard` was typed on, with no concept field, since the Flashcard takes the line's place", async () => {
        const form = newFlashcardForm({ question: 'When are the beans watered?', answer: '- at dawn' })
        expect(form.fields.map((one) => one.id)).toEqual(['question', 'answer'])
        expect(field(form, 'question').value).toBe('When are the beans watered?')
        expect(field(form, 'answer').value).toBe('- at dawn')
        const asked = await askForNewFlashcard({ question: 'x' }, answering({ question: '- When?', answer: '' }))
        expect(asked).toEqual({ blocks: ['When? [[Flashcard]]'], concept: null })
    })

    it('writes nothing without a question, or when cancelled', async () => {
        expect(await askForNewFlashcard({ concept: null }, answering({ question: '- ', answer: '- at dawn', concept: '' }))).toBeNull()
        expect(await askForNewFlashcard({ concept: null }, answering(undefined))).toBeNull()
    })
})
