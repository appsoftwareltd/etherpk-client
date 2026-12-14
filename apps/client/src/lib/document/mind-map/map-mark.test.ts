/**
 * The `mindmap: true` mark as a change to one line (ADR 0238): making a page a [[Mind Map]] adds the
 * line, Remove as mind map takes it out, and every other line of the frontmatter reads as it did,
 * whatever style a person or another tool wrote it in.
 */

import { describe, expect, it } from 'vitest'

import type { TextChange } from '../types'
import { markChanges, unmarkChanges } from './map-records'
import { isMindMapText } from './map-picture'

/** `text` with `changes` applied: offsets are of the text as it was. */
function apply(text: string, changes: readonly TextChange[]): string {
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text
}

const marked = (text: string) => apply(text, markChanges(text.split('\n')).changes)
const unmarked = (text: string) => apply(text, unmarkChanges(text.split('\n')))

const BODY = '- Garden\n  - Beans\n- Shed\n'

/** Frontmatter blocks in forms the EtherPK style would write another way, each without the mark. */
const SHAPES: Record<string, string[]> = {
    'a flow list': ['title: Garden', 'tags: [beans, peas]'],
    'a block list at the margin': ['title: Garden', 'tags:', '- beans', '- peas'],
    'quoted strings': ['title: "Garden"', "author: 'Sam Spade'", 'note: "true"'],
    'comments': ['# About the garden', 'title: Garden # the page', 'tags: [beans]', '# the end'],
    'a key order of its own': ['tags: [beans]', 'public: false', 'title: Garden', 'aliases: [Plot]'],
    'blank lines and wide spacing': ['title:   Garden', '', 'tags:    [ beans ,  peas ]'],
    'a flow mapping and a long line': ['place: {bed: 3, row: 2}', `summary: ${'water the beans '.repeat(12).trim()}`],
    'a block scalar last': ['title: Garden', 'summary: |', '  water the beans', '  then the peas'],
    'an empty list on a key EtherPK reads': ['title: Garden', 'publications: []'],
}

describe('marking a page as a Mind Map', () => {
    for (const [name, block] of Object.entries(SHAPES)) {
        it(`adds the mark as the block's last line and leaves ${name} as written`, () => {
            const text = ['---', ...block, '---', BODY].join('\n')
            expect(marked(text)).toBe(['---', ...block, 'mindmap: true', '---', BODY].join('\n'))
            expect(markChanges(text.split('\n')).shift).toBe(1)
        })
    }

    it('starts a block on a page that has none', () => {
        expect(marked(BODY)).toBe(`---\nmindmap: true\n---\n${BODY}`)
        expect(markChanges(BODY.split('\n')).shift).toBe(3)
    })

    it('changes nothing on a page that has the mark', () => {
        expect(markChanges(['---', 'tags: [beans]', 'mindmap: true', '---', '- Garden'])).toEqual({ changes: [], shift: 0 })
    })

    it('writes the mark over another value on its own line', () => {
        const text = ['---', 'tags: [beans]', 'mindmap: false', 'title: "Garden"', '---', BODY].join('\n')
        expect(marked(text)).toBe(['---', 'tags: [beans]', 'mindmap: true', 'title: "Garden"', '---', BODY].join('\n'))
        expect(markChanges(text.split('\n')).shift).toBe(0)
    })

    it('keeps the line endings of a block written with CRLF', () => {
        const text = '---\r\ntags: [beans]\r\n---\r\n- Garden\r\n'
        expect(marked(text)).toBe('---\r\ntags: [beans]\r\nmindmap: true\r\n---\r\n- Garden\r\n')
    })

    it('leaves a block that does not read as YAML alone', () => {
        const text = ['---', 'tags: [beans', '---', '- Garden'].join('\n')
        expect(markChanges(text.split('\n'))).toEqual({ changes: [], shift: 0 })
    })

    it('still marks a block one more line cannot be added to, written in the EtherPK style', () => {
        const text = ['---', '{tags: [beans]}', '---', '- Garden'].join('\n')
        expect(marked(text)).toBe(['---', 'tags:', '  - beans', 'mindmap: true', '---', '- Garden'].join('\n'))
    })
})

