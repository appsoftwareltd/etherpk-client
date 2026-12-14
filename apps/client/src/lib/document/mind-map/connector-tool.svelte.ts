/**
 * The [[Connector]]s of a [[Mind Map]] as a person makes and changes them (ADR 0238): the Connector
 * tool, which joins the Node pressed first to the Node pressed second, or drags a line out of a Node
 * to another Node or to empty canvas; the Connector selected, with its label being typed; the bend a
 * drag of its middle gives it; and its two ends, each pinned to a point of its Node's edge or left
 * to the map.
 *
 * An end pressed or let go near a Node's edge is pinned there, and one pressed in the Node's middle
 * is the map's to place. The tool shows which before the press: a dot on the edge, or the whole Node
 * ringed. A Connector's ends have handles, which are dragged round their Node to pin them elsewhere.
 *
 * Each press is a gesture (`map-gesture.ts`) that `map-gestures.ts` asks this tool for. Nothing is
 * written until the pointer lifts, and then as one undo step of the page.
 */

import { bendAt, type Pin, pinForPress, pinPoint, PIN_OUTSIDE, samePin } from './connectors'
import type { HeldLine } from './held-lines'
import type { MapCanvas } from './map-canvas.svelte'
import type { Gesture, ViewPoint } from './map-gesture'
import { linkShape, type MapLink, toggleArrow } from './map-links'
import type { MapPage } from './map-page.svelte'
import { addJoinedNode, addLink, changeLink, pinFields, removeRecords } from './map-records'
import type { NodeEditing } from './node-editing.svelte'
import type { MapTool } from './pen-tools.svelte'

/** What the Connector tool needs of the View it works on. */
export interface ConnectorHost {
    /** Whether a Connector can join the Node on `line`: whether its bullet can carry an id. With `say`, the map says why not. */
    nameable(line: number, say?: boolean): boolean
    setTool(tool: MapTool): void
    /** A press on the canvas: a drag pans the map, a press alone selects nothing. */
    canvasPress(from: ViewPoint): Gesture
    /** The keyboard goes to the map. */
    focusMap(): void
    /** The Node on `line` held from a press to its release: followed through every change of the page, and null once its line is gone. */
    hold(line: number): HeldLine
    release(held: HeldLine): void
}

/** What the tool uses of the page: the Connectors drawn, and its writes. */
export type ConnectorPage = Pick<MapPage, 'link' | 'write'>
/** What it uses of the canvas: the Nodes' boxes as drawn, where a pointer is on the map, and how far the map is zoomed. */
export type ConnectorCanvas = Pick<MapCanvas, 'drawn' | 'local' | 'toMap' | 'nodeNear' | 'camera'>
/** What it uses of the selection: the selected Node, which a Connector can start from, and a new Node joined, which is typed in. */
export type ConnectorNodes = Pick<NodeEditing, 'selected' | 'picked' | 'madeNode' | 'startEditing' | 'endEditing'>


/** One end of a Connector: the Node it runs from, or the Node it runs to. */
export type LinkEnd = 'start' | 'end'

/** A Node an end is pointed at, by its line, and where on it: a pin, or null where the map places the end. */
export interface Aim {
    line: number
    pin: Pin | null
}

