/**
 * Properties of one collection of [[Personal Records]] in a graph folder that two tabs of a browser
 * have open, over any run of records set and removed in either tab, writes of either tab alone or of
 * both at the same moment, and another app writing the file while a tab is out of sight:
 *
 * - **The tabs and the file end the same.** Once every write is made and every tab has heard of
 *   the others', each tab holds exactly the records the file holds.
 * - **No record is lost to the other tab.** A key that only one of them ever wrote (a tab, or the
 *   other app) ends as that one left it, whatever the other tab wrote around it.
 *
 * The tabs share a lock as a browser's do (Web Locks), and tell each other of a write as they do
 * over a BroadcastChannel, both stood in for in memory. Another app shares no lock with a tab, so
 * here it writes only while no tab is reading or writing: a write of its own that crosses a tab's
 * can still replace it, which nothing in a folder can prevent.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `RECORDS_FUZZ_SEED=<n>` (any integer) and optionally `RECORDS_FUZZ_RUNS=<n>`.
 */
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'

import { extensionPersonalRecords, folderPersonalRecords, personalRecordsFileText, readPersonalRecordsFile, type TabsChannel } from './personal-records'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.RECORDS_FUZZ_SEED
    return { numRuns: Number(process.env.RECORDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261207 : Number(seed) }
}

const FILE = 'records.garden.beds.json'
const key = fc.constantFrom('bed:1', 'bed:2', 'bed:3', 'bed:4')
const tab = fc.constantFrom(0, 1)
const step = fc.oneof(
    fc.record({ kind: fc.constant('set' as const), tab, key, value: fc.integer({ min: 0, max: 9 }) }),
    fc.record({ kind: fc.constant('remove' as const), tab, key }),
    fc.record({ kind: fc.constant('write' as const), tab }),
    fc.record({ kind: fc.constant('write both' as const) }),
    // Another app writes one record into the file, and the tab then comes back into sight.
    fc.record({ kind: fc.constant('other app' as const), tab, key, value: fc.integer({ min: 10, max: 19 }) }),
)

/** The browser's Web Locks, in memory: one holder of a name at a time, in the order asked. */
function memoryLocks() {
    const tails = new Map<string, Promise<unknown>>()
    return {
        request<T>(name: string, work: () => Promise<T>): Promise<T> {
            const run = (tails.get(name) ?? Promise.resolve()).then(work)
            tails.set(
                name,
                run.catch(() => {}),
            )
            return run
        },
    }
}

/** The tabs of one browser, in memory: what one tells of a file, every other hears. */
function memoryTabs() {
    const hearing = new Set<() => void>()
    return (_channel: string, heard: () => void): TabsChannel => {
        hearing.add(heard)
        return {
            tell: () => [...hearing].filter((other) => other !== heard).forEach((other) => other()),
            close: () => void hearing.delete(heard),
        }
    }
}

describe('Personal Records in a graph folder open in two tabs', () => {
    afterEach(() => vi.unstubAllGlobals())

    it('the tabs and the file end the same, and no record one of them alone wrote is lost', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(step, { maxLength: 24 }), async (steps) => {
                vi.stubGlobal('navigator', { locks: memoryLocks() })
                let clock = 0
                const folder = createMemoryDirectoryAdapter({ now: () => ++clock })
                const tabs = memoryTabs()
                const shown: (() => void)[] = []
                const open = (index: number) =>
                    extensionPersonalRecords(
                        folderPersonalRecords({
                            adapter: folder,
                            graphId: 'garden-graph',
                            tabs,
                            pageLeaving: () => () => {},
                            pageShown: (listener) => ((shown[index] = listener), () => {}),
                        }),
                        'garden',
                    ).open('beds')
                const collections = [await open(0), await open(1)]
                /** Who wrote each key, and what the last of them left: a value, or undefined for removed. */
                const writers = new Map<string, Set<string>>()
                const left = new Map<string, number | undefined>()
                const wrote = (who: string, k: string, value: number | undefined) => {
                    writers.set(k, (writers.get(k) ?? new Set()).add(who))
                    left.set(k, value)
                }

                for (const next of steps) {
                    if (next.kind === 'set') {
                        collections[next.tab].set(next.key, next.value)
                        wrote(`tab ${next.tab}`, next.key, next.value)
                    } else if (next.kind === 'remove') {
                        collections[next.tab].remove(next.key)
                        wrote(`tab ${next.tab}`, next.key, undefined)
                    } else if (next.kind === 'write') {
                        await collections[next.tab].flush()
                    } else if (next.kind === 'write both') {
                        await Promise.all(collections.map((collection) => collection.flush()))
                    } else {
                        const held = (await folder.exists('etherpk', FILE)) ? readPersonalRecordsFile((await folder.read('etherpk', FILE)).text) : {}
                        await folder.write('etherpk', FILE, personalRecordsFileText({ ...held, [next.key]: next.value }))
                        wrote('other app', next.key, next.value)
                        shown[next.tab]()
                        await collections[next.tab].flush()
                    }
                }
                // Every write made, and every tab told of the last of them. Only a tab can tell a
                // tab, so after another app wrote, both tabs come back into sight once more.
                for (let round = 0; round < 3; round++) await Promise.all(collections.map((collection) => collection.flush()))
                if (steps.some((next) => next.kind === 'other app')) {
                    shown.forEach((show) => show())
                    await Promise.all(collections.map((collection) => collection.flush()))
                }

                const inFile = (await folder.exists('etherpk', FILE)) ? readPersonalRecordsFile((await folder.read('etherpk', FILE)).text) : {}
                for (const collection of collections) expect(Object.fromEntries(collection.keys().map((k) => [k, collection.get(k)]))).toEqual(inFile)
                for (const [k, who] of writers) if (who.size === 1) expect(inFile[k]).toBe(left.get(k))
                collections.forEach((collection) => collection.close())
            }),
            fuzz(150),
        )
    })
})
