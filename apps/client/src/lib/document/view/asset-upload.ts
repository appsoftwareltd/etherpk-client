/**
 * Shared asset-insertion logic for the three upload routes (the `asset.upload` Command,
 * editor drag-and-drop and paste). Reading the file bytes, saving through the active
 * {@link AssetStore}, and writing the markdown reference into the editor is the same
 * work whichever route triggered it — only the trigger and the insert position differ.
 */

import { StateEffect } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import { mapWithPool } from '#lib/concurrency.js'
import { type AssetStore, type SavedAsset, buildAssetMarkdown } from '#lib/storage/fs/asset-store.js'
import { imageDisplaySizeOf } from '#lib/storage/fs/graph-settings.js'

import { getActiveGraphSettings } from '../active-graph-settings'
import { bulletContent, contentColumn, isBulletLine, lineIndent } from '../outliner'
import { normalizeDisplaySize } from './augmentations/image-display-size'
import { type LiveEditorView, liveEditorView } from './editor-succession'
import type { ImageOptimizer } from './image-optimize'
import { lineBreakNeededAt, pastedLineOpening } from './paste-clamp'
import { holdUploadPlace, landingPosition, outOfWord, placeholderLabel, placeUnchanged, releaseUploadPlace, type UploadPlace, uploadPlace, uploadPlaces, uploadPlacesField } from './upload-places'

/**
 * The editor an upload started in was torn down with nothing taking its place - the tab closed
 * - before the reference could be written. `stored` names every asset whose bytes reached the
 * graph before that was noticed; the message says what to do about them, because nothing else
 * will.
 */
export class EditorGoneError extends Error {
    constructor(stored: readonly string[]) {
        const names = stored.map((name) => `"${name}"`).join(', ')
        super(
            stored.length === 0
                ? 'The editor this upload started in has closed. Nothing was stored.'
                : `The editor this upload started in has closed, so ${names} ${stored.length === 1 ? 'is' : 'are'} stored but not referenced. ` +
                      'Upload again where you want it, or remove it with the orphan scan in Graph Settings › Maintenance.',
        )
        this.name = 'EditorGoneError'
    }
}

/** Files uploaded at once; mirrors the import path's bound (see `materialize-server.ts`). */
const UPLOAD_CONCURRENCY = 6
/** Combined in-flight bytes: `save` holds each file in memory, so a batch of large videos would otherwise pile up. */
const MAX_UPLOAD_BYTES_IN_FLIGHT = 64 * 1024 * 1024

/** The graph's default maximum image display size, normalised, or undefined when switched off/invalid. */
export function defaultMaxImageDisplaySize(): string | undefined {
    const spec = imageDisplaySizeOf(getActiveGraphSettings())
    return spec ? (normalizeDisplaySize(spec) ?? undefined) : undefined
}

/**
 * Insert a saved asset's markdown at `at`, returning the offset just after the reference: where the
 * next file of the same batch goes. The caret is left after the reference, or after the line break
 * that keeps an image clear of the text that followed it.
 *
 * Images carry the graph's default max display-size hint (Graph Settings) unless switched off, and
 * only render when they are the sole content of a line ({@link imageEmbedAugmentation}), so an
 * image dropped mid-line is padded with newlines; inline links are inserted as-is.
 *
 * `follows` puts the reference on a new line after `at`, where a pasted line would start
 * ({@link pastedLineOpening}): every file of a batch after the first, `at` being the end of the
 * reference before it, and a file whose position is in the frontmatter or at the end of a delimiter
 * line ({@link lineBreakNeededAt}). Run together on one line, a batch's links and their action
 * clusters left no gap to place the caret in, and an outline got one block holding them all.
 */
export function insertAssetMarkdown(view: EditorView, asset: SavedAsset, at: number, follows = false, moveCaret = true): number {
    const md = buildAssetMarkdown(asset, asset.isImage ? defaultMaxImageDisplaySize() : undefined)
    if (follows) return insertOnNextLine(view, md, asset.isImage, at, moveCaret)
    if (asset.isImage) return insertImage(view, md, at, moveCaret)
    return insertAround(view, at, '', md, '', moveCaret)
}