export class ConnectorTool {
    /** The id of the Connector selected. */
    picked = $state<string | null>(null)
    readonly pickedLink = $derived.by(() => this.page.link.links.find((each) => each.id === this.picked) ?? null)
    /** The id of the Connector a mouse is over, with the pointer in hand: its ends show their handles. */
    hovered = $state<string | null>(null)
    /** With the Connector tool: the line of the Node a Connector starts from, once it is pressed, and where on it. */
    from = $state<number | null>(null)
    fromPin = $state.raw<Pin | null>(null)
    /** With the Connector tool: the Node under the pointer, and where a press would put an end on it. */
    aim = $state.raw<Aim | null>(null)
    /** A Connector being dragged out of a Node, from where it was pressed to a point on the map. */
    rubber = $state.raw<{ line: number; pin: Pin | null; to: { x: number; y: number } } | null>(null)
    /** The selected Connector's label being typed, or null. */
    labelDraft = $state<string | null>(null)
    /** The selected Connector's bend while its middle is dragged: null draws it straight. */
    bending = $state.raw<{ id: string; bend: number | null } | null>(null)
    /** A Connector's end while its handle is dragged round its Node, before it is written: a pin, or null where the map places it. */
    ending = $state.raw<{ id: string; end: LinkEnd; pin: Pin | null } | null>(null)
    /** The Connector being dragged out of a Node, from that Node's box as drawn. */
    readonly rubberDrawn = $derived.by(() => {
        const from = this.rubber && this.canvas.drawn.get(this.rubber.line)
        return this.rubber && from ? { from, pin: this.rubber.pin, to: this.rubber.to } : null
    })
    /** The Connectors as they are drawn: the one whose middle or end is being dragged has the bend or the pin the drag has so far. */
    readonly drawnLinks = $derived.by(() => this.page.link.links.map((link) => this.asDragged(link)))
    /**
     * The pins the tool shows as dots on the edges of Nodes: where the Connector being made starts,
     * and where the pointer would put its other end. An end the map places has no dot: its Node is
     * ringed instead ({@link ringed}). The pointer still on the start it has just pinned aims at that
     * same point, and the two are one dot: each dot is drawn once, by its place.
     */
    readonly dots = $derived.by(() => {
        const starts: Aim | null = this.rubber ?? (this.from === null ? null : { line: this.from, pin: this.fromPin })
        const dots = [starts, this.aim].flatMap((each) => {
            const box = each?.pin && this.canvas.drawn.get(each.line)
            if (!each?.pin || !box) return []
            const [x, y] = pinPoint(box, each.pin)
            return [{ x, y, side: each.pin.side, at: each.pin.at }]
        })
        return dots.filter((dot, at) => dots.findIndex((other) => other.side === dot.side && other.x === dot.x && other.y === dot.y) === at)
    })
    /**
     * The Connectors whose ends show their handles, with where each end meets its Node: the one a
     * mouse is over and the selected one. None while a label is typed or a middle is dragged.
     */
    readonly handles = $derived.by(() => {
        if (this.labelDraft !== null || this.bending) return []
        const ids = [...new Set([this.picked, this.hovered, this.ending?.id ?? null])]
        return this.drawnLinks.flatMap((link) => {
            const shape = ids.includes(link.id) ? linkShape(link, this.canvas.drawn) : null
            return shape ? [{ id: link.id, start: shape.start, end: shape.end, pinned: { start: link.fromPin !== null, end: link.toPin !== null }, sides: { start: link.fromPin?.side ?? null, end: link.toPin?.side ?? null } }] : []
        })
    })

    constructor(
        private readonly host: ConnectorHost,
        private readonly page: ConnectorPage,
        private readonly canvas: ConnectorCanvas,
        private readonly nodes: ConnectorNodes,
    ) {}

    /** `link` as it is drawn while its middle or one of its ends is dragged. */
    private asDragged(link: MapLink): MapLink {
        if (this.bending?.id === link.id) return { ...link, path: this.bending.bend === null ? 'straight' : 'curved', bend: this.bending.bend }
        if (this.ending?.id === link.id) return { ...link, ...(this.ending.end === 'start' ? { fromPin: this.ending.pin } : { toPin: this.ending.pin }) }
        return link
    }

    /** How far `px` on screen is on the map, at the zoom it is drawn at. */
    private onMap(px: number): number {
        return px / this.canvas.camera.zoom
    }

    /**
     * Where an end pressed or let go at `event` goes on the Node on `line`: pinned to the edge it is
     * near, or null in the Node's middle, where the map places the end ({@link pinForPress}). A finger
     * leaves an end anywhere inside the Node to the map, and pins the middle of a side from just outside it.
     */
    private pinFor(line: number, event: MouseEvent): Pin | null {
        const box = this.canvas.drawn.get(line)
        if (!box) return null
        const [x, y] = this.canvas.toMap(this.canvas.local(event))
        return pinForPress(box, { x, y }, { touch: (event as PointerEvent).pointerType === 'touch', zoom: this.canvas.camera.zoom })
    }

    /** The Node an end at `event` would go to: the one under it, or the nearest within reach of its edge. */
    nodeFor(event: MouseEvent): number | null {
        const [x, y] = this.canvas.toMap(this.canvas.local(event))
        return this.canvas.nodeNear(x, y, this.onMap(PIN_OUTSIDE))
    }

    /** Where an end at `event` would go: the Node it is on or beside, and the pin or the map's own place. */
    private aimAt(event: MouseEvent): Aim | null {
        const line = this.nodeFor(event)
        return line === null ? null : { line, pin: this.pinFor(line, event) }
    }

    /** Whether the Node on `line` is ringed: an end the map will place is on it, as a Connector is made or an end is let go. */
    readonly ringed = (line: number): boolean => {
        const free = (each: Aim | null) => each?.line === line && each.pin === null
        // The end whose handle is dragged, while it is over its Node's middle.
        const dragged = this.ending?.pin === null ? this.page.link.links.find((each) => each.id === this.ending?.id) : undefined
        const freed = dragged !== undefined && (this.ending?.end === 'start' ? dragged.from : dragged.to) === line
        return free(this.rubber) || free(this.aim) || (this.from === line && this.fromPin === null) || freed
    }

