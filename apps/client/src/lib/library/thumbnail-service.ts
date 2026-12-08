/**
 * The open graph's {@link Thumbnails}, put together from the workspace's own parts: this
 * device's store, the Sync Server on a synced graph, and the drawing in `file-picture.ts`.
 */
import type { AssetStore } from '#lib/storage/fs/asset-store.js'
import type { GraphFile } from '#lib/storage/graph-files.js'
import { type ServerThumbnailDeps, readServerThumbnails, storeServerThumbnail } from '#lib/storage/synced/server-thumbnails.js'

import { THUMBNAIL_EDGE, filePictureBlob, hasFilePicture } from './file-picture.js'
import { kindOfFile } from './library-file-list.js'
import { openThumbnailCache } from './thumbnail-cache.js'
import { type Thumbnails, type ThumbnailRemote, createThumbnails } from './thumbnails.js'

export interface GraphThumbnailOptions {
    /** Names the graph in this device's store: its backend and id. */
    graphKey: string
    /** The open graph's asset store, which reads a file's bytes. */
    assets: () => AssetStore | null
    /** A synced graph's Sync Server. Absent on a folder graph, whose thumbnails stay on the device. */
    server?: ServerThumbnailDeps
}

function serverRemote(server: ServerThumbnailDeps): ThumbnailRemote {
    return {
        async read(ids) {
            const found = await readServerThumbnails(server, ids)
            return new Map([...found].map(([id, bytes]) => [id, new Blob([bytes as BlobPart], { type: 'image/webp' })]))
        },
        async store(id, picture) {
            await storeServerThumbnail(server, id, new Uint8Array(await picture.arrayBuffer()))
        },
    }
}

export function graphThumbnails(options: GraphThumbnailOptions): Thumbnails {
    return createThumbnails({
        cache: openThumbnailCache(options.graphKey),
        remote: options.server ? serverRemote(options.server) : undefined,
        resolve: async (file) => (await options.assets()?.resolve(file.ref))?.url ?? null,
        draw: (kind, url) => filePictureBlob(kind, url, THUMBNAIL_EDGE),
    })
}

/**
 * Draw a file's thumbnail as it is added, from the bytes in hand: the device that adds a file is
 * the one that makes its picture, so no other device reads the file to draw a list (ADR 0226).
 * `store.save` is wrapped in place, so everything that already holds the store adds files this way.
 *
 * The save answers as it always did. The picture is drawn after it, and a failure to draw one is
 * logged and changes nothing: another device draws its own when the file is first shown there.
 * A file the graph already held is left alone, since it has its picture or will get one when shown.
 */
export function drawThumbnailOnSave(store: AssetStore, thumbnails: () => Thumbnails | undefined, idOf: (ref: string) => string | null): void {
    const save = store.save.bind(store)
    store.save = async (file, onBytes) => {
        const saved = await save(file, onBytes)
        const id = saved.reused ? null : idOf(saved.ref)
        const added: GraphFile | null = id === null ? null : { id, ref: saved.ref, name: file.name, size: file.bytes.length }
        const service = thumbnails()
        if (added && service && hasFilePicture(kindOfFile(added))) {
            const url = URL.createObjectURL(new Blob([file.bytes], { type: file.type }))
            void service
                .added(added, url)
                .catch((error) => console.warn('[library] no thumbnail was drawn for an added file', error))
                .finally(() => URL.revokeObjectURL(url))
        }
        return saved
    }
}
