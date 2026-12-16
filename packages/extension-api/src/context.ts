/**
 * The context an extension is started with: one open graph, as far as an extension may reach it.
 *
 * Everything an extension adds through it sits under the extension's id and is removed when the
 * graph closes or the extension is switched off, so an extension never has to undo its own
 * registrations. It holds no document store, no keys and no sync. An extension reads documents
 * through the index's answers, `documents` (which leaves out every Protected Document) and its own
 * fences, and changes them only through its fences, the blocks it puts at the caret, the images it
 * keeps as assets, the Commands it may run, and the editors it draws for a person to type in.
 */
import type { ExtensionAnnotations } from './annotations'
import type { ExtensionAssets } from './assets'
import type { ExtensionAuth } from './auth'
import type { ExtensionDialogs } from './dialogs'
import type { ExtensionDocuments } from './documents'
import type { ExtensionEditor } from './editor'
import type { ExtensionEmbeddedEditors } from './embedded-editors'
import type { ExtensionEmbeds } from './embeds'
import type { ExtensionEvents } from './events'
import type { ExtensionIndex } from './graph-index'
import type { ExtensionJournal, ExtensionJournalPanels } from './journal'
import type { CommandBarButton, CommandMenuItem, ContextMenuItem, ExtensionConditions, GraphSidebarButton, MenuTarget, MenuTask } from './menus'
import type { ExtensionNameFilters } from './name-filters'
import type { ExtensionPersonalRecords } from './personal-records'
import type { ExtensionQuotes } from './quotes'
import type { ExtensionGraphRecords } from './records'
import type { SettingsSection } from './settings-sections'
import type { ViewContribution, ViewRef } from './views'

/**
 * A Command's handler. What it returns, or resolves to, is what `execute` resolves to.
 *
 * @public
 */
export type CommandHandler = (arg?: unknown) => unknown

/**
 * Running and adding Commands.
 *
 * @public
 */
export interface ExtensionCommands {
    /** Add a Command, its id under the extension's id. Throws if the id is taken or outside it. */
    register(id: string, handler: CommandHandler): () => void
    /**
     * Run a Command: the extension's own, another running extension's, or one of the Client's that
     * {@link CLIENT_COMMANDS} names. Rejects if no Command has the id, or if it is one of the
     * Client's that the list does not name. An extension in frames runs no other extension's. An
     * extension that comes with EtherPK may run any.
     */
    execute(id: string, arg?: unknown): Promise<unknown>
    /** Whether a Command the extension may run has the id. */
    has(id: string): boolean
}

/**
 * Supplying the Views the manifest declares.
 *
 * @public
 */
export interface ExtensionViews {
    /**
     * Supply the View for a kind the manifest declares, so its tabs draw. Throws for a kind the
     * manifest does not declare.
     */
    register(kind: string, view: ViewContribution): () => void
    /**
     * Show a small count on the icon that opens a Sidebar View of the extension's in the Activity
     * Bar, such as how many things wait for the person. Zero or null hides it. `label` is what a
     * screen reader says after the View's title, in brackets, such as "12 to review"; the count alone
     * when it is left out. Throws for a kind the manifest does not declare. The count goes when the
     * extension stops.
     *
     * @beta
     */
    setBadge(kind: string, count: number | null, label?: string): void
}

/**
 * Adding Context Menu rows.
 *
 * @public
 */
export interface ExtensionContextMenu {
    /** Add a row, its id under the extension's id. */
    register(item: ContextMenuItem): () => void
    /**
     * The task a menu was raised on, or null when it was raised on anything else: a row of the Tasks
     * View, or a task's line in an editor (a right-click on its checkbox or its words, but not on a
     * link or a misspelt word in them, whose menus are about the link or the word). A task in a
     * Protected Document is none. What a row offered on every task asks in its `when`, and its
     * Command asks of the target it is given.
     */
    taskOf(target: MenuTarget): MenuTask | null
}

/**
 * A button on a notice, such as Undo.
 *
 * @public
 */
export interface NoticeAction {
    /** The button's text: a word or two. */
    label: string
    /** What pressing it does. The button is greyed while a promise it returns is pending. */
    run(): void | Promise<void>
}

/**
 * What a notice carries besides its text.
 *
 * @public
 */
export interface NoticeOptions {
    /**
     * One button on the notice, for what a person may want to do about what it says: Undo, say. The
     * notice stays until it is read or the next notice replaces it, as the Client's own do, so the
     * action's own outcome is said with a notice of its own.
     */
    action?: NoticeAction
}

