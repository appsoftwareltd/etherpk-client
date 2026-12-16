/**
 * Where a sign-in started from the header ends (`signInReturnPath`), over any address on the
 * Client: the home page, which only says what EtherPK is, goes on to the Dashboard, and every other
 * page comes back to itself, query included, so a document someone was about to open is not lost.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `SIGN_IN_FUZZ_SEED=<n>` and optionally `SIGN_IN_FUZZ_RUNS=<n>`.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { currentReturnPath, SIGNED_OUT_PAGES, signInReturnPath } from './sign-in-links'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.SIGN_IN_FUZZ_SEED
    return { numRuns: Number(process.env.SIGN_IN_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const segment = fc.stringMatching(/^[a-z0-9-]{1,12}$/)
const path = fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => `/${parts.join('/')}`)
const query = fc.oneof(fc.constant(''), fc.dictionary(segment, segment, { maxKeys: 3 }).map((entries) => {
    const text = new URLSearchParams(entries).toString()
    return text ? `?${text}` : ''
}))

describe('where a sign-in from the header ends', () => {
    it('comes back to the page it started on, query included, unless it is the home page', () => {
        fc.assert(
            fc.property(path, query, (pathname, search) => {
                const here = new URL(`https://app.example.com${pathname}${search}`)
                const end = signInReturnPath(here)
                if (SIGNED_OUT_PAGES.includes(here.pathname.replace(/\/$/, ''))) expect(end).toBe('/dashboard?managed=connected')
                else expect(end).toBe(currentReturnPath(here))
            }),
            fuzz(500),
        )
    })

    it('ends on the Dashboard from the home page, whatever its query', () => {
        fc.assert(
            fc.property(fc.constantFrom(...SIGNED_OUT_PAGES), query, (pathname, search) => {
                expect(signInReturnPath(new URL(`https://app.example.com${pathname}${search}`))).toBe('/dashboard?managed=connected')
            }),
            fuzz(100),
        )
    })
})
