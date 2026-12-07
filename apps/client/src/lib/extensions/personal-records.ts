/**
 * [[Personal Records]] (`context.personalRecords`): an extension's records for the open graph that
 * belong to the person who made them, follow them to their other devices with the graph, and are
 * not shown to the graph's other Members. Built as a PDF's private state is (ADR 0176):
 *
 * - **A synced graph** keeps each collection in a private Y.Doc of the person's, with no registry
 *   entry, whose id is derived from the graph's epoch 1 key and `<member>:<extension>:<collection>`
 *   (`GraphSync.personalRecordsDocId`). Nothing indexes it, the Headless Client never opens it, and
 *   two of the person's devices merge it record by record. The root document's
 *   `personalRecords:<member>` map names the collections, so an extension can list them and an
 *   Export or a Local Mirror can find them.
 * - **A folder graph** keeps each collection in `etherpk/records.<extension>.<collection>.json`,
 *   written after a change settles. Two tabs can have one folder open, so a write reads the file
 *   first, under a lock the tabs share, and writes back what it holds with this tab's own changes
 *   over it: the other tab's records are kept, and come into this tab as remote changes. A tab that
 *   wrote tells the browser's other tabs, which read the file again, and every tab reads it again
 *   when its page comes back into sight, so a tab that writes nothing still learns of the others.
 *
 * Every backend hands the collection over as a `Y.Map`, so the records behave the same on both:
 * a key written on two devices keeps one value, the same on each, and a removal takes away only the
 * value the removing device had seen.
 */
import * as Y from 'yjs'

import type { ExtensionPersonalRecords, PersonalRecordCollection, PersonalRecordsChange } from '@appsoftwareltd/etherpk-extension-api'

import type { DirectoryAdapter } from '#lib/storage/fs/directory-adapter.js'
import type { GraphSync } from '#lib/sync/graph-sync.js'

/** The Y.Map a collection's records live in, in its document. */
export const RECORDS_MAP = 'records'

const KEY = /^[A-Za-z0-9._:-]{1,200}$/
const COLLECTION = /^[A-Za-z0-9._-]{1,64}$/
/** The most one record's JSON may hold, as `personStorage`'s records. */
export const PERSONAL_RECORD_LIMIT = 64 * 1024

/** One collection as a backend holds it, open. */
export interface CollectionBacking {
    map: Y.Map<unknown>
    /** Something was written: a synced graph names the collection in the root document once. */
    noteWritten(): void
    flush(): Promise<void>
    release(): void
    /** Why writes are refused just now, or null. */
    problem(): string | null
}

/** Where an extension's collections are kept for one graph. */
export interface PersonalRecordsBackend {
    /** Why no records can be kept in this graph, or null. */
    problem(): string | null
    open(extensionId: string, collection: string): Promise<CollectionBacking>
    /** The extension's collections, sorted. Rejects when they cannot be listed: never an empty answer in its place. */
    names(extensionId: string): Promise<string[]>
}

/** `context.personalRecords` for one extension, over the graph's backend. */
export function extensionPersonalRecords(backend: PersonalRecordsBackend, extensionId: string): ExtensionPersonalRecords {
    return {
        problem: () => backend.problem(),
        async open(name) {
            if (!COLLECTION.test(name)) throw new Error(`"${name}" is not a collection name: use letters, digits, ".", "_" and "-", at most 64 of them.`)
            return openCollection(name, await backend.open(extensionId, name))
        },
        names: () => backend.names(extensionId),
        async delete(name) {
            if (!COLLECTION.test(name)) throw new Error(`"${name}" is not a collection name.`)
            // Every record is removed rather than the document deleted, so the same name can be
            // written again at once on every device, and an open copy elsewhere hears the removal.
            const backing = await backend.open(extensionId, name)
            try {
                const { map } = backing
                if (map.size > 0) map.doc!.transact(() => [...map.keys()].forEach((key) => map.delete(key)))
                await backing.flush()
            } finally {
                backing.release()
            }
        },
    }
}

/** The record `value` as plain JSON, or a throw saying why it cannot be kept. */
function plainRecord(key: string, value: unknown): unknown {
    if (!KEY.test(key)) throw new Error(`"${key}" is not a record key: use letters, digits, ".", "_", ":" and "-", at most 200 of them.`)
    const json = JSON.stringify(value)
    if (json === undefined) throw new Error(`The record under "${key}" cannot be written as JSON.`)
    if (json.length > PERSONAL_RECORD_LIMIT) throw new Error(`The record under "${key}" is ${json.length} characters of JSON, over the ${PERSONAL_RECORD_LIMIT} a record may hold.`)
    return JSON.parse(json) as unknown
}

