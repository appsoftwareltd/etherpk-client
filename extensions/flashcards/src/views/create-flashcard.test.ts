import type { AnnotationSnapshot, CaretBlock, FormOptions } from '@appsoftwareltd/etherpk-extension-api'
import { describe, expect, it, vi } from 'vitest'

import { createFlashcardAtCaret, createFlashcardInJournal, type CreateFlashcardDeps, NOT_WRITTEN, readerConcepts } from './create-flashcard'

/** The context's parts, the form answering `given` each time it is asked. */
function deps(given: Record<string, string> | undefined, block: CaretBlock | null = null) {
    const forms: FormOptions[] = []
    const parts: CreateFlashcardDeps = {
        form: vi.fn(async (options: FormOptions) => {
            forms.push(options)
            return given
        }),
        addToJournal: vi.fn(async () => ({ day: '2026-11-03' })),
        blockAtCaret: vi.fn(() => block),
        replaceBlock: vi.fn(async (at: CaretBlock) => ({ where: 'in-place' as const, document: at.document })),
        notify: vi.fn(),
    }
    return { parts, forms }
}

const highlight: AnnotationSnapshot = {
    kind: 'pdf',
    subject: 'annotation',
    quote: 'water the beans',
    note: null,
    file: 'Garden Guide',
    line: 'water the beans [Garden Guide p.3](../assets/garden-guide.pdf#page=3)',
    link: '[Garden Guide p.3](../assets/garden-guide.pdf#page=3)',
    page: 3,
    chapter: null,
}

describe("the side bar's Create a Flashcard", () => {
    it("asks with the side bar's concept, and writes the Flashcard to today's journal under the concept chosen", async () => {
        const { parts, forms } = deps({ question: '- When are the beans watered?', answer: '- at dawn', concept: 'Kitchen' })
        await createFlashcardInJournal(parts, 'Garden')
        expect(forms[0].fields.find((field) => field.id === 'concept')?.value).toBe('Garden')
        expect(parts.addToJournal).toHaveBeenCalledWith(['When are the beans watered? [[Flashcard]]', '  at dawn'], 'Kitchen')
        expect(parts.notify).toHaveBeenCalledWith("Flashcard added to today's journal under Kitchen, with its answer.")
    })

    it('writes nothing on a cancel', async () => {
        const { parts } = deps(undefined)
        await createFlashcardInJournal(parts, null)
        expect(parts.addToJournal).not.toHaveBeenCalled()
        expect(parts.notify).not.toHaveBeenCalled()
    })

    it('says so when the journal could not be written, and keeps the detail for the console', async () => {
        const { parts } = deps({ question: '- When?', answer: '', concept: '' })
        vi.mocked(parts.addToJournal).mockRejectedValueOnce(new Error('offline'))
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        await createFlashcardInJournal(parts, null)
        expect(parts.notify).toHaveBeenCalledWith(NOT_WRITTEN)
        expect(logged).toHaveBeenCalled()
        logged.mockRestore()
    })
})

describe('/Create a Flashcard', () => {
    const block: CaretBlock = { document: 'Garden', words: 'When are the beans watered?', nested: '- at dawn' }

    it("starts from the caret's Block, with no concept field, and writes the Flashcard in its place", async () => {
        const { parts, forms } = deps({ question: '- When are the beans watered?', answer: '- at dawn' }, block)
        await createFlashcardAtCaret(parts)
        expect(forms[0].fields.map((field) => field.id)).toEqual(['question', 'answer'])
        expect(forms[0].fields[0].value).toBe('When are the beans watered?')
        expect(forms[0].fields[1].value).toBe('- at dawn')
        expect(parts.replaceBlock).toHaveBeenCalledWith(block, ['When are the beans watered? [[Flashcard]]', '  at dawn'])
        expect(parts.notify).toHaveBeenCalledWith('Flashcard added to Garden, with its answer.')
    })

    it("says so when the line changed while the form was open, and the Flashcard went to today's journal", async () => {
        const { parts } = deps({ question: '- When?', answer: '' }, block)
        vi.mocked(parts.replaceBlock).mockResolvedValueOnce({ where: 'journal', document: '2026-11-03' })
        await createFlashcardAtCaret(parts)
        expect(parts.notify).toHaveBeenCalledWith("The line changed while you were writing, so the Flashcard is in today's journal.")
    })

    it('asks nothing where the Client hands over no Block: a Protected Document, a heading, a task', async () => {
        const { parts } = deps({ question: '- When?', answer: '' }, null)
        await createFlashcardAtCaret(parts)
        expect(parts.form).not.toHaveBeenCalled()
    })
})

describe("a reader's remembered concept", () => {
    it('starts each Flashcard of a file with the concept last chosen for it, and another file with none', async () => {
        const concepts = readerConcepts()
        const asked: FormOptions[] = []
        const form = (concept: string) => async (options: FormOptions) => {
            asked.push(options)
            return { question: '- When?', answer: '', concept }
        }
        const first = await concepts.ask(highlight, form('Garden'))
        expect(first).toMatchObject({ concept: 'Garden' })
        await concepts.ask(highlight, form('Garden'))
        await concepts.ask({ ...highlight, file: 'Kitchen Guide' }, form(''))
        const started = asked.map((options) => options.fields.find((field) => field.id === 'concept')?.value)
        expect(started).toEqual(['', 'Garden', ''])
        expect(concepts.notice(highlight, ['When? [[Flashcard]]'])).toMatch(/^Flashcard added to today's journal\./)
    })

    it('forgets the concept when the field is cleared', async () => {
        const concepts = readerConcepts()
        await concepts.ask(highlight, async () => ({ question: '- When?', answer: '', concept: 'Garden' }))
        await concepts.ask(highlight, async () => ({ question: '- When?', answer: '', concept: '' }))
        let started: unknown
        await concepts.ask(highlight, async (options) => {
            started = options.fields.find((field) => field.id === 'concept')?.value
            return undefined
        })
        expect(started).toBe('')
    })
})