/**
 * Adding Command Menu rows.
 *
 * @public
 */
export interface ExtensionCommandMenu {
    /** Add a row, its id under the extension's id. */
    register(item: CommandMenuItem): () => void
}

/**
 * Adding buttons to the Command Bar, the row of buttons across the bottom of a phone's screen:
 * after the editing buttons that scroll, or in the pinned group at its right end.
 *
 * @public
 */
export interface ExtensionCommandBar {
    /** Add a button, its id under the extension's id. */
    register(button: CommandBarButton): () => void
}

/**
 * Adding shortcuts to the Activity Bar, under its Views' icons. Earlier Clients showed them as
 * buttons in the Explorer too, and the name is kept so that existing extensions work unchanged.
 *
 * @public
 */
export interface ExtensionGraphSidebar {
    /** Add a shortcut, its id under the extension's id. */
    register(button: GraphSidebarButton): () => void
}

/**
 * A key chord that runs a Command.
 *
 * @public
 */
export interface Keybinding {
    /** `Alt+M`, `Mod+Shift+K`: `Mod` is Cmd on Apple devices and Ctrl elsewhere. */
    key: string
    /** The Command it runs. */
    command: string
    /** What the keyboard shortcuts card lists it as. */
    label: string
    /** The card's heading it is listed under. */
    group?: string
}

/**
 * Adding key chords.
 *
 * @public
 */
export interface ExtensionKeybindings {
    /**
     * Add a chord for one of the extension's own Commands. Throws for another's Command. When the
     * Client or another extension binds the chord already, the chord is left to them and this one
     * does nothing: the call still succeeds, and the Client says so in the browser's console. So a
     * shortcut the Client adds in a later release never stops an extension from starting.
     */
    register(binding: Keybinding): () => void
}

/**
 * Opening Views and documents in the open graph's Layout.
 *
 * @public
 */
export interface ExtensionLayout {
    /**
     * Open a View. With `inPaneOf`, a panel id, it opens as a tab in that panel's Pane. With
     * `beside`, it opens in the Pane to the right of that panel's, so both show at once: at the
     * end of that Pane's tabs, in a new Pane split off to the right when there is none, and moved
     * there if it is open in any other Pane. It goes in front of that Pane without taking the
     * keyboard, which stays in the View the person is working in. On a phone, or from a Sidebar,
     * `beside` opens as `inPaneOf` does. Otherwise it opens where its kind belongs, or comes to the front if it is
     * open already.
     */
    openView(view: ViewRef, options?: { inPaneOf?: string; beside?: string }): void
    /**
     * Close one of the extension's own Views (a kind its manifest declares) where it is open, as its
     * tab's close button does. Does nothing for another's kind, or a View that is not open.
     *
     * @beta
     */
    closeView(view: ViewRef): void
    /**
     * Bring one of the extension's own Sidebar residents (a View kind its manifest declares with a
     * `resident` side) to the front of its expanded Sidebar. Does nothing for any other kind.
     */
    reveal(kind: string): void
    /**
     * Open the document of a concept, under the name it resolves to, as following a wikilink
     * does. `line` scrolls to and selects that line, `inPaneOf` and `beside` place it as for
     * {@link ExtensionLayout.openView}. A day's name, `YYYY-MM-DD`, opens its Journal Entry, or a Draft
     * of it when nothing is written for that day yet.
     */
    openDocument(concept: string, options?: { line?: number; inPaneOf?: string; beside?: string }): void
    /**
     * The name of the document the person is working in, as its tab names it (a page's title, or a
     * journal entry's day, `YYYY-MM-DD`), or null when no document's tab is in front.
     */
    activeDocument(): string | null
    /** The file whose tab is in front, such as a PDF, or null when a document's tab or none is. */
    activeFile(): ActiveFile | null
    /** True while the desktop presenter is showing, 1024 pixels wide and more. */
    isDesktop(): boolean
    /**
     * Whether an editor shows `concept` as a Draft: a document that is written nowhere until
     * something is typed in it, such as a journal day from today onward holding the graph's Journal
     * Template. Until then a read of it fails as a missing document would, and an extension can say
     * which it is, and that typing in it creates it.
     *
     * @beta
     */
    isDraft(concept: string): boolean
    /**
     * Draw something over the whole EtherPK window, with a heading and a close button the Client
     * draws, as a fence's widget opens over the window. One at a time: opening another closes the
     * one before. The close button, Escape and `close` all close it, and `onClose` is told once.
     */
    openWindow(options: {
        /** The heading the Client draws beside the close button. */
        title: string
        /** `whole` (the default) fills the window. `dialog` is a smaller box in its middle, the app dimmed behind it. */
        size?: 'whole' | 'dialog'
        /** For a `dialog`: asked on a click outside it, and it closes when this says yes. Left out, such a click does nothing. */
        closesOnOutsideClick?(): boolean
        /** Draw into `host`, which fills the window under the heading. */
        mount(host: HTMLElement, window: { close(): void }): { destroy(): void }
        /**
         * Asked when the person closes the window with its close button, Escape, Back or a click
         * outside it. Answer false to keep it open, as an editor with changes does while it asks.
         * The `close` handed to `mount` closes it without asking.
         */
        beforeClose?(): boolean
        onClose?(): void
    }): { close(): void }
}