function openCollection(name: string, backing: CollectionBacking): PersonalRecordCollection {
    const { map } = backing
    const doc = map.doc!
    const listeners = new Set<(change: PersonalRecordsChange) => void>()
    let closed = false
    const observer = (event: Y.YMapEvent<unknown>) => {
        const change: PersonalRecordsChange = { keys: [...event.keysChanged], remote: !event.transaction.local }
        for (const listener of [...listeners]) {
            try {
                listener(change)
            } catch (error) {
                console.error('[personal-records] a listener threw', error)
            }
        }
    }
    map.observe(observer)
    const writable = () => {
        if (closed) throw new Error(`The collection "${name}" is closed.`)
        const problem = backing.problem()
        if (problem) throw new Error(problem)
    }
    return {
        name,
        get: <T>(key: string) => map.get(key) as T | undefined,
        keys: () => [...map.keys()],
        set(key, value) {
            writable()
            const plain = plainRecord(key, value)
            map.set(key, plain)
            backing.noteWritten()
        },
        remove(key) {
            writable()
            if (map.has(key)) map.delete(key)
        },
        transact(change) {
            writable()
            doc.transact(change)
        },
        subscribe(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        flush: () => backing.flush(),
        close() {
            if (closed) return
            closed = true
            map.unobserve(observer)
            listeners.clear()
            backing.release()
        },
    }
}

/** A graph with nowhere to keep them: every write throws `reason`, and every collection is empty. */
export function refusingPersonalRecords(reason: string): PersonalRecordsBackend {
    return {
        problem: () => reason,
        async open() {
            const map = new Y.Doc().getMap<unknown>(RECORDS_MAP)
            return { map, noteWritten() {}, flush: async () => {}, release() {}, problem: () => reason }
        },
        names: async () => [],
    }
}

/** Collections held in memory, for tests and harnesses. */
export function memoryPersonalRecords(): PersonalRecordsBackend & { doc(extensionId: string, collection: string): Y.Doc } {
    const docs = new Map<string, Y.Doc>()
    const named = new Set<string>()
    const docOf = (id: string) => {
        let doc = docs.get(id)
        if (!doc) docs.set(id, (doc = new Y.Doc()))
        return doc
    }
    return {
        problem: () => null,
        async open(extensionId, collection) {
            const id = `${extensionId}/${collection}`
            return { map: docOf(id).getMap(RECORDS_MAP), noteWritten: () => void named.add(id), flush: async () => {}, release() {}, problem: () => null }
        },
        names: async (extensionId) => namesOf(named, extensionId),
        doc: (extensionId, collection) => docOf(`${extensionId}/${collection}`),
    }
}

/** The collections of one extension among `<extension>/<collection>` names, sorted. */
function namesOf(names: Iterable<string>, extensionId: string): string[] {
    const prefix = `${extensionId}/`
    return [...names].filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)).sort()
}

export interface SyncedPersonalRecordsDeps {
    graph: Pick<GraphSync, 'personalRecordsDocId' | 'personalRecordsIndex' | 'retainDoc'> & {
        docSync(docId: string): Pick<ReturnType<GraphSync['docSync']>, 'doc' | 'ready' | 'flush'>
    }
    /** Null for a synced graph opened with no account: there is no person to keep records for. */
    memberKey: string | null
}

/** A synced graph's collections: a private document of the person's for each (ADR 0176's scheme). */
export function syncedPersonalRecords(deps: SyncedPersonalRecordsDeps): PersonalRecordsBackend {
    const { graph, memberKey } = deps
    if (memberKey === null) return refusingPersonalRecords('This graph has no account behind it, so EtherPK cannot keep your own records in this graph.')
    const index = graph.personalRecordsIndex(memberKey)
    return {
        problem: () => null,
        async open(extensionId, collection) {
            const docId = await graph.personalRecordsDocId(memberKey, extensionId, collection)
            const release = graph.retainDoc(docId)
            try {
                const engine = graph.docSync(docId)
                await engine.ready()
                const name = `${extensionId}/${collection}`
                let noted = index.names().includes(name)
                return {
                    map: engine.doc.getMap<unknown>(RECORDS_MAP),
                    noteWritten() {
                        if (noted) return
                        noted = true
                        index.add(name)
                    },
                    flush: () => engine.flush(),
                    release,
                    problem: () => null,
                }
            } catch (error) {
                release()
                throw error
            }
        },
        names: async (extensionId) => namesOf(index.names(), extensionId),
    }
}

