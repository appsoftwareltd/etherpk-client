/**
 * This device's store of thumbnails (`thumbnails.ts`), in IndexedDB: the picture drawn or read
 * for each file the [[Library]] has shown, so the grid draws again with nothing read. A folder
 * graph's thumbnails are kept nowhere else.
 *
 * A picture is plain here, as a folder graph's files and a synced graph's index are on this
 * device. The least recently used go once the store holds more than its limit.
 *
 * Where the browser gives no IndexedDB (a private window in some browsers), pictures are kept in
 * memory until the page closes: the grid still draws, and draws again from the files next time.
 */
import { createReopenableConnection, type ReopenableConnection } from '#lib/storage/idb-connection.js'

import type { ThumbnailCache } from './thumbnails.js'

const DB_NAME = 'etherpk-thumbnails'
const DB_VERSION = 1
const PICTURES = 'pictures'
const BY_USED = 'by_used'
/** Pictures kept across every graph on this device. At a few kilobytes each, tens of megabytes at most. */
export const THUMBNAIL_LIMIT = 4000
/** Puts between two checks of the limit. */
const EVICT_EVERY = 100

interface Row {
    key: string
    /** Null for a file known to give no picture. */
    picture: Blob | null
    usedAt: number
}

function request<T>(req: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
    })
}

function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION)
        req.onupgradeneeded = () => {
            const db = req.result
            if (!db.objectStoreNames.contains(PICTURES)) db.createObjectStore(PICTURES, { keyPath: 'key' }).createIndex(BY_USED, 'usedAt')
        }
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
    })
}

function memoryCache(): ThumbnailCache {
    const kept = new Map<string, Blob | null>()
    return { get: async (key) => kept.get(key), put: async (key, picture) => void kept.set(key, picture) }
}

/** The thumbnails kept for the graph `graphKey` names. Keys given to it are that graph's own. */
export function openThumbnailCache(graphKey: string, now: () => number = Date.now): ThumbnailCache {
    if (typeof indexedDB === 'undefined') return memoryCache()
    let connection: Promise<ReopenableConnection> | null = null
    const tx = (mode: IDBTransactionMode) => {
        connection ??= createReopenableConnection(openDb)
        return connection.then((c) => c.transaction([PICTURES], mode))
    }
    const keyOf = (key: string) => `${graphKey}\n${key}`
    let puts = 0

    /** Remove the least recently used pictures past the limit. */
    async function evict(): Promise<void> {
        const store = (await tx('readwrite')).objectStore(PICTURES)
        let over = (await request(store.count())) - THUMBNAIL_LIMIT
        if (over <= 0) return
        await new Promise<void>((resolve, reject) => {
            const cursor = store.index(BY_USED).openCursor()
            cursor.onerror = () => reject(cursor.error)
            cursor.onsuccess = () => {
                const at = cursor.result
                if (!at || over <= 0) return resolve()
                at.delete()
                over -= 1
                at.continue()
            }
        })
    }

    return {
        async get(key) {
            const store = (await tx('readwrite')).objectStore(PICTURES)
            const row = (await request(store.get(keyOf(key)))) as Row | undefined
            if (!row) return undefined
            // Used now, so it is not the next to go. Not awaited: the answer does not depend on it.
            store.put({ ...row, usedAt: now() } satisfies Row)
            return row.picture
        },
        async put(key, picture) {
            const store = (await tx('readwrite')).objectStore(PICTURES)
            await request(store.put({ key: keyOf(key), picture, usedAt: now() } satisfies Row))
            puts += 1
            if (puts % EVICT_EVERY === 0) await evict()
        },
    }
}
