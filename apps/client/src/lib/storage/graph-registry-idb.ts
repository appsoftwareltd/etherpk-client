/**
 * The IndexedDB persistence for the graph registry. A picked folder's
 * `FileSystemDirectoryHandle` is structured-cloneable in Chromium, so it survives a reload
 * here, which is what lets the picker reopen a graph without re-prompting for the folder
 * (only for permission). A folder inside the Origin Private File System is stored by its path
 * instead, because WebKit cannot store a handle at all (graph-registry-opfs-paths.ts).
 * Browser-only.
 */

import { type IDBPDatabase, openDB } from 'idb'

import {
    type GraphRecord,
    type GraphRegistry,
    type GraphStoragePort,
    createGraphRegistry,
} from './graph-registry'
import { withOpfsFoldersByPath } from './graph-registry-opfs-paths'
import { recoverableGraphRecord, withRegistrySafetyCopy } from './graph-registry-safety'
import { getOpfsRoot } from './fs/web-fs-adapter'
import { isClosedConnectionError } from './idb-connection'
import { createSafetyCopy } from './safety-copy'
import { reportStorageRecovery } from './storage-recovery'
import { readSyncAccounts } from '#lib/sync/account-scope.js'

const DB_NAME = 'etherpk'
const DB_VERSION = 1
const STORE = 'graphs'

let dbPromise: Promise<IDBPDatabase> | undefined
/** The resolved handle, kept so `blocking` can release it synchronously. */
let opened: IDBPDatabase | undefined

/**
 * Drop the memoised connection so the next call opens a fresh one. The connection used to be
 * memoised for the page's lifetime, so once the browser closed it (a version change from
 * another tab, storage eviction, a discarded tab restored) every registry read threw
 * InvalidStateError until a reload; `/dashboard` then rendered an empty list (2026-09-01).
 */
function forgetConnection(): void {
    dbPromise = undefined
    opened = undefined
}

/**
 * The stored database is NEWER than this build asks for. IndexedDB refuses that open outright,
 * and the refusal is fatal in the wrong way: `/dashboard` renders empty and every graph the person
 * has looks deleted, when nothing has been touched.
 *
 * It happens whenever a browser has run a later client than the one now serving it - a rollback,
 * a dev branch, two builds on one origin. This build only ever reads the store it already knows,
 * and a later version can only have added to the schema, so attaching to whatever is there is
 * both safe and the only answer that shows the person their graphs.
 */
function isNewerDatabaseError(error: unknown): boolean {
    return (error as DOMException | null)?.name === 'VersionError'
}

async function openRegistryDatabase(): Promise<IDBPDatabase> {
    const shared = {
        // Another tab is upgrading or deleting the database. Holding the handle would
        // block it (and hang that tab); release it now and reopen on the next call.
        blocking() {
            const stale = opened
            forgetConnection()
            stale?.close()
        },
        // The browser closed the connection abnormally. The wrapped handle is dead.
        terminated: forgetConnection,
    }
    try {
        return await openDB(DB_NAME, DB_VERSION, {
            upgrade(database) {
                if (!database.objectStoreNames.contains(STORE)) {
                    database.createObjectStore(STORE, { keyPath: 'id' })
                }
            },
            ...shared,
        })
    } catch (error) {
        if (!isNewerDatabaseError(error)) throw error
        return openDB(DB_NAME, undefined, shared)
    }
}

function db(): Promise<IDBPDatabase> {
    if (!dbPromise) {
        const pending = openRegistryDatabase()
        dbPromise = pending
        pending.then(
            (database) => {
                if (dbPromise === pending) opened = database
            },
            () => {
                // A failed open must not be memoised, or the registry stays broken for the
                // page's lifetime over what may have been a one-off.
                if (dbPromise === pending) forgetConnection()
            },
        )
    }
    return dbPromise
}

/**
 * Run one registry operation, going through a single reopen if the handle turned out to be
 * closed without either callback above having fired yet.
 */
async function withRegistry<T>(work: (database: IDBPDatabase) => Promise<T>): Promise<T> {
    try {
        return await work(await db())
    } catch (error) {
        if (!isClosedConnectionError(error)) throw error
        forgetConnection()
        return work(await db())
    }
}

