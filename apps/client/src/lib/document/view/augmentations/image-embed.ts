/**
 * Augmentation: render a **standalone image** — a line whose only content is
 * `![alt](url)` — as an inline `<img>`. The alt-text display-size hint (`![alt|300](url)`;
 * see {@link parseImageDisplaySizeHint}) is a **maximum**: the image scales down to fit within it
 * (preserving aspect ratio) but a smaller image is never enlarged. A pure decoration over unaltered
 * markdown (ADR 0001).
 *
 * A mouse over the picture shows its actions and its resize handle, and a click on it puts the caret
 * on the picture's line, which reveals its raw markdown for editing (the line kind of
 * reveal-policy.ts). A finger or a pen has no hover, so its tap **selects** the picture instead
 * (image-select.ts): the actions and the handle show, **Edit as text** first, which is the mouse's
 * click. A click anywhere on a revealed line places the caret on it too (judged by the line you
 * *click*, via the DOM), so repositioning the caret with the mouse cannot collapse it. It collapses
 * again as soon as the caret is on another line, however it got there: a click on another picture
 * is one such way, and a tap on one parks the caret there for the same reason (image-select.ts).
 *
 * The Context Menu key and Shift+F10, with the caret on an image line over an asset, raise the
 * asset's [[Context Menu]], as a right-click on the picture does ({@link imageMenuTargetAtCaret}).
 *
 * The widget keeps CodeMirror's height map true (ADR 0022's height-integrity rule): its vertical
 * spacing is **padding, never margin**, because CM measures a block widget by its border box and
 * a margin is invisible height that shifts the click mapping of every line below (about 13px per
 * image, accumulating down a document until a click at the end of a line lands on the line
 * below); and when the decoded `<img>` replaces its placeholder the widget redraws itself through
 * a state effect ({@link imageDecoded}), since CM ignores mutations inside widget subtrees and would
 * otherwise keep the placeholder's height until the next transaction or scroll.
 * See tests-client/block-widget-height-map.test.ts.
 *
 * Caret placement on a revealed image line uses the browser's own hit-test ({@link posFromPoint})
 * against the markdown's text rows ({@link textRowY}): the revealed line reserves the image's
 * height, and a click in the empty space below the text lands on the last row by its X. It is a
 * pointer selection style ({@link imageLineSelection}), so a drag, a double click and Shift+click
 * select as on any line, and a touch is the browser's own. A click on the rendered image puts the
 * caret at the end of the markdown ({@link imageClickCaret}). See tests-client/image-caret.test.ts.
 *
 * The `src` comes from the injected `resolveAsset`: remote (`http(s):`/`data:`/`blob:`)
 * urls are used directly, asset references (`../assets/x.png`) are resolved to an object
 * URL through the active {@link AssetStore}. Retina auto-halving is deferred (DESIGN.md).
 *
 * Because that `src` arrives asynchronously (a synced asset is downloaded and decrypted first),
 * the `<img>` is kept OUT of the DOM until it has decoded: the browser would otherwise paint it
 * with no usable source — Chrome's broken-image icon and the alt text — every time the widget is
 * built, including each collapse of the raw markdown. A tinted placeholder with a spinner holds the
 * spot instead (`.cm-md-image--loading`), sized to the image's remembered footprint when there is
 * one so the swap-in does not move the layout. See tests-client/image-loading.test.ts.
 *
 * A resolve that fails in a way that passes (`AssetUnavailableError`: the connection, or a server
 * failing for a moment) turns the spinner into "Image not loaded. Retrying…" in the same box and
 * asks again (`asset-load-retry.ts`); any other failure shows the broken state.
 */

import { EditorSelection, EditorState, type Extension, Facet, findClusterBreak, Prec, type Range, StateEffect, StateField, type TransactionSpec } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, type MouseSelectionStyle, ViewPlugin, WidgetType, keymap } from '@codemirror/view'

import { AssetUnavailableError, type ResolvedAsset, assetNameFromRef, displayNameForRef, nameAsNamedForRef } from '#lib/storage/fs/asset-store.js'
import { type AssetContextMenuTarget, tryGetActiveCommandRegistry } from '#lib/surface/index.js'

import { assetTargetAt, attachAssetContextMenu, buildAssetActions, raiseAssetMenu } from './asset-actions'
import { isInDialog } from '../in-dialog'
import { loadAssetWithRetry } from './asset-load-retry'
import { withinClickSlop } from './click-slop'
import { BLOCK_WIDGET_SPACING, BULLET_BLOCK_DROP, blockWidgetIndent, proseTextInset } from './content-clamp'
import { displayMaxWidth, parseImageDisplaySizeHint } from './image-display-size'
import { type ImageFootprint, activeImageFootprints, persistableImageUrl } from './image-footprints'
import { isDirectImageUrl } from './image-target'
import { ASSET_REMOVE_REFERENCE, ASSET_RESTORE_FILE, ASSET_SAVE_ROTATION } from '../../commands/asset-commands'
import { runAssetCommand } from '../../asset-affordances'
import { leaveOnEscape, pictureKeepsEvent } from './image-keyboard'
import { type PictureRotation, endRotationSpec, pictureRotation, rotationField, savingSpec, turnRotationSpec } from './image-rotate'
import {
    imageDeselectSpec,
    imageTapSpec,
    isRenderedImageLine,
    leavePictureEffects,
    parkedImageField,
    parkedImageLine,
    selectedImageField,
    selectedImageLine,
} from './image-select'
import { actionButtonTheme, buildActionCluster } from './inline-actions'
import { HANDLE_INSIDE_MIN, MIN_DISPLAY_WIDTH, attachResizeHandle, displayWidthChange, resizeHandleTheme, screenScale, widestHere } from './resize-handle'
import { isProtectedDocumentFacet } from './protected-document'
import { drawnWithoutKeyboard, lineRevealed, revealInputsChanged, revealedLines } from './reveal-policy'
import { isBulletImageLine, isImageLine, parseImageLine } from '../../image-line'
import { analysisFor, editorAnalysisField } from '../analysis/editor-analysis'
import { editorDocument } from '../editor-document'
import { keyboardStaysFor } from '../keyboard-hold'
import { uploadingImagesField } from '../uploading-images'
import { overlayRightOffset } from '../picture-overlay'

/**
 * The height (px) reserved for the image line currently being edited, snapshotted when the line is
 * first revealed and **held by line number** until it is drawn again (the caret leaves, or the editor
 * loses the keyboard) — so editing the size hint
 * (`|800` → `|300`) doesn't make the reserved space jump around mid-edit; it updates only once the
 * markdown is collapsed and the image re-renders.
 */
const frozenHeightField = StateField.define<{ line: number; size: ImageSize | null } | null>({
    create: () => null,
    update(value, tr) {
        const line = revealedImageLine(tr.state)
        if (line === null) return null
        if (value && value.line === line) return value // hold the snapshot while editing the same line
        return { line, size: reservedSizeFor(tr.state.doc.line(line).text) }
    },
})

/**
 * The 1-based line number of the image line currently revealed for editing: the caret's, if it is one
 * and the reveal policy shows it. A part editor without the keyboard has its caret on a line it does
 * not reveal (reveal-policy.ts); no snapshot is taken then, so the one taken when it is revealed holds
 * the picture's height as drawn, not whatever was known before the picture had drawn at all.
 */
function revealedImageLine(state: EditorState): number | null {
    const n = state.doc.lineAt(state.selection.main.head).number
    const text = state.doc.line(n).text
    return isImageLine(text) && lineRevealed(state, n) ? n : null
}

export interface ImageEmbedOptions {
    /** Resolve an [[Asset Reference]] to its bytes, name and type; `null` ⇒ render a broken-image
     *  affordance. The widget needs more than the url: the overlay's download names the file. */
    resolveAsset: (ref: string) => Promise<ResolvedAsset | null>
    /**
     * Why an asset resolved to nothing: `deleted`, a file a person deleted that can still be restored,
     * or `missing`, one the graph does not hold. The picture's place says which, with Restore for a
     * deleted one (ADR 0227). Absent, every such picture is missing.
     */
    missingReason?: (ref: string) => Promise<'deleted' | 'missing'>
    /**
     * Whether a picture at an address on the network may load. Without it every such picture
     * loads, as in a graph. A [[Plain Folder]] gives one: its pictures wait for the person's word.
     */
    remote?: RemoteImagePolicy
}

/**
 * The say over pictures fetched from the network (`http:` and `https:` addresses). A picture
 * embedded in the text (`data:`) or held by the page (`blob:`) is not one.
 */
export interface RemoteImagePolicy {
    allowed(): boolean
    /** The person asked for remote pictures to load. */
    allow(): void
    /** Told when the answer changes. Returns an unsubscribe. */
    onChange(listener: () => void): () => void
}

const remoteImagePolicy = Facet.define<RemoteImagePolicy, RemoteImagePolicy | null>({ combine: (policies) => policies[0] ?? null })

const NETWORK_ADDRESS = /^https?:/i

/** The host a picture would be fetched from, for the sentence that says it was not. */
function hostOf(url: string): string {
    try {
        return new URL(url.trim()).host
    } catch {
        return 'the network'
    }
}

/** How far the action overlay is inset from the image's top-right corner. */
const OVERLAY_INSET = 6

/**
 * The first of a tapped picture's actions: show its markdown, as a mouse's click on it does. A tap
 * selects the picture, so this is how a finger gets to the text. The label is an Extension Fence's
 * for the same thing.
 */
const EDIT_AS_TEXT = { command: 'edit-as-text', icon: 'rename', label: 'Edit as text' }

/**
 * Whether the press under way in an editor is a finger's or a pen's, which a tap on a picture
 * selects where a mouse's click reveals. Set from `pointerdown`, which comes before the `mousedown`
 * a tap makes.
 */
const fingerPress = new WeakMap<EditorView, boolean>()

/**
 * Whether a touch starting on `target` leaves the keyboard as it is: one on a shown picture, its
 * resize handle or one of its actions. Its tap places no caret. Edit as text does, so that one is
 * the browser's own.
 */
function touchKeepsKeyboard(target: Element): boolean {
    const widget = target.closest<HTMLElement>('[data-augmentation="image"]')
    return widget !== null && pictures.has(widget) && target.closest(`[data-image-action="${EDIT_AS_TEXT.command}"]`) === null
}

/**
 * The document position under a screen point, via the browser's own hit-testing (real DOM
 * layout): the caller aims it at one of the markdown's text rows inside a revealed image line, whose
 * reserved height leaves empty space below the text, so a click anywhere in that space lands by
 * its X. The text row can be out of sight while the click is not: scrolled above the pane, or
 * under the app's own chrome. The hit test then lands outside `lineEl`, and the column is found
 * by X among the line's own characters instead ({@link domAtPoint}). Clamped to `[from, to]`; falls
 * back to `from` when neither finds a place.
 */
function posFromPoint(view: EditorView, lineEl: Element, x: number, y: number, from: number, to: number): number {
    const doc = document as Document & {
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
        caretRangeFromPoint?: (x: number, y: number) => globalThis.Range | null
    }
    let node: Node | undefined
    let offset = 0
    const caret = doc.caretPositionFromPoint?.(x, y)
    if (caret) {
        node = caret.offsetNode
        offset = caret.offset
    } else {
        const range = doc.caretRangeFromPoint?.(x, y)
        if (range) {
            node = range.startContainer
            offset = range.startOffset
        }
    }
    if (!node || !lineEl.contains(node)) {
        const located = domAtPoint(lineEl, x, y)
        if (!located) return from
        node = located.node
        offset = located.offset
    }
    try {
        const pos = view.posAtDOM(node, offset)
        return Math.max(from, Math.min(pos, to))
    } catch {
        return from
    }
}

/**
 * The place between characters of `lineEl` nearest to the screen point (`x`, `y`), measured from the
 * characters' own boxes, so it needs no hit test: on the row nearest `y` (a wrapped line has
 * several), the character edge nearest `x`. Null when the line has no text.
 */
