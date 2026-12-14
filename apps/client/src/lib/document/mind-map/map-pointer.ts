/**
 * The pointers on a [[Mind Map]]: every press is one gesture from its press to its release
 * (`map-gesture.ts`), started from the tool in hand and what is under the pointer
 * (`map-gestures.ts`), and told here where the pointer goes. Two fingers pinch, which pans and zooms
 * the map and gives up the press in hand. A finger held still raises the menu a right-click does. A
 * hand resting beside a pen is not a touch, and the click that ends a drag is not the click of the
 * control the drag began on.
 *
 * Every finger on the map counts towards a pinch, also one on the editor of a Node being typed in or
 * on a bar: a press there is that control's own, and two fingers anywhere zoom the map. A finger
 * whose release never arrives (its element was taken away under it, or the system took the gesture)
 * is let go when the next first finger comes down, so it cannot stand in the way of a later pinch.
 */

import { panBy, zoomAbout } from './camera'
import type { MapCanvas } from './map-canvas.svelte'
import { type Gesture, KEEPS_PRESS, NEVER_CARRIES, OWN_MENU, OWN_PRESS, type ViewPoint } from './map-gesture'
import type { MapGestures } from './map-gestures'
import type { MapMenus } from './map-menus'
import type { MapPage } from './map-page.svelte'
import type { PenTools } from './pen-tools.svelte'

/** How far a pointer moves, in px, before a press is a drag. */
const SLOP = 6
/** How long after a pen was seen a touch is taken for the hand that holds it. */
const PALM_MS = 700
/** A finger held still on the map raises the menu a right-click does. */
const HOLD_MS = 500

/** What the pointers use of the canvas: its element, which holds a pointer while it drags, the camera two fingers move, and the Node a press carries. */
export type PointerCanvas = Pick<MapCanvas, 'surface' | 'local' | 'camera' | 'drag'>

/** What the View draws of the pointers: kept by the View as state, so a change redraws it. */
export interface PointerShown {
    /** Whether a drag of the canvas is panning the map. */
    panning: boolean
    /** Whether a mouse with the pointer in hand is over a Pen Line, which a press would pick. */
    overLine: boolean
}

/** Two fingers: how far apart they are, and the point between them. */
interface Span {
    distance: number
    x: number
    y: number
}

export class MapPointer {
    /** Every pointer down on the map, with where it is. The first two that are fingers pinch. */
    private readonly pointers = new Map<number, ViewPoint>()
    /** Which of {@link pointers} are fingers. */
    private readonly touches = new Set<number>()
    private press: { id: number; from: ViewPoint; moved: boolean; gesture: Gesture } | null = null
    private pinch: Span | null = null

    /** When a pen was last seen on or over the map, and whether it is down: a hand resting beside it is not a touch. */
    private penSeen = -Infinity
    private penDown = false

    /** A click that ends a drag begun on a link or a button is not that control's click: it is swallowed once. */
    private swallowClick = false

    /** The mouse's last move with nothing pressed, read once a frame. */
    private hoverAt: PointerEvent | null = null

    private hold: ReturnType<typeof setTimeout> | undefined

    constructor(
        private readonly page: Pick<MapPage, 'locked'>,
        private readonly canvas: PointerCanvas,
        private readonly pen: Pick<PenTools, 'tool'>,
        private readonly gestures: Pick<MapGestures, 'start' | 'overLine' | 'hover' | 'leave'>,
        private readonly menus: Pick<MapMenus, 'open'>,
        private readonly shown: PointerShown = { panning: false, overLine: false },
    ) {}

    /** Whether a drag of the canvas is panning the map. */
    get panning(): boolean {
        return this.shown.panning
    }

    set panning(value: boolean) {
        this.shown.panning = value
    }

    /** Whether a mouse with the pointer in hand is over a Pen Line, which a press would pick: read once a frame. */
    get overLine(): boolean {
        return this.shown.overLine
    }

    /** How many pointers the map counts as down. */
    get fingers(): number {
        return this.pointers.size
    }

    /**
     * Whether a press on a control of a Node's own (a link, a file's name or its buttons) can still carry
     * the Node: with the pointer in hand, a drag from it moves the Node, and a press alone is the
     * control's own click. A person who drags a file's name means the Node, never a second copy of the file.
     */
    private carriesNode(target: Element): boolean {
        return this.pen.tool === 'select' && target.closest('[data-node]') !== null && target.closest(NEVER_CARRIES) === null
    }

