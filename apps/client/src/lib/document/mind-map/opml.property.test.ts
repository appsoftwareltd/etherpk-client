/**
 * OPML and back (the Mind Maps plan, phase 8): an outline written as OPML and read again is the same
 * outline, whatever its words hold.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fromOpml, toOpml } from './opml'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261211 : Number(seed) }
}

/** Words as a person writes them in a Node: letters, markdown and the characters XML takes for its own. */
const wordsArb = fc
    .array(fc.constantFrom('Beans', 'sown in', '[[May]]', '**bold**', 'a < b', 'salt & pepper', '"quoted"', "it's", '[ ]', 'x > y', '&amp;', '#P2', 'café', '日本', '<outline>'), { minLength: 1, maxLength: 4 })
    .map((parts) => parts.join(' '))

/** An outline: each bullet at most one deeper than the one before, some with a note under them. */
const outlineArb = fc.array(fc.record({ step: fc.constantFrom(-2, -1, 0, 0, 1), words: wordsArb, note: fc.option(fc.array(fc.constantFrom('a line of note', 'with <tags> & "marks"', 'and more'), { minLength: 1, maxLength: 2 }), { nil: undefined }) }), { minLength: 1, maxLength: 12 }).map((items) => {
    let depth = 0
    const lines: string[] = []
    items.forEach((item, i) => {
        depth = i === 0 ? 0 : Math.max(0, Math.min(depth + 1, depth + item.step))
        lines.push(`${'  '.repeat(depth)}- ${item.words}`)
        for (const row of item.note ?? []) lines.push(`${'  '.repeat(depth)}  ${row}`)
    })
    return `${lines.join('\n')}\n`
})

describe('an outline as OPML', () => {
    it('reads back as the outline it was written from', () => {
        fc.assert(
            fc.property(outlineArb, fc.constantFrom('Garden', 'A & B <plan>'), (outline, title) => {
                const read = fromOpml(toOpml(outline, title))
                expect(read).not.toBeNull()
                expect(read!.title).toBe(title)
                expect(read!.body).toBe(outline)
            }),
            fuzz(500),
        )
    })

    it('leaves a written id and the Mind Map Block out, and the frontmatter', () => {
        const page = ['---', 'mindmap: true', '---', '- Garden', '  - Beans ^b2n6d', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 1, py: 2}', '```', ''].join('\n')
        const opml = toOpml(page, 'Garden')
        expect(opml).not.toContain('b2n6d')
        expect(opml).not.toContain('mindmap')
        expect(fromOpml(opml)!.body).toBe('- Garden\n  - Beans\n')
    })

    it('is a document other tools read: one root, a head with the title, an outline tag for each Node', () => {
        expect(toOpml('- Garden\n  - Beans\n- Shed\n', 'Garden')).toBe(
            ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', '  <head>', '    <title>Garden</title>', '  </head>', '  <body>', '    <outline text="Garden">', '      <outline text="Beans"/>', '    </outline>', '    <outline text="Shed"/>', '  </body>', '</opml>', ''].join('\n'),
        )
    })
})

describe('reading OPML another tool wrote', () => {
    it('takes a title where there is no text, single quotes, character references, and a file cut short', () => {
        const source = `<?xml version="1.0"?><opml version="1.0"><head><title>Plan &amp; notes</title></head><body>
            <outline title='Vegetables' type="link" url="https://example.com">
              <outline text="Beans &#38; peas" _note="sown&#10;in May" />
              <outline text="Caf&#xe9;">`
        expect(fromOpml(source)).toEqual({ title: 'Plan & notes', body: '- Vegetables\n  - Beans & peas\n    sown\n    in May\n  - Café\n', count: 3 })
    })

    it('puts a line break in a bullet’s words on one line', () => {
        expect(fromOpml('<opml><body><outline text="one&#10;  two"/></body></opml>')!.body).toBe('- one two\n')
    })

    it('is nothing for a file that is not OPML', () => {
        expect(fromOpml('<html><body><p>hello</p></body></html>')).toBeNull()
        expect(fromOpml('- Garden')).toBeNull()
    })

    it('an OPML with no outline is an empty outline', () => {
        expect(fromOpml('<opml version="2.0"><head/><body/></opml>')).toEqual({ title: '', body: '', count: 0 })
    })
})
