/**
 * The upload half of a [[Rich Paste]] (CONTEXT.md; ADR 0090; plan `2026-09-22 Rich Paste.md`): the
 * images the converter wrote as remote links, fetched, stored as [[Asset]]s and their references
 * rewritten in place as each lands.
 *
 * The text has already landed with every image as `![alt](https://…)`, which renders from the web
 * at once. What this does, as one [[Activity]]:
 *
 * 1. Keeps the images whose reference is still inside the paste (a paste undone meanwhile has
 *    nothing to upload into) and marks each as uploading, which the image widget shows as a
 *    notice over the picture (`uploading-images.ts`).
 * 2. Fetches each. A `data:` source decodes; an `http(s)` one is fetched with CORS, which most
 *    hosts refuse - the browser cannot read those bytes, and the image stays a [[Remote Image]]
 *    with its notice cleared. Nothing is fetched twice for the same source.
 * 3. Hands what could be read to the upload pool (`uploadAndInsert`) with [[Image Optimisation]]
 *    on, as every hand route has it, and a `place` that rewrites the references rather than
 *    inserting one: every image line inside the paste whose source is the stored image, found at
 *    that moment, so edits around them do not matter. A reference that is gone is left alone (the
 *    asset is stored; the orphan scan lists it, as a cancelled upload's is today).
 * 4. Clears every notice on the way out, whether the upload landed, failed or was cancelled.
 *
 * **Only inside the paste.** The paste records the range it landed in ({@link pastedRangesField},
 * mapped through every later change), and a reference is one of its own image lines with the
 * source in question, never a line inside a fenced block or the frontmatter, and never the same
 * address somewhere else on the page - an earlier paste's [[Remote Image]], or a code sample that
 * happens to show it - which would be rewritten in the wrong undo step.
 *
 * A rewrite joins the paste's undo step (`dispatchIntoPreviousUndoStep`) while that step is still
 * the last one, so one undo removes the whole paste and never turns a stored image back into a
 * remote link; after any other edit or a caret move the rewrite is a step of its own.
 */

import { explainUploadFailure } from '#lib/storage/upload-failure.js'
import { runActivity } from '#lib/activity/store.js'
import type { Activity } from '#lib/activity/types.js'
import { type AssetStore, type SavedAsset, isImageExt, splitNameExt } from '#lib/storage/fs/asset-store.js'
import { type ChangeSpec, EditorState, StateEffect, StateField, type TransactionSpec } from '@codemirror/state'
import { type EditorView, ViewPlugin } from '@codemirror/view'

import { decodeDataUrl } from '../publish/host/data-url'
import { fencedBlocks } from '../fenced-code'
import { opaqueLineFlags } from '../outliner'

import { uploadAndInsert } from './asset-upload'
import { LOCKED_BODY_MESSAGE, bodyWritable } from './body-writable'
import { nameClipboardFile } from './clipboard-assets'
import { dispatchIntoPreviousUndoStep } from './editor-history'
import { liveEditorView } from './editor-succession'
import type { PastedImage } from './html-blocks'
import { type ImageOptimizer, optimizeImage } from './image-optimize'
import type { Backend } from '#lib/document/frontmatter/proposal.js'

import { uploadDetail, uploadOutcomeLine } from './upload-activity'
import { setImageUploading } from './uploading-images'

/** Fetches run this many at a time: a page's worth of images, not a flood. */
const FETCH_CONCURRENCY = 4

/** Where a Rich Paste landed, by its id; mapped through every later change. */
export interface PastedRange {
    id: number
    from: number
    to: number
}

/** Record a paste's range (in the coordinates of the document the transaction produces). */
export const addPastedRange = StateEffect.define<PastedRange>()
/** Forget a paste's range: its uploads are over. */
export const removePastedRange = StateEffect.define<number>()

/** The ranges of the Rich Pastes whose uploads are still running, mapped through every change. */
export const pastedRangesField = StateField.define<readonly PastedRange[]>({
    create: () => [],
    update(ranges, tr) {
        let next: PastedRange[] = tr.docChanged
            ? ranges.map((r) => ({ id: r.id, from: tr.changes.mapPos(r.from, 1), to: tr.changes.mapPos(r.to, -1) })).filter((r) => r.to > r.from)
            : [...ranges]
        let changed = tr.docChanged
        for (const effect of tr.effects) {
            if (effect.is(addPastedRange)) {
                next = [...next.filter((r) => r.id !== effect.value.id), effect.value]
                changed = true
            } else if (effect.is(removePastedRange)) {
                next = next.filter((r) => r.id !== effect.value)
                changed = true
            }
        }
        return changed ? next : ranges
    },
})

