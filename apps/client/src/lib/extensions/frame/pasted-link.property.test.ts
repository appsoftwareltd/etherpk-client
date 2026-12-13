import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { declaredLinks, pastedLink } from './pasted-link'

const RUNS = Number(process.env.FRAME_FUZZ_RUNS ?? 500)
const SEED = 20261212

// A few sites and paths, so a pasted link often shares a site, or the start of a path, with a declared one.
const site = fc.constantFrom('clip.example', 'video.example.com', 'clip.example.evil.example', 'example.com')
const segment = fc.constantFrom('watch', 'watching', 'shorts', 'w', '9', 'garden')
const path = fc.array(segment, { maxLength: 3 }).map((segments) => `/${segments.join('/')}`)
const declared = fc.uniqueArray(fc.tuple(site, path), { minLength: 1, maxLength: 4, selector: ([host, at]) => `${host}${at}` })

describe('a paste a fence claims', () => {
    it('is claimed exactly when it is one https link whose site is a declared one and whose path starts as declared', () => {
        fc.assert(
            fc.property(declared, site, path, fc.constantFrom('', '?v=abcDEF12_-3', '#t=3'), fc.constantFrom('https', 'http'), fc.constantFrom('', ' ', '\n'), (entries, host, at, rest, scheme, space) => {
                const links = declaredLinks(entries.map(([declaredHost, declaredPath]) => `https://${declaredHost}${declaredPath}`))
                const link = `${scheme}://${host}${at}${rest}`
                const expected = scheme === 'https' && entries.some(([declaredHost, declaredPath]) => declaredHost === host && at.startsWith(declaredPath))
                expect(pastedLink(`${space}${link}${space}`, links)).toBe(expected ? link : null)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('is never text that holds more than the link', () => {
        fc.assert(
            fc.property(declared, fc.constantFrom('see ', 'x', 'https://clip.example/9 '), (entries, before) => {
                const links = declaredLinks(entries.map(([host, at]) => `https://${host}${at}`))
                const link = `https://${entries[0][0]}${entries[0][1]}`
                expect(pastedLink(`${before} ${link}`, links)).toBeNull()
                expect(pastedLink(`${link}\n${link}`, links)).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
