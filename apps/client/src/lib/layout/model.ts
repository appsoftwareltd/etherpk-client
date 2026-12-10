/**
 * The shared, viewport-independent Layout state model and pure helpers over it.
 *
 * Both presenters (desktop dockview adapter, mobile single-active-View) read
 * this same model. The helpers here are side-effect-free queries and small
 * structural mutators used by the {@link LayoutController}; they never touch the
 * DOM or any engine.
 */

import type { LayoutModel, PaneModel, Region, RegionModel, ViewInstance } from './types'
import { viewKey } from './view-ref'

/** The three named regions, in a stable order. */
export const REGIONS: readonly Region[] = ['left-sidebar', 'main', 'right-sidebar']

/** Sidebar regions, which alone carry a meaningful `collapsed` flag. */
export const SIDEBAR_REGIONS: readonly Region[] = ['left-sidebar', 'right-sidebar']

function emptyRegion(): RegionModel {
    return { panes: [], collapsed: false }
}

/** A fresh model with all three regions present and empty. */
export function createEmptyModel(): LayoutModel {
    return {
        regions: {
            'left-sidebar': emptyRegion(),
            main: emptyRegion(),
            'right-sidebar': emptyRegion(),
        },
        activePanelId: null,
    }
}

/** A structural deep clone — safe because the model is plain JSON-able data. */
export function cloneModel(model: LayoutModel): LayoutModel {
    return structuredClone(model)
}

/** The result of locating a View instance within the model. */
export interface InstanceLocation {
    region: Region
    pane: PaneModel
    instance: ViewInstance
}

/** Find an instance by its panel id, returning where it lives. */
export function locatePanel(model: LayoutModel, panelId: string): InstanceLocation | undefined {
    for (const region of REGIONS) {
        for (const pane of model.regions[region].panes) {
            const instance = pane.views.find((v) => v.panelId === panelId)
            if (instance) return { region, pane, instance }
        }
    }
    return undefined
}

/**
 * Find the *canonical* (singleton) instance of a View by its {@link viewKey}.
 * `forceNew` copies carry synthetic panel ids, so they are deliberately not
 * matched here — only the one instance whose panel id equals the key is.
 */
export function locateCanonical(model: LayoutModel, key: string): InstanceLocation | undefined {
    return locatePanel(model, key)
}

/** Whether the canonical instance for a view key is currently open. */
export function hasCanonical(model: LayoutModel, key: string): boolean {
    return locateCanonical(model, key) !== undefined
}

/** The region's active pane (the one new reveal/tab opens land in), if any. */
export function activePaneOf(model: LayoutModel, region: Region): PaneModel | undefined {
    const { panes, activePaneId } = model.regions[region]
    if (panes.length === 0) return undefined
    // Whichever holds the model's active panel; else the pane last worked in here, which is
    // what counts while focus sits in a Sidebar (a document being opened from Favourites);
    // else the first.
    return (
        panes.find((p) => p.activePanelId === model.activePanelId) ??
        panes.find((p) => p.id === activePaneId) ??
        panes[0]
    )
}

/** Put `panelId` in front of `pane` and rank it as the tab most recently there (ADR 0150). */
export function bringToFront(pane: PaneModel, panelId: string): void {
    pane.activePanelId = panelId
    pane.recent = [panelId, ...(pane.recent ?? []).filter((id) => id !== panelId)]
}

/**
 * The tab to bring forward once `pane`'s front tab `gone` has left it (ADR 0150): the one most
 * recently in front of the Pane that is still in it, else the gone tab's neighbour as the strip
 * stood with it (`before`), right then left, else none. A Pane's order drops a tab that leaves it,
 * so what is left of it is the Pane's own history.
 */
export function nextFront(pane: PaneModel, gone: string, before: readonly string[]): string | null {
    const open = new Set(pane.views.map((v) => v.panelId))
    const recent = (pane.recent ?? []).find((id) => id !== gone && open.has(id))
    if (recent) return recent
    const at = before.indexOf(gone)
    if (at < 0) return pane.views[0]?.panelId ?? null
    return before.slice(at + 1).find((id) => open.has(id)) ?? before.slice(0, at).reverse().find((id) => open.has(id)) ?? null
}

