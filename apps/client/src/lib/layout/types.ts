/**
 * Public contracts for the pane / Layout system.
 *
 * Everything here is engine-agnostic: no dockview, no DOM. The
 * {@link LayoutController} is the only surface application code (editor
 * commands, wikilink navigation, event handlers) depends on. The
 * {@link LayoutRenderer} and {@link ViewRegistry} are the two seams that let a
 * stub renderer drive the controller in unit tests and let the dockview adapter
 * (desktop) or the single-active-View presenter (mobile) drive it at runtime.
 */

import type { Component } from 'svelte'

import type { ViewRef } from './view-ref'
import type { ViewVisibility } from './view-visibility'

export type { ViewRef } from './view-ref'

/**
 * The stable, named drop targets a command can address. Placement is by region,
 * not by spatial relationship, so behaviour is identical however the user has
 * dragged panes around. The one exception asks for it by name: opening a View in
 * the Pane to the right or below (`openViewToTheRight`, `openViewBelow`, ADR 0155). Floating / popout
 * regions are reserved for later.
 */
export type Region = 'main' | 'left-sidebar' | 'right-sidebar'

/** Which neighbour of a Pane an open beside it looks for (ADR 0155). */
export type PaneSide = 'right' | 'below'

/** The two collapsible Sidebar regions. */
export type SidebarSide = 'left' | 'right'

/** How a View is placed when opened. */
export type OpenMode =
    | 'reveal' // focus if already open, else open in the region's active pane
    | 'tab' // add as a tab to the region's active pane
    | 'split-right'
    | 'split-down'
    | 'split-left'
    | 'split-up'

export interface OpenViewOptions {
    /** Defaults to the View kind's natural region, falling back to `main`. */
    region?: Region
    /** Defaults to `reveal`. */
    mode?: OpenMode
    /** Opt out of the singleton rule and open a deliberate second copy. */
    forceNew?: boolean
    /** Focus the View after opening. Defaults to `true`. */
    activate?: boolean
    /**
     * Place into this specific pane when it still exists in the resolved region
     * (Navigation History re-opening a closed Visit target in its original
     * pane); silently falls back to normal placement otherwise. Under a split
     * mode, the pane the new pane splits off, falling back to the region's
     * active pane the same way.
     */
    paneId?: string
}

/** A Pane's box on screen, in CSS pixels from the top-left of the viewport. */
export interface PaneBounds {
    left: number
    top: number
    right: number
    bottom: number
}

/**
 * A handle to an opened View instance. `closeView`/`focusView` on the
 * controller address the canonical (singleton) instance by {@link ViewRef};
 * this handle additionally targets *this specific* instance, which matters for
 * `forceNew` copies that share a ref but not a panel id.
 */
export interface PaneHandle {
    /** The dockview panel id — the {@link ViewRef} key for singletons. */
    readonly panelId: string
    /** The ref this instance shows. */
    readonly view: ViewRef
    /** The region this instance currently lives in. */
    readonly region: Region
    focus(): void
    close(): void
}

/** What {@link LayoutController.openViewToTheRight} or {@link LayoutController.openViewBelow} opened. */
export interface OpenedBeside extends PaneHandle {
    /**
     * The View was already the front tab of the Pane beside, so nothing on screen moved. A
     * caller with more to show for the request shows it there: a document scrolls to its top.
     */
    readonly alreadyInFront: boolean
}

