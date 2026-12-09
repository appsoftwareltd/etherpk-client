import type { FormField } from '@appsoftwareltd/etherpk-extension-api'
import { describe, expect, it } from 'vitest'

import { blocksAnswerOf, blocksFill, blocksStart, checkBlockEditorOptions, checkFormOptions, closeOutcome, firstFieldInError, formAnswer, formDescribedBy, formErrors, formFilled, formKeySubmits, formTouched, formValues } from './form-dialog'

const question: FormField = { id: 'question', label: 'Question', multiline: true, required: 'Write the question.', fill: { label: 'Use the selected words', value: 'water the beans at dawn' } }
const answer: FormField = { id: 'answer', label: 'Answer', multiline: true, value: 'so the leaves dry by noon', hint: 'Each line becomes a bullet of the answer.' }
const bed: FormField = { id: 'bed', label: 'Bed' }
const fields = [question, answer, bed]

const key = (over: Partial<{ key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; isComposing: boolean }> = {}) => ({ key: 'Enter', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, isComposing: false, ...over })

describe("a form's fields", () => {
    it('start with the text each was given, and empty without one', () => {
        expect(formValues(fields)).toEqual({ question: '', answer: 'so the leaves dry by noon', bed: '' })
    })

    it('puts the words of a field\'s button in that field, in place of what was there, and leaves the others', () => {
        const typed = { question: 'when?', answer: 'at dawn', bed: 'north' }
        expect(formFilled(typed, question)).toEqual({ question: 'water the beans at dawn', answer: 'at dawn', bed: 'north' })
        // A field with no button is left as it was.
        expect(formFilled(typed, bed)).toEqual(typed)
    })

    it('refuses a required field left empty or holding only spaces, with the message the extension gave', () => {
        expect(formErrors(fields, { question: '  \n ', answer: '', bed: '' })).toEqual({ question: 'Write the question.' })
        expect(formErrors(fields, { question: 'when?', answer: '', bed: '' })).toEqual({})
    })

    it('names the first field in error, in the order the fields are drawn, for the keyboard to go to', () => {
        const both = [{ ...bed, required: 'Name the bed.' }, question]
        expect(firstFieldInError(both, { question: 'Write the question.', bed: 'Name the bed.' })).toBe('bed')
        expect(firstFieldInError(fields, {})).toBeUndefined()
    })

    it('answers with each field by its id, trimmed at its ends with the line breaks inside kept', () => {
        expect(formAnswer(fields, { question: '  when to water?  ', answer: '\nat dawn,\n\nbefore the sun\n', bed: '' })).toEqual({
            question: 'when to water?',
            answer: 'at dawn,\n\nbefore the sun',
            bed: '',
        })
    })

    it('in a text area, Enter adds a line and Ctrl+Enter or Cmd+Enter submits, and never the Enter that ends a composition', () => {
        expect(formKeySubmits(key(), true)).toBe(false)
        expect(formKeySubmits(key({ ctrlKey: true }), true)).toBe(true)
        expect(formKeySubmits(key({ metaKey: true }), true)).toBe(true)
        expect(formKeySubmits(key({ ctrlKey: true, isComposing: true }), true)).toBe(false)
        // On one line, Enter is the dialog's form's, which submits on it.
        expect(formKeySubmits(key({ ctrlKey: true }), false)).toBe(false)
    })

    // Ctrl+Shift+Enter is the editor's task key, which does nothing in the Question (2026-12-08): it
    // once reached the form's submit, which took the modifier for Ctrl+Enter and made the Flashcard.
    it('submits on Ctrl+Enter alone: a chord with Shift or Alt is another key', () => {
        expect(formKeySubmits(key({ ctrlKey: true, shiftKey: true }), true)).toBe(false)
        expect(formKeySubmits(key({ metaKey: true, shiftKey: true }), true)).toBe(false)
        expect(formKeySubmits(key({ ctrlKey: true, altKey: true }), true)).toBe(false)
    })

    it('names the hint and the error as what describes a field, the hint first, and nothing when there is neither', () => {
        expect(formDescribedBy('f1', 'answer', { hint: true, error: false })).toBe('f1-answer-hint')
        expect(formDescribedBy('f1', 'question', { hint: false, error: true })).toBe('f1-question-error')
        expect(formDescribedBy('f1', 'answer', { hint: true, error: true })).toBe('f1-answer-hint f1-answer-error')
        expect(formDescribedBy('f1', 'bed', { hint: false, error: false })).toBeUndefined()
    })
})

