/**
 * A synced graph's private documents in memory, for tests of [[Personal Records]] that cross from
 * one graph to another: one Y.Doc per id, each person's index of collections, and how often each
 * document is held. Test support only: nothing in the app imports it.
 */
import * as Y from 'yjs'

export interface MemoryRecordsGraphOptions {
    /** Documents that never catch up with the server, as one on a connection that has stalled. */
    stalled?: ReadonlySet<string>
}

export function memoryRecordsGraph(options: MemoryRecordsGraphOptions = {}) {
    const docs = new Map<string, Y.Doc>()
    const indexes = new Map<string, Set<string>>()
    const retained = new Map<string, number>()
    const stalled = options.stalled ?? new Set<string>()
    return {
        docs,
        retained,
        async personalRecordsDocId(member: string, extensionId: string, collection: string) {
            return `${member}:${extensionId}:${collection}`
        },
        personalRecordsIndex(member: string) {
            let names = indexes.get(member)
            if (!names) indexes.set(member, (names = new Set()))
            const held = names
            return { names: () => [...held], add: (name: string) => void held.add(name), remove: (name: string) => void held.delete(name) }
        },
        retainDoc(docId: string) {
            retained.set(docId, (retained.get(docId) ?? 0) + 1)
            return () => void retained.set(docId, (retained.get(docId) ?? 1) - 1)
        },
        docSync(docId: string) {
            let doc = docs.get(docId)
            if (!doc) docs.set(docId, (doc = new Y.Doc()))
            return {
                doc,
                ready: async () => {},
                flush: async () => {},
                caughtUp: () => (stalled.has(docId) ? new Promise<void>(() => {}) : Promise.resolve()),
            }
        },
    }
}

export type MemoryRecordsGraph = ReturnType<typeof memoryRecordsGraph>
