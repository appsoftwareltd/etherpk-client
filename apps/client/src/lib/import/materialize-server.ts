/**
 * Materialise a {@link ConvertedGraph} into a just-created Server-Backend graph over an
 * open {@link GraphSync} session (the wizard owns creation, keys, and the session's
 * lifecycle - this writes and flushes).
 *
 * Destination-specific shape: a server document's identity lives in the encrypted root
 * registry (ADR 0024), and its Frontmatter is a proposal about it (ADR 0061). The title and
 * aliases go to the registry; the block keeps its other keys and, when those keep it, its
 * aliases, so block and registry agree from the start. Assets upload
 * through the server Asset store, which mints its own `stem.<uuid>.ext` refs (ADR 0027);
 * document references rewrite from the converter's content-hash refs to the minted ones.
 * The [[Graph Name]] and Graph Settings land in the root `meta` map (ADR 0031) - safe to
 * write without a catchup gate here because the graph was created seconds ago and has no
 * history to clobber.
 *
 * The final phase waits for the SERVER'S ACKS, not merely for the socket to accept the
 * bytes (ADR 0035 §2). `flushAll` alone resolves once documents are encrypted, cached and
 * handed to `send` - declaring success there would be a claim we have not checked, with
 * the socket closed moments later on a still-draining buffer.
 */

import { importEbookBookmarksToGraph, importEbookStatesToGraph } from '#lib/document/ebook/synced-ebook-files.js'
import { importPdfBookmarksToGraph, importPdfStatesToGraph } from '#lib/document/pdf/synced-pdf-files.js'
import { importPersonalRecordsToGraph } from '#lib/extensions/personal-records-files.js'
import { mapWithPool } from '#lib/concurrency.js'
import { formatBytes } from '@appsoftwareltd/etherpk-shared'
import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'
import { frontmatterIdentity, syncedImportText } from '#lib/document/frontmatter/identity.js'
import { sanitizeGraphSettings } from '#lib/storage/fs/graph-settings.js'
import type { GraphSync, RegistryEntry } from '#lib/sync/graph-sync.js'
import type { ProtectionRecordStore } from '#lib/document/protection/protection-store.js'
import { containsCipherFence } from '#lib/document/protection/fence-info.js'
import { isJournalConcept } from '#lib/document/journal-concept.js'

import { buildReportPage } from './report'
import { holdProtectionKey, repointSealedReferences } from './sealed-references'
import { AssetRefusedError } from '#lib/storage/synced/server-asset-store.js'

/**
 * How many assets may fail for reasons OTHER than their own size before the import is abandoned,
 * given none has succeeded. A per-asset refusal is a statement about one file - a graph whose
 * only four assets are all too large still imports, with four report entries - whereas repeated
 * failures with nothing getting through mean a dropped connection or a dead session, and the
 * graph is not worth keeping.
 */
const ABANDON_AFTER_SYSTEMIC_FAILURES = 3

/** Whether the browser is offline, and a wait for it to be online again. */
export interface Connectivity {
    offline(): boolean
    /** Resolves when the browser is online; rejects when `signal` aborts the wait. */
    online(signal?: AbortSignal): Promise<void>
}

const browserConnectivity: Connectivity = {
    offline: () => typeof navigator !== 'undefined' && navigator.onLine === false,
    online: (signal) =>
        new Promise<void>((resolve, reject) => {
            if (typeof window === 'undefined' || navigator.onLine !== false) {
                resolve()
                return
            }
            const cleanUp = () => {
                window.removeEventListener('online', backOnline)
                signal?.removeEventListener('abort', aborted)
            }
            const backOnline = () => {
                cleanUp()
                resolve()
            }
            const aborted = () => {
                cleanUp()
                reject(signal?.reason ?? new DOMException('The import was cancelled.', 'AbortError'))
            }
            if (signal?.aborted) {
                aborted()
                return
            }
            window.addEventListener('online', backOnline)
            signal?.addEventListener('abort', aborted)
        }),
}

/** An asset the server would not store, kept out of the graph and named in the Import Report. */
export interface SkippedAsset {
    fileName: string
    bytes: number
    /** The policy that refused it, when the refusal was a typed one rather than a failure. */
    code: string | null
    detail: string
}
import { breathe, type ConvertedDocument, type ConvertedGraph, type ImportControl, type ImportFormat } from './types'

/**
 * Assets uploaded at once. Each costs three round trips (begin, chunk PUTs, complete), so
 * the serial loop was latency-bound rather than bandwidth-bound; six recovers most of that
 * without hammering the relay or the bucket.
 */
const UPLOAD_CONCURRENCY = 6

/**
 * Combined size of in-flight uploads. `save` reads each asset fully into memory, and the
 * live drive measured a 724 MB peak heap on a graph whose largest assets were 100-153 MB -
 * six of those at once would trade a latency win for an out-of-memory. A single asset
 * larger than this budget still uploads; it just runs on its own.
 */
