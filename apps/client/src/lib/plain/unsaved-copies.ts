/**
 * Copies of a [[Plain Folder]]'s [[Unsaved Edits]], kept on the device so a crash, a killed process or
 * a closed browser tab does not lose them (ADR 0235). Never in the folder: the folder holds only what
 * the person saved.
 *
 * A copy is the buffer's text and the text it was made over (`base`), so a folder that opens again
 * can tell edits made over the file as it still is from edits over a file another program has changed
 * since. A copy goes when the file is saved, its edits are discarded, or the folder is forgotten.
 *
 * Never kept: a [[Single File]]'s edits (nothing of a file opened on its own stays behind), and a file
 * whose text, saved or unsaved, is a [[Protected Document]]'s cipher fence. A Plain Folder cannot
 * unlock one, but its ciphertext is still not copied anywhere it was not put.
 */
import { type IDBPDatabase, openDB } from 'idb'

import { documentProtection } from '../document/protection/cipher-fence'
import { containsCipherFence } from '../document/protection/fence-info'
import { isClosedConnectionError } from '../storage/idb-connection'

export interface UnsavedCopy {
    path: string
    /** The buffer's text, line feeds only. */
    text: string
    /** The text the edits were made over, as the file was last read or saved. */
    base: string
}

/** Where copies are kept: a folder's copies by path. */
export interface UnsavedCopyBackend {
    list(folderId: string): Promise<UnsavedCopy[]>
    put(folderId: string, copy: UnsavedCopy): Promise<void>
    remove(folderId: string, path: string): Promise<void>
    removeFolder(folderId: string): Promise<void>
}

/** Whether `text` is a Protected Document: its whole body one cipher fence. */
export function isProtectedText(text: string): boolean {
    return containsCipherFence(text) && documentProtection(text).kind === 'document'
}

/** How long after an edit its copy is written: often enough that a crash loses little, rarely enough to cost nothing. */
export const COPY_DELAY_MS = 1_000

export interface UnsavedCopies {
    /** The file at `path` has these unsaved edits now, or none (null). Written after a short delay. */
    note(path: string, unsaved: { text: string; base: string } | null): void
    /** A file moved: its copy follows. */
    moved(from: string, to: string): void
    /** Write every pending copy now: the page is being hidden or closed. */
    flush(): Promise<void>
    /** The copies kept from before. */
    list(): Promise<UnsavedCopy[]>
    /** Remove every copy: Discard them, or Don't Save for the whole folder. */
    clear(): Promise<void>
    dispose(): void
}

export function createUnsavedCopies(folderId: string, backend: UnsavedCopyBackend, delayMs = COPY_DELAY_MS): UnsavedCopies {
    /** What each path should hold once written: a copy, or nothing. */
    const pending = new Map<string, UnsavedCopy | null>()
    let timer: ReturnType<typeof setTimeout> | null = null
    /** Writes in order, so a removal never lands before the copy it removes. */
    let chain: Promise<void> = Promise.resolve()

    const write = (): Promise<void> => {
        if (timer !== null) clearTimeout(timer)
        timer = null
        const batch = [...pending]
        pending.clear()
        chain = chain.then(async () => {
            for (const [path, copy] of batch) {
                try {
                    if (copy) await backend.put(folderId, copy)
                    else await backend.remove(folderId, path)
                } catch (error) {
                    // A copy that could not be kept is a smaller safety net, not a lost edit: the edit is still in its tab.
                    console.warn(`[plain-folder] the unsaved copy of ${path} could not be kept`, error)
                }
            }
        })
        return chain
    }
    const schedule = () => {
        if (timer === null) timer = setTimeout(() => void write(), delayMs)
    }

    return {
        note(path, unsaved) {
            const keep = unsaved !== null && !isProtectedText(unsaved.text) && !isProtectedText(unsaved.base)
            pending.set(path, keep ? { path, text: unsaved.text, base: unsaved.base } : null)
            schedule()
        },
        moved(from, to) {
            const isUnder = (path: string) => path === from || path.startsWith(`${from}/`)
            chain = chain.then(async () => {
                for (const copy of await backend.list(folderId)) {
                    if (!isUnder(copy.path)) continue
                    await backend.remove(folderId, copy.path)
                    await backend.put(folderId, { ...copy, path: to + copy.path.slice(from.length) })
                }
            }).catch((error: unknown) => console.warn('[plain-folder] the unsaved copies could not follow a move', error))
            for (const [path, copy] of [...pending]) {
                if (!isUnder(path)) continue
                pending.delete(path)
                const next = to + path.slice(from.length)
                pending.set(next, copy && { ...copy, path: next })
            }
        },
        flush: write,
        async list() {
            await chain
            return backend.list(folderId)
        },
        async clear() {
            pending.clear()
            if (timer !== null) clearTimeout(timer)
            timer = null
            chain = chain.then(() => backend.removeFolder(folderId))
            await chain
        },
        dispose() {
            if (timer !== null) clearTimeout(timer)
            timer = null
        },
    }
}

