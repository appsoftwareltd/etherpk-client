import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { cleanStyle, INLINE_HTML_PROPERTIES, inlineHtmlInSource, INLINE_HTML_TAGS, parseInlineTag, printInlineTag, withoutInlineHtml } from './inline-html'

/**
 * [[Inline HTML]] over any text: a style kept holds only the properties allowed, never a call to
 * load anything nor a negative length, and reads back as itself; a tag written back reads back as
 * itself; the elements found nest or stand apart, never overlap; and what search reads has the
 * document's lines, with no tag of an element drawn left in it.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

const property = fc.oneof(fc.constantFrom(...INLINE_HTML_PROPERTIES), fc.constantFrom('position', 'display', 'transform', 'inset', 'behavior', 'content', 'top', 'z-index'))
const value = fc.oneof(
    fc.constantFrom('red', '#c00', 'rgb(1, 2, 3)', '1px solid black', '5px 8px', "'Comic Sans MS', serif", 'bold', 'fixed', '0', '2em', '3000px', '90em', '10vh', '1px 900px'),
    fc.tuple(fc.integer({ min: 0, max: 5000 }), fc.constantFrom('px', 'em', 'rem', 'pt', '%', 'vh', '')).map(([n, unit]) => `${n}${unit}`),
    fc.constantFrom('url(x.png)', '-4px', 'expression(1)', 'red !important', 'calc(100% - -3px)', '"open', 'image-set("a.png" 1x)', 'r\\65 d', 'var(--x)', '1px/2px'),
    fc.string({ maxLength: 12 }),
)
const declarations = fc.array(fc.tuple(property, value), { maxLength: 5 }).map((pairs) => pairs.map(([p, v]) => `${p}: ${v}`).join('; '))

const tagName = fc.oneof(fc.constantFrom(...INLINE_HTML_TAGS), fc.constantFrom('div', 'script', 'abbr', 'a', 'img'))

/** A run of text holding tags, words, marks and code, as a person might write it. */
const source = fc
    .array(
        fc.oneof(
            fc.constantFrom('a', 'b c', ' ', '**', '`', '\n', '- ', '[[Garden]]', '<', '>', '/'),
            tagName.map((name) => `<${name}>`),
            tagName.map((name) => `</${name}>`),
            fc.tuple(tagName, declarations).map(([name, style]) => `<${name} style="${style.replace(/"/g, "'")}">`),
            fc.constant('<br>'),
        ),
        { maxLength: 14 },
    )
    .map((parts) => parts.join(''))

describe('Inline HTML, over any style and any text', () => {
    it('a kept style holds only allowed properties, loads nothing, pulls nothing over its neighbours, and reads back as itself', () => {
        fc.assert(
            fc.property(declarations, (raw) => {
                const kept = cleanStyle(raw)
                expect(cleanStyle(kept)).toBe(kept)
                if (kept === '') return
                for (const declaration of kept.split('; ')) {
                    const [name, ...rest] = declaration.split(':')
                    expect(INLINE_HTML_PROPERTIES.has(name)).toBe(true)
                    const kept = rest.join(':')
                    expect(kept).not.toMatch(/url|image-set|expression|var\(|[\\;<>&!@/*]/i)
                    expect(kept).not.toMatch(/(^|[\s(,+])-\s*[\d.]/)
                    // No length past the largest bound, a font size's 48px or 3em.
                    for (const length of kept.replace(/[a-z-]+\([^)]*\)/gi, ' ').matchAll(/(?<![#a-z\d.-])(\d*\.?\d+)(px|em|rem|pt)\b/gi)) {
                        expect(Number(length[1])).toBeLessThanOrEqual(length[2] === 'px' ? 48 : length[2] === 'pt' ? 36 : 3)
                    }
                    expect(kept).not.toMatch(/\d(vh|vw|vmin|vmax|cm|mm|in)\b/i)
                }
            }),
            fuzz(500),
        )
    })

    it('a tag written back reads back as itself', () => {
        fc.assert(
            fc.property(fc.constantFrom(...INLINE_HTML_TAGS), declarations, (name, raw) => {
                const tag = parseInlineTag(`<${name} style="${raw.replace(/"/g, "'")}">`)
                if (!tag) return
                expect(parseInlineTag(printInlineTag(tag).replace(/&quot;/g, "'"))?.style.replace(/"/g, "'")).toBe(tag.style.replace(/"/g, "'"))
            }),
            fuzz(500),
        )
    })

    it('the elements found nest or stand apart, each opens before it closes, and both its tags name it', () => {
        fc.assert(
            fc.property(source, (text) => {
                const elements = inlineHtmlInSource(text)
                const spans = elements.map((e) => ({ from: e.open.from, to: e.close ? e.close.to : e.open.to }))
                for (const e of elements) {
                    // An element's tags both name it.
                    expect(text.slice(e.open.from, e.open.to).toLowerCase()).toMatch(new RegExp(`^<${e.name}[\\s/>]`))
                    if (!e.close) continue
                    expect(e.open.to).toBeLessThanOrEqual(e.close.from)
                    expect(text.slice(e.close.from, e.close.to).toLowerCase()).toMatch(new RegExp(`^</${e.name}\\s*>$`))
                }
                for (const a of spans) {
                    for (const b of spans) {
                        if (a === b) continue
                        const apart = a.to <= b.from || b.to <= a.from
                        const nested = (a.from <= b.from && b.to <= a.to) || (b.from <= a.from && a.to <= b.to)
                        expect(apart || nested).toBe(true)
                    }
                }
            }),
            fuzz(500),
        )
    })

    it('what search reads keeps the lines, and holds no element left to draw', () => {
        fc.assert(
            fc.property(source, (text) => {
                const read = withoutInlineHtml(text)
                expect(read.split('\n').length).toBe(text.split('\n').length)
                expect(inlineHtmlInSource(read)).toEqual([])
                if (!text.includes('<')) expect(read).toBe(text)
            }),
            fuzz(500),
        )
    })
})
