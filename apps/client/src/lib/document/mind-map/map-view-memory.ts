/**
 * Where a person left a [[Mind Map]]: the zoom, and the point of the map in the middle of the View.
 * Kept on this device beside the map's folds (`map-folds.svelte.ts`), under the graph and the page's
 * name (`map-device-memory.ts`): it is no part of the page, and is never synced. A map opens there the next time, and at 100% the first
 * time: whole when it fits the View at that size, else about its centre [[Node]].
 *
 * The middle of the View is kept, not the View's corner, so a map left in a wide Pane opens about the
 * same Nodes in a narrow one. Each View of a map writes what its own person left: with two Views of
 * one map open, the one panned or zoomed last is what the next opening shows.
 */

import { MAX_ZOOM, MIN_ZOOM } from './camera'

/** The zoom, and the map point in the middle of the View. */
export interface KeptView {
    x: number
    y: number
    zoom: number
}

/** The part of `Storage` the memory uses. */
export type ViewStorage = Pick<Storage, 'getItem' | 'setItem'>

/** How long after the last pan or zoom the view is written: a drag moves the camera every frame. */
const SAVE_DELAY_MS = 400

/** `raw` as a kept view, or null when it is none: a text that is no JSON, a number missing or out of range. */
export function parseKeptView(raw: string | null): KeptView | null {
    if (raw === null) return null
    try {
        const { x, y, zoom } = JSON.parse(raw) as Partial<KeptView>
        if (typeof x !== 'number' || typeof y !== 'number' || typeof zoom !== 'number') return null
        if (!Number.isFinite(x) || !Number.isFinite(y) || !(zoom >= MIN_ZOOM && zoom <= MAX_ZOOM)) return null
        return { x, y, zoom }
    } catch {
        return null
    }
}

/** The device's storage, or null where the browser gives none (a private window, a sandboxed frame). */
function deviceStorage(): ViewStorage | null {
    try {
        return globalThis.localStorage ?? null
    } catch {
        return null
    }
}

export class MapViewMemory {
    private pending: KeptView | null = null
    private timer: ReturnType<typeof setTimeout> | null = null
    /** The view the map was left at when this View opened, or null the first time. */
    readonly kept: KeptView | null

    /** `key` is the entry the view is kept under (`mapViewKey`), or null for a map that keeps none. */
    constructor(
        private readonly key: string | null,
        private readonly storage: ViewStorage | null = deviceStorage(),
        private readonly delay = SAVE_DELAY_MS,
    ) {
        this.kept = this.read()
    }

    private read(): KeptView | null {
        if (this.key === null) return null
        try {
            return parseKeptView(this.storage?.getItem(this.key) ?? null)
        } catch {
            return null
        }
    }

    /** The view as the person has it now, written once it has stood still for a moment. */
    keep(view: KeptView): void {
        this.pending = view
        if (this.timer !== null) clearTimeout(this.timer)
        this.timer = setTimeout(() => this.flush(), this.delay)
    }

    /** What is waiting written now: the View is closing. */
    flush(): void {
        if (this.timer !== null) clearTimeout(this.timer)
        this.timer = null
        const view = this.pending
        this.pending = null
        if (!view || this.key === null) return
        try {
            this.storage?.setItem(this.key, JSON.stringify({ x: Math.round(view.x * 10) / 10, y: Math.round(view.y * 10) / 10, zoom: Math.round(view.zoom * 1000) / 1000 }))
        } catch {
            // Private browsing, or the storage is full: the view holds for this visit.
        }
    }
}