function domAtPoint(lineEl: Element, x: number, y: number): { node: Text; offset: number } | null {
    const walker = document.createTreeWalker(lineEl, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let best: { node: Text; offset: number; rowDistance: number; distance: number } | null = null
    for (let text = walker.nextNode() as Text | null; text; text = walker.nextNode() as Text | null) {
        // By grapheme, as CodeMirror's own scan steps, so the caret never lands inside an emoji or
        // between a letter and its combining mark.
        for (let i = 0, next: number; i < text.length; i = next) {
            next = findClusterBreak(text.data, i)
            range.setStart(text, i)
            range.setEnd(text, next)
            const box = range.getBoundingClientRect()
            if (box.width === 0 && box.height === 0) continue
            // The row first, then the column: a character on the nearest row beats a nearer one above or below.
            const rowDistance = Math.max(0, box.top - y, y - box.bottom)
            // Before this character when `x` is in its left half, after it when in its right half.
            const offset = x < (box.left + box.right) / 2 ? i : next
            const distance = Math.min(Math.abs(x - box.left), Math.abs(x - box.right))
            if (!best || rowDistance < best.rowDistance || (rowDistance === best.rowDistance && distance < best.distance)) {
                best = { node: text, offset, rowDistance, distance }
            }
        }
    }
    return best && { node: best.node, offset: best.offset }
}

/**
 * The Y at which to hit-test a click on a revealed image line. The line holds the picture's height
 * open, so its markdown is a few rows at the top (more than one when it wraps) and the rest is empty
 * space: a click on the rows is tested where it is, and a click above or below them on the row
 * nearest it, which for the space below is the last row. Aiming every click at the first row left
 * the later rows of a wrapped line, and with them the end of the markdown, out of reach.
 */
function textRowY(view: EditorView, from: number, to: number, y: number): number {
    const first = view.coordsAtPos(from, 1)
    const last = view.coordsAtPos(to, -1)
    if (!first || !last) return y
    if (y < first.top) return (first.top + first.bottom) / 2
    if (y > last.bottom) return (last.top + last.bottom) / 2
    return y
}

/**
 * What a mouse's click, or Edit as text, on the rendered image at the line starting `lineFrom`
 * dispatches: the caret at the end of its markdown ({@link imageClickCaret}), which reveals the line,
 * and the caret leaving whatever line it was on, which draws another picture opened as text again.
 * Shared with the rule rows, so they drive the same transaction the pointer handler does.
 */
export function imageClickSpec(state: EditorState, lineFrom: number): TransactionSpec {
    // The selection and the park end outright: a caret already there moves nowhere.
    return { selection: { anchor: imageClickCaret(state, lineFrom) }, effects: leavePictureEffects() }
}

/**
 * What a press on the rendered picture at the line starting `lineFrom` dispatches, or one in the
 * margin beside it, which is the picture's: a finger's tap selects it, or puts the selected one's
 * actions away ({@link imageTapSpec}); a mouse's click opens it as text ({@link imageClickSpec}).
 * Shared with the rule rows, so they drive the same transaction the pointer handler does.
 */
export function imagePressSpec(state: EditorState, lineFrom: number, pointer: 'finger' | 'mouse'): TransactionSpec {
    return pointer === 'finger' ? imageTapSpec(state, lineFrom) : imageClickSpec(state, lineFrom)
}

/**
 * Where a click on a rendered image puts the caret: the end of its line's markdown, after the `)`,
 * so what is typed next follows the image and the size hint is a few keys to the left.
 */
export function imageClickCaret(state: EditorState, pos: number): number {
    const line = state.doc.lineAt(pos)
    return line.from + line.text.trimEnd().length
}

/**
 * Last rendered footprint of images (px), keyed by ref + size hint ({@link imageKey}), kept across
 * sessions by the open graph's store ({@link activeImageFootprints}). Kept outside the widgets so it survives decoration rebuilds:
 * when the caret reveals an image's raw markdown, we reserve this size on the line so the tall
 * image's space isn't collapsed — stopping the page from jumping up and back down. And it sizes the
 * height map's estimate and the loading placeholder before a picture has decoded, from the first
 * frame of a session. `height` is the **full vertical footprint including the wrap's spacing** so the
 * reserved line is exactly as tall as the rendered image (reserving only the content height shrinks
 * the line on reveal and pulls the document below it up); `width` is the rendered `<img>` width, used
 * to size the reveal placeholder tint to the image rather than the full editor width.
 */
type ImageSize = ImageFootprint
export function imageKey(url: string, maxWidth?: number, maxHeight?: number): string {
    return `${url}|${maxWidth ?? ''}|${maxHeight ?? ''}`
}

/**
 * How many times each image (by {@link imageKey}) has had its decoded `<img>` swapped into a widget.
 * The swap changes the widget's height behind CodeMirror's height map: mutations inside a widget
 * subtree are exempt from its observer, so the map keeps the placeholder's height and every line
 * below the image maps clicks to the wrong line until something else makes CM measure again. So
 * the widget bumps this and dispatches {@link imageDecoded}; the field rebuilds, the new widget
 * differs from the old only in this number (`updateDOM` keeps the picture in place), and CM,
 * seeing a changed block decoration, measures the visible blocks again (the render-coordinator
 * shape ADR 0022 prescribes). `requestMeasure()` alone is not enough: CM skips the content
 * measure unless something it tracks changed, and a document shorter than its pane keeps the
 * content box at the pane's height however tall the image grows inside it.
 */
const decodeGenerations = new Map<string, number>()
export const imageDecoded = StateEffect.define<string>()

/**
 * How many times a missing picture's file was restored from its place, by url: a new number is a new
 * widget, built from scratch, which reads the file again and shows it (ADR 0227). The redraw is the
 * {@link imageDecoded} effect's.
 */
const loadGenerations = new Map<string, number>()

/** How many times the picture `url` names has been loaded again after a restore or a delete. */
function loadGenerationOf(url: string): number {
    return loadGenerations.get(url) ?? 0
}

/** Every editor that draws pictures, so a file deleted or restored elsewhere is drawn again in each. */
const pictureViews = new Set<EditorView>()

const tracksPictureViews = ViewPlugin.define((view) => {
    pictureViews.add(view)
    return { destroy: () => void pictureViews.delete(view) }
})

/**
 * Files were deleted or restored, by their identities: a Folder graph's file names, a synced
 * graph's asset ids (ADR 0227). Each open editor draws its pictures of them again, so a deleted
 * one shows as missing and a restored one shows the picture, without the document being reopened.
 */
export function redrawAssetPictures(ids: readonly string[]): void {
    if (ids.length === 0) return
    const isOneOf = (url: string): boolean => {
        const name = assetNameFromRef(url)
        return !!name && ids.some((id) => name === id || name.includes(`.${id}.`) || name.endsWith(`.${id}`))
    }
    for (const view of pictureViews) {
        const urls = new Set<string>()
        for (let n = 1; n <= view.state.doc.lines; n++) {
            const image = parseImageLine(view.state.doc.line(n).text)
            if (image && isOneOf(image.url)) urls.add(image.url)
        }
        if (urls.size === 0) continue
        for (const url of urls) loadGenerations.set(url, (loadGenerations.get(url) ?? 0) + 1)
        view.dispatch({ effects: imageDecoded.of('') })
    }
}

/** One more decode of the image `key` names; the {@link imageDecoded} dispatched after it redraws the widget. */
export function markImageDecoded(key: string): void {
    decodeGenerations.set(key, (decodeGenerations.get(key) ?? 0) + 1)
}

/** How to stop asking for a widget's asset, by the widget's root: called when CodeMirror destroys it. */
const pendingLoads = new WeakMap<HTMLElement, () => void>()

/** The picture in a widget, by the widget's root, once it has decoded and entered the DOM. */
const pictures = new WeakMap<HTMLElement, HTMLImageElement>()

/** The positioned box the picture and its overlays share, in a widget's root. */
function wrapOf(root: HTMLElement): HTMLElement {
    return root.classList.contains('cm-md-image') ? root : (root.querySelector<HTMLElement>('.cm-md-image') ?? root)
}

class ImageWidget extends WidgetType {
    constructor(
        readonly url: string,
        readonly alt: string,
        /** Maximum display width in px (the image scales down to fit, never up). */
        readonly maxWidth: number | undefined,
        /** Maximum display height in px. */
        readonly maxHeight: number | undefined,
        readonly resolveAsset: (ref: string) => Promise<ResolvedAsset | null>,
        /** Where its line's text starts (`blockWidgetIndent`): a block image pads itself to it. Null at column 0. */
        readonly indent: string | null,
        /** Inline variant: the image is a bullet's sole content (`- ![…]`), rendered after the marker. */
        readonly inline = false,
        /** A [[Remote Image]] a Rich Paste is still storing: a notice over the picture says so (`uploading-images.ts`). */
        readonly uploading = false,
        /** See {@link decodeGenerations}: differs from the previous widget's once its picture has decoded. */
        readonly decodeGeneration = 0,
        /** A tap selected it (image-select.ts): its controls show, Edit as text among them. */
        readonly selected = false,
        /** Rotate is showing it turned (image-rotate.ts): Rotate again, Save and Cancel stand in for its actions. */
        readonly rotation: Omit<PictureRotation, 'pos'> | null = null,
        /**
         * The editor can be written: the picture offers its resize handle and Rotate. A read-only editor
         * (a theme preview, one waiting for its text, `text-arriving.ts`) has nothing to write.
         */
        readonly writable = true,
        readonly missingReason?: ImageEmbedOptions['missingReason'],
        /** See {@link loadGenerations}: differs once a missing picture's file was restored, so it loads again. */
        readonly loadGeneration = 0,
    ) {
        super()
    }

    eq(other: ImageWidget): boolean {
        return this.samePicture(other) && this.sameState(other)
    }

    /**
     * The same picture, drawn at the same size and place. The identity holds the address, the alt
     * text, the indent, the inline form and the load generation.
     */
    private samePicture(other: ImageWidget): boolean {
        return this.identity() === other.identity() && this.maxWidth === other.maxWidth && this.maxHeight === other.maxHeight
    }

    /** In the same state: uploading, decoded, selected, writable and turned alike. */
    private sameState(other: ImageWidget): boolean {
        return (
            this.uploading === other.uploading &&
            this.decodeGeneration === other.decodeGeneration &&
            this.selected === other.selected &&
            this.writable === other.writable &&
            sameRotation(this.rotation, other.rotation)
        )
    }

    /**
     * The remembered footprint, so the height map is near the truth from the moment a block widget is
     * (re)built rather than one line tall until the next measure (the rendered fence does the same).
     * The bullet variant is an inline box, whose line CM measures whole.
     */
    get estimatedHeight(): number {
        if (this.inline) return -1
        return activeImageFootprints().get(imageKey(this.url, this.maxWidth, this.maxHeight))?.height ?? -1
    }

    /** The widget apart from its notice and its size hint, stamped on the DOM so either changes in place. */
    private identity(): string {
        return [this.url, this.alt, this.indent, this.inline, this.loadGeneration].join('\u0000')
    }

    /** The size hint, stamped on the DOM beside the identity. */
    private sizeStamp(): string {
        return `${this.maxWidth ?? ''}x${this.maxHeight ?? ''}`
    }

    /**
     * The hint is a *maximum*: cap with max-width/max-height and leave width/height auto, so the image
     * scales down to fit (keeping its aspect ratio) but is never upscaled. Width is also capped to the
     * editor (`displayMaxWidth`) so a large hint can't overflow; no hint leaves the theme's 100%.
     */
    private applySize(img: HTMLImageElement): void {
        img.style.maxWidth = this.maxWidth !== undefined ? displayMaxWidth(this.maxWidth) : ''
        img.style.maxHeight = this.maxHeight !== undefined ? `${this.maxHeight}px` : ''
    }

    /**
     * A notice appearing or clearing, the decode generation moving on, a tap selecting or deselecting
     * it, or a shown picture's size hint changing (a drag of the resize handle) is the only difference
     * between two widgets of the same identity, and updating in place keeps the picture where it is;
     * anything else, the editor becoming writable among it, rebuilds the widget, which would otherwise reload the picture through its placeholder.
     */
    updateDOM(dom: HTMLElement, view: EditorView): boolean {
        if (!this.drawnAs(dom)) return false
        const img = pictures.get(dom)
        const resized = dom.dataset.imageSize !== this.sizeStamp()
        // A picture still loading keeps its placeholder, sized for the hint it was built with: rebuild.
        if (resized && !img) return false
        // The notice sits in the positioned box: the root itself for a bullet image, its child for a block image.
        const wrap = wrapOf(dom)
        const notice = wrap.querySelector('.cm-md-image-uploading')
        if (this.uploading && !notice) wrap.appendChild(this.buildUploadingNotice())
        else if (!this.uploading && notice) notice.remove()
        wrap.classList.toggle('cm-md-image--selected', this.selected)
        this.applyRotationIfDrawn(wrap, img)
        if (resized && img) {
            this.applySize(img)
            dom.dataset.imageSize = this.sizeStamp()
            // The footprint at the new size, under the new hint's key, once it is laid out: what a
            // reveal reserves and the next load's placeholder takes.
            requestAnimationFrame(() => this.recordFootprint(view, dom, img))
        }
        return true
    }

    /**
     * Whether `dom` draws this picture and can be updated in place: the same identity, and the editor
     * writable or not alike. One that became writable (it waited for its text, `text-arriving.ts`)
     * draws its resize handle and Rotate with the overlays, so it is drawn again.
     */
    private drawnAs(dom: HTMLElement): boolean {
        return dom.dataset.imageIdentity === this.identity() && dom.dataset.imageWritable === String(this.writable)
    }

    toDOM(view: EditorView): HTMLElement {
        // The positioned box the picture and its overlays share. A block image wraps it in a root that
        // carries the spacing from the lines around it as padding (BLOCK_WIDGET_SPACING), so the overlays'
        // insets stay measured from the picture's corner; the bullet variant is an inline box inside its
        // line and needs no root of its own.
        const wrap = document.createElement('div')
        wrap.className = ['cm-md-image', this.inline && 'cm-md-image--inline', this.selected && 'cm-md-image--selected'].filter(Boolean).join(' ')
        const root = this.inline ? wrap : document.createElement('div')
        if (root !== wrap) {
            root.className = 'cm-md-image-block'
            root.appendChild(wrap)
        }
        root.setAttribute('data-augmentation', 'image')
        root.dataset.imageIdentity = this.identity()
        root.dataset.imageSize = this.sizeStamp()
        root.dataset.imageWritable = String(this.writable)
        // Inline images sit right after the bullet marker (the marker stays real text); a block image
        // starts where its line's text would, under a bullet's text or a prose line's own spaces.
        if (!this.inline && this.indent) wrap.style.paddingLeft = this.indent

        // The `<img>` is created detached and only enters the wrap once it has decoded (or failed).
        // Setting `src` on a detached image still fetches it, so nothing is lost by waiting — but an
        // attached image with no usable source paints as the broken-image icon plus the alt text.
        const img = document.createElement('img')
        img.alt = this.alt
        this.applySize(img)

        const placeholder = wrap.appendChild(this.buildPlaceholder())
        // Over the placeholder and the picture alike: the notice is about the upload, not the decode.
        if (this.uploading) wrap.appendChild(this.buildUploadingNotice())

        // `reveal` / `fail` are the only exits from the loading state; whichever fires first wins,
        // and the other becomes a no-op (decode() and the load/error events overlap in when they fire).
        let settled = false
        const show = (canDownload: boolean, broken: boolean) => {
            placeholder.remove()
            wrap.appendChild(img)
            pictures.set(root, img)
            this.addOverlays(view, root, img, canDownload, broken)
            this.applyRotation(wrap, img)
            // The swap changed the widget's height behind CodeMirror's height map; redraw through the
            // state so CM measures again (see `decodeGenerations`). A widget torn down while the picture
            // was in flight (its line revealed, its pane closed) is not in the document and has nothing
            // to redraw.
            if (!root.isConnected) return
            const key = imageKey(this.url, this.maxWidth, this.maxHeight)
            markImageDecoded(key)
            view.dispatch({ effects: imageDecoded.of(key) })
        }
        const reveal = () => {
            if (settled) return
            settled = true
            show(true, false)
            this.recordFootprint(view, root, img)
        }
        const fail = () => {
            if (settled) return
            settled = true
            wrap.classList.add('cm-md-image--broken')
            // The image is still appended: with no usable source the browser renders its alt text,
            // which is the broken affordance's label (a bare dashed box says nothing). The overlay
            // still appears, minus download — a dead reference is exactly what trash is for.
            show(false, true)
        }
        img.addEventListener('error', fail)

        // "Ready" means DECODED, not merely loaded: `load` fires when the bytes are in, but appending
        // the element then can still cost a blank frame while a large image decodes. `decode()` waits
        // for the pixels; the `load` event is the fallback for when decode() rejects for a reason other
        // than a broken image (an unsupported pre-decode, the element being swapped) — a genuinely
        // broken image fires `error` instead and never gets a `naturalWidth`, so it stays failed.
        let decodeRejected = false
        const canDecode = typeof img.decode === 'function'
        img.addEventListener('load', () => {
            if (!canDecode || decodeRejected) reveal()
        })
        const start = (src: string) => {
            img.src = src
            if (!canDecode) return
            img.decode().then(reveal, () => {
                decodeRejected = true
                if (img.complete && img.naturalWidth > 0) reveal()
            })
        }
        const held = this.heldBack(view, placeholder, () => start(this.url))
        if (held) pendingLoads.set(root, held)
        else this.fetchPicture(root, placeholder, start, fail, () => this.showMissing(view, root, placeholder))
        return root
    }

    /**
     * The file the reference names is not there: deleted, or never in the graph (a [[Broken
     * Reference]], ADR 0227). The picture's place says which, by name, with **Restore** for a deleted
     * file and **Remove this reference**. Asked once the store has answered, so a file still coming
     * from the network is never called missing.
     */
    private showMissing(view: EditorView, root: HTMLElement, placeholder: HTMLElement): void {
        const reason = this.missingReason ? this.missingReason(this.url).catch(() => 'missing' as const) : Promise.resolve('missing' as const)
        void reason.then((why) => {
            if (!placeholder.isConnected && !root.isConnected) return
            this.drawMissing(view, root, placeholder, why)
            if (!root.isConnected) return
            // The box changed height behind CodeMirror's height map: measure again, as after a decode.
            const key = imageKey(this.url, this.maxWidth, this.maxHeight)
            markImageDecoded(key)
            view.dispatch({ effects: imageDecoded.of(key) })
        })
    }

    private drawMissing(view: EditorView, root: HTMLElement, placeholder: HTMLElement, why: 'deleted' | 'missing'): void {
        // The file's name as a person gave it: a synced reference's id is not a name.
        const name = nameAsNamedForRef(this.url)
        placeholder.className = 'cm-md-image--missing'
        placeholder.setAttribute('role', 'group')
        placeholder.setAttribute('aria-label', why === 'deleted' ? `${name}, deleted` : `${name}, missing`)
        placeholder.setAttribute('data-testid', 'image-missing')
        placeholder.dataset.reason = why
        placeholder.style.width = ''
        placeholder.style.height = ''
        placeholder.style.minHeight = ''
        placeholder.replaceChildren()
        const note = placeholder.appendChild(document.createElement('span'))
        note.className = 'cm-md-image-missing-note'
        note.textContent = why === 'deleted' ? `${name} was deleted.` : `${name} is not in this graph.`
        const target = () => assetTargetAt(view, wrapOf(root), this.url, 'start')
        const key = imageKey(this.url, this.maxWidth, this.maxHeight)
        if (why === 'deleted') {
            this.missingButton(placeholder, 'Restore', 'image-missing-restore', async () => {
                const at = target()
                if (!at || !(await runAssetCommand(ASSET_RESTORE_FILE, at))) return
                // A new widget, built from scratch, reads the restored file and shows it.
                loadGenerations.set(this.url, (loadGenerations.get(this.url) ?? 0) + 1)
                if (root.isConnected) view.dispatch({ effects: imageDecoded.of(key) })
            })
        }
        if (!view.state.readOnly) {
            this.missingButton(placeholder, 'Remove this reference', 'image-missing-remove', async () => {
                const at = target()
                if (at) await runAssetCommand(ASSET_REMOVE_REFERENCE, at)
            })
        }
    }

    /** A button in a missing picture's place. Pressed on mousedown and kept there: a press on the widget otherwise reveals the line. */
    private missingButton(placeholder: HTMLElement, label: string, testId: string, run: () => Promise<void>): void {
        const button = placeholder.appendChild(document.createElement('button'))
        button.type = 'button'
        button.className = 'gk-button gk-button--small'
        button.textContent = label
        button.setAttribute('data-testid', testId)
        button.addEventListener('mousedown', (event) => {
            event.preventDefault()
            event.stopPropagation()
            void run()
        })
        button.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            void run()
        })
    }

    /**
     * A picture on the network waits for the person's word where a policy says so: fetching it
     * tells the address this file was read. Returns what stops the wait, or null to load it now.
     */
    private heldBack(view: EditorView, placeholder: HTMLElement, load: () => void): (() => void) | null {
        // Asked only of a picture that would be fetched from the network.
        const policy = NETWORK_ADDRESS.test(this.url.trim()) ? view.state.facet(remoteImagePolicy) : null
        if (!policy || policy.allowed()) return null
        this.showBlocked(placeholder, policy)
        const off = policy.onChange(() => {
            if (!policy.allowed()) return
            off()
            this.clearBlocked(placeholder)
            load()
        })
        return off
    }

    /** Start the picture from its address, or from the Asset Store when it names an asset. */
    private fetchPicture(root: HTMLElement, placeholder: HTMLElement, start: (url: string) => void, fail: () => void, missing: () => void): void {
        if (isDirectImageUrl(this.url)) {
            start(this.url)
            return
        }
        // A synced asset is downloaded first. A failure that may pass (the connection, a server
        // failing for a moment) is not a missing image: the placeholder says so and the resolve
        // is asked again. A damaged file is shown broken, as a missing one is.
        let reported = false
        const cancel = loadAssetWithRetry(() => this.resolveAsset(this.url), {
            resolved: (resolved) => start(resolved.url),
            // An asset the graph does not hold says so in its place. A picture at an address is
            // simply broken, as the browser shows it.
            missing: assetNameFromRef(this.url) !== null ? missing : fail,
            unavailable: (error) => {
                if (!reported) console.warn('[image] could not load an asset; retrying', error)
                reported = true
                this.showUnavailable(placeholder)
            },
            failed: (error) => {
                console.warn('[image] could not read an asset', error)
                fail()
            },
        }, { retryable: (error) => error instanceof AssetUnavailableError })
        pendingLoads.set(root, cancel)
    }

    /** The widget left the document: stop asking for its picture. */
    destroy(dom: HTMLElement): void {
        pendingLoads.get(dom)?.()
        pendingLoads.delete(dom)
    }

    /**
     * A picture on the network that has not been asked for: the placeholder says where it would
     * come from and offers to load remote pictures, in place of a spinner for a fetch that is not
     * happening.
     */
    private showBlocked(placeholder: HTMLElement, policy: RemoteImagePolicy): void {
        placeholder.classList.add('cm-md-image--blocked')
        placeholder.setAttribute('role', 'group')
        placeholder.setAttribute('aria-label', 'Remote image not loaded')
        placeholder.setAttribute('data-testid', 'remote-image-blocked')
        placeholder.style.width = ''
        placeholder.style.height = ''
        placeholder.style.minHeight = ''
        placeholder.replaceChildren()
        const note = placeholder.appendChild(document.createElement('span'))
        note.textContent = `Image from ${hostOf(this.url)} not loaded.`
        const button = placeholder.appendChild(document.createElement('button'))
        button.type = 'button'
        button.className = 'gk-button gk-button--small'
        button.textContent = 'Load remote images in this folder'
        button.setAttribute('data-testid', 'remote-images-load')
        // mousedown, so the press does not first move the caret onto the line and rebuild the widget.
        // And it stops here: a press on the widget otherwise reveals the line's markdown.
        button.addEventListener('mousedown', (event) => {
            event.preventDefault()
            event.stopPropagation()
            policy.allow()
        })
        button.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                policy.allow()
            }
        })
    }

    /** Back to the loading placeholder, once remote pictures are asked for. */
    private clearBlocked(placeholder: HTMLElement): void {
        placeholder.classList.remove('cm-md-image--blocked')
        placeholder.removeAttribute('data-testid')
        placeholder.setAttribute('role', 'status')
        placeholder.setAttribute('aria-label', 'Loading image')
        placeholder.replaceChildren()
        placeholder.appendChild(document.createElement('span')).className = 'cm-md-image-spinner'
        placeholder.style.width = '12em'
        placeholder.style.minHeight = '3em'
    }

    /**
     * The picture could not be fetched and is being asked for again: the placeholder says so instead
     * of spinning with no end. The note sits over the box, out of flow, so the box keeps the height
     * CodeMirror measured it at; a taller one would move the lines below it behind the height map's
     * back (Document Editor.md: block widgets). It stops being a live region: a dropped connection
     * on a page of pictures would otherwise be announced once for every picture.
     */
    private showUnavailable(placeholder: HTMLElement): void {
        if (placeholder.classList.contains('cm-md-image--unavailable')) return
        placeholder.classList.add('cm-md-image--unavailable')
        placeholder.setAttribute('role', 'img')
        placeholder.setAttribute('aria-label', 'Image not loaded. Retrying')
        const note = document.createElement('span')
        note.className = 'cm-md-image-unavailable'
        note.setAttribute('aria-hidden', 'true')
        note.textContent = 'Image not loaded. Retrying…'
        placeholder.replaceChildren(note)
    }

    /**
     * The notice over a picture a Rich Paste is still storing: plain words on a neutral surface at the
     * image's top-left corner (the actions sit top-right), announced as a status. It goes with the widget
     * the moment the source is rewritten or the upload ends (`uploadingImagesField` rebuilds the widget).
     */
    private buildUploadingNotice(): HTMLElement {
        const notice = document.createElement('span')
        notice.className = 'cm-md-image-uploading'
        notice.setAttribute('role', 'status')
        notice.textContent = 'Uploading…'
        if (!this.inline && this.indent) notice.style.left = `calc(${this.indent} + ${OVERLAY_INSET}px)`
        return notice
    }

    /**
     * The box that holds the image's place while it resolves and decodes: a tinted panel with a
     * spinner, announced to assistive tech as a status. Sized to the image's LAST rendered footprint
     * when one is remembered (see {@link ImageSize}) so the real image drops into exactly the same
     * space — the case that matters most is collapsing the raw markdown, which rebuilds the widget
     * for an image that was on screen a moment ago. A first render gets a modest default that
     * cannot overflow the editor (`max-width: 100%` in the theme).
     */
    private buildPlaceholder(): HTMLElement {
        const placeholder = document.createElement('div')
        placeholder.className = 'cm-md-image--loading'
        placeholder.setAttribute('role', 'status')
        placeholder.setAttribute('aria-label', 'Loading image')
        placeholder.appendChild(document.createElement('span')).className = 'cm-md-image-spinner'
        const remembered = activeImageFootprints().get(imageKey(this.url, this.maxWidth, this.maxHeight))
        if (remembered) {
            placeholder.style.width = `${remembered.width}px`
            // The remembered height is the widget's full footprint INCLUDING its vertical spacing (see
            // `ImageSize`); the placeholder sits inside the root that carries that spacing (the block
            // root's padding, the bullet variant's top margin), so take it back off — otherwise the held
            // line would be one spacing too tall and jump on swap.
            const spacing = this.inline ? BULLET_BLOCK_DROP : `${BLOCK_WIDGET_SPACING} * 2`
            placeholder.style.height = `calc(${remembered.height}px - ${spacing})`
        } else {
            placeholder.style.width = '12em'
            placeholder.style.minHeight = '3em'
        }
        return placeholder
    }

    /**
     * Remember the rendered footprint so revealing the markdown can reserve the same space (no jump)
     * and tint a placeholder the size of the image — and so the loading placeholder can match it next
     * time. Height is the widget root's rect, which holds the block root's padding, plus any margin
     * the bullet variant keeps (its top drop), so the reserved line matches the image's full footprint
     * exactly; width is the `<img>` box (the root spans the editor for block images, so measure the
     * image itself). Runs once the decoded image is in the widget, so it measures the box the user
     * actually sees. A widget torn down mid-load (`root` detached) measures nothing.
     */
    private recordFootprint(view: EditorView, root: HTMLElement, img: HTMLImageElement): void {
        if (!root.isConnected) return
        const cs = getComputedStyle(root)
        const margin = (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0)
        // The footprint is in the picture's own px, which is what the held line's CSS is in: the
        // screen's measure is divided by the scale the editor is drawn at (a zoomed Mind Map's).
        const scale = screenScale(img)
        const height = Math.round(root.getBoundingClientRect().height / scale + margin)
        const imgBox = img.getBoundingClientRect()
        const width = Math.round(imgBox.width / scale)
        const lineEl = root.closest('.cm-line')
        const left = lineEl ? Math.round((imgBox.left - lineEl.getBoundingClientRect().left) / scale) : 0
        if (height <= 0) return
        // Kept for the next session too, unless the reference is protected text (a [[Protected
        // Document]] must leave no plaintext behind) or cannot outlive this session.
        const persist = persistableImageUrl(this.url) && !view.state.facet(isProtectedDocumentFacet)()
        activeImageFootprints().remember(this.footprintKey(view, root), { width, height, left }, { persist })
    }

    /**
     * The key the picture's footprint is kept under: its address at the size its line asks for now.
     * Read from the line, not from this widget: CodeMirror keeps a picture's DOM, and what watches it,
     * when only the size hint changes (`updateDOM`), so the widget that built them holds the hint the
     * line had then. A footprint filed under that would be the old size's.
     */
    private footprintKey(view: EditorView, root: HTMLElement): string {
        try {
            const key = imageKeyOn(view.state.doc.lineAt(view.posAtDOM(root)).text)
            if (key !== null) return key
        } catch {
            // The widget has left the document: the size it was built with is all there is.
        }
        return imageKey(this.url, this.maxWidth, this.maxHeight)
    }

    /**
     * What sits over a shown picture: the actions at its top-right corner ({@link addActions}) and
     * the resize handle at its bottom-right (resize-handle.ts), both raised while a mouse or a
     * hovering pen is over the picture, or once a tap has selected it (image-select.ts). A broken
     * picture has no size to change, so it gets no handle.
     *
     * The overlays are **siblings of the image inside the wrap**, positioned from the image's
     * measured box rather than by wrapping the image in a hugging element. A wrapper is the
     * obvious way to do this and it does not work here: the extra shrink-to-fit level makes the
     * image's `max-width: 100%` cyclic, and Chrome resolves that to zero — the picture vanishes
     * (measured; caught by image-bullet.test.ts). A block wrap spans the editor while a narrow
     * image does not, so a `ResizeObserver` keeps `--gk-image-gap-right` and `--gk-image-gap-bottom`
     * at the gaps between the image's corner and the wrap's, and the overlays sit against those. The
     * bullet variant's wrap already hugs its image, so the right gap is simply zero there.
     */
    private addOverlays(view: EditorView, root: HTMLElement, img: HTMLImageElement, canDownload: boolean, broken: boolean): void {
        const wrap = wrapOf(root)
        const actions = this.addActions(view, root, wrap, canDownload)
        const handle =
            broken || !this.writable
                ? null
                : attachResizeHandle(view, wrap, img, {
                      title: 'Drag to resize. Double-click for the original size.',
                      // A picture is never enlarged, so a width past its own would write a number it cannot show.
                      limits: () => ({ narrowest: MIN_DISPLAY_WIDTH, widest: Math.min(img.naturalWidth || img.offsetWidth, widestHere(wrap) ?? columnWidth(wrap, img)) }),
                      commit: (width) => {
                          // Read the line live from the widget's DOM, as the click handler does: CM reuses
                          // the DOM across edits above it, so an offset kept from building it goes stale.
                          const spec = displayWidthChange(view.state, view.posAtDOM(root), this.url, width)
                          if (spec) view.dispatch(spec)
                      },
                      // A cancelled drag puts the picture's height back with no transaction: redraw, as for a decode.
                      ended: () => {
                          if (!root.isConnected) return
                          const key = imageKeyOn(view.state.doc.lineAt(view.posAtDOM(root)).text)
                          if (key === null) return
                          markImageDecoded(key)
                          view.dispatch({ effects: imageDecoded.of(key) })
                      },
                  })

        const trackImageBox = () => {
            const gap = Math.max(0, wrap.clientWidth - (img.offsetLeft + img.offsetWidth))
            wrap.style.setProperty('--gk-image-gap-right', `${gap}px`)
            wrap.style.setProperty('--gk-image-gap-bottom', `${Math.max(0, wrap.clientHeight - (img.offsetTop + img.offsetHeight))}px`)
            wrap.classList.toggle('cm-md-image--small', Math.min(img.offsetWidth, img.offsetHeight) < HANDLE_INSIDE_MIN)
            wrap.style.setProperty('--gk-actions-right', `${actionsRight(wrap, img, actions, gap)}px`)
            // The size the picture is drawn at now is the size its line is held open at when the caret
            // comes onto it. Kept true here, at every change of the picture's box: a footprint taken
            // once, as the picture decoded, is the width the editor had then, and an editor that is
            // moved and sized after that (a Node's, on a Mind Map) held a place of another size. Not
            // during a drag of the handle, whose width is not written yet.
            if (!wrap.classList.contains('cm-md-resizing')) this.recordFootprint(view, root, img)
        }
        trackImageBox()
        // Fires once on observe and again whenever a box reflows, so the overlays never drift off
        // the picture. The image AND the wrap: the gap is the difference between them, and a
        // drawer or split-pane resize widens the block wrap (it spans the editor) while an image
        // narrower than the editor keeps its size - watching the image alone misses that entirely,
        // and the overlay slides off along with the wrap's edge. And the actions, which grow when a
        // tap selects the picture: Edit as text joins them and each is sized for a finger.
        if (typeof ResizeObserver === 'function') {
            const observer = new ResizeObserver(trackImageBox)
            observer.observe(img)
            observer.observe(wrap)
            observer.observe(actions)
        }
        leaveOnEscape(view, actions)
        trackHover(wrap, actions, [img, handle])
    }

    /** What a person calls the picture: the file's name, or the alt text of one that is no asset. */
    private name(): string {
        return assetNameFromRef(this.url) === null ? this.alt || 'image' : displayNameForRef(this.url)
    }

    /**
     * The actions pinned to the image's top-right corner: Edit as text, which shows only on a picture
     * a tap selected (a mouse's click on the picture does the same), then the ones the trailing
     * cluster on a link shows. Those are only for an
     * [[Asset Reference]] — a remote image (`https:`, `data:`, `blob:`) is not stored here, so there
     * is nothing to delete and the browser's own "Save image as" already covers saving it; offering
     * a trash for it would be a lie. Such a picture has Edit as text alone, and so no overlay until
     * it is tapped.
     *
     * The buttons stop their own `mousedown` from propagating, which is what keeps a click on one
     * from also reaching the widget handler below and revealing the raw markdown behind the
     * dialog.
     */
    private addActions(view: EditorView, root: HTMLElement, wrap: HTMLElement, canDownload: boolean): HTMLElement {
        const isAsset = assetNameFromRef(this.url) !== null
        // The line is read live from the widget's DOM, as every action's target is (asset-actions.ts).
        const edit = buildActionCluster<{ lineFrom: number }>(view, {
            className: 'cm-md-image-edit',
            buttonClass: 'cm-asset-action',
            actionAttr: 'data-image-action',
            name: this.name(),
            actions: [EDIT_AS_TEXT],
            size: 18,
            resolveTarget: () => widgetLineFrom(view, root),
            run: (_command, { lineFrom }) => {
                view.dispatch(imageClickSpec(view.state, lineFrom))
                return Promise.resolve(true)
            },
        })
        if (!isAsset) {
            const actions = wrap.appendChild(document.createElement('span'))
            actions.className = 'cm-md-image-actions cm-md-image-actions--edit-only'
            actions.appendChild(edit)
            return actions
        }
        const resolve = () => assetTargetAt(view, wrap, this.url, 'start')
        const actions = buildAssetActions(view, this.url, resolve, {
            className: 'cm-md-image-actions',
            size: 18,
            canDownload,
            canRotate: this.writable,
            // Inside a dialog, no Open (the file's tab would be behind it) and no Delete (Editor Content Rules → Editors inside a dialog).
            ...(isInDialog(view.state) ? { canOpen: false, canDelete: false } : {}),
        })
        actions.prepend(edit)
        wrap.appendChild(actions)
        wrap.appendChild(this.buildRotateBar(view, resolve))
        // A long press on the image raises the same actions through the [[Context Menu]] as well,
        // and right-click does on a desktop.
        attachAssetContextMenu(view, wrap, resolve)
        return actions
    }

    /**
     * What stands in for the actions while Rotate shows the picture turned: Rotate again, Save and
     * Cancel, and a line saying what a Save would change besides this document.
     */
    private buildRotateBar(view: EditorView, resolve: () => AssetContextMenuTarget | null): HTMLElement {
        const bar = document.createElement('span')
        bar.className = 'cm-md-image-rotate'
        bar.setAttribute('role', 'group')
        bar.setAttribute('aria-label', `Rotate ${this.name()}`)
        const buttons = buildActionCluster<AssetContextMenuTarget>(view, {
            className: 'cm-md-image-rotate-buttons',
            buttonClass: 'cm-asset-action',
            actionAttr: 'data-rotate-action',
            name: this.name(),
            actions: ROTATE_ACTIONS,
            size: 18,
            resolveTarget: resolve,
            run: (command, target) => runRotateAction(view, command, target),
        })
        const note = document.createElement('span')
        note.className = 'cm-md-image-rotate-note'
        note.setAttribute('aria-live', 'polite')
        bar.append(buttons, note)
        leaveOnEscape(view, bar)
        return bar
    }

    /** {@link applyRotation}, once the picture is drawn: a placeholder has nothing to turn. */
    private applyRotationIfDrawn(wrap: HTMLElement, img: HTMLImageElement | undefined): void {
        if (img) this.applyRotation(wrap, img)
    }

    /** Show the picture turned as Rotate has it, or as it is stored, and the bar's words to match. */
    private applyRotation(wrap: HTMLElement, img: HTMLImageElement): void {
        const rotation = this.rotation
        const saving = rotation?.saving === true
        wrap.classList.toggle('cm-md-image--rotating', rotation !== null)
        wrap.classList.toggle('cm-md-image--saving', saving)
        img.style.transform = rotationTransform(rotation, img)
        const note = wrap.querySelector('.cm-md-image-rotate-note')
        if (note) note.textContent = rotationNote(rotation)
        for (const button of wrap.querySelectorAll<HTMLButtonElement>('.cm-md-image-rotate .cm-asset-action')) button.disabled = saving
    }

    ignoreEvent(event: Event): boolean {
        // The resize handle runs its own gesture; every other event reaches the editor handler
        // (a click reveals the markdown, a tap selects the picture), the keys of an action button
        // that has the focus aside.
        return pictureKeepsEvent(event) || (event.target instanceof Element && event.target.closest('.cm-md-resize-handle') !== null)
    }
}

