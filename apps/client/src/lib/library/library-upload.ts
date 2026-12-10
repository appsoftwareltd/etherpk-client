/**
 * Adding files to a graph from the [[Library]]: each file is stored as an [[Asset]] and no
 * document is touched. An upload from an editor stores the file and writes its reference where
 * the caret is (`document/view/asset-upload.ts`); here there is no caret, and a file that no
 * document uses is an ordinary thing to keep (ADR 0225).
 *
 * The same rules as an upload from an editor otherwise: a picture is optimised unless the person
 * unticked the box ([[Image Optimisation]], ADR 0080), bytes the graph already holds are not
 * stored twice, encodes run one at a time, and cancelling keeps what was already stored.
 */

import { explainUploadFailure } from '#lib/storage/upload-failure.js'
import { runActivity } from '#lib/activity/store.js'
import type { Activity } from '#lib/activity/types.js'
import { mapWithPool } from '#lib/concurrency.js'
import type { UploadOutcome } from '#lib/document/view/asset-upload.js'
import { type ImageOptimizer, optimizeImage } from '#lib/document/view/image-optimize.js'
import { uploadDetail } from '#lib/document/view/upload-activity.js'
import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'

/** As an upload from an editor: six at once, and never more than this many bytes in memory. */
const UPLOAD_CONCURRENCY = 6
const MAX_UPLOAD_BYTES_IN_FLIGHT = 64 * 1024 * 1024

export interface LibraryUploadOptions {
    /** [[Image Optimisation]]. On unless the upload dialog's box was unticked. */
    optimizeImages?: boolean
    /** Test seam: the optimiser to apply. Defaults to the browser's. */
    optimizer?: ImageOptimizer
    onBytes?: (done: number, total: number) => void
    /** Each file's own progress, as an upload from an editor reports it (`UploadOptions.onFileBytes`). */
    onFileBytes?: (index: number, done: number, total: number) => void
    signal?: AbortSignal
}

export interface LibraryUpload extends UploadOutcome {
    /** What was stored or found already held, in the order the files were given. A cancelled upload holds what finished. */
    saved: SavedAsset[]
}

/** Store each file, in a pool. Rejects with the first failure, having stored what finished before it. */
export async function uploadToGraph(store: AssetStore, files: readonly File[], options: LibraryUploadOptions = {}): Promise<LibraryUpload> {
    const optimize = options.optimizeImages === false ? undefined : (options.optimizer ?? optimizeImage)
    let done = 0
    let total = files.reduce((sum, file) => sum + file.size, 0)
    const saved = new Map<number, SavedAsset>()
    const outcome: UploadOutcome = { uploaded: 0, reused: 0, cancelled: false, optimized: 0, givenBytes: 0, storedBytes: 0, queued: 0 }

    // One encode at a time, whatever the pool: a decoded picture is width × height × 4 bytes.
    let encodeTurn: Promise<unknown> = Promise.resolve()
    const encoded = (file: File) => {
        if (!optimize) return Promise.resolve({ file, optimized: false })
        const turn = encodeTurn.then(() => {
            if (options.signal?.aborted) throw options.signal.reason
            return optimize(file)
        })
        encodeTurn = turn.catch(() => undefined)
        return turn
    }

    try {
        await mapWithPool(
            files,
            async (file, index) => {
                options.onFileBytes?.(index, 0, file.size)
                const { file: stored, optimized } = await encoded(file)
                if (optimized) {
                    total -= file.size - stored.size
                    options.onBytes?.(done, total)
                }
                const bytes = new Uint8Array(await stored.arrayBuffer())
                let fileDone = 0
                const asset = await store.save({ name: stored.name, bytes, type: stored.type }, (delta) => {
                    done += delta
                    fileDone = Math.min(stored.size, fileDone + delta)
                    options.onBytes?.(done, total)
                    options.onFileBytes?.(index, fileDone, stored.size)
                })
                if (fileDone < stored.size) options.onFileBytes?.(index, stored.size, stored.size)
                saved.set(index, asset)
                outcome.uploaded += 1
                if (asset.reused) {
                    outcome.reused += 1
                } else {
                    outcome.givenBytes += file.size
                    outcome.storedBytes += stored.size
                    if (optimized) outcome.optimized += 1
                    if (asset.queued) outcome.queued += 1
                }
            },
            { limit: UPLOAD_CONCURRENCY, maxBytesInFlight: MAX_UPLOAD_BYTES_IN_FLIGHT, sizeOf: (file) => file.size, signal: options.signal },
        )
    } catch (error) {
        if (!options.signal?.aborted) throw error
        outcome.cancelled = true
    }
    return { ...outcome, saved: [...saved].sort(([a], [b]) => a - b).map(([, asset]) => asset) }
}

/**
 * Upload files to the graph as a background [[Activity]], which reports through a toast.
 * Resolves with the finished Activity and what was stored. It does not reject: a failed upload is
 * an Activity in the `failed` state, with what went wrong as its detail.
 */
export async function startLibraryUpload(
    store: AssetStore,
    files: readonly File[],
    options: Pick<LibraryUploadOptions, 'optimizeImages' | 'optimizer' | 'onFileBytes'> = {},
): Promise<{ activity: Activity; saved: SavedAsset[] }> {
    const total = files.reduce((sum, file) => sum + file.size, 0)
    const label = files.length === 1 ? files[0].name : `${files.length} files`
    let saved: SavedAsset[] = []
    const activity = await runActivity({
        kind: 'asset-upload',
        title: `Uploading ${label}`,
        phases: [{ label: 'Uploading', unit: 'bytes' }],
        run: async (handle) => {
            handle.beginPhase(0, total)
            const result = await uploadToGraph(store, files, {
                ...options,
                onBytes: (done, remaining) => handle.report({ phase: 0, done, total: remaining }),
                signal: handle.signal,
            }).catch((error: unknown) => {
                throw explainUploadFailure(error, files.map((file) => file.name))
            })
            saved = result.saved
            if (result.cancelled) return { state: 'partial', detail: `Cancelled after ${result.uploaded} of ${files.length}. What uploaded was kept.` }
            return { detail: uploadDetail(result) }
        },
    })
    return { activity, saved }
}
