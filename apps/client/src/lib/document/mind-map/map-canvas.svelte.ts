/**
 * The canvas of a [[Mind Map]]: where each [[Node]] is drawn and what part of the map is in view. It
 * holds the Nodes' measured sizes, lays the tree out from them (`layout.ts`), moves what is being
 * carried with the pointer, and keeps the camera (`camera.ts`): where the map opens until a person
 * takes hold of it ({@link MapCanvas.openView}), then panned and zoomed by them.
 */

import { boundsOf as penBounds } from '../pen/pen-geometry'
import { wheelZoomFactor } from '../view/viewers/pdf/pdf-pinch'
import { nodeOnTop } from './stacking'
import { branchLinePaths } from './branch-lines'
import { boundsOf, type Camera, cameraAbout, firstCamera, fitCamera, panBy, revealBox, showsAny, showsWhole, toMap, toView, viewMiddle, zoomAbout } from './camera'
import { clearSpot } from './clear-spot'
import { type Box, EMPTY_CENTRE, EMPTY_NODE, layoutMap, NEW_NODE, offsetSubtree, type Size } from './layout'
import type { MapFolds } from './map-folds.svelte'
import type { ViewPoint } from './map-gesture'
import { inkOnMap } from './map-inks'
import { linkShape } from './map-links'
import type { KeptView } from './map-view-memory'
import { cascaded, middleSpot } from './new-node-spot'
import type { MapPage } from './map-page.svelte'

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), value))

/** How far above a phone's canvas foot the Node's bar reaches, in px: a Node typed in, and what is pasted, are kept above it. */
const BAR_FOOT = 76
/** How far inside the canvas's edge what is pasted with nothing selected keeps, in px. */
const SPOT_INSET = 16

/** What the canvas needs of the View it draws for. */
export interface CanvasHost {
    /** The line of the Node being typed in, or null: its box follows the editor's size. */
    editing(): number | null
    /** The Nodes the lasso is moving, by line, and how far they have come in map units, or null. */
    carried(): { nodes: readonly number[]; dx: number; dy: number } | null
}

/** A Node's drawn size from its resize observer's entry: whole units, which the layout works in, and the width before rounding. */
function measuredSize(entry: ResizeObserverEntry): Size {
    const element = entry.target as HTMLElement
    return { w: element.offsetWidth, h: element.offsetHeight, exactW: entry.borderBoxSize?.[0]?.inlineSize }
}

/** Whether a Node's size is the one held for it, to the fraction of a unit. */
const sameSize = (held: Size | undefined, size: Size): boolean => held !== undefined && held.w === size.w && held.h === size.h && held.exactW === size.exactW

export class MapCanvas {
    sizes = $state.raw<Map<number, Size>>(new Map())
    /** The editor's drawn size while a Node is typed in: that Node's box follows it. */
    editorSize = $state.raw<Size | null>(null)
    private readonly sized = $derived.by(() => {
        const editing = this.host.editing()
        return editing !== null && this.editorSize ? new Map(this.sizes).set(editing, this.editorSize) : this.sizes
    })
    /** The Nodes' boxes where the layout and their places put them, by line. */
    readonly boxes = $derived.by(() => layoutMap({ tree: this.page.tree, sizes: this.sized, placed: this.page.placed, folded: this.folds.folded }))
    /** A Node being dragged, by its line, and how far it has come in map units. */
    drag = $state.raw<{ line: number; dx: number; dy: number } | null>(null)
    /** The boxes as drawn: a dragged Node's branch follows the pointer, and so do the Nodes the lasso is moving. */
    readonly drawn = $derived.by(() => {
        if (this.drag) return offsetSubtree(this.page.tree, this.boxes, this.drag.line, this.drag.dx, this.drag.dy)
        const carried = this.host.carried()
        if (!carried) return this.boxes
        let out = this.boxes
        for (const line of carried.nodes) out = offsetSubtree(this.page.tree, out, line, carried.dx, carried.dy)
        return out
    })
    readonly paths = $derived.by(() => branchLinePaths(this.page.tree, this.drawn))
    /** The Nodes drawn: those no fold hides. */
    readonly shown = $derived.by(() => this.page.tree.nodes.filter((n) => this.boxes.has(n.line)))

