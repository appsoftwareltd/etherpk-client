/**
 * Files on their way onto a [[Mind Map]]: dropped on it, pasted, or chosen in the upload dialog. Each
 * is stored in the graph, and its reference is written where it lands: under the [[Node]] it was
 * dropped on, or in a new Node made on the canvas for the first of them.
 *
 * An upload takes a while, and the page is edited meanwhile, so each one's Node is known by its line
 * and followed through every change of the page as the selected Node is.
 */

import type { EditorView } from '@codemirror/view'

import { buildAssetMarkdown, type SavedAsset } from '#lib/storage/fs/asset-store.js'

import { getActiveAssetStore } from '../active-asset-store'
import { openAssetPickerTo, subscribeAssetPicker } from '../view/asset-picker'
import { defaultMaxImageDisplaySize } from '../view/asset-upload'
import { startAssetUpload } from '../view/upload-activity'
import type { MapCanvas } from './map-canvas.svelte'
import { attachToNode } from './map-edits'
import type { MapPage } from './map-page.svelte'
import { addPlacedNode } from './map-records'
import type { NodeEditing } from './node-editing.svelte'

/**
 * Where files on their way into the graph land on the map: under the Node on `line`, followed
 * through the page's edits while they upload, or, while `line` is null, in a new Node made at `at`
 * (its top left corner, in map units) when the first of them is stored.
 */
export interface Landing {
    line: number | null
    at?: { x: number; y: number }
}

/** The line of a landing whose Node is gone: no Node's, so its files are reported as having no place. */
const GONE = -1

/** Whether a drag over the map carries files. */
const carriesFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes('Files')

/** What the uploads use of the page: its editor, where an upload reports its progress, its Nodes and its writes. */
export type UploadsPage = Pick<MapPage, 'editorView' | 'locked' | 'tree' | 'write'>

export class MapUploads {
    private readonly landings = new Set<Landing>()
    /** The landing of the upload dialog's files, replaced each time the dialog is opened. */
    private dialogLanding: Landing | null = null
    /** What files dragged over the map would land on: a Node's line, or the canvas. */
    dropOver = $state<number | 'canvas' | null>(null)

    constructor(
        private readonly page: UploadsPage,
        private readonly canvas: Pick<MapCanvas, 'local' | 'toMap'>,
        private readonly nodes: Pick<NodeEditing, 'picked' | 'editing'>,
    ) {}

    /** Each stored file's reference written where `landing` says: under its Node, or in a new Node there. */
    private placeOn(landing: Landing) {
        return (_view: EditorView, asset: SavedAsset) => {
            const reference = buildAssetMarkdown(asset, asset.isImage ? defaultMaxImageDisplaySize() : undefined)
            if (landing.line !== null) {
                const line = landing.line
                // The Node was deleted while the file was on its way: the file is stored, and the upload says it has no place.
                if (!this.page.tree.byLine.has(line)) return false
                this.page.write((now) => attachToNode(now, line, [reference]))
                return true
            }
            if (!landing.at) return false
            const at = landing.at
            landing.at = undefined
            let made: number | null = null
            this.page.write((now) => {
                const step = addPlacedNode(now, at, { body: [reference] })
                made = step.line
                return step.changes
            })
            landing.line = made
            // The Node made for the file is selected, unless another Node is being typed in: the selection stays with that one.
            if (made !== null && this.nodes.editing === null) this.nodes.picked = made
            return made !== null
        }
    }

    /** Files dropped or pasted on the map: each is stored in the graph, and its reference written where `landing` says as it lands. */
    uploadTo(landing: Landing, files: File[]): void {
        const cm = this.page.editorView()
        if (!cm || files.length === 0 || this.page.locked) return
        this.landings.add(landing)
        void startAssetUpload(cm, getActiveAssetStore(), files, 0, { place: this.placeOn(landing) }).finally(() => this.landings.delete(landing))
    }

    /**
     * The upload dialog, for files to go where `landing` says: chosen, dropped on the dialog or pasted
     * into it. `closed` is told once the dialog has closed, with files or without: the dialog hands
     * the keyboard back to the button that opened it, and a Node being typed in wants it in its words.
     */
    attachWithDialog(landing: Landing, closed?: () => void): void {
        const cm = this.page.editorView()
        if (!cm || this.page.locked) return
        if (this.dialogLanding) this.landings.delete(this.dialogLanding)
        this.dialogLanding = landing
        this.landings.add(landing)
        openAssetPickerTo(cm, this.placeOn(landing))
        if (!closed) return
        const stop = subscribeAssetPicker((state) => {
            if (state.open) return
            stop()
            // After the dialog's own close, which puts the keyboard back on what opened it.
            requestAnimationFrame(closed)
        })
    }

    /** No file on its way has a place any more: the View is closed. */
    clear(): void {
        this.landings.clear()
    }

    /**
     * The Nodes files are on their way to, taken through a change of the page: each to the line
     * `after` gives for its line. A line that is gone is let go: its number is another Node's now, and
     * the file that lands is stored with no place.
     */
    followThrough(after: (line: number | null) => number | null): void {
        for (const landing of this.landings) if (landing.line !== null && landing.line !== GONE) landing.line = after(landing.line) ?? GONE
    }

    readonly onDragOver = (event: DragEvent): void => {
        // Over the Node being typed in, the drop is its editor's.
        if (!carriesFiles(event) || this.page.locked || (event.target as Element).closest('.mm-editor')) return
        event.preventDefault()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        const node = (event.target as Element).closest<HTMLElement>('[data-node]')
        this.dropOver = node ? Number(node.dataset.node) : 'canvas'
    }

    /** Files dropped on a Node go under it. Dropped on empty canvas they make a Node there, which holds them. */
    readonly onDrop = (event: DragEvent): void => {
        this.dropOver = null
        if (event.defaultPrevented || !carriesFiles(event) || (event.target as Element).closest('.mm-editor')) return
        event.preventDefault()
        const files = [...(event.dataTransfer?.files ?? [])]
        const node = (event.target as Element).closest<HTMLElement>('[data-node]')
        if (node) return this.uploadTo({ line: Number(node.dataset.node) }, files)
        const [x, y] = this.canvas.toMap(this.canvas.local(event))
        this.uploadTo({ line: null, at: { x: x - 16, y: y - 20 } }, files)
    }
}
