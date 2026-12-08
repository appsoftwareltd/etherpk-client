/**
 * A synced graph's thumbnails on the Sync Server (ADR 0226): the small picture that stands for an
 * [[Asset]], sealed under the graph's key on this device before it is sent, as the asset's
 * metadata is. The server stores the ciphertext beside the asset and cannot read it.
 *
 * A thumbnail is bound to its graph and its asset, so the server cannot hand one asset's picture
 * back as another's. One this device cannot open (a key it does not hold) is treated as absent.
 */
import { type KeyringSource, contextAad, currentEpoch, fromBase64Url, keyForEpoch, keyringReader, openSymmetric, sealSymmetric, toBase64Url } from '#lib/crypto/index.js'
import type { SyncTokenSource } from '#lib/sync/sync-token.js'

export interface ServerThumbnailDeps {
    graphId: string
    baseUrl: string
    syncToken: SyncTokenSource
    keyring: KeyringSource
    fetch?: typeof fetch
}

/** The most thumbnails the server answers in one request. */
export const THUMBNAIL_READ_BATCH = 50
/** The largest picture sent. The server refuses a larger one, and a 320px picture is far below it. */
export const MAX_THUMBNAIL_BYTES = 64 * 1024

const aad = (graphId: string, assetId: string) => contextAad('asset-thumb', `graph:${graphId}`, `id:${assetId}`)
const base = (deps: ServerThumbnailDeps) => `${deps.baseUrl.replace(/\/$/, '')}/api/v1/sync/assets/${deps.graphId}`

/**
 * Seal `picture` and store it as the thumbnail of `assetId`. False when it was not stored and
 * never will be as it is: the picture is too large, or the server holds no such asset. Throws
 * when the server could not be reached or refused for another reason, so the caller may try again.
 */
export async function storeServerThumbnail(deps: ServerThumbnailDeps, assetId: string, picture: Uint8Array): Promise<boolean> {
    if (picture.length === 0 || picture.length > MAX_THUMBNAIL_BYTES) return false
    const ring = keyringReader(deps.keyring)()
    const epoch = currentEpoch(ring)
    const sealed = await sealSymmetric({ key: epoch.key, epochId: epoch.epochId, plaintext: picture, aad: aad(deps.graphId, assetId) })
    const res = await (deps.fetch ?? fetch)(`${base(deps)}/${assetId}/thumbnail`, {
        method: 'PUT',
        headers: { 'x-sync-token': await deps.syncToken(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ encryptedThumbnail: toBase64Url(sealed) }),
    })
    // 404: the asset is gone, or this Sync Server is from before thumbnails. 413: too large for it.
    if (res.status === 404 || res.status === 413) return false
    if (!res.ok) throw new Error(`thumbnail store failed: ${res.status}`)
    return true
}

/**
 * The thumbnails of `assetIds` that the server holds and this device can open, by asset id. An
 * asset with none is left out. A Sync Server from before thumbnails answers its plain listing,
 * which names none.
 */
export async function readServerThumbnails(deps: ServerThumbnailDeps, assetIds: readonly string[]): Promise<Map<string, Uint8Array>> {
    const found = new Map<string, Uint8Array>()
    const ring = keyringReader(deps.keyring)
    for (let at = 0; at < assetIds.length; at += THUMBNAIL_READ_BATCH) {
        const ids = assetIds.slice(at, at + THUMBNAIL_READ_BATCH)
        const res = await (deps.fetch ?? fetch)(`${base(deps)}?thumbnails=${ids.join(',')}`, { headers: { 'x-sync-token': await deps.syncToken() } })
        if (!res.ok) throw new Error(`thumbnail read failed: ${res.status}`)
        const body = (await res.json()) as { thumbnails?: { assetId: string; encryptedThumbnail: string }[] }
        for (const row of body.thumbnails ?? []) {
            try {
                const { plaintext } = await openSymmetric({
                    keyForEpoch: (id) => keyForEpoch(ring(), id),
                    envelope: fromBase64Url(row.encryptedThumbnail),
                    aad: aad(deps.graphId, row.assetId),
                })
                found.set(row.assetId, plaintext)
            } catch {
                // Not ours to open, or not this asset's: absent.
            }
        }
    }
    return found
}
