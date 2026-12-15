/**
 * The files of the extensions a Native App installed from the Extension Directory, kept on the device
 * so they start offline (ADR 0243). In a browser the service worker keeps what the page fetched; a
 * Native App has none, and its releases come from another origin, its deployment's Release Store.
 *
 * A file is read from the device first, and fetched from the Release Store when the device does not
 * hold it, then kept. A release's address names it by the hash of its files (`releaseBase`), so what
 * is kept under it never changes: there is nothing to check for staleness. A release taken out of the
 * Directory, replaced or removed has its files forgotten (`forget`).
 */
import { openDB } from 'idb'

/** Where the texts are kept: IndexedDB in the app, a map in tests. */
export interface TextStore {
    get(path: string): Promise<string | undefined>
    put(path: string, text: string): Promise<void>
    /** Remove every text kept under a path that starts with `prefix`. */
    removeUnder(prefix: string): Promise<void>
}

export interface ReleaseFiles {
    /** A release file's text, from the device or the Release Store. Throws, saying why, when it can be had from neither. */
    text(path: string): Promise<string>
    /** Forget the files of release `key` of extension `id`. */
    forget(id: string, key: string): Promise<void>
}

/** `/extensions/<id>/<key>/<file…>`, with no part that climbs out. */
const RELEASE_FILE = /^\/extensions\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}\/(?:[^/]+\/)*[^/]+$/

export function createReleaseFiles(options: { origin: string; fetch?: typeof fetch; store: TextStore }): ReleaseFiles {
    const fetcher = options.fetch ?? ((input, init) => fetch(input, init))
    const { store } = options
    return {
        async text(path) {
            if (!RELEASE_FILE.test(path) || path.split('/').some((part) => part === '..' || part === '.')) throw new Error(`${path} is not a file of a release.`)
            const kept = await store.get(path)
            if (kept !== undefined) return kept
            let response: Response
            try {
                response = await fetcher(`${options.origin}${path}`, { cache: 'no-cache' })
            } catch {
                throw new Error('The Release Store could not be reached, and this device does not hold the file yet. Check your connection and try again.')
            }
            if (!response.ok) throw new Error(await refusal(response))
            const text = await response.text()
            await store.put(path, text)
            return text
        },
        forget: (id, key) => store.removeUnder(`/extensions/${id}/${key}/`),
    }
}

async function refusal(response: Response): Promise<string> {
    try {
        const body = (await response.json()) as { message?: unknown }
        if (typeof body.message === 'string' && body.message !== '') return body.message
    } catch {
        // Not JSON: say what the status says.
    }
    return `The Release Store answered ${response.status}.`
}

/** A store in memory, for tests. */
export function memoryTextStore(): TextStore {
    const texts = new Map<string, string>()
    return {
        get: async (path) => texts.get(path),
        put: async (path, text) => {
            texts.set(path, text)
        },
        removeUnder: async (prefix) => {
            for (const path of [...texts.keys()]) if (path.startsWith(prefix)) texts.delete(path)
        },
    }
}

const DB_NAME = 'etherpk-release-files'
const STORE = 'files'

/** The device's store, in IndexedDB. */
export function indexedDbTextStore(): TextStore {
    const db = openDB(DB_NAME, 1, {
        upgrade(database) {
            database.createObjectStore(STORE)
        },
    })
    return {
        get: async (path) => (await (await db).get(STORE, path)) as string | undefined,
        put: async (path, text) => {
            await (await db).put(STORE, text, path)
        },
        removeUnder: async (prefix) => {
            // Every key under the prefix: keys sort as strings, and none under it sorts past prefix + U+FFFF.
            await (await db).delete(STORE, IDBKeyRange.bound(prefix, `${prefix}￿`))
        },
    }
}
