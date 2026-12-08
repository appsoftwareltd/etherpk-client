/**
 * The thumbnails of a graph's files: the small picture the [[Library]]'s grid draws for each
 * (`file-picture.ts` says which kinds have one).
 *
 * A thumbnail is looked for in the cheapest place first:
 *
 * 1. This device's own store of thumbnails (`thumbnail-cache.ts`).
 * 2. The Sync Server, on a synced graph, when the listing says the file has one (ADR 0226). The
 *    device that added the file made it, so no other device reads the file to draw a list.
 * 3. Drawn here from the file, when the file is small enough to read for the purpose. On a synced
 *    graph the picture is then stored for every other device.
 *
 * A file too large to read for a picture is left without one until the device that holds it
 * draws it: adding a file draws its thumbnail from the bytes in hand ({@link Thumbnails.added}),
 * whatever its size.
 *
 * A file that gives no picture (a PDF that asks for a password, an EBook with no cover) is
 * remembered as having none, so it is read once and not each time the grid is drawn.
 *
 * Each file is looked for once however many callers ask, and at most two pictures are drawn at a
 * time: drawing reads the whole file.
 */
import type { FileKind, GraphFile } from '#lib/storage/graph-files.js'

import { hasFilePicture } from './file-picture.js'
import { kindOfFile } from './library-file-list.js'

/** The largest file read to draw a thumbnail for a file some other device added. */
export const MAX_DRAW_BYTES = 25 * 1024 * 1024
/** Pictures drawn at once. */
const DRAW_LIMIT = 2
/** No picture can be had just now, which is not the same as the file having none. */
const LATER: unique symbol = Symbol('later')

/** This device's store of thumbnails. `null` is a file known to give no picture. */
export interface ThumbnailCache {
    /** The picture kept under `key`, null for a file known to have none, undefined when nothing is kept. */
    get(key: string): Promise<Blob | null | undefined>
    put(key: string, picture: Blob | null): Promise<void>
}

/** The Sync Server's thumbnails, on a synced graph. */
export interface ThumbnailRemote {
    /** The pictures the server holds for these files, by id. */
    read(ids: readonly string[]): Promise<Map<string, Blob>>
    store(id: string, picture: Blob): Promise<void>
}

export interface ThumbnailDeps {
    cache: ThumbnailCache
    remote?: ThumbnailRemote
    /** The address a file's bytes are at, or null when the graph cannot give them just now. */
    resolve(file: GraphFile): Promise<string | null>
    /** Draw the picture for a file of `kind` from the address of its bytes. Null: it gives none. */
    draw(kind: FileKind, url: string): Promise<Blob | null>
    maxDrawBytes?: number
    /** Wait before one request for the thumbnails asked for together. A test passes its own. */
    gather?: () => Promise<void>
}

export interface Thumbnails {
    /** The picture for `file`, or null when it has none or none can be had yet. */
    get(file: GraphFile): Promise<Blob | null>
    /** `file` was just added on this device and its bytes are at `url`: draw and keep its picture now. */
    added(file: GraphFile, url: string): Promise<void>
}

/**
 * What a file's picture is kept under on this device. A synced graph's file never changes under
 * its id. A folder's file can be replaced under its name, so its size and modified time are part
 * of the key.
 */
export function thumbnailKey(file: GraphFile, synced: boolean): string {
    return synced ? file.id : `${file.id}|${file.size ?? ''}|${file.added ?? ''}`
}

export function createThumbnails(deps: ThumbnailDeps): Thumbnails {
    const synced = deps.remote !== undefined
    const maxDrawBytes = deps.maxDrawBytes ?? MAX_DRAW_BYTES
    const gather = deps.gather ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
    /** Each file's answer, by key, from the first ask on. */
    const asked = new Map<string, Promise<Blob | null>>()

    // Drawing reads whole files, so only a few run at once and the rest wait their turn.
    let drawing = 0
    const waiting: (() => void)[] = []
    async function inTurn<T>(task: () => Promise<T>): Promise<T> {
        if (drawing >= DRAW_LIMIT) await new Promise<void>((resolve) => waiting.push(resolve))
        drawing += 1
        try {
            return await task()
        } finally {
            drawing -= 1
            waiting.shift()?.()
        }
    }

    // The files asked for in the same moment are read from the server in one request.
    type Batch = { ids: string[]; answer: Promise<Map<string, Blob>> }
    let batch: Batch | null = null
    function fromServer(id: string): Promise<Blob | null> {
        const remote = deps.remote
        if (!remote) return Promise.resolve(null)
        let open = batch
        if (!open) {
            const ids: string[] = []
            const mine: Batch = {
                ids,
                answer: gather().then(() => {
                    // Closed before it is sent: a file asked for from here on starts the next request.
                    if (batch === mine) batch = null
                    return remote.read(ids)
                }),
            }
            open = batch = mine
        }
        open.ids.push(id)
        return open.answer.then(
            (found) => found.get(id) ?? null,
            (error) => {
                console.warn('[library] the thumbnails could not be read from the Sync Server', error)
                return null
            },
        )
    }

    /** Draw from `url`, keep the answer on this device, and store a picture for the other devices. */
    async function drawAndKeep(file: GraphFile, key: string, url: string): Promise<Blob | null> {
        const picture = await inTurn(() => deps.draw(kindOfFile(file), url))
        await deps.cache.put(key, picture).catch((error) => console.warn('[library] a thumbnail could not be kept on this device', error))
        if (picture && deps.remote) {
            // The picture is on this device either way. Another device draws its own if this fails.
            void deps.remote.store(file.id, picture).catch((error) => console.warn('[library] a thumbnail could not be stored on the Sync Server', error))
        }
        return picture
    }

    /** The picture, null for a file that gives none, or `LATER` when none can be had just now. */
    async function find(file: GraphFile, key: string): Promise<Blob | null | typeof LATER> {
        const kept = await deps.cache.get(key).catch(() => undefined)
        if (kept !== undefined) return kept
        if (file.hasThumbnail) {
            const sent = await fromServer(file.id)
            if (sent) {
                await deps.cache.put(key, sent).catch(() => {})
                return sent
            }
        }
        if (file.size !== undefined && file.size > maxDrawBytes) return LATER
        const url = await deps.resolve(file).catch(() => null)
        return url === null ? LATER : drawAndKeep(file, key, url)
    }

    /**
     * One look for a file, shared by everyone who asks while it runs and after it answers. A look
     * that could not answer (the file too large, the graph unable to give it, a draw that threw)
     * is forgotten, so the next ask looks again: none of those is "this file has no picture".
     */
    function once(key: string, look: () => Promise<Blob | null | typeof LATER>): Promise<Blob | null> {
        const answer: Promise<Blob | null> = look()
            .catch((error): Blob | null | typeof LATER => {
                console.warn('[library] a thumbnail could not be made', error)
                return LATER
            })
            .then((found): Blob | null => {
                if (found !== LATER) return found
                if (asked.get(key) === answer) asked.delete(key)
                return null
            })
        asked.set(key, answer)
        return answer
    }

    return {
        get(file) {
            if (!hasFilePicture(kindOfFile(file))) return Promise.resolve(null)
            const key = thumbnailKey(file, synced)
            return asked.get(key) ?? once(key, () => find(file, key))
        },
        async added(file, url) {
            if (!hasFilePicture(kindOfFile(file))) return
            const key = thumbnailKey(file, synced)
            await once(key, () => drawAndKeep(file, key, url))
        },
    }
}
