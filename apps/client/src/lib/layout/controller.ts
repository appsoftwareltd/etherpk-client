/**
 * The {@link LayoutController} — the single programmable surface every other
 * part of the app depends on. It owns the {@link LayoutModel} (the canonical,
 * engine-agnostic truth), applies the identity / region / open-mode rules, and
 * reflects each mutation onto a {@link LayoutRenderer}. It never imports
 * dockview or touches the DOM: that is entirely the renderer's job, which is
 * why the controller is unit-testable against a stub renderer.
 */

import {
    REGIONS,
    SIDEBAR_REGIONS,
    activatePanel,
    activePaneOf,
    bringToFront,
    cloneModel,
    createEmptyModel,
    forgetClosedUses,
    locateCanonical,
    locatePanel,
    moveInstance,
    nextFront,
    noteUsed,
    remainingFocusTarget,
    removePanel,
    replaceInstance,
    seatInstance,
    setPinned,
} from './model'
import { paneBelow, paneToTheRight } from './pane-neighbour'
import { LAYOUT_VERSION, defaultLayout } from './serialization'
import { tabsOverLimit } from './tab-limit'
import type {
    LayoutController,
    LayoutModel,
    LayoutRenderer,
    OpenMode,
    OpenViewOptions,
    OpenedBeside,
    PaneHandle,
    PaneModel,
    PaneSide,
    Region,
    SerializedLayout,
    SidebarSide,
    ViewInstance,
    ViewPlacement,
    ViewRef,
    ViewRegistry,
} from './types'
import { viewKey } from './view-ref'

export interface LayoutControllerOptions {
    /** The presenter that reflects model mutations (dockview, mobile, or a stub). */
    renderer: LayoutRenderer
    /** Resolves a kind's natural region and (later) its component. Optional. */
    registry?: ViewRegistry
    /** Produces the first-run / fallback Layout. Defaults to {@link defaultLayout}. */
    defaultLayoutFactory?: () => SerializedLayout
    /**
     * Called whenever a sidebar's collapsed state changes, so the controller can
     * mirror it into the chrome settings cookie. The controller — never the
     * settings module — is the source of truth (see the design's
     * "Sidebar-collapse source of truth" contract).
     */
    onSidebarToggle?: (side: SidebarSide, collapsed: boolean) => void
    /**
     * Called after any controller-driven mutation that changes persistent Layout
     * state (open / close / focus / sidebar toggle), so the app can persist it.
     * Renderer-driven changes (a dockview drag or resize) do not pass through the
     * controller — the renderer signals those separately (see the dockview
     * renderer's `onGeometryChange`). Not fired during {@link LayoutController.restore}.
     */
    onChange?: () => void
    /**
     * Called with each View opened or brought forward through {@link LayoutController.openView}:
     * how usage statistics count which Views are used. Not called by `restore`, nor for a tab the
     * person selects in the renderer. What it throws is ignored.
     */
    onViewOpened?: (view: ViewRef) => void
    /**
     * The region a View of a kind opens into, ahead of the registry's natural region: where the
     * person's [[Sidebar Arrangement]] puts a Sidebar View (ADR 0199). Undefined leaves the kind to
     * the registry.
     */
    regionFor?: (kind: string) => Region | undefined
    /**
     * The person's tab limit (`tab-limit.ts`): how many tabs the editor Panes hold before a new one
     * closes the tabs used longest ago, or null when they have turned the limit off. Asked each
     * time a tab opens, so a change to the setting applies from the next open. Absent, there is no
     * limit.
     */
    tabLimit?: () => number | null
}

const REGION_FOR_SIDE: Record<SidebarSide, Region> = {
    left: 'left-sidebar',
    right: 'right-sidebar',
}