describe('taking the mark off a page', () => {
    for (const [name, block] of Object.entries(SHAPES)) {
        it(`takes the mark's line alone and leaves ${name} as written`, () => {
            for (const at of [0, 1, block.length]) {
                // A block scalar's lines are one value: the mark is not written inside it.
                if (block[at - 1]?.endsWith('|') || block[at]?.startsWith('  ')) continue
                const with_ = [...block.slice(0, at), 'mindmap: true', ...block.slice(at)]
                expect(unmarked(['---', ...with_, '---', BODY].join('\n'))).toBe(['---', ...block, '---', BODY].join('\n'))
            }
        })
    }

    it('takes a block that held the mark alone', () => {
        expect(unmarked(`---\nmindmap: true\n---\n${BODY}`)).toBe(BODY)
    })

    it('keeps a block that holds a comment beside the mark', () => {
        expect(unmarked(`---\n# About the garden\nmindmap: true\n---\n${BODY}`)).toBe(`---\n# About the garden\n---\n${BODY}`)
    })

    it('takes the mark with a comment written after it on its line', () => {
        expect(unmarked(`---\ntags: [beans]\nmindmap: true # drawn\n---\n${BODY}`)).toBe(`---\ntags: [beans]\n---\n${BODY}`)
    })

    it('keeps the line endings of a block written with CRLF', () => {
        expect(unmarked('---\r\ntags: [beans]\r\nmindmap: true\r\n---\r\n- Garden\r\n')).toBe('---\r\ntags: [beans]\r\n---\r\n- Garden\r\n')
    })

    it('takes a mark whose value runs over more lines, the block then written in the EtherPK style', () => {
        const text = ['---', 'tags: [beans]', 'mindmap:', '  - yes', '---', '- Garden'].join('\n')
        expect(unmarked(text)).toBe(['---', 'tags:', '  - beans', '---', '- Garden'].join('\n'))
    })

    it('changes nothing on a page without the mark', () => {
        expect(unmarkChanges(['---', 'tags: [beans]', '---', '- Garden'])).toEqual([])
    })
})

describe('marking, then taking the mark off', () => {
    for (const [name, block] of Object.entries(SHAPES)) {
        it(`gives back ${name} byte for byte`, () => {
            const text = ['---', ...block, '---', BODY].join('\n')
            expect(unmarked(marked(text))).toBe(text)
        })
    }

    it('gives back a page with no block', () => {
        expect(unmarked(marked(BODY))).toBe(BODY)
    })
})

/**
 * Two devices of a synced graph that each write a page's first record while apart each mark the page,
 * and the merge keeps both marks. The next change of the map on a device that holds both leaves one.
 */
describe('a page that two devices marked at the same moment', () => {
    const TWICE = `---\nmindmap: true\n---\n---\nmindmap: true\n---\n${BODY}`

    it('still reads as a Mind Map where each device started a block: the first block is the page’s', () => {
        expect(isMindMapText(TWICE)).toBe(true)
    })

    it('does not read as one where both wrote the mark into the page’s own block, until the map’s next change takes the second line away', () => {
        // A key written twice is not YAML, so nothing of the block is read: a known limit, which lasts until that change.
        const text = `---\ntags: [beans]\nmindmap: true\nmindmap: true\n---\n${BODY}`
        expect(isMindMapText(text)).toBe(false)
        expect(isMindMapText(marked(text))).toBe(true)
    })

    it('loses the second block, which holds the mark alone, at the map’s next change', () => {
        expect(marked(TWICE)).toBe(`---\nmindmap: true\n---\n${BODY}`)
        expect(markChanges(TWICE.split('\n')).shift).toBe(-3)
    })

    it('loses every block after the first, when three devices marked it', () => {
        const thrice = `---\nmindmap: true\n---\n${TWICE}`
        expect(marked(thrice)).toBe(`---\nmindmap: true\n---\n${BODY}`)
        expect(markChanges(thrice.split('\n')).shift).toBe(-6)
    })

    it('loses the second line of the mark, where both devices wrote it into the page’s own block', () => {
        const text = ['---', 'tags: [beans]', 'mindmap: true', 'mindmap: true', 'title: "Garden"', '---', BODY].join('\n')
        expect(marked(text)).toBe(['---', 'tags: [beans]', 'mindmap: true', 'title: "Garden"', '---', BODY].join('\n'))
        expect(markChanges(text.split('\n')).shift).toBe(-1)
    })

    it('keeps a second block that holds anything else, and one that is not right under the first', () => {
        for (const text of [`---\nmindmap: true\n---\n---\npublic: true\n---\n${BODY}`, `---\nmindmap: true\n---\n\n---\nmindmap: true\n---\n${BODY}`, `---\nmindmap: true\n---\n---\nmindmap: true\n${BODY}`]) {
            expect(markChanges(text.split('\n'))).toEqual({ changes: [], shift: 0 })
        }
    })

    it('is an ordinary page again after Remove as mind map: every mark goes', () => {
        expect(unmarked(TWICE)).toBe(BODY)
        expect(unmarked(['---', 'tags: [beans]', 'mindmap: true', 'mindmap: true', '---', BODY].join('\n'))).toBe(['---', 'tags: [beans]', '---', BODY].join('\n'))
    })
})