    /**
     * A mouse or a pen moved over the map with nothing pressed. With the Connector tool it shows
     * where a press would put an end. With the pointer it shows the handles of the Connector it is over.
     */
    hover(event: PointerEvent, tool: MapTool): void {
        this.aim = tool === 'connect' ? this.aimAt(event) : null
        this.hovered = tool === 'select' ? ((event.target as Element).closest<HTMLElement | SVGElement>('[data-link]')?.dataset.link ?? null) : null
    }

    /**
     * The Node a Connector starts from and the Node one is being drawn out of, taken through a change
     * of the page: each to the line `after` gives for its line. One that is gone is let go, and the
     * line being drawn out with it.
     */
    followThrough(after: (line: number | null) => number | null): void {
        this.from = after(this.from)
        if (this.rubber) {
            const line = after(this.rubber.line)
            this.rubber = line === null ? null : { ...this.rubber, line }
        }
        // What the pointer was over is read again when it next moves.
        this.leave()
    }

    /** The pointer left the map, or the tool in hand changed: nothing is pointed at. */
    readonly leave = (): void => {
        this.aim = null
        this.hovered = null
    }

    /** A Connector from the Node on `from` to the one on `to`, with its ends where `pins` say, selected once it is made. Two Nodes can have more than one. */
    connect(from: number, to: number, pins: { from?: Pin | null; to?: Pin | null } = {}): void {
        const host = this.host
        if (!host.nameable(from, true) || !host.nameable(to, true)) return
        let made: string | null = null
        this.page.write((now) => {
            const step = addLink(now, from, to, undefined, pins)
            made = step.id
            return step.changes
        })
        host.setTool('select')
        this.picked = made
    }

    /** A Connector let go on empty canvas: a new Node there, joined from the Node on `from`, to type in. */
    private connectToNew(from: number, at: { x: number; y: number }, pin: Pin | null): void {
        const host = this.host
        if (!host.nameable(from, true)) return
        let made = from
        // The pointer is at the new Node's left edge, half way down a Node of one row.
        this.page.write((now) => {
            const step = addJoinedNode(now, from, { x: at.x, y: at.y - 20 }, undefined, pin)
            made = step.line
            return step.changes
        })
        host.setTool('select')
        this.nodes.madeNode(made)
        void this.nodes.startEditing(made)
    }

    /**
     * A press on a Node with the Connector tool: the first Node pressed is where it starts, the second
     * where it ends, each where `pin` says. The first Node pressed again moves the start on it.
     */
    private connectTap(line: number, pin: Pin | null): void {
        if (this.from === null || this.from === line) {
            this.from = line
            this.fromPin = pin
        } else this.connect(this.from, line, { from: this.fromPin, to: pin })
    }

    /** With the Connector tool, a Node pressed, or dragged from to another Node or to empty canvas. */
    connectPress(pressed: number, down: PointerEvent): Gesture {
        const pin = this.pinFor(pressed, down)
        // The Node pressed, held to the release: lines written above it meanwhile move it, and a Node deleted meanwhile starts nothing.
        const held = this.host.hold(pressed)
        const done = () => {
            this.rubber = null
            this.aim = null
            this.host.release(held)
        }
        return {
            move: (at, event) => {
                const line = held.line
                if (line === null) return void (this.rubber = null)
                const [x, y] = this.canvas.toMap(at)
                this.rubber = { line, pin, to: { x, y } }
                // Where the end would go, let go here: on another Node, never back on its own.
                const aim = this.aimAt(event)
                this.aim = aim?.line === line ? null : aim
            },
            up: (moved, event) => {
                done()
                const line = held.line
                if (line === null) return
                if (!moved) return this.connectTap(line, pin)
                const over = this.aimAt(event)
                if (over === null) {
                    const [x, y] = this.canvas.toMap(this.canvas.local(event))
                    this.connectToNew(line, { x, y }, pin)
                } else if (over.line !== line) this.connect(line, over.line, { from: pin, to: over.pin })
            },
            cancel: done,
        }
    }

    /** The selected Node's Connect: the Connector tool, starting from that Node, at the place the map chooses. */
    readonly connectFromSelected = (): void => {
        const line = this.nodes.selected
        if (line === null) return
        this.host.setTool('connect')
        this.from = line
        this.fromPin = null
    }

    /** The Connector `id` selected, and nothing else. */
    private pick(id: string): void {
        this.nodes.endEditing(false)
        this.nodes.picked = null
        this.picked = id
        this.labelDraft = null
        this.host.focusMap()
    }

