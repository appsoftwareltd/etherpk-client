import { describe, expect, it } from 'vitest'

import { readScope, scopeTitle, WHOLE_GRAPH, type ReviewScope } from './scope'

describe('a Review scope kept on the device', () => {
    it('comes back as it was kept', () => {
        const scopes: ReviewScope[] = [WHOLE_GRAPH, { kind: 'concept', key: 'herbs', name: 'Herbs' }]
        for (const scope of scopes) expect(readScope(JSON.parse(JSON.stringify(scope)))).toEqual(scope)
    })

    it('never brings back a chosen bullet, whose Flashcards may be gone by then', () => {
        expect(readScope({ kind: 'chosen', ids: ['first', 'second'], name: 'Beans need warm soil', asked: 1_796_640_000_000 })).toBeNull()
    })

    it('reads anything else as no scope', () => {
        for (const value of [null, 'graph', { kind: 'concept', key: '' }, { kind: 'chosen', ids: [] }, { kind: 'document', document: 'Garden' }]) {
            expect(readScope(value)).toBeNull()
        }
    })
})

describe('naming scopes', () => {
    it("titles a concept by its name and a chosen bullet by its Question's words", () => {
        expect(scopeTitle(WHOLE_GRAPH)).toBe('All Flashcards')
        expect(scopeTitle({ kind: 'concept', key: 'herbs', name: 'Herbs' })).toBe('Herbs')
        expect(scopeTitle({ kind: 'chosen', ids: ['first'], name: 'What do beans climb?' })).toBe('What do beans climb?')
    })
})