export interface LayoutController {
    openView(view: ViewRef, opts?: OpenViewOptions): PaneHandle
    /**
     * Open a View in the main Pane to the right of the one holding `sourcePanelId` (ADR 0155):
     * the Pane whose left edge meets that one's right edge, as `pane-neighbour.ts` reads it, and
     * with none there, a new Pane split off the source to its right. A View already in that Pane
     * comes to the front where it is. One open anywhere else is MOVED there, keeping its
     * component, where an ordinary open would bring it to the front where it is: the person asked
     * for it beside what they are reading. Either way it ends up at the end of the strip (a pinned
     * one at the end of the pinned block), in front. The active View and the keyboard stay where
     * they are, so the document being read keeps its caret and Backlinks keeps following it; only
     * a View that had the keyboard (a link to the page it is in) takes it along.
     *
     * Where Panes are not side by side (the phone), or the source is not in a main-region Pane,
     * this is an ordinary open from the source's Pane, as following a link is.
     */
    openViewToTheRight(view: ViewRef, sourcePanelId: string): OpenedBeside
    /**
     * {@link openViewToTheRight} turned on its side: the main Pane whose top edge meets the bottom
     * edge of the one holding `sourcePanelId`, the one sharing the most width when several do, and
     * with none there, a new Pane split off the source below it. Everything else is as for the
     * Pane to the right.
     */
    openViewBelow(view: ViewRef, sourcePanelId: string): OpenedBeside
    /**
     * Whether {@link openViewToTheRight} and {@link openViewBelow} from `sourcePanelId` would place
     * beside it: the panel is open in a main-region Pane and the renderer shows Panes side by side.
     */
    canOpenBeside(sourcePanelId: string): boolean
    /**
     * The front View of the region's active Pane: the Pane its next open lands in, even while the
     * keyboard is in a Sidebar. Null when the region has no open View. The Backlinks panel opens
     * beside it, since a click in the panel opens there.
     */
    frontPanelOf(region: Region): string | null
    closeView(view: ViewRef): void
    /**
     * Show `to` in the place of the open View `from`: a rename re-keys its tab this way (ADR 0065).
     * The new View takes the old one's seat in the same Pane, its pin, its place in front of the
     * Pane and, when the old one was the active View, the keyboard; nothing else moves. When `to`
     * is open already (a rename onto a page that is open), `from` closes and `to` stays where it
     * is, brought forward if `from` was in front. A no-op when `from` is not open.
     */
    replaceView(from: ViewRef, to: ViewRef): void
    /**
     * Ask a View before its tab closes. A guard that answers false keeps the tab open, and is then
     * the View's to explain (a PDF holding a signature nobody saved). Returns the way to stop asking.
     */
    guardClose(view: ViewRef, guard: () => boolean): () => void
    /**
     * Close one specific instance by its panel id. `closeView` addresses the canonical instance
     * by ref, which a deliberate second copy (its panel id is synthetic) can never be reached
     * through; this is what "close every instance showing X" has to call. A no-op for a panel
     * that is not open.
     */
    closePanel(panelId: string): void
    focusView(view: ViewRef): boolean
    isOpen(view: ViewRef): boolean
    /**
     * The first open View of a kind, whatever its target - how a resident whose identity carries a
     * target (Backlinks is keyed by the document it opened on) is found without knowing it. Absent
     * when none of that kind is open.
     */
    findView(kind: string): ViewRef | undefined
    /**
     * Sync the model after the *renderer* removed a panel on its own — e.g. a user
     * clicking dockview's native tab × — so it is no longer considered open. A no-op
     * during restore and when the panel is already gone.
     */
    forgetClosedView(panelId: string): void
    /**
     * Sync the model after the *renderer* activated a panel on its own — a user
     * clicking a dockview tab, which never passes through the controller — so
     * the model (and everything fed by `onChange`: persistence, the Visit
     * engine) reflects the real active View. A no-op during restore, for an
     * unknown panel, and when the panel is already active.
     */
    notePanelActivated(panelId: string): void
    /**
     * Sync the model after the renderer rearranged its tabs on its own (a tab dragged to another
     * Pane), and put right a front tab it chose itself: a Pane whose front tab left it brings
     * forward its own previous tab (ADR 0150). A no-op during restore.
     */
    noteRendererChanged(): void
    /**
     * The globally focused View and where it lives, or null when none. The
     * Visit engine reads this to decide whether a change is a main-region
     * active-document change (ADR 0023).
     */
    activeView(): { panelId: string; view: ViewRef; region: Region; paneId: string } | null
    /**
     * Pin or unpin an open View. A pinned View holds the front of its Pane - it is re-seated
     * there, after any View already pinned - and the bulk-close Commands skip it. Unpinning
     * drops it to just below the pinned block. A no-op for a panel that is not open or that is
     * already in the requested state.
     */
    setViewPinned(panelId: string, pinned: boolean): void
    /** Whether the View behind `panelId` is pinned; false for a panel that is not open. */
    isViewPinned(panelId: string): boolean
    toggleSidebar(side: SidebarSide, open?: boolean): void
    /**
     * The Views of a region in tab order, with the one in front of its first Pane and whether the
     * region is collapsed: what the [[Activity Bar]] draws from, without the cost of `serialize`.
     */
    regionViews(region: Region): RegionViews
    /**
     * Seat an open View in a Sidebar at `index` among its tabs, moving it there from wherever it
     * is and keeping its component (ADR 0198): how a View changes Sidebar and how an icon is
     * reordered. The active View stays the active View, and a Sidebar keeps the tab it had in
     * front unless it had none. A no-op for a View that is not open or is in that seat already,
     * and for the main region.
     */
    seatView(panelId: string, region: Region, index: number): void
    /**
     * Bring an open View to the front of its Pane, leaving the active View and the keyboard where
     * they are. A no-op for a View that is not open.
     */
    frontView(panelId: string): void
    /**
     * Give each Sidebar the other's width and collapsed state: what follows the Views when the
     * Primary Sidebar changes side (ADR 0199).
     */
    swapSidebarChrome(): void
    serialize(): SerializedLayout
    restore(state: SerializedLayout | null): void
}