/**
 * Put `lead`, the reference `md` and `trail` in at `at`, as one change, leaving the caret after all
 * three. Returns the offset just after the reference, as the editor's filters left it: a filter can
 * add to the change (the fence guard pads a code line short of its fence column), so the offset is
 * carried through the transaction as the selection's anchor and read back, never computed.
 *
 * Without `moveCaret` the person's selection is left where they put it, mapped through the insert:
 * they moved on while the bytes were in flight, and moving their caret would also tidy the line they
 * are typing on (`leave-tidy.ts`). The reference's end is then found in the text just after `at`,
 * where a filter's padding can only have pushed it on.
 */
function insertAround(view: EditorView, at: number, lead: string, md: string, trail: string, moveCaret = true): number {
    const insert = `${lead}${md}${trail}`
    const end = at + lead.length + md.length
    if (!moveCaret) {
        view.dispatch({ changes: { from: at, insert }, userEvent: 'input.complete' })
        const found = view.state.sliceDoc(at, Math.min(view.state.doc.length, at + insert.length + 256)).indexOf(md)
        return found === -1 ? end : at + found + md.length
    }
    view.dispatch({ changes: { from: at, insert }, selection: { anchor: end, head: at + insert.length }, userEvent: 'input.complete' })
    const { anchor, head } = view.state.selection.main
    if (anchor !== head) view.dispatch({ selection: { anchor: head } })
    return anchor
}

/** A reference on a new line after `at` ({@link pastedLineOpening}). */
function insertOnNextLine(view: EditorView, md: string, isImage: boolean, at: number, moveCaret = true): number {
    const opening = pastedLineOpening(view.state, at)
    // Text after `at` (a batch dropped mid-line) follows the last reference, as it follows pasted
    // lines; under an image it takes the next line, at the new line's column, so the image renders.
    const after = view.state.sliceDoc(at, view.state.doc.lineAt(at).to)
    const trail = isImage && after.trim() !== '' ? '\n' + ' '.repeat(opening.column) : ''
    return insertAround(view, at, opening.text, md, trail, moveCaret)
}

/** An image, which renders only as the whole of its line. */
function insertImage(view: EditorView, md: string, at: number, moveCaret = true): number {
    const line = view.state.doc.lineAt(at)
    // Dropping onto an EMPTY bullet → the image becomes the bullet's own content (`- ![…]`), which
    // renders inline on the bullet line ({@link imageEmbedAugmentation}). Insert after the marker.
    if (isBulletLine(line.text) && bulletContent(line.text).trim() === '') return insertAround(view, line.to, '', md, '', moveCaret)
    // Otherwise an image only renders as its own line, so put it on one, clamped to the block's
    // content column (ADR 0020) — aligned under the bullet rather than dropping to column 0.
    const indent = ' '.repeat(isBulletLine(line.text) ? contentColumn(line.text) : lineIndent(line.text))
    const lead = view.state.sliceDoc(line.from, at).trim() !== '' ? '\n' + indent : ''
    const trail = view.state.sliceDoc(at, line.to).trim() !== '' ? '\n' + indent : ''
    return insertAround(view, at, lead, md, trail, moveCaret)
}

/**
 * Insert the `index`th file of a batch at `pos`: the first where the upload started, unless that
 * cannot hold text ({@link lineBreakNeededAt}), and every later one on a line of its own after the
 * reference before it. Returns where the next file goes.
 */
function insertNext(view: EditorView, asset: SavedAsset, pos: number, index: number, moveCaret = true): number {
    if (index > 0) return insertAssetMarkdown(view, asset, pos, true, moveCaret)
    const breakAt = lineBreakNeededAt(view.state, pos)
    return breakAt === null ? insertAssetMarkdown(view, asset, pos, false, moveCaret) : insertAssetMarkdown(view, asset, breakAt, true, moveCaret)
}

