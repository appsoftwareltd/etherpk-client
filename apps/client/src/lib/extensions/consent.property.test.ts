import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { EXTENSION_PERMISSIONS } from '@appsoftwareltd/etherpk-extension-api'

import { createPersonSettings } from '#lib/person-settings/person-settings.js'

import { type ReleaseAsk, addedBy, agreementOf, consentLines, recordAgreement } from './consent'
import { memoryStorage } from './testing'

const RUNS = Number(process.env.CONSENT_FUZZ_RUNS ?? 500)
const SEED = 20261212

// Hosts drawn from a few names, so two releases often share one, and a wildcard often covers another.
const host = fc.constantFrom('https://a.example.com', 'https://b.example.com', 'https://deep.b.example.com', 'https://*.example.com', 'https://*.b.example.com', 'https://orchard.example', 'https://a.example.com:8443')
const ask: fc.Arbitrary<ReleaseAsk> = fc.record({
    hosts: fc.uniqueArray(host, { maxLength: 5 }),
    permissions: fc.subarray([...EXTENSION_PERMISSIONS]),
})

describe('what a person agreed an extension may do', () => {
    it('covers the release they agreed to, once recorded and read back', () => {
        fc.assert(
            fc.property(ask, (release) => {
                const settings = createPersonSettings(() => memoryStorage())
                recordAgreement(settings, 'orchard', release)
                expect(addedBy(release, agreementOf(settings, 'orchard'))).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('covers every release that asks for a part of it', () => {
        fc.assert(
            fc.property(ask, fc.infiniteStream(fc.boolean()), (agreed, keeps) => {
                const keep = <T>(items: T[]) => items.filter(() => keeps.next().value)
                const part: ReleaseAsk = { hosts: keep(agreed.hosts), permissions: keep(agreed.permissions) }
                expect(addedBy(part, agreed)).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('covers a release once what it adds is agreed to as well, and what it adds is never something already agreed', () => {
        fc.assert(
            fc.property(ask, ask, (agreed, release) => {
                const added = addedBy(release, agreed)
                if (added === null) return
                expect(added.hosts.every((entry) => release.hosts.includes(entry) && !agreed.hosts.includes(entry))).toBe(true)
                expect(added.permissions.every((entry) => release.permissions.includes(entry) && !agreed.permissions.includes(entry))).toBe(true)
                expect(addedBy(release, { hosts: [...agreed.hosts, ...added.hosts], permissions: [...agreed.permissions, ...added.permissions] })).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('never says a release can run Git: every release runs in frames, where the Git Bridge is not paired (ADR 0202)', () => {
        fc.assert(
            fc.property(ask, fc.boolean(), (release, own) => {
                expect(consentLines(release, { own }).some((line) => line.includes('Git'))).toBe(false)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('with nothing recorded, covers only a release that asks for nothing', () => {
        fc.assert(
            fc.property(ask, (release) => {
                const asksNothing = release.hosts.length === 0 && release.permissions.length === 0
                expect(addedBy(release, agreementOf(createPersonSettings(() => memoryStorage()), 'orchard')) === null).toBe(asksNothing)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