const MAX_UPLOAD_BYTES_IN_FLIGHT = 64 * 1024 * 1024

export interface ServerMaterializeDeps {
    graph: GraphSync
    /** The server Asset store for the new graph; unused when the source had no assets. */
    assetStore: AssetStore | null
    /** The [[Graph Name]] chosen in the wizard. */
    name: string
    /**
     * Where the new graph's protection record goes (ADR 0093): the account vault under the new
     * graph id. Absent when the caller has no vault to offer, in which case a record the source
     * carried is reported as not carried over rather than dropped in silence.
     */
    protection?: ProtectionRecordStore | null
    /**
     * The source graph's Protection Key, unwrapped in the import wizard from the passphrase the
     * person gave. With it the asset references sealed inside protected documents are repointed
     * too (`sealed-references.ts`); without it those documents arrive as they were, and the
     * Import Report says the files they embed will not display.
     */
    protectionKey?: Uint8Array | null
    /**
     * The importing person's member key: whose own lists the source's [[Bookmark]]s,
     * [[Favourite]]s and [[Quick Note]]s join (ADR 0159). Absent when the caller does not know it.
     * The bookmarks are then left out, since a bookmark belongs to one person and there is no list
     * to put them in that would not be someone else's or no one's. Favourites and Quick Notes
     * then go to the shared lists, as before per-person lists, which the first open copies or
     * shows to the Owner.
     */
    memberKey?: string
    newDocId?: () => string
}

export interface ServerMaterializeResult {
    /** Assets the server would not store. The import kept everything else. */
    skippedAssets: SkippedAsset[]
    /** False when the ack wait gave up: everything is pushed and cached, but the server
     *  has not confirmed all of it. The caller still registers the graph - see ADR 0035 §4. */
    fullyAcked: boolean
    ackedDocuments: number
    totalDocuments: number
    /** The Import Report page's document, for a later retry to note its outcome on. */
    reportDocId?: string
}