export function createLayoutController(options: LayoutControllerOptions): LayoutController {
    const { renderer, registry, onSidebarToggle, onChange, onViewOpened } = options
    const makeDefault = options.defaultLayoutFactory ?? (() => defaultLayout())

    // Canonical state. Starts empty; the app calls restore() to populate it.
    let model: LayoutModel = createEmptyModel()
    // True while restore() rebuilds the layout — so renderer-driven panel removals
    // (teardown clears every panel) are not mistaken for user tab closes.
    let restoring = false
    // Monotonic counters keep generated ids deterministic (no Math.random).
    let copyCounter = 0
    let paneCounter = 0
    // Renderer pane id → model pane id, for a renderer that reports its own arrangement. Kept
    // so a pane keeps its model id for as long as the renderer keeps showing it, whatever tabs
    // move through it; entries for panes the renderer stops reporting are dropped.
    let paneIdFor = new Map<string, string>()

    /**
     * A panel id for a `forceNew` copy that no open View has. The counter starts again with each
     * controller, while a restored Layout brings the copies an earlier one numbered, so an id
     * already in the model is passed over: the renderer refuses a second panel under one id.
     */
    function nextCopyId(key: string): string {
        let id: string
        do {
            copyCounter += 1
            id = `${key}::${copyCounter}`
        } while (locatePanel(model, id))
        return id
    }

    function nextPaneId(): string {
        paneCounter += 1
        return `pane-${paneCounter}`
    }

    function resolveRegion(view: ViewRef, opts: OpenViewOptions): Region {
        return opts.region ?? options.regionFor?.(view.kind) ?? registry?.naturalRegion(view.kind) ?? 'main'
    }

    /**
     * Bring the model into line with what the renderer is actually showing.
     *
     * On desktop the user rearranges tabs directly - a drag within a strip, a drag into another
     * group, a drag to an edge that makes a new group - and none of it passes through here. So
     * before anything reads the model (the tab menu deciding what "to the right" means, pinning
     * working out a seat, a save), the renderer's arrangement wins: each reported pane becomes
     * a model pane holding the same View instances (the `pinned` flag rides with the instance),
     * in the renderer's order, with the renderer's front tab. A View the renderer no longer
     * holds is dropped, exactly as a native close would drop it. A no-op for a renderer with no
     * arrangement of its own, and during restore, when the renderer is mid-build.
     *
     * The front tab is the model's, not the renderer's (ADR 0150). A Pane keeps its front tab while
     * it is still there; one whose front tab left it (closed, or dragged away) brings forward its
     * own previous tab (`nextFront`); a tab the renderer put in front that is new to the Pane (one
     * just dragged in) is its front and its most recent; and a new Pane takes what the renderer
     * shows. Returns the front tabs the renderer is not showing, which `frontsPutRight` brings
     * forward: the renderer chose a tab of its own after a removal or a drag it made itself.
     */
    function reconcile(): string[] {
        if (restoring || !renderer.panes) return []
        const rendered = renderer.panes()

        const instances = new Map<string, ViewInstance>()
        const previous: PaneModel[] = []
        for (const region of REGIONS) {
            for (const pane of model.regions[region].panes) {
                previous.push(pane)
                for (const instance of pane.views) instances.set(instance.panelId, instance)
            }
        }

        const claimed = new Set<string>()
        const nextIdFor = new Map<string, string>()
        const panesByRegion: Record<Region, PaneModel[]> = { 'left-sidebar': [], main: [], 'right-sidebar': [] }
        const notShown: string[] = []

        for (const shown of rendered) {
            const views = shown.panelIds.map((id) => instances.get(id)).filter((v): v is ViewInstance => !!v)
            if (views.length === 0) continue
            // Keep the id this renderer pane already maps to; otherwise adopt the model pane it
            // shares the most tabs with (the pane the tab was dragged out of keeps its identity
            // for the tabs that stayed); otherwise it is a genuinely new pane.
            let id = paneIdFor.get(shown.id)
            if (id === undefined || claimed.has(id)) {
                const best = previous
                    .filter((p) => !claimed.has(p.id))
                    .map((p) => ({ p, overlap: p.views.filter((v) => views.includes(v)).length }))
                    .sort((a, b) => b.overlap - a.overlap)[0]
                id = best && best.overlap > 0 ? best.p.id : nextPaneId()
            }
            claimed.add(id)
            nextIdFor.set(shown.id, id)
            const was = previous.find((p) => p.id === id)
            const has = (panelId: string | null | undefined): panelId is string => !!panelId && views.some((v) => v.panelId === panelId)
            const pane: PaneModel = { id, views, activePanelId: null }
            const recent = (was?.recent ?? []).filter(has)
            if (recent.length > 0) pane.recent = recent
            const shownFront = has(shown.activePanelId) ? shown.activePanelId : null
            const draggedIn = shownFront !== null && was !== undefined && !was.views.some((v) => v.panelId === shownFront)
            if (draggedIn) bringToFront(pane, shownFront)
            else if (was && has(was.activePanelId)) pane.activePanelId = was.activePanelId
            else if (was && was.activePanelId) {
                const next = nextFront(pane, was.activePanelId, was.views.map((v) => v.panelId))
                bringToFront(pane, next ?? shownFront ?? views[0].panelId)
            } else bringToFront(pane, shownFront ?? views[0].panelId)
            if (pane.activePanelId !== shownFront) notShown.push(pane.activePanelId!)
            panesByRegion[shown.region].push(pane)
        }

        paneIdFor = nextIdFor
        for (const region of REGIONS) {
            const regionModel = model.regions[region]
            regionModel.panes = panesByRegion[region]
            // The pane last worked in survives as long as it is still here; a pane id can
            // move region only by every one of its tabs being dragged elsewhere.
            if (regionModel.activePaneId && !regionModel.panes.some((p) => p.id === regionModel.activePaneId)) {
                delete regionModel.activePaneId
            }
        }
        if (model.activePanelId && !locatePanel(model, model.activePanelId)) {
            model.activePanelId = remainingFocusTarget(model)
        }
        // A View the renderer let go of is no longer one that was used.
        forgetClosedUses(model)
        return notShown
    }

    /**
     * Reconcile, and bring forward in the renderer each front tab it is not showing, without
     * moving the keyboard (`frontInPane`). True when there was any.
     */
    function frontsPutRight(): boolean {
        const fronts = reconcile()
        for (const panelId of fronts) renderer.frontInPane?.(panelId)
        return fronts.length > 0
    }

    function handleFor(instance: ViewInstance): PaneHandle {
        return {
            panelId: instance.panelId,
            view: instance.view,
            get region() {
                return locatePanel(model, instance.panelId)?.region ?? 'main'
            },
            focus: () => focusPanel(instance.panelId),
            close: () => closePanel(instance.panelId),
        }
    }

    /**
     * Add an instance to the model under the given mode and tell the renderer. `background` puts
     * it in front of its Pane without making it the active View (`ViewPlacement.background`).
     */
    function placeInstance(
        instance: ViewInstance,
        region: Region,
        mode: OpenMode,
        activate: boolean,
        targetPaneId?: string,
        background = false,
    ): void {
        const regionModel = model.regions[region]
        const isSplit = mode.startsWith('split-')
        let placement: ViewPlacement

        if (isSplit) {
            // Off the Pane named, when it is in this region, else the region's active one.
            const from = (targetPaneId && regionModel.panes.find((p) => p.id === targetPaneId)) || activePaneOf(model, region)
            const pane: PaneModel = { id: nextPaneId(), views: [instance], activePanelId: instance.panelId, recent: [instance.panelId] }
            const insertAt = from ? regionModel.panes.indexOf(from) + 1 : regionModel.panes.length
            regionModel.panes.splice(insertAt, 0, pane)
            if (activate) regionModel.activePaneId = pane.id
            const fromPanelId = from ? (from.activePanelId ?? from.views[0]?.panelId) : undefined
            placement = {
                region,
                paneId: pane.id,
                mode,
                fromPaneId: from?.id,
                ...(fromPanelId ? { fromPanelId } : {}),
                ...(background ? { background } : {}),
            }
        } else {
            let pane =
                (targetPaneId && regionModel.panes.find((p) => p.id === targetPaneId)) ||
                activePaneOf(model, region)
            if (!pane) {
                pane = { id: nextPaneId(), views: [], activePanelId: null }
                regionModel.panes.push(pane)
            }
            // Name a tab already in the pane, so a renderer with its own groups can find it.
            const sibling = pane.views[0]?.panelId
            pane.views.push(instance)
            // A pane must always have an active tab; only steal it on activate. The renderer is
            // told what was decided here, not what was asked: a background open into a pane
            // that had nothing in front still fronts this one.
            if (activate || background || pane.activePanelId === null) bringToFront(pane, instance.panelId)
            const fronted = pane.activePanelId === instance.panelId
            if (activate) regionModel.activePaneId = pane.id
            placement = {
                region,
                paneId: pane.id,
                mode,
                ...(sibling ? { siblingPanelId: sibling } : {}),
                activate: fronted,
                ...(background ? { background } : {}),
            }
        }

        renderer.addView(instance, placement)
        if (activate) {
            model.activePanelId = instance.panelId
            renderer.focusView(instance.panelId)
        }
        // Opening a View is using it, whether or not it took the keyboard.
        noteUsed(model, instance.panelId)
        closeTabsOverLimit(region, instance.panelId)
        onChange?.()
    }

    /**
     * Apply the person's tab limit after `opened` joined `region`: nothing for a Sidebar, whose
     * tabs the limit neither counts nor closes. In the editor Panes, close the tabs used
     * longest ago, down to the limit (`tab-limit.ts`). Nothing is said: the limit closes tabs on
     * every open past it, and a notice for each was noise. The tab just opened is spared, and so
     * is one whose View guards its close: it holds work a close would lose, and the guard is not
     * asked, since asking shows the View's own prompt for a close the person did not ask for.
     * Nothing is closed while a Layout is being restored: a saved Layout over the limit opens as
     * it was saved.
     */
    function closeTabsOverLimit(region: Region, opened: string): void {
        if (region !== 'main' || restoring) return
        const limit = options.tabLimit?.() ?? null
        if (limit === null) return
        for (const panelId of tabsOverLimit(model, limit, (id) => id === opened || closeGuards.has(id))) {
            if (locatePanel(model, panelId)) removeFromLayout(panelId)
        }
    }

    function focusPanel(panelId: string): void {
        activatePanel(model, panelId)
        renderer.focusView(panelId)
        onChange?.()
    }

    /** A View that holds something closing would lose answers false, and shows what to do instead. */
    const closeGuards = new Map<string, () => boolean>()

    const guardRefuses = (panelId: string) => closeGuards.get(panelId)?.() === false

    function closePanel(panelId: string): void {
        if (!guardRefuses(panelId)) removeClosedPanel(panelId)
    }

    function removeClosedPanel(panelId: string): void {
        reconcile()
        if (removeFromLayout(panelId)) onChange?.()
    }

    /** Take a tab out of the model and the renderer. True when it was open. The caller reports the change. */
    function removeFromLayout(panelId: string): boolean {
        const previousActive = model.activePanelId
        const pane = locatePanel(model, panelId)?.pane
        const wasFront = pane?.activePanelId === panelId
        if (!pane || !removePanel(model, panelId)) return false
        // The tab the model brings forward goes in front before the closed one goes (ADR 0150).
        renderer.removeView(panelId, wasFront && pane.views.length > 0 ? (pane.activePanelId ?? undefined) : undefined)
        // If closing shifted global focus, surface the new active to the renderer.
        if (model.activePanelId && model.activePanelId !== previousActive) {
            renderer.focusView(model.activePanelId)
        }
        return true
    }

    /** Remove every currently-rendered instance (used before re-applying state). */
    function teardown(): void {
        for (const region of REGIONS) {
            for (const pane of model.regions[region].panes) {
                for (const instance of pane.views) renderer.removeView(instance.panelId)
            }
        }
        model = createEmptyModel()
    }

    /** Re-mount a model purely from its content (no engine geometry available). */
    function renderFromModel(): void {
        // Render `main` first so it anchors the layout; the renderer can then dock
        // the Sidebars *beside* an existing centre rather than around an empty one.
        const renderOrder: Region[] = ['main', 'left-sidebar', 'right-sidebar']
        for (const region of renderOrder) {
            const regionModel = model.regions[region]
            renderer.setRegionCollapsed(region, regionModel.collapsed)
            for (const pane of regionModel.panes) {
                pane.views.forEach((instance, index) => {
                    // First view establishes the pane; the rest join it as tabs.
                    const mode: OpenMode = index === 0 ? 'reveal' : 'tab'
                    renderer.addView(instance, { region, paneId: pane.id, mode })
                })
                // A pane's own front tab. Adding tabs leaves the LAST one in front, which for
                // the right Sidebar's residents put Tasks over Backlinks on every fresh open;
                // the model says which tab is active and the renderer must be told.
                if (pane.views.length > 1 && pane.activePanelId) renderer.focusView(pane.activePanelId)
            }
        }
        // Last, so the Layout's active View — a main-region document — has focus, not
        // whichever Sidebar tab was re-fronted above.
        if (model.activePanelId) renderer.focusView(model.activePanelId)
    }

    /**
     * The canonical instance of `key` where it is open, or undefined. A phantom - the model lists
     * the View as open but the renderer has no panel for it (a stale persisted layout) - is
     * dropped from the model and reads as not open, so the caller opens a fresh panel rather than
     * focusing nothing.
     */
    function openCanonical(key: string): ReturnType<typeof locateCanonical> {
        const existing = locateCanonical(model, key)
        if (!existing || (renderer.hasView?.(key) ?? true)) return existing
        removePanel(model, key)
        return undefined
    }

    function openView(view: ViewRef, opts: OpenViewOptions = {}): PaneHandle {
        reconcile()
        try {
            onViewOpened?.(view)
        } catch {
            // A listener's failure is not the open's.
        }
        const key = viewKey(view)
        const activate = opts.activate ?? true

        if (!opts.forceNew) {
            const existing = openCanonical(key)
            if (existing) {
                if (activate) focusPanel(key)
                return handleFor(existing.instance)
            }
        }

        const region = resolveRegion(view, opts)
        const mode = opts.mode ?? 'reveal'
        const panelId = opts.forceNew ? nextCopyId(key) : key
        const instance: ViewInstance = { panelId, view }
        placeInstance(instance, region, mode, activate, opts.paneId)
        return handleFor(instance)
    }

    /** Whether the renderer shows Panes side by side, so one can be to the right of another. */
    function sideBySide(): boolean {
        return renderer.paneBounds !== undefined && renderer.moveView !== undefined
    }

    /** The main-region Pane holding `panelId`, or undefined when it is elsewhere or not open. */
    function mainPaneOf(panelId: string): PaneModel | undefined {
        const location = locatePanel(model, panelId)
        return location?.region === 'main' ? location.pane : undefined
    }

    /** The main Pane to the right of `from`, or below it, on screen (pane-neighbour.ts), or undefined. */
    function mainPaneBeside(from: PaneModel, side: PaneSide): PaneModel | undefined {
        // A Pane's box is the box of the group holding any one of its Views.
        const boundsOf = (pane: PaneModel) => (pane.views[0] ? (renderer.paneBounds?.(pane.views[0].panelId) ?? null) : null)
        const source = boundsOf(from)
        if (!source) return undefined
        const candidates = model.regions.main.panes
            .filter((pane) => pane !== from)
            .flatMap((pane) => {
                const bounds = boundsOf(pane)
                return bounds ? [{ item: pane, bounds }] : []
            })
        return side === 'right' ? paneToTheRight(source, candidates) : paneBelow(source, candidates)
    }

    /**
     * Move an open View into `to`, a main Pane, keeping its instance and so its component: the end
     * of the strip, in front. The keyboard stays where it is, so it goes with the View only when
     * the View had it: a link to the page it is in moves the page being written in. `split` names
     * the Pane `to` has just been split off, when it is new, and which way, for a renderer that
     * must make the new Pane itself.
     */
    function moveInto(panelId: string, to: PaneModel, split?: { from: PaneModel; mode: OpenMode }): void {
        const splitFrom = split?.from
        // Named before the View joins `to`, or leaves `splitFrom`: a View that stays where it is.
        const sibling = to.views[0]?.panelId
        const fromPanelId = splitFrom?.views.find((v) => v.panelId !== panelId)?.panelId
        const keyboard = model.activePanelId === panelId
        const seat = moveInstance(model, panelId, to)
        if (seat === null) return
        const background = keyboard ? {} : { background: true }
        const placement: ViewPlacement = splitFrom
            ? { region: 'main', paneId: to.id, mode: split!.mode, fromPaneId: splitFrom.id, ...(fromPanelId ? { fromPanelId } : {}), ...background }
            : { region: 'main', paneId: to.id, mode: 'tab', ...(sibling ? { siblingPanelId: sibling } : {}), ...background }
        renderer.moveView?.(panelId, placement, seat)
        if (keyboard) renderer.focusView(panelId)
        onChange?.()
    }

    /** Bring an open View to the front of its Pane, leaving the active View and the keyboard alone. */
    function frontInItsPane(panelId: string): void {
        const pane = locatePanel(model, panelId)?.pane
        if (!pane) return
        bringToFront(pane, panelId)
        renderer.frontInPane?.(panelId)
        onChange?.()
    }

    /**
     * `replaceView`: the new View takes the old one's seat, pin, front and keyboard. The renderer
     * adds it beside the old one, in the old one's group at its seat, before the old one goes, so a
     * View alone in its Pane never empties the Pane on the way, and nothing in the strip shifts.
     */
    function replaceView(from: ViewRef, to: ViewRef): void {
        reconcile()
        const fromKey = viewKey(from)
        const toKey = viewKey(to)
        if (fromKey === toKey || !openCanonical(fromKey)) return
        const wasActive = model.activePanelId === fromKey
        const wasFront = locatePanel(model, fromKey)?.pane.activePanelId === fromKey
        if (openCanonical(toKey)) replaceWithOpen(fromKey, toKey, wasActive, wasFront)
        else replaceInPlace(fromKey, { panelId: toKey, view: to }, wasActive, wasFront)
    }

    /** `replaceView` onto a View that is open already (a rename onto an open page): that tab stays where it is. */
    function replaceWithOpen(fromKey: string, toKey: string, wasActive: boolean, wasFront: boolean): void {
        closePanel(fromKey)
        if (wasActive) focusPanel(toKey)
        else if (wasFront) frontInItsPane(toKey)
    }

    /** `replaceView` in the old View's seat, its pin, front and keyboard. */
    function replaceInPlace(fromKey: string, instance: ViewInstance, wasActive: boolean, wasFront: boolean): void {
        const placed = replaceInstance(model, fromKey, instance)
        if (!placed) return
        // In front of its Pane while another Pane has the keyboard: fronted there alone.
        const background = wasFront && !wasActive ? { background: true } : {}
        renderer.addView(placed.instance, {
            region: placed.region,
            paneId: placed.pane.id,
            mode: 'tab',
            siblingPanelId: fromKey,
            index: placed.seat,
            activate: wasFront,
            ...background,
        })
        if (wasActive) renderer.focusView(instance.panelId)
        renderer.removeView(fromKey)
        onChange?.()
    }

    /** A handle for what `openViewBeside` opened. `Object.assign` keeps its `region` getter live. */
    function openedBeside(handle: PaneHandle, alreadyInFront = false): OpenedBeside {
        return Object.assign(handle, { alreadyInFront })
    }

    /**
     * `openViewToTheRight` and `openViewBelow`: one rule (ADR 0155), with the side it looks to and
     * the way a new Pane splits off the source.
     */
    function openViewBeside(view: ViewRef, sourcePanelId: string, side: PaneSide): OpenedBeside {
        reconcile()
        const splitMode: OpenMode = side === 'right' ? 'split-right' : 'split-down'
        const from = sideBySide() ? mainPaneOf(sourcePanelId) : undefined
        if (!from) {
            // Nothing is beside anything here: an ordinary open from the source's Pane, which is
            // what following the link does (ADR 0155).
            const sourcePane = locatePanel(model, sourcePanelId)?.pane
            return openedBeside(openView(view, sourcePane ? { paneId: sourcePane.id } : {}))
        }

        const neighbour = mainPaneBeside(from, side)
        // Each placement is in front of its Pane, in the background: the document being read keeps
        // the caret and the active View, so Backlinks goes on following it.
        return neighbour ? openInto(view, neighbour) : openSplitOff(view, from, splitMode)
    }

    /** `openViewBeside` with a Pane there: brought to the front in it, moved into it, or opened at its end. */
    function openInto(view: ViewRef, neighbour: PaneModel): OpenedBeside {
        const key = viewKey(view)
        const existing = openCanonical(key)
        if (existing?.pane === neighbour) {
            const alreadyInFront = neighbour.activePanelId === key
            if (!alreadyInFront) frontInItsPane(key)
            return openedBeside(handleFor(existing.instance), alreadyInFront)
        }
        if (existing) {
            moveInto(key, neighbour)
            return openedBeside(handleFor(existing.instance))
        }
        const instance: ViewInstance = { panelId: key, view }
        placeInstance(instance, 'main', 'tab', false, neighbour.id, true)
        return openedBeside(handleFor(instance))
    }

    /** `openViewBeside` with no Pane there: a new Pane split off `from`, the View opened or moved into it. */
    function openSplitOff(view: ViewRef, from: PaneModel, splitMode: OpenMode): OpenedBeside {
        const key = viewKey(view)
        const existing = openCanonical(key)
        if (!existing) {
            const instance: ViewInstance = { panelId: key, view }
            placeInstance(instance, 'main', splitMode, false, from.id, true)
            return openedBeside(handleFor(instance))
        }
        // The source's only tab, moved into a Pane of its own beside the one it empties, would
        // leave the Layout exactly as it is.
        if (existing.pane === from && from.views.length === 1) return openedBeside(handleFor(existing.instance))
        const regionModel = model.regions.main
        const pane: PaneModel = { id: nextPaneId(), views: [], activePanelId: null }
        regionModel.panes.splice(regionModel.panes.indexOf(from) + 1, 0, pane)
        moveInto(key, pane, { from, mode: splitMode })
        return openedBeside(handleFor(existing.instance))
    }

    return {
        openView,

        openViewToTheRight: (view, sourcePanelId) => openViewBeside(view, sourcePanelId, 'right'),

        openViewBelow: (view, sourcePanelId) => openViewBeside(view, sourcePanelId, 'below'),

        canOpenBeside(sourcePanelId) {
            reconcile()
            return sideBySide() && mainPaneOf(sourcePanelId) !== undefined
        },

        frontPanelOf(region) {
            reconcile()
            return activePaneOf(model, region)?.activePanelId ?? null
        },

        guardClose(view, guard) {
            const key = viewKey(view)
            closeGuards.set(key, guard)
            return () => {
                if (closeGuards.get(key) === guard) closeGuards.delete(key)
            }
        },
        closeView(view) {
            closePanel(viewKey(view))
        },

        replaceView,

        closePanel,

        focusView(view) {
            reconcile()
            const key = viewKey(view)
            if (!locateCanonical(model, key)) return false
            focusPanel(key)
            return true
        },

        forgetClosedView(panelId) {
            // A panel removed by the renderer itself (dockview's native tab ×) — drop
            // it from the model so it is no longer considered "open" (openView would
            // otherwise try to focus a panel that is gone, and a reload would re-open
            // it). No-op during restore (teardown removals) and when already gone
            // (a controller-driven close removed it from the model first).
            if (restoring) return
            // Was it open, as far as the model knew? Asked BEFORE reconciling: a renderer that
            // reports its arrangement has already let go of the panel, so reconciling drops it
            // and `removePanel` below would find nothing - but the close still happened, and
            // persistence and the Visit engine still have to hear about it.
            if (!locatePanel(model, panelId)) return
            const previousActive = model.activePanelId
            reconcile()
            removePanel(model, panelId)
            if (model.activePanelId && model.activePanelId !== previousActive) {
                renderer.focusView(model.activePanelId)
            }
            onChange?.()
            // The renderer brings forward a tab of its own choosing once it has told us, after
            // this returns: put the model's choice back in front once it has (ADR 0150).
            queueMicrotask(() => {
                if (!restoring && frontsPutRight()) onChange?.()
            })
        },

        noteRendererChanged() {
            if (restoring) return
            frontsPutRight()
            onChange?.()
        },

        isOpen(view) {
            reconcile()
            return locateCanonical(model, viewKey(view)) !== undefined
        },

        findView(kind) {
            reconcile()
            for (const region of Object.values(model.regions)) {
                for (const pane of region.panes) {
                    const found = pane.views.find((instance) => instance.view.kind === kind)
                    if (found) return found.view
                }
            }
            return undefined
        },

        notePanelActivated(panelId) {
            // The renderer activated a panel on its own (a user tab click) — mirror
            // it into the model so onChange consumers (persistence, the Visit
            // engine) see the change. No renderer call back: dockview already did
            // the activation, and echoing would loop.
            if (restoring) return
            reconcile()
            if (model.activePanelId === panelId) return
            if (!locatePanel(model, panelId)) return
            activatePanel(model, panelId)
            onChange?.()
        },

        activeView() {
            reconcile()
            if (!model.activePanelId) return null
            const location = locatePanel(model, model.activePanelId)
            if (!location) return null
            return {
                panelId: model.activePanelId,
                view: location.instance.view,
                region: location.region,
                paneId: location.pane.id,
            }
        },

        setViewPinned(panelId, pinned) {
            reconcile()
            const index = setPinned(model, panelId, pinned)
            if (index === null) return
            renderer.setViewPinned?.(panelId, pinned, index)
            onChange?.()
        },

        isViewPinned(panelId) {
            return locatePanel(model, panelId)?.instance.pinned === true
        },

        toggleSidebar(side, open) {
            const region = REGION_FOR_SIDE[side]
            const current = model.regions[region].collapsed
            // `open` is whether the sidebar should be *open*; collapsed is its inverse.
            const collapsed = open === undefined ? !current : !open
            // Already so: nothing to tell the renderer, the mirror or persistence. A reveal opens
            // its Sidebar unconditionally, and re-opening an open one made the dockview adapter
            // re-pin it to the width it remembered, discarding one dragged since.
            if (collapsed === current) return
            model.regions[region].collapsed = collapsed
            renderer.setRegionCollapsed(region, collapsed)
            onSidebarToggle?.(side, collapsed)
            onChange?.()
        },

        regionViews(region) {
            reconcile()
            const regionModel = model.regions[region]
            return {
                views: regionModel.panes.flatMap((pane) => pane.views),
                frontPanelId: regionModel.panes[0]?.activePanelId ?? null,
                collapsed: regionModel.collapsed,
            }
        },

        seatView(panelId, region, index) {
            if (region === 'main') return
            reconcile()
            const keyboard = model.activePanelId === panelId
            // Named before the View arrives: a tab already there, for a renderer that finds a group by one.
            const sibling = model.regions[region].panes[0]?.views.find((v) => v.panelId !== panelId)?.panelId
            const seat = seatInstance(model, panelId, region, index, nextPaneId)
            if (seat === null) return
            const paneId = model.regions[region].panes[0].id
            renderer.moveView?.(panelId, { region, paneId, mode: 'tab', ...(sibling ? { siblingPanelId: sibling } : {}), activate: false }, seat)
            if (keyboard) renderer.focusView(panelId)
            onChange?.()
        },

        frontView(panelId) {
            reconcile()
            if (locatePanel(model, panelId)?.pane.activePanelId !== panelId) frontInItsPane(panelId)
        },

        swapSidebarChrome() {
            reconcile()
            const [left, right] = [model.regions['left-sidebar'], model.regions['right-sidebar']]
            const width = (region: Region) => renderer.regionWidth?.(region) ?? model.regions[region].width
            const widths = { left: width('left-sidebar'), right: width('right-sidebar') }
            const collapsed = { left: left.collapsed, right: right.collapsed }
            const give = (region: Region, side: SidebarSide, to: { width: number | undefined; collapsed: boolean }) => {
                const regionModel = model.regions[region]
                if (to.width === undefined) delete regionModel.width
                else {
                    regionModel.width = to.width
                    renderer.setRegionWidth?.(region, to.width)
                }
                if (regionModel.collapsed === to.collapsed) return
                regionModel.collapsed = to.collapsed
                renderer.setRegionCollapsed(region, to.collapsed)
                onSidebarToggle?.(side, to.collapsed)
            }
            give('left-sidebar', 'left', { width: widths.right, collapsed: collapsed.right })
            give('right-sidebar', 'right', { width: widths.left, collapsed: collapsed.left })
            onChange?.()
        },

        serialize() {
            reconcile()
            // The width each Sidebar shows at, where the renderer has one: the model carries it to
            // a presenter that has none, and back (ADR 0156).
            for (const region of SIDEBAR_REGIONS) {
                const width = renderer.regionWidth?.(region)
                if (width !== undefined) model.regions[region].width = width
            }
            const geometry = renderer.serializeGeometry?.()
            const layout: SerializedLayout = { version: LAYOUT_VERSION, model: cloneModel(model) }
            if (geometry !== undefined) layout.renderer = geometry
            return layout
        },

        restore(state) {
            // Defensive re-validation: an incompatible or absent payload resets to
            // the default Layout rather than risking a partial/invalid restore.
            const valid = state && state.version === LAYOUT_VERSION ? state : null
            const target = valid ?? makeDefault()

            restoring = true
            try {
                teardown()
                paneIdFor = new Map()
                model = cloneModel(target.model)
                // Before anything is rendered, so a Sidebar is made at its own width (ADR 0156).
                for (const region of SIDEBAR_REGIONS) {
                    const width = model.regions[region].width
                    if (width !== undefined) renderer.setRegionWidth?.(region, width)
                }

                // Prefer engine geometry (dockview fromJSON) when present; it rebuilds
                // the exact arrangement and mounts components itself. Otherwise rebuild
                // from the model (stub renderer, mobile presenter, or first run).
                if (renderer.restoreGeometry && target.renderer !== undefined) {
                    for (const region of REGIONS) {
                        renderer.setRegionCollapsed(region, model.regions[region].collapsed)
                    }
                    renderer.restoreGeometry(target.renderer)
                } else {
                    renderFromModel()
                }
                // Everything is mounted and sized now; let the renderer finalise
                // (e.g. dockview normalising Sidebar widths).
                renderer.afterRestore?.()
            } finally {
                restoring = false
            }
        },
    }
}
