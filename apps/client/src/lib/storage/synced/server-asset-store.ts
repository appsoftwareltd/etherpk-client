/**
 * Encrypted asset store for a Server-backed graph (ADR 0027). Assets are chunked and each
 * chunk AEAD-encrypted under a random per-asset key; that key (plus filename, MIME, and the
 * plaintext content hash for within-graph dedup) travels inside metadata encrypted under the
 * graph epoch key. The server stores only ciphertext + presigns S3 access — bytes go
 * client ↔ S3 directly, never through the app process, and object keys use a RANDOM asset id
 * so the layout leaks nothing.
 *
 * Implements the same AssetStore surface as the Filesystem store; framework-free, fetch injected.
 */
import {
    type GraphKeyring,
    type KeyringSource,
    assetDedupToken,
    contextAad,
    currentEpoch,
    deriveAssetDedupSecret,
    fromBase64Url,
    keyForEpoch,
    keyringReader,
    openSymmetric,
    randomBytes,
    sealSymmetric,
    toBase64Url,
    utf8,
} from '#lib/crypto/index.js'
import { withRetry, type RetryOptions } from '#lib/retry.js'
import { AssetIntegrityError, AssetUnavailableError, mimeTypeForExt } from '#lib/storage/fs/asset-store.js'
import {
    ASSET_CHUNK_PLAINTEXT_BYTES,
    assetChunkCount,
    quotaErrorResponseSchema,
    type QuotaErrorCode,
} from '@appsoftwareltd/etherpk-shared'
import type { AssetBytes, AssetStore, ResolvedAsset, SavedAsset } from '#lib/storage/fs/asset-store.js'
import type { SyncTokenSource } from '#lib/sync/sync-token.js'
import type { AssetCopies, SealedAsset } from './asset-copies'

/**
 * ADR 0027 specifies fixed chunks "of order 1-4 MiB", one AEAD envelope each: the envelope is
 * the unit of decryption, so it bounds resumable and ranged transfer. 4 MiB is the top of that
 * band - a quarter of the objects, presigned URLs and R2 write operations of 1 MiB, while a
 * retry after a blip still re-sends only 4 MiB. Read-side reassembly derives lengths from the
 * chunks themselves, so raising this does not disturb assets already stored at 1 MiB.
 */
// Shared with the Sync Server, which derives the chunk count and each chunk's exact signed
// Content-Length from the same constant. The two must not drift.
const CHUNK_SIZE = ASSET_CHUNK_PLAINTEXT_BYTES
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'])

/**
 * The server declined this asset on policy, not on luck: the response carried a
 * `quota_denied` code. Retrying changes nothing, so the caller decides between skipping the
 * asset and abandoning the run, which is a different question per code - a file over the
 * per-asset limit is one asset's problem, an exhausted account is every asset's problem.
 */
export class AssetRefusedError extends Error {
    readonly name = 'AssetRefusedError'

    constructor(readonly code: QuotaErrorCode, message: string = refusalMessage(code)) {
        super(message)
    }

    /** True when only THIS asset is refused; anything else condemns the rest of the run too. */
    get isPerAsset(): boolean {
        return this.code === 'asset_size_limit' || this.code === 'asset_chunk_limit'
    }
}

/**
 * Turn a refused begin into the most specific error available. A quota refusal names the policy
 * that declined it, so the import can say "over your plan's per-file limit" rather than "403",
 * and can tell a single oversized file apart from an account with no room left.
 */
async function beginFailure(res: Response): Promise<Error> {
    if (res.status === 403) {
        const parsed = quotaErrorResponseSchema.safeParse(await res.json().catch(() => null))
        if (parsed.success) return new AssetRefusedError(parsed.data.code)
    }
    return new HttpFailure(res.status, `asset begin failed: ${res.status}`)
}

function refusalMessage(code: QuotaErrorCode): string {
    switch (code) {
        case 'asset_size_limit':
            return "it is larger than your plan's limit for a single file"
        case 'asset_chunk_limit':
            return "it needs more parts than your plan allows for a single file"
        case 'owned_storage_limit':
            return 'your account has no storage left'
        case 'entitlement_inactive':
            return 'your plan is not active for new uploads'
        default:
            return `your plan refused it (${code})`
    }
}

/**
 * An HTTP response the upload could not use; carries the status so retry can judge it. Its message
 * names the request and the status for the console, never for a person: `upload-failure.ts` says
 * what happened in plain words.
 */
export class HttpFailure extends Error {
    readonly name = 'HttpFailure'

    constructor(
        readonly status: number,
        message: string,
    ) {
        super(message)
    }
}

/**
 * Worth another attempt? Anything that never reached a status (a dropped connection, and
 * also a CORS refusal - indistinguishable in the browser, so it costs a few seconds before
 * the same named error) plus the statuses that mean "not your fault, try again". A 401 is
 * retryable BECAUSE the retry presents a freshly minted token; the arm below forces one.
 */
function isTransient(error: unknown): boolean {
    if (!(error instanceof HttpFailure)) return true
    return isTransientStatus(error.status)
}

