import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { attributionParts, attributionText, uniqueCredits } from './attribution-text'

/**
 * A basemap's credit read into words and links for the map's credit strip. Credits come from
 * whoever serves the basemap, so the reading is checked over any markup, not only the credits
 * seen so far. Fixed seed; `MAPS_FUZZ_RUNS` and `MAPS_FUZZ_SEED` hunt further.
 */
const options = (runs: number) => {
    const seed = process.env.MAPS_FUZZ_SEED
    return { numRuns: Number(process.env.MAPS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261202 : Number(seed) }
}

/** Markup as credits are written, and as they might be: links with any address, other tags, references, stray signs. */
const fragment = fc.oneof(
    fc.string({ maxLength: 8 }),
    fc.constantFrom(' ', '  ', '\n', '\t', '<', '>', '&', '©', '<!-- note -->', '</a>', '<br/>', '<b>', '</b>', '<span class="x">'),
    fc.constantFrom('&copy;', '&amp;', '&#169;', '&#xA9;', '&nbsp;', '&unknown;', '&#0;'),
    fc
        .tuple(
            fc.constantFrom('"', "'", ''),
            fc.oneof(fc.webUrl(), fc.constantFrom('javascript:alert(1)', '/about', 'mailto:someone@example.com', 'https://example.com/a?x=1&amp;y=2', '')),
        )
        .map(([quote, href]) => `<a class="credit" href=${quote}${href}${quote} target="_blank">`),
    fc.constant('<a>'),
)
const markup = fc.array(fragment, { maxLength: 12 }).map((parts) => parts.join(''))

describe("a credit's words and links", () => {
    it('show the same words as the credit read as plain text', () => {
        fc.assert(
            fc.property(markup, (html) => {
                expect(
                    attributionParts(html)
                        .map((part) => part.text)
                        .join(''),
                ).toBe(attributionText(html))
            }),
            options(1000),
        )
    })

    it('link only to web addresses, and hold no empty run and no two runs a link apart from none', () => {
        fc.assert(
            fc.property(markup, (html) => {
                const parts = attributionParts(html)
                for (const [i, part] of parts.entries()) {
                    expect(part.text).not.toBe('')
                    if (part.href !== undefined) expect(new URL(part.href).protocol).toMatch(/^https?:$/)
                    if (i > 0) expect(parts[i - 1].href).not.toBe(part.href)
                }
            }),
            options(1000),
        )
    })

    it('give back each link a credit was written with, its words and its address', () => {
        const words = fc.stringMatching(/^[A-Za-z0-9©.]+( [A-Za-z0-9©.]+)?$/)
        const link = fc.record({ text: words, href: fc.webUrl().map((url) => new URL(url).href) })
        fc.assert(
            fc.property(fc.array(link, { minLength: 1, maxLength: 4 }), (links) => {
                const html = links.map((l) => `<a href="${l.href.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${l.text}</a>`).join(' ')
                const linked = attributionParts(html).filter((part) => part.href !== undefined)
                expect(linked).toEqual(links.map((l) => ({ text: l.text, href: l.href })))
            }),
            options(500),
        )
    })
})

describe('the credits a map shows', () => {
    const credits = fc.array(fc.oneof(fc.string({ maxLength: 6 }), fc.constantFrom('© A', '© A © B', ' ', '')), { maxLength: 8 })

    it('hold every credit asked for, each once, none inside another', () => {
        fc.assert(
            fc.property(credits, (asked) => {
                const shown = uniqueCredits(asked)
                for (const credit of asked) if (credit.trim() !== '') expect(shown.some((kept) => kept.includes(credit))).toBe(true)
                for (const [i, kept] of shown.entries()) {
                    expect(kept.trim()).not.toBe('')
                    for (const [j, other] of shown.entries()) if (i !== j) expect(other.includes(kept)).toBe(false)
                }
                expect(uniqueCredits(shown)).toEqual(shown)
            }),
            options(1000),
        )
    })
})
