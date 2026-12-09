/**
 * For tests only: the Flashcards model over a made-up graph, with Personal Records in plain maps and
 * the backlinks the Client would give, so a test drives the model as the views do with no Client.
 */
import type { DocumentBacklink, ExtensionContext, ExtensionPersonalRecords, PersonalRecordCollection, PersonalRecordsChange } from '@appsoftwareltd/etherpk-extension-api'
import { vi } from 'vitest'

import { ReplicaGroup, type ReplicaMap } from '../history/testing/replica-map'

/** Personal Records in plain maps, one per collection, with listeners: enough for one device. */
export function memoryRecords() {
    const collections = new Map<string, Map<string, unknown>>()
    const listeners = new Map<string, Set<(change: PersonalRecordsChange) => void>>()
    const open = async (name: string): Promise<PersonalRecordCollection> => {
        let records = collections.get(name)
        if (!records) collections.set(name, (records = new Map()))
        let heard = listeners.get(name)
        if (!heard) listeners.set(name, (heard = new Set()))
        const held = records
        const hear = heard
        let batch: string[] | null = null
        const changed = (key: string) => {
            if (batch) batch.push(key)
            else for (const listener of hear) listener({ keys: [key], remote: false })
        }
        return {
            name,
            get: <T>(key: string) => structuredClone(held.get(key)) as T | undefined,
            keys: () => [...held.keys()],
            set(key, value) {
                held.set(key, structuredClone(value))
                changed(key)
            },
            remove(key) {
                held.delete(key)
                changed(key)
            },
            transact(change) {
                batch = []
                try {
                    change()
                } finally {
                    const keys = batch
                    batch = null
                    if (keys.length > 0) for (const listener of hear) listener({ keys, remote: false })
                }
            },
            subscribe(listener) {
                hear.add(listener)
                return () => hear.delete(listener)
            },
            flush: async () => {},
            close() {},
        }
    }
    return {
        collections,
        api: { problem: () => null, open, names: async () => [...collections.keys()].sort(), delete: async (name: string) => void collections.get(name)?.clear() },
    }
}

/**
 * Personal Records on several of one person's devices (or tabs): each collection a `ReplicaGroup`,
 * a Y.Map-like replica on each device, whose updates reach the others only when the test delivers
 * them, in any order. Each device's listeners hear its own writes as local and a delivered update
 * as remote, with the keys whose values it changed. `refuseNext` makes a device's next write throw
 * once, as Personal Records do when a write cannot be kept, with nothing written.
 */
export function deviceRecords(devices = 2) {
    const groups = new Map<string, ReplicaGroup>()
    const listeners = Array.from({ length: devices }, () => new Map<string, Set<(change: PersonalRecordsChange) => void>>())
    /** For each device, the collection its next write is refused in ('' for any), or null. */
    const refusing: (string | null)[] = Array.from({ length: devices }, () => null)
    const groupOf = (name: string) => {
        let group = groups.get(name)
        if (!group) groups.set(name, (group = new ReplicaGroup(Array.from({ length: devices }, (_, i) => i + 1))))
        return group
    }
    const hear = (device: number, name: string, change: PersonalRecordsChange) => {
        for (const listener of [...(listeners[device].get(name) ?? [])]) listener(change)
    }
    const values = (map: ReplicaMap) => new Map(map.keys().map((key) => [key, JSON.stringify(map.get(key))]))

    function collection(device: number, name: string): PersonalRecordCollection {
        const map = groupOf(name).replicas[device]
        let batch: Set<string> | null = null
        const refuse = () => {
            const target = refusing[device]
            if (target === null || (target !== '' && !name.startsWith(target))) return
            refusing[device] = null
            throw new Error('Your Review History could not be saved on this device.')
        }
        const wrote = (key: string) => {
            if (batch) batch.add(key)
            else hear(device, name, { keys: [key], remote: false })
        }
        return {
            name,
            get: <T>(key: string) => map.get(key) as T | undefined,
            keys: () => map.keys(),
            set(key, value) {
                if (!batch) refuse()
                map.set(key, JSON.parse(JSON.stringify(value)))
                wrote(key)
            },
            remove(key) {
                if (!batch) refuse()
                if (map.get(key) === undefined) return
                map.remove(key)
                wrote(key)
            },
            transact(change) {
                if (batch) return change()
                refuse()
                batch = new Set()
                try {
                    map.transact(change)
                } finally {
                    const keys = [...batch]
                    batch = null
                    if (keys.length > 0) hear(device, name, { keys, remote: false })
                }
            },
            subscribe(listener) {
                let heard = listeners[device].get(name)
                if (!heard) listeners[device].set(name, (heard = new Set()))
                heard.add(listener)
                return () => heard.delete(listener)
            },
            flush: async () => {},
            close() {},
        }
    }

    /** Delivers one update, and tells the receiving device's listeners which keys it changed. */
    function deliver(name: string, update: { from: number; to: number; index: number }): void {
        const group = groupOf(name)
        const map = group.replicas[update.to]
        const before = values(map)
        group.deliver(update.from, update.to, update.index)
        const after = values(map)
        const keys = [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key))
        if (keys.length > 0) hear(update.to, name, { keys, remote: true })
    }

    const undelivered = () => [...groups].flatMap(([name, group]) => group.undelivered().map((update) => ({ name, ...update })))
    return {
        groups,
        /** The records of one collection as `device` holds them now. */
        held: (device: number, name: string) => groupOf(name).replicas[device],
        api: (device: number): ExtensionPersonalRecords => ({
            problem: () => null,
            open: async (name) => collection(device, name),
            names: async () => [...groups.keys()].filter((name) => groupOf(name).replicas[device].keys().length > 0).sort(),
            delete: async (name) => {
                const open = collection(device, name)
                open.transact(() => open.keys().forEach((key) => open.remove(key)))
            },
        }),
        /** Every update not yet delivered, as `deliver` takes it, collection by collection. */
        undelivered,
        deliver: (update: { name: string; from: number; to: number; index: number }) => deliver(update.name, update),
        /** Delivers everything, until nothing is left. */
        deliverAll(): void {
            for (let left = undelivered(); left.length > 0; left = undelivered()) for (const update of left) deliver(update.name, update)
        },
        /** Refuse `device`'s next write, in any collection, or in the first whose name starts with `collection`. */
        refuseNext: (device: number, collection = '') => void (refusing[device] = collection),
    }
}

