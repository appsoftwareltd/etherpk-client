import { describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'

import { extensionPersonalRecords, personalRecordsFileText, readPersonalRecordsFile, RECORDS_MAP, syncedPersonalRecords, type SyncedPersonalRecordsDeps } from './personal-records'
import { importPersonalRecordsFiles, importPersonalRecordsToGraph, mergeImportedRecords, readOwnPersonalRecordsFiles } from './personal-records-files'
import { memoryRecordsGraph, type MemoryRecordsGraph } from './personal-records-test-graph'

/** `context.personalRecords` for one extension of one person, on a graph in memory. */
const recordsOf = (graph: MemoryRecordsGraph, member: string, extensionId: string) =>
    // The backend uses only the parts of a document's engine the memory graph has.
    extensionPersonalRecords(syncedPersonalRecords({ graph: graph as unknown as SyncedPersonalRecordsDeps['graph'], memberKey: member }), extensionId)

describe('A person’s records as files, for an Export and a Local Mirror', () => {
    it('writes one file for each collection the person has, holding its records', async () => {
        const graph = memoryRecordsGraph()
        const beds = await recordsOf(graph, 'member-one', 'garden').open('beds')
        beds.set('bed:1', { plants: ['beans'] })
        beds.set('bed:2', 3)
        const shelves = await recordsOf(graph, 'member-one', 'kitchen').open('shelves')
        shelves.set('top', 'flour')

        const files = await readOwnPersonalRecordsFiles(graph, 'member-one')

        expect(files).toEqual([
            { name: 'records.garden.beds.json', text: personalRecordsFileText({ 'bed:1': { plants: ['beans'] }, 'bed:2': 3 }) },
            { name: 'records.kitchen.shelves.json', text: personalRecordsFileText({ top: 'flour' }) },
        ])
    })

    it('carries the exporting person’s records and never another Member’s', async () => {
        const graph = memoryRecordsGraph()
        ;(await recordsOf(graph, 'member-one', 'garden').open('beds')).set('mine', 1)
        ;(await recordsOf(graph, 'member-two', 'garden').open('beds')).set('theirs', 2)
        ;(await recordsOf(graph, 'member-two', 'garden').open('sheds')).set('theirs', 3)

        const files = await readOwnPersonalRecordsFiles(graph, 'member-one')

        expect(files?.map((file) => file.name)).toEqual(['records.garden.beds.json'])
        expect(readPersonalRecordsFile(files![0].text)).toEqual({ mine: 1 })
    })

    it('writes no file for a collection that has been emptied', async () => {
        const graph = memoryRecordsGraph()
        const records = recordsOf(graph, 'member-one', 'garden')
        ;(await records.open('beds')).set('a', 1)
        await records.delete('beds')
        expect(await readOwnPersonalRecordsFiles(graph, 'member-one')).toEqual([])
    })

    it('lets go of each document it read', async () => {
        const graph = memoryRecordsGraph()
        const beds = await recordsOf(graph, 'member-one', 'garden').open('beds')
        beds.set('a', 1)
        beds.close()
        await readOwnPersonalRecordsFiles(graph, 'member-one')
        expect(graph.retained.get('member-one:garden:beds')).toBe(0)
    })

    // Found by `personal-records-files.property.test.ts`: a file's object built by assignment took
    // `__proto__` as its prototype and left the record out. `recordsOf` builds it with `fromEntries`.
    it('carries a record under the key __proto__', async () => {
        const graph = memoryRecordsGraph()
        ;(await recordsOf(graph, 'member-one', 'garden').open('beds')).set('__proto__', null)
        const files = await readOwnPersonalRecordsFiles(graph, 'member-one')
        expect(readPersonalRecordsFile(files![0].text)).toEqual(JSON.parse('{"__proto__": null}'))
    })

    it('answers that it does not know, rather than an empty list, with no graph or no person', async () => {
        expect(await readOwnPersonalRecordsFiles(undefined, 'member-one')).toBeNull()
        expect(await readOwnPersonalRecordsFiles(memoryRecordsGraph(), undefined)).toBeNull()
    })

    it('answers that it does not know when one collection cannot be brought up to date, and lets it go', async () => {
        vi.useFakeTimers()
        try {
            const graph = memoryRecordsGraph({ stalled: new Set(['member-one:garden:sheds']) })
            const records = recordsOf(graph, 'member-one', 'garden')
            ;(await records.open('beds')).set('a', 1)
            ;(await records.open('sheds')).set('b', 2)
            const read = readOwnPersonalRecordsFiles(graph, 'member-one')
            await vi.advanceTimersByTimeAsync(10_000)
            expect(await read).toBeNull()
            expect(graph.retained.get('member-one:garden:sheds')).toBe(1) // the open collection's hold, not the read's
        } finally {
            vi.useRealTimers()
        }
    })
})

describe('Imported records, into a synced graph', () => {
    const beds = { extensionId: 'garden', collection: 'beds', records: { 'bed:1': { plants: ['beans'] }, 'bed:2': 2 } }

    it('go into the importing person’s own document, and their index names the collection', async () => {
        const graph = memoryRecordsGraph()
        await importPersonalRecordsToGraph(graph, 'member-one', [beds])
        expect(graph.docs.get('member-one:garden:beds')!.getMap(RECORDS_MAP).toJSON()).toEqual(beds.records)
        expect(graph.personalRecordsIndex('member-one').names()).toEqual(['garden/beds'])
        expect(graph.personalRecordsIndex('member-two').names()).toEqual([])
        expect(graph.retained.get('member-one:garden:beds')).toBe(0)
    })

    it('keep a record the person already holds under the same key', async () => {
        const graph = memoryRecordsGraph()
        ;(await recordsOf(graph, 'member-one', 'garden').open('beds')).set('bed:2', 'held')
        await importPersonalRecordsToGraph(graph, 'member-one', [beds])
        expect(graph.docs.get('member-one:garden:beds')!.getMap(RECORDS_MAP).toJSON()).toEqual({ 'bed:1': { plants: ['beans'] }, 'bed:2': 'held' })
    })

    it('change nothing when the same export is imported twice', async () => {
        const graph = memoryRecordsGraph()
        await importPersonalRecordsToGraph(graph, 'member-one', [beds])
        const doc = graph.docs.get('member-one:garden:beds')!
        const before = Y.encodeStateVector(doc)
        await importPersonalRecordsToGraph(graph, 'member-one', [beds])
        expect(Y.encodeStateVector(doc)).toEqual(before)
    })

    it('are left out with no person to keep them for, as bookmarks are', async () => {
        const graph = memoryRecordsGraph()
        await importPersonalRecordsToGraph(graph, undefined, [beds])
        expect(graph.docs.size).toBe(0)
    })

    it('name no collection that has no records', async () => {
        const graph = memoryRecordsGraph()
        await importPersonalRecordsToGraph(graph, 'member-one', [{ extensionId: 'garden', collection: 'beds', records: {} }])
        expect(graph.personalRecordsIndex('member-one').names()).toEqual([])
    })
})

describe('Imported records, into a graph folder', () => {
    const beds = { extensionId: 'garden', collection: 'beds', records: { 'bed:1': 1, 'bed:2': 2 } }

    it('write the collection’s file, keeping a record the folder already holds under the same key', async () => {
        const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
        await adapter.write('etherpk', 'records.garden.beds.json', personalRecordsFileText({ 'bed:2': 'held' }))
        await importPersonalRecordsFiles(adapter, [beds, { extensionId: 'kitchen', collection: 'shelves', records: { top: 'flour' } }])
        expect(readPersonalRecordsFile((await adapter.read('etherpk', 'records.garden.beds.json')).text)).toEqual({ 'bed:2': 'held', 'bed:1': 1 })
        expect(readPersonalRecordsFile((await adapter.read('etherpk', 'records.kitchen.shelves.json')).text)).toEqual({ top: 'flour' })
    })

    it('write nothing when the same export is imported twice', async () => {
        let clock = 0
        const adapter = createMemoryDirectoryAdapter({ now: () => ++clock })
        await importPersonalRecordsFiles(adapter, [beds])
        const written = (await adapter.read('etherpk', 'records.garden.beds.json')).lastModified
        await importPersonalRecordsFiles(adapter, [beds])
        expect((await adapter.read('etherpk', 'records.garden.beds.json')).lastModified).toBe(written)
    })

    it('never write over a file that cannot be read, and say which', async () => {
        const adapter = createMemoryDirectoryAdapter({ now: () => 0 })
        await adapter.write('etherpk', 'records.garden.beds.json', '{ not json')
        await expect(importPersonalRecordsFiles(adapter, [beds])).rejects.toThrow(/etherpk\/records\.garden\.beds\.json could not be read/)
        expect((await adapter.read('etherpk', 'records.garden.beds.json')).text).toBe('{ not json')
    })
})

describe('mergeImportedRecords', () => {
    it('keeps what is held and adds only the keys it lacks', () => {
        expect(mergeImportedRecords({ a: 1, b: 2 }, { b: 'new', c: 3 })).toEqual({ a: 1, b: 2, c: 3 })
    })

    it('carries a record under any key the API accepts, "__proto__" among them', () => {
        const incoming = JSON.parse('{"__proto__": {"x": 1}, "a": 2}') as Record<string, unknown>
        const merged = mergeImportedRecords({}, incoming)
        expect(Object.keys(merged)).toEqual(['__proto__', 'a'])
        expect(JSON.parse(JSON.stringify(merged))).toEqual(incoming)
    })
})
