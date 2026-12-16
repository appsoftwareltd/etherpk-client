import { describe, expect, it } from 'vitest'
import { externalLinkNote, opensAnotherSite } from './external-link'

describe('a link to another site', () => {
    it('says how it opens, as the words a screen reader reads after the link', () => {
        expect(externalLinkNote('browser')).toBe('(opens in your browser)')
        expect(externalLinkNote('new-tab')).toBe('(opens in a new tab)')
        expect(externalLinkNote('same-tab')).toBe('(opens another site)')
    })

    it('is a link to another origin', () => {
        expect(opensAnotherSite('https://sync.example.com/account', 'https://app.example.com/dashboard')).toBe(true)
        expect(opensAnotherSite('http://localhost:5174/account', 'http://localhost:5173/dashboard')).toBe(true)
    })

    it('is not a link on this origin, written whole or relative', () => {
        expect(opensAnotherSite('https://app.example.com/account', 'https://app.example.com/dashboard')).toBe(false)
        expect(opensAnotherSite('/account/tokens', 'https://app.example.com/dashboard')).toBe(false)
        expect(opensAnotherSite('?tab=sync', 'https://app.example.com/dashboard')).toBe(false)
    })

    it('is not a link that cannot be read as an address', () => {
        expect(opensAnotherSite('http://', 'https://app.example.com/dashboard')).toBe(false)
    })
})
