import { describe, expect, it } from 'vitest'

import { ebookHighlightLabel, ebookHighlightSnapshot, ebookLinkMarkdown, ebookPlaceSnapshot, ebookQuoteMarkdown, cfiFromReference, requestEbookPlace, requestedEbookPlace } from './ebook-links'
import type { EbookHighlight } from './ebook-state'

const CFI = 'epubcfi(/6/4!/4/2,/1:0,/1:5)'
const REF = '../assets/garden-notes.1a2b3c4d.epub'

describe('links to a place in an EBook', () => {
    it('reads back the place it wrote', () => {
        const link = ebookLinkMarkdown('Garden Notes, Beans', REF, CFI)
        const target = /\]\((.*)\)$/.exec(link)?.[1] ?? ''
        expect(cfiFromReference(target)).toBe(CFI)
    })

    it('writes a link with no bare bracket for markdown to trip on', () => {
        const link = ebookLinkMarkdown('[Garden] Notes', REF, CFI)
        expect(link).toMatch(/^\[Garden Notes\]\(/)
        expect(link.slice(link.indexOf('](') + 2, -1)).not.toMatch(/[()!]/)
    })

    it('refuses anything that is not a place in an EBook', () => {
        expect(cfiFromReference(`${REF}#page=4`)).toBeNull()
        expect(cfiFromReference(REF)).toBeNull()
        expect(cfiFromReference(`${REF}#cfi=javascript%3Aalert(1)`)).toBeNull()
        expect(cfiFromReference(`${REF}#cfi=%E0%A4%A`)).toBeNull()
    })

    it('quotes a passage with a link back, and a note beneath it', () => {
        const quote = ebookQuoteMarkdown('water  the\nbeans', 'do this first', 'Garden Notes', REF, CFI)
        expect(quote.startsWith('- water the beans [Garden Notes](')).toBe(true)
        expect(quote.endsWith('\n  - do this first\n')).toBe(true)
    })

    it('never lets words from an EBook load an image when the page is opened', () => {
        const quote = ebookQuoteMarkdown('see ![a](https://example.com/x.png) here', undefined, 'Garden Notes', REF, CFI)
        expect(quote).not.toContain('![')
        expect(quote).toContain('! [a]')
    })

    it('answers a request once', () => {
        requestEbookPlace('garden.epub', CFI)
        expect(requestedEbookPlace('garden.epub')).toBe(CFI)
        expect(requestedEbookPlace('garden.epub')).toBeNull()
    })
})

describe('an EBook highlight as an extension is told of it', () => {
    const highlight: EbookHighlight = { id: 'h1', cfi: CFI, colour: '#fde047', text: 'water  the\nbeans', note: 'do this\nfirst', chapter: 'Beans', fraction: 0.2, createdAt: 1, updatedAt: 1 }

    it("names the link as Copy to journal does: the EBook, then the highlight's chapter", () => {
        expect(ebookHighlightLabel('Garden Notes', 'Beans')).toBe('Garden Notes, Beans')
        expect(ebookHighlightLabel('Garden Notes', undefined)).toBe('Garden Notes')
    })

    it('gives the words, the note and the line Copy to journal writes for it', () => {
        const told = ebookHighlightSnapshot(highlight, 'Garden Notes', REF)
        const copied = ebookQuoteMarkdown(highlight.text, highlight.note, ebookHighlightLabel('Garden Notes', 'Beans'), REF, CFI)
        expect(told).toMatchObject({ kind: 'ebook', quote: 'water the beans', note: 'do this first', file: 'Garden Notes' })
        // The first bullet, without its "- ": the note is the bullet under it, and is the snapshot's own.
        expect(told.line).toBe(copied.split('\n')[0].slice(2))
        // The link alone, and the chapter it is in, for an action that writes words of its own before the link.
        expect(told).toMatchObject({ subject: 'annotation', link: ebookLinkMarkdown('Garden Notes, Beans', REF, CFI), chapter: 'Beans', page: null })
        expect(told.line).toBe(`water the beans ${told.link}`)
    })

    it('gives the place in view no words, the link to it as its line, and its chapter when the EBook names one', () => {
        expect(ebookPlaceSnapshot({ cfi: CFI, chapter: 'Beans' }, 'Garden Notes', REF)).toEqual({
            kind: 'ebook',
            subject: 'page',
            quote: '',
            note: null,
            file: 'Garden Notes',
            line: ebookLinkMarkdown('Garden Notes, Beans', REF, CFI),
            link: ebookLinkMarkdown('Garden Notes, Beans', REF, CFI),
            page: null,
            chapter: 'Beans',
        })
        expect(ebookPlaceSnapshot({ cfi: CFI, chapter: null }, 'Garden Notes', REF)).toMatchObject({ chapter: null, link: ebookLinkMarkdown('Garden Notes', REF, CFI) })
    })

    it('gives a highlight with no note a null note', () => {
        expect(ebookHighlightSnapshot({ ...highlight, note: undefined }, 'Garden Notes', REF).note).toBeNull()
    })

    it('never hands on words from an EBook that would load an image when written into a page', () => {
        const told = ebookHighlightSnapshot({ ...highlight, text: 'see ![a](https://example.com/x.png)', note: undefined }, '![t](https://example.com/t.png)', REF)
        expect(JSON.stringify(told)).not.toContain('![')
    })
})