/**
 * Remove an instance by panel id, dropping its pane if that empties it. Named
 * regions themselves are never removed — they are persistent drop targets that
 * survive their last pane closing. Returns true if anything was removed.
 *
 * A Pane's front tab closing brings forward the tab most recently in front of it (`nextFront`,
 * ADR 0150). When the closed tab had the keyboard, the keyboard goes to that tab, in the same
 * Pane, and to wherever focus sensibly lands only once the Pane is gone.
 */
export function removePanel(model: LayoutModel, panelId: string): boolean {
    const location = locatePanel(model, panelId)
    if (!location) return false

    const { region, pane } = location
    const before = pane.views.map((v) => v.panelId)
    pane.views = pane.views.filter((v) => v.panelId !== panelId)
    if (pane.recent) pane.recent = pane.recent.filter((id) => id !== panelId)

    if (pane.activePanelId === panelId) {
        const next = nextFront(pane, panelId, before)
        if (next) bringToFront(pane, next)
        else pane.activePanelId = null
    }
    if (pane.views.length === 0) {
        const regionModel = model.regions[region]
        regionModel.panes = regionModel.panes.filter((p) => p.id !== pane.id)
        if (regionModel.activePaneId === pane.id) delete regionModel.activePaneId
    }
    if (model.activePanelId === panelId) {
        model.activePanelId = pane.views.length > 0 ? pane.activePanelId : remainingFocusTarget(model)
    }
    forgetClosedUses(model)
    return true
}

/**
 * Move an open instance into `to`, a Pane already in one of the model's regions (a new, empty
 * one included), in front there: the end of the strip, or for a pinned View the end of the
 * pinned block. It leaves its Pane as a close would - the Pane brings forward its own previous
 * front tab (ADR 0150) and goes if it is left empty - but the instance itself carries on, pin
 * and all. The active View stays the active View: the one that moved, when it was the active
 * one, and otherwise whichever was. Returns the index it was seated at, or `null` when it is not
 * open or is in `to` already.
 */
export function moveInstance(model: LayoutModel, panelId: string, to: PaneModel): number | null {
    const from = locatePanel(model, panelId)
    if (!from || from.pane === to) return null
    const wasActive = model.activePanelId === panelId
    removePanel(model, panelId)
    const seat = from.instance.pinned ? pinnedCount(to) : to.views.length
    to.views.splice(seat, 0, from.instance)
    if (wasActive) activatePanel(model, panelId)
    else bringToFront(to, panelId)
    return seat
}

/**
 * Seat an open instance at `index` of a Sidebar region's Pane, from wherever it is (ADR 0198). A
 * Sidebar is one Pane, made here when the region has none. The Pane keeps the tab it had in front,
 * and takes the arrival as its front tab only when it had none. The instance leaves its own Pane
 * as a close would. The active View stays the active View. Returns the index it was seated at, or
 * `null` when it is not open or is there already.
 */
export function seatInstance(model: LayoutModel, panelId: string, region: Region, index: number, newPaneId: () => string): number | null {
    const from = locatePanel(model, panelId)
    if (!from) return null
    const regionModel = model.regions[region]
    const existing = regionModel.panes[0]
    if (existing && from.pane === existing) {
        const at = existing.views.indexOf(from.instance)
        const seat = Math.max(0, Math.min(index, existing.views.length - 1))
        if (seat === at) return null
        existing.views.splice(at, 1)
        existing.views.splice(seat, 0, from.instance)
        return seat
    }
    const wasActive = model.activePanelId === panelId
    removePanel(model, panelId)
    // Read again: the region's only Pane may have been the one the instance left, and gone with it.
    let to = regionModel.panes[0]
    if (!to) {
        to = { id: newPaneId(), views: [], activePanelId: null }
        regionModel.panes.push(to)
    }
    const seat = Math.max(0, Math.min(index, to.views.length))
    to.views.splice(seat, 0, from.instance)
    if (to.activePanelId === null) bringToFront(to, panelId)
    if (wasActive) activatePanel(model, panelId)
    return seat
}

/**
 * Put `instance` in the place of the open View `panelId`: the same Pane and seat, the old one's
 * pin, its place in front of the Pane and as the active View, and its place in the Pane's history
 * of front tabs and the tab limit's order of use. Returns where it went, or `null` when `panelId`
 * is not open.
 */
