import { describe, expect, it } from 'vitest'

import { documentsLinkPhrase } from './rename-impact'

describe('documentsLinkPhrase', () => {
    it('agrees the verb with one document, for a Pageless Concept as for a page', () => {
        expect(documentsLinkPhrase(1)).toBe('1 document links')
    })

    it('says documents link for none or several', () => {
        expect(documentsLinkPhrase(2)).toBe('2 documents link')
        expect(documentsLinkPhrase(12)).toBe('12 documents link')
    })
})