/** The raw IndexedDB port (store `graphs`, keyPath `id`), before the safety copy. */
function createRawIdbGraphStoragePort(): GraphStoragePort {
    return {
        getAll() {
            return withRegistry(async (database) => (await database.getAll(STORE)) as GraphRecord[])
        },
        put(record) {
            return withRegistry(async (database) => {
                await database.put(STORE, record)
            })
        },
        putIfAbsent(record) {
            // `add` is IndexedDB's own "only if the key is free": the look and the write are one
            // request, so two tabs adding one id leave the first record whole.
            return withRegistry(async (database) => {
                try {
                    await database.add(STORE, record)
                    return true
                } catch (error) {
                    if ((error as DOMException | null)?.name === 'ConstraintError') return false
                    throw error
                }
            })
        },
        delete(id) {
            return withRegistry(async (database) => {
                await database.delete(STORE, id)
            })
        },
    }
}

/**
 * A {@link GraphStoragePort} backed by IndexedDB, with every Server record also kept in the
 * `localStorage` safety copy and restored from it when IndexedDB has lost it (`safety-copy.ts`
 * says why a browser does that). Filesystem records are IndexedDB-only: their folder handle
 * cannot live anywhere else.
 */
export function createIdbGraphStoragePort(): GraphStoragePort {
    return withRegistrySafetyCopy(
        withOpfsFoldersByPath(createRawIdbGraphStoragePort(), getOpfsRoot),
        createSafetyCopy('graphs', recoverableGraphRecord),
        (restored) => reportStorageRecovery({ kind: 'graphs', restored: restored.map((record) => record.name) }),
    )
}

/** The graph registry, persisted in IndexedDB. */
export function createIdbGraphRegistry(): GraphRegistry {
    return createGraphRegistry(createIdbGraphStoragePort(), {
        serverScopes: readSyncAccounts,
    })
}

// queryPermission / requestPermission are part of the File System Access API but
// not yet in the TS DOM lib; declare the slice we use.
interface PermissionableHandle {
    queryPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
    requestPermission?(descriptor: { mode: 'read' | 'readwrite' }): Promise<PermissionState>
}

/**
 * Ensure read/write permission on a persisted handle. `requestPermission` must be
 * called from a user gesture, so the caller (the picker / "Grant access" button)
 * guarantees one, and it throws a `SecurityError` without one. A caller that may have none
 * uses `tryEnsurePermission`. Returns whether permission is granted.
 */
export async function ensurePermission(
    handle: unknown,
    mode: 'read' | 'readwrite' = 'readwrite',
): Promise<boolean> {
    const h = handle as PermissionableHandle
    if (!h.queryPermission) return true // no permission model (e.g. OPFS): always usable
    if ((await h.queryPermission({ mode })) === 'granted') return true
    if (!h.requestPermission) return false
    return (await h.requestPermission({ mode })) === 'granted'
}

/**
 * `ensurePermission` for a caller that may have no user gesture behind it, such as an open that a
 * page load started. The browser answers a request with no gesture by throwing `SecurityError`
 * rather than by asking, which for this caller means the same as a refusal: not granted, so offer
 * a button. Any other failure is a fault with the folder and still throws.
 */
export async function tryEnsurePermission(
    handle: unknown,
    mode: 'read' | 'readwrite' = 'readwrite',
): Promise<boolean> {
    try {
        return await ensurePermission(handle, mode)
    } catch (error) {
        if (error instanceof Error && error.name === 'SecurityError') return false
        throw error
    }
}

/**
 * Whether a persisted handle is already usable, without asking. Anything resuming on page load
 * has no user gesture, so it can only take what it already has: prompting from there would either
 * throw or, worse, put a permission dialog in front of someone who did nothing to ask for one.
 */
export async function hasPermission(
    handle: unknown,
    mode: 'read' | 'readwrite' = 'readwrite',
): Promise<boolean> {
    const h = handle as PermissionableHandle
    if (!h.queryPermission) return true
    return (await h.queryPermission({ mode })) === 'granted'
}