/** A collection's file in a graph folder's `etherpk/`. */
export const personalRecordsFileName = (extensionId: string, collection: string): string => `records.${extensionId}.${collection}.json`

/** The extension and collection a name {@link personalRecordsFileName} wrote, or null. */
export function personalRecordsFromFileName(name: string): { extensionId: string; collection: string } | null {
    const match = /^records\.([a-z0-9-]+)\.([A-Za-z0-9._-]{1,64})\.json$/.exec(name)
    return match ? { extensionId: match[1], collection: match[2] } : null
}

/** The file's text: pretty-printed and newline-terminated, as the other files under `etherpk/`. */
export function personalRecordsFileText(records: Record<string, unknown>): string {
    return `${JSON.stringify({ version: 1, records }, null, 2)}\n`
}

/** The records a file holds; throws when it is not one this module wrote. */
export function readPersonalRecordsFile(text: string): Record<string, unknown> {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not a records file')
    const records = (parsed as { records?: unknown }).records
    if (typeof records !== 'object' || records === null || Array.isArray(records)) throw new Error('not a records file')
    return records as Record<string, unknown>
}

/** Every record of a Y.Map, as an object. */
export function recordsOf(map: Y.Map<unknown>): Record<string, unknown> {
    // `fromEntries` defines each key as its own property, so a key such as `__proto__` stays a record.
    return Object.fromEntries(map.entries())
}

const WRITE_DELAY_MS = 300

/** The origin of a change read from the file, which another tab wrote: never written back as this tab's own. */
const FROM_FILE = Symbol('personal records file')

/**
 * Run `work` holding the lock on one records file that every tab of this browser shares, so one
 * tab's read and write never interleave with another's. Where the browser has no Web Locks (a test
 * in Node), it simply runs.
 */
async function withFileLock(name: string, work: () => Promise<void>): Promise<void> {
    const locks = globalThis.navigator?.locks
    if (!locks) return work()
    for (let attempt = 1; ; attempt++) {
        let ran = false
        try {
            await locks.request(`etherpk-personal-records:${name}`, async () => {
                ran = true
                await work()
            })
            return
        } catch (error) {
            // A failure of the work itself is the caller's to report. The browser can also refuse to
            // run the callback it granted the lock to, while the page cannot run script (a native
            // dialog or a print preview is open): "The provided callback is no longer runnable."
            // Nothing was read or written then, so the lock is asked for again, a few times.
            if (ran || attempt >= LOCK_ATTEMPTS) throw error
            console.warn(`[personal-records] the lock on ${name} was granted while the page could not run its callback; asking again`, error)
            await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
        }
    }
}

/** How many times a write asks for the file's lock before it reports the browser's refusal. */
const LOCK_ATTEMPTS = 3

export interface FolderPersonalRecordsDeps {
    adapter: Pick<DirectoryAdapter, 'exists' | 'read' | 'write' | 'list'>
    /**
     * The graph the folder holds, as this browser names it. With a file's name it names the channel
     * on which the tabs that have the graph open tell each other of a write.
     */
    graphId: string
    /** Hear the page going out of sight or away, when a write still waiting must start at once. Returns the way to stop. */
    pageLeaving?: (listener: () => void) => () => void
    /** Hear the page coming back into sight, when the file may have been written elsewhere. Returns the way to stop. */
    pageShown?: (listener: () => void) => () => void
    /** Join `channel` with the browser's other tabs: `heard` is called when one of them tells of a write. */
    tabs?: (channel: string, heard: () => void) => TabsChannel
}

/** One tab's end of a channel between the tabs that have a records file open. */
export interface TabsChannel {
    /** Tell the other tabs the file was written. */
    tell(): void
    close(): void
}

/**
 * The page going out of sight (another tab, another app on a phone) or away (a reload, the tab
 * closed): a change still waiting out its write delay would be lost with the page, so its write is
 * started then. The browser lets a write started then finish while the page is only hidden. It
 * promises nothing to a page that is closing, so a change made in the last moments before a tab
 * closes can still be lost: an extension that must not lose one awaits the collection's `flush`.
 */
function pageLeaving(listener: () => void): () => void {
    const page = globalThis.document
    if (!page || typeof globalThis.addEventListener !== 'function') return () => {}
    const hidden = () => {
        if (page.visibilityState === 'hidden') listener()
    }
    page.addEventListener('visibilitychange', hidden)
    globalThis.addEventListener('pagehide', listener)
    return () => {
        page.removeEventListener('visibilitychange', hidden)
        globalThis.removeEventListener('pagehide', listener)
    }
}