/**
 * The file a tab in front shows, as {@link ExtensionLayout.activeFile} reads it at that moment.
 *
 * @public
 */
export interface ActiveFile {
    /** Its type, by extension, in lower case: `pdf`, `png`. */
    type: string
    /** The text selected in it now, on one line, or `''`. Only a PDF has any. */
    selectedText: string
    /** Put the selection back as it was when this was read, as a dialog that took the keyboard closes. */
    restoreSelection(): void
}

/**
 * The rules for naming a concept, which every index answer follows.
 *
 * @public
 */
export interface ExtensionConcepts {
    /**
     * The key the Client tells two names apart by: two names with the same key are one concept.
     * How it is made may change in a later release, so compare keys from this, and never make
     * one another way.
     */
    key(name: string): string
    /**
     * The name a concept resolves to: an alias's page, a page's own title, or the name itself. In
     * frames it answers a promise ({@link FramedExtensionContext}).
     */
    canonicalName(name: string): string
}

/**
 * The extension's own storage on this device, under `etherpk-<extension id>:` in the browser's
 * localStorage. Values are stored as JSON.
 *
 * @public
 */
export interface ExtensionStorage {
    /** The value stored under `key`, or undefined when there is none or it cannot be read. */
    get<T>(key: string): T | undefined
    /** Store a value. A browser that refuses storage (a private window) keeps nothing, silently. */
    set(key: string, value: unknown): void
    /** Forget the value under `key`. */
    remove(key: string): void
}

/**
 * The person's answers to the settings the extension's manifest declares (`settings`, ADR 0134).
 * The Client draws them under the extension's entry in Settings and Extensions → Extensions, and
 * keeps them with the person: on this device, and in their account where it syncs a graph, so they
 * follow the person to their other devices. The extension reads them, and may set them where it
 * explains them itself, such as a setup screen asking for a key.
 *
 * @public
 */
export interface ExtensionSettings {
    /**
     * A setting's value, by its id in the manifest, or undefined when the person has not set it. A
     * `boolean` setting is always `'true'` or `'false'`: its manifest's `default` until the person
     * changes it.
     */
    get(id: string): string | undefined
    /**
     * Hear every change to the person's settings, made on this device or arriving from another.
     * Returns the way to stop.
     */
    subscribe(listener: () => void): () => void
    /**
     * Set one of the settings the manifest declares, as the person would in Settings and Extensions,
     * or clear it with null or empty text. A `boolean` setting takes `'true'` or `'false'`. Throws
     * for a setting the manifest does not declare. Call it only for what the person typed or chose:
     * the setting is theirs.
     */
    set(id: string, value: string | null): void
}

/**
 * The extension's own records, kept with the person (ADR 0140): on this device, and where the
 * person's account syncs a graph, in that account's Settings Vault too, encrypted on the device so
 * only the person's own devices can read them. So a record follows the person to their other devices, as
 * Extension Settings do, such as what signing in to another service gave the extension. The person
 * never sees these records, and uninstalling the extension clears them on every device.
 *
 * Each record is kept as JSON, at most 64 KB of it. Between two devices the later change to a
 * record wins, record by record. A record is readable on the device by any code in the page, as
 * localStorage is. A Headless Client signed in to the same account cannot read it: the Sync Server
 * never gives an agent token the Settings Vault (ADR 0148).
 *
 * @public
 */
