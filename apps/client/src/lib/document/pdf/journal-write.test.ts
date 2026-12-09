import { describe, expect, it } from 'vitest'

import type { DocumentStore } from '../types'
import { journalWriter, pdfAnnotationSnapshot, pdfLinkMarkdown, pdfPageSnapshot, pdfSelectionSnapshot, placeAfterLink, quoteMarkdown } from './journal-write'
import type { PdfAnnotation } from './pdf-state'

const NEEDLE = 'garden-guide.a1b2c3d4.pdf'

const LINK = '[Guide](../assets/garden-guide.a1b2c3d4.pdf)'

/** The text after the new line went in. */
function placed(text: string, near?: number): string | null {
    const placement = placeAfterLink(text, [NEEDLE], 'NEW', near)
    return placement && text.slice(0, placement.at) + placement.insert + text.slice(placement.at)
}

describe('writing a link after an existing reference', () => {
    it('makes a child of the bullet holding the reference', () => {
        expect(placed(`- plans\n  - see ${LINK}\n- after\n`)).toBe(`- plans\n  - see ${LINK}\n    - NEW\n- after\n`)
    })

    it('goes first among the bullet’s children, next to the reference', () => {
        expect(placed(`- see ${LINK}\n  - older\n- after`)).toBe(`- see ${LINK}\n  - NEW\n  - older\n- after`)
    })

    it('goes after the lines of the bullet’s own text', () => {
        expect(placed(`- see ${LINK}\n  more words\n  - older`)).toBe(`- see ${LINK}\n  more words\n  - NEW\n  - older`)
    })

    it('finds the bullet when the reference is on a line of its text', () => {
        expect(placed(`- plans\n  see ${LINK}\n  more words\n- after`)).toBe(`- plans\n  see ${LINK}\n  more words\n  - NEW\n- after`)
    })

    it('makes a plain child of a task, because a checkbox would make a new task', () => {
        expect(placed(`- [ ] read ${LINK}`)).toBe(`- [ ] read ${LINK}\n  - NEW`)
    })

    it('adds a new line after prose', () => {
        expect(placed(`see ${LINK} today\nmore words`)).toBe(`see ${LINK} today\nNEW\nmore words`)
    })

    it('stays inside a quote', () => {
        expect(placed(`> see ${LINK}\n> more words`)).toBe(`> see ${LINK}\n> NEW\n> more words`)
    })

    it('goes below a table rather than between its rows', () => {
        expect(placed(`| a | b |\n| - | - |\n| ${LINK} | c |\n| d | e |\nafter`)).toBe(`| a | b |\n| - | - |\n| ${LINK} | c |\n| d | e |\nNEW\nafter`)
    })

    it('uses the line the person clicked, when it still holds the reference', () => {
        expect(placed(`- first ${LINK}\n- second ${LINK}`, 2)).toBe(`- first ${LINK}\n- second ${LINK}\n  - NEW`)
    })

    it('falls back to the first reference when that line has moved', () => {
        expect(placed(`- other\n- first ${LINK}`, 1)).toBe(`- other\n- first ${LINK}\n  - NEW`)
    })

    it('leaves a reference in a code block alone', () => {
        expect(placed(`\`\`\`\n${LINK}\n\`\`\`\n- see ${LINK}`)).toBe(`\`\`\`\n${LINK}\n\`\`\`\n- see ${LINK}\n  - NEW`)
    })

    it('keeps clear of a code block in the bullet, with a blank or a bullet-like line in it', () => {
        expect(placed(`- see ${LINK}\n  \`\`\`\n  a\n\n  b\n  \`\`\`\n- after`)).toBe(`- see ${LINK}\n  \`\`\`\n  a\n\n  b\n  \`\`\`\n  - NEW\n- after`)
        expect(placed(`- see ${LINK}\n  \`\`\`\n  - item\n  \`\`\`\n- after`)).toBe(`- see ${LINK}\n  \`\`\`\n  - item\n  \`\`\`\n  - NEW\n- after`)
    })

    it('keeps clear of a bullet that opens a code block', () => {
        expect(placed(`- \`\`\`\n  - item\n  \`\`\`\n  see ${LINK}`)).toBe(`- \`\`\`\n  - item\n  \`\`\`\n  see ${LINK}\n  - NEW`)
    })

    it('finds the bullet past a blank line in its code block', () => {
        expect(placed(`- bullet\n  \`\`\`\n  a\n\n  b\n  \`\`\`\n  see ${LINK}\n  - child`)).toBe(`- bullet\n  \`\`\`\n  a\n\n  b\n  \`\`\`\n  see ${LINK}\n  - NEW\n  - child`)
    })

    it('takes the indent of the children already there, so none changes parent', () => {
        expect(placed(`- see ${LINK}\n    - older`)).toBe(`- see ${LINK}\n    - NEW\n    - older`)
    })

    it('treats a line under a heading or prose as prose, not as part of the bullet above', () => {
        expect(placed(`- a\n# Heading\n  see ${LINK}`)).toBe(`- a\n# Heading\n  see ${LINK}\n  NEW`)
        expect(placed(`- a\nprose\n  see ${LINK}`)).toBe(`- a\nprose\n  see ${LINK}\n  NEW`)
    })

    it('goes below a table in a quote, rather than between its rows', () => {
        expect(placed(`> | a |\n> | - |\n> | ${LINK} |\n> | d |`)).toBe(`> | a |\n> | - |\n> | ${LINK} |\n> | d |\n> NEW`)
    })

    it('reads the file name in inline code, or a link in it, as no reference', () => {
        expect(placed(`- see \`${NEEDLE}\`\n- ${LINK}`)).toBe(`- see \`${NEEDLE}\`\n- ${LINK}\n  - NEW`)
        expect(placed(`- see \`${LINK}\`\n- ${LINK}`)).toBe(`- see \`${LINK}\`\n- ${LINK}\n  - NEW`)
    })

    it('finds a reference whose label runs over a soft line break', () => {
        expect(placed('- [Garden\n  guide](../assets/garden-guide.a1b2c3d4.pdf)\n- after')).toBe('- [Garden\n  guide](../assets/garden-guide.a1b2c3d4.pdf)\n  - NEW\n- after')
    })

    it('leaves frontmatter alone', () => {
        expect(placed(`---\ncover: "${LINK}"\n---\n- see ${LINK}`)).toBe(`---\ncover: "${LINK}"\n---\n- see ${LINK}\n  - NEW`)
    })

    it('answers null when the link has gone', () => {
        expect(placed('- nothing here')).toBeNull()
    })
})

