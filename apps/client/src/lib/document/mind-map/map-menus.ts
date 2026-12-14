/**
 * The menus of a [[Mind Map]]: what a right-click, or a finger held still, raises for what is under
 * it (a [[Node]], a [[Connector]], the [[Pen Line]]s held or the canvas), and what each row does. The
 * rows themselves are in `mind-map-commands.ts`. A Node or a Connector is selected as its menu
 * opens, since its rows act on the selection as its bar's buttons do. With the pointer in hand a
 * [[Branch Line]] raises the menu of the Node at its child end.
 */

import { openContextMenu } from '#lib/surface/context-menu-store.js'

import type { ClipboardActions } from './clipboard-actions'
import type { ConnectorTool } from './connector-tool.svelte'
import { NEW_NODE } from './layout'
import type { MapCanvas } from './map-canvas.svelte'
import type { MapFolds } from './map-folds.svelte'
import { branchLineNode, OWN_MENU, type ViewPoint } from './map-gesture'
import type { MapPage } from './map-page.svelte'
import { restack } from './map-records'
import type { MapUploads } from './map-uploads.svelte'
import type { MapMenuTarget } from './mind-map-commands'
import type { NodeEditing } from './node-editing.svelte'
import type { MapTool, PenTools } from './pen-tools.svelte'

/** What the menus need of the View they are raised on. */
export interface MenusHost {
    setTool(tool: MapTool): void
    /** Whether the map can keep a place in the stack for the Node on `line`. With `say`, the map says why not. */
    nameable(line: number, say?: boolean): boolean
    /** What the lasso holds taken off the map. */
    removeHeld(): void
}

/** What the menus use of the page: the Nodes put by hand, and its writes. */
export type MenusPage = Pick<MapPage, 'locked' | 'placed' | 'write'>
/** What they use of the canvas: where a pointer is on the map, and Fit. */
export type MenusCanvas = Pick<MapCanvas, 'local' | 'toMap' | 'fit'>
/** What they use of the selection: the selected Node and its own actions, and a Node made on the canvas. */
export type MenusNodes = Pick<NodeEditing, 'selected' | 'selectedNode' | 'picked' | 'colouringOn' | 'pickingIconOn' | 'pickIcon' | 'startEditing' | 'endEditing' | 'next' | 'resetPosition' | 'remove' | 'newNode'>
/** What the menus use of the pen tools: the tool in hand and the Pen Lines held. */
export type MenusPen = Pick<PenTools, 'tool' | 'picked' | 'letGo' | 'lineAt' | 'stackPicked' | 'duplicatePicked'>
/** What the menus use of the Connector tool: the Connector selected, and its menu's rows. */
export type MenusConnector = Pick<ConnectorTool, 'picked' | 'labelDraft' | 'action' | 'is' | 'connectFromSelected'>
/** What the menus use of the clipboard's actions. */
export type MenusClipboard = Pick<ClipboardActions, 'copyFromMenu' | 'pasteFromMenu' | 'duplicateHeld'>

export class MapMenus {
    constructor(
        private readonly host: MenusHost,
        private readonly page: MenusPage,
        private readonly canvas: MenusCanvas,
        private readonly folds: Pick<MapFolds, 'folded' | 'toggle'>,
        private readonly nodes: MenusNodes,
        private readonly pen: MenusPen,
        private readonly connector: MenusConnector,
        private readonly clipboard: MenusClipboard,
        private readonly uploads: Pick<MapUploads, 'attachWithDialog'>,
    ) {}

    /** The menu for what is under `element`: a Node, a Connector or the canvas at `at`. The Node or the Connector is selected, as its bar's actions act on the selection. */
    private menuTarget(element: Element, at: ViewPoint): MapMenuTarget {
        const host = this.host
        const pen = this.pen
        const node = element.closest<HTMLElement>('[data-node]')
        const connector = element.closest<SVGElement>('[data-link]')
        if (node) return this.nodeMenu(Number(node.dataset.node))
        if (connector) {
            host.setTool('select')
            pen.letGo()
        }
        this.nodes.endEditing(false)
        if (connector) {
            this.nodes.picked = null
            this.connector.picked = connector.dataset.link!
            this.connector.labelDraft = null
            return { kind: 'mindmap.connector', run: this.connector.action, is: (what) => this.connector.is[what]?.() ?? false }
        }
        const [x, y] = this.canvas.toMap(at)
        // A Pen Line under the pointer, with the pointer or the lasso in hand: it is picked, unless it is held already with others.
        const line = pen.tool === 'select' || pen.tool === 'lasso' ? pen.lineAt([x, y]) : null
        if (line) {
            if (!pen.picked.has(line.id)) {
                pen.letGo()
                pen.picked = new Set([line.id])
            }
            this.nodes.picked = null
            this.connector.picked = null
            return { kind: 'mindmap.ink', run: this.inkAction, is: () => false }
        }
        // A Branch Line, with the pointer in hand: the Node at its child end, as a press on the line selects it. A tool in hand takes no notice of the line.
        const byBranchLine = pen.tool === 'select' ? branchLineNode(element) : null
        if (byBranchLine !== null) return this.nodeMenu(byBranchLine)
        return { kind: 'mindmap.canvas', run: (action) => this.canvasAction(action, { x, y }), is: () => false }
    }

