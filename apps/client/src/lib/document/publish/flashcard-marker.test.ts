import { describe, expect, it } from 'vitest'

import { flashcardMarkerOf, flashcardMarkerRemover, withoutFlashcardMarkers } from './flashcard-marker'
import type { PublishDocument } from './types'

/** The marker as a graph with no other name for Flashcard reads it. */
const plain = flashcardMarkerOf((concept) => concept)
const strip = (body: string) => withoutFlashcardMarkers(body, plain)

const page = (concept: string, text: string, aliases: string[] = []): PublishDocument => ({ concept, kind: 'page', text, aliases })

describe("a Flashcard's marker, taken out of a published body", () => {
    it('leaves a bullet’s first line with no marker and no space where it stood', () => {
        expect(strip('- When do the beans go in? [[Flashcard]]\n  - After the last frost\n')).toBe('- When do the beans go in?\n  - After the last frost\n')
        expect(strip('- [[Flashcard]] When do the beans go in?')).toBe('- When do the beans go in?')
        expect(strip('- When do [[Flashcard]] the beans go in?')).toBe('- When do the beans go in?')
        expect(strip('- When?[[Flashcard]]')).toBe('- When?')
        expect(strip('- Sow the ==peas==[[Flashcard]] early')).toBe('- Sow the ==peas== early')
        expect(strip('  - In any case [[flashCARD]]')).toBe('  - In any case')
        expect(strip('- Twice [[Flashcard]] [[Flashcard]]')).toBe('- Twice')
        expect(strip('- Beside [[Flashcard]][[Garden]]')).toBe('- Beside [[Garden]]')
        expect(strip('- [[Flashcard]]')).toBe('- ')
    })

    it('takes it from a paragraph’s first line too', () => {
        expect(strip('Basil needs ==full sun== [[Flashcard]]\nand warm soil\n')).toBe('Basil needs ==full sun==\nand warm soil\n')
    })

    it('leaves it where it makes no Flashcard: a later line, a heading and a task', () => {
        const body = ['- beds', '  see [[Flashcard]]', '# Herbs [[Flashcard]]', '- [ ] learn the herbs [[Flashcard]]', '', 'first line', 'second [[Flashcard]]', ''].join('\n')
        expect(strip(body)).toBe(body)
    })

    it('leaves it on a heading written inside a bullet, and on a setext heading, as the scan does', () => {
        const body = ['- ## Herbs [[Flashcard]]', '  - basil', '', 'Beans [[Flashcard]]', '=====', ''].join('\n')
        expect(strip(body)).toBe(body)
    })

    // Found by the property test: code was looked for at offsets the lines above had moved.
    it('finds code where it is written after a marker above it has been taken out', () => {
        expect(strip('- [[Flashcard]] When?\n- `[[Flashcard]]`\n- [[Flashcard]] Where?\n')).toBe('- When?\n- `[[Flashcard]]`\n- Where?\n')
    })

    it('leaves it in code, in a fence, and inside another link', () => {
        const body = ['- `[[Flashcard]]` in code', '- [[[[Flashcard]] Notes]]', '- ```text', '  [[Flashcard]]', '  ```', '', '```', '[[Flashcard]]', '```', ''].join('\n')
        expect(strip(body)).toBe(body)
    })

    it('takes a link to another name of the document that answers to Flashcard', () => {
        const names = new Map([['fc', 'Flashcard']])
        const marker = flashcardMarkerOf((concept) => names.get(concept.toLowerCase()) ?? concept)
        expect(withoutFlashcardMarkers('- Which bed gets the peas? [[fc]]\n- Which bed? [[Garden]]', marker)).toBe('- Which bed gets the peas?\n- Which bed? [[Garden]]')
    })
})

describe('the documents of a publish, with the markers taken out', () => {
    it('keeps the frontmatter and changes only the body', () => {
        const garden = page('Garden', '---\ntitle: Garden\npublic: true\n---\n- When do the beans go in? [[Flashcard]]\n')
        const remove = flashcardMarkerRemover([garden])
        expect(remove(garden).text).toBe('---\ntitle: Garden\npublic: true\n---\n- When do the beans go in?\n')
    })

    it('follows the aliases of the Flashcard page, and of a page that answers to Flashcard', () => {
        const short = flashcardMarkerRemover([page('Flashcard', '', ['fc']), page('Garden', '')])
        expect(short(page('Garden', '- Which bed? [[FC]]')).text).toBe('- Which bed?')
        const other = flashcardMarkerRemover([page('Spaced Review', '', ['Flashcard'])])
        expect(other(page('Garden', '- Which bed? [[Spaced Review]]\n- When? [[Flashcard]]')).text).toBe('- Which bed?\n- When?')
    })

    it('hands back a document with nothing to take out as it was, and never touches a protected one', () => {
        const kitchen = page('Kitchen', '- Herbs on the sill [[Garden]]')
        const sealed = page('Sealed', '```etherpk-cipher\nAQQAAAGY [[Flashcard]]\n```\n')
        const remove = flashcardMarkerRemover([kitchen, sealed])
        expect(remove(kitchen)).toBe(kitchen)
        expect(remove(sealed)).toBe(sealed)
    })
})