    /** Whether a press is on a control of the map's own, which takes the press itself. */
    private onOwn(target: Element): boolean {
        return target.closest(OWN_PRESS) !== null && !this.carriesNode(target)
    }

    /** Whether the map leaves a press alone altogether: a mouse's other buttons, a mouse or a pen on a control of the map's own, or a hand resting beside the pen. */
    private ignores(event: PointerEvent, target: Element): boolean {
        if (event.pointerType === 'mouse' && event.button !== 0) return true
        if (event.pointerType !== 'touch') return this.onOwn(target)
        return this.penDown || event.timeStamp - this.penSeen < PALM_MS
    }

    /** The two fingers that pinch, when two are down: the first two to have come. */
    private pinching(): [ViewPoint, ViewPoint] | null {
        const fingers = [...this.touches].map((id) => this.pointers.get(id)!)
        return fingers.length >= 2 ? [fingers[0], fingers[1]] : null
    }

    private spanOf([a, b]: [ViewPoint, ViewPoint]): Span {
        return { distance: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    }

    /**
     * A first finger has come down, so no other finger is on the screen: one the map still counts lifted
     * without the map hearing of it, and is let go with whatever it had in hand.
     */
    private dropLostFingers(): void {
        if (this.touches.size === 0) return
        if (this.press && this.touches.has(this.press.id)) {
            this.press.gesture.cancel?.()
            this.endPress()
        }
        for (const id of this.touches) this.pointers.delete(id)
        this.touches.clear()
        this.pinch = null
        this.endHold()
    }

    readonly onClickCapture = (event: MouseEvent): void => {
        if (!this.swallowClick) return
        this.swallowClick = false
        event.preventDefault()
        event.stopPropagation()
    }

    /** Nothing on the map is dragged the browser's way: a picture or a link dragged out of a Node and dropped back was stored as a second file. */
    readonly onDragStart = (event: DragEvent): void => {
        if (!(event.target as Element).closest('.mm-editor')) event.preventDefault()
    }

    /**
     * A press on its way down to what it is on. A finger on a control that stops its press there
     * ({@link KEEPS_PRESS}) is counted now: the map would not hear it on the way up, and a second
     * finger would then pan the map with one finger while the first went on with its drag.
     */
    readonly onDownKept = (event: PointerEvent): void => {
        if (event.pointerType === 'touch' && (event.target as Element).closest(KEEPS_PRESS) !== null) this.onDown(event)
    }

    readonly onDown = (event: PointerEvent): void => {
        const target = event.target as Element
        if (this.ignores(event, target)) return
        if (event.pointerType === 'pen') this.penDown = true
        const at = this.canvas.local(event)
        this.pointers.set(event.pointerId, at)
        if (event.pointerType === 'touch' && this.fingerDown(event, target)) return
        const gesture = this.gestures.start(event, target)
        this.press = { id: event.pointerId, from: at, moved: gesture.immediate === true, gesture }
        if (!gesture.immediate) this.startHold(event, target)
        // A gesture that starts with the press holds the pointer from then, as a drag does once it moves.
        if (gesture.immediate && event.isTrusted) this.canvas.surface!.setPointerCapture(event.pointerId)
    }

    /**
     * A finger came down, and is already among the pointers. Whether that is all it does: it made a
     * pinch with the finger before it, or joined one, or it is alone on a control of the map's own.
     */
    private fingerDown(event: PointerEvent, target: Element): boolean {
        // The first finger down: none the map still counts is on the screen. This one is not yet among them.
        if (event.isPrimary) this.dropLostFingers()
        this.touches.add(event.pointerId)
        const pair = this.pinching()
        // One finger on a control of the map's own is that control's press. It counts only towards a pinch.
        if (!pair) return this.onOwn(target)
        // A second finger makes a pinch of the first one's press. A third changes nothing.
        if (this.touches.size > 2) return true
        this.pinch = this.spanOf(pair)
        this.endHold()
        this.press?.gesture.cancel?.()
        this.endPress()
        return true
    }

    /** A mouse, or a pen held over the map, moved with nothing pressed: what it is over is read once a frame. */
    private hover(event: PointerEvent): void {
        if (event.pointerType === 'touch') return
        const waiting = this.hoverAt !== null
        this.hoverAt = event
        if (waiting) return
        requestAnimationFrame(() => {
            const at = this.hoverAt
            this.hoverAt = null
            if (!at || !this.canvas.surface || this.press) return
            if (at.pointerType === 'mouse') this.shown.overLine = this.gestures.overLine(at)
            this.gestures.hover(at)
        })
    }

    /** The pointer left the map: nothing on it is pointed at. */
    readonly onLeave = (): void => {
        this.hoverAt = null
        this.gestures.leave()
    }

    readonly onMove = (event: PointerEvent): void => {
        if (event.pointerType === 'pen') this.penSeen = event.timeStamp
        if (!this.pointers.has(event.pointerId)) return this.hover(event)
        const at = this.canvas.local(event)
        this.pointers.set(event.pointerId, at)
        const pair = this.pinch && this.pinching()
        if (pair) return this.pinchTo(this.pinch!, pair)
        const press = this.press
        if (!press || press.id !== event.pointerId) return
        if (!press.moved) {
            if (Math.hypot(at.x - press.from.x, at.y - press.from.y) < SLOP) return
            press.moved = true
            this.endHold()
            // A real pointer is captured once it drags, so the drag goes on outside the map and a plain
            // press still reaches a link or a tick box as a click. A made-up event (a random UI run's
            // drag) has no pointer to capture, and capturing it would throw.
            if (event.isTrusted) this.canvas.surface!.setPointerCapture(event.pointerId)
        }
        press.gesture.move(at, event)
    }

    readonly onUp = (event: PointerEvent): void => {
        if (event.pointerType === 'pen') {
            this.penDown = false
            this.penSeen = event.timeStamp
        }
        this.letGo(event.pointerId)
        if (!this.press || this.press.id !== event.pointerId) return
        const { gesture, moved } = this.press
        this.press = null
        if (event.type === 'pointercancel') gesture.cancel?.()
        else gesture.up(moved, event)
        // The click the browser sends after a drag would press the link or the button the drag began on.
        if (moved && event.type !== 'pointercancel' && event.pointerType === 'mouse') {
            this.swallowClick = true
            setTimeout(() => (this.swallowClick = false), 0)
        }
        this.endPress()
    }

    /** The pointer `id` is no longer down. The fingers left go on from where they are: the span of another pair is not this pair's. */
    private letGo(id: number): void {
        this.pointers.delete(id)
        this.touches.delete(id)
        this.endHold()
        const pair = this.pinch && this.pinching()
        this.pinch = pair ? this.spanOf(pair) : null
    }

    /**
     * A release heard by the window. One the map already heard on its way there is not held any more, and
     * changes nothing. One that never came through the map (the element under the finger was taken out of
     * the page, so the release went to the document) ends what the pointer had in hand.
     */
    readonly onReleaseElsewhere = (event: PointerEvent): void => {
        if (this.pointers.has(event.pointerId)) this.onUp(event)
    }

    /** Whatever a press had in hand is let go, with nothing written. */
    private endPress(): void {
        this.press = null
        this.canvas.drag = null
        this.shown.panning = false
    }

    /** The press in hand is given up, as Escape asks: what it carried goes back where it was. */
    cancel(): void {
        if (!this.press) return
        this.press.gesture.cancel?.()
        this.forget()
        this.endPress()
    }

    /** Every pointer is let go of. */
    private forget(): void {
        this.pointers.clear()
        this.touches.clear()
        this.pinch = null
    }

    /** Two fingers: the map follows their middle, and zooms as they spread or close. */
    private pinchTo(from: Span, pair: [ViewPoint, ViewPoint]): void {
        const to = this.spanOf(pair)
        // Fingers that touch are no distance apart: a zoom from there would be without bound.
        const factor = from.distance > 0 ? to.distance / from.distance : 1
        this.canvas.camera = zoomAbout(panBy(this.canvas.camera, to.x - from.x, to.y - from.y), to.x, to.y, factor)
        this.pinch = to.distance > 0 ? to : { ...to, distance: from.distance }
    }

    private endHold(): void {
        clearTimeout(this.hold)
        this.hold = undefined
    }

    private startHold(event: PointerEvent, target: Element): void {
        this.endHold()
        if (event.pointerType !== 'touch' || this.page.locked || target.closest(OWN_MENU)) return
        const [at, x, y] = [this.canvas.local(event), event.clientX, event.clientY]
        this.hold = setTimeout(() => {
            this.hold = undefined
            if (!this.press || this.press.moved || this.pointers.size !== 1) return
            this.press.gesture.cancel?.()
            this.forget()
            this.endPress()
            this.menus.open(target, at, x, y)
        }, HOLD_MS)
    }

    /** The View is closed: no menu waits on a finger held still. */
    destroy(): void {
        this.endHold()
    }
}
