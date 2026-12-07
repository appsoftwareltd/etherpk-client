import { describe, expect, it } from 'vitest'

import { quotedOutlineProps } from './quote-props'

const blocks = [
    { text: 'What do beans need?', depth: 0 },
    { text: 'Sun and [[Water]]', depth: 1.6 },
]

describe("an extension's quote, as the quoted outline draws it", () => {
    it('draws the blocks from the document, with bullets, measuring itself', () => {
        expect(quotedOutlineProps({ document: 'Garden', blocks })).toEqual({
            nodes: [
                { text: 'What do beans need?', depth: 0 },
                { text: 'Sun and [[Water]]', depth: 1 },
            ],
            sourceConcept: 'Garden',
            sourcePanelId: undefined,
            opensBeside: false,
            bullets: true,
            standalone: true,
        })
    })

    it('draws a task with its checkbox, ticked or not', () => {
        const props = quotedOutlineProps({ document: 'Garden', blocks: [{ text: 'Water the beans', depth: 0, done: true }, { text: 'Weed', depth: 0, done: false }, { text: 'Rake', depth: 0 }] })
        expect(props.nodes).toEqual([
            { text: 'Water the beans', depth: 0, done: true },
            { text: 'Weed', depth: 0, done: false },
            { text: 'Rake', depth: 0 },
        ])
    })

    it('opens its links beside the panel it names when asked to', () => {
        const props = quotedOutlineProps({ document: 'Garden', blocks, panelId: 'flashcards.review', opensBeside: true })
        expect([props.sourcePanelId, props.opensBeside]).toEqual(['flashcards.review', true])
    })

    it('refuses to open links beside no panel at all', () => {
        expect(() => quotedOutlineProps({ document: 'Garden', blocks, opensBeside: true })).toThrow(
            'A quote that opens its links beside its tab needs the panelId of that tab.',
        )
    })
})
