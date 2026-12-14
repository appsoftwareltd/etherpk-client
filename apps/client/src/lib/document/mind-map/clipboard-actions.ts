/**
 * Copy, cut, paste and Duplicate on a [[Mind Map]]: what a key, a clipboard event or a row of a menu
 * does with the [[Node]]s held. What the clipboard's text is, and the changes a paste or a copy
 * makes to the page, are worked out by `map-clipboard.ts`.
 *
 * A copy made on a map carries its Nodes' colours, the Pen Lines on them and the Connectors between
 * them to a paste on a map (`map-carried.ts`), by two routes. A copy or a cut event puts them on the
 * clipboard as a second kind of data beside the text, which a paste event reads back, in this tab
 * or another of the same browser. A menu's Copy and Paste go through the browser's clipboard API,
 * which carries text alone in some browsers, so every copy is also kept in memory for them. A paste
 * event after a copy event takes what the clipboard itself brings and nothing from memory: the same
 * words copied somewhere else since are plain words. Either way it is taken only for the text it was
 * copied with.
 */

import { tick } from 'svelte'

import { readClipboard } from '../commands/paste-commands'
import { clipboardAssetFiles } from '../view/clipboard-assets'
import { NEW_NODE } from './layout'
import type { MapCanvas } from './map-canvas.svelte'
import { type ClipboardRoute, MAP_CLIPBOARD_TYPE, rememberCarried } from './map-carried'
import { carriedFor, copyNodes, duplicateNodes, pastedOutline, pasteOnCanvas, pasteUnder } from './map-clipboard'
import type { MapFolds } from './map-folds.svelte'
import type { MapPage } from './map-page.svelte'
import type { MapUploads } from './map-uploads.svelte'
import type { NodeEditing } from './node-editing.svelte'
import type { MapTool, PenTools } from './pen-tools.svelte'

/** How far a copy stands from what it was made from, in map units: the Pen Lines' own shift. */
const COPY_SHIFT = 24

/** What a clipboard holds of one kind of data, or nothing. */
const held = (data: DataTransfer | null, type: string): string => data?.getData(type) ?? ''

/** What the clipboard's actions need of the View they act on. */
export interface ClipboardHost {
    setTool(tool: MapTool): void
    /** The map says what went wrong, at the canvas's foot. */
    say(trouble: string): void
    /** The element of this map a copy, a cut or a paste is for, or null when the event is another's: one in another pane, or with the keyboard nowhere on the map. */
    clipboardTarget(event: Event): Element | null
}

/** What the actions use of the page: its lines and Nodes, and its writes. */
export type ClipboardPage = Pick<MapPage, 'locked' | 'lines' | 'tree' | 'write'>
/** What they use of the canvas: where the Nodes are, a place for a new one, and a Node brought into view. */
export type ClipboardCanvas = Pick<MapCanvas, 'boxes' | 'reveal' | 'freeSpot'>
/** What they use of the selection: the Node selected or typed in, and a deletion that says how many Nodes went. */
export type ClipboardNodes = Pick<NodeEditing, 'editing' | 'selected' | 'picked' | 'deleteSaying'>
/** What the clipboard's actions use of the lasso: the Nodes and Pen Lines it holds. */
export type ClipboardPen = Pick<PenTools, 'tool' | 'nodes' | 'picked' | 'movedNodes' | 'holdAll' | 'letGo' | 'duplicatePicked'>

export class ClipboardActions {
    constructor(
        private readonly host: ClipboardHost,
        private readonly page: ClipboardPage,
        private readonly canvas: ClipboardCanvas,
        private readonly folds: Pick<MapFolds, 'folded' | 'toggle'>,
        private readonly nodes: ClipboardNodes,
        private readonly pen: ClipboardPen,
        private readonly uploads: Pick<MapUploads, 'uploadTo'>,
    ) {}

    /** Whether a copy, a cut or a paste is the map's: not one in a field or in the Node being typed in, nor on a page the map does not draw. */
    private isMaps(event: Event): boolean {
        if (this.nodes.editing !== null || this.page.locked) return false
        const on = this.host.clipboardTarget(event)
        return on !== null && !on.closest('input, textarea, .mm-editor')
    }

    /**
     * What is pasted on the map. Files go under the selected Node, or into a new Node in the middle of
     * the view. Text becomes Nodes: an outline keeps its shape, and words with no bullets are a Node to
     * each line.
     */
    readonly onPaste = (event: ClipboardEvent): void => {
        if (!this.isMaps(event)) return
        const files = clipboardAssetFiles(event.clipboardData)
        const text = files.length > 0 ? '' : held(event.clipboardData, 'text/plain')
        if (files.length === 0 && pastedOutline(text).length === 0) return
        event.preventDefault()
        const selected = this.nodes.selected
        if (files.length > 0) this.uploads.uploadTo(selected !== null ? { line: selected } : { line: null, at: this.canvas.freeSpot() }, files)
        else this.pasteText(text, 'keys', undefined, held(event.clipboardData, MAP_CLIPBOARD_TYPE))
    }

    /** The Nodes a copy, a cut or a duplicate acts on: those the lasso holds, or the selected one. */
    private heldNodes(): number[] {
        if (this.pen.nodes.size > 0) return this.pen.movedNodes
        const selected = this.nodes.selected
        return selected !== null ? [selected] : []
    }