/** The range of paste `id`, or null once it is gone (undone, deleted, or its uploads over). */
export function pastedRange(state: EditorState, id: number): PastedRange | null {
    return state.field(pastedRangesField, false)?.find((r) => r.id === id) ?? null
}

export interface RemoteImageUploadOptions {
    /** The paste whose references these are: uploads find their references inside its range and nowhere else. */
    pasteId: number
    /** Test seam: the fetch to use. Defaults to the browser's. */
    fetch?: typeof fetch
    /** Test seam: the optimiser. Defaults to the browser's; never off on this route. */
    optimizer?: ImageOptimizer
    now?: () => Date
    /** Where the graph keeps its files, for the note a [[Protected Document]]'s upload ends with. The open graph's by default. */
    backend?: Backend | null
}

/**
 * The name a fetched image is stored under: the last segment of its path when that carries an image
 * extension (`photo.jpg`, the query string dropped), else the clipboard rule's timestamp name with
 * the extension the bytes' type gives (`image-2026-09-22-14-32-08.png`).
 */
export function imageFileName(src: string, type: string, now: Date = new Date()): string {
    try {
        const url = new URL(src)
        if (url.protocol === 'http:' || url.protocol === 'https:') {
            const last = decodeURIComponent(url.pathname.split('/').pop() ?? '')
            const { ext } = splitNameExt(last)
            if (ext && isImageExt(ext)) return last
        }
    } catch {
        // Not a url the platform parses: the generic name below.
    }
    return nameClipboardFile(new File([], '', { type }), now).name
}

/**
 * The image's bytes as a File, or null when the browser cannot have them: a host without CORS, a
 * response that is not an image, a network failure. A `data:` source is decoded in place: the
 * Client's Content Security Policy refuses `fetch` a `data:` url (`connect-src` has no `data:`),
 * which left every pasted `data:` image on the page as text.
 */
export async function fetchImageFile(src: string, fetchImpl: typeof fetch = fetch, now: Date = new Date()): Promise<File | null> {
    if (src.startsWith('data:')) return dataImageFile(src, now)
    try {
        const response = await fetchImpl(src, { mode: 'cors', credentials: 'omit', redirect: 'follow' })
        if (!response.ok) return null
        const blob = await response.blob()
        const type = (response.headers.get('content-type') ?? blob.type).split(';')[0].trim()
        if (!type.startsWith('image/')) return null
        return new File([blob], imageFileName(src, type, now), { type })
    } catch {
        return null
    }
}

/** A `data:` image's bytes as a File, or null when it is not an image or does not decode. */
function dataImageFile(src: string, now: Date): File | null {
    const type = src.slice('data:'.length, src.search(/[;,]/)).trim().toLowerCase()
    if (!type.startsWith('image/')) return null
    let bytes: Uint8Array
    try {
        bytes = decodeDataUrl(src)!
    } catch {
        return null // not base64 after all, or a payload with no comma
    }
    return new File([bytes as Uint8Array<ArrayBuffer>], imageFileName(src, type, now), { type })
}

/**
 * The stand-in a paste writes for a `data:` image too large for the text (`html-blocks.ts`): a
 * `blob:` address of its bytes, which the picture shows from while it uploads and which is fetched
 * as any address is (`connect-src` allows `blob:`). Null when it does not decode, and the image is
 * left out with its alt.
 */
export function dataUrlStandIn(href: string): string | null {
    const file = dataImageFile(href, new Date())
    return file ? URL.createObjectURL(file) : null
}

/** An image line's head, everything before `](src)`: an optional marker and checkbox, then `![alt`. */
const IMAGE_LINE_HEAD = /^\s*(?:-\s(?:\[[ xX]\]\s)?)?!\[[^\]]*$/

/**
 * The spans of `src` in the image lines of the pasted range: a line whose sole content is
 * `![alt](src)`, standalone or as a bullet's, outside any fenced block and the frontmatter.
 */
