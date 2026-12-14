/**
 * What a press on a [[Mind Map]] starts (`map-gesture.ts`): the gesture of the tool in hand, or with
 * the pointer, a [[Node]]'s, a [[Connector]]'s, a [[Pen Line]]'s, a [[Branch Line]]'s or the
 * canvas's. A drag carries a Node to a place set by hand or pans the map, a press alone selects, a
 * press on the selected Node types in it, a press on a Branch Line selects the Node at its child end,
 * and a press with Shift, Ctrl or Cmd adds to what is held.
 *
 * The pointer router (`map-pointer.svelte.ts`) asks for a gesture at each press and tells it where
 * the pointer goes. Nothing is written until the pointer lifts, and then as one undo step of the page.
 */

import type { ConnectorTool } from './connector-tool.svelte'
import type { MapCanvas } from './map-canvas.svelte'
import type { HeldLine } from './held-lines'
import { branchLineNode, type Gesture, OWN_PRESS, type ViewPoint } from './map-gesture'
import type { MapPage } from './map-page.svelte'
import { placeNode } from './map-records'
import type { NodeEditing } from './node-editing.svelte'
import type { MapTool, PenTools } from './pen-tools.svelte'

/** What the gestures need of the View they act on. */
export interface GesturesHost {
    /** The keyboard goes to the map. */
    focusMap(): void
    setTool(tool: MapTool): void
    /** Whether the map can keep a place for the Node on `line`. With `say`, the map says why not. */
    nameable(line: number, say?: boolean): boolean
    /** The map panned by a drag of the canvas, in px of the View. */
    pan(dx: number, dy: number): void
    /** The Node on `line` held from a press to its release: followed through every change of the page, and null once its line is gone. */
    hold(line: number): HeldLine
    release(held: HeldLine): void
}

/** What the gestures use of the page: the Pen Lines and the Connectors drawn, and its writes. */
export type GesturesPage = Pick<MapPage, 'ink' | 'link' | 'write'>
/** What they use of the canvas: where a pointer is on the map, where the Nodes are, and the Node a drag carries. */
export type GesturesCanvas = Pick<MapCanvas, 'local' | 'onCanvas' | 'toMap' | 'nodeAt' | 'boxes' | 'drag'>
/** What they use of the selection: the Node selected or typed in, an edit started or left, and a Node made on the canvas. */
export type GesturesNodes = Pick<NodeEditing, 'selected' | 'editing' | 'picked' | 'startEditing' | 'endEditing' | 'newNode'>
/** What the gestures use of the pen tools: the tool in hand, what the lasso holds, and their own gestures. */
export type GesturesPen = Pick<PenTools, 'tool' | 'nodes' | 'picked' | 'letGo' | 'holdAll' | 'lineAt' | 'works' | 'press' | 'pointerPress'>
/** What the gestures use of the Connector tool: the Connector selected, and its own gestures. */
export type GesturesConnector = Pick<ConnectorTool, 'picked' | 'from' | 'labelDraft' | 'connectPress' | 'linkPress' | 'endPress' | 'nodeFor' | 'hover' | 'leave'>

export class MapGestures {
    constructor(
        private readonly host: GesturesHost,
        private readonly page: GesturesPage,
        private readonly canvas: GesturesCanvas,
        private readonly nodes: GesturesNodes,
        private readonly pen: GesturesPen,
        private readonly connector: GesturesConnector,
    ) {}

    /** A double press on empty canvas makes a Node there. On a Connector it opens the Connector's label to type. */
    readonly onDoubleClick = (event: MouseEvent): void => {
        const target = event.target as Element
        const connector = this.pen.tool === 'select' ? target.closest<SVGElement>('[data-link]') : null
        // The handle of a Connector's end is dragged or pressed: twice quickly it types no label.
        if (connector && !target.closest(OWN_PRESS) && !target.closest('[data-link-end]')) {
            const each = this.page.link.links.find((one) => one.id === connector.dataset.link)
            if (!each) return
            this.nodes.endEditing(false)
            this.nodes.picked = null
            this.connector.picked = each.id
            this.connector.labelDraft = each.label
            return
        }
        // A Branch Line pressed twice has selected its Node: no Node is made on it.
        if (this.pen.tool !== 'select' || target.closest(OWN_PRESS) || target.closest('[data-node], [data-link], [data-handle], [data-branch-line], .mm-empty')) return
        const [x, y] = this.canvas.toMap(this.canvas.local(event))
        this.nodes.newNode({ x, y })
    }