/**
 * Raise a picture's overlays while a mouse or a hovering pen is over the picture or one of them
 * (`parts`), by the wrap's `cm-md-image--hovered` class. Over the parts specifically, not the wrap: a
 * block wrap spans the editor, so keying off it would raise the overlays from anywhere on the row.
 * `pointerover` and `pointerout` rather than enter and leave because these bubble, which is what lets
 * a button, the only part of the actions that takes the pointer, report for the actions as a whole. A
 * finger is over the picture only while it presses or scrolls, which is no hover: its tap selects the
 * picture instead (image-select.ts).
 */
function trackHover(wrap: HTMLElement, actions: HTMLElement, parts: readonly (HTMLElement | null)[]): void {
    const setHovered = (on: boolean) => wrap.classList.toggle('cm-md-image--hovered', on)
    const within = (node: Node | null) => node !== null && (actions.contains(node) || parts.some((part) => part?.contains(node)))
    // The row of actions takes no pointer itself, only its buttons, so the gap between two buttons
    // beside a narrow picture is not part of it: the pointer there is still over the row.
    const overActions = (event: PointerEvent) => {
        const box = actions.getBoundingClientRect()
        return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
    }
    wrap.addEventListener('pointerover', (event) => {
        if (event.pointerType !== 'touch' && within(event.target as Node)) setHovered(true)
    })
    // In such a gap no element of the picture's hears the pointer leave, so the page is watched until
    // it is back on a part or off the row.
    const watchTheGap = () => {
        const page = wrap.ownerDocument
        const moved = (event: PointerEvent) => {
            if (within(event.target as Node)) return page.removeEventListener('pointermove', moved, true)
            if (overActions(event)) return
            page.removeEventListener('pointermove', moved, true)
            setHovered(false)
        }
        page.addEventListener('pointermove', moved, true)
    }
    wrap.addEventListener('pointerout', (event) => {
        // Moving between the image and an overlay must not flicker the overlays away.
        if (within(event.relatedTarget as Node | null)) return
        if (overActions(event)) watchTheGap()
        else setHovered(false)
    })
}

