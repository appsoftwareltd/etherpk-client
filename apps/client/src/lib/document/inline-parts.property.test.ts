import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { INLINE_PART_SHAPE, type InlinePart, inlineParts, wholeLinkRuns } from './inline-parts'

/**
 * The runs a link is kept whole in (`wholeLinkRuns`), over lines of words, punctuation, marks and
 * links written against each other: drawing the runs draws the line's text as the parts did, every
 * piece of a link is in a box, and no box takes in white space, which is where a row may break.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

const piece = fc.constantFrom('water', 'the', 'beans', ' ', '  ', '(', ')', ',', '"', '/', '[[Garden]]', '[[Kitchen Garden]]', '[[[[Garden]] Notes]]', '~~', '**', '`code`', '<br>')
const line = fc.array(piece, { minLength: 1, maxLength: 14 }).map((pieces) => pieces.join(''))

const textOf = (part: InlinePart): string => ('text' in part ? part.text : part.kind === 'break' ? '\n' : '')

describe('the runs a link is kept whole in, over any line', () => {
    it('draw the line’s text as its parts do, keep every link in a box, and take in no white space', () => {
        fc.assert(
            fc.property(line, (text) => {
                const parts = inlineParts(text)
                const runs = wholeLinkRuns(parts, INLINE_PART_SHAPE)
                const drawn = runs.flatMap((run) => (run.whole ? run.parts.map(({ part }) => part) : [run.part]))
                expect(drawn.map(textOf).join('')).toBe(parts.map(textOf).join(''))
                for (const run of runs) {
                    if (run.whole) {
                        expect(run.parts.some(({ part }) => part.kind === 'wikilink')).toBe(true)
                        for (const { part } of run.parts) if (part.kind === 'text' || part.kind === 'break') expect(textOf(part)).not.toMatch(/\s/)
                    } else {
                        expect(run.part.kind).not.toBe('wikilink')
                    }
                }
                // Two boxes never touch: what lies between them is white space.
                runs.forEach((run, i) => {
                    if (run.whole && runs[i + 1]?.whole) throw new Error(`two boxes touch in ${JSON.stringify(text)}`)
                })
                // Each run's index is its part's own, in order.
                const indexes = runs.flatMap((run) => (run.whole ? run.parts.map(({ index }) => index) : [run.index]))
                expect(indexes).toEqual([...indexes].sort((a, b) => a - b))
            }),
            fuzz(500),
        )
    })
})
