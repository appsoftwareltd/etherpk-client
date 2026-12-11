/**
 * Maths is opaque, as code is (EtherPK Format version 4). Over lines made of links, dollars, prices,
 * tags and words, the links the document readers find are exactly the parsed links that no inline
 * maths span contains, so the index, backlinks, a rename and the editor agree on which `[[…]]` is a
 * link, and Free Tags never come from inside a formula.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { freeTagsIn } from '../task-tags'
import { scanInlineMath } from '../view/augmentations/math-inline-core'
import { parseWikilinks } from './parser'
import { wikilinkOccurrencesInSource, wikilinkSegmentsInSource } from './source'

function options(runs = 300): { numRuns: number; seed: number } {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261211 : Number(seed) }
}

const PIECES = ['[[Garden]]', '[[Kitchen]]', '[[Price$a]]', '$', '$x', 'y$', '$5', ' ', ' ', 'and', '+', '#tidy', '#bug', '`', 'x']
const line = fc.array(fc.constantFrom(...PIECES), { maxLength: 14 }).map((parts) => parts.join(''))

/** Whether columns `[from, to)` of `text` lie wholly inside one of its inline maths spans. */
const inMaths = (text: string, from: number, to: number): boolean => scanInlineMath(text).some((span) => span.from < from && to < span.to)

describe('links and Free Tags around inline maths', () => {
    it('are the links no inline maths span contains, in the occurrences and the segments alike', () => {
        fc.assert(
            fc.property(line, (text) => {
                // Lines with a backtick have code spans, which the code rule decides; leave them to the code tests.
                fc.pre(!text.includes('`'))
                const expected = parseWikilinks(text)
                    .filter((link) => !inMaths(text, link.start, link.end + 1))
                    .map((link) => link.concept)
                expect(wikilinkOccurrencesInSource(text).map((occurrence) => occurrence.concept)).toEqual(expected)
                const segments = new Set(wikilinkSegmentsInSource(text).map((segment) => segment.wikilink.concept))
                expect([...segments].sort()).toEqual([...new Set(expected)].sort())
            }),
            options(),
        )
    })

    it('never take a Free Tag from inside a formula', () => {
        fc.assert(
            fc.property(line, (text) => {
                const blanked = scanInlineMath(text).reduce((out, span) => out.slice(0, span.from) + ' '.repeat(span.to - span.from) + out.slice(span.to), text)
                expect(freeTagsIn(text)).toEqual(freeTagsIn(blanked))
            }),
            options(),
        )
    })
})
