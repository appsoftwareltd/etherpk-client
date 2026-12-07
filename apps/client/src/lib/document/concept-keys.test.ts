import { describe, expect, it } from 'vitest'

import { conceptPageKey } from './concept-keys'

describe('the page a link to a concept opens', () => {
    it("is the concept's own, whatever its casing, when the index knows it as a page", () => {
        expect(conceptPageKey('Flashcard', { kind: 'page' })).toBe('flashcard')
    })

    it("is the alias's page when the index knows the concept as an alias", () => {
        expect(conceptPageKey('FC', { kind: 'alias', canonical: 'Flashcard' })).toBe('flashcard')
    })

    it('is the name alone for a concept the index does not know yet, or knows without a page', () => {
        expect(conceptPageKey('Shed', undefined)).toBe('shed')
        expect(conceptPageKey('Shed', { kind: 'pageless' })).toBe('shed')
    })
})