/** "Not your fault, try again": a 401 only once a fresh token has been presented. */
function isTransientStatus(status: number): boolean {
    return status === 401 || status === 408 || status === 429 || status >= 500
}

/**
 * The Sync Server gave no answer about an upload, once its retries were spent: the connection
 * failed, or it answered with a status that means "try again later". A refusal (the plan, the
 * account, the graph) and a cancellation are answers, and a file is never queued for them.
 */
function cannotReach(error: unknown): boolean {
    if (error instanceof AssetRefusedError) return false
    if (error instanceof DOMException && error.name === 'AbortError') return false
    if (error instanceof HttpFailure) return error.status === 408 || error.status === 429 || error.status >= 500
    return true
}

/** What sending the queued uploads came to. */
export interface QueuedUploads {
    sent: number
    /** Still queued: the server could not be reached, or refused the first of them. */
    waiting: number
    /** Why the server refused, when it did; absent when it could not be reached. */
    refusal?: Error
}

/** The Server Backend's asset store, which can also send what it queued with no network (ADR 0143). */
export interface ServerAssetStore extends AssetStore {
    /** Send this graph's queued uploads. Calls made while one is running share it. */
    uploadQueued(): Promise<QueuedUploads>
    /**
     * Give an asset a new name, in its encrypted metadata. Its id and bytes stay, so every link keeps
     * working. Answers the name. Other devices see it when they next ask (`currentName`).
     */
    renameAsset(ref: string, name: string): Promise<string>
    /** The name the server holds now, read past this device's copy, or null when it cannot say. */
    currentName(ref: string): Promise<string | null>
    /** Whether this device keeps the file whatever its size (ADR 0143, amended). */
    keptOnDevice(ref: string): Promise<boolean>
    /** Keep the file on this device, or go back to the ordinary budget. Rejects when there is no room. */
    setKeptOnDevice(ref: string, keep: boolean): Promise<void>
    /**
     * A person deleted this asset in this session (ADR 0184). If a reference to it comes back, an
     * undo of that delete, the asset is brought back on the server too: otherwise it would show
     * from this device's copy while the server removes it at the end of the retention period.
     */
    noteDeleted(assetId: string): void
    /**
     * These assets are Deleted Assets (ADR 0184): a reference to one shows it as missing, with a way
     * to restore it, rather than this device's copy of the file or the bytes the server still keeps
     * (ADR 0227). Told by this device's deletes and by the Sync Server's list of deleted items.
     */
    markDeleted(assetIds: Iterable<string>): void
    /** A Deleted Asset was brought back: references to it show it again. */
    markRestored(assetId: string): void
    /** The Sync Server's whole list of Deleted Assets, in place of what this device knew. */
    replaceDeleted(assetIds: Iterable<string>): void
    /**
     * The list is on its way: a file is not shown from this device's copy until it has arrived, or a
     * moment has passed, so a file another device deleted does not show from the copy at open.
     */
    waitForDeleted(listing: Promise<unknown>): void
    /** Why a reference resolves to nothing: its file was deleted, and can still be restored, or it is not in the graph. */
    missingReason(ref: string): Promise<'deleted' | 'missing'>
}

/**
 * The encrypted metadata an asset's uploader wrote. `hash` (SHA-256 hex of the stored bytes) has
 * been there since assets were built; `size` and `chunkCount` arrived on 2026-10-05, so a file
 * uploaded before then is checked by its hash alone (ADR 0027, amended).
 */
interface AssetMetadata {
    name: string
    type: string
    hash: string
    isImage: boolean
    /** The per-asset AEAD key (base64url) — wrapped by living inside the epoch-encrypted blob. */
    perAssetKey: string
    /** The stored byte length. */
    size?: number
    /** How many encrypted chunks the bytes were stored as. */
    chunkCount?: number
}

export interface ServerAssetStoreDeps {
    graphId: string
    /** The graph's keyring, or a getter for the current one once the graph can move to a new epoch (ADR 0127). */
    keyring: KeyringSource
    baseUrl: string
    /**
     * Supplies a sync token (member of the graph) per request, presented as x-sync-token.
     * A source rather than a string because an import outlives a token's 15 minutes -
     * holding one made every upload past that mark 401 (see `sync-token.ts`).
     */
    syncToken: SyncTokenSource
    fetch?: typeof fetch
    /** Injectable for tests: create a random asset id. */
    newAssetId?: () => string
    /** Cancels an in-progress upload, including any backoff it is waiting out. */
    signal?: AbortSignal
    /** Test seam: shrink the backoff so retry specs do not sit through real waits. */
    retry?: Pick<RetryOptions, 'attempts' | 'baseDelayMs' | 'sleep' | 'random' | 'onRetry'>
    /**
     * This device's copies of the graph's assets (ADR 0143): read before the network, kept after a
     * download or an upload, and where an upload with no network waits. Absent (the Headless
     * Client, tests), every read goes to the server and an upload with no network fails.
     */
    copies?: AssetCopies
    /** Whether the browser reports a network. `navigator.onLine` by default; false is reliable, true is not. */
    online?: () => boolean
    /**
     * Seal every saved file and queue it on this device without asking the Sync Server first,
     * then leave the sending to `uploadQueued` (ADR 0186). For the [[Share Target]]'s page, where
     * the person may leave the moment the note is saved: the file is safe before any network
     * call, and what is still to send survives the page. Needs `copies`. A file saved this way
     * carries no dedup token, as any queued upload does not.
     */
    queueFirst?: boolean
}