/**
 * The page coming back into sight: while it was away another device (through a folder that
 * syncs), another app or another browser may have written the file, and none of them can tell
 * this tab.
 */
function pageShown(listener: () => void): () => void {
    const page = globalThis.document
    if (!page) return () => {}
    const shown = () => {
        if (page.visibilityState === 'visible') listener()
    }
    page.addEventListener('visibilitychange', shown)
    return () => page.removeEventListener('visibilitychange', shown)
}

/**
 * A `BroadcastChannel`, which reaches every other tab of this origin that opened the same name.
 * Where there is no page (a test in Node) or no BroadcastChannel, nobody is told.
 */
function tabsChannel(channel: string, heard: () => void): TabsChannel {
    if (!globalThis.document || typeof BroadcastChannel !== 'function') return { tell() {}, close() {} }
    const tabs = new BroadcastChannel(channel)
    tabs.onmessage = () => heard()
    return { tell: () => tabs.postMessage('written'), close: () => tabs.close() }
}

/** A failure whose message is the words for the person: `problem()` answers it. */
class RecordsFileError extends Error {}

const unreadable = (name: string, error: unknown): RecordsFileError =>
    new RecordsFileError(`etherpk/${name} could not be read (${error instanceof Error ? error.message : String(error)}), so changes to these records are not being saved. Fix or remove the file, then open the graph again.`)

const unsaved = (name: string, error: unknown): RecordsFileError =>
    new RecordsFileError(`Your records could not be saved to etherpk/${name} (${error instanceof Error ? error.message : String(error)}).`)

/**
 * A folder graph's collections, one file each. A file that is there but cannot be read is never
 * written over: writes to it are refused with the reason, as `file-pdf-state.ts` refuses, because
 * the next write would replace what the person made with an empty collection.
 *
 * A tab learns what was written elsewhere in three ways: when it writes (it reads the file first),
 * when another tab of this browser tells it of a write (`tabs`), and when the page comes back into
 * sight (`pageShown`), which is how a write by another device or app is found. Another app that
 * writes while the page stays in sight is found at the next of those.
 */