/**
 * The width the picture may take, in its own px: from its left edge to the right of its line's text
 * column. The boxes are measured on the screen, so the distance is divided by the scale they are
 * drawn at ({@link screenScale}): an editor on a zoomed Mind Map is not at the screen's.
 */
function columnWidth(wrap: HTMLElement, img: HTMLImageElement): number {
    const column = wrap.closest('.cm-line') ?? wrap
    const scale = screenScale(img)
    const right = column.getBoundingClientRect().right / scale - (parseFloat(getComputedStyle(column).paddingRight) || 0)
    return right - img.getBoundingClientRect().left / scale
}

/**
 * Where the line of the image widget `root` starts now, or null when the widget has left the
 * document. Read live from the DOM, never from an offset kept when the widget was built: CodeMirror
 * reuses a widget's DOM across edits above it (its `eq` ignores position).
 */
function widgetLineFrom(view: EditorView, root: Element): { lineFrom: number } | null {
    try {
        return { lineFrom: view.state.doc.lineAt(view.posAtDOM(root)).from }
    } catch {
        return null
    }
}

/**
 * `--gk-actions-right` for a picture's actions: how far their right edge sits from the wrap's,
 * before the inset. The wrap ends `gap` past the picture, and where the actions go from the
 * picture's edge is the rule a quoted reference's picture follows too (`overlayRightOffset`): on
 * it, beside it (a negative offset, since the wrap does not clip), or from its left edge and no
 * further right than the column's (a picture deep in an outline on a phone, whose selected actions
 * are six finger-sized buttons).
 */
