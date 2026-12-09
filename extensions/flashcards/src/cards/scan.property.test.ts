/**
 * Property tests for reading a [[Flashcard]]'s [[Question]] and [[Cloze]]s: wherever the marker
 * stands and however it is written, the Question is the words without it; and a Cloze's Question
 * never shows the text it hides, unless the person wrote that text somewhere else in the Question too.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { inlineMarks } from './markdown'
import { CLOZE_BLANK, scanFlashcards } from './scan'
import { sourcesOf, testAliasKey } from './testing'

/**
 * Fixed seed, so CI is deterministic. To hunt for new counterexamples, run with
 * `FLASHCARDS_FUZZ_SEED=<n>` and optionally `FLASHCARDS_FUZZ_RUNS=<n>`.
 */
function fuzz(): fc.Parameters<unknown> {
    const seed = process.env.FLASHCARDS_FUZZ_SEED
    return { numRuns: Number(process.env.FLASHCARDS_FUZZ_RUNS ?? 200), seed: seed === undefined ? 20261204 : Number(seed) }
}

const options = { aliasKey: testAliasKey, isProtected: () => false }
const WORDS = ['beans', 'peas', 'Water', 'soil', 'sun', 'seeds', 'weeds', 'rake', 'spade', 'grow', 'sow']
const MARKERS = ['[[Flashcard]]', '[[flashcard]]', '[[fc]]', '[[FC]]']

/** Words with markers put between them, at the start or the end, as `[gap, marker]` pairs. */
const lineArb = fc.record({
    words: fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 7 }),
    markers: fc.array(fc.tuple(fc.nat(), fc.constantFrom(...MARKERS)), { minLength: 0, maxLength: 3 }),
})

/** The words of a line with its markers put in their gaps, single spaces between all. */
function withMarkers(line: { words: string[]; markers: [number, string][] }): string {
    const parts = [...line.words]
    for (const [gap, marker] of line.markers) parts.splice(gap % (parts.length + 1), 0, marker)
    return parts.join(' ')
}

describe('the Question', () => {
    it('is the words without the marker, wherever and however often it is written, and never holds it', () => {
        fc.assert(
            fc.property(lineArb, fc.option(lineArb, { nil: null }), fc.nat(), fc.constantFrom(...MARKERS), (first, continuation, gap, marker) => {
                // At least one marker on the first line, so the Block is a Flashcard.
                const markers: [number, string][] = [...first.markers, [gap, marker]]
                const lines = [`- ${withMarkers({ ...first, markers })}`]
                if (continuation) lines.push(`  ${withMarkers(continuation)}`)
                lines.push('  - an answer')
                const [flashcard] = scanFlashcards(sourcesOf('Garden', lines.join('\n')), options)
                const expected = [first.words.join(' '), ...(continuation ? [continuation.words.join(' ')] : [])].join('\n')
                expect(flashcard.question).toBe(expected)
                expect(flashcard.question.toLowerCase()).not.toMatch(/\[\[(flashcard|fc)\]\]/)
            }),
            fuzz(),
        )
    })
})

/** A piece of a Cloze's line: a plain word, a highlighted one, or one in inline code with highlight marks. */
type Piece = { kind: 'plain' | 'highlight' | 'code'; word: string }

const pieceArb: fc.Arbitrary<Piece> = fc.record({ kind: fc.constantFrom('plain' as const, 'highlight' as const, 'code' as const), word: fc.constantFrom(...WORDS, 'bean', 'Beans') })

/** The Blocks nested under the Flashcard, if any: each a few words, at depth 1 or 2. */
const answerArb = fc.array(fc.tuple(fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 3 }), fc.constantFrom(1, 2)), { maxLength: 3 })

/** The Flashcard's line with its Answer's Blocks nested under it, the first always a child. */
function withAnswer(line: string, answer: readonly [string[], number][]): string {
    return [line, ...answer.map(([words, depth], index) => `${'  '.repeat(index === 0 ? 1 : depth)}- ${words.join(' ')}`)].join('\n')
}