/** Where one upload's references go, as its files land one after another. */
interface Landing {
    /** The editor they go into: the one the upload started in, or whichever replaced it. */
    target: EditorView
    /** Where the next one goes when the upload holds no place (a Rich Paste's, or a remount's). */
    pos: number
    /** Where the last insert left the caret, while it is following the references. */
    caretLeft: number | null
    /** The upload's place in `target` (`upload-places.ts`), or null when it holds none. */
    placeId: number | null
    /** The files, as given, whose block was deleted before they landed. */
    unplaced: string[]
}

/**
 * Put the `index`th file's reference where it belongs (`upload-places.ts`): nowhere when its block
 * was deleted; at the place while its line is as it was, after the word it started in; at the end
 * of the line when the line has changed. Then hold the place after it for the files still to come.
 */
function landNext(landing: Landing, asset: SavedAsset, index: number, files: readonly File[], place: UploadOptions['place']): void {
    const { target } = landing
    const live = liveEditorView(target)
    const held = landing.placeId === null ? null : uploadPlace(target.state, landing.placeId)
    if (held?.gone) {
        // Named as it was given, which is the name the person knows it by.
        landing.unplaced.push(files[index].name)
        return
    }
    const { at, placeAt } = whereNext(landing, held, index, live)
    landing.pos = at
    landing.target = live.view
    // A place of the host's own says when it had nowhere to put the file, which is then reported as any unplaced file is.
    if (place) {
        if (place(landing.target, asset, index) === false) landing.unplaced.push(files[index].name)
    } else insertFollowing(landing, asset, index, placeAt)
    const rest = files.slice(index + 1).map((file) => file.name)
    if (landing.placeId !== null && rest.length > 0) landing.target.dispatch({ effects: holdUploadPlace.of({ id: landing.placeId, at: landing.pos, label: placeholderLabel(rest) }) })
}

/**
 * Where the `index`th reference goes in the live editor, and where the caret is if it stayed at the
 * upload's place with the line as it was (null when the line changed). Read in the editor the place
 * was held in, then carried across any remount.
 */
function whereNext(landing: Landing, held: UploadPlace | null, index: number, live: LiveEditorView): { at: number; placeAt: number | null } {
    const { state } = landing.target
    if (!held) return { at: live.mapPos(landing.pos), placeAt: live.mapPos(landing.pos) }
    const start = landingPosition(state, held)
    // The first file never lands inside a word; each after it follows the reference before.
    const at = index === 0 && live.view === landing.target ? outOfWord(state, start) : start
    return { at: live.mapPos(at), placeAt: placeUnchanged(state, held) ? live.mapPos(start) : null }
}

/**
 * Insert a reference at `landing.pos`. The caret follows it only while it is where the references
 * land: at the upload's place with the line as it was (`placeAt`, null when the line changed), or
 * just after the reference before. A person who has typed since, on that line or elsewhere, keeps
 * their caret (UI rule 9).
 */
function insertFollowing(landing: Landing, asset: SavedAsset, index: number, placeAt: number | null): void {
    const { main, ranges } = landing.target.state.selection
    const follows = ranges.length === 1 && main.empty && (main.head === placeAt || main.head === landing.caretLeft)
    landing.pos = insertNext(landing.target, asset, landing.pos, index, follows)
    landing.caretLeft = follows ? landing.target.state.selection.main.head : null
}

/**
 * How an upload ended: what was referenced, and what the bytes that moved cost against what was
 * given. The three optimisation figures describe only files that were actually stored: a reused
 * file (ADR 0053) uploaded nothing, so it counts in none of them - a saving line built on it
 * would claim a saving on an upload that never happened.
 */
export interface UploadOutcome {
    uploaded: number
    /** Of `uploaded`, how many the graph already held (ADR 0053) - referenced, not stored. */
    reused: number
    cancelled: boolean
    /** Of the files stored, how many were stored re-encoded ([[Image Optimisation]], ADR 0080). */
    optimized: number
    /** The bytes the user gave, over the files stored. */
    givenBytes: number
    /** The bytes actually stored: less than `givenBytes` by what optimisation saved. */
    storedBytes: number
    /**
     * Of `uploaded`, how many a synced graph kept on this device because the Sync Server could
     * not be reached (ADR 0143): referenced already, uploaded later.
     */
    queued: number
    /**
     * Of `uploaded`, the names (as given) of those stored but referenced nowhere, because the block
     * they were uploaded into was deleted before they landed (`upload-places.ts`). Absent when none.
     */
    unplaced?: string[]
}