export interface ExtensionPersonStorage {
    /** The record under `key`, or undefined when there is none or it cannot be read. */
    get<T>(key: string): T | undefined
    /**
     * Keep a record under `key`: letters, digits, `.`, `_` and `-`, at most 100 of them. Setting
     * undefined or null removes it. Throws when the key is not one of those, or the record's JSON is
     * longer than 64 KB.
     */
    set(key: string, value: unknown): void
    /** Remove the record under `key`. */
    remove(key: string): void
    /**
     * Hear every change to the extension's records, made on this device or arriving from another.
     * Returns the way to stop.
     */
    subscribe(listener: () => void): () => void
}

/**
 * The Client's light or dark theme.
 *
 * @public
 */
export interface ExtensionTheme {
    /** True while the dark theme shows. The `theme:changed` Event reports a switch. */
    isDark(): boolean
}

/**
 * SVG markup the Client made, for an HTML sink such as Svelte's `{@html}`. It is not a string, so a
 * string cannot stand in for it. The Client enforces Trusted Types, and this is trusted markup there:
 * it goes into the page as it is. A string built from it is a plain string again, which the
 * Client's default policy sanitizes.
 *
 * @public
 */
export interface IconMarkup {
    /** Never present at run time. It marks the type, so a plain string is not one. */
    readonly __brand: 'IconMarkup'
}

/**
 * Drawing the Client's icons and the extension's own.
 *
 * @public
 */
export interface ExtensionIcons {
    /**
     * An icon as SVG markup: the extension's own, by the name its manifest gives it, or one of the
     * Client's. An unknown name draws a small dot. The Client sanitizes an extension's own icon
     * before it draws it, so its markup can hold only SVG.
     */
    svg(name: string, options?: { size?: number; strokeWidth?: number; label?: string }): IconMarkup
}

/**
 * One registry of every Contribution Point, by kind, for the kinds the typed parts of the context
 * do not cover. Only a Built-in Extension uses it.
 *
 * @beta
 */
export interface ExtensionContributions {
    /** Add a contribution. Throws if the kind already holds the id. */
    register(kind: string, id: string, value: unknown): () => void
    /** Remove one of the extension's own contributions. */
    unregister(kind: string, id: string): void
    /** The contribution at (`kind`, `id`), anyone's, or undefined. */
    get(kind: string, id: string): unknown
    /** Whether anyone has a contribution at (`kind`, `id`). */
    has(kind: string, id: string): boolean
    /** Every contribution of a kind, the extension's and everyone else's, in the order added. */
    list(kind: string): { id: string; value: unknown }[]
}

/**
 * Values the parts of an extension share while a graph is open, and never keep after it closes.
 *
 * In frames each part of an extension runs in a frame of its own and they share no memory: a
 * variable a Command sets is not there for a View to read. A value set here reaches every part, and
 * a part that starts later reads what was last set. Values are data: text, numbers, lists and plain
 * objects. In the page an extension is one part, and this works the same.
 *
 * @public
 */
export interface ExtensionShared {
    /** The value last set under `key` by any part, or undefined. */
    get<T>(key: string): T | undefined
    /** Set a value for every part. `null` takes it away. */
    set(key: string, value: unknown): void
    /** Called after any value changes, in every part. Returns the unsubscribe. */
    subscribe(listener: () => void): () => void
}

/**
 * What an extension is started with, once for each graph that opens.
 *
 * @public
 */