    /**
     * A press on the handle of one end of the Connector `id`. A drag takes the end round its own Node:
     * it is pinned to the nearest point of the Node's edge, and in the Node's middle it is the map's to
     * place again. It never leaves its Node. A press alone selects the Connector.
     */
    endPress(id: string, end: LinkEnd): Gesture {
        const each = this.page.link.links.find((one) => one.id === id)
        // A Connector gone between its drawing and this press: the press does nothing.
        if (!each) return { move: () => undefined, up: () => undefined }
        return {
            move: (at, event) => {
                // The Connector's Node as the page has it now: another device may have written lines above it since the press.
                const now = this.page.link.links.find((one) => one.id === id)
                const box = now && this.canvas.drawn.get(end === 'start' ? now.from : now.to)
                if (!box) return
                const [x, y] = this.canvas.toMap(at)
                // The handle never leaves its Node: outside the Node it pins from any distance.
                this.ending = { id, end, pin: pinForPress(box, { x, y }, { touch: event.pointerType === 'touch', zoom: this.canvas.camera.zoom, far: Infinity }) }
            },
            up: (moved) => {
                const held = this.ending
                this.ending = null
                this.pick(id)
                if (moved && held) this.pinEnd(id, end, held.pin)
            },
            cancel: () => (this.ending = null),
        }
    }

    /** One end of the Connector `id` pinned at `pin`, or given back to the map with null: one write. */
    readonly pinEnd = (id: string, end: LinkEnd, pin: Pin | null): void => {
        const now = this.page.link.links.find((one) => one.id === id)
        // Put where it already was: nothing to write, and no step for Undo.
        if (!now || samePin(pin, end === 'start' ? now.fromPin : now.toPin)) return
        this.page.write((now) => changeLink(now, id, pinFields(end === 'start' ? 'from' : 'to', pin)))
    }

    /** A press on a Connector selects it; a drag from it pans, as from the canvas. The selected one is bent by a drag. */
    linkPress(id: string, from: ViewPoint): Gesture {
        const host = this.host
        if (id === this.picked && this.labelDraft === null) return this.bendPress(id)
        return {
            ...host.canvasPress(from),
            up: (moved) => {
                if (!moved) this.pick(id)
            },
        }
    }

    /**
     * A press on the selected Connector: its line, its label or the dot at its middle. A drag bends
     * it toward the pointer, to either side, and near the straight line it is straight again.
     */
    private bendPress(id: string): Gesture {
        const each = this.page.link.links.find((one) => one.id === id)
        const from = each && this.canvas.drawn.get(each.from)
        const to = each && this.canvas.drawn.get(each.to)
        if (!from || !to) return { move: () => undefined, up: () => undefined }
        return {
            move: (at) => {
                const [x, y] = this.canvas.toMap(at)
                this.bending = { id, bend: bendAt(from, to, each!, { x, y }) }
            },
            up: (moved) => {
                const held = this.bending
                this.bending = null
                if (!moved || !held) return
                this.page.write((now) => changeLink(now, id, held.bend === null ? { path: 'straight', bend: undefined } : { path: 'curved', bend: held.bend }))
            },
            cancel: () => (this.bending = null),
        }
    }

    readonly changePicked = (patch: Parameters<typeof changeLink>[2]): void => {
        const id = this.picked
        if (id !== null) this.page.write((now) => changeLink(now, id, patch))
    }

    readonly removePicked = (): void => {
        const id = this.picked
        if (id === null) return
        this.page.write((now) => removeRecords(now, [`link:${id}`]))
        this.picked = null
    }

    readonly saveLabel = (): void => {
        if (this.labelDraft !== null) this.changePicked({ label: this.labelDraft })
        this.labelDraft = null
        this.host.focusMap()
    }

    /** What the selected Connector is, for the rows of its menu that are ticked. */
    readonly is: Record<string, () => boolean> = {
        labelled: () => !!this.pickedLink?.label,
        dashed: () => this.pickedLink?.line === 'dashed',
        curved: () => this.pickedLink?.path === 'curved',
        end: () => this.pickedLink?.ends === 'end' || this.pickedLink?.ends === 'both',
        start: () => this.pickedLink?.ends === 'start' || this.pickedLink?.ends === 'both',
    }

    /** A row of the selected Connector's menu, or a button of its bar. */
    readonly action = (action: string): void => {
        const each = this.pickedLink
        if (!each) return
        const actions: Record<string, () => void> = {
            label: () => (this.labelDraft = each.label),
            dashed: () => this.changePicked({ line: each.line === 'dashed' ? 'solid' : 'dashed' }),
            curved: () => this.changePicked({ path: each.path === 'curved' ? 'straight' : 'curved' }),
            end: () => this.changePicked({ ends: toggleArrow(each.ends, 'end') }),
            start: () => this.changePicked({ ends: toggleArrow(each.ends, 'start') }),
            delete: this.removePicked,
        }
        actions[action]?.()
    }
}
