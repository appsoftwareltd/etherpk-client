/**
 * A person's [[Personal Records]] as the files an [[Export]] and a [[Local Mirror]] carry, and back in
 * from an [[Import]]: `etherpk/records.<extension>.<collection>.json`, the file a graph folder keeps
 * each collection in. Built as a PDF's private state is carried (`pdf/synced-pdf-files.ts`, ADR 0176):
 * a copy holds the exporting person's records and never another Member's, and an import gives them to
 * the importing person, merged by key.
 */
import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'
import { reachedWithin } from '#lib/reached-within.js'
import type { DocSync } from '#lib/sync/doc-sync.js'
import type { GraphSync } from '#lib/sync/graph-sync.js'

import { personalRecordsFileName, personalRecordsFileText, personalRecordsFromFileName, readPersonalRecordsFile, recordsOf, RECORDS_MAP } from './personal-records'

/** How long an Export or a Mirror waits for one private document to catch up before leaving it out. */
const STATE_CATCH_UP_MS = 8000

/** One collection's records, as a file carries them. */
export interface PersonalRecordsCollectionFile {
    extensionId: string
    collection: string
    records: Record<string, unknown>
}

/** What reading and writing a person's collections needs of a synced graph. */
export interface PersonalRecordsGraph {
    personalRecordsDocId: GraphSync['personalRecordsDocId']
    personalRecordsIndex: GraphSync['personalRecordsIndex']
    retainDoc: GraphSync['retainDoc']
    docSync(docId: string): Pick<DocSync, 'doc' | 'ready' | 'caughtUp' | 'flush'>
}

/**
 * The extension and collection an index entry `<extension>/<collection>` names, or null for one this
 * build could not name a file for. Both names are checked through the file name, so every file
 * written here is one a graph folder and an import read back as the same collection.
 */
function collectionOfIndexName(name: string): { extensionId: string; collection: string } | null {
    const slash = name.indexOf('/')
    if (slash < 0) return null
    const extensionId = name.slice(0, slash)
    const collection = name.slice(slash + 1)
    const named = personalRecordsFromFileName(personalRecordsFileName(extensionId, collection))
    return named && named.extensionId === extensionId && named.collection === collection ? named : null
}

/**
 * The person's records files for a [[Local Mirror]] or an [[Export]]: one for each collection their
 * index names that holds a record. Null when one could not be brought current, so a folder never
 * loses a file over a slow connection, and with no person to read for, as the PDF state files are.
 */
export async function readOwnPersonalRecordsFiles(graph: PersonalRecordsGraph | undefined, memberKey: string | undefined): Promise<{ name: string; text: string }[] | null> {
    if (!graph || !memberKey) return null
    const files: { name: string; text: string }[] = []
    for (const indexName of [...graph.personalRecordsIndex(memberKey).names()].sort()) {
        const named = collectionOfIndexName(indexName)
        if (!named) continue
        const docId = await graph.personalRecordsDocId(memberKey, named.extensionId, named.collection)
        const release = graph.retainDoc(docId)
        try {
            const engine = graph.docSync(docId)
            await engine.ready()
            if (!(await reachedWithin(engine.caughtUp(), STATE_CATCH_UP_MS))) return null
            const map = engine.doc.getMap<unknown>(RECORDS_MAP)
            // An emptied collection has no file: the Mirror then removes the one an earlier pass wrote.
            if (map.size === 0) continue
            files.push({ name: personalRecordsFileName(named.extensionId, named.collection), text: personalRecordsFileText(recordsOf(map)) })
        } finally {
            release()
        }
    }
    return files
}

/**
 * `held` with each record of `incoming` under a key it lacks: a record already held is kept, so
 * importing the same export twice adds nothing. Built with `Object.fromEntries`, which keeps a record
 * under any key, `__proto__` among them, as its own.
 */
export function mergeImportedRecords(held: Record<string, unknown>, incoming: Record<string, unknown>): Record<string, unknown> {
    return Object.fromEntries([...Object.entries(held), ...Object.entries(incoming).filter(([key]) => !Object.hasOwn(held, key))])
}

/**
 * Imported records into the importing person's own private documents, merged by key. With no person
 * to keep them for they are left out, as an import leaves out bookmarks.
 */
export async function importPersonalRecordsToGraph(graph: PersonalRecordsGraph, memberKey: string | undefined, collections: readonly PersonalRecordsCollectionFile[] = []): Promise<void> {
    if (!memberKey) return
    const index = graph.personalRecordsIndex(memberKey)
    for (const { extensionId, collection, records } of collections) {
        if (Object.keys(records).length === 0) continue
        const docId = await graph.personalRecordsDocId(memberKey, extensionId, collection)
        const release = graph.retainDoc(docId)
        try {
            const engine = graph.docSync(docId)
            await engine.ready()
            const map = engine.doc.getMap<unknown>(RECORDS_MAP)
            const fresh = Object.entries(records).filter(([key]) => !map.has(key))
            if (fresh.length > 0) engine.doc.transact(() => fresh.forEach(([key, value]) => map.set(key, value)))
            index.add(`${extensionId}/${collection}`)
            await engine.flush()
        } finally {
            release()
        }
    }
}

/**
 * Imported records into a graph folder's files, merged by key with what a file holds. A file that is
 * there but cannot be read is never written over: the import stops and says which, as a folder graph
 * refuses to write over it.
 */
export async function importPersonalRecordsFiles(
    adapter: Pick<DirectoryAdapter, 'exists' | 'read' | 'write'>,
    collections: readonly PersonalRecordsCollectionFile[] = [],
): Promise<void> {
    for (const { extensionId, collection, records } of collections) {
        if (Object.keys(records).length === 0) continue
        const name = personalRecordsFileName(extensionId, collection)
        let held: Record<string, unknown> = {}
        if (await adapter.exists('etherpk', name)) {
            try {
                held = readPersonalRecordsFile((await adapter.read('etherpk', name)).text)
            } catch (error) {
                throw new Error(`etherpk/${name} could not be read (${error instanceof Error ? error.message : String(error)}), so the imported records were not written over it.`)
            }
        }
        const merged = mergeImportedRecords(held, records)
        if (Object.keys(merged).length === Object.keys(held).length) continue
        await adapter.write('etherpk', name, personalRecordsFileText(merged))
    }
}