export interface ExtensionContext {
    /**
     * The extension's id, from its manifest.
     */
    readonly extensionId: string
    /**
     * The open graph.
     */
    readonly graphId: string
    /**
     * The Client's version, `x.y.z`.
     */
    readonly clientVersion: string
    /**
     * True in a development build of the Client, where tests may reach in.
     */
    readonly dev: boolean
    /** Supplying the Views the manifest declares. */
    readonly views: ExtensionViews
    /** Running and adding Commands. */
    readonly commands: ExtensionCommands
    /**
     * Adding Context Menu rows.
     */
    readonly contextMenu: ExtensionContextMenu
    /** Adding Command Menu rows. */
    readonly commandMenu: ExtensionCommandMenu
    /** Adding shortcuts to the Activity Bar. */
    readonly graphSidebar: ExtensionGraphSidebar
    /**
     * Adding buttons to the phone's Command Bar.
     */
    readonly commandBar: ExtensionCommandBar
    /** Adding panels beneath each Journal Entry. */
    readonly journalPanels: ExtensionJournalPanels
    /**
     * Writing blocks to today's Journal Entry, under a concept or at its end.
     *
     * @beta
     */
    readonly journal: ExtensionJournal
    /** The facts the extension's declared conditions and words read: when a menu row shows, what a row says. */
    readonly conditions: ExtensionConditions
    /** What the extension's parts share while the graph is open: how a Command tells a View something. */
    readonly shared: ExtensionShared
    /**
     * Which part of the extension this code runs as. In the page, always `extension`. In frames the
     * same module runs in each frame: `extension` in the hidden frame that holds its Commands, and in
     * a frame that draws one thing, what it draws: `view`, `fence`, `journal-panel`, `settings`,
     * `window` or `inline-panel`. What `activate` adds for the whole extension is added by the
     * `extension` part alone, so an extension reads this only to skip work a drawing frame does not need.
     */
    readonly part: 'extension' | 'view' | 'fence' | 'journal-panel' | 'settings' | 'window' | 'inline-panel'
    /**
     * Adding key chords.
     */
    readonly keybindings: ExtensionKeybindings
    /**
     * Every Contribution Point by kind, for the kinds the parts above do not cover.
     *
     * @beta
     */
    readonly contributions: ExtensionContributions
    /** Listening to Events. */
    readonly events: ExtensionEvents
    /**
     * The person's own records for the open graph, which follow them to their other devices.
     *
     * @beta
     */
    readonly personalRecords: ExtensionPersonalRecords
    /**
     * Drawing blocks of the graph's text read-only, as the Backlinks panel quotes them.
     *
     * @beta
     */
    readonly quotes: ExtensionQuotes
    /**
     * Adding buttons beside Copy to journal in the PDF and EBook readers.
     *
     * @beta
     */
    readonly annotations: ExtensionAnnotations
    /**
     * Drawing the box the Tasks View narrows to one concept with.
     *
     * @beta
     */
    readonly nameFilters: ExtensionNameFilters
    /**
     * Drawing the Client's document editor in the extension's own element, on a draft or on a part
     * of a task, as the Task Editor does.
     *
     * @beta
     */
    readonly embeddedEditors: ExtensionEmbeddedEditors
    /**
     * Questions to the open graph's index.
     */
    readonly index: ExtensionIndex
    /**
     * Reading the open graph's documents, with every Protected Document left out, name and all.
     */
    readonly documents: ExtensionDocuments
    /**
     * The extension's records for the open graph, kept on this device only.
     */
    readonly records: ExtensionGraphRecords
    /**
     * Images kept as the open graph's assets.
     */
    readonly assets: ExtensionAssets
    /** Opening Views and documents. */
    readonly layout: ExtensionLayout
    /**
     * The rules for naming a concept.
     */
    readonly concepts: ExtensionConcepts
    /** The extension's own storage on this device. */
    readonly storage: ExtensionStorage
    /** The person's answers to the settings the manifest declares. */
    readonly settings: ExtensionSettings
    /** The extension's own records, kept with the person and following them to their devices. */
    readonly personStorage: ExtensionPersonStorage
    /** Signing in to another service. */
    readonly auth: ExtensionAuth
    /** The Client's light or dark theme. */
    readonly theme: ExtensionTheme
    /**
     * The Client's icons and the extension's own.
     */
    readonly icons: ExtensionIcons
    /** Widgets over the extension's own fences, and blocks put at the caret. */
    readonly editor: ExtensionEditor
    /** Dialogs the Client draws. */
    readonly dialogs: ExtensionDialogs
    /** Frames showing content from the hosts the Client allows. */
    readonly embeds: ExtensionEmbeds
    /**
     * Say something in passing, as the Client's own notices do: "Coordinates copied." With
     * `options.action`, the notice carries a button, such as Undo.
     */
    notify(text: string, options?: NoticeOptions): void
}

/**
 * What an extension's main module exports.
 *
 * @public
 */
export interface ExtensionModule {
    /**
     * Called as each graph opens, or when the extension is switched on with a graph open. What the
     * extension registered through the context is removed by the Client. A returned function is
     * called after that, for anything else the extension holds.
     */
    activate(context: ExtensionContext): void | (() => void)
    /**
     * Sections the extension adds to the Client's settings, which the Client mounts while the
     * extension is switched on: in a graph's Settings and Extensions, and, for an extension that
     * comes with EtherPK, on the Dashboard with no graph open (see {@link SettingsSection}).
     */
    settingsSections?: readonly SettingsSection[]
}