export function imageReferenceSpans(state: EditorState, range: { from: number; to: number }, src: string): { from: number; to: number }[] {
    return imageReferences(state, range, src).map(({ srcFrom }) => ({ from: srcFrom, to: srcFrom + src.length }))
}

/**
 * The image lines of the pasted range whose source is `src`: where each one's `![` starts, and where
 * the source starts. The source is compared as text, never compiled into a pattern: a `data:` source
 * can run to hundreds of kilobytes, which no regular expression engine takes.
 */
function imageReferences(state: EditorState, range: { from: number; to: number }, src: string): { markupFrom: number; srcFrom: number; end: number }[] {
    const lines = state.doc.toString().split('\n')
    const opaque = opaqueLineFlags(lines, fencedBlocks(lines))
    const tail = `](${src})`
    const found: { markupFrom: number; srcFrom: number; end: number }[] = []
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(Math.max(range.from, range.to)).number
    for (let n = first; n <= last; n++) {
        const line = state.doc.line(n)
        if (opaque[n - 1]) continue
        const text = line.text.trimEnd()
        if (!text.endsWith(tail)) continue
        const head = text.slice(0, text.length - tail.length)
        if (!IMAGE_LINE_HEAD.test(head)) continue
        const srcFrom = line.from + head.length + 2
        if (srcFrom < range.from || srcFrom + src.length > range.to) continue
        found.push({ markupFrom: line.from + head.lastIndexOf('!['), srcFrom, end: line.from + text.length })
    }
    return found
}

/** Whether the paste still carries a reference to `src`. */
export function referencePresent(state: EditorState, pasteId: number, src: string): boolean {
    const range = pastedRange(state, pasteId)
    return range !== null && imageReferenceSpans(state, range, src).length > 0
}

/**
 * The change that swaps every reference to `src` inside the paste for the stored asset's, keeping
 * each alt and any size hint; null when none is left. Dispatched through
 * {@link dispatchIntoPreviousUndoStep} so it undoes with the paste; it carries no user event, which
 * the history's join requires.
 */
export function rewriteImageReferences(state: EditorState, pasteId: number, src: string, ref: string): TransactionSpec | null {
    const range = pastedRange(state, pasteId)
    if (!range) return null
    const spans = imageReferenceSpans(state, range, src)
    if (spans.length === 0) return null
    return { changes: spans.map((span) => ({ from: span.from, to: span.to, insert: ref })) }
}

/**
 * The change that replaces every reference to a stand-in `src` inside the paste with `alt`, as a
 * dropped image's alt is kept (`html-blocks.ts`); null when none is left. A `blob:` stand-in shows
 * nothing once this tab is gone, so it never stays in the text.
 */
export function dropImageReferences(state: EditorState, pasteId: number, src: string, alt: string): TransactionSpec | null {
    const range = pastedRange(state, pasteId)
    if (!range) return null
    const found = imageReferences(state, range, src)
    if (found.length === 0) return null
    return { changes: found.map((ref) => ({ from: ref.markupFrom, to: ref.end, insert: alt })) }
}

/** Dispatch to whichever editor now stands for `view` (a Draft's promotion remounts it), if any. */
function dispatchLive(view: EditorView, spec: TransactionSpec): EditorView | null {
    const live = liveEditorView(view)
    if (!live.alive) return null
    live.view.dispatch(spec)
    return live.view
}

async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length)
    let next = 0
    const worker = async () => {
        while (next < items.length) {
            const i = next++
            out[i] = await fn(items[i])
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
    return out
}

/** "2 stay on the web": the sources that could not be read, but for stand-ins, which are not on the web (they become their alt text). */
function staysOnTheWeb(fetched: readonly { src: string; file: File | null }[], standIns: ReadonlyMap<string, string>): string {
    const remote = fetched.filter((f) => f.file === null && !standIns.has(f.src)).length
    return remote === 0 ? '' : `${remote} ${remote === 1 ? 'stays' : 'stay'} on the web`
}

/**
 * What each `blob:` stand-in this tab made came to once its upload ended: the asset it was stored
 * as, or the alt text it fell back to. Kept for the tab's life (a few short strings each), since a
 * reference to one can come back after its address is let go: a Redo of a paste undone while it
 * uploaded, an image line edited out of the shape the rewrite finds, or a paste of text copied from
 * it. {@link settledStandInChanges} writes such a reference as what it came to.
 */
const settledStandIns = new Map<string, { ref: string } | { alt: string }>()

/** An image whose source is a `blob:` address: the alt, then the source. */
const BLOB_IMAGE = /!\[([^\]\n]*)\]\((blob:[^)\s]+)\)/g