export interface UploadOptions {
    /**
     * Cumulative progress. `total` starts as the bytes given and shrinks by each saving as an
     * optimised file replaces its original, so a bar over it settles rather than stalling short.
     */
    onBytes?: (done: number, total: number) => void
    /**
     * Each file's own progress, `index` being its place in `files`: the bytes stored so far against
     * what that file will store (after [[Image Optimisation]], once that is known). The upload
     * dialog's line per file reads it.
     */
    onFileBytes?: (index: number, done: number, total: number) => void
    signal?: AbortSignal
    concurrency?: number
    /**
     * Applied to each file before it is saved ([[Image Optimisation]]): what it hands back is
     * what is stored and referenced. Absent ⇒ every file is stored exactly as given. Policy
     * lives with the caller (`startAssetUpload` defaults it on); this is only the mechanism.
     */
    optimize?: ImageOptimizer
    /**
     * Where a saved asset goes instead of being inserted at the running position: a [[Rich Paste]]
     * rewrites the reference it already wrote (`remote-image-upload.ts`). Called in file order on
     * the live editor, `index` being the file's place in `files`.
     */
    place?: (view: EditorView, asset: SavedAsset, index: number) => boolean | void
}

/** Each upload's place has an id of its own, so two uploads into one editor never move each other's. */
let nextPlaceId = 1

/**
 * Hold a place for an upload at `at` (`upload-places.ts`), adding the places to an editor that was
 * built without them. Returns the place's id.
 */
function holdPlace(view: EditorView, at: number, names: readonly string[]): number {
    const id = nextPlaceId++
    if (view.state.field(uploadPlacesField, false) === undefined) view.dispatch({ effects: StateEffect.appendConfig.of(uploadPlaces()) })
    view.dispatch({ effects: holdUploadPlace.of({ id, at, label: placeholderLabel(names) }) })
    return id
}

/**
 * Read each file, save it through the store, and insert its reference — sequentially, from
 * `startPos`.
 *
 * Reports byte-level progress and honours an abort. **Cancelling keeps what already
 * landed** (ADR 0035 §3): unlike an import, each asset is independent and its reference is
 * already in the user's document, so unwinding would mean deleting assets and editing the
 * document behind their back. The signal is checked between files - at admission to the pool
 * and again at the head of the encode queue - never mid-file.
 */