    /**
     * Text pasted: Nodes under the selected Node, or on the canvas at `at` (map units), else in the
     * middle of the view. `carried` is what the clipboard brought beside the text: with it, or with
     * what the last copy on a map carried where the clipboard could not bring it (`route`), the pasted
     * Nodes have their colours, Pen Lines and Connectors. The pasted Nodes are brought into view, and the selection stays, so a second paste
     * lands beside the first.
     */
    private pasteText(text: string, route: ClipboardRoute, at?: { x: number; y: number }, carried = ''): void {
        const outline = pastedOutline(text)
        if (outline.length === 0 || this.page.locked) return
        const taken = carriedFor(outline, carried, route)
        const under = at === undefined ? this.nodes.selected : null
        let made: number[] = []
        this.page.write((now) => {
            const step = under !== null ? pasteUnder(now, under, outline, taken) : pasteOnCanvas(now, outline, at ?? this.canvas.freeSpot(), NEW_NODE.h + 16, taken)
            made = step.made
            return step.changes
        })
        // A paste that writes the page's first record marks the page, which moves its lines: the selected Node, followed through the write, is where `under` is now.
        const parent = under === null ? undefined : this.page.tree.byLine.get(this.nodes.selected ?? under)
        if (parent && this.folds.folded.has(parent.line)) this.folds.toggle(parent)
        if (made.length > 0) void tick().then(() => made[0] !== undefined && this.canvas.boxes.has(made[0]) && this.canvas.reveal(made[0]))
    }

    /** Copy: the held Nodes, each with everything under it, as outline text, with what they carry for a paste on a map beside it. Cut takes them off the map too. */
    readonly onCopy = (event: ClipboardEvent, cut = false): void => {
        if (!this.isMaps(event)) return
        const nodes = this.heldNodes()
        if (nodes.length === 0) return
        event.preventDefault()
        const copied = copyNodes(this.page.lines, nodes)
        event.clipboardData?.setData('text/plain', copied.text)
        if (copied.carried !== '') event.clipboardData?.setData(MAP_CLIPBOARD_TYPE, copied.carried)
        rememberCarried(copied.carried, 'keys')
        if (cut) this.cutNodes(nodes)
    }

    /** The Nodes on `nodes` taken off the map after a cut. The canvas's Pen Lines held with them stay held: they were not copied. */
    private cutNodes(nodes: readonly number[]): void {
        const neighbour = nodes.length === 1 && this.nodes.selected === nodes[0] ? (this.page.tree.byLine.get(nodes[0])?.parent?.line ?? null) : null
        if (this.pen.nodes.size > 0) this.pen.holdAll([], this.pen.picked)
        this.nodes.deleteSaying(nodes)
        if (this.pen.nodes.size === 0) this.nodes.picked = neighbour
    }

    /** Copy or Cut from a menu, where no clipboard event carries the text. */
    async copyFromMenu(cut: boolean): Promise<void> {
        const nodes = this.heldNodes()
        if (nodes.length === 0) return
        const copied = copyNodes(this.page.lines, nodes)
        try {
            await navigator.clipboard.writeText(copied.text)
        } catch (error) {
            console.error('[mind map] could not write to the clipboard', error)
            this.host.say('The browser did not let EtherPK copy. Press Ctrl+C (⌘C on a Mac) to copy instead.')
            return
        }
        // The clipboard has the text alone: what the Nodes carry is kept here for a paste on a map.
        rememberCarried(copied.carried, 'menu')
        if (!cut) return
        // The browser may have asked the person before it wrote, and the page can have changed meanwhile. The Nodes held
        // now are cut, and only while they are still the text that was copied: a cut never takes what was not copied.
        const held = this.heldNodes()
        if (held.length > 0 && copyNodes(this.page.lines, held).text === copied.text) this.cutNodes(held)
    }

    /** Paste from a menu: the clipboard is read as a paste would carry it. A refusal is said by the read itself. */
    async pasteFromMenu(at?: { x: number; y: number }): Promise<void> {
        const data = await readClipboard()
        if (!data) return
        const files = clipboardAssetFiles(data)
        const selected = this.nodes.selected
        if (files.length > 0) return this.uploads.uploadTo(at === undefined && selected !== null ? { line: selected } : { line: null, at: at ?? this.canvas.freeSpot() }, files)
        this.pasteText(data.getData('text/plain'), 'menu', at, data.getData(MAP_CLIPBOARD_TYPE))
    }

    /** A copy of each held Node beside it, with everything under it. The copies are what is held after. Pen Lines held alone are duplicated by the pen's own tools. */
    readonly duplicateHeld = (): void => {
        const host = this.host
        const pen = this.pen
        const nodes = this.heldNodes()
        if (nodes.length === 0) return pen.duplicatePicked()
        if (this.page.locked) return
        let made: number[] = []
        this.page.write((now) => {
            const step = duplicateNodes(now, nodes, (line) => {
                const box = this.canvas.boxes.get(line)
                return box ? { x: box.x + COPY_SHIFT, y: box.y + COPY_SHIFT } : null
            })
            made = step.made
            return step.changes
        })
        if (made.length === 1) {
            pen.letGo()
            if (pen.tool !== 'select') host.setTool('select')
            this.nodes.picked = made[0]
        } else if (made.length > 1) {
            this.nodes.picked = null
            host.setTool('lasso')
            pen.holdAll(made, [])
        }
    }
}