/** What {@link LayoutController.regionViews} reports. */
export interface RegionViews {
    views: ViewInstance[]
    frontPanelId: string | null
    collapsed: boolean
}

// ── Shared, viewport-independent state model ────────────────────────────────
//
// This is the canonical truth both presenters read. It is pure data: trivially
// cloned, compared, and serialized. The renderer reflects mutations to it; it
// never owns state the model does not.

/** One opened View. `panelId` equals the {@link ViewRef} key for singletons. */
export interface ViewInstance {
    panelId: string
    view: ViewRef
    /**
     * Pinned: holds the front of its Pane and is skipped by the bulk-close Commands. Absent means
     * not pinned, so a Layout persisted before pinning existed reads back exactly as it was.
     */
    pinned?: boolean
}

/** A Pane: a group of Views shown as tabs, with one active. */
export interface PaneModel {
    id: string
    views: ViewInstance[]
    /** Panel id of the active tab, or `null` for an empty pane. */
    activePanelId: string | null
    /**
     * Panel ids in the order they were last in front of the Pane, most recent first (ADR 0150):
     * which tab comes forward when the front one closes. A tab opened behind the front one is
     * not in it until it is brought forward. Absent for a Pane saved before the order was kept.
     */
    recent?: string[]
}

/** A named region and its ordered panes. */
export interface RegionModel {
    panes: PaneModel[]
    /** Sidebar regions only: whether the region is collapsed. */
    collapsed: boolean
    /**
     * Sidebar regions only: the width in CSS pixels the person last gave the Sidebar on a desktop
     * (ADR 0156), not a width a narrow window has squeezed it to. Kept in the model, not only in
     * the renderer's geometry, so it survives a presenter swap: the phone keeps it untouched and
     * the next desktop shows the Sidebar at it. Absent ⇒ the renderer's default.
     */
    width?: number
    /**
     * The pane last worked in, which is where the region's next reveal/tab open lands - even
     * while focus has wandered to a Sidebar (Favourites, Recents), as it has whenever a
     * document is being opened. Absent ⇒ the first pane, and for a Layout persisted before
     * this existed.
     */
    activePaneId?: string
}

export interface LayoutModel {
    regions: Record<Region, RegionModel>
    /** Panel id of the globally focused View, or `null`. */
    activePanelId: string | null
    /**
     * Panel ids of the open Views in the order they were last used, most recent first, across
     * every Pane: a View is used when it is opened and when it becomes the active View. A Pane's own
     * `recent` says which tab it brings forward. This order says which tabs the tab limit closes
     * first (`tab-limit.ts`). Absent for a Layout saved before the order was kept, whose tabs then
     * all count as used longest ago.
     */
    used?: string[]
}

/**
 * The persisted shape. Carries a `version` so an incompatible payload is
 * discarded and reset to the default Layout rather than partially migrated.
 * `renderer` holds opaque engine geometry (dockview `toJSON()`) when a renderer
 * contributes it; the model alone fully reconstructs the Layout without it.
 */
export interface SerializedLayout {
    version: number
    model: LayoutModel
    renderer?: unknown
}

// ── Renderer seam ───────────────────────────────────────────────────────────