export function replaceInstance(model: LayoutModel, panelId: string, instance: ViewInstance): (InstanceLocation & { seat: number }) | null {
    const location = locatePanel(model, panelId)
    if (!location) return null
    const { pane } = location
    const seat = pane.views.indexOf(location.instance)
    const swap = (id: string) => (id === panelId ? instance.panelId : id)
    if (location.instance.pinned) instance.pinned = true
    else delete instance.pinned
    pane.views.splice(seat, 1, instance)
    if (pane.activePanelId === panelId) pane.activePanelId = instance.panelId
    if (pane.recent) pane.recent = pane.recent.map(swap)
    if (model.activePanelId === panelId) model.activePanelId = instance.panelId
    if (model.used) model.used = model.used.map(swap)
    return { region: location.region, pane, instance, seat }
}

/** Pick a sensible new global focus after the active panel was removed. */
export function remainingFocusTarget(model: LayoutModel): string | null {
    const main = activePaneOf(model, 'main')
    if (main?.activePanelId) return main.activePanelId
    for (const region of REGIONS) {
        const pane = activePaneOf(model, region)
        if (pane?.activePanelId) return pane.activePanelId
    }
    return null
}

/** How many of a Pane's Views are pinned. Pinned Views always hold the front of the Pane. */
export function pinnedCount(pane: PaneModel): number {
    return pane.views.filter((v) => v.pinned).length
}

/**
 * Set a View's pinned flag and re-seat it so the pinned Views hold the front of their Pane, in
 * the order they were pinned - a browser's rule, and for the same reason: the tabs you keep
 * belong where the eye starts, and where "close the others" cannot reach.
 *
 * A newly pinned View joins the END of the pinned block, so earlier pins keep their places; an
 * unpinned one falls to the front of what is left, which is exactly where the block it just
 * left ends. Returns the View's new index in its Pane, or `null` when nothing changed - the
 * panel is not open, or was already in the requested state - so a caller knows whether there
 * is anything to reflect or persist.
 */
export function setPinned(model: LayoutModel, panelId: string, pinned: boolean): number | null {
    const location = locatePanel(model, panelId)
    if (!location) return null
    const { pane, instance } = location
    if ((instance.pinned ?? false) === pinned) return null

    // Absent rather than false when unpinned, so the persisted shape stays as it was before
    // pinning existed for every tab that has never been pinned.
    if (pinned) instance.pinned = true
    else delete instance.pinned

    pane.views.splice(pane.views.indexOf(instance), 1)
    const to = pinnedCount(pane)
    pane.views.splice(to, 0, instance)
    return to
}

/**
 * Record that a View was just used: opened, or made the active View. It goes to the front of the
 * model's `used` order, which the tab limit reads to close the tabs used longest ago
 * (`tab-limit.ts`).
 */
export function noteUsed(model: LayoutModel, panelId: string): void {
    model.used = [panelId, ...(model.used ?? []).filter((id) => id !== panelId)]
    forgetClosedUses(model)
}

/**
 * Drop from the `used` order every View that is no longer open, so the order names open Views
 * only: a closed tab is not kept in a saved Layout, and the order never outgrows it.
 */
export function forgetClosedUses(model: LayoutModel): void {
    if (!model.used) return
    const open = new Set(REGIONS.flatMap((region) => model.regions[region].panes.flatMap((pane) => pane.views.map((v) => v.panelId))))
    model.used = model.used.filter((id) => open.has(id))
}

/**
 * Mark a panel active within its pane, its pane as the one its region was last worked in, and
 * itself as the global active panel.
 */
export function activatePanel(model: LayoutModel, panelId: string): void {
    const location = locatePanel(model, panelId)
    if (!location) return
    bringToFront(location.pane, panelId)
    noteUsed(model, panelId)
    model.regions[location.region].activePaneId = location.pane.id
    model.activePanelId = panelId
}

/** Build a singleton {@link ViewInstance} whose panel id is its view key. */
export function singletonInstance(view: ViewInstance['view']): ViewInstance {
    return { panelId: viewKey(view), view }
}