function actionsRight(wrap: HTMLElement, img: HTMLImageElement, actions: HTMLElement, gap: number): number {
    // A bullet image's wrap hugs it, so the room beside it is its line's.
    const room = columnWidth(wrap, img) - img.offsetWidth
    return gap + overlayRightOffset(img.offsetWidth, actions.offsetWidth + OVERLAY_INSET * 2, room)
}

/** The remembered rendered footprint for the image on `lineText`, or null if none known. */
function reservedSizeFor(lineText: string): ImageSize | null {
    const key = imageKeyOn(lineText)
    return key === null ? null : (activeImageFootprints().get(key) ?? null)
}

/** The key of the image on `lineText` at the size it asks for, or null when it holds none. */
function imageKeyOn(lineText: string): string | null {
    const image = parseImageLine(lineText)
    if (!image) return null
    const { maxWidth, maxHeight } = parseImageDisplaySizeHint(image.alt)
    return imageKey(image.url, maxWidth, maxHeight)
}

/** The markdown of an image line held open at the picture's height, as a mark (see its use). */
const revealedImageSource = Decoration.mark({ class: 'cm-md-image-source' })

/**
 * Forget the footprints of every picture `text` shows, in the open graph's store and in storage, now:
 * the text is becoming a [[Protected Document]]'s, and a footprint stored while it was not protected
 * would keep its references in plaintext (image-footprints.ts).
 */
export function forgetImageFootprintsIn(text: string): void {
    const urls = new Set<string>()
    for (const line of text.split('\n')) {
        const image = parseImageLine(line)
        if (image) urls.add(image.url)
    }
    const store = activeImageFootprints()
    store.forgetImages(urls)
    store.flush()
}

/**
 * The bottom (viewport px) of the place an image line holds open while its markdown is edited, or
 * null when `line` (a rendered `.cm-line`) is not one. The markdown is a row or two at the top of
 * the place, so the text's own coordinates stop short of it; the tint runs to the line's bottom.
 * The outline guides end a thread here (outline-guides.ts).
 */
export function heldImageBottom(line: Element): number | null {
    return line.classList.contains('cm-md-image-reveal') ? line.getBoundingClientRect().bottom : null
}

function buildDecorations(state: EditorState, options: ImageEmbedOptions): DecorationSet {
    const uploading = state.field(uploadingImagesField)
    const active = revealedLines(state) // line-kind reveal (reveal-policy.ts)
    const selected = selectedImageLine(state)
    const decos: Range<Decoration>[] = []
    for (const imageLine of analysisFor(state).imageLines) {
        const n = imageLine.line
        const line = state.doc.line(n)
        // Reveal raw source while the caret is on the line (unless a tap parked it there, which the
        // reveal policy leaves out), but reserve the image's last rendered height so the line
        // doesn't collapse (no page jump).
        if (active.has(n)) {
            // Hold the frozen snapshot for the line being edited; fall back to the text-derived size
            // for any other revealed image line.
            const frozen = state.field(frozenHeightField)
            const size = frozen && frozen.line === n ? frozen.size : reservedSizeFor(line.text)
            if (size && size.height > 0) {
                // Reserve the image's full height and tint a placeholder the size of the image (painted by
                // `.cm-md-image-reveal::after`) so the held-open space reads as the image rather than an
                // unexplained blank gap. Width, left offset and top offset are the IMAGE's actual rendered
                // footprint, so the tint lands exactly where the image sat: a bullet image's left is the px
                // captured on load (it sat after the marker, in the line), a block image's is where its
                // line's text starts, which is where it started; the top is the bullet drop.
                const bullet = isBulletImageLine(line.text)
                const top = bullet ? `;--gk-img-top:${BULLET_BLOCK_DROP}` : ''
                const left = bullet ? (size.left > 0 ? `${size.left}px` : null) : proseTextInset(state, line.from)
                const style = `min-height:${size.height}px;--gk-img-w:${size.width}px` + (left ? `;--gk-img-left:${left}` : '') + top
                decos.push(Decoration.line({ attributes: { class: 'cm-md-image-reveal', style } }).range(line.from))
                // The held line is as tall as the picture, so its markdown must not be plain text that
                // CodeMirror could take as its row-height sample (ADR 0022). A bullet's is marked already.
                const textFrom = line.from + (line.text.length - line.text.trimStart().length)
                if (!bullet && textFrom < line.to) decos.push(revealedImageSource.range(textFrom, line.to))
            }
            continue
        }
        const image = parseImageLine(line.text)
        if (!image) continue
        const { cleanAlt, maxWidth, maxHeight } = parseImageDisplaySizeHint(image.alt)
        const decoded = decodeGenerations.get(imageKey(image.url, maxWidth, maxHeight)) ?? 0
        const loaded = loadGenerationOf(image.url)
        if (image.kind === 'standalone') {
            const indent = blockWidgetIndent(state, line.from)
            decos.push(
                Decoration.replace({
                    widget: new ImageWidget(image.url, cleanAlt, maxWidth, maxHeight, options.resolveAsset, indent, false, uploading.has(image.url), decoded, selected === n, rotationForLine(state, n), !state.readOnly, options.missingReason, loaded),
                    block: true,
                }).range(line.from, line.to),
            )
            continue
        }
        // An image that is a bullet's sole content (`- ![…]` / `- [ ] ![…]`): render it INLINE over
        // just the image span, leaving the `- ` marker as real text so the line stays a list item.
        decos.push(
            Decoration.replace({
                widget: new ImageWidget(image.url, cleanAlt, maxWidth, maxHeight, options.resolveAsset, null, true, uploading.has(image.url), decoded, selected === n, rotationForLine(state, n), !state.readOnly, options.missingReason, loaded),
                block: false,
            }).range(line.from + image.imageStart, line.to),
        )
    }
    return Decoration.set(decos, true)
}

