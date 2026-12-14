/**
 * The keys of a [[Mind Map]]. On the map: Escape lets go of whatever is in hand, Undo and Redo reach
 * the whole page, Ctrl+A holds everything and Ctrl+D copies what is held, Delete removes what the
 * lasso holds or the selected [[Connector]], and the selected [[Node]] has its own (Enter, Tab,
 * Delete, F2, the arrows, and a letter typed over its words). In the Node being typed in, the map
 * answers Tab, Escape, Undo and Redo before the editor does.
 */

import type { ClipboardActions } from './clipboard-actions'
import type { ConnectorTool } from './connector-tool.svelte'
import type { MapCanvas } from './map-canvas.svelte'
import type { MapFolds } from './map-folds.svelte'
import type { MapPage } from './map-page.svelte'
import type { MapPointer } from './map-pointer'
import type { NodeEditing } from './node-editing.svelte'
import type { MapTool, PenTools } from './pen-tools.svelte'

export const isUndo = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z'
export const isRedo = (event: KeyboardEvent) => (event.ctrlKey || event.metaKey) && ((isUndo(event) && event.shiftKey) || event.key.toLowerCase() === 'y')

/** What the keys need of the View they are pressed on. */
export interface KeysHost {
    /** What the lasso holds taken off the map. */
    removeHeld(): void
    /** The keyboard goes to the map. */
    focusMap(): void
    /** The keyboard goes to the first button of the Node's bar. */
    focusBar(): void
    setTool(tool: MapTool): void
}

/** What the keys use of the page: its Nodes and the Pen Lines drawn. */
export type KeysPage = Pick<MapPage, 'locked' | 'ink' | 'tree'>
/** What they use of the canvas: the Nodes drawn and where, and a Node brought into view. */
export type KeysCanvas = Pick<MapCanvas, 'shown' | 'boxes' | 'reveal'>
/** What they use of the selection: the Node selected or typed in, and its own actions. */
export type KeysNodes = Pick<NodeEditing, 'editing' | 'selected' | 'picked' | 'colouringOn' | 'pickingIconOn' | 'undo' | 'next' | 'remove' | 'startEditing' | 'endEditing' | 'backToNode'>
/** What the keys use of the pen tools: the tool in hand and what the lasso holds. */
export type KeysPen = Pick<PenTools, 'tool' | 'holds' | 'letGo' | 'holdAll'>
/** What the keys use of the Connector tool: the Connector selected. */
export type KeysConnector = Pick<ConnectorTool, 'picked' | 'labelDraft' | 'from' | 'removePicked'>

export class MapKeys {
    constructor(
        private readonly host: KeysHost,
        private readonly page: KeysPage,
        private readonly canvas: KeysCanvas,
        private readonly folds: Pick<MapFolds, 'folded'>,
        private readonly nodes: KeysNodes,
        private readonly pen: KeysPen,
        private readonly connector: KeysConnector,
        private readonly clipboard: Pick<ClipboardActions, 'duplicateHeld'>,
        private readonly pointer: Pick<MapPointer, 'cancel'>,
    ) {}

    readonly onMapKey = (event: KeyboardEvent): void => {
        // A key in a field on the canvas, such as a Connector's label, is that field's. So is a key pressed in
        // the Node's editor, also when that key ended the edit: it is not then the map's key as well.
        if ((event.target as Element).closest('input, textarea, select, .mm-editor')) return
        if (this.nodes.editing !== null) return this.onBarKeyWhileTyping(event)
        if (event.key === 'Escape') {
            event.preventDefault()
            return this.letGoOfEverything()
        }
        if (this.keyIsAControls(event)) return
        if (this.commandKey(event) || this.penKey(event) || this.linkKey(event) || this.nodeKey(event)) event.preventDefault()
    }

    /**
     * A key outside the words while a Node is typed in: on a button of its bar, which holds what a Node
     * is given beside its words. The key is the button's. Escape there goes back a step: the colours
     * close, and the keyboard returns to the Node's words.
     */
    private onBarKeyWhileTyping(event: KeyboardEvent): void {
        if (event.key !== 'Escape') return
        event.preventDefault()
        this.nodes.colouringOn = null
        this.nodes.backToNode()
    }

    /**
     * Escape in the words of the Node typed in. What is open over that Node closes first: the colours,
     * then the icons. Then Escape leaves the Node, and takes with it anything left open for another
     * Node: a press never does nothing.
     */
    private escapeFromWords(): void {
        const typed = this.nodes.editing
        if (typed !== null && this.nodes.colouringOn === typed) this.nodes.colouringOn = null
        else if (typed !== null && this.nodes.pickingIconOn === typed) this.nodes.pickingIconOn = null
        else {
            this.nodes.colouringOn = null
            this.nodes.pickingIconOn = null
            this.nodes.endEditing()
        }
    }

    /** The keys pressed with Ctrl or Cmd that are the map's own: Undo and Redo, Select All, Duplicate. */
    private commandKey(event: KeyboardEvent): boolean {
        return this.historyKey(event) || this.selectAllKey(event) || this.duplicateKey(event)
    }

    /**
     * Whether a key pressed on the map is for the control it was pressed on. A key on a player is the
     * player's. Enter or Space on a button or a link presses it. Any other key there is the map's
     * still: Delete with the keyboard on a bar's button removes what is held.
     */
    private keyIsAControls(event: KeyboardEvent): boolean {
        const on = event.target as Element
        if (on.closest('.gk-media')) return true
        return (event.key === 'Enter' || event.key === ' ') && on.closest("button, a, [role='button'], [role='link']") !== null
    }