describe('markdown for a PDF', () => {
    it('links a page', () => {
        expect(pdfLinkMarkdown('Garden Guide', '../assets/g.pdf', 12)).toBe('[Garden Guide](../assets/g.pdf#page=12)')
    })

    it('keeps brackets out of a label, which would end the link', () => {
        expect(pdfLinkMarkdown('Garden [draft]', '../assets/g.pdf')).toBe('[Garden draft](../assets/g.pdf)')
    })

    it('quotes a passage with a link to its page', () => {
        expect(quoteMarkdown('water  the\nbeans', 'Guide', '../assets/g.pdf', 3)).toBe('- water the beans [Guide p.3](../assets/g.pdf#page=3)\n')
    })

    it('writes the link alone for a drawing, which has no words', () => {
        expect(quoteMarkdown('', 'Guide', '../assets/g.pdf', 3)).toBe('- [Guide p.3](../assets/g.pdf#page=3)\n')
    })
})

describe('a PDF annotation as an extension is told of it', () => {
    const base = { id: 'a1', page: 3, colour: '#fde047', createdAt: 1, updatedAt: 1 }
    const REF = '../assets/garden-guide.a1b2c3d4.pdf'
    /** What Copy to journal writes for the annotation, without its "- " and line break. */
    const copied = (annotation: PdfAnnotation, words: string) => quoteMarkdown(words, 'Garden Guide', REF, annotation.page).slice(2, -1)

    it('gives a highlight its words, and the line Copy to journal writes for it', () => {
        const highlight: PdfAnnotation = { ...base, kind: 'highlight', quads: [], text: 'water  the\nbeans' }
        expect(pdfAnnotationSnapshot(highlight, 'Garden Guide', REF)).toEqual({
            kind: 'pdf',
            subject: 'annotation',
            quote: 'water the beans',
            note: null,
            file: 'Garden Guide',
            line: `water the beans [Garden Guide p.3](${REF}#page=3)`,
            // The link alone, for an action that writes words of its own before it, and where it leads.
            link: `[Garden Guide p.3](${REF}#page=3)`,
            page: 3,
            chapter: null,
        })
        expect(pdfAnnotationSnapshot(highlight, 'Garden Guide', REF).line).toBe(copied(highlight, 'water  the\nbeans'))
    })

    it("gives a note typed on the page as the note, with no highlighted words, and Copy to journal's line for it", () => {
        const note: PdfAnnotation = { ...base, kind: 'note', x: 0, y: 0, fontSize: 12, text: 'sow in\nMarch' }
        const told = pdfAnnotationSnapshot(note, 'Garden Guide', REF)
        expect([told.quote, told.note]).toEqual(['', 'sow in March'])
        expect(told.line).toBe(copied(note, 'sow in\nMarch'))
    })

    it('gives a drawing no words and no note, and the link alone as its line', () => {
        const stroke: PdfAnnotation = { ...base, kind: 'stroke', tool: 'pen', width: 2, points: [0, 0, 1, 1] }
        expect(pdfAnnotationSnapshot(stroke, 'Garden Guide', REF)).toMatchObject({ quote: '', note: null, line: `[Garden Guide p.3](${REF}#page=3)` })
    })

    it('gives a highlight from a protected PDF, whose words cannot be read, an empty quote', () => {
        const highlight: PdfAnnotation = { ...base, kind: 'highlight', quads: [] }
        expect(pdfAnnotationSnapshot(highlight, 'Garden Guide', REF)).toMatchObject({ quote: '', line: `[Garden Guide p.3](${REF}#page=3)` })
    })
})

