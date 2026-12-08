/**
 * A synced graph's [[Asset]]s as a flat list, named: the Sync Server's detailed listing with each
 * row's sealed metadata opened on this device.
 *
 * The server can enumerate a graph's assets and cannot read their names, which are sealed under
 * the graph's key. Its detailed listing hands the sealed metadata back a page at a time, so a
 * graph's files are named in a few requests. A Sync Server from before that listing answers the
 * plain one (ids and sizes), and each name is then read from the asset's own route, as the
 * orphan scan has always done: slower, and the same answer.
 *
 * Only an asset the server has finished storing is listed. One whose metadata this device cannot
 * open (a key it does not hold) is listed with an empty name, since it still exists and still
 * takes room.
 */

import { type KeyringSource, contextAad, fromBase64Url, keyForEpoch, keyringReader, openSymmetric } from '#lib/crypto/index.js'
import { mapWithPool } from '#lib/concurrency.js'
import type { GraphFile } from '#lib/storage/graph-files.js'
import type { SyncTokenSource } from '#lib/sync/sync-token.js'

import { serverAssetRef } from './server-asset-store'

export interface ServerFilesDeps {
    graphId: string
    baseUrl: string
    syncToken: SyncTokenSource
    /** The graph's keyring, which opens each asset's sealed metadata. */
    keyring: KeyringSource
    fetch?: typeof fetch
    /**
     * Told the rows of each listing as the server answered them, before any name is opened. The
     * workspace uses it for work that rides on a listing of every asset and needs none of the names.
     */
    onListed?: (rows: readonly ListedFileRow[]) => void
}

/** A row of the Sync Server's asset listing, as {@link ServerFilesDeps.onListed} is told it. */
export interface ListedFileRow {
    assetId: string
    status: string
    /** Whether the asset carries a dedup token (ADR 0053). A server that does not say is taken to. */
    hasDedupToken: boolean
}

/**
 * The Sync Server answered the listing with a refusal. Reaching no server at all is a different
 * failure (the fetch itself rejects), with a different thing for the person to do.
 */
export class FileListRefused extends Error {
    readonly status: number
    constructor(status: number) {
        super(`asset list failed: ${status}`)
        this.name = 'FileListRefused'
        this.status = status
    }
}

/** A row of the Sync Server's asset listing; the last two fields only from the detailed listing. */
interface ListedRow {
    assetId: string
    size: number
    status: string
    hasDedupToken?: boolean
    encryptedMetadata?: string
    createdAt?: string
    hasThumbnail?: boolean
}

/** Rows asked for in one page: the server's own default. */
const PAGE = 500
/** Pages read before giving up, so a server that never ends its listing cannot hold a caller for ever. */
const MAX_PAGES = 200

/** The name and hash an asset's uploader sealed, or null when this device cannot open the metadata. */
async function openMetadata(deps: ServerFilesDeps, assetId: string, sealed: string): Promise<{ name: string; hash?: string } | null> {
    try {
        const keyring = keyringReader(deps.keyring)()
        const { plaintext } = await openSymmetric({
            keyForEpoch: (id) => keyForEpoch(keyring, id),
            envelope: fromBase64Url(sealed),
            aad: contextAad('asset-meta', `graph:${deps.graphId}`, `id:${assetId}`),
        })
        const { name, hash } = JSON.parse(new TextDecoder().decode(plaintext)) as { name?: unknown; hash?: unknown }
        if (typeof name !== 'string' || name.trim() === '') return null
        return { name, ...(typeof hash === 'string' ? { hash } : {}) }
    } catch {
        return null
    }
}

/** A listed row as a file, with the name and hash its metadata gave, or unnamed when this device could not open it. */
function toGraphFile(row: ListedRow, metadata: { name: string; hash?: string } | null): GraphFile {
    const added = row.createdAt === undefined ? Number.NaN : Date.parse(row.createdAt)
    const file: GraphFile = {
        id: row.assetId,
        ref: metadata ? serverAssetRef(row.assetId, metadata.name) : `../assets/${row.assetId}`,
        name: metadata?.name ?? '',
        size: row.size,
    }
    if (!Number.isNaN(added)) file.added = added
    if (metadata?.hash) file.hash = metadata.hash
    if (row.hasThumbnail) file.hasThumbnail = true
    return file
}

/** Every finished asset of the graph, named, in name order (unnamed ones last, by id). */
export async function listServerFiles(deps: ServerFilesDeps): Promise<GraphFile[]> {
    const f = deps.fetch ?? fetch
    const base = `${deps.baseUrl.replace(/\/$/, '')}/api/v1/sync/assets/${deps.graphId}`
    const headers = async () => ({ 'x-sync-token': await deps.syncToken() })

    const rows: ListedRow[] = []
    let after: string | null = null
    for (let page = 0; page < MAX_PAGES; page += 1) {
        const res: Response = await f(`${base}?details=1&limit=${PAGE}${after ? `&after=${after}` : ''}`, { headers: await headers() })
        if (!res.ok) throw new FileListRefused(res.status)
        const body = (await res.json()) as { assets: ListedRow[]; next?: string | null }
        rows.push(...body.assets)
        // A Sync Server from before the detailed listing ignores the query and answers every row
        // at once with no `next`, so the loop ends here for it too.
        if (!body.next) break
        after = body.next
    }

    deps.onListed?.(rows.map((row) => ({ assetId: row.assetId, status: row.status, hasDedupToken: row.hasDedupToken ?? true })))

    /** A row's sealed metadata: from the detailed listing, or from the asset's own route on a server from before it. */
    const sealedOf = async (row: ListedRow): Promise<string | undefined> => {
        if (row.encryptedMetadata !== undefined) return row.encryptedMetadata
        try {
            const res = await f(`${base}/${row.assetId}`, { headers: await headers() })
            return res.ok ? ((await res.json()) as { encryptedMetadata?: string }).encryptedMetadata : undefined
        } catch {
            // Listed without a name.
            return undefined
        }
    }

    const complete = rows.filter((row) => row.status === 'complete')
    const files = await mapWithPool(
        complete,
        async (row): Promise<GraphFile> => {
            const sealed = await sealedOf(row)
            return toGraphFile(row, sealed === undefined ? null : await openMetadata(deps, row.assetId, sealed))
        },
        { limit: 4 },
    )
    return files.sort((a, b) => Number(a.name === '') - Number(b.name === '') || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}