/**
 * The changes that write every reference in `text` (which starts at `offset` in the document) to a
 * stand-in whose upload has ended as what it came to: the stored asset's reference, or the alt.
 */
function settledStandInChanges(text: string, offset: number): ChangeSpec[] {
    const changes: ChangeSpec[] = []
    for (const match of text.matchAll(BLOB_IMAGE)) {
        const settled = settledStandIns.get(match[2])
        if (!settled) continue
        const from = offset + match.index
        if ('ref' in settled) {
            const srcFrom = from + match[0].length - 1 - match[2].length
            changes.push({ from: srcFrom, to: srcFrom + match[2].length, insert: settled.ref })
        } else changes.push({ from, to: from + match[0].length, insert: settled.alt })
    }
    return changes
}

/**
 * The change that writes every reference in `state` to a stand-in whose upload has ended as what it
 * came to, or null when there is none.
 */
export function settleStandInReferences(state: EditorState): TransactionSpec | null {
    if (settledStandIns.size === 0) return null
    const text = state.doc.toString()
    if (!text.includes('blob:')) return null
    const changes = settledStandInChanges(text, 0)
    return changes.length === 0 ? null : { changes }
}

/**
 * Any change that brings back a reference to a stand-in whose upload has ended writes it as what it
 * came to, so a dead `blob:` address never reaches the saved text: a typed or pasted change in the
 * same transaction, and an Undo or Redo (which the history dispatches past every filter) just
 * after, in the step it undid or redid.
 */
const settleInTransaction = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || settledStandIns.size === 0) return tr
    const lines = new Set<number>()
    tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        for (let n = tr.newDoc.lineAt(fromB).number; n <= tr.newDoc.lineAt(toB).number; n++) lines.add(n)
    })
    const changes = [...lines].flatMap((n) => {
        const line = tr.newDoc.line(n)
        return line.text.includes('blob:') ? settledStandInChanges(line.text, line.from) : []
    })
    return changes.length === 0 ? tr : [tr, { changes, sequential: true }]
})

