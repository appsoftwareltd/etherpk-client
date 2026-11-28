import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { INSTALLED_APP_ORIGIN } from '@appsoftwareltd/etherpk-native-bridge'

import { passkeyDomainOf } from '../installed-build'
import { assetLinksResponse } from '#lib/server/asset-links.js'

/**
 * The Android app's passkey domain and the asset links that make it usable. `PASSKEY_FUZZ_RUNS`
 * sets the run count.
 */
const RUNS = Number(process.env.PASSKEY_FUZZ_RUNS ?? 300)
const SEED = 20261128
const OWN = new URL(INSTALLED_APP_ORIGIN).hostname

const label = fc.stringMatching(/^[a-z0-9](?:[a-z0-9-]{0,8}[a-z0-9])?$/)
// The web Client's address has passed the Installed Build's check by now, so the names are valid:
// a top-level label of letters, which no address reads as a number.
const host = fc
    .tuple(fc.array(label, { maxLength: 4 }), fc.stringMatching(/^[a-z]{2,6}$/))
    .map(([labels, top]) => [...labels, top].join('.'))

describe('the passkey domain', () => {
    it('is null or a domain the app\'s own address is, or ends in at a dot, with more than one label', () => {
        fc.assert(
            fc.property(fc.oneof(host, host.map((h) => `${h}.${OWN.split('.').slice(-2).join('.')}`)), (name) => {
                const domain = passkeyDomainOf(`https://${name}`)
                if (domain === null) return
                expect(domain).toBe(name)
                expect(domain.includes('.')).toBe(true)
                expect(OWN === domain || OWN.endsWith(`.${domain}`)).toBe(true)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it("is every domain of more than one label that the app's own address ends in", () => {
        const labels = OWN.split('.')
        for (let start = 0; start <= labels.length - 2; start++) {
            const domain = labels.slice(start).join('.')
            expect(passkeyDomainOf(`https://${domain}/any/path`)).toBe(domain)
        }
    })
})

describe('the asset links', () => {
    it('name each certificate once, as Android writes it, whichever way it was given', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.array(fc.uint8Array({ minLength: 32, maxLength: 32 }), { minLength: 1, maxLength: 3 }),
                fc.array(fc.constantFrom('plain', 'colons', 'lower'), { minLength: 3, maxLength: 3 }),
                async (digests, ways) => {
                    const hex = digests.map((bytes) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()))
                    const written = hex.map((pairs, i) => {
                        const way = ways[i]
                        const text = way === 'plain' ? pairs.join('') : pairs.join(':')
                        return way === 'lower' ? text.toLowerCase() : text
                    })
                    const answer = await assetLinksResponse(written.join(' , ')).json()
                    expect(answer[0].target.sha256_cert_fingerprints).toEqual(hex.map((pairs) => pairs.join(':')))
                },
            ),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