    surface = $state<HTMLDivElement>()
    width = $state(0)
    height = $state(0)
    camera = $state.raw<Camera>({ left: 40, top: 200, zoom: 1 })
    /** Whether the person has taken hold of the map (`takeHold`): from then the camera is theirs, and the map no longer puts itself where it opens. */
    held = false
    /** Whether the map has been put where it opens. */
    opened = false

    /** A View too narrow to show a map whole at a size its words can be read: a phone's. */
    readonly compact = $derived(this.width > 0 && this.width < 520)

    /**
     * The dot grid's pitch on screen: 24 map units, doubled or halved to stay between 16px and 48px, so
     * the grid moves and zooms with the map without thinning to a haze or spreading out of sight.
     */
    readonly gridStep = $derived.by(() => {
        let step = 24 * this.camera.zoom
        while (step < 16) step *= 2
        while (step > 48) step /= 2
        return step
    })

    /**
     * Each Node's drawn size, as it lays out: the layout follows it. One observer watches every Node
     * and takes their sizes in one go. An observer to each Node would lay the whole map out again
     * after every Node's report, since the page redraws between two observers' reports: on a map of
     * 500 Nodes that was 500 layouts to open it.
     */
    private readonly sizeWatch = new ResizeObserver((entries) => {
        let next: Map<number, Size> | null = null
        for (const entry of entries) {
            const line = Number((entry.target as HTMLElement).dataset.node)
            const size = measuredSize(entry)
            if (sameSize((next ?? this.sizes).get(line), size)) continue
            next ??= new Map(this.sizes)
            next.set(line, size)
        }
        if (next) this.sizes = next
    })

    /**
     * The sizes taken through a change of the page, each to the line `after` gives for its Node's line.
     * A Node's drawing is kept through the change (it is keyed by its line's key), so it reports its
     * size again only when the size changes: the size it has goes with it to its new line.
     */
    followSizes(after: (line: number) => number | null): void {
        const next = new Map<number, Size>()
        let moved = false
        for (const [line, size] of this.sizes) {
            const to = after(line)
            if (to !== null) next.set(to, size)
            if (to !== line) moved = true
        }
        if (moved) this.sizes = next
    }

    constructor(
        private readonly host: CanvasHost,
        private readonly page: Pick<MapPage, 'tree' | 'placed' | 'ink' | 'link' | 'stack'>,
        private readonly folds: Pick<MapFolds, 'folded'>,
    ) {}

    /** The View is closed: no Node's size is watched any more. */
    destroy(): void {
        this.sizeWatch.disconnect()
    }

    readonly measure = (element: HTMLElement) => {
        this.sizeWatch.observe(element)
        return () => this.sizeWatch.unobserve(element)
    }

    /**
     * The editor's size, read whenever it changes: its own box, in map units, whatever the zoom. `element` is a box
     * inside the editor that is always the editor's size, deeper than any Node, so a change the Nodes' sizes make to the
     * editor is heard in the same frame (MindMapView.svelte, `.mm-editor-extent`).
     */
    readonly measureEditor = (element: HTMLElement) => {
        const editor = element.closest<HTMLElement>('.mm-editor') ?? element
        const observer = new ResizeObserver(() => {
            if (this.host.editing() === null) return
            const size = { w: editor.offsetWidth, h: editor.offsetHeight }
            if (this.editorSize?.w !== size.w || this.editorSize.h !== size.h) this.editorSize = size
        })
        observer.observe(element)
        return () => observer.disconnect()
    }

    readonly fit = (): void => {
        this.camera = this.fitted()
    }

    /** The camera that shows the whole map: its Nodes and what is drawn beyond them, never past 100%. */
    private fitted(): Camera {
        return fitCamera(boundsOf([...this.boxes.values(), ...this.drawnOutside()]), this.width, this.height)
    }