/** Where a newly opened View should be placed, resolved from the model. */
export interface ViewPlacement {
    region: Region
    /** The pane to place into (existing for reveal/tab, new for split-*). */
    paneId: string
    mode: OpenMode
    /** For split-*: the existing pane the new pane splits from, if any. */
    fromPaneId?: string
    /**
     * For split-*: a View in the pane the new pane splits from. A renderer with groups of its own
     * (dockview) knows nothing of `fromPaneId`, but it can find the group that holds a panel.
     */
    fromPanelId?: string
    /**
     * For reveal/tab: a View already in the target pane, when it has one. A renderer that keeps
     * its own arrangement (dockview) knows nothing of `paneId`, but it can find the group that
     * holds a panel — so this is how a new tab lands in the split the user is working in rather
     * than in the region's original group.
     */
    siblingPanelId?: string
    /**
     * Whether the new View should become the front tab. Defaults to true. A renderer that
     * fronts every added panel on its own (dockview) must be told when NOT to: a rename
     * re-keying a background tab in place must leave the user's active tab alone.
     */
    activate?: boolean
    /**
     * The View goes in front of its Pane, or into a Pane of its own, without becoming the active
     * View: the renderer leaves the active Pane and the keyboard where they are. Open in pane to
     * the right places this way, so the document being read keeps the caret and Backlinks keeps
     * following it (ADR 0155).
     */
    background?: boolean
    /**
     * For reveal/tab: the seat in the strip, counted from 0, when the View takes the place of one
     * already there ({@link LayoutController.replaceView}). Absent, the View joins the end.
     */
    index?: number
}

/**
 * A Pane as a renderer actually shows it, reported by one that keeps an arrangement of its own.
 * `id` is the renderer's (a dockview group id) and opaque to the controller, which matches it
 * to a model pane and keeps that match for as long as the renderer keeps reporting it.
 */
export interface RenderedPane {
    region: Region
    id: string
    /** Panel ids in strip order. */
    panelIds: string[]
    activePanelId: string | null
}

/**
 * The rendering seam. The controller mutates the model and tells the renderer
 * to reflect it. Unit tests substitute a stub; production uses the dockview
 * adapter (desktop) or the single-active-View presenter (mobile).
 */