    /** The menu of the Node on `line`, which is selected with the pointer in hand. */
    private nodeMenu(line: number): MapMenuTarget {
        this.host.setTool('select')
        this.pen.letGo()
        // The Node pressed is picked before the Node being typed in is left: an empty new Node that goes takes a line with it.
        this.nodes.picked = line
        this.nodes.endEditing(false)
        this.connector.picked = null
        return { kind: 'mindmap.node', run: this.nodeAction, is: (what) => this.nodeIs[what]?.() ?? false }
    }

    /** A row of the menu of the Pen Lines held. */
    private readonly inkAction = (action: string): void => {
        const actions: Record<string, () => void> = {
            front: () => this.pen.stackPicked('front'),
            back: () => this.pen.stackPicked('back'),
            duplicate: () => this.pen.duplicatePicked(),
            delete: () => this.host.removeHeld(),
        }
        actions[action]?.()
    }

    /** The selected Node put in front of everything else on the map, or behind it. */
    private stackSelected(to: 'front' | 'back'): void {
        const line = this.nodes.selected
        if (line === null || !this.host.nameable(line, true)) return
        this.page.write((now) => restack(now, { nodes: [line] }, to).changes)
    }

    private readonly nodeIs: Record<string, () => boolean> = {
        parent: () => (this.nodes.selectedNode?.children.length ?? 0) > 0,
        folded: () => {
            const selected = this.nodes.selected
            return selected !== null && this.folds.folded.has(selected)
        },
        placed: () => {
            const selected = this.nodes.selected
            return selected !== null && this.page.placed.has(selected)
        },
    }

    private readonly nodeAction = (action: string): void => {
        const line = this.nodes.selected
        if (line === null) return
        const actions: Record<string, () => void> = {
            edit: () => void this.nodes.startEditing(line),
            under: () => this.nodes.next(true),
            colour: () => {
                // The colours take the place of the icons, where those were open.
                this.nodes.pickingIconOn = null
                this.nodes.colouringOn = line
            },
            icon: () => this.nodes.pickIcon(line),
            attach: () => this.uploads.attachWithDialog({ line }),
            connect: this.connector.connectFromSelected,
            fold: () => {
                const selectedNode = this.nodes.selectedNode
                if (selectedNode) this.folds.toggle(selectedNode)
            },
            reset: () => this.nodes.resetPosition(),
            front: () => this.stackSelected('front'),
            back: () => this.stackSelected('back'),
            copy: () => void this.clipboard.copyFromMenu(false),
            cut: () => void this.clipboard.copyFromMenu(true),
            paste: () => void this.clipboard.pasteFromMenu(),
            duplicate: this.clipboard.duplicateHeld,
            delete: () => this.nodes.remove(),
        }
        actions[action]?.()
    }

    private canvasAction(action: string, at: { x: number; y: number }): void {
        if (action === 'new') this.nodes.newNode(at)
        else if (action === 'paste') void this.clipboard.pasteFromMenu({ x: at.x - 16, y: at.y - NEW_NODE.h / 2 })
        else if (action === 'attach') this.uploads.attachWithDialog({ line: null, at: { x: at.x - 16, y: at.y - NEW_NODE.h / 2 } })
        else if (action === 'fit') this.canvas.fit()
    }

    readonly onContextMenu = (event: MouseEvent): void => {
        const target = event.target as Element
        if (this.page.locked || target.closest(OWN_MENU)) return
        event.preventDefault()
        this.open(target, this.canvas.local(event), event.clientX, event.clientY)
    }

    /** The menu of what is under `target`, at `at` in the View, raised at `x`, `y` on screen. */
    readonly open = (target: Element, at: ViewPoint, x: number, y: number): void => {
        openContextMenu(this.menuTarget(target, at), x, y)
    }
}
