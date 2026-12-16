import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type GraphRecord, type GraphStoragePort, createGraphRegistry } from './graph-registry'
import { type ListedGraph, addListedGraphs, graphsToAdd } from './synced-graphs-on-device'

/**
 * Which synced graphs are on a device, over any lists and any writes from two tabs at once.
 *
 * Fixed seed and run count, so a failure reproduces. `GRAPHS_FUZZ_RUNS` and `GRAPHS_FUZZ_SEED`
 * change them for a longer local run, or to replay a seed a failure printed.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.GRAPHS_FUZZ_SEED
    return { numRuns: Number(process.env.GRAPHS_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261216 : Number(seed) }
}

const scope = { serverOrigin: 'https://sync.example.com', principalId: 'gardener' }
const IDS = ['a', 'b', 'c', 'd']
const idArb = fc.constantFrom(...IDS)
const listedArb: fc.Arbitrary<ListedGraph[]> = fc.uniqueArray(
    fc.record({
        id: idArb,
        nameSource: fc.constantFrom<ListedGraph['nameSource']>('device', 'envelope', 'document', 'placeholder'),
        onDevice: fc.boolean(),
    }),
    { selector: (graph) => graph.id },
).map((graphs) => graphs.map((graph) => ({ ...graph, rootDocId: `root-${graph.id}`, name: `Garden ${graph.id}` })))

describe('graphsToAdd, over any list', () => {
    it('adds nothing that is on the device or unnamed, and everything else listed', () => {
        fc.assert(
            fc.property(listedArb, (listed) => {
                const picked = new Set(graphsToAdd(listed).map((graph) => graph.id))
                for (const graph of listed) expect(picked.has(graph.id)).toBe(!graph.onDevice && graph.nameSource !== 'placeholder')
            }),
            fuzz(500),
        )
    })
})

/** A port whose every step gives way first, so two runs of steps interleave at each await. */
function slowPort(): GraphStoragePort & { rows: Map<string, GraphRecord> } {
    const rows = new Map<string, GraphRecord>()
    const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
    return {
        rows,
        async getAll() {
            await pause()
            return [...rows.values()]
        },
        async put(record) {
            await pause()
            rows.set(record.id, record)
        },
        // The look and the write are one step, as IndexedDB's `add` is.
        async putIfAbsent(record) {
            await pause()
            if (rows.has(record.id)) return false
            rows.set(record.id, record)
            return true
        },
        async delete(id) {
            await pause()
            rows.delete(id)
        },
    }
}

/** A list read and added from, or a record a person's own action writes: a graph created, imported into or joined. */
type Step = { kind: 'list' } | { kind: 'own'; id: string }
const stepArb: fc.Arbitrary<Step> = fc.oneof(fc.constant<Step>({ kind: 'list' }), fc.record({ kind: fc.constant<'own'>('own'), id: idArb }))

/** The record a person's own action writes: it carries more than a listed graph's does. */
const ownRecord = (id: string): GraphRecord => ({
    id,
    name: `Kitchen ${id}`,
    backend: 'server',
    createdAt: 1,
    handle: { rootDocId: `root-${id}` },
    serverScope: scope,
    membershipActive: true,
    toolbarColor: '#336699',
})

/** Two tabs of one browser, each running its own steps while the other runs its own, over one registry. */
async function runTabs(tabs: Step[][]) {
    const port = slowPort()
    const registry = createGraphRegistry(port, { serverScopes: () => [scope] })
    const own = new Set<string>()

    async function run(step: Step) {
        if (step.kind === 'own') {
            own.add(step.id)
            await registry.insertGraph(ownRecord(step.id))
            return
        }
        // The list is read first, as the page reads it: what is on the device may change before the add.
        const held = new Set((await port.getAll()).map((record) => record.id))
        const listed: ListedGraph[] = IDS.map((id) => ({ id, rootDocId: `root-${id}`, name: `Garden ${id}`, nameSource: 'envelope', onDevice: held.has(id) }))
        await addListedGraphs(listed, scope, { registry })
    }

    await Promise.all(
        tabs.map(async (steps) => {
            for (const step of steps) await run(step)
        }),
    )
    return { port, own }
}

describe('synced graphs on a device, with two tabs at once', () => {
    it("never replaces the record a person's own action wrote, whenever a list arrives", async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(stepArb, { maxLength: 8 }), fc.array(stepArb, { maxLength: 8 }), async (first, second) => {
                const { port, own } = await runTabs([first, second])
                for (const id of own) expect(port.rows.get(id), id).toEqual(ownRecord(id))
            }),
            fuzz(300),
        )
    })

    it('holds a record of every listed graph once a list has been read', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(stepArb, { maxLength: 8 }), fc.array(stepArb, { maxLength: 8 }), async (first, second) => {
                const { port } = await runTabs([[...first, { kind: 'list' }], second])
                expect([...port.rows.keys()].sort()).toEqual(IDS)
            }),
            fuzz(200),
        )
    })
})