    /**
     * A press with Shift, Ctrl or Cmd held, with the pointer or the lasso in hand, on a Node, a Pen
     * Line or a Branch Line, which stands for the Node at its child end: it joins what is held, or
     * leaves it when it was held already. Null anywhere else.
     */
    private addPress(event: PointerEvent, target: Element): Gesture | null {
        const adds = (event.shiftKey || event.ctrlKey || event.metaKey) && (this.pen.tool === 'select' || this.pen.tool === 'lasso')
        // A link, a file's name or a tick box in a Node keeps its own click, whatever keys are held.
        if (!adds || target.closest(OWN_PRESS)) return null
        const under = this.pressedThing(event, target)
        if (!under) return null
        // The Node pressed is held to the release, as a Node dragged is: the page can change under the press.
        const held = under.node === null ? null : this.host.hold(under.node)
        return {
            ...this.canvasPress(this.canvas.local(event)),
            up: (moved) => {
                if (held) this.host.release(held)
                if (!moved && (held === null || held.line !== null)) this.toggleHeld(held?.line ?? null, under.ink)
            },
        }
    }

    /**
     * The Node or the Pen Line a press is on, or null on empty canvas. By where the press is as well as
     * what it is on: the box round what is held is drawn over the Nodes in it. A Branch Line is under
     * all of those, and is the Node at its child end.
     */
    private pressedThing(event: PointerEvent, target: Element): { node: number | null; ink: string | null } | null {
        const [x, y] = this.canvas.toMap(this.canvas.local(event))
        const on = target.closest<HTMLElement>('[data-node]')
        if (on) return { node: Number(on.dataset.node), ink: null }
        const line = this.pen.lineAt([x, y])
        if (line) return { node: null, ink: line.id }
        const node = this.canvas.nodeAt(x, y) ?? branchLineNode(target)
        return node === null ? null : { node, ink: null }
    }

    /**
     * The Node being typed in is left, and the line the Node on `pressed` is on after that. A new Node
     * with no words is taken off the page when it is left, and the lines under it move: the pressed
     * Node is followed through it. Null when the pressed Node was the one taken off.
     */
    private leaveTyping(pressed: number): number | null {
        const through = this.host.hold(pressed)
        this.nodes.endEditing(false)
        this.host.release(through)
        return through.line
    }

    /**
     * The Node on `pressed` or the Pen Line `ink` added to what is held, or taken out of it. The Node
     * selected alone counts as held. One Node left alone is the selected Node again, with its bar;
     * more are held with the lasso, which moves and deletes them together. What is held and selected
     * is read after the Node being typed in is left.
     */
    private toggleHeld(pressed: number | null, ink: string | null): void {
        const node = pressed === null ? null : this.leaveTyping(pressed)
        if (pressed === null) this.nodes.endEditing(false)
        // The Node pressed was the one taken off: nothing joins what is held.
        if (pressed !== null && node === null) return this.host.focusMap()
        const flip = <T>(set: Set<T>, each: T | null) => each !== null && (set.has(each) ? set.delete(each) : set.add(each))
        const nodes = new Set(this.pen.nodes)
        const selected = this.nodes.selected
        if (selected !== null) nodes.add(selected)
        const inks = new Set(this.pen.picked)
        flip(nodes, node)
        flip(inks, ink)
        this.connector.picked = null
        this.holdThese(nodes, inks)
        this.host.focusMap()
    }

