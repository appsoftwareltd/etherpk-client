import { describe, expect, it } from 'vitest'

import { PASTED_LINKS_MAX, declaredLinks, pastedLink } from './pasted-link'

// The links a fence of an extension in frames claims when one is pasted alone. Every address is invented.

describe('the links a fence declares it takes when pasted', () => {
    it('are https addresses, each read as an origin and the start of a path', () => {
        expect(declaredLinks(['https://video.example.com/watch', 'https://clip.example/'])).toEqual(['https://video.example.com/watch', 'https://clip.example/'])
        // An origin alone is every address under it.
        expect(declaredLinks(['https://clip.example'])).toEqual(['https://clip.example/'])
    })

    it('may hold a number’s place in the path', () => {
        expect(declaredLinks(['https://clip.example/{digits}', 'https://clip.example/shed/{digits}/video'])).toEqual(['https://clip.example/{digits}', 'https://clip.example/shed/{digits}/video'])
    })

    it.each([
        ['a path that climbs', ['https://clip.example/a/../b']],
        ['a brace that is not a number’s place', ['https://clip.example/{name}']],
        ['a number’s place in the site', ['https://{digits}.example/']],
        ['text that is not a list', 'https://clip.example/'],
        ['another scheme', ['http://clip.example/']],
        ['a name and password', ['https://gardener:beans@clip.example/']],
        ['a query', ['https://clip.example/watch?v=1']],
        ['a fragment', ['https://clip.example/watch#t=3']],
        ['something that is no address', ['clip.example']],
        ['an entry that is not text', [7]],
        ['an empty list', []],
        ['more than the most a fence may name', Array.from({ length: PASTED_LINKS_MAX + 1 }, (_, n) => `https://clip${n}.example/`)],
        ['an address longer than one may be', [`https://clip.example/${'a'.repeat(300)}`]],
    ])('refuses %s', (_case, links) => {
        expect(() => declaredLinks(links)).toThrow(/fromPaste/)
    })
})

describe('a paste a fence claims', () => {
    const links = declaredLinks(['https://video.example.com/watch', 'https://clip.example/'])

    it('is one link under a declared address, given as it was pasted without the space around it', () => {
        expect(pastedLink('https://video.example.com/watch?v=abcDEF12_-3', links)).toBe('https://video.example.com/watch?v=abcDEF12_-3')
        expect(pastedLink('  https://clip.example/9\n', links)).toBe('https://clip.example/9')
    })

    it('takes digits where a number’s place is declared, and no more of that part of the path', () => {
        const numbered = declaredLinks(['https://clip.example/{digits}', 'https://clip.example/shed/{digits}/video'])
        expect(pastedLink('https://clip.example/9', numbered)).toBe('https://clip.example/9')
        expect(pastedLink('https://clip.example/123456/abcdef?h=1#t=3', numbered)).toBe('https://clip.example/123456/abcdef?h=1#t=3')
        expect(pastedLink('https://clip.example/shed/7/video/12', numbered)).toBe('https://clip.example/shed/7/video/12')
        for (const other of ['https://clip.example/about', 'https://clip.example/9lives', 'https://clip.example/', 'https://clip.example/shed/tools/video', 'https://clip.example.evil.example/9']) {
            expect(pastedLink(other, numbered)).toBeNull()
        }
    })

    it.each([
        ['a link elsewhere on a declared site', 'https://video.example.com/channel/garden'],
        ['a site whose name starts with a declared one', 'https://clip.example.evil.example/9'],
        ['another scheme', 'http://clip.example/9'],
        ['a link with a name and password', 'https://gardener@clip.example/9'],
        ['a link among other words', 'see https://clip.example/9'],
        ['two links', 'https://clip.example/9\nhttps://clip.example/10'],
        ['text that is no link', 'water the beans'],
        ['nothing', '   '],
        ['a link longer than a link is', `https://clip.example/${'a'.repeat(3000)}`],
    ])('is not %s', (_case, text) => {
        expect(pastedLink(text, links)).toBeNull()
    })
})