export interface LayoutRenderer {
    addView(instance: ViewInstance, placement: ViewPlacement): void
    /**
     * Move an open View to another Pane, keeping its component mounted, so an editor keeps its
     * scroll, caret and undo history: into the Pane holding `placement.siblingPanelId` at `index`,
     * or under a split mode into a new Pane off the one holding `placement.fromPanelId`. The
     * model has already moved it. Optional, with {@link paneBounds}: a renderer that shows one
     * Pane at a time has nothing to move a View beside.
     */
    moveView?(panelId: string, placement: ViewPlacement, index: number): void
    /**
     * Where the Pane holding `panelId` sits on screen, or null when no Pane holds it: how the
     * controller finds the Pane to the right of another (`pane-neighbour.ts`). Absent ⇒ the
     * renderer shows one Pane at a time (the phone), so no Pane is beside another.
     */
    paneBounds?(panelId: string): PaneBounds | null
    /**
     * Remove a View. `front` is the tab of the same Pane the model brings forward when the removed
     * one was in front (ADR 0150): put in front first, so the renderer never brings forward a tab
     * of its own choosing as the removed one goes.
     */
    removeView(panelId: string, front?: string): void
    focusView(panelId: string): void
    /**
     * Bring a View to the front of its Pane without making the Pane the active one, so the
     * keyboard stays where it is: how the controller puts right a front tab the renderer chose on
     * its own (ADR 0150). Optional: a renderer that only ever shows the model's choice needs none.
     */
    frontInPane?(panelId: string): void
    /**
     * Update the tab title of every open View of `kind`. The registry sets a
     * View's title once at creation; this lets the composition root retitle a
     * kind whose title tracks live state — e.g. Backlinks following the active
     * document. Optional: absent ⇒ the renderer keeps the creation-time title
     * (stub renderers in tests; presenters without per-tab chrome).
     */
    setTitleForKind?(kind: string, title: string): void
    /**
     * Retitle every open View of `kind` with the title the registry gives it now, each by its own
     * target. A restored Layout brings back the title each tab was saved with, which for a View
     * whose title is fixed (an extension's, from its manifest) may be an old one: a title from
     * before a rename, or the View's target, which a tab drawn before its kind was known was given.
     * Optional for the same reason as `setTitleForKind`.
     */
    retitleFromRegistry?(kind: string): void
    /**
     * Retitle ONE panel. For a View whose name is only known once it has loaded: an [[Asset]]
     * tab on a synced graph opens keyed by a random asset id, and the real filename arrives
     * with the decrypted bytes. `setTitleForKind` cannot serve that - with two asset tabs open
     * it would rename both. Optional for the same reason as `setTitleForKind`.
     */
    setTitle?(panelId: string, title: string): void
    /**
     * Reflect a change to a View's pinned state: re-seat its tab within the Pane it sits in
     * (pinned tabs hold the front of the strip, in the order they were pinned) and repaint
     * whatever marks it as pinned. `index` is where the model seated it; a renderer that keeps
     * an order of its own (dockview, which can drift from the model after a tab drag) works the
     * seat out from its own strip by the same rule instead. Optional: absent ⇒ the renderer
     * keeps its own order (stub renderers in tests).
     */
    setViewPinned?(panelId: string, pinned: boolean, index: number): void
    /**
     * The Panes as the user sees them right now: which tabs each holds, in what order, and
     * which is in front. A renderer whose arrangement the user can change directly - dockview,
     * where a tab drag never passes through the controller - offers this so the controller can
     * bring the model back into line before anything reads it (the tab menu's rows, pinning,
     * persistence). Absent ⇒ the model IS the arrangement (mobile, stubs).
     */
    panes?(): RenderedPane[]
    /**
     * Whether the renderer actually holds a panel for `panelId`. Lets the controller
     * detect a model/renderer desync — a *phantom* (the model thinks a View is open
     * but the renderer's panel is gone, e.g. a stale persisted layout from before a
     * native close was tracked) — and re-open it rather than focus nothing. Optional:
     * absent ⇒ the controller assumes the panel is present (stub renderers in tests).
     */
    hasView?(panelId: string): boolean
    setRegionCollapsed(region: Region, collapsed: boolean): void
    /**
     * Sidebar regions: the width to show the Sidebar at (ADR 0156), from the model. The controller
     * passes it on a restore, before anything is rendered. Absent ⇒ the renderer has no widths.
     */
    setRegionWidth?(region: Region, width: number): void
    /**
     * Sidebar regions: the width the person last gave the Sidebar, which the controller saves in
     * the model. Undefined where the renderer has none to report (the phone presenter).
     */
    regionWidth?(region: Region): number | undefined
    /**
     * Which Sidebar region is the [[Primary Sidebar]] (ADR 0198), whose Views are chosen from the
     * [[Activity Bar]]: a renderer that draws tab strips draws that region without one, under a
     * row naming the View in front. Absent ⇒ the renderer draws both Sidebars alike, or is told
     * another way (the phone presenter takes it as a prop).
     */
    setPrimarySidebar?(region: Region | null): void
    /** Optional engine geometry, merged into {@link SerializedLayout.renderer}. */
    serializeGeometry?(): unknown
    /** Re-apply engine geometry produced by {@link serializeGeometry}. */
    restoreGeometry?(data: unknown): void
    /**
     * Called once after a full restore (model- or geometry-path), when every
     * group and panel exists and the container is laid out. The dockview adapter
     * uses it to put back an editor area the Layout lacks, and to show each Sidebar as the model
     * says: collapsed or empty out of sight, open at its own width (ADR 0156).
     */
    afterRestore?(): void
    /** Tear the renderer down (dispose mounted components, the dockview API…). */
    destroy?(): void
}

// ── Persistence ─────────────────────────────────────────────────────────────

/**
 * The Layout persistence backend, keyed per knowledge graph. Implemented by
 * `LocalLayoutStore` (localStorage). Layout is per-device/client-local and never
 * syncs (ADR 0013); the interface stays minimal so the store can move to IndexedDB
 * without touching the {@link LayoutController}.
 */
export interface LayoutStore {
    load(graphId: string): Promise<SerializedLayout | null>
    save(graphId: string, layout: SerializedLayout): Promise<void>
    clear(graphId: string): Promise<void>
}

// ── View registry ───────────────────────────────────────────────────────────

/**
 * The props every presenter mounts a View's component with. A component declares the ones it
 * reads; most read only `view`.
 */