const settleAfterHistory = ViewPlugin.define((view) => ({
    update(update) {
        if (!update.docChanged || settledStandIns.size === 0) return
        if (!update.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'))) return
        // Not while this update runs: CodeMirror takes no dispatch from inside one.
        queueMicrotask(() => {
            const live = liveEditorView(view)
            const spec = live.alive ? settleStandInReferences(live.view.state) : null
            if (spec) dispatchIntoPreviousUndoStep(live.view, spec)
        })
    },
}))

/** The editor's half of {@link settledStandIns}: registered with Rich Paste (`augmentations/rich-paste.ts`). */
export const standInSettler = [settleInTransaction, settleAfterHistory]

/**
 * Every stand-in that was not stored becomes its alt text, in the paste's undo step; every one
 * stored but left in the text (its image line edited out of the shape the rewrite finds) becomes
 * the stored asset; and every stand-in's address is let go, what it came to kept for a reference
 * that comes back ({@link settledStandIns}).
 */
function dropStandIns(view: EditorView, pasteId: number, standIns: ReadonlyMap<string, string>, stored: ReadonlyMap<string, string>): void {
    for (const [src, alt] of standIns) {
        const ref = stored.get(src)
        settledStandIns.set(src, ref === undefined ? { alt } : { ref })
        if (ref === undefined) dispatchLiveIntoPaste(view, (state) => dropImageReferences(state, pasteId, src, alt))
    }
    if (standIns.size > 0) dispatchLiveIntoPaste(view, settleStandInReferences)
    for (const src of standIns.keys()) URL.revokeObjectURL(src)
}

/** The change `plan` makes in whichever editor now stands for `view`, if any, in the paste's undo step. */
function dispatchLiveIntoPaste(view: EditorView, plan: (state: EditorState) => TransactionSpec | null): void {
    const live = liveEditorView(view)
    const spec = live.alive ? plan(live.view.state) : null
    if (spec) dispatchIntoPreviousUndoStep(live.view, spec)
}

/** Nothing is stored into a body that cannot be written; the stand-ins' addresses go all the same. */
function refuseLockedBody(view: EditorView, pasteId: number, standIns: ReadonlyMap<string, string>): never {
    dropStandIns(view, pasteId, standIns, new Map())
    throw new Error(LOCKED_BODY_MESSAGE)
}

/** Store the readable images of a Rich Paste and rewrite their references, as a background Activity. */
export function startRemoteImageUpload(view: EditorView, store: AssetStore, images: readonly PastedImage[], options: RemoteImageUploadOptions): Promise<Activity> {
    const fetchImpl = options.fetch ?? fetch
    const optimize = options.optimizer ?? optimizeImage
    const now = options.now ?? (() => new Date())
    const { pasteId } = options
    // One upload per source, however many times the selection showed it.
    const sources = [...new Set(images.map((image) => image.src))]
    const label = sources.length === 1 ? 'a pasted image' : `${sources.length} pasted images`
    // The stand-ins for data: images too large for the text, with the alt each falls back to.
    const standIns = new Map(images.filter((image) => image.standIn).map((image) => [image.src, image.alt]))

    return runActivity({
        kind: 'asset-upload',
        title: `Uploading ${label}`,
        phases: [{ label: 'Uploading', unit: 'bytes' }],
        run: async (handle) => {
            if (!bodyWritable(view.state)) refuseLockedBody(view, pasteId, standIns)
            const pending = sources.filter((src) => referencePresent(view.state, pasteId, src))
            const marked = new Set(pending)
            // Each stored source, with the asset it was stored as.
            const stored = new Map<string, string>()
            // Named for the failure message before any file is read: the pasted image, or images.
            let names = [sources.length === 1 ? 'The pasted image' : 'The pasted images']
            const mark = (src: string, uploading: boolean) => {
                if (!uploading) marked.delete(src)
                dispatchLive(view, { effects: setImageUploading.of({ src, uploading }) })
            }
            for (const src of pending) mark(src, true)
            try {
                const fetched = await mapLimited(pending, FETCH_CONCURRENCY, async (src) => {
                    if (handle.signal.aborted) return { src, file: null }
                    const file = await fetchImageFile(src, fetchImpl, now())
                    if (!file) mark(src, false) // unreadable: it stays a Remote Image, and says nothing more
                    return { src, file }
                })
                if (handle.signal.aborted) return { state: 'partial', detail: 'Cancelled. The images stay on the web.' }
                const readable = fetched.filter((f): f is { src: string; file: File } => f.file !== null)
                names = readable.map((r) => r.file.name)
                const stays = staysOnTheWeb(fetched, standIns)
                if (readable.length === 0) return { detail: stays || 'Nothing to upload' }
                handle.beginPhase(0, readable.reduce((sum, r) => sum + r.file.size, 0))
                const result = await uploadAndInsert(view, store, readable.map((r) => r.file), 0, {
                    onBytes: (done, remaining) => handle.report({ phase: 0, done, total: remaining }),
                    signal: handle.signal,
                    optimize,
                    place: (live: EditorView, asset: SavedAsset, index: number) => {
                        const { src } = readable[index]
                        const rewrite = rewriteImageReferences(live.state, pasteId, src, asset.ref)
                        marked.delete(src)
                        stored.set(src, asset.ref)
                        const clear = setImageUploading.of({ src, uploading: false })
                        if (rewrite) dispatchIntoPreviousUndoStep(live, { ...rewrite, effects: clear })
                        else live.dispatch({ effects: clear })
                    },
                })
                if (result.cancelled) {
                    return { state: 'partial', detail: `Cancelled after ${result.uploaded} of ${readable.length}. What uploaded was kept - the rest stay on the web.` }
                }
                return { detail: uploadOutcomeLine(view, [uploadDetail(result), stays].filter(Boolean).join(' - '), { backend: options.backend }) }
            } catch (error) {
                // Logged with its detail, told in plain words: never the engine's own message.
                throw explainUploadFailure(error, names)
            } finally {
                // Whatever the exit, no picture is left saying it is uploading, no stand-in is left in
                // the text, and the paste's range is let go.
                for (const src of [...marked]) mark(src, false)
                dropStandIns(view, pasteId, standIns, stored)
                dispatchLive(view, { effects: removePastedRange.of(pasteId) })
            }
        },
    })
}
