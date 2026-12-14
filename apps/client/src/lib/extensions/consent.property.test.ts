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
    framed: fc.boolean(),
    hosts: fc.uniqueArray(host, { maxLength: 5 }),
    permissions: fc.subarray([...EXTENSION_PERMISSIONS]),
})
const framedAsk = ask.map((made) => ({ ...made, framed: true }))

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
            fc.property(framedAsk, fc.infiniteStream(fc.boolean()), (agreed, keeps) => {
                const keep = <T>(items: T[]) => items.filter(() => keeps.next().value)
                const part: ReleaseAsk = { framed: true, hosts: keep(agreed.hosts), permissions: keep(agreed.permissions) }
                expect(addedBy(part, agreed)).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('covers a release once what it adds is agreed to as well, and what it adds is never something already agreed', () => {
        fc.assert(
            fc.property(framedAsk, framedAsk, (agreed, release) => {
                const added = addedBy(release, agreed)
                if (added === null) return
                expect(added.hosts.every((entry) => release.hosts.includes(entry) && !agreed.hosts.includes(entry))).toBe(true)
                expect(added.permissions.every((entry) => release.permissions.includes(entry) && !agreed.permissions.includes(entry))).toBe(true)
                expect(addedBy(release, { hosts: [...agreed.hosts, ...added.hosts], permissions: [...agreed.permissions, ...added.permissions] })).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('says a release can run Git only when it runs in the page, where the Git Bridge is paired (ADR 0202)', () => {
        fc.assert(
            fc.property(ask, fc.boolean(), (release, own) => {
                const namesGit = consentLines(release, { own }).some((line) => line.includes('Git'))
                expect(namesGit).toBe(!release.framed)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('never covers a release in the page unless everything was agreed to', () => {
        fc.assert(
            fc.property(framedAsk, (agreed) => {
                expect(addedBy({ framed: false, hosts: [], permissions: [] }, agreed)).not.toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