describe("a form's options", () => {
    it('are fine with one field or more, each with an id of its own', () => {
        expect(() => checkFormOptions({ title: 'Create a Flashcard', fields })).not.toThrow()
    })

    it('are refused with no field, with two fields of one id, or with an id that cannot name an element', () => {
        expect(() => checkFormOptions({ title: 'Create a Flashcard', fields: [] })).toThrow('at least one field')
        expect(() => checkFormOptions({ title: 'Create a Flashcard', fields: [bed, bed] })).toThrow('two fields with the id "bed"')
        expect(() => checkFormOptions({ title: 'Create a Flashcard', fields: [{ id: 'north bed', label: 'Bed' }] })).toThrow('letters, digits, hyphens')
    })
})

describe("a form's blocks fields", () => {
    const blocksQuestion: FormField = { id: 'question', label: 'Question', kind: 'blocks', oneBlock: true, required: 'Write the question.', fill: { label: 'Use the selected words', value: 'water the beans' } }
    const blocksAnswer: FormField = { id: 'answer', label: 'Answer', kind: 'blocks', value: 'so the leaves dry by noon' }

    it('start as an outline: an empty bullet when empty, and the words given as bullets', () => {
        expect(formValues([blocksQuestion, blocksAnswer])).toEqual({ question: '- ', answer: '- so the leaves dry by noon' })
        expect(blocksStart('- at dawn\n  - before the sun')).toBe('- at dawn\n  - before the sun')
        expect(blocksStart('at dawn\n\nbefore the sun')).toBe('- at dawn\n- before the sun')
    })

    it('answer their markdown, with no words as nothing, and the empty bullets at the end left out', () => {
        expect(blocksAnswerOf('- ')).toBe('')
        expect(blocksAnswerOf('- \n  - \n')).toBe('')
        expect(blocksAnswerOf('- at dawn\n  - before the sun\n- \n')).toBe('- at dawn\n  - before the sun')
        expect(blocksAnswerOf('- **water** the [[Garden]]\n  ![Beans](../assets/beans.png)  ')).toBe('- **water** the [[Garden]]\n  ![Beans](../assets/beans.png)')
        expect(formAnswer([blocksQuestion, blocksAnswer], { question: '- When?\n  at dawn ', answer: '- ' })).toEqual({ question: '- When?\n  at dawn', answer: '' })
    })

    it('refuse a required blocks field with no words, an empty bullet counting as none', () => {
        expect(formErrors([blocksQuestion], { question: '- ' })).toEqual({ question: 'Write the question.' })
        expect(formErrors([blocksQuestion], { question: '- When?' })).toEqual({})
    })

    it("put a button's words at the caret, or in place of an empty field's bullet", () => {
        expect(blocksFill('- ', 'water the beans', { from: 2, to: 2 })).toEqual({ from: 0, to: 2, insert: '- water the beans', caret: 17 })
        expect(blocksFill('- When do  want water?', 'beans', { from: 10, to: 10 })).toEqual({ from: 10, to: 10, insert: 'beans', caret: 15 })
        // Over a selection, in place of it.
        expect(blocksFill('- When do peas want water?', 'beans', { from: 10, to: 14 })).toEqual({ from: 10, to: 14, insert: 'beans', caret: 15 })
    })
})