    /** `nodes` and `inks` held: one Node alone is the selected Node with the pointer, anything more is held with the lasso. */
    private holdThese(nodes: ReadonlySet<number>, inks: ReadonlySet<string>): void {
        const pen = this.pen
        if (nodes.size === 1 && inks.size === 0) {
            pen.letGo()
            if (pen.tool !== 'select') this.host.setTool('select')
            this.nodes.picked = [...nodes][0]
        } else {
            this.nodes.picked = null
            if (nodes.size > 0 && pen.tool !== 'lasso') this.host.setTool('lasso')
            pen.holdAll(nodes, inks)
        }
    }

    /** What a press starts: the tool in hand's own gesture, or with the pointer, a Node's, a Connector's or the canvas's. */
    readonly start = (event: PointerEvent, target: Element): Gesture => {
        const at = this.canvas.local(event)
        const first = this.endHandlePress(target) ?? this.addPress(event, target)
        if (first) return first
        if (this.pen.tool === 'connect') return this.connectPress(event, target)
        if (this.pen.tool === 'select') return this.pointerPress(event, target)
        const handle = target.closest<SVGElement>('[data-handle]')?.dataset.handle ?? null
        // A finger pans with a tool in hand, unless it is set to draw.
        return (this.pen.works(event) ? this.pen.press(event, handle) : null) ?? this.canvasPress(at)
    }

    /** A press on the handle of a Connector's end, with the pointer in hand and whatever keys are held: it stands on a Node's edge, and is not that Node. Null anywhere else. */
    private endHandlePress(target: Element): Gesture | null {
        const end = this.pen.tool === 'select' ? target.closest<HTMLElement>('[data-link-end]') : null
        if (!end) return null
        this.pen.letGo()
        return this.connector.endPress(end.dataset.link!, end.dataset.linkEnd === 'start' ? 'start' : 'end')
    }

    /** A press with the Connector tool: the Connector's own on a Node, or just outside its edge, where an end is pinned from either side. The canvas's elsewhere. */
    private connectPress(event: PointerEvent, target: Element): Gesture {
        const node = target.closest<HTMLElement>('[data-node]')
        const line = node ? Number(node.dataset.node) : target.closest(OWN_PRESS) ? null : this.connector.nodeFor(event)
        return line === null ? this.canvasPress(this.canvas.local(event)) : this.connector.connectPress(line, event)
    }

    /** A press with the pointer in hand: on a Node, on a Connector, or on the canvas. */
    private pointerPress(event: PointerEvent, target: Element): Gesture {
        const host = this.host
        const pen = this.pen
        const node = target.closest<HTMLElement>('[data-node]')
        const connector = node ? null : target.closest<SVGElement>('[data-link]')
        // A Node or a Connector pressed is what is selected: the Pen Lines held are let go.
        if (node || connector) pen.letGo()
        if (node) return this.nodePress(Number(node.dataset.node), event, target.closest(OWN_PRESS) !== null)
        if (connector) return this.connector.linkPress(connector.dataset.link!, this.canvas.local(event))
        // A Pen Line under the press, or a handle of the lines held: picked, and moved by a drag.
        const line = pen.pointerPress(event, target.closest<SVGElement>('[data-handle]')?.dataset.handle ?? null)
        if (line) {
            this.nodes.endEditing(false)
            this.nodes.picked = null
            this.connector.picked = null
            host.focusMap()
            return line
        }
        const press = this.canvasPress(this.canvas.local(event))
        // A Branch Line, under everything else that is pressed: the Node at its child end is selected, and never typed in.
        const byBranchLine = branchLineNode(target)
        return {
            ...press,
            up: (moved, up) => {
                if (!moved) pen.letGo()
                if (byBranchLine === null || moved) press.up(moved, up)
                else this.select(byBranchLine)
            },
        }
    }

    /** Whether a mouse at `event` with the pointer in hand is over a Pen Line, which a press would pick. */
    readonly overLine = (event: PointerEvent): boolean => {
        const target = event.target as Element
        return this.pen.tool === 'select' && this.page.ink.inks.length > 0 && !target.closest(OWN_PRESS) && !target.closest('[data-node], [data-link], [data-handle]') && this.pen.lineAt(this.canvas.toMap(this.canvas.local(event))) !== null
    }