export interface ViewProps {
    view: ViewRef
    /** The dockview panel id, for retitling the View's own tab. The phone presenter passes none. */
    panelId?: string
    /**
     * Whether the View is on screen (view-visibility.ts). Every presenter passes one, for a View
     * that must stop its work while nobody can see it, because the desktop keeps every tab mounted.
     */
    visibility?: ViewVisibility
}

/** Tells the renderer which Svelte component to mount for a View `kind`. */
export interface ViewRegistryEntry {
    kind: string
    component: Component<ViewProps>
    /** Default region for this kind when a caller does not specify one. */
    naturalRegion?: Region
    /** Human title for the tab; defaults to the target. */
    title?: (view: ViewRef) => string
    /**
     * What the View is called where its title says more than its name: the Explorer's title has the
     * graph's name in it, and Backlinks' the document's. The [[Activity Bar]]'s icon, the rows that
     * show and hide the View and the question before it closes use this. Defaults to the title.
     */
    name?: () => string
    /** What the kind's [[Activity Bar]] icon says, where that is a state as well as its name. Defaults to the name. */
    label?: () => string
    /**
     * A fixed label this kind's titles open with, ahead of what the tab is about ("Backlinks: "
     * before the document's name). A tab shows about `TAB_TITLE_CHARS` (registry.ts) characters of its
     * title; the prefix's length is added to that, so the subject after it gets the room a
     * document's title does rather than losing a third of it to the label.
     */
    titlePrefix?: string
    /**
     * An icon from `surface/icons` drawn before the title on every presenter's tab - the desktop
     * tab and the phone's strips alike, so the two never disagree about what a kind looks like.
     * Per kind, not per View: it says what sort of thing the tab is, which is what a glance at
     * a strip wants to know. Absent for most kinds; the title carries them. A function for a
     * kind whose icon says a state as well: the padlock of Protected documents, open or closed.
     */
    icon?: string | (() => string)
    /**
     * The target is a [[Concept]]'s name and the View is about that concept: a rename re-keys it in
     * place, as it does the concept's document tab (workspace/document-mutations.ts). A
     * [[Kanban Board]] and a [[Map View]] are.
     */
    conceptTarget?: boolean
    /**
     * The target of the kind's one View, for a kind with one View per graph (the Graph Kanban's
     * `whole`). What a [[Favourite]] of the kind opens, since it stores no target (ADR 0169).
     */
    soleTarget?: string
    /**
     * Its Views can be [[Favourite]]s: added from the tab's Context Menu and opened from the Graph
     * Sidebar (ADR 0169). Needs `conceptTarget` or `soleTarget`, so a favourite can name the View.
     */
    favourite?: boolean
    /**
     * More props every presenter mounts the component with, beside the ones every View gets. One
     * component then serves many kinds: each extension View kind mounts the extension host's
     * component with that kind's slot (extensions/ExtensionView.svelte, ADR 0121).
     */
    props?: Record<string, unknown>
}

export interface ViewRegistry {
    /**
     * Register the entry for a kind. Throws if the kind is already registered
     * (two extensions must not silently clobber one another — namespace the kind
     * as `"<extensionId>.<kind>"`) or if the kind is not registerable.
     */
    register(entry: ViewRegistryEntry): void
    /**
     * Remove a kind's entry, e.g. when the extension contributing it is disabled
     * or uninstalled. Open Views of an unregistered kind degrade to an
     * unavailable-View placeholder rather than erroring.
     */
    unregister(kind: string): void
    get(kind: string): ViewRegistryEntry | undefined
    has(kind: string): boolean
    /** The region a View of this kind opens into by default. */
    naturalRegion(kind: string): Region | undefined
    title(view: ViewRef): string
    /** What the View is called: its kind's `name`, or its title. */
    name(view: ViewRef): string
    /** What its Activity Bar icon says: its kind's `label`, or its name. */
    label(view: ViewRef): string
    /** The icon name the View's kind registered, or undefined for a kind without one. */
    icon(view: ViewRef): string | undefined
    /**
     * How many characters wide the View's tab title may be drawn before it is ellipsised:
     * `TAB_TITLE_CHARS` plus the kind's `titlePrefix`. Both presenters apply it as a width
     * in `ch`, so it is approximate in a proportional font, and the title string is never cut.
     */
    tabTitleChars(view: ViewRef): number
}
