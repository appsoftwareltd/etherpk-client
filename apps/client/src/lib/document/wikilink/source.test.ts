import { describe, expect, it } from 'vitest'

import { wikilinkOccurrencesInSource, wikilinkSegmentsInSource } from './source'

describe('wikilinkSegmentsInSource', () => {
    it('parses links across lines with absolute offsets, suppressing code', () => {
        const src = [
            'first [[Alpha]] line', // 0: prose link
            '`[[Inline]]` and [[Beta]]', // 1: Inline suppressed, Beta survives
            '```', // 2: fence open
            '[[Fenced]]', // 3: suppressed
            '```', // 4: fence close
            'last [[Gamma]]', // 5: prose link
        ].join('\n')

        const segs = wikilinkSegmentsInSource(src)
        const concepts = [...new Set(segs.map((s) => s.wikilink.concept))]
        expect(concepts).toEqual(['Alpha', 'Beta', 'Gamma'])

        const alpha = segs.find((s) => s.wikilink.concept === 'Alpha')!
        expect(src.slice(alpha.start, alpha.end)).toBe('[[Alpha]]')
        const gamma = segs.find((s) => s.wikilink.concept === 'Gamma')!
        expect(src.slice(gamma.start, gamma.end)).toBe('[[Gamma]]')
    })

    it('returns nested segments in absolute order', () => {
        const src = 'x [[[[Physics]] Quantum Mechanics]] y'
        const segs = wikilinkSegmentsInSource(src)
        expect(segs.map((s) => s.wikilink.concept)).toEqual([
            '[[Physics]] Quantum Mechanics',
            'Physics',
            '[[Physics]] Quantum Mechanics',
        ])
        // The inner segment's slice is the scope link.
        expect(src.slice(segs[1].start, segs[1].end)).toBe('[[Physics]]')
    })

    it('is empty for a document with no links', () => {
        expect(wikilinkSegmentsInSource('# Title\n\nplain text')).toEqual([])
    })
})

// Maths is opaque, as code is (EtherPK Format version 4): a wikilink written inside inline maths is
// part of the formula, not a link. A link the maths only cuts into, which the scan can read when a
// `$` sits inside a link's name, is still a link.
describe('a wikilink inside inline maths', () => {
    it('is not a link, in the segments or the occurrences', () => {
        const src = ['the sum $[[Garden]] + 2$ and [[Kitchen]]', '- $x = [[[[Garden]] Tools]]$'].join('\n')
        expect(wikilinkSegmentsInSource(src).map((s) => s.wikilink.concept)).toEqual(['Kitchen'])
        expect(wikilinkOccurrencesInSource(src).map((o) => o.concept)).toEqual(['Kitchen'])
    })

    it('is a link where the dollars are prices or touch each other, which open no maths', () => {
        const src = 'costs $5 at [[Garden]] and $10, or $$[[Kitchen]]$$'
        expect(wikilinkOccurrencesInSource(src).map((o) => o.concept)).toEqual(['Garden', 'Kitchen'])
    })

    it('is a link when the maths only cuts into it', () => {
        const src = 'see [[Price$a]] and [[Cost$b]] here'
        expect(wikilinkOccurrencesInSource(src).map((o) => o.concept)).toEqual(['Price$a', 'Cost$b'])
    })

    it('stays a link inside inline code, where a dollar opens nothing', () => {
        expect(wikilinkOccurrencesInSource('`$` then [[Garden]] then `$`').map((o) => o.concept)).toEqual(['Garden'])
    })
})

