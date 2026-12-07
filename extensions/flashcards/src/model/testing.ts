/**
 * For tests only: the Flashcards model over a made-up graph, with Personal Records in plain maps and
 * the backlinks the Client would give, so a test drives the model as the views do with no Client.
 */
import type { DocumentBacklink, ExtensionContext, PersonalRecordCollection, PersonalRecordsChange } from '@appsoftwareltd/etherpk-extension-api'
import { vi } from 'vitest'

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

export function fakeContext(backlinks: DocumentBacklink[] = GARDEN, records = memoryRecords()) {
    const key = (name: string) => name.trim().toLowerCase()
    const context = {
        documents: { backlinks: vi.fn(async () => backlinks) },
        index: { allConcepts: () => [{ display: 'Vegetables', key: 'vegetables', kind: 'page' }, { display: 'Garden', key: 'garden', kind: 'page' }], onUpdated: () => () => {} },
        concepts: { key, canonicalName: (name: string) => name },
        events: { on: () => () => {} },
        settings: { get: () => undefined, subscribe: () => () => {} },
        personalRecords: records.api,
    } as unknown as ExtensionContext
    return { context, records }
}