export function folderPersonalRecords(deps: FolderPersonalRecordsDeps): PersonalRecordsBackend {
    const { adapter } = deps
    /** Each open collection once, however many times it is opened, so two copies never race to write. */
    const open = new Map<string, { backing: Promise<CollectionBacking>; users: number }>()

    async function load(extensionId: string, collection: string, key: string): Promise<CollectionBacking> {
        const name = personalRecordsFileName(extensionId, collection)
        const doc = new Y.Doc()
        const map = doc.getMap<unknown>(RECORDS_MAP)
        /** The records the file holds now, none where there is no file. Throws the words for the person. */
        const readFile = async (): Promise<Map<string, unknown>> => {
            try {
                if (!(await adapter.exists('etherpk', name))) return new Map()
                return new Map(Object.entries(readPersonalRecordsFile((await adapter.read('etherpk', name)).text)))
            } catch (error) {
                throw unreadable(name, error)
            }
        }
        /** Why writes are refused just now: the file cannot be read, or the last write of it failed. */
        let problem: string | null = null
        try {
            const records = await readFile()
            // Before the write-back below is attached, so reading the file never writes it.
            doc.transact(() => {
                for (const [k, value] of records) map.set(k, value)
            })
        } catch (error) {
            problem = (error as Error).message
        }
        let timer: ReturnType<typeof setTimeout> | undefined
        /** The keys this tab set or removed since its last write: its own changes, laid over the file. */
        const pending = new Set<string>()
        /** Every read and write of the file asked for so far, one after another. */
        let queue: Promise<unknown> = Promise.resolve()
        let released = false
        /**
         * Read the file, lay this tab's changes over it and write it back where there are any, and
         * take what the file holds into this tab, all under a lock the tabs share, so two tabs'
         * writes never cross. With no changes of this tab's it only reads. A change is this tab's
         * until its write succeeds: after a failure it waits for the next write.
         */
        const merge = async (): Promise<void> => {
            const own = new Set(pending)
            pending.clear()
            let held: Map<string, unknown>
            try {
                held = await readFile()
                if (own.size > 0) {
                    for (const key of own) {
                        if (map.has(key)) held.set(key, map.get(key))
                        else held.delete(key)
                    }
                    try {
                        await adapter.write('etherpk', name, personalRecordsFileText(Object.fromEntries(held)))
                    } catch (error) {
                        throw unsaved(name, error)
                    }
                }
            } catch (error) {
                for (const key of own) pending.add(key)
                throw error
            }
            // What was written elsewhere comes in as a remote change, never over one this tab made since.
            Y.transact(
                doc,
                () => {
                    for (const [key, value] of held) if (!own.has(key) && !pending.has(key) && JSON.stringify(map.get(key)) !== JSON.stringify(value)) map.set(key, value)
                    for (const key of [...map.keys()]) if (!held.has(key) && !pending.has(key)) map.delete(key)
                },
                FROM_FILE,
                false,
            )
            if (own.size > 0) tabs.tell()
        }
        /**
         * Bring this tab and the file together, after every read and write asked for before. A
         * success clears the problem, so a file fixed since, or a write that now succeeds, lets the
         * records be written again.
         */
        const sync = (): Promise<unknown> => {
            if (timer !== undefined) clearTimeout(timer)
            timer = undefined
            queue = queue.then(async () => {
                try {
                    await withFileLock(name, merge)
                    problem = null
                } catch (error) {
                    console.error('[personal-records] could not', pending.size > 0 ? 'write' : 'read', name, error)
                    // The lock itself refused: with nothing to write, the tab only keeps what it had read.
                    if (error instanceof RecordsFileError) problem = error.message
                    else if (pending.size > 0) problem = unsaved(name, error).message
                }
            })
            return queue
        }
        /** Write this tab's changes, where it has any. */
        const write = (): Promise<unknown> => (pending.size > 0 ? sync() : queue)
        /** Read the file again: something else may have written it. */
        const reread = (): void => {
            if (!released) void sync()
        }
        map.observe((event) => {
            if (event.transaction.origin === FROM_FILE) return
            for (const key of event.keysChanged) pending.add(key)
            if (timer === undefined) timer = setTimeout(() => void write(), WRITE_DELAY_MS)
        })
        const stopLeaving = (deps.pageLeaving ?? pageLeaving)(() => void write())
        const stopShown = (deps.pageShown ?? pageShown)(reread)
        const tabs = (deps.tabs ?? tabsChannel)(`etherpk-personal-records:${deps.graphId}:${name}`, reread)
        return {
            map,
            noteWritten() {},
            flush: async () => void (await write()),
            release() {
                const held = open.get(key)
                if (!held) return
                held.users -= 1
                if (held.users > 0) return
                open.delete(key)
                released = true
                stopLeaving()
                stopShown()
                // The channel stays open for the last write, which tells the other tabs as any write does.
                void write().then(() => {
                    tabs.close()
                    doc.destroy()
                })
            },
            problem: () => problem,
        }
    }

    return {
        problem: () => null,
        async open(extensionId, collection) {
            const key = `${extensionId}/${collection}`
            let held = open.get(key)
            if (!held) open.set(key, (held = { backing: load(extensionId, collection, key), users: 0 }))
            held.users += 1
            return held.backing
        },
        async names(extensionId) {
            // A listing that fails is the caller's to hear of. An empty answer would say the person
            // has no collections, and a caller that deletes every one would leave their files behind.
            const entries = await adapter.list('etherpk')
            const names = entries.flatMap((entry) => {
                const parsed = personalRecordsFromFileName(entry.name)
                return parsed && parsed.extensionId === extensionId ? [parsed.collection] : []
            })
            for (const key of open.keys()) if (key.startsWith(`${extensionId}/`)) names.push(key.slice(extensionId.length + 1))
            return [...new Set(names)].sort()
        },
    }
}


/**
 * A backend that asks which one the graph has at each call, making each once: the workspace opens
 * its storage and learns the person's member key around the time extensions start, so an extension
 * that opens a collection later still reaches the right store. `current` answers a key naming the
 * store (the same key, the same backend) and how to make it.
 */
export function currentPersonalRecords(current: () => { key: string; make: () => PersonalRecordsBackend }): PersonalRecordsBackend {
    let held: { key: string; backend: PersonalRecordsBackend } | undefined
    const backend = () => {
        const { key, make } = current()
        if (held?.key !== key) held = { key, backend: make() }
        return held.backend
    }
    return {
        problem: () => backend().problem(),
        open: (extensionId, collection) => backend().open(extensionId, collection),
        names: (extensionId) => backend().names(extensionId),
    }
}
