/**
 * Property tests for the blocks Create a Flashcard writes. Whatever outlines a person writes in the
 * form's Question and Answer, the answer is null or the blocks the journal can take: the question's
 * first line with the link and the marker after it and its later lines under it, then each Block of
 * the answer nested one level under the question as the person nested it, never deeper than one
 * below the block before it.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { AnnotationSnapshot } from '@appsoftwareltd/etherpk-extension-api'

import { flashcardForm, flashcardFromAnnotation } from './annotation'

/**
 * Fixed seed, so CI is deterministic. To hunt for new counterexamples, run with
 * `FLASHCARDS_FUZZ_SEED=<n>` and optionally `FLASHCARDS_FUZZ_RUNS=<n>`.
 */
function fuzz(): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? 300), seed: seed === undefined ? 20261207 : Number(seed) }
}

const LINK = '[Garden Guide p.3](../assets/garden-guide.pdf#page=3)'
const highlight: AnnotationSnapshot = { kind: 'pdf', subject: 'annotation', quote: 'water the beans at dawn', note: null, file: 'Garden Guide', line: `water the beans at dawn ${LINK}`, link: LINK, page: 3, chapter: null }
const page: AnnotationSnapshot = { ...highlight, subject: 'page', quote: '', line: LINK }
const subject = fc.constantFrom(highlight, page)

/** Words a person types on one line: markdown and links among them, never a list marker or a code fence at its start. */
const words = fc
    .array(fc.oneof(fc.stringMatching(/^[a-z]{1,8}$/), fc.constantFrom('**bold**', '[[Garden]]', '==beans==', '![Beans](../assets/beans.png)', '_soft_', '#bed')), { minLength: 1, maxLength: 5 })
    .map((parts) => parts.join(' '))

/** A Block as the editor holds it: a depth, its first line's words, and its later lines. */
const block = fc.record({ depth: fc.integer({ min: 0, max: 3 }), first: words, more: fc.array(words, { maxLength: 2 }) })

/** An outline as the editor writes it: `- ` bullets two spaces a level, later lines at the content column. */
function markdown(blocks: { depth: number; first: string; more: string[] }[]): string {
    return blocks.flatMap(({ depth, first, more }) => [`${'  '.repeat(depth)}- ${first}`, ...more.map((line) => `${'  '.repeat(depth + 1)}${line}`)]).join('\n')
}

describe('the blocks Create a Flashcard writes', () => {
    it('are the question with the link and marker on its first line, then the answer nested under it as written', () => {
        fc.assert(
            fc.property(subject, block, fc.array(block, { maxLength: 5 }), (annotation, question, answer) => {
                const lines = flashcardFromAnnotation(annotation, { question: markdown([{ ...question, depth: 0 }]), answer: markdown(answer) })!
                expect(lines[0]).toBe([`${question.first} ${LINK} [[Flashcard]]`, ...question.more].join('\n'))
                // Each answer block one level under the question, no deeper than one below the block before it.
                let depth = -1
                const expected = answer.map((one) => {
                    depth = Math.min(one.depth, depth + 1)
                    return `${'  '.repeat(depth + 1)}${[one.first, ...one.more].join('\n')}`
                })
                expect(lines.slice(1)).toEqual(expected)
            }),
            fuzz(),
        )
    })

    it('are null without a question, whatever the answer', () => {
        fc.assert(
            fc.property(subject, fc.constantFrom('', '- ', '  \n', '- \n  '), fc.array(block, { maxLength: 3 }), (annotation, question, answer) => {
                expect(flashcardFromAnnotation(annotation, { question, answer: markdown(answer) })).toBeNull()
            }),
            fuzz(),
        )
    })

    it('never start a line of a block with a list marker outside a code block, so each block stays one', () => {
        fc.assert(
            fc.property(subject, block, fc.array(block, { maxLength: 5 }), (annotation, question, answer) => {
                for (const written of flashcardFromAnnotation(annotation, { question: markdown([{ ...question, depth: 0 }]), answer: markdown(answer) })!) {
                    for (const later of written.split('\n').slice(1)) expect(later).not.toMatch(/^\s*[-*+]\s/)
                }
            }),
            fuzz(),
        )
    })
})

describe('the Create a Flashcard form', () => {
    it('offers the words whole in each button, quotes no more than a short run of them, and says where the Flashcard links', () => {
        fc.assert(
            fc.property(fc.oneof(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 40 }), fc.string({ unit: 'grapheme', minLength: 150, maxLength: 400, size: 'max' })), (quote) => {
                fc.pre(quote.trim() !== '')
                const form = flashcardForm({ ...highlight, quote })
                const offered = quote.trim().replace(/\s+/g, ' ')
                for (const field of form.fields) expect(field.fill?.value).toBe(offered)
                // "Selected: “”" around at most 160 characters of the words and an ellipsis.
                expect([...(form.intro ?? '')].length).toBeLessThanOrEqual(160 + 'Selected: “…”'.length)
                expect(form.note).toBe('The Flashcard links to page 3 of Garden Guide.')
            }),
            fuzz(),
        )
    })
})