    /** A mouse or a pen moved over the map with nothing pressed: the Connector tool shows where an end would go, and a Connector its handles. */
    readonly hover = (event: PointerEvent): void => this.connector.hover(event, this.pen.tool)

    /** The pointer left the map. */
    readonly leave = (): void => this.connector.leave()

    /** A press on the canvas: a drag pans the map, a press alone leaves the Node and selects nothing. */
    readonly canvasPress = (from: ViewPoint): Gesture => {
        const host = this.host
        let last = from
        return {
            move: (at) => {
                host.pan(at.x - last.x, at.y - last.y)
                last = at
            },
            up: (moved) => {
                if (moved) return
                this.nodes.endEditing(false)
                this.nodes.picked = null
                this.connector.picked = null
                this.connector.from = null
                host.focusMap()
            },
        }
    }

    /** A selected Node pressed by a finger, or any Node under a mouse or pen, is dragged; else the map pans. */
    private drags(event: PointerEvent, line: number): boolean {
        return event.pointerType !== 'touch' || this.nodes.selected === line
    }

    /**
     * A press on a Node. A drag carries its branch: onto another Node it moves there in the outline,
     * and let go on empty canvas it stays where it was put. A press alone selects it, and a press on
     * the selected Node starts typing in it where it was pressed.
     */
    private nodePress(pressed: number, down: PointerEvent, quiet = false): Gesture {
        // The Node pressed, held to the release: another device may write lines above it while it is held or carried, or delete it.
        const held = this.host.hold(pressed)
        const tap = (event: PointerEvent) => {
            this.host.release(held)
            if (held.line !== null && !quiet) this.tapNode(held.line, event)
        }
        if (!this.drags(down, pressed)) return { ...this.canvasPress(this.canvas.local(down)), up: (moved, event) => (moved ? this.host.release(held) : tap(event)), cancel: () => this.host.release(held) }
        const from = this.canvas.toMap(this.canvas.local(down))
        return {
            move: (at) => {
                // A Node deleted while it is carried is carried no further: the View lets go of its drag as it follows the change.
                if (held.line === null) return
                const [x, y] = this.canvas.toMap(this.canvas.onCanvas(at))
                this.canvas.drag = { line: held.line, dx: x - from[0], dy: y - from[1] }
            },
            up: (moved, event) => {
                // A press on a link, a file or a button in the Node is that thing's own click: only a drag is the Node's.
                if (!moved) return tap(event)
                this.host.release(held)
                const drag = this.canvas.drag
                if (drag && held.line !== null) this.placeAt(held.line, drag)
                else this.canvas.drag = null
            },
            // Escape while it is carried: it goes back where it was, and nothing is written.
            cancel: () => {
                this.host.release(held)
                this.canvas.drag = null
            },
        }
    }

    private tapNode(line: number, event: PointerEvent): void {
        if (this.nodes.selected === line && this.nodes.editing === null) return void this.nodes.startEditing(line, undefined, { x: event.clientX, y: event.clientY })
        this.select(line)
    }

    /** The Node on `line` selected, alone. */
    private select(line: number): void {
        // Picked before the Node being typed in is left: an empty new Node that goes takes a line with it.
        this.nodes.picked = line
        this.nodes.endEditing(false)
        this.connector.picked = null
        this.host.focusMap()
    }

    /** The Node on `line` left where it was dragged to: a hand-set place. */
    private placeAt(line: number, by: { dx: number; dy: number }): void {
        const host = this.host
        const box = this.canvas.boxes.get(line)
        if (!box || !host.nameable(line, true)) return
        let landed = line
        this.page.write((now) => {
            const made = placeNode(now, line, { x: box.x + by.dx, y: box.y + by.dy })
            landed = made.line
            return made.changes
        })
        this.nodes.picked = landed
    }
}