describe('selected words as an extension is asked about them', () => {
    it('is what an action is told of the highlight the words would make', () => {
        const made: PdfAnnotation = { id: 'h', kind: 'highlight', page: 3, colour: '#ffee00', createdAt: 1, updatedAt: 1, quads: [0, 0, 1, 0, 0, 1, 1, 1], text: 'water the beans' }
        expect(pdfSelectionSnapshot('water  the\nbeans', 3, 'Garden Guide', '../assets/garden-guide.pdf')).toEqual(pdfAnnotationSnapshot(made, 'Garden Guide', '../assets/garden-guide.pdf'))
    })
})

describe('a writer for today\'s journal, for words written after a question', () => {
    /** A graph's store that keeps the entries created in it. */
    function graph() {
        const entries = new Map<string, string>()
        const store = { createPage: async () => {}, createJournal: async (day: string, text: string) => void entries.set(day, text) } as unknown as DocumentStore
        return { store, entries }
    }

    it('writes into the graph that was open when the question was asked, not the one open when it was answered', async () => {
        const asked = graph()
        const later = graph()
        let open = asked.store
        const writer = journalWriter(() => open, () => '2026-03-04')
        open = later.store
        await writer.write('- water the beans\n')
        expect([...asked.entries]).toEqual([['2026-03-04', '- water the beans\n']])
        expect(later.entries.size).toBe(0)
    })

    it('writes into the entry of the day the words are written, and names that day', async () => {
        const { store, entries } = graph()
        let today = '2026-03-04'
        const writer = journalWriter(() => store, () => today)
        expect(writer.day()).toBeNull()
        // The question was left open past midnight.
        today = '2026-03-05'
        await writer.write('- water the beans\n')
        expect([...entries.keys()]).toEqual(['2026-03-05'])
        expect(writer.day()).toBe('2026-03-05')
    })

    it('writes under the Block linking a concept when the words name one, starting the Block when the entry has none', async () => {
        const { store, entries } = graph()
        const writer = journalWriter(() => store, () => '2026-03-04')
        await writer.write('- when to water? [[Flashcard]]\n  - at dawn\n', 'Garden')
        expect(entries.get('2026-03-04')).toBe('- [[Garden]]\n  - when to water? [[Flashcard]]\n    - at dawn\n')
    })

    it('fails the write, not the question, when no graph was open to write to', async () => {
        const writer = journalWriter(() => {
            throw new Error('No active document store.')
        }, () => '2026-03-04')
        await expect(writer.write('- water the beans\n')).rejects.toThrow('No active document store.')
        expect(writer.day()).toBeNull()
    })
})

describe('the page in view as an extension is told of it', () => {
    const REF = '../assets/garden-guide.a1b2c3d4.pdf'

    it('has no words and no note, and the link to the page as its line', () => {
        expect(pdfPageSnapshot(14, 'Garden Guide', REF)).toEqual({
            kind: 'pdf',
            subject: 'page',
            quote: '',
            note: null,
            file: 'Garden Guide',
            line: `[Garden Guide p.14](${REF}#page=14)`,
            link: `[Garden Guide p.14](${REF}#page=14)`,
            page: 14,
            chapter: null,
        })
    })

    it('links as Copy to journal links a highlight on that page', () => {
        const highlight: PdfAnnotation = { id: 'a1', page: 14, colour: '#fde047', createdAt: 1, updatedAt: 1, kind: 'highlight', quads: [], text: 'water the beans' }
        expect(pdfPageSnapshot(14, 'Garden Guide', REF).link).toBe(pdfAnnotationSnapshot(highlight, 'Garden Guide', REF).link)
        expect(pdfSelectionSnapshot('water the beans', 14, 'Garden Guide', REF)).toMatchObject({ subject: 'annotation', page: 14, link: `[Garden Guide p.14](${REF}#page=14)` })
    })
})
