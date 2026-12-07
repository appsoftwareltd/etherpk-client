/**
 * Properties of a person's [[Personal Records]] carried by an [[Export]] or a [[Local Mirror]] and
 * back in by an [[Import]], over any collections two Members write, change and empty:
 *
 * - **A copy gives back what the person holds.** The records the Mirror writes to `etherpk/`, read by
 *   the EtherPK importer and imported into an empty synced graph or an empty graph folder, are the
 *   records the exporting person holds, collection by collection. Another Member's never arrive.
 * - **Importing twice changes nothing.** A second import of the same files changes no document of
 *   the synced graph and writes no file of the folder.
 *
 * The keys are any the API accepts, `__proto__` among them, which a file's object once lost.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `RECORDS_FUZZ_SEED=<n>` (any integer) and optionally `RECORDS_FUZZ_RUNS=<n>`.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { convertEtherpk } from '#lib/import/etherpk.js'
import type { SourceFile } from '#lib/import/types.js'
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'
import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'
import { createLocalMirror } from '#lib/storage/synced/local-mirror.js'
import { fakeSource } from '#lib/storage/synced/mirror-test-source.js'

import { extensionPersonalRecords, folderPersonalRecords, syncedPersonalRecords, type PersonalRecordsBackend, type SyncedPersonalRecordsDeps } from './personal-records'
import { importPersonalRecordsFiles, importPersonalRecordsToGraph, readOwnPersonalRecordsFiles } from './personal-records-files'
import { memoryRecordsGraph, type MemoryRecordsGraph } from './personal-records-test-graph'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.RECORDS_FUZZ_SEED
    return { numRuns: Number(process.env.RECORDS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261204 : Number(seed) }
}

const EXPORTER = 'member-one'
const OTHER = 'member-two'
const EXTENSIONS = ['garden', 'kitchen', 'shed-tools']

/** A few keys often, so that writes meet and removals find something; any accepted key sometimes. */
const key = fc.oneof(fc.constantFrom('a', 'b', 'bed:1', 'bed.2_x'), fc.stringMatching(/^[A-Za-z0-9._:-]{1,16}$/), fc.constant('__proto__'))
const change = fc.oneof(
    fc.record({ kind: fc.constant('set' as const), key, value: fc.jsonValue({ maxDepth: 2 }) }),
    fc.record({ kind: fc.constant('remove' as const), key }),
    fc.record({ kind: fc.constant('empty' as const) }),
)
const writes = fc.array(
    fc.record({
        member: fc.constantFrom(EXPORTER, OTHER),
        extensionId: fc.constantFrom(...EXTENSIONS),
        collection: fc.oneof(fc.constantFrom('beds', 'reviews.v2'), fc.stringMatching(/^[A-Za-z0-9._-]{1,12}$/)),
        changes: fc.array(change, { maxLength: 8 }),
    }),
    { maxLength: 8 },
)
type Writes = typeof writes extends fc.Arbitrary<infer T> ? T : never

const syncedBackend = (graph: MemoryRecordsGraph, member: string): PersonalRecordsBackend =>
    // The backend uses only the parts of a document's engine the memory graph has.
    syncedPersonalRecords({ graph: graph as unknown as SyncedPersonalRecordsDeps['graph'], memberKey: member })

/** Every collection that holds a record, `<extension>/<collection>` to its records, read through the API. */
async function heldRecords(backend: PersonalRecordsBackend): Promise<Record<string, Record<string, unknown>>> {
    const held: Record<string, Record<string, unknown>> = {}
    for (const extensionId of EXTENSIONS) {
        const records = extensionPersonalRecords(backend, extensionId)
        for (const name of await records.names()) {
            const collection = await records.open(name)
            if (collection.keys().length > 0) held[`${extensionId}/${name}`] = Object.fromEntries(collection.keys().map((k) => [k, collection.get(k)]))
            collection.close()
        }
    }
    return held
}

async function write(graph: MemoryRecordsGraph, all: Writes): Promise<void> {
    for (const { member, extensionId, collection, changes } of all) {
        const records = extensionPersonalRecords(syncedBackend(graph, member), extensionId)
        const open = await records.open(collection)
        for (const step of changes) {
            if (step.kind === 'set') open.set(step.key, step.value)
            else if (step.kind === 'remove') open.remove(step.key)
            else await records.delete(collection)
        }
        open.close()
    }
}

/** The exporting person's `etherpk/` as a Mirror (and so an Export) writes it, as an import reads it. */
async function exported(graph: MemoryRecordsGraph): Promise<SourceFile[]> {
    let clock = 0
    const folder = createMemoryDirectoryAdapter({ now: () => ++clock })
    const mirror = createLocalMirror(fakeSource([], { personalRecords: () => readOwnPersonalRecordsFiles(graph, EXPORTER) }), folder)
    await mirror.sync()
    mirror.dispose()
    const files: SourceFile[] = []
    for (const entry of await folder.list('etherpk')) files.push({ path: `etherpk/${entry.name}`, data: new Blob([(await folder.read('etherpk', entry.name)).text]) })
    return files
}

/** Every document of a memory graph by its state vector, and its index: what a second import must not move. */
function graphState(graph: MemoryRecordsGraph): unknown {
    return {
        docs: [...graph.docs].map(([id, doc]) => [id, [...Y.encodeStateVector(doc)]]),
        index: graph.personalRecordsIndex(EXPORTER).names().sort(),
    }
}

async function folderState(folder: DirectoryAdapter): Promise<unknown> {
    const files = await folder.list('etherpk').catch(() => [])
    return Promise.all(files.map(async (entry) => ({ name: entry.name, ...(await folder.read('etherpk', entry.name)) })))
}

describe('Personal Records through an Export and an Import', () => {
    it('give back the exporting person’s records, and only theirs, and a second import changes nothing', async () => {
        await fc.assert(
            fc.asyncProperty(writes, async (all) => {
                const source = memoryRecordsGraph()
                await write(source, all)
                const expected = await heldRecords(syncedBackend(source, EXPORTER))

                const converted = await convertEtherpk(await exported(source))
                expect(converted.report).toEqual([])

                // Into an empty synced graph, as the importing person's own.
                const synced = memoryRecordsGraph()
                await importPersonalRecordsToGraph(synced, EXPORTER, converted.personalRecords)
                expect(await heldRecords(syncedBackend(synced, EXPORTER))).toEqual(expected)
                expect(await heldRecords(syncedBackend(synced, OTHER))).toEqual({})
                const before = graphState(synced)
                await importPersonalRecordsToGraph(synced, EXPORTER, converted.personalRecords)
                expect(graphState(synced)).toEqual(before)

                // Into an empty graph folder.
                let clock = 0
                const folder = createMemoryDirectoryAdapter({ now: () => ++clock })
                await importPersonalRecordsFiles(folder, converted.personalRecords)
                expect(await heldRecords(folderPersonalRecords({ adapter: folder, graphId: 'garden-graph' }))).toEqual(expected)
                const files = await folderState(folder)
                await importPersonalRecordsFiles(folder, converted.personalRecords)
                expect(await folderState(folder)).toEqual(files)
            }),
            fuzz(60),
        )
    })
})