export async function materializeToServer(
    converted: ConvertedGraph,
    deps: ServerMaterializeDeps,
    options: {
        format: ImportFormat
        reportDate: string
        control?: ImportControl
        ackStallMs?: number
        /** Test seam; defaults to {@link UPLOAD_CONCURRENCY}. */
        uploadConcurrency?: number
        /** Test seam; defaults to the browser's online state and its `online` event. */
        connectivity?: Connectivity
    },
): Promise<ServerMaterializeResult> {
    const { control } = options
    const connectivity = options.connectivity ?? browserConnectivity
    const onProgress = control?.onProgress
    const reportUploaded = () =>
        onProgress?.({ label: 'Uploading assets', done: Math.min(uploaded, assetBytes), total: assetBytes, unit: 'bytes' })
    const newDocId = deps.newDocId ?? (() => crypto.randomUUID())

    // Assets first: uploads mint the refs the documents must carry. Measured in bytes, so
    // a few large files move the bar instead of freezing a per-file counter, and uploaded
    // with bounded concurrency - serial upload was 84% of a synced import's wall-clock.
    const refMap = new Map<string, string>()
    const assetBytes = converted.assets.reduce((sum, a) => sum + a.data.size, 0)
    let uploaded = 0
    let completed = 0
    let stored = 0
    let systemicFailures = 0
    const skipped: SkippedAsset[] = []
    if (converted.assets.length > 0) {
        onProgress?.({ label: 'Uploading assets', done: 0, total: assetBytes, unit: 'bytes' })
    }

    await mapWithPool(
        converted.assets,
        async (asset) => {
            if (!deps.assetStore) throw new Error('materializeToServer: assets present but no asset store')
            const assetStore = deps.assetStore
            const upload = async () => {
                const bytes = new Uint8Array(await asset.data.arrayBuffer())
                return assetStore.save(
                    {
                        name: asset.fileName,
                        bytes,
                        type: asset.data.type || 'application/octet-stream',
                    },
                    (delta) => {
                        uploaded += delta
                        reportUploaded()
                    },
                )
            }
            try {
                let saved: SavedAsset
                for (;;) {
                    try {
                        saved = await upload()
                        break
                    } catch (err) {
                        // Offline, a failure says nothing about the file: wait for the connection
                        // and send it again, rather than listing it as a file that was not uploaded.
                        if (err instanceof AssetRefusedError || !connectivity.offline()) throw err
                        await connectivity.online(control?.signal)
                    }
                }
                // Reconcile on completion: an AssetStore is not obliged to report byte deltas,
                // and without this the bar would sit at zero for one that does not.
                completed += asset.data.size
                if (uploaded < completed) {
                    uploaded = completed
                    reportUploaded()
                }
                // A Map keyed by the source ref, so completion order does not matter.
                refMap.set(`../assets/${asset.fileName}`, saved.ref)
                stored += 1
            } catch (err) {
                // A refusal that condemns every other asset too - no room, or no active plan -
                // abandons the import here rather than uploading hundreds of files that cannot land.
                if (err instanceof AssetRefusedError && !err.isPerAsset) {
                    throw new Error(`uploading asset "${asset.fileName}" failed: ${err.message}`)
                }
                skipped.push({
                    fileName: asset.fileName,
                    bytes: asset.data.size,
                    code: err instanceof AssetRefusedError ? err.code : null,
                    detail: (err as Error).message,
                })
                if (!(err instanceof AssetRefusedError)) systemicFailures += 1
                // Nothing at all is getting through: the graph is not worth keeping, and the
                // caller's unwind removes what has already been written.
                if (stored === 0 && systemicFailures >= ABANDON_AFTER_SYSTEMIC_FAILURES) {
                    throw new Error(
                        `uploading assets failed ${systemicFailures} times with none succeeding - last: "${asset.fileName}" ${(err as Error).message}`,
                    )
                }
            }
        },
        {
            limit: options.uploadConcurrency ?? UPLOAD_CONCURRENCY,
            maxBytesInFlight: MAX_UPLOAD_BYTES_IN_FLIGHT,
            sizeOf: (asset) => asset.data.size,
            signal: control?.signal,
        },
    )

    // The Import Report carries storage refusals beside conversion losses: the conversion
    // succeeded here, so this is the only place the user would otherwise never learn of it.
    for (const asset of skipped) {
        converted.report.push({
            category: 'not-stored',
            // The reason is a sentence of its own, often with its full stop already.
            detail: `"${asset.fileName}" (${formatBytes(asset.bytes)}) was not uploaded: ${asset.detail.replace(/\.+$/, '')}. Documents that reference it still point at the original file.`,
        })
    }

    // The source's protection record becomes this graph's own (ADR 0093). Before the report page
    // is built, so a vault that will not take it is named there: the documents still arrive, and
    // "unreadable here" is something the person can act on, silence is not.
    if (converted.protection) {
        if (!deps.protection) {
            converted.report.push({
                category: 'unsupported',
                detail: 'The graph’s protection record was not carried over, so its protected documents stay unreadable here.',
            })
        } else {
            try {
                await deps.protection.write(converted.protection)
            } catch (err) {
                converted.report.push({
                    category: 'unsupported',
                    detail: `The graph’s protection record could not be stored in your account vault (${(err as Error).message}), so its protected documents stay unreadable here. Import the folder again once the vault is reachable.`,
                })
            }
        }
    }

    const repoint = (text: string) => {
        for (const [from, to] of refMap) text = text.split(from).join(to)
        return text
    }

    // A protected document names its files too, inside ciphertext `repoint` cannot see. Worked
    // out before the report page is built, so a document whose files keep their old references
    // is named on it.
    const repointedProtected = new Map<ConvertedDocument, string>()
    if (refMap.size > 0) {
        const held = deps.protectionKey ? await holdProtectionKey(deps.protectionKey) : null
        let withoutKey = 0
        for (const doc of converted.documents) {
            if (!containsCipherFence(doc.text)) continue
            if (!held) {
                withoutKey += 1
                continue
            }
            await breathe(control)
            const sealed = await repointSealedReferences(repoint(syncedImportText(doc.text)), repoint, held, Date.now())
            repointedProtected.set(doc, sealed.text)
            if (sealed.sealedUnderOtherKeys > 0) {
                converted.report.push({
                    category: 'unresolved',
                    concept: doc.concept,
                    detail: 'holds protected content sealed under a key other than this graph’s, so images and files embedded in it will not display here',
                })
            }
        }
        // Without the graph's record nothing here opens anyway, and the converter has said so.
        if (withoutKey > 0 && converted.protection) {
            converted.report.push({
                category: 'unresolved',
                detail: 'Images and files embedded in protected documents will not display here: their references are sealed inside the documents, and updating them needs the graph’s protection passphrase. Import the graph again and enter the passphrase to carry them across.',
            })
        }
    }

    const registry = deps.graph.registry()
    const reportPage = buildReportPage(converted, options.format, options.reportDate)
    const documents = [...converted.documents, reportPage]
    let reportDocId: string | undefined
    let pushed = 0
    for (const doc of documents) {
        // Y.Text.insert of a whole document is real CPU work; this loop had no await at all,
        // so it held the thread for the entire graph.
        await breathe(control)
        onProgress?.({ label: 'Preparing documents', done: ++pushed, total: documents.length })
        // A journal entry's id is derived from its day (ADR 0157), as the store's create derives
        // it, so a device that later starts the same day offline writes into this document.
        const docId =
            doc.kind === 'journal' && isJournalConcept(doc.concept) ? await deps.graph.journalDocId(doc.concept) : newDocId()
        // Identity goes into the encrypted registry - the title already did, the aliases now do
        // too - and the rest of the block stays with the document (ADR 0061): a synced graph's
        // Frontmatter means the same as a local one's, and publishing will read it there. The
        // aliases also stay in a block that other keys keep, so the block agrees with the
        // registry and a later edit to it clears nothing.
        const aliases = frontmatterIdentity(doc.text).aliases
        const named = aliases.length > 0 ? { aliases } : {}
        const entry: RegistryEntry =
            doc.kind === 'journal'
                ? { kind: 'journal', date: doc.concept, ...named }
                : { kind: 'page', title: doc.concept, ...named }
        registry.set(docId, entry)
        if (doc === reportPage) reportDocId = docId
        const text = repointedProtected.get(doc) ?? repoint(syncedImportText(doc.text))
        deps.graph.docSync(docId).doc.getText('content').insert(0, text)
    }

    deps.graph.setMetaName(deps.name)
    if (converted.settings) {
        const settings = sanitizeGraphSettings(converted.settings)
        if (deps.memberKey && settings.favourites) {
            // The source's favourites are the exporting person's (ADR 0159), so they join the
            // importing person's own list, after what it holds, and stay out of the shared
            // settings: left there, every Member's first open would copy them into their own list.
            const favourites = deps.graph.favourites(deps.memberKey)
            favourites.replace([...favourites.list(), ...settings.favourites])
            delete settings.favourites
        }
        deps.graph.setMetaSettings(settings as Record<string, unknown>)
    }
    if (converted.quickNotes?.length) {
        // By id, so a note the graph already holds is not added twice (ADR 0078). Into the
        // importing person's own notes when they are known (ADR 0159), else the shared array.
        const notes = deps.memberKey ? deps.graph.quickNotesOf(deps.memberKey) : deps.graph.quickNotes()
        const held = new Set(notes.list().map((n) => n.id))
        for (const note of converted.quickNotes) if (!held.has(note.id)) notes.add(note)
    }
    if (converted.bookmarks?.length && deps.memberKey) {
        // By id into the importing person's own list (ADR 0159): a bookmark that list already
        // holds keeps its own anchor and label, so importing the same export twice adds nothing.
        // Without a member key they are skipped (see ServerMaterializeDeps.memberKey).
        const bookmarks = deps.graph.bookmarks(deps.memberKey)
        const held = new Set(bookmarks.list().map((b) => b.id))
        bookmarks.apply({ put: converted.bookmarks.filter((b) => !held.has(b.id)), remove: [] })
    }
    await importPdfStatesToGraph(deps.graph, deps.memberKey, converted.pdfStates)
    await importPdfBookmarksToGraph(deps.graph, deps.memberKey, converted, refMap)
    await importEbookStatesToGraph(deps.graph, deps.memberKey, converted.ebookStates)
    await importEbookBookmarksToGraph(deps.graph, deps.memberKey, converted, refMap)
    // Into the importing person's own private documents, merged by key; left out with no person.
    await importPersonalRecordsToGraph(deps.graph, deps.memberKey, converted.personalRecords)
    if (converted.spellingDictionary?.length) {
        // A set: a word the graph already holds is simply set again (ADR 0095).
        const dictionary = deps.graph.spellingDictionary()
        for (const word of converted.spellingDictionary) dictionary.add(word)
    }
    if (converted.themes?.length) {
        // By id, the graph's own copy kept, as on a folder (ADR 0082).
        const themes = deps.graph.themes()
        for (const theme of converted.themes) if (!themes.get(theme.id)) themes.put(theme)
    }

    const total = documents.length + 1 // + the graph-root doc (registry + meta)
    onProgress?.({ label: 'Sending changes', done: 0, total })
    await deps.graph.flushAll({
        onProgress: (flushed) => onProgress?.({ label: 'Sending changes', done: flushed, total }),
    })
    onProgress?.({ label: 'Sending changes', done: total, total })
    onProgress?.({ label: 'Syncing changes', done: 0, total })
    const acked = await deps.graph.awaitAcked({
        onProgress: (outstanding) => onProgress?.({ label: 'Syncing changes', done: total - outstanding, total }),
        signal: control?.signal,
        stallMs: options.ackStallMs,
    })
    // A final tick: when everything was acked before the wait even started, `awaitAcked`
    // returns without emitting and the phase would otherwise be left showing 0.
    onProgress?.({ label: 'Syncing changes', done: total - acked.outstanding, total })

    return {
        fullyAcked: acked.settled,
        ackedDocuments: total - acked.outstanding,
        totalDocuments: total,
        skippedAssets: skipped,
        ...(reportDocId ? { reportDocId } : {}),
    }
}
