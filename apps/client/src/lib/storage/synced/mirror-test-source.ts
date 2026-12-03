/**
 * A graph for the [[Local Mirror]]'s tests: documents in memory behind a {@link MirrorSource},
 * with the two signals the store gives (a named change for content, an unnamed one for the
 * registry). Test support only: nothing in the app imports it.
 */
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'
import { createMemoryDirectoryAdapter } from '#lib/storage/fs/memory-adapter.js'

import type { MirrorSource, MirrorText } from './local-mirror'

export interface FakeDocument {
    docId: string
    kind: 'journal' | 'page'
    concept: string
    aliases?: string[]
    text: string
    /** Whether the store could confirm this text; false is a document still catching up. */
    settled?: boolean
}

export interface FakeSource extends MirrorSource {
    /** Announce a change the way the store does: named for content, unnamed for the registry. */
    fire(concept?: string): void
    readCalls: string[][]
}

export function fakeSource(docs: FakeDocument[], overrides: Partial<MirrorSource> = {}): FakeSource {
    const listeners = new Set<(change?: { concept: string }) => void>()
    const readCalls: string[][] = []
    return {
        readCalls,
        listDocuments: () => docs.map(({ docId, kind, concept, aliases }) => ({ docId, kind, concept, aliases })),
        async readTexts(docIds, onProgress) {
            readCalls.push([...docIds])
            const out = new Map<string, MirrorText>()
            for (const docId of docIds) {
                const doc = docs.find((entry) => entry.docId === docId)
                if (doc) out.set(docId, { text: doc.text, settled: doc.settled ?? true })
                onProgress?.(out.size, docIds.length)
            }
            return out
        },
        confirmRegistry: async () => true,
        onChange(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        fire(concept) {
            for (const listener of listeners) listener(concept ? { concept } : undefined)
        },
        ...overrides,
    }
}

/** A clock that only moves when a write asks it to, so an untouched file keeps its mtime. */
export function tickingAdapter(): DirectoryAdapter {
    let clock = 0
    return createMemoryDirectoryAdapter({ now: () => ++clock })
}

/** A [[Protected Document]]'s stored text: one cipher fence as the whole body. */
export function sealed(body: string): string {
    return '```etherpk-cipher\n' + body + '\n```'
}

export async function namesIn(adapter: DirectoryAdapter, subdir: 'journals' | 'pages' | 'assets' | 'etherpk'): Promise<string[]> {
    return (await adapter.list(subdir)).map((entry) => entry.name).sort()
}
