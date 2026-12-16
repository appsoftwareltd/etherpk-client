import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { managedSyncAddressError } from './connection-check'

/**
 * The Managed Sync address is refused as a person's own server however it is typed: any case, a
 * path, a query, the default port, spaces around it. An address on any other host, or the same host
 * over another scheme or port, is never refused. `CONNECTION_CHECK_FUZZ_RUNS` sets the run count.
 */
const RUNS = Number(process.env.CONNECTION_CHECK_FUZZ_RUNS ?? 500)
const SEED = 20261216

const MANAGED = 'https://sync.example.test'

const label = fc.stringMatching(/^[a-z][a-z0-9-]{0,10}[a-z0-9]$/)
const path = fc.array(fc.stringMatching(/^[A-Za-z0-9._~-]{1,8}$/), { maxLength: 3 }).map((parts) => (parts.length === 0 ? '' : `/${parts.join('/')}`))
const query = fc.option(fc.stringMatching(/^[a-z]{1,6}=[A-Za-z0-9]{0,6}$/), { nil: null }).map((text) => (text === null ? '' : `?${text}`))
const padding = fc.constantFrom('', ' ', '  ', '\t')
/** The same characters in any case: a host and a scheme are read without regard to case. */
const anyCase = (text: string) =>
    fc.array(fc.boolean(), { minLength: text.length, maxLength: text.length })
        .map((upper) => [...text].map((char, index) => (upper[index] ? char.toUpperCase() : char)).join(''))

describe('managedSyncAddressError', () => {
    it('refuses every spelling of the Managed Sync address', () => {
        fc.assert(
            fc.property(anyCase(MANAGED), fc.constantFrom('', ':443'), path, query, padding, padding, (origin, port, tail, search, before, after) => {
                expect(managedSyncAddressError(`${before}${origin}${port}${tail}${search}${after}`, MANAGED)).not.toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('never refuses another host, scheme or port', () => {
        const otherHost = fc.tuple(label, label).map(([name, zone]) => `https://${name}.${zone}.example`)
        const otherOrigin = fc.oneof(
            otherHost,
            fc.constant('http://sync.example.test'),
            fc.integer({ min: 1024, max: 65535 }).map((port) => `${MANAGED}:${port}`),
            // The managed host as the start or the end of another host's name.
            label.map((name) => `https://sync.example.test.${name}.example`),
            label.map((name) => `https://${name}-sync.example.test`),
        )
        fc.assert(
            fc.property(otherOrigin, path, query, (origin, tail, search) => {
                expect(managedSyncAddressError(`${origin}${tail}${search}`, MANAGED)).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('refuses nothing on a Client that offers no Managed Sync', () => {
        fc.assert(
            fc.property(fc.string(), (typed) => {
                expect(managedSyncAddressError(typed, null)).toBeNull()
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
