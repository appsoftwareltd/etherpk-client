import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { documentsLinkPhrase } from './rename-impact'

/**
 * For any count of linking documents, the rename dialog's phrase names the count and agrees in
 * number: "1 document links", and "documents link" for every other count.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.RENAME_FUZZ_SEED
    return { numRuns: Number(process.env.RENAME_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

describe('documentsLinkPhrase, over any count', () => {
    it('names the count, and noun and verb agree with it', () => {
        fc.assert(
            // Zero, one and two are where the wording turns, which a draw from a wide range rarely reaches.
            fc.property(fc.oneof(fc.constantFrom(0, 1, 2), fc.nat({ max: 100_000 })), (count) => {
                const phrase = documentsLinkPhrase(count)
                expect(phrase.startsWith(`${count} `)).toBe(true)
                const [, noun, verb] = phrase.split(' ')
                if (count === 1) expect([noun, verb]).toEqual(['document', 'links'])
                else expect([noun, verb]).toEqual(['documents', 'link'])
            }),
            fuzz(300),
        )
    })
})