describe('closing a form that keeps what was typed', () => {
    const fieldsKept: FormField[] = [
        { id: 'question', label: 'Question', kind: 'blocks', oneBlock: true, required: 'Write the question.' },
        { id: 'answer', label: 'Answer', kind: 'blocks', value: 'a note' },
    ]
    const start = formValues(fieldsKept)

    it('just closes when nothing was typed, whatever closed it', () => {
        expect(closeOutcome(fieldsKept, start, start, 'close')).toBe('close')
        expect(closeOutcome(fieldsKept, start, start, 'cancel')).toBe('close')
    })

    it('submits on Esc, the close button or a press outside, once every required field is filled', () => {
        expect(closeOutcome(fieldsKept, start, { ...start, question: '- When?' }, 'close')).toBe('submit')
    })

    it('asks before discarding what was typed when it cannot be submitted, or on Cancel', () => {
        expect(closeOutcome(fieldsKept, start, { ...start, answer: '- at dawn' }, 'close')).toBe('ask')
        expect(closeOutcome(fieldsKept, start, { ...start, question: '- When?' }, 'cancel')).toBe('ask')
    })

    it('counts a field changed back to how it started as untouched', () => {
        expect(formTouched(fieldsKept, start, { ...start })).toBe(false)
        expect(formTouched(fieldsKept, start, { ...start, question: '- \n' })).toBe(false)
        expect(formTouched(fieldsKept, start, { ...start, question: '- W' })).toBe(true)
    })
})

describe('a concept field', () => {
    const fields: FormField[] = [
        { id: 'question', label: 'Question', kind: 'blocks', oneBlock: true, required: 'Write the question.' },
        { id: 'concept', label: 'Concept', kind: 'concept', value: 'Garden' },
    ]
    const start = formValues(fields)

    it('starts with the name it was given, and answers the name chosen, or nothing', () => {
        expect(start.concept).toBe('Garden')
        expect(formAnswer(fields, { ...start, question: '- When?' })).toEqual({ question: '- When?', concept: 'Garden' })
        expect(formAnswer(fields, { ...start, question: '- When?', concept: '' })).toEqual({ question: '- When?', concept: '' })
    })

    it('is nothing typed: a form whose only change is its concept just closes', () => {
        expect(formTouched(fields, start, { ...start, concept: 'Kitchen' })).toBe(false)
        expect(closeOutcome(fields, start, { ...start, concept: '' }, 'cancel')).toBe('close')
    })
})

describe("a Block Editor's options", () => {
    const own = { id: 'question', label: 'Question', part: 'own' as const }
    it('are fine with a document, a line and fields of their own', () => {
        expect(() => checkBlockEditorOptions({ title: 'Edit Flashcard', document: 'Garden', line: 0, fields: [own, { id: 'answer', label: 'Answer', part: 'nested' }] })).not.toThrow()
    })

    it('are refused with no field, two fields of one id, a part that is neither, or no line', () => {
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: 0, fields: [] })).toThrow('at least one field')
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: 0, fields: [own, own] })).toThrow('two fields with the id "question"')
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: 0, fields: [{ ...own, part: 'all' as 'own' }] })).toThrow('"own" or "nested"')
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: -1, fields: [own] })).toThrow('line')
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: '', line: 0, fields: [own] })).toThrow('document')
    })

    it('take a link to hide in a field of the Block\'s own lines, and refuse one anywhere else, or one with no name', () => {
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: 0, fields: [{ ...own, hiddenLink: 'Flashcard' }] })).not.toThrow()
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: 0, fields: [{ id: 'answer', label: 'Answer', part: 'nested', hiddenLink: 'Flashcard' }] })).toThrow('hiddenLink')
        expect(() => checkBlockEditorOptions({ title: 'Edit', document: 'Garden', line: 0, fields: [{ ...own, hiddenLink: ' ' }] })).toThrow('hiddenLink')
    })
})
