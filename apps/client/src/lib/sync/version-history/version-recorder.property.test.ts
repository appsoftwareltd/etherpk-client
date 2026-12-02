import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { createGraphKeyring } from '#lib/crypto/index.js'
import { VersionApiUnavailableError, type VersionApi } from './version-api'
import { memoryVersionOutbox } from './version-outbox'
import { createVersionRecorder } from './version-recorder'

/**
 * A protected document's earlier versions hold its text under the Graph Key alone, so once the
 * recorder has forgotten it (and the server has removed what it held), no version made before the
 * protect may reach the server (ADR 0184), however the versions being sealed and sent interleave
 * with the forget.
 *
 * Fixed seed and run count, so a failure reproduces. `VERSIONS_FUZZ_RUNS` and `VERSIONS_FUZZ_SEED`
 * change them for a longer local run, or to replay a seed a failure printed.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.VERSIONS_FUZZ_SEED
    return { numRuns: Number(process.env.VERSIONS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261202 : Number(seed) }
}

const GRAPH = '11111111-1111-4111-8111-111111111111'
const PROTECTED = '22222222-2222-4222-8222-222222222222'
const OTHER = '33333333-3333-4333-8333-333333333333'

/** Let `ticks` turns of the event loop pass. */
async function pause(ticks: number): Promise<void> {
    for (let i = 0; i < ticks; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

/** One version asked for: which document, and how long its outbox write and its upload take. */
const recording = fc.record({
    doc: fc.constantFrom(PROTECTED, OTHER),
    sealTicks: fc.integer({ min: 0, max: 3 }),
    sendTicks: fc.integer({ min: 0, max: 3 }),
    gapTicks: fc.integer({ min: 0, max: 2 }),
})

const HOUR = 60 * 60 * 1000

describe('version recorder, versions that waited', () => {
    it('sends exactly the queued versions that have waited a day or less, whatever their order and ages', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(fc.integer({ min: 0, max: 72 }), { minLength: 1, maxLength: 8 }), async (hoursWaited) => {
                // Queued with no connection, oldest first, then the connection returns at `end`.
                const ages = [...hoursWaited].sort((a, b) => b - a)
                const end = Date.UTC(2026, 11, 2, 9, 0)
                let clock = end
                let offline = true
                const uploaded: string[] = []
                const api = {
                    async upload(_docId: string, version: { versionId: string }) {
                        if (offline) throw new VersionApiUnavailableError('offline')
                        uploaded.push(version.versionId)
                        return 'skipped' as const
                    },
                } as unknown as VersionApi
                const outbox = memoryVersionOutbox()
                let next = 0
                const recorder = createVersionRecorder({
                    graphId: GRAPH,
                    keyring: createGraphKeyring(GRAPH),
                    api,
                    outbox,
                    source: { read: () => ({ text: '- water the beans', identity: { kind: 'page', title: 'Garden', aliases: [] } }) },
                    newVersionId: () => `v${next++}`,
                    now: () => clock,
                    setTimer: () => 0,
                    clearTimer: () => undefined,
                })
                for (const age of ages) {
                    clock = end - age * HOUR
                    await recorder.record(PROTECTED, 'idle')
                }
                await recorder.flush()

                clock = end
                offline = false
                await recorder.flush()
                recorder.dispose()

                expect(uploaded).toEqual(ages.flatMap((age, index) => (age <= 24 ? [`v${index}`] : [])))
                expect(await outbox.list(GRAPH)).toEqual([])
            }),
            fuzz(150),
        )
    })
})

describe('version recorder, forgetting a document', () => {
    it('sends no version of a protected document made before it was forgotten, once the server removed what it held', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(recording, { minLength: 1, maxLength: 6 }), fc.nat({ max: 6 }), async (recordings, forgetAt) => {
                /** Each upload, with whether the forget had finished when it reached the server. */
                const uploads: { docId: string; versionId: string; afterForget: boolean }[] = []
                const sendTicks = new Map<string, number>()
                let forgotten = false
                const api = {
                    async upload(docId: string, version: { versionId: string }) {
                        await pause(sendTicks.get(version.versionId) ?? 0)
                        uploads.push({ docId, versionId: version.versionId, afterForget: forgotten })
                        return 'skipped' as const
                    },
                } as unknown as VersionApi
                const memory = memoryVersionOutbox()
                const sealTicks = new Map<string, number>()
                const outbox = {
                    ...memory,
                    async put(...args: Parameters<typeof memory.put>) {
                        await pause(sealTicks.get(args[1].versionId) ?? 0)
                        return memory.put(...args)
                    },
                }
                let next = 0
                const plan = recordings.map((r) => ({ ...r, versionId: `v${next++}` }))
                const ids = plan.map((r) => r.versionId)
                let idAt = 0
                for (const r of plan) {
                    sealTicks.set(r.versionId, r.sealTicks)
                    sendTicks.set(r.versionId, r.sendTicks)
                }
                const recorder = createVersionRecorder({
                    graphId: GRAPH,
                    keyring: createGraphKeyring(GRAPH),
                    api,
                    outbox,
                    source: { read: () => ({ text: '- the shed code is 4321', identity: { kind: 'page', title: 'Garden', aliases: [] } }) },
                    newVersionId: () => ids[idAt++],
                    // No retry timer outlives a run.
                    setTimer: () => 0,
                    clearTimer: () => undefined,
                })

                const pending: Promise<unknown>[] = []
                let forgetting: Promise<void> | null = null
                const madeBeforeForget = new Set<string>()
                for (const [index, r] of plan.entries()) {
                    if (index === Math.min(forgetAt, plan.length - 1) && forgetting === null) {
                        forgetting = recorder.forget(PROTECTED).then(() => {
                            forgotten = true
                        })
                    }
                    if (forgetting === null && r.doc === PROTECTED) madeBeforeForget.add(r.versionId)
                    pending.push(recorder.record(r.doc, 'idle'))
                    await pause(r.gapTicks)
                }
                await forgetting
                await Promise.allSettled(pending)
                await recorder.flush()
                recorder.dispose()

                const late = uploads.filter((u) => u.afterForget && madeBeforeForget.has(u.versionId))
                expect(late).toEqual([])
            }),
            fuzz(150),
        )
        // About 10ms a run at most: a longer run set through the environment gets the time it needs.
    }, 10_000 + 10 * Number(process.env.VERSIONS_FUZZ_RUNS ?? 150))
})