function render(piece: Piece): string {
    if (piece.kind === 'highlight') return `==${piece.word}==`
    if (piece.kind === 'code') return `\`==${piece.word}==\``
    return piece.word
}

describe('a Cloze', () => {
    it('never shows the text it hides, unless that text is written elsewhere in the Question too', () => {
        fc.assert(
            fc.property(fc.array(pieceArb, { minLength: 1, maxLength: 8 }), answerArb, (pieces, answer) => {
                const markdown = withAnswer(`- ${pieces.map(render).join(' ')} [[Flashcard]]`, answer)
                const flashcards = scanFlashcards(sourcesOf('Garden', markdown), options)
                const highlights = pieces.filter((p) => p.kind === 'highlight')
                // One Cloze for each Highlight, those of the same words taken as one; none for code.
                // An Answer under it changes none of that (ADR 0226).
                const distinct = new Set(highlights.map((p) => p.word.toLowerCase()))
                expect(flashcards.filter((f) => f.kind === 'cloze')).toHaveLength(distinct.size)
                for (const cloze of flashcards.filter((f) => f.kind === 'cloze')) {
                    const hidden = cloze.hidden!
                    const elsewhere = pieces.filter((p) => p.kind !== 'highlight' || p.word.toLowerCase() !== hidden.toLowerCase()).map((p) => p.word)
                    if (cloze.question.includes(hidden)) expect(elsewhere.some((word) => word.includes(hidden))).toBe(true)
                    // Each of its Highlights is one blank, whatever its length.
                    const hiddenCount = highlights.filter((p) => p.word.toLowerCase() === hidden.toLowerCase()).length
                    expect(cloze.question.split(CLOZE_BLANK).length - 1).toBe(hiddenCount)
                }
            }),
            fuzz(),
        )
    })

    it('stands out alone: its Question highlights only its blanks, and its answer only its own words', () => {
        fc.assert(
            fc.property(fc.array(pieceArb, { minLength: 1, maxLength: 8 }), answerArb, (pieces, answer) => {
                const markdown = withAnswer(`- ${pieces.map(render).join(' ')} [[Flashcard]]`, answer)
                for (const cloze of scanFlashcards(sourcesOf('Garden', markdown), options).filter((f) => f.kind === 'cloze')) {
                    const highlighted = (text: string) => inlineMarks(text).highlights.map((h) => text.slice(h.innerFrom, h.innerTo).toLowerCase())
                    expect(new Set(highlighted(cloze.question))).toEqual(new Set(['[…]']))
                    expect(new Set(highlighted(cloze.revealed))).toEqual(new Set([cloze.hidden!.toLowerCase()]))
                    // The plain words of the other Highlights are all still there, in order.
                    const own = (p: Piece) => p.kind === 'highlight' && p.word.toLowerCase() === cloze.hidden!.toLowerCase()
                    expect(cloze.revealed).toBe(pieces.map((p) => (p.kind === 'highlight' && !own(p) ? p.word : render(p))).join(' '))
                }
            }),
            fuzz(),
        )
    })
})

describe('the kind of a Flashcard', () => {
    it('is a Cloze for each Highlight whatever is nested under it, which each Cloze shows as extra information; a question and answer only with no Highlight', () => {
        fc.assert(
            fc.property(fc.array(pieceArb, { minLength: 1, maxLength: 8 }), answerArb, (pieces, answer) => {
                const flashcards = scanFlashcards(sourcesOf('Garden', withAnswer(`- ${pieces.map(render).join(' ')} [[Flashcard]]`, answer)), options)
                const highlighted = pieces.some((p) => p.kind === 'highlight')
                const blocks = answer.map(([words], index) => ({ text: words.join(' '), depth: index === 0 ? 1 : answer[index][1] }))
                if (highlighted) {
                    expect(flashcards.every((f) => f.kind === 'cloze')).toBe(true)
                    for (const cloze of flashcards) expect(cloze.answer).toEqual(blocks)
                } else {
                    expect(flashcards.map((f) => f.kind)).toEqual([answer.length > 0 ? 'answer' : 'unfinished'])
                }
            }),
            fuzz(),
        )
    })
})