export async function uploadAndInsert(
    view: EditorView,
    store: AssetStore,
    files: readonly File[],
    startPos: number,
    options: UploadOptions = {},
): Promise<UploadOutcome> {
    let done = 0
    let total = files.reduce((sum, f) => sum + f.size, 0)
    let uploaded = 0
    let reused = 0
    let optimized = 0
    let givenBytes = 0
    let storedBytes = 0
    let queued = 0
    const unplaced: string[] = []
    const outcome = (cancelled: boolean): UploadOutcome => ({
        uploaded,
        reused,
        cancelled,
        optimized,
        givenBytes,
        storedBytes,
        queued,
        ...(unplaced.length > 0 ? { unplaced } : {}),
    })

    // Encodes run one at a time, whatever the upload concurrency: a decoded image is
    // width × height × 4 bytes, and six 12-megapixel canvases at once is a phone's whole
    // budget. A file admitted to the pool therefore waits its turn here having done nothing
    // yet, which is why the signal is checked again as its turn comes: without that a cancel
    // would let every admitted file through - encoded, read and saved after the user said stop.
    // The chain itself never rejects (an optimiser hands back the original on any failure, and
    // an abort is caught below), so one file's turn cannot poison the next.
    let encodeTurn: Promise<unknown> = Promise.resolve()
    const optimize = (file: File) => {
        if (!options.optimize) return Promise.resolve({ file, optimized: false })
        const turn = encodeTurn.then(() => {
            if (options.signal?.aborted) throw options.signal.reason
            return options.optimize!(file)
        })
        encodeTurn = turn.catch(() => undefined)
        return turn
    }

    // The editor the references go into. The one we were handed can be destroyed and replaced
    // while the bytes are in flight - a Draft's promotion remounts it - and a dispatch into a
    // destroyed view is silently dropped, so every insert first follows the succession to the
    // live view and carries its position across (see editor-succession.ts). A chain that ends on a
    // torn-down view has nowhere to insert: say so, naming everything already stored, rather
    // than write into nothing and leave it unreferenced with no word about it - and stop
    // admitting uploads, so the list does not grow while the failure is being reported.
    //
    // Where the references land is held in the editor while the bytes are in flight and mapped
    // through whatever is typed meanwhile, with a placeholder drawn at it (`upload-places.ts`). A
    // Rich Paste rewrites references it already wrote, so it holds none.
    const landing: Landing = {
        target: view,
        pos: startPos,
        caretLeft: null,
        placeId: options.place ? null : holdPlace(view, startPos, files.map((file) => file.name)),
        unplaced,
    }
    const editorGone = () => !liveEditorView(landing.target).alive

    // Completed-but-not-yet-inserted results, keyed by the file's original index, and the
    // index we are waiting on. Uploads finish in any order; inserts must not.
    const ready = new Map<number, { asset: SavedAsset; given: number; stored: number; optimized: boolean }>()
    let nextToInsert = 0
    const drain = () => {
        while (ready.has(nextToInsert)) {
            const { asset, given, stored, optimized: wasOptimized } = ready.get(nextToInsert)!
            if (editorGone()) throw new EditorGoneError([...ready.values()].map((r) => r.asset.name))
            landNext(landing, asset, nextToInsert, files, options.place)
            ready.delete(nextToInsert)
            nextToInsert += 1
            uploaded += 1
            if (asset.reused) {
                reused += 1
                continue
            }
            givenBytes += given
            storedBytes += stored
            if (wasOptimized) optimized += 1
            if (asset.queued) queued += 1
        }
    }

    try {
        await mapWithPool(
            files,
            async (file, index) => {
                // Nowhere to insert: do not add to what is stored. The catch below drains what
                // did complete and names it.
                if (editorGone()) throw new EditorGoneError([])
                options.onFileBytes?.(index, 0, file.size)
                const { file: stored, optimized: wasOptimized } = await optimize(file)
                if (wasOptimized) {
                    // The saving comes off the denominator the moment it is known, so the bar
                    // reflects the bytes that will actually move.
                    total -= file.size - stored.size
                    options.onBytes?.(done, total)
                }
                const bytes = new Uint8Array(await stored.arrayBuffer())
                let fileDone = 0
                const saved = await store.save({ name: stored.name, bytes, type: stored.type }, (delta) => {
                    done += delta
                    fileDone = Math.min(stored.size, fileDone + delta)
                    options.onBytes?.(done, total)
                    options.onFileBytes?.(index, fileDone, stored.size)
                })
                // A reused file moves no bytes, and is done all the same.
                if (fileDone < stored.size) options.onFileBytes?.(index, stored.size, stored.size)
                ready.set(index, { asset: saved, given: file.size, stored: stored.size, optimized: wasOptimized })
                drain()
            },
            {
                limit: options.concurrency ?? UPLOAD_CONCURRENCY,
                maxBytesInFlight: MAX_UPLOAD_BYTES_IN_FLIGHT,
                sizeOf: (file) => file.size,
                signal: options.signal,
            },
        )
        drain()
        return outcome(false)
    } catch (err) {
        // Insert whatever completed in order before giving up - those assets are uploaded
        // and paid for, and dropping their references would strand them.
        drain()
        if (options.signal?.aborted) return outcome(true)
        throw err
    } finally {
        // However it ended, the placeholder goes.
        if (landing.placeId !== null) {
            const live = liveEditorView(landing.target)
            if (live.alive) live.view.dispatch({ effects: releaseUploadPlace.of(landing.placeId) })
        }
    }
}
