/**
 * The seam between in-editor [[Asset]] upload and the [[Activity]] store, shared by all three
 * upload routes (the `asset.upload` dialog, editor drag-and-drop and paste).
 *
 * Before this, the dialog showed a bare uncounted "Uploading…" and the drop route reported
 * **nothing at all** - `void uploadAndInsert(...)` discarded the promise *and its
 * rejection*, so a failed upload was completely silent. Both now run as Activities, so a
 * failure has somewhere to be seen.
 *
 * This is also where [[Image Optimisation]] is policy (ADR 0080): on unless the caller says
 * otherwise, which only the dialog ever does. `uploadAndInsert` is the mechanism and takes
 * an optimiser or nothing.
 */

import { explainUploadFailure } from '#lib/storage/upload-failure.js'
import { runActivity } from '#lib/activity/store.js'
import type { Activity } from '#lib/activity/types.js'
import { formatBytes } from '@appsoftwareltd/etherpk-shared'
import type { AssetStore } from '#lib/storage/fs/asset-store.js'
import type { EditorView } from '@codemirror/view'

import type { Backend } from '#lib/document/frontmatter/proposal.js'
import { withAddedFileNote } from '#lib/document/protection/file-notes.js'
import { workspaceService } from '#lib/workspace/workspace-services.js'

import { type UploadOptions, type UploadOutcome, uploadAndInsert } from './asset-upload'
import { isProtectedDocumentFacet } from './augmentations/protected-document'
import { LOCKED_BODY_MESSAGE, bodyWritable } from './body-writable'
import { type ImageOptimizer, optimizeImage } from './image-optimize'

export interface AssetUploadOptions {
    /**
     * [[Image Optimisation]] (ADR 0080). On by default on every route; the upload dialog's
     * **Optimise images** box is the one place it is switched off, for that upload only.
     */
    optimizeImages?: boolean
    /** Test seam: the optimiser to apply when `optimizeImages` is on. Defaults to the browser's. */
    optimizer?: ImageOptimizer
    /**
     * Where the graph keeps its files, for the note a [[Protected Document]]'s upload ends with
     * (`protection/file-notes.ts`). The open graph's by default; null outside a graph.
     */
    backend?: Backend | null
    /**
     * Leave that note out: the upload dialog has said it already, in full, before the person
     * chose a file. A drop and a paste have no surface to say it on first, so they say it after.
     */
    notedAlready?: boolean
    /** Each file's own progress (`UploadOptions.onFileBytes`): the upload dialog's line per file. */
    onFileBytes?: (index: number, done: number, total: number) => void
    /**
     * Where each saved file goes, in place of the running position in the editor
     * (`UploadOptions.place`): a [[Mind Map]] writes it under the Node it was attached to.
     */
    place?: UploadOptions['place']
}

/**
 * The outcome line of an upload into `view`'s document. A file added to a [[Protected Document]]
 * is not protected with it (ADR 0224), which is said here unless the caller said it first.
 */
export function uploadOutcomeLine(view: EditorView, outcome: string, options: Pick<AssetUploadOptions, 'backend' | 'notedAlready'> = {}): string {
    if (options.notedAlready || !view.state.facet(isProtectedDocumentFacet)()) return outcome
    return withAddedFileNote(outcome, options.backend === undefined ? (workspaceService('backend') ?? null) : options.backend)
}

/**
 * Upload files as a background Activity, inserting each reference as it lands.
 *
 * Resolves with the finished Activity. Callers that need to know whether it worked (the
 * dialog, which stays open on failure) should inspect `state`; callers that do not (the
 * drop handler) can ignore it entirely - the toast reports for them.
 */
