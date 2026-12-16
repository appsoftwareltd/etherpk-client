import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MANAGED_SYNC_NAME, serverHost, serverName, syncPanelKey } from './sync-connections'

/**
 * How copy names a Sync Server, over any pair of servers: the deployment's Managed Sync is "Sync+"
 * however its address is written, every other server is its host, and a deployment with no Managed
 * Sync names every server by its host. `SERVER_NAME_FUZZ_RUNS` sets the run count.
 */
const RUNS = Number(process.env.SERVER_NAME_FUZZ_RUNS ?? 500)
const SEED = 20261216

const label = fc.stringMatching(/^[a-z][a-z0-9]{0,7}$/)
const host = fc.tuple(label, label, fc.constantFrom('test', 'example', 'localhost')).map((parts) => parts.join('.'))
const port = fc.option(fc.integer({ min: 1024, max: 65535 }), { nil: null })
const scheme = fc.constantFrom('https', 'http')
const origin = fc.tuple(scheme, host, port).map(([s, h, p]) => `${s}://${h}${p === null ? '' : `:${p}`}`)

/** The same server as a person or a setting may write it: capitals in the host, a trailing slash, a path. */
const written = (server: string) =>
    fc.tuple(fc.boolean(), fc.constantFrom('', '/', '/sync', '/base/')).map(([upper, tail]) => {
        const url = new URL(server)
        return `${url.protocol}//${upper ? url.host.toUpperCase() : url.host}${tail}`
    })

describe('serverName', () => {
    it('names Managed Sync "Sync+" however its address is written', () => {
        fc.assert(
            fc.property(origin.chain((managed) => fc.tuple(fc.constant(managed), written(managed))), ([managed, spelling]) => {
                expect(serverName(spelling, managed)).toBe(MANAGED_SYNC_NAME)
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it('names every other server by its host, and every server by its host where there is no Managed Sync', () => {
        fc.assert(
            fc.property(origin, origin, (server, managed) => {
                fc.pre(new URL(server).origin !== new URL(managed).origin)
                expect(serverName(server, managed)).toBe(serverHost(server))
                expect(serverName(server, null)).toBe(serverHost(server))
                expect(serverName(managed, null)).toBe(serverHost(managed))
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })

    it("keeps a server's sub-tab address its host, whatever the server is named", () => {
        fc.assert(
            fc.property(origin, (managed) => {
                expect(syncPanelKey(managed)).toBe(serverHost(managed))
            }),
            { numRuns: RUNS, seed: SEED },
        )
    })
})