    /**
     * Escape: whatever is in hand is let go, in one press. A Node being carried goes back where it was,
     * and nothing is selected: no Node, no Connector, no Pen Line, and the pointer is the tool in hand.
     */
    private letGoOfEverything(): void {
        this.pointer.cancel()
        this.nodes.picked = null
        this.connector.picked = null
        this.connector.labelDraft = null
        this.connector.from = null
        this.pen.letGo()
        if (this.pen.tool !== 'select') this.host.setTool('select')
    }

    /** Ctrl+A (Cmd+A): every Node and every Pen Line is held, with the lasso, to move or delete together. */
    private selectAllKey(event: KeyboardEvent): boolean {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'a') return false
        if (this.page.locked) return true
        this.host.setTool('lasso')
        this.pen.holdAll(
            this.canvas.shown.map((node) => node.line),
            this.page.ink.inks.map((each) => each.id),
        )
        return true
    }

    /** Ctrl+D (Cmd+D): a copy of what is held, beside it. */
    private duplicateKey(event: KeyboardEvent): boolean {
        if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'd') return false
        this.clipboard.duplicateHeld()
        return true
    }

    /** Undo and Redo, which reach the whole page. */
    private historyKey(event: KeyboardEvent): boolean {
        if (!isRedo(event) && !isUndo(event)) return false
        this.nodes.undo(isRedo(event))
        return true
    }

    /** Keys on the selected Connector: Delete removes it. Escape, which lets go of it, is answered before (`letGoOfEverything`). */
    private linkKey(event: KeyboardEvent): boolean {
        if (this.connector.picked === null || (event.key !== 'Delete' && event.key !== 'Backspace')) return false
        this.connector.removePicked()
        return true
    }

    /** Keys on the selected Node: its own actions, and a letter typed over its words. */
    private nodeKey(event: KeyboardEvent): boolean {
        const selected = this.nodes.selected
        if (selected === null) return false
        // A key held with Ctrl, Alt or Cmd is a command of the app's or the browser's, never the Node's:
        // Ctrl+Backspace must not delete a branch, nor Alt+Left move the selection.
        if (event.ctrlKey || event.metaKey || event.altKey) return false
        const action = this.MAP_KEYS[event.key]
        // Shift changes a key's meaning (Shift+Tab is the way back, not a Node under): none of the Node's keys takes it.
        if (action) return event.shiftKey ? false : (action(selected), true)
        // A letter, a digit or a mark typed over the Node's words. Not a space, which would leave the Node a space for words.
        if (event.key.length !== 1 || event.key === ' ') return false
        void this.nodes.startEditing(selected, event.key)
        return true
    }

    /** The key the pen tools answer: Delete removes what the lasso holds. */
    private penKey(event: KeyboardEvent): boolean {
        if ((event.key === 'Delete' || event.key === 'Backspace') && this.pen.holds) {
            this.host.removeHeld()
            return true
        }
        return false
    }

    private readonly MAP_KEYS: Record<string, (line: number) => void> = {
        Enter: () => this.nodes.next(false),
        Tab: () => this.nodes.next(true),
        Backspace: () => this.nodes.remove(),
        Delete: () => this.nodes.remove(),
        F2: (line) => void this.nodes.startEditing(line),
        ArrowLeft: (line) => this.step(line, 'parent'),
        ArrowRight: (line) => this.step(line, 'child'),
        ArrowUp: (line) => this.step(line, 'before'),
        ArrowDown: (line) => this.step(line, 'after'),
    }

    /** The arrow keys walk the tree as it is drawn: left to the parent, right to the first child, up and down among siblings. */
    private step(line: number, to: 'parent' | 'child' | 'before' | 'after'): void {
        const tree = this.page.tree
        const node = tree.byLine.get(line)
        if (!node) return
        const siblings = node.parent ? node.parent.children : tree.roots
        const at = siblings.indexOf(node)
        const goal = { parent: node.parent, child: this.folds.folded.has(line) ? undefined : node.children[0], before: siblings[at - 1], after: siblings[at + 1] }[to]
        if (!goal || !this.canvas.boxes.has(goal.line)) return
        this.nodes.picked = goal.line
        this.canvas.reveal(goal.line)
    }

    /**
     * Keys in a Node the map answers before the editor does: Tab makes a Node under it, Escape leaves
     * it, and Undo and Redo reach the whole page. Enter is the editor's own `oneBlock`, which calls `next`.
     */
    readonly onEditorKey = (event: KeyboardEvent): void => {
        const host = this.host
        if (event.key === 'Tab') {
            // Tab makes a Node under this one. Shift+Tab takes the keyboard to the Node's bar, which holds
            // what a Node is given beside its words (a picture, a colour, an icon): Tab and Shift+Tab move
            // along it, and Escape there comes back to the words.
            event.preventDefault()
            event.stopPropagation()
            if (event.shiftKey) host.focusBar()
            else this.nodes.next(true)
        } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            this.escapeFromWords()
        } else if (isUndo(event) || isRedo(event)) {
            event.preventDefault()
            event.stopPropagation()
            this.nodes.undo(isRedo(event))
            // The Node typed in is typed in still, when the undo left it on the page: Ctrl+Z takes back words, not the keyboard.
            const selected = this.nodes.selected
            if (selected !== null) void this.nodes.startEditing(selected)
            else host.focusMap()
        }
    }
}