    /** What the map draws beyond its Nodes, as boxes: each Pen Line's bounds, and the middle of each Connector, where its label and its bow are. */
    private drawnOutside(): Box[] {
        const boxes = this.boxes
        const out: Box[] = []
        for (const each of this.page.ink.inks) {
            const points = inkOnMap(each, boxes)
            if (!points) continue
            const [x1, y1, x2, y2] = penBounds(points, each.width)
            out.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 })
        }
        for (const each of this.page.link.links) {
            const at = linkShape(each, boxes)?.label
            if (at) out.push({ x: at.x - 48, y: at.y - 16, w: 96, h: 32 })
        }
        return out
    }

    /**
     * The view a map opens with, always at a zoom the person chose or at 100%, where words are at a
     * size to read, on a phone as on a desk:
     *
     * - where the person left it (`kept`: the zoom, and the point of the map in the middle of the
     *   View), when a Node still shows there. A view kept before the map changed elsewhere can show no
     *   Node at all, which would look like an empty map;
     * - else as the first time (`firstCamera`): the whole map at 100% when it fits the View at that
     *   size, else at 100% with the middle of everything drawn in the middle of the View, and the Fit
     *   button for the whole map.
     */
    openView(kept: KeptView | null): void {
        this.opened = true
        const left = kept && cameraAbout(kept.x, kept.y, kept.zoom, this.width, this.height)
        if (left && showsAny(left, this.boxes.values(), this.width, this.height)) {
            this.camera = left
            return
        }
        const boxes = [...this.boxes.values()]
        const centre = this.boxes.get(this.page.tree.roots[0]?.line ?? -1)
        this.camera = firstCamera(boxes, boundsOf([...boxes, ...this.drawnOutside()]), centre, this.width, this.height)
    }

    /**
     * The person pressed, typed or turned the wheel on the map. That takes hold of it once the map has
     * been put where it opens. Before then there is no view to have chosen, and the map goes on being
     * put where it opens until the View has its size: the workspace round a map is still settling as
     * the page loads (the Activity Bar arrives after the first Nodes are sized), and a map held from
     * the first key would stand half that change away from where the person left it.
     */
    takeHold(): void {
        if (this.opened) this.held = true
    }

    /** The view as it is, to keep for the next opening: the zoom, and the point of the map in the middle of the View. */
    viewNow(): KeptView {
        return { ...viewMiddle(this.camera, this.width, this.height), zoom: this.camera.zoom }
    }

    /** Bring the Node on `line` into view. */
    readonly reveal = (line: number): void => {
        const box = this.boxes.get(line)
        if (box) this.camera = revealBox(this.camera, box, this.width, this.height)
    }

    /**
     * The Node on `line`, which is typed in, brought into view when some of it is outside the View:
     * past an edge, or under the on-screen keyboard, which takes the foot of the View when it opens.
     * On a phone the Node's bar stands at the canvas's foot, and the Node is kept above it. A Node
     * that shows whole is left where it is, and the zoom is never changed.
     */
    readonly revealTyped = (line: number): void => {
        const box = this.boxes.get(line)
        const height = this.height - (this.compact ? BAR_FOOT : 0)
        if (box && !showsWhole(this.camera, box, this.width, height)) this.camera = revealBox(this.camera, box, this.width, height)
    }

    /**
     * The map moved up until `room` px of the View are clear under the Node on `line`, and no further
     * than keeps the Node's top in view: what opens under a Node then covers none of it.
     */
    readonly clearBelow = (line: number, room: number): void => {
        const box = this.drawn.get(line)
        if (!box) return
        const [, top] = toView(this.camera, box.x, box.y)
        const over = top + box.h * this.camera.zoom + room - this.height
        if (over > 0) this.camera = panBy(this.camera, 0, -Math.min(over, Math.max(0, top - 8)))
    }

    /** The point of the View a mouse or pointer event is at. */
    readonly local = (event: MouseEvent): ViewPoint => {
        const box = this.surface!.getBoundingClientRect()
        return { x: event.clientX - box.left, y: event.clientY - box.top }
    }

    /** `at` kept on the canvas: a drag that goes on over the Sidebar or another Pane leaves what it carries at the canvas's edge, in sight. */
    readonly onCanvas = (at: ViewPoint): ViewPoint => ({ x: clamp(at.x, 0, this.width), y: clamp(at.y, 0, this.height) })

    /** The map point at a point of the View. */
    readonly toMap = (at: ViewPoint): [number, number] => toMap(this.camera, at.x, at.y)

    /** The map point under a point of the screen (a pointer event's `clientX`, `clientY`). */
    readonly fromScreen = (at: { x: number; y: number }): [number, number] => {
        const box = this.surface!.getBoundingClientRect()
        return toMap(this.camera, at.x - box.left, at.y - box.top)
    }

    /** The point of the screen over a map point, as the camera stands now. */
    readonly toScreen = (x: number, y: number): { x: number; y: number } => {
        const box = this.surface!.getBoundingClientRect()
        const [left, top] = toView(this.camera, x, y)
        return { x: left + box.left, y: top + box.top }
    }

    /** The Node drawn on top at a map point, by its line: where Nodes overlap, the one a person sees there. */
    readonly nodeAt = (x: number, y: number): number | null => nodeOnTop(this.drawn, (line) => this.page.stack.get(line) ?? 0, x, y)

    /** The Node drawn at a map point, or else the nearest one whose edge is within `reach` of the point, by its line. */
    readonly nodeNear = (x: number, y: number, reach: number): number | null => {
        const on = this.nodeAt(x, y)
        if (on !== null) return on
        let [near, away]: [number | null, number] = [null, reach]
        for (const [line, box] of this.drawn) {
            const by = Math.hypot(Math.max(box.x - x, 0, x - (box.x + box.w)), Math.max(box.y - y, 0, y - (box.y + box.h)))
            if (by <= away) [near, away] = [line, by]
        }
        return near
    }

    /** The map panned by `dx`, `dy` px of the View. */
    pan(dx: number, dy: number): void {
        this.camera = panBy(this.camera, dx, dy)
    }

    readonly onWheel = (event: WheelEvent): void => {
        // Inside the editor a wheel still moves the map: a Node's editor never scrolls.
        event.preventDefault()
        const at = this.local(event)
        if (event.ctrlKey || event.metaKey) this.camera = zoomAbout(this.camera, at.x, at.y, wheelZoomFactor(event.deltaY, event.deltaMode))
        else this.camera = panBy(this.camera, -event.deltaX, -event.deltaY)
    }

    readonly zoomBy = (factor: number): void => {
        this.camera = zoomAbout(this.camera, this.width / 2, this.height / 2, factor)
    }

    /**
     * Where New node puts a Node: its middle in the middle of the View as it is panned and zoomed
     * now, whatever stands there (`new-node-spot.ts`). Only a Node it would hide moves it, a step
     * down and to the right: one made on that very spot, one whose middle is there, or one small
     * enough to lie whole under it. The size is an empty Node's, as it is typed in: the centre's on a
     * map with no Node, where the Node made is the centre.
     */
    readonly newNodeSpot = (): { x: number; y: number } => {
        const size = this.boxes.size === 0 ? EMPTY_CENTRE : EMPTY_NODE
        return cascaded(middleSpot(this.camera, this.width, this.height, size), size, this.boxes.values())
    }

    /**
     * A place for what is pasted with nothing selected: the clear place nearest the middle of the
     * view, in any direction, inside the part of the canvas no bar covers (`clear-spot.ts`). The
     * canvas starts under the toolbar. On a phone a bar stands at the canvas's foot, and the place
     * keeps above it.
     */
    readonly freeSpot = (): { x: number; y: number } => clearSpot(this.boxes.values(), this.spotView(), NEW_NODE)

    /** The part of the map in sight that no bar covers, in map units. */
    private spotView(): Box {
        const [left, top] = toMap(this.camera, SPOT_INSET, SPOT_INSET)
        const [right, bottom] = toMap(this.camera, this.width - SPOT_INSET, this.height - (this.compact ? BAR_FOOT : SPOT_INSET))
        return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) }
    }

    /**
     * Where a bar `barW` by `barH` stands for what is at `x`, `y` in the View: centred over that point,
     * kept inside the canvas. On a phone every bar stands at the canvas's foot, where a thumb reaches
     * it and it covers none of the map being pressed.
     */
    barPlace(x: number, y: number, barW: number, barH: number): { x: number; y: number } {
        if (this.compact) return { x: Math.max(8, (this.width - barW) / 2), y: this.height - barH - 12 }
        return { x: clamp(x - barW / 2, 8, this.width - barW - 8), y: clamp(y, 8, this.height - barH - 8) }
    }
}