/**
 * The reference a document writes for an asset under the name it was added with:
 * `../assets/<stem>.<id>.<ext>`. Only the id is read back (`assetIdFromRef`); the stem and the
 * extension are for the person reading the markdown and for choosing a viewer.
 */
export function serverAssetRef(assetId: string, name: string): string {
    return `../assets/${kebabStem(name)}.${assetId}.${extOf(name)}`
}

function kebabStem(name: string): string {
    const stem = name.replace(/\.[^.]+$/, '')
    return stem.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'asset'
}
/**
 * The MIME type a downloaded asset is given: its extension's, from the same short list the
 * Filesystem Backend uses, or `application/octet-stream`. Never the type recorded in the asset's
 * metadata, which is whatever the uploader's client sent: a collaborator could type an asset
 * `text/html`, and a blob opened in its own tab would then be a same-origin HTML document. The
 * extension is the reference's, the one the viewers are chosen by.
 */
function assetTypeFor(ref: string): string {
    return mimeTypeForExt(extOf(ref)) || 'application/octet-stream'
}

function extOf(name: string): string {
    const m = /\.([^.]+)$/.exec(name)
    return m ? m[1].toLowerCase() : 'bin'
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
    return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Parse the random asset id out of a server asset ref. The id is the [[Asset]]'s identity on this
 * backend — the stem is whatever name THIS reference was pasted with — so this is also what a
 * delete and a usage count are keyed on (ADR 0054).
 *
 * Two shapes, because two things address an asset. A document writes `<stem>.<uuid>.<ext>`. The
 * asset [[View]] addresses it by identity alone, `<uuid>` or `<uuid>.<ext>`, since a tab is keyed
 * on the Asset rather than on whichever reference opened it — and that has to resolve too.
 */
export function assetIdFromRef(ref: string): string | null {
    const file = (ref.split(/[?#]/)[0].split('/').pop() ?? ref)
    const m = /(?:^|\.)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.[^.]+)?$/.exec(file)
    return m ? m[1] : null
}

/**
 * Run `send` while no other tab, page or worker of this browser is sending the same graph's
 * queue. More than one of them can hold a store for one graph (an open workspace, the Share
 * Target's page, the app as it starts), and two senders would upload each file twice. One that
 * finds the queue being sent reports nothing sent and nothing waiting: the sender that holds
 * the lock says what happened. Without Web Locks (a test, an old browser) it runs.
 */
async function oneSenderAtATime(graphId: string, send: () => Promise<QueuedUploads>): Promise<QueuedUploads> {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    if (!locks) return send()
    return locks.request(`etherpk-queued-uploads:${graphId}`, { ifAvailable: true }, (lock) =>
        lock ? send() : { sent: 0, waiting: 0 },
    ) as Promise<QueuedUploads>
}

export function createServerAssetStore(deps: ServerAssetStoreDeps): ServerAssetStore {
    const f = deps.fetch ?? fetch
    const online = deps.online ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false)
    const base = deps.baseUrl.replace(/\/$/, '')
    const newAssetId = deps.newAssetId ?? (() => crypto.randomUUID())
    const objectUrls: string[] = []
    /** Assets a person deleted in this session, which a reference coming back brings back (ADR 0184). */
    const deletedThisSession = new Set<string>()
    /** Deleted Assets this device knows of: a reference to one resolves to nothing, and says why. */
    let deletedIds = new Set<string>()
    /** The Sync Server's list of Deleted Assets on its way, which a read waits for a moment. */
    let deletedListing: Promise<unknown> = Promise.resolve()
    /** How long a read waits for that list before it goes on without it. */
    const DELETED_LIST_WAIT_MS = 2000
    const keyring = keyringReader(deps.keyring)
    // The dedup secret (ADR 0053) comes from the newest epoch, so it changes only when the graph
    // moves to a new one: derive it lazily, once per epoch - a store that only ever resolves
    // never pays for it.
    let dedup: { epochId: number; secret: Promise<Uint8Array> } | undefined
    const dedupSecret = (ring: GraphKeyring) => {
        const epochId = currentEpoch(ring).epochId
        if (dedup?.epochId !== epochId) dedup = { epochId, secret: deriveAssetDedupSecret(ring) }
        return dedup.secret
    }

    const authHeaders = async (fresh = false) => ({
        'x-sync-token': await deps.syncToken(fresh ? { force: true } : undefined),
        'Content-Type': 'application/json',
    })

    const retryOptions: RetryOptions = { ...deps.retry, signal: deps.signal, shouldRetry: isTransient }

    /**
     * One HTTP step of an upload, retried. `fresh` is true on an attempt that follows a 401:
     * the server has retired a token this client still believed was live (the clocks
     * disagree), so the next attempt mints one rather than presenting the same dead token.
     */
    function step<T>(run: (fresh: boolean) => Promise<T>): Promise<T> {
        let tokenRejected = false
        return withRetry(async () => {
            const fresh = tokenRejected
            tokenRejected = false
            try {
                return await run(fresh)
            } catch (err) {
                if (err instanceof HttpFailure && err.status === 401) tokenRejected = true
                throw err
            }
        }, retryOptions)
    }

    /**
     * A read request whose connection failure is a file that cannot be fetched just now, not a
     * missing one. A cancellation stays a cancellation.
     */
    async function readRequest(url: string, init?: RequestInit): Promise<Response> {
        try {
            return await f(url, init)
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') throw error
            throw new AssetUnavailableError('The file could not be fetched: the connection failed.', { cause: error })
        }
    }

    /**
     * Ask the server for one asset's encrypted metadata and signed chunk addresses. `null` when the
     * server has no such asset or refuses it; `AssetUnavailableError` when the connection fails or
     * the status means "try again" (a 401 after one fresh token).
     */
    async function requestAsset(assetId: string): Promise<{ encryptedMetadata: string; downloadUrls: string[]; deletedAt?: string | null } | null> {
        const url = `${base}/api/v1/sync/assets/${deps.graphId}/${assetId}`
        let res = await readRequest(url, { headers: { 'x-sync-token': await deps.syncToken() } })
        // A token can be refused for having expired under a slow clock; one freshly minted says
        // whether the refusal is about the token or about this account.
        if (res.status === 401) {
            res = await readRequest(url, { headers: { 'x-sync-token': await deps.syncToken({ force: true }) } })
        }
        if (!res.ok) {
            if (isTransientStatus(res.status)) {
                throw new AssetUnavailableError(`The sync server could not hand over the file just now (HTTP ${res.status}).`, { status: res.status })
            }
            return null
        }
        return (await res.json()) as { encryptedMetadata: string; downloadUrls: string[]; deletedAt?: string | null }
    }

    /** Ask the server to bring a Deleted Asset back (ADR 0184). */
    async function restoreDeleted(assetId: string): Promise<void> {
        const res = await f(`${base}/api/v1/sync/assets/${deps.graphId}/${assetId}/restore`, {
            method: 'POST',
            headers: await authHeaders(),
        })
        if (!res.ok) throw new Error(`asset restore failed: ${res.status}`)
    }

    /** Decrypt an asset's metadata under the graph's epoch keys. Rejects when it will not open or parse. */
    async function openMetadata(assetId: string, encryptedMetadata: string): Promise<AssetMetadata> {
        const { plaintext } = await openSymmetric({
            keyForEpoch: (id) => keyForEpoch(keyring(), id),
            envelope: fromBase64Url(encryptedMetadata),
            aad: contextAad('asset-meta', `graph:${deps.graphId}`, `id:${assetId}`),
        })
        return JSON.parse(new TextDecoder().decode(plaintext)) as AssetMetadata
    }

    /**
     * Does the asset the server offered for reuse hold these bytes, by its own encrypted hash? Its
     * metadata is enough: the hash in it was written by the client that uploaded it and cannot be
     * changed by the server. Anything that stops the check, from a refusal to metadata that will not
     * open, answers no, which costs a duplicate upload and never a wrong file.
     */
    async function holdsSameBytes(assetId: string, hash: string): Promise<boolean> {
        try {
            const body = await requestAsset(assetId)
            if (!body) return false
            return (await openMetadata(assetId, body.encryptedMetadata)).hash === hash
        } catch {
            return false
        }
    }

    /**
     * Fetch, decrypt and reassemble one asset; both read paths go through here. `null` when the
     * server has no such asset or refuses it. A failure that says nothing about the asset rejects
     * with `AssetUnavailableError`: the connection, or a status that means "try again" (a 401
     * after one fresh token). A file that will not decrypt or parse rejects with that error.
     *
     * Each chunk is authenticated on its own, but the list of chunks comes from the server, so a
     * file cut short decrypts chunk by chunk without complaint. The encrypted metadata is the
     * uploader's own record of what was stored: the chunk count is checked before anything is
     * downloaded, and the joined bytes against the size and the hash. A mismatch is an
     * `AssetIntegrityError` and the bytes are never handed over (ADR 0027, amended 2026-10-05).
     * One more fetch is made first, since a list cut short can be a passing fault.
     */
    async function fetchAssetBytes(ref: string): Promise<AssetBytes | null> {
        try {
            return await fetchAssetBytesOnce(ref)
        } catch (error) {
            if (!(error instanceof AssetIntegrityError)) throw error
            return fetchAssetBytesOnce(ref)
        }
    }

    /**
     * Decrypt an asset's chunks under the per-asset key its opened metadata carries, and join them.
     * The metadata is the uploader's own record of what was stored, so the chunk count, the size
     * and the hash are checked against it, and a mismatch is an `AssetIntegrityError`: the bytes
     * are never handed over in part (ADR 0027, amended 2026-10-05).
     */
    async function openChunks(ref: string, assetId: string, metadata: AssetMetadata, encrypted: readonly Uint8Array[]): Promise<AssetBytes> {
        if (typeof metadata.chunkCount === 'number' && encrypted.length !== metadata.chunkCount) throw new AssetIntegrityError()
        const perAssetKey = fromBase64Url(metadata.perAssetKey)
        const parts: Uint8Array[] = []
        for (let n = 0; n < encrypted.length; n++) {
            const { plaintext } = await openSymmetric({
                keyForEpoch: () => perAssetKey,
                envelope: encrypted[n],
                aad: contextAad('asset', `id:${assetId}`, `chunk:${n}`),
            })
            parts.push(plaintext)
        }
        const total = parts.reduce((n, p) => n + p.length, 0)
        const joined = new Uint8Array(total)
        let offset = 0
        for (const p of parts) {
            joined.set(p, offset)
            offset += p.length
        }
        if (typeof metadata.size === 'number' && joined.length !== metadata.size) throw new AssetIntegrityError()
        if (typeof metadata.hash !== 'string' || (await sha256Hex(joined)) !== metadata.hash) throw new AssetIntegrityError()
        // The metadata carries the name the uploader actually chose, casing and spaces intact
        // ("Q3 Report.pdf"), which the kebab-cased ref cannot. That is what a download is
        // called and what titles an asset tab.
        return { bytes: joined, name: metadata.name, type: assetTypeFor(ref) }
    }

    /**
     * The asset from this device's copy (ADR 0143), or null when there is none. A copy that will
     * not open is passed over, and the network is asked instead: a good download replaces it.
     */
    async function fromCopy(ref: string, assetId: string): Promise<AssetBytes | null> {
        if (!deps.copies) return null
        try {
            const copy = await deps.copies.read(deps.graphId, assetId)
            if (!copy) return null
            return await openChunks(ref, assetId, await openMetadata(assetId, copy.encryptedMetadata), copy.chunks)
        } catch (error) {
            console.warn(`[assets] the copy of ${assetId} on this device would not open; fetching it again`, error)
            return null
        }
    }

    /** Keep `asset` on this device. A failure costs only a later download, so it is logged and passed over. */
    async function keepCopy(assetId: string, asset: SealedAsset): Promise<void> {
        await deps.copies?.keep(deps.graphId, assetId, asset).catch((error: unknown) => {
            console.warn(`[assets] could not keep a copy of ${assetId} on this device`, error)
        })
    }

    /** The chunks at signed addresses, in order, or null when storage refuses one for good. */
    async function downloadChunks(downloadUrls: readonly string[]): Promise<Uint8Array[] | null> {
        const encrypted: Uint8Array[] = []
        for (const url of downloadUrls) {
            const chunkRes = await readRequest(url)
            if (!chunkRes.ok) {
                // No 401 here: a download URL is signed, not authorised by the sync token.
                if (chunkRes.status !== 401 && isTransientStatus(chunkRes.status)) {
                    throw new AssetUnavailableError(`Storage could not hand over the file just now (HTTP ${chunkRes.status}).`, { status: chunkRes.status })
                }
                return null
            }
            encrypted.push(new Uint8Array(await chunkRes.arrayBuffer()))
        }
        return encrypted
    }

    async function fetchAssetBytesOnce(ref: string): Promise<AssetBytes | null> {
        const assetId = assetIdFromRef(ref)
        if (!assetId) return null
        // A deleted file is not shown, from a copy or from the bytes the server keeps to restore it (ADR 0227).
        await Promise.race([deletedListing, new Promise((resolve) => setTimeout(resolve, DELETED_LIST_WAIT_MS))])
        if (deletedIds.has(assetId)) return null
        // An asset id names its bytes for good, so a copy on this device is always the right file.
        const copied = await fromCopy(ref, assetId)
        if (copied) return copied
        const body = await requestAsset(assetId)
        if (!body) return null
        if (body.deletedAt) {
            deletedIds.add(assetId)
            return null
        }
        // Decrypt metadata under the epoch key → the per-asset key + MIME. The chunk count is
        // checked before anything is downloaded.
        const metadata = await openMetadata(assetId, body.encryptedMetadata)
        if (typeof metadata.chunkCount === 'number' && body.downloadUrls.length !== metadata.chunkCount) {
            throw new AssetIntegrityError()
        }
        const encrypted = await downloadChunks(body.downloadUrls)
        if (!encrypted) return null
        const asset = await openChunks(ref, assetId, metadata, encrypted)
        // Kept only once it opened and matched its hash.
        await keepCopy(assetId, { encryptedMetadata: body.encryptedMetadata, chunks: encrypted })
        return asset
    }

    /** What a begin call declares: the id, the plaintext size, the chunk count and the sealed metadata. */
    interface Upload {
        assetId: string
        size: number
        chunkCount: number
        encryptedMetadata: string
    }

    /**
     * Begin an upload: record the metadata and get one presigned PUT URL per chunk, OR learn that a
     * complete asset in this graph already carries the dedup token. Safe to retry - the server
     * records (graph, asset) ON CONFLICT DO NOTHING, so a second attempt stores nothing new,
     * double-counts no storage, and simply re-presigns.
     */
    function begin(upload: Upload, dedupToken: string | null) {
        return step(async (fresh) => {
            const res = await f(`${base}/api/v1/sync/assets`, {
                method: 'POST',
                headers: await authHeaders(fresh),
                body: JSON.stringify({
                    graphId: deps.graphId,
                    assetId: upload.assetId,
                    size: upload.size,
                    chunkCount: upload.chunkCount,
                    encryptedMetadata: upload.encryptedMetadata,
                    ...(dedupToken ? { dedupToken } : {}),
                }),
            })
            if (!res.ok) throw await beginFailure(res)
            return (await res.json()) as { uploadUrls: string[] } | { reuse: { assetId: string } }
        })
    }

    /** Chunk the bytes and encrypt each chunk under the per-asset key (AAD binds asset id + index). */
    async function sealChunks(bytes: Uint8Array, assetId: string, perAssetKey: Uint8Array): Promise<Uint8Array[]> {
        // As many as the server derives from the size (`assetChunkCount`), so the two never disagree.
        const chunkCount = assetChunkCount(bytes.length)
        const chunks: Uint8Array[] = []
        for (let n = 0; n < chunkCount; n++) {
            chunks.push(
                await sealSymmetric({
                    key: perAssetKey,
                    epochId: 0,
                    plaintext: bytes.subarray(n * CHUNK_SIZE, (n + 1) * CHUNK_SIZE),
                    aad: contextAad('asset', `id:${assetId}`, `chunk:${n}`),
                }),
            )
        }
        return chunks
    }

    /**
     * Upload each encrypted chunk straight to S3 via its presigned URL. Already parallel: a single
     * large asset is not the serial part - the outer asset-to-asset loop is. Each chunk retries on
     * its own: one blip must not cost the whole asset, let alone (via the import's unwind) the whole
     * graph. `report` hears the SOURCE bytes of each chunk as it lands.
     */
    async function putChunks(uploadUrls: string[], chunks: readonly Uint8Array[], size: number, report?: (bytes: number) => void): Promise<void> {
        await Promise.all(
            uploadUrls.map((u, n) =>
                step(async () => {
                    let r: Response
                    try {
                        r = await f(u, { method: 'PUT', body: chunks[n] as BodyInit })
                    } catch {
                        // A presigned PUT that dies before any HTTP status (the browser's bare
                        // "Failed to fetch") is the connection dropping or the bucket refusing
                        // the cross-origin request, which the browser reports alike; it
                        // retries first either way. Offline, it is the connection. Online, the
                        // Sync Server answered the begin call moments ago, so the bucket's CORS
                        // policy is the likely cause (see the Synced Graphs user doc): named,
                        // or the failure costs hours to diagnose.
                        throw new Error(
                            !online()
                                ? 'The connection dropped while uploading to the storage bucket.'
                                : 'Uploading to the storage bucket was blocked. The bucket\'s CORS policy must allow this app\'s address, which whoever runs the Sync Server sets.',
                        )
                    }
                    if (!r.ok) throw new HttpFailure(r.status, `chunk ${n} upload failed: ${r.status}`)
                    // Report SOURCE bytes for this chunk, so a 400 MB asset moves the bar
                    // ~400 times rather than once. The last chunk is a partial.
                    report?.(Math.min(CHUNK_SIZE, size - n * CHUNK_SIZE))
                }),
            ),
        )
    }

    /**
     * Complete: flips the row to 'complete', which is INFORMATIONAL - nothing reads it to serve an
     * asset. Retried, but a persistent failure is swallowed: the chunks and metadata are already
     * durable, and forfeiting a twenty-minute import over a cosmetic flag is precisely the trade
     * this retry exists to prevent. A cancellation still propagates.
     */
    async function complete(assetId: string): Promise<void> {
        await step(async (fresh) => {
            const res = await f(`${base}/api/v1/sync/assets/${deps.graphId}/${assetId}`, {
                method: 'POST',
                headers: await authHeaders(fresh),
            })
            if (!res.ok) throw new HttpFailure(res.status, `asset complete failed: ${res.status}`)
        }).catch((err: unknown) => {
            if (deps.signal?.aborted) throw err
        })
    }

    /**
     * Send the uploads queued on this device for this graph, oldest first (ADR 0143). Each goes up
     * under the id its reference already names, with no dedup token, so the server cannot answer
     * with another file. Stops at the first that fails: one the server cannot be reached for waits
     * for the next try, and one it refuses waits too, with the refusal handed back to be said.
     */
    async function sendQueued(): Promise<QueuedUploads> {
        if (!deps.copies) return { sent: 0, waiting: 0 }
        const waiting = await deps.copies.queued(deps.graphId)
        let sent = 0
        for (const asset of waiting) {
            let beginning = true
            try {
                const begun = await begin(asset, null)
                if ('reuse' in begun) throw new Error('The sync server answered an upload with a file it was not asked for.')
                beginning = false
                await putChunks(begun.uploadUrls, asset.chunks, asset.size)
                await complete(asset.assetId)
            } catch (error) {
                // 409: the server holds this id already, complete - an earlier try got that far.
                if (!(error instanceof HttpFailure && error.status === 409)) {
                    // Away: the Sync Server gave no answer, or the browser is offline. A storage
                    // bucket that refuses the chunks while the browser is online is said, not waited on.
                    const away = !online() || (beginning && cannotReach(error))
                    return { sent, waiting: waiting.length - sent, ...(away ? {} : { refusal: error as Error }) }
                }
            }
            await deps.copies.sent(deps.graphId, asset.assetId)
            sent += 1
        }
        return { sent, waiting: 0 }
    }
    let sending: Promise<QueuedUploads> | null = null
    /** A save is kept on this device with no network call: told to (`queueFirst`), or offline. */
    const queuesWithoutAsking = () => deps.copies !== undefined && (deps.queueFirst === true || !online())

    return {
        async save({ name, bytes, type }, onBytes): Promise<SavedAsset> {
            // One keyring for the whole upload, so its dedup token and its metadata are under the
            // same epoch even when the graph moves to a new one part way through.
            const ring = keyring()
            const assetId = newAssetId()
            const perAssetKey = randomBytes(32)
            const hash = await sha256Hex(bytes)
            const stem = kebabStem(name)
            const ext = extOf(name)
            const isImage = IMAGE_EXT.has(ext)
            const chunkCount = assetChunkCount(bytes.length)
            // The ref carries THIS file's stem and extension around whichever id the bytes end
            // up under; resolution reads only the id (`assetIdFromRef`), so a reused asset can
            // wear the name it was pasted with.
            const saved = (id: string, reused: boolean): SavedAsset => ({
                ref: `../assets/${stem}.${id}.${ext}`,
                name: `${stem}.${id}.${ext}`,
                stem,
                isImage,
                ...(reused ? { reused } : {}),
            })
            let reported = 0
            const report = (n: number) => {
                reported += n
                onBytes?.(n)
            }

            // Metadata encrypted under the CURRENT graph epoch key. Size and chunk count let a
            // reader refuse a file the server cut short (ADR 0027, amended 2026-10-05).
            const metadata: AssetMetadata = {
                name,
                type,
                hash,
                isImage,
                perAssetKey: toBase64Url(perAssetKey),
                size: bytes.length,
                chunkCount,
            }
            const upload: Upload = {
                assetId,
                size: bytes.length,
                chunkCount,
                encryptedMetadata: toBase64Url(
                    await sealSymmetric({
                        key: currentEpoch(ring).key,
                        epochId: currentEpoch(ring).epochId,
                        plaintext: utf8(JSON.stringify(metadata)),
                        aad: contextAad('asset-meta', `graph:${deps.graphId}`, `id:${assetId}`),
                    }),
                ),
            }

            // With no Sync Server to reach, the file is sealed now and kept on this device until
            // it can be sent (ADR 0143). The reference names its id at once, so the document is
            // written as it would be online and the image shows from the queued copy.
            const queue = async (chunks?: Uint8Array[]): Promise<SavedAsset> => {
                await deps.copies!.queue(deps.graphId, { ...upload, chunks: chunks ?? (await sealChunks(bytes, assetId, perAssetKey)) })
                report(bytes.length - reported)
                return { ...saved(assetId, false), queued: true }
            }
            if (queuesWithoutAsking()) return queue()

            // Within-graph reuse (ADR 0053): a blinded token of the content hash travels with
            // the begin call. The server can index it but not invert it, so it answers "these
            // bytes are already here" without learning what they are.
            const dedupToken = await assetDedupToken(await dedupSecret(ring), hash)
            let begun: Awaited<ReturnType<typeof begin>>
            try {
                begun = await begin(upload, dedupToken)
            } catch (error) {
                if (deps.copies && !deps.signal?.aborted && cannotReach(error)) return queue()
                throw error
            }
            if ('reuse' in begun) {
                // The server names which file to reuse, and nothing it says can be taken on
                // trust: a reuse answer pointing at a different file of the graph would put that
                // file where this one was pasted. Reuse only a file whose own encrypted hash is
                // this one's; otherwise upload a fresh copy, with no token, so the same answer
                // cannot come back.
                if (await holdsSameBytes(begun.reuse.assetId, hash)) {
                    // Nothing to encrypt or push. Report the bytes as retired all the same: the
                    // caller is measuring work done, not bytes through a socket (as the
                    // Filesystem store does for its own dedup), so an Activity bar still completes.
                    report(bytes.length)
                    return saved(begun.reuse.assetId, true)
                }
                console.warn(`[sync] the server offered asset ${begun.reuse.assetId} for reuse, but its hash differs; uploading a fresh copy`)
                begun = await begin(upload, null)
                if ('reuse' in begun) throw new Error('The sync server answered an upload with a file it was not asked for.')
            }

            // Sealed after begin, not before: a reuse answer makes this work unnecessary, and for
            // a large video that is the difference between instant and a long wait.
            const chunks = await sealChunks(bytes, assetId, perAssetKey)
            try {
                await putChunks(begun.uploadUrls, chunks, bytes.length, report)
            } catch (error) {
                // The connection dropped part way. The begun upload waits on the server, and the
                // queued copy repeats it, which the server accepts for an upload still pending.
                if (deps.copies && !deps.signal?.aborted && !online()) return queue(chunks)
                throw error
            }
            await complete(assetId)
            // Kept, so it shows offline later without being downloaded first.
            await keepCopy(assetId, { encryptedMetadata: upload.encryptedMetadata, chunks })
            return saved(assetId, false)
        },

        async renameAsset(ref, name) {
            const assetId = assetIdFromRef(ref)
            const body = assetId ? await requestAsset(assetId) : null
            if (!assetId || !body) throw new Error('The sync server no longer holds this file.')
            const metadata = await openMetadata(assetId, body.encryptedMetadata)
            const ring = keyring()
            const encryptedMetadata = toBase64Url(
                await sealSymmetric({
                    key: currentEpoch(ring).key,
                    epochId: currentEpoch(ring).epochId,
                    plaintext: utf8(JSON.stringify({ ...metadata, name })),
                    aad: contextAad('asset-meta', `graph:${deps.graphId}`, `id:${assetId}`),
                }),
            )
            await step(async (fresh) => {
                const res = await f(`${base}/api/v1/sync/assets/${deps.graphId}/${assetId}`, {
                    method: 'PATCH',
                    headers: await authHeaders(fresh),
                    body: JSON.stringify({ encryptedMetadata }),
                })
                if (!res.ok) throw new HttpFailure(res.status, `Could not rename the file (HTTP ${res.status}).`)
            })
            await deps.copies?.updateMetadata(deps.graphId, assetId, encryptedMetadata)
            return name
        },

        async currentName(ref) {
            const assetId = assetIdFromRef(ref)
            if (!assetId) return null
            try {
                const body = await requestAsset(assetId)
                if (!body) return null
                const { name } = await openMetadata(assetId, body.encryptedMetadata)
                await deps.copies?.updateMetadata(deps.graphId, assetId, body.encryptedMetadata)
                return name
            } catch {
                return null
            }
        },

        async keptOnDevice(ref) {
            const assetId = assetIdFromRef(ref)
            return assetId && deps.copies ? deps.copies.isPinned(deps.graphId, assetId) : false
        },

        async setKeptOnDevice(ref, keep) {
            const assetId = assetIdFromRef(ref)
            const copies = deps.copies
            if (!assetId || !copies) throw new Error('This device cannot keep files.')
            if (await copies.setPinned(deps.graphId, assetId, keep)) return
            if (!keep) return
            // Too large to have been kept in passing, so it is fetched for the purpose.
            const body = await requestAsset(assetId)
            const chunks = body ? await downloadChunks(body.downloadUrls) : null
            if (!body || !chunks) throw new Error('The file could not be fetched just now, so it was not kept.')
            await copies.keep(deps.graphId, assetId, { encryptedMetadata: body.encryptedMetadata, chunks }, { pinned: true })
        },

        uploadQueued() {
            sending ??= oneSenderAtATime(deps.graphId, sendQueued).finally(() => {
                sending = null
            })
            return sending
        },

        // The mirror and the publisher report an asset they got no bytes for. A server that answered
        // "try again" is that, as any refusal is, and so is a file that arrived damaged: none of
        // it is ever saved or published in part. A connection that failed rejects, as it always has.
        readBytes: (ref: string) =>
            fetchAssetBytes(ref).catch((error: unknown) =>
                (error instanceof AssetUnavailableError && error.status !== undefined) || error instanceof AssetIntegrityError
                    ? null
                    : Promise.reject(error),
            ),

        noteDeleted(assetId: string) {
            deletedThisSession.add(assetId)
        },

        markDeleted(assetIds) {
            for (const id of assetIds) deletedIds.add(id)
        },

        removed(assetIds) {
            for (const id of assetIds) deletedIds.add(id)
        },

        markRestored(assetId) {
            deletedIds.delete(assetId)
            deletedThisSession.delete(assetId)
        },

        replaceDeleted(assetIds) {
            deletedIds = new Set(assetIds)
        },

        waitForDeleted(listing) {
            deletedListing = listing.catch(() => undefined)
        },

        async missingReason(ref) {
            const id = assetIdFromRef(ref)
            if (!id) return 'missing'
            if (deletedIds.has(id)) return 'deleted'
            // Asked of the server: a file another device deleted is one this device has not heard of.
            const body = await requestAsset(id).catch(() => null)
            if (body?.deletedAt) {
                deletedIds.add(id)
                return 'deleted'
            }
            return 'missing'
        },

        async resolve(ref: string): Promise<ResolvedAsset | null> {
            const id = assetIdFromRef(ref)
            if (id && deletedThisSession.delete(id)) {
                // An undo brought a reference back to a file a trash click deleted: bring the file back
                // first, so the reference shows it. A failure leaves it a Deleted Asset, shown missing,
                // which its Restore or the Library brings back.
                try {
                    await restoreDeleted(id)
                    deletedIds.delete(id)
                } catch {
                    deletedThisSession.add(id)
                }
            }
            const asset = await fetchAssetBytes(ref)
            if (!asset) return null
            const url = URL.createObjectURL(new Blob([asset.bytes as BlobPart], { type: asset.type }))
            objectUrls.push(url)
            return { url, name: asset.name, type: asset.type }
        },

        dispose() {
            for (const u of objectUrls) URL.revokeObjectURL(u)
            objectUrls.length = 0
        },
    }
}