/** Copies kept nowhere: a Single File, or a person who saves as they type. */
export const NO_UNSAVED_COPIES: UnsavedCopies = {
    note() {},
    moved() {},
    flush: async () => {},
    list: async () => [],
    clear: async () => {},
    dispose() {},
}

/** Copies in memory, for tests and for a browser with no IndexedDB. */
export function memoryUnsavedCopyBackend(): UnsavedCopyBackend & { all: Map<string, Map<string, UnsavedCopy>> } {
    const all = new Map<string, Map<string, UnsavedCopy>>()
    const of = (folderId: string) => {
        let folder = all.get(folderId)
        if (!folder) all.set(folderId, (folder = new Map()))
        return folder
    }
    return {
        all,
        list: async (folderId) => [...of(folderId).values()],
        put: async (folderId, copy) => void of(folderId).set(copy.path, copy),
        remove: async (folderId, path) => void of(folderId).delete(path),
        removeFolder: async (folderId) => void all.delete(folderId),
    }
}

const DB_NAME = 'etherpk-unsaved-copies'
const STORE = 'copies'

let dbPromise: Promise<IDBPDatabase> | undefined

function db(): Promise<IDBPDatabase> {
    dbPromise ??= openDB(DB_NAME, 1, {
        upgrade(database) {
            const store = database.createObjectStore(STORE, { keyPath: ['folderId', 'path'] })
            store.createIndex('folderId', 'folderId')
        },
        blocking() {
            dbPromise = undefined
        },
        terminated() {
            dbPromise = undefined
        },
    })
    return dbPromise
}

/** Run against the database, once more on a connection the browser closed under it (ADR 0052). */
async function withDb<T>(run: (database: IDBPDatabase) => Promise<T>): Promise<T> {
    try {
        return await run(await db())
    } catch (error) {
        if (!isClosedConnectionError(error)) throw error
        dbPromise = undefined
        return run(await db())
    }
}

/** Copies in a database of their own, beside the Plain Folder registry's. Browser only. */
export function idbUnsavedCopyBackend(): UnsavedCopyBackend {
    return {
        list: (folderId) =>
            withDb(async (database) => {
                const rows = (await database.getAllFromIndex(STORE, 'folderId', folderId)) as (UnsavedCopy & { folderId: string })[]
                return rows.map(({ path, text, base }) => ({ path, text, base }))
            }),
        put: (folderId, copy) => withDb(async (database) => void (await database.put(STORE, { folderId, ...copy }))),
        remove: (folderId, path) => withDb(async (database) => void (await database.delete(STORE, [folderId, path]))),
        removeFolder: (folderId) =>
            withDb(async (database) => {
                const tx = database.transaction(STORE, 'readwrite')
                for (const key of await tx.store.index('folderId').getAllKeys(folderId)) await tx.store.delete(key)
                await tx.done
            }),
    }
}