/**
 * The picture a press is on, or for a finger's plain tap the picture beside it on its line. A mouse's
 * press beside a picture is CodeMirror's gesture instead, anchored where a click on the picture puts
 * the caret ({@link imageLinePos}), so a drag from the margin still selects and a click still opens the
 * markdown with the caret at its end.
 */
function pressedPicture(view: EditorView, event: MouseEvent): HTMLElement | null {
    const target = event.target as HTMLElement | null
    const on = target?.closest<HTMLElement>('[data-augmentation="image"]')
    if (on) return on
    const plain = !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey
    return fingerPress.get(view) && plain ? pictureBeside(view, event) : null
}

/**
 * The picture drawn on the line a press landed on beside it, or null: the margin around a bullet's
 * picture (the space before it, which holds the bullet's marker, and after it) is the picture's, so a
 * press there is a press on the picture and never puts the caret at the line's start. A line showing
 * its markdown draws no picture, so a press on it places the caret as on any text. What sits on the
 * line with an action of its own (the bullet's fold control, a task's box) takes its press first,
 * through a handler registered ahead of this augmentation's.
 */
function pictureBeside(view: EditorView, event: MouseEvent): HTMLElement | null {
    return pressedLine(view, event)?.querySelector<HTMLElement>('[data-augmentation="image"]') ?? null
}

/**
 * The line a press is on: the one holding its target, or for a press on the content's own padding,
 * left of a bullet's text where its marker hangs, the line at the press's height.
 */
function pressedLine(view: EditorView, event: MouseEvent): Element | null {
    const target = event.target instanceof Element ? event.target : null
    if (target === view.contentDOM) {
        const block = view.lineBlockAtHeight(event.clientY - view.documentTop)
        const { node } = view.domAtPos(block.from)
        return (node instanceof Element ? node : node.parentElement)?.closest('.cm-line') ?? null
    }
    const line = target?.closest('.cm-line')
    return line && view.contentDOM.contains(line) ? line : null
}

/**
 * The place in the document under a press or a drag, when the pointer is on an image line outside
 * its picture: the line's revealed markdown, the space the line holds open below it, or beside a
 * rendered bullet image, where it is the end of the picture's markdown, as for a click on the picture
 * ({@link pictureBeside}), and with Shift the place under the pointer. Null anywhere else, which is
 * CodeMirror's to place.
 *
 * Found by the browser's hit test at the markdown's *text rows* ({@link textRowY}), not CodeMirror's
 * coordinate model over the pointer's own Y. The revealed line reserves the image's height (so the
 * page doesn't jump), leaving an empty gap below the text: a press in that gap still lands in the
 * markdown by its X, not at the line's end, and a bullet image's line box is as tall as its image,
 * with no text row under a press beside it. When the row is out of sight, {@link posFromPoint}
 * measures the row's characters against the X instead.
 */
function imageLinePos(view: EditorView, event: MouseEvent): number | null {
    const target = event.target instanceof Element ? event.target : null
    if (!target || target.closest('[data-augmentation="image"]')) return null
    const lineEl = pressedLine(view, event)
    if (!lineEl) return null
    const line = view.state.doc.lineAt(view.posAtDOM(lineEl, 0))
    // The lines the embed renders, by the analysis: a line of code that reads as an image is CodeMirror's.
    if (!isRenderedImageLine(view.state, line.number)) return null
    // Beside a drawn picture the press is the picture's: where a click on it puts the caret. Shift
    // extends the selection to the place under the pointer instead.
    if (!event.shiftKey && lineEl.querySelector('[data-augmentation="image"]')) return imageClickCaret(view.state, line.from)
    // In the padding beside a line showing its markdown, CodeMirror places the caret, as beside any line.
    if (target === view.contentDOM) return null
    const hitY = textRowY(view, line.from, imageClickCaret(view.state, line.from), event.clientY)
    return posFromPoint(view, lineEl, event.clientX, hitY, line.from, line.to)
}

/**
 * What a click selects at `pos`, as CodeMirror's own gesture does: the place itself, for a double
 * click the run of like characters there (a word, or the punctuation between two), and for a
 * triple click the line with its break.
 */
function clickRange(state: EditorState, pos: number, clicks: number): { from: number; to: number } {
    if (clicks < 2) return { from: pos, to: pos }
    const line = state.doc.lineAt(pos)
    if (clicks > 2) return { from: line.from, to: Math.min(state.doc.length, line.to + 1) }
    if (line.length === 0) return { from: pos, to: pos }
    // The character after the place, or the one before it at the line's end, and its neighbours of the same kind.
    const categorize = state.charCategorizer(pos)
    const text = line.text
    let from = pos - line.from
    let to = from
    if (from === line.length) from = findClusterBreak(text, from, false)
    else to = findClusterBreak(text, to)
    const kind = categorize(text.slice(from, to))
    for (let prev: number; from > 0 && categorize(text.slice((prev = findClusterBreak(text, from, false)), from)) === kind; ) from = prev
    for (let next: number; to < line.length && categorize(text.slice(to, (next = findClusterBreak(text, to)))) === kind; ) to = next
    return { from: line.from + from, to: line.from + to }
}

/**
 * The selection of a pointer gesture that was pressed at `anchor` with `clicks` clicks and is now at
 * `head`. The press's end stays put and the pointer's follows it, by whole words after a double
 * click and whole lines after a triple one. With `extend` (Shift held) the selection the gesture
 * started from, `before`, reaches to the pointer instead.
 */
export function imageLineGesture(state: EditorState, anchor: number, head: number, clicks: number, extend?: EditorSelection): EditorSelection {
    const to = clickRange(state, head, clicks)
    if (extend) return extend.replaceRange(extend.main.extend(to.from, to.to))
    const from = clickRange(state, anchor, clicks)
    return head < anchor ? EditorSelection.single(from.to, to.from) : EditorSelection.single(from.from, to.to)
}

/**
 * The pointer gesture that starts on an image line at `anchor`: CodeMirror's own (a drag selects, a
 * double click takes a word and a triple one the line, Shift extends), with each place on an image
 * line found by {@link imageLinePos}. The press may reveal the line, which moves the text under the
 * pointer (beside a bullet's picture, the markdown takes the picture's place), so it stays a click
 * until the pointer has moved a click's reach away (click-slop.ts). CodeMirror takes no pointer
 * selection style for a press within two seconds of a touch, so a finger's tap, long press and
 * selection handles on the markdown are the browser's own.
 */
function imageLineSelection(view: EditorView, start: MouseEvent, anchor: number): MouseSelectionStyle {
    let before = view.state.selection
    return {
        update(update) {
            if (!update.docChanged) return
            anchor = update.changes.mapPos(anchor)
            before = before.map(update.changes)
        },
        get(event, extend) {
            const head = withinClickSlop(start, event) ? anchor : (imageLinePos(view, event) ?? view.posAtCoords({ x: event.clientX, y: event.clientY }, false))
            return imageLineGesture(view.state, anchor, head, start.detail, extend ? before : undefined)
        },
    }
}