export function startAssetUpload(
    view: EditorView,
    store: AssetStore,
    files: readonly File[],
    pos: number,
    options: AssetUploadOptions = {},
): Promise<Activity> {
    const total = files.reduce((sum, f) => sum + f.size, 0)
    const label = files.length === 1 ? files[0].name : `${files.length} assets`
    const optimize = options.optimizeImages === false ? undefined : (options.optimizer ?? optimizeImage)

    return runActivity({
        kind: 'asset-upload',
        title: `Uploading ${label}`,
        phases: [{ label: 'Uploading', unit: 'bytes' }],
        run: async (handle) => {
            // The one check for all three routes, before a byte moves: a locked Protected
            // Document's body drops every insert, and an asset saved for a reference that
            // could never land is an orphan the user paid to upload. Failing the Activity
            // rather than returning early is what makes a refused drop or paste visible.
            if (!bodyWritable(view.state)) throw new Error(LOCKED_BODY_MESSAGE)
            handle.beginPhase(0, total)
            const result = await uploadAndInsert(view, store, files, pos, {
                // The total shrinks as optimised files replace their originals; the bar follows.
                onBytes: (done, remaining) => handle.report({ phase: 0, done, total: remaining }),
                onFileBytes: options.onFileBytes,
                signal: handle.signal,
                optimize,
                ...(options.place ? { place: options.place } : {}),
            }).catch((error: unknown) => {
                throw explainUploadFailure(error, files.map((file) => file.name))
            })
            if (result.cancelled) {
                // Not a failure: what landed is real, referenced, and staying.
                return {
                    state: 'partial',
                    detail: `Cancelled after ${result.uploaded} of ${files.length}. What uploaded was kept.`,
                }
            }
            // A file whose block was deleted before it landed is stored and referenced nowhere: the
            // outcome stays on screen and says where the file is.
            if (result.unplaced) return { state: 'partial', detail: uploadOutcomeLine(view, unplacedDetail(result.unplaced, result.uploaded), options) }
            return { detail: uploadOutcomeLine(view, uploadDetail(result), options) }
        },
    })
}

/** "a.png, b.png and c.png". */
function listNames(names: readonly string[]): string {
    return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/**
 * The outcome line of an upload some of whose files landed nowhere, their block deleted while they
 * uploaded: what did land first, then which files did not and where they are.
 */
export function unplacedDetail(unplaced: readonly string[], uploaded: number): string {
    const one = unplaced.length === 1
    const said = `${listNames(unplaced)} ${one ? 'was' : 'were'} uploaded, but ${one ? 'its' : 'their'} block was deleted. Find ${one ? 'it' : 'them'} in the Library.`
    const landed = uploaded - unplaced.length
    return landed > 0 ? `${landed} ${landed === 1 ? 'asset' : 'assets'} uploaded. ${said}` : said
}

/**
 * The outcome line: "2 assets uploaded", or, when the graph already held some of the bytes
 * (ADR 0053), say so - "already in this graph, reused" - rather than claim an upload that
 * never happened. When a stored file was optimised (ADR 0080) the bytes that moved follow, before
 * and after - "3.1 MB → 480.0 KB" - which is the only place a user sees what it did, the dialog
 * having closed. The outcome's figures already leave reused files out (nothing moved for them),
 * so an all-reused batch has no saving to show. A file a synced graph kept on this device for
 * want of the server (ADR 0143) is said to be saved here, to upload later, never "uploaded".
 */
export function uploadDetail(outcome: Omit<UploadOutcome, 'cancelled' | 'queued'> & { queued?: number }): string {
    const { uploaded, reused, optimized, givenBytes, storedBytes } = outcome
    const queued = outcome.queued ?? 0
    const plural = (n: number) => (n === 1 ? 'asset' : 'assets')
    const fresh = uploaded - reused - queued
    const saving = optimized > 0 ? `, ${formatBytes(givenBytes)} → ${formatBytes(storedBytes)}` : ''
    // The first part names the noun ("2 assets"); the rest are counts of the same assets.
    const parts = [
        ...(fresh > 0 ? [{ count: fresh, says: 'uploaded' }] : []),
        ...(reused > 0 ? [{ count: reused, says: 'already in this graph, reused' }] : []),
        ...(queued > 0 ? [{ count: queued, says: 'saved on this device, to upload when the sync server can be reached' }] : []),
    ]
    if (parts.length === 0) return `${uploaded} ${plural(uploaded)} uploaded${saving}`
    const [first, ...rest] = parts
    const said = [`${first.count} ${plural(first.count)} ${first.says}`, ...rest.map((part) => `${part.count} ${part.says}`)].join(', ')
    // An all-reused batch moved no bytes, so it has no saving to show.
    return fresh === 0 && queued === 0 ? said : `${said}${saving}`
}
