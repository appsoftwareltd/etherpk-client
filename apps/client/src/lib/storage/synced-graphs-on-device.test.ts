import { describe, expect, it } from 'vitest'

import { type GraphRecord, type GraphStoragePort, createGraphRegistry } from './graph-registry'
import { type ListedGraph, addListedGraphs, graphsToAdd } from './synced-graphs-on-device'

const scope = { serverOrigin: 'https://sync.example.com', principalId: 'gardener' }

function memoryPort(): GraphStoragePort & { rows: Map<string, GraphRecord> } {
    const rows = new Map<string, GraphRecord>()
    return {
        rows,
        getAll: async () => [...rows.values()],
        put: async (record) => void rows.set(record.id, record),
        putIfAbsent: async (record) => !rows.has(record.id) && (rows.set(record.id, record), true),
        delete: async (id) => void rows.delete(id),
    }
}

function setup() {
    const port = memoryPort()
    const registry = createGraphRegistry(port, { serverScopes: () => [scope] })
    return { port, deps: { registry, now: () => 7 } }
}

const listed = (id: string, over: Partial<ListedGraph> = {}): ListedGraph => ({
    id,
    rootDocId: `root-${id}`,
    name: `Garden ${id}`,
    nameSource: 'envelope',
    onDevice: false,
    ...over,
})

describe('graphsToAdd', () => {
    it('picks the listed graphs that are named and not on this device', () => {
        const graphs = [listed('a'), listed('b', { onDevice: true, nameSource: 'device' }), listed('c', { nameSource: 'placeholder' }), listed('d', { nameSource: 'document' })]
        expect(graphsToAdd(graphs).map((graph) => graph.id)).toEqual(['a', 'd'])
    })
})

describe('addListedGraphs', () => {
    it('registers each listed graph under its name and the account, and says which it added', async () => {
        const { port, deps } = setup()
        const added = await addListedGraphs([listed('a'), listed('b', { nameSource: 'placeholder' })], scope, deps)

        expect(added).toEqual(['a'])
        expect([...port.rows.values()]).toEqual([
            { id: 'a', name: 'Garden a', backend: 'server', createdAt: 7, handle: { rootDocId: 'root-a' }, serverScope: scope, membershipActive: true },
        ])
    })

    it('leaves a record the device already holds as it is, whatever the list says of it', async () => {
        const { port, deps } = setup()
        const held: GraphRecord = { id: 'a', name: 'Kitchen', backend: 'server', createdAt: 1, handle: { rootDocId: 'root-a' }, serverScope: scope, toolbarColor: '#336699' }
        port.rows.set('a', held)

        // The list was read before the record was written, so it still says "not on this device".
        expect(await addListedGraphs([listed('a')], scope, deps)).toEqual([])
        expect(port.rows.get('a')).toEqual(held)
    })

    it('adds a graph once, however many times its list is read', async () => {
        const { port, deps } = setup()
        expect(await addListedGraphs([listed('a')], scope, deps)).toEqual(['a'])
        expect(await addListedGraphs([listed('a')], scope, deps)).toEqual([])
        expect(port.rows.size).toBe(1)
    })
})