export const bullet = (line: number, blocks: string[][], breadcrumb: string[] = []) => ({
    line,
    breadcrumb,
    text: blocks.map(([text]) => text).join('\n'),
    shape: 'bullet' as const,
    blocks: blocks.map(([text, depth]) => ({ text, depth: Number(depth ?? 0), task: false })),
})

/** The Garden page: one Flashcard with an Answer under the concept Vegetables, and one with two Clozes. */
export const GARDEN: DocumentBacklink[] = [
    {
        name: 'Garden',
        kind: 'page',
        references: [
            bullet(1, [['What do [[Vegetables]] need each morning? [[Flashcard]]'], ['Water at the roots', '1']], ['Beds']),
            bullet(3, [['Beans climb ==poles== and peas climb ==netting== [[Flashcard]]']]),
        ],
    },
]

/**
 * A context over `backlinks`, read again at each scan, so a test edits the text by changing the
 * array and calling `refresh`. `renamed` tells the model a document was renamed, as the Client's
 * event does; the test changes the backlinks to match.
 */
export function fakeContext<R extends { api: ExtensionPersonalRecords } = ReturnType<typeof memoryRecords>>(backlinks: DocumentBacklink[] = GARDEN, records: R = memoryRecords() as unknown as R) {
    const key = (name: string) => name.trim().toLowerCase()
    const renames = new Set<(event: { from: string; to: string }) => void>()
    /** Each document's text as it is now, by key, which a test may set ahead of the backlinks: an edit the scan has not read yet. */
    const texts = new Map<string, string>()
    const read = async (name: string) => {
        const text = texts.get(key(name))
        return text === undefined ? null : { name, kind: 'page' as const, aliases: [], text, truncated: false }
    }
    const context = {
        documents: { backlinks: vi.fn(async () => backlinks), read: vi.fn(read) },
        index: { allConcepts: () => [{ display: 'Vegetables', key: 'vegetables', kind: 'page' }, { display: 'Garden', key: 'garden', kind: 'page' }], onUpdated: () => () => {} },
        concepts: { key, canonicalName: (name: string) => name },
        events: {
            on: (event: string, handler: (event: { from: string; to: string }) => void) => {
                if (event !== 'concept:renamed') return () => {}
                renames.add(handler)
                return () => renames.delete(handler)
            },
        },
        settings: { get: () => undefined, subscribe: () => () => {} },
        personalRecords: records.api,
    } as unknown as ExtensionContext
    const renamed = (from: string, to: string) => {
        for (const handler of [...renames]) handler({ from, to })
    }
    return { context, records, renamed, texts }
}