const theme = EditorView.baseTheme({
    // `relative` so the action overlay can be positioned against the wrap. It carries no
    // width of its own, so nothing about the image's layout changes.
    '.cm-md-image': { position: 'relative' },
    // The block image's root: its spacing from the lines around it, as padding (BLOCK_WIDGET_SPACING says
    // why). The bullet variant is an inline box inside its line, whose line box already holds its margin.
    '.cm-md-image-block': { padding: `${BLOCK_WIDGET_SPACING} 0` },
    // The line holding an image open while its markdown is edited: tint a placeholder the size of the
    // image so the reserved space reads as the image, not a blank gap. The `::after` box is sized to
    // the image (`--gk-img-w` wide, full reserved height, offset by `--gk-img-left` for bullets) and
    // sits behind the markdown text. Theme-neutral translucent fill (matches the fenced-code panel) so
    // it contrasts lightly over any surface. `::after` avoids the clamp's `::before` (content-clamp.ts).
    // `isolate` makes the line its own stacking context so the `z-index:-1` tint stays behind this
    // line's text but in front of the editor surface — never the selection layer or sibling lines.
    '.cm-md-image-reveal': { position: 'relative', isolation: 'isolate' },
    '.cm-md-image-reveal::after': {
        content: '""',
        position: 'absolute',
        left: 'var(--gk-img-left, 0)',
        top: 'var(--gk-img-top, 0)',
        bottom: '0',
        width: 'var(--gk-img-w, 100%)',
        background: 'var(--gk-code-bg, rgba(127,127,127,0.10))',
        borderRadius: '3px',
        pointerEvents: 'none',
        zIndex: '-1',
    },
    // Inline variant (image as a bullet's content): sits right after the marker. A small top margin drops
    // it a little below the line's top so the bullet dot reads as the block's top-left corner (and the
    // image isn't flush against the row above) — matching the form-1 fenced-code block's feel.
    '.cm-md-image--inline': { display: 'inline-block', verticalAlign: 'top', margin: `${BULLET_BLOCK_DROP} 0 0` },
    // The pointer says a click does something, as nothing else over a picture at rest does.
    '.cm-md-image img': { maxWidth: '100%', height: 'auto', borderRadius: '3px', cursor: 'pointer' },
    // The Rich Paste notice: monotone (dark surface, light text, no accent) so it reads over any picture
    // and says nothing but its words; not interactive, so the pointer falls through to the image.
    '.cm-md-image-uploading': {
        position: 'absolute',
        top: `${OVERLAY_INSET}px`,
        left: `${OVERLAY_INSET}px`,
        padding: '2px 8px',
        borderRadius: '4px',
        fontSize: '14px',
        lineHeight: '1.4',
        background: 'rgba(32, 32, 32, 0.78)',
        color: '#fff',
        pointerEvents: 'none',
    },
    // The overlay: pinned top-right, invisible until the pointer is over the image, a tap has
    // selected it, or a button has keyboard focus, so it is reachable by tab. It sits ON the image,
    // so it carries its own surface rather than borrowing the page's - an icon over a photograph is
    // otherwise unreadable.
    '.cm-md-image-actions': {
        position: 'absolute',
        top: `${OVERLAY_INSET}px`,
        // `--gk-actions-right` is the gap between the image's right edge and the wrap's, measured
        // from the live image (see addOverlays). Zero is the right answer for a wrap that already
        // hugs its image, which is what makes it a safe default.
        right: `calc(var(--gk-actions-right, 0px) + ${OVERLAY_INSET}px)`,
        display: 'flex',
        gap: '2px',
        padding: '2px',
        borderRadius: '5px',
        background: 'var(--gk-surface-1, rgba(255,255,255,0.92))',
        border: '1px solid var(--gk-border-soft, rgba(0,0,0,0.12))',
        boxShadow: 'var(--gk-shadow, 0 1px 3px rgba(0,0,0,0.25))',
        opacity: '0',
        transition: 'opacity 120ms ease',
        // The CONTAINER never takes pointer events, only its buttons do. An overlay is easily
        // wider than the image it sits on (a 40px-wide image, three icons), and a container that
        // swallowed the pointer would make such an image impossible to hover or click through -
        // it would disappear under its own controls.
        pointerEvents: 'none',
    },
    '.cm-md-image--hovered .cm-md-image-actions, .cm-md-image--selected .cm-md-image-actions, .cm-md-image-actions:focus-within': { opacity: '1' },
    '.cm-md-image--hovered .cm-md-resize-handle, .cm-md-image--selected .cm-md-resize-handle': { opacity: '1', pointerEvents: 'auto' },
    // The shared handle always shows where there is no hover, as a video's must. A picture's waits
    // with its actions for the tap that selects it.
    '@media (hover: none)': {
        '.cm-md-image:not(.cm-md-image--selected) .cm-md-resize-handle': { opacity: '0', pointerEvents: 'none' },
    },
    // Outside a small picture's corner, overlapping it by 4px so the pointer passes straight onto it.
    '.cm-md-image--small .cm-md-resize-handle': {
        right: 'calc(var(--gk-image-gap-right, 0px) - 20px)',
        bottom: 'calc(var(--gk-image-gap-bottom, 0px) - 20px)',
    },
    '.cm-md-image--hovered .cm-asset-action, .cm-md-image--selected .cm-asset-action, .cm-md-image-actions:focus-within .cm-asset-action': {
        pointerEvents: 'auto',
    },
    // A picture a tap selected: no hover showed its actions first, so the tap does, with Edit as text
    // ahead of them, which is how a finger gets to the markdown. Where a finger may press them, each
    // button is big enough for one (36px). Only the buttons take touches - they stop their own
    // mousedown, so a tap on one never selects or reveals - and a tap anywhere else on the image still
    // belongs to the editor. Long press still raises the asset's actions as a Context Menu.
    '@media (any-pointer: coarse)': {
        '.cm-md-image--selected .cm-md-image-actions .cm-asset-action, .cm-md-image-rotate .cm-asset-action': { minWidth: '36px', minHeight: '36px' },
    },
    // Edit as text is the selected picture's alone: a mouse's click on the picture already does it.
    // While Rotate shows the picture turned, its bar stands in for the actions and the handle, and
    // stays shown: the person is in the middle of something.
    '.cm-md-image-rotate': {
        position: 'absolute',
        top: `${OVERLAY_INSET}px`,
        right: `calc(var(--gk-actions-right, 0px) + ${OVERLAY_INSET}px)`,
        display: 'none',
        alignItems: 'center',
        gap: '6px',
        padding: '2px 2px 2px 8px',
        borderRadius: '5px',
        background: 'var(--gk-surface-1, rgba(255,255,255,0.92))',
        border: '1px solid var(--gk-border-soft, rgba(0,0,0,0.12))',
        boxShadow: 'var(--gk-shadow, 0 1px 3px rgba(0,0,0,0.25))',
        zIndex: '1',
    },
    '.cm-md-image--rotating .cm-md-image-rotate': { display: 'flex', flexDirection: 'row-reverse' },
    '.cm-md-image--rotating .cm-md-image-rotate .cm-asset-action': { pointerEvents: 'auto' },
    '.cm-md-image--rotating .cm-md-image-actions, .cm-md-image--rotating .cm-md-resize-handle': { display: 'none' },
    '.cm-md-image-rotate-buttons': { display: 'flex', gap: '2px' },
    '.cm-md-image-rotate-note': { fontSize: '14px', lineHeight: '1.3', color: 'var(--gk-text-muted)' },
    '.cm-md-image-rotate-note:empty': { display: 'none' },
    '.cm-md-image--rotating img': { transition: 'transform 160ms ease-out' },
    '.cm-md-image-edit': { display: 'none' },
    '.cm-md-image--selected .cm-md-image-edit': { display: 'contents' },
    // A picture that is no asset has no other action, so nothing to show until it is tapped.
    '.cm-md-image:not(.cm-md-image--selected) .cm-md-image-actions--edit-only': { display: 'none' },
    // A broken image has no intrinsic size, so these minimums are what keep the overlay's corner
    // on screen - leaving the trash clickable on exactly the reference a user most wants to
    // clear. Wide enough that the actions and the alt text can both be seen.
    '.cm-md-image--broken': {
        outline: '1px dashed var(--gk-border-soft, rgba(0,0,0,0.3))',
        minHeight: '1.5em',
        minWidth: '10em',
    },
    // The loading placeholder: the same theme-neutral tint as the reveal box (so "image being fetched"
    // and "image held open for editing" read as the same kind of space), a spinner centred in it. Its
    // width/height come inline from the widget (remembered footprint or the default); `max-width:100%`
    // keeps a remembered width from a wider window from overflowing this one. `overflow:hidden` lets
    // a footprint smaller than the spinner (a tiny image) still hold its exact size.
    '.cm-md-image--loading': {
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxSizing: 'border-box',
        maxWidth: '100%',
        overflow: 'hidden',
        background: 'var(--gk-code-bg, rgba(127,127,127,0.10))',
        borderRadius: '3px',
    },
    // A remote picture not asked for: a row in a frame of its own, the sentence and the button
    // that loads them. Chrome inside the text keeps to 14px whatever the editor's zoom.
    // A picture whose file is not there (ADR 0227): a row in a dashed frame, as a remote picture not
    // asked for has, with the file's name and what can be done. Chrome, so 14px whatever the zoom.
    '.cm-md-image--missing': {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '0.5em 0.75em',
        padding: '0.5em 0.75em',
        maxWidth: '100%',
        boxSizing: 'border-box',
        border: '1px dashed var(--gk-border-strong)',
        borderRadius: '8px',
        color: 'var(--gk-text-muted)',
        fontSize: 'max(0.875rem, 0.85em)',
        lineHeight: '1.4',
    },
    '.cm-md-image-missing-note': { minWidth: '0', overflowWrap: 'anywhere' },
    '.cm-md-image--blocked': {
        justifyContent: 'flex-start',
        flexWrap: 'wrap',
        gap: '0.5em 0.75em',
        padding: '0.5em 0.75em',
        background: 'transparent',
        border: '1px dashed var(--gk-border-strong)',
        borderRadius: '8px',
        color: 'var(--gk-text-muted)',
        fontSize: 'max(0.875rem, 0.85em)',
        lineHeight: '1.4',
    },
    // A resolve that will be tried again: the note covers the placeholder without adding to its
    // height, at a line height that lets two lines sit in the default box.
    '.cm-md-image-unavailable': {
        position: 'absolute',
        inset: '0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '0 0.5em',
        textAlign: 'center',
        lineHeight: '1.4',
        overflow: 'hidden',
        color: 'var(--gk-text-muted, #737373)',
    },
    '.cm-md-image-spinner': {
        width: '1em',
        height: '1em',
        boxSizing: 'border-box',
        borderRadius: '50%',
        border: '2px solid rgba(127,127,127,0.25)',
        borderTopColor: 'rgba(127,127,127,0.8)',
        animation: 'cm-md-image-spin 0.9s linear infinite',
    },
    '@keyframes cm-md-image-spin': { to: { transform: 'rotate(360deg)' } },
    // Reduced motion: the ring stays but does not rotate; a slow opacity pulse says "busy"
    // instead. Opacity is not spatial motion, which is what the preference suppresses, and a
    // static dot (the first fallback) read as nothing at all - a user asked whether it was
    // broken. GNOME's "animations off" lands here too, so this state is common on Linux.
    '@keyframes cm-md-image-pulse': { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.3' } },
    '@media (prefers-reduced-motion: reduce)': {
        '.cm-md-image-spinner': {
            animation: 'cm-md-image-pulse 1.6s ease-in-out infinite',
        },
        '.cm-md-image-actions': { transition: 'none' },
        '.cm-md-image--rotating img': { transition: 'none' },
    },
})

/**
 * A caret a tap parked on a picture (image-select.ts) is not drawn: the line shows its picture, and a
 * caret beside it would say a key types there, which nobody tapping a picture meant.
 */
const caretParkedTheme: Extension = [
    EditorView.editorAttributes.of((view) => (parkedImageLine(view.state) === null ? null : { class: 'cm-image-caret-parked' })),
    EditorView.baseTheme({
        '&.cm-image-caret-parked .cm-cursorLayer': { display: 'none' },
        '&.cm-image-caret-parked .cm-content': { caretColor: 'transparent !important' },
    }),
]

/** Keys that write or delete at a caret, besides a character: what a key at a parked caret must not do. */
const WRITING_KEYS = new Set(['Enter', 'Tab', 'Backspace', 'Delete'])

/**
 * What a key pressed at a caret a tap parked on a picture (image-select.ts) dispatches, or null for a
 * key that writes nothing there (an arrow, a function key, a shortcut). The caret is not drawn and
 * sits at the picture's `!`, so a key that writes or deletes would change the picture's line where
 * nobody can see: it opens the picture as text instead, the caret at the end of its markdown, as a
 * click does, and writes nothing. The next key is the text's.
 */
export function parkedKeySpec(state: EditorState, key: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): TransactionSpec | null {
    const line = parkedImageLine(state)
    if (line === null || key.ctrlKey || key.metaKey || key.altKey) return null
    return [...key.key].length === 1 || WRITING_KEYS.has(key.key) ? imageClickSpec(state, state.doc.line(line).from) : null
}

/**
 * The same for writing that comes without a key of its own: what an input method, dictation or a
 * phone's keyboard writes, a paste or a cut, and a shortcut's own change. A change the person makes on
 * the parked line opens the picture as text in its place. A change made elsewhere, or by a peer,
 * goes ahead.
 */
const parkedCaretWritesNothing = EditorState.transactionFilter.of((tr) => {
    const line = parkedImageLine(tr.startState)
    if (line === null || !tr.docChanged || tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr
    if (!tr.isUserEvent('input') && !tr.isUserEvent('delete') && !tr.isUserEvent('move')) return tr
    const { from, to } = tr.startState.doc.line(line)
    let touches = false
    tr.changes.iterChangedRanges((fromA, toA) => {
        if (fromA <= to && toA >= from) touches = true
    })
    return touches ? imageClickSpec(tr.startState, from) : tr
})

/** A key at a parked caret: {@link parkedKeySpec}, ahead of every other keymap. */
const parkedCaretKeys: Extension = [
    Prec.highest(
        EditorView.domEventHandlers({
            keydown(event, view) {
                const spec = parkedKeySpec(view.state, event)
                if (spec === null) return false
                event.preventDefault()
                view.dispatch(spec)
                return true
            },
        }),
    ),
    // What the browser writes with no key of its own: an input method, dictation, a phone's keyboard.
    Prec.highest(
        EditorView.inputHandler.of((view) => {
            const line = parkedImageLine(view.state)
            if (line === null) return false
            view.dispatch(imageClickSpec(view.state, view.state.doc.line(line).from))
            return true
        }),
    ),
    parkedCaretWritesNothing,
]

/**
 * The asset whose [[Context Menu]] the Context Menu key and Shift+F10 raise at the caret: the one
 * the caret's line shows, when that line is an image line over an [[Asset Reference]], or null. The
 * target a right-click on its picture raises the menu for (asset-actions.ts → assetTargetAt), with
 * the line it stands on, whose rows the keys raise on any other line.
 */
export function imageMenuTargetAtCaret(state: EditorState): AssetContextMenuTarget | null {
    const line = state.doc.lineAt(state.selection.main.head)
    if (!isRenderedImageLine(state, line.number)) return null
    const image = parseImageLine(line.text)
    if (!image || assetNameFromRef(image.url) === null) return null
    // The line too, so the menu carries the line's rows (Bookmark line, a task's status) that the keys
    // open everywhere else on a line.
    const doc = state.facet(editorDocument)
    const editorLine = doc ? { concept: doc.concept, panelId: doc.panelId, line: line.number, text: line.text } : undefined
    return { kind: 'asset', ref: image.url, line: line.number, occurrence: 0, concept: doc?.concept, editorLine }
}

/** The Context Menu key and Shift+F10 on an image line over an asset: the asset's menu, below the caret. */
function imageMenuAtCaret(view: EditorView): boolean {
    const target = imageMenuTargetAtCaret(view.state)
    const coords = target && view.coordsAtPos(view.state.selection.main.head)
    if (!target || !coords) return false
    raiseAssetMenu(view, target, coords.left, coords.bottom)
    return true
}

/**
 * A picture put away while one of its buttons has the focus, however it was, gives the focus to the
 * text. Asked before the change is drawn, which may take the button away, and done after it.
 */
const focusLeavesWithTheActions = ViewPlugin.define((view) => ({
    update(update) {
        if (update.startState.field(selectedImageField) === update.state.field(selectedImageField)) return
        const button = view.root.activeElement
        if (button === null || !view.contentDOM.contains(button) || button.closest('.cm-md-image--selected .cm-md-image-actions') === null) return
        queueMicrotask(() => {
            const kept = button.isConnected && button.closest('.cm-md-image--selected') !== null
            const moved = view.root.activeElement !== button && view.root.activeElement !== view.dom.ownerDocument.body
            if (!kept && !moved && view.dom.isConnected) view.focus()
        })
    },
}))

/**
 * A press anywhere in the editor but on the selected picture puts its controls away. On it, the
 * pointer handler does what the press asks. Heard on the way down and on the whole editor, so that a
 * press on a widget that keeps its events from the editor (a fence, an inline panel), or beside the
 * text, counts.
 */
const deselectOnPressElsewhere = ViewPlugin.define((view) => {
    const onMousedown = (event: MouseEvent) => {
        const selected = selectedImageLine(view.state)
        if (selected === null) return
        // A finger's tap beside the selected picture is one on it, which puts its actions away itself.
        const widget = pressedPicture(view, event)
        const line = widget && view.contentDOM.contains(widget) ? widgetLineFrom(view, widget) : null
        if (line && view.state.doc.lineAt(line.lineFrom).number === selected) return
        view.dispatch(imageDeselectSpec())
    }
    view.dom.addEventListener('mousedown', onMousedown, true)
    return { destroy: () => view.dom.removeEventListener('mousedown', onMousedown, true) }
})

/**
 * The CSS transform that shows a picture turned, within the box it takes: a quarter turn of a wide
 * picture is scaled to its height. None for a picture shown as it is stored.
 */
function rotationTransform(rotation: Omit<PictureRotation, 'pos'> | null, img: HTMLImageElement): string {
    if (rotation === null || rotation.turns === 0) return ''
    const width = img.offsetWidth || img.naturalWidth
    const height = img.offsetHeight || img.naturalHeight
    const scale = rotation.turns % 2 === 1 && width > 0 && height > 0 ? Math.min(width / height, height / width) : 1
    return `rotate(${rotation.turns * 90}deg) scale(${scale})`
}

/** What a widget on line `n` is told of Rotate: the turn, when it is that picture being turned. */
function rotationForLine(state: EditorState, n: number): Omit<PictureRotation, 'pos'> | null {
    const rotation = pictureRotation(state)
    if (rotation === null || state.doc.lineAt(rotation.pos).number !== n) return null
    return { turns: rotation.turns, elsewhere: rotation.elsewhere, saving: rotation.saving }
}

/** Whether two rotations would draw the same. */
function sameRotation(a: Omit<PictureRotation, 'pos'> | null, b: Omit<PictureRotation, 'pos'> | null): boolean {
    return a === b || (a !== null && b !== null && a.turns === b.turns && a.elsewhere === b.elsewhere && a.saving === b.saving)
}

/** The line of the picture Rotate is turning, or null. */
function rotatingLineOf(state: EditorState): number | null {
    const rotation = pictureRotation(state)
    return rotation === null ? null : state.doc.lineAt(rotation.pos).number
}

/** What the bar says besides its buttons: that a Save changes other documents too, or that it is saving. */
export function rotationNote(rotation: Omit<PictureRotation, 'pos'> | null): string {
    if (rotation === null) return ''
    if (rotation.saving) return 'Saving…'
    const others = rotation.elsewhere ?? 0
    if (others === 0) return ''
    return others === 1 ? 'Also changes 1 other document' : `Also changes ${others} other documents`
}

const ROTATE_AGAIN = 'rotate-again'
const SAVE_ROTATION = 'save-rotation'
const CANCEL_ROTATION = 'cancel-rotation'

/** The bar's buttons, right to left as drawn: Rotate again nearest the corner, then Save, then Cancel. */
const ROTATE_ACTIONS = [
    { command: ROTATE_AGAIN, icon: 'rotate-cw', label: 'Rotate again' },
    { command: SAVE_ROTATION, icon: 'check', label: 'Save rotation' },
    { command: CANCEL_ROTATION, icon: 'close', label: 'Cancel rotation' },
]

/** Escape while a picture is turned: Cancel. */
function cancelRotation(view: EditorView): boolean {
    if (pictureRotation(view.state) === null) return false
    view.dispatch(endRotationSpec())
    return true
}

/** One of the bar's buttons. Save runs the workspace's `asset.save-rotation` and waits for it. */
async function runRotateAction(view: EditorView, command: string, target: AssetContextMenuTarget): Promise<boolean> {
    const rotation = pictureRotation(view.state)
    if (rotation === null) return false
    if (command === ROTATE_AGAIN) view.dispatch(turnRotationSpec())
    else if (command === CANCEL_ROTATION) view.dispatch(endRotationSpec())
    else if (command === SAVE_ROTATION) {
        // A whole turn changes nothing: put the bar away.
        if (rotation.turns === 0) {
            view.dispatch(endRotationSpec())
            return true
        }
        const commands = tryGetActiveCommandRegistry()
        if (!commands?.has(ASSET_SAVE_ROTATION)) return false
        view.dispatch(savingSpec(true))
        const saved = (await commands.execute(ASSET_SAVE_ROTATION, { ...target, turns: rotation.turns })) === true
        // The editor may have gone, or the turn ended, while the picture was saved.
        if (pictureRotation(view.state) !== null) view.dispatch(saved ? endRotationSpec() : savingSpec(false))
        return saved
    }
    return true
}

/**
 * Every image line is drawn while the editor does not have the keyboard, the caret on it or not: a
 * click outside the document or Escape draws the picture again rather than leaving its markdown over
 * the picture's empty box (reveal-policy.ts → drawnWithoutKeyboard, in an editor that follows the
 * keyboard).
 */
const imageLinesDrawnWithoutKeyboard = drawnWithoutKeyboard.compute([editorAnalysisField], (state) => analysisFor(state).imageLines.map((image) => image.line))

/** The inline image augmentation (Dual Mode Editor.md). */
export function imageEmbedAugmentation(options: ImageEmbedOptions): Extension {
    // Block widgets must come from the state (CM needs them before measuring heights).
    const imageField = StateField.define<DecorationSet>({
        create: (state) => buildDecorations(state, options),
        update(deco, tr) {
            if (revealInputsChanged(tr)) return buildDecorations(tr.state, options)
            // A notice appearing or clearing is a new widget for that image (the set is fresh on every change).
            if (tr.startState.field(uploadingImagesField) !== tr.state.field(uploadingImagesField)) return buildDecorations(tr.state, options)
            // A picture decoded: the widget for it must change so CM measures its new height (decodeGenerations).
            if (tr.effects.some((e) => e.is(imageDecoded))) return buildDecorations(tr.state, options)
            // A picture was selected or its controls put away: that widget changes in place.
            if (tr.startState.field(selectedImageField) !== tr.state.field(selectedImageField)) return buildDecorations(tr.state, options)
            // Rotate began, turned, counted, saved or ended: that widget changes in place.
            if (tr.startState.field(rotationField) !== tr.state.field(rotationField)) return buildDecorations(tr.state, options)
            // The editor becoming writable, or read-only, is a reveal input above: the pictures offer their handles, or not.
            return deco
        },
        provide: (f) => EditorView.decorations.from(f),
    })

    const pointer = EditorView.domEventHandlers({
        mousedown(event, view) {
            // Primary button only. A right-click is asking for the [[Context Menu]], and revealing
            // the raw markdown would destroy the very widget the menu is being raised on -
            // the image would vanish and no menu would appear (caught by asset-actions.test.ts).
            if (event.button !== 0) return false
            // A press on the rendered image, or in the margin beside a bullet's image, which is the
            // picture's ({@link pictureBeside}). One on the revealed markdown is a pointer selection
            // (`imageLinePointer` below).
            //
            // Resolve the line LIVE from the widget's DOM position — never a stored offset. CM reuses a
            // widget's DOM across edits (its `eq` ignores position), so any offset baked into the element
            // when it was created goes stale the moment text above it changes; reading it back then reveals
            // the wrong line and the image appears unclickable. `posAtDOM` always reflects the current doc.
            const widget = pressedPicture(view, event)
            const line = widget && widgetLineFrom(view, widget)
            if (!widget || !line) return false
            event.preventDefault()
            // A press on a picture Rotate is turning keeps the turn: only its own buttons, Escape or a
            // press elsewhere end it.
            if (view.state.doc.lineAt(line.lineFrom).number === rotatingLineOf(view.state)) return true
            // A finger's or a pen's tap on a shown picture selects it, or deselects the selected one:
            // its controls come and go, and so does the keyboard. A picture still loading has no
            // controls to show, so the tap is a click.
            if (fingerPress.get(view) && pictures.has(widget)) {
                view.dispatch(imagePressSpec(view.state, line.lineFrom, 'finger'))
                return true
            }
            // A click reveals it, with the caret at the end of the markdown ({@link imageClickCaret}).
            // There is no character under the pointer to map the click onto: the picture stands in
            // for the whole line. Clicking the revealed markdown positions precisely.
            view.dispatch(imagePressSpec(view.state, line.lineFrom, 'mouse'))
            view.focus()
            return true
        },
    })

    // An observer, so it hears a press whichever augmentation's handler takes it.
    const presses = EditorView.domEventObservers({
        pointerdown(event, view) {
            fingerPress.set(view, event.pointerType !== 'mouse')
        },
    })

    // A press on an image line outside its picture: the revealed markdown, or beside a rendered
    // bullet image. CodeMirror's own gesture, started and followed through the browser's hit test.
    const imageLinePointer = EditorView.mouseSelectionStyle.of((view, event) => {
        if (event.button !== 0) return null
        const anchor = imageLinePos(view, event)
        return anchor === null ? null : imageLineSelection(view, event, anchor)
    })

    // Ahead of the line menu's binding for the same keys (bookmarks.ts, Prec.low), which would
    // otherwise take them on an image line.
    const menuKeys = keymap.of([
        { key: 'Shift-F10', run: imageMenuAtCaret },
        { key: 'ContextMenu', run: imageMenuAtCaret },
    ])
    // Escape while Rotate shows a picture turned is Cancel, ahead of every other binding for the key
    // (the outliner's own takes it otherwise). It does nothing while no picture is turned.
    const rotationKeys = Prec.highest(keymap.of([{ key: 'Escape', run: cancelRotation }]))

    // imageField reads the other fields; CodeMirror works out each field from the ones it reads, so
    // the order below is for the reader: the parked caret, which the reveal policy and the frozen
    // height read, then the selection, which reads the reveal.
    return [
        tracksPictureViews,
        imageLinesDrawnWithoutKeyboard,
        parkedImageField,
        frozenHeightField,
        uploadingImagesField,
        selectedImageField,
        rotationField,
        imageField,
        pointer,
        presses,
        deselectOnPressElsewhere,
        focusLeavesWithTheActions,
        keyboardStaysFor(touchKeepsKeyboard),
        imageLinePointer,
        menuKeys,
        rotationKeys,
        parkedCaretKeys,
        caretParkedTheme,
        theme,
        // The overlay's buttons are the asset cluster's. Asked for here too, as an editor with no
        // asset links (a Plain Folder's) still draws Edit as text on its pictures.
        actionButtonTheme('cm-asset-action'),
        resizeHandleTheme,
        options.remote ? remoteImagePolicy.of(options.remote) : [],
    ]
}
