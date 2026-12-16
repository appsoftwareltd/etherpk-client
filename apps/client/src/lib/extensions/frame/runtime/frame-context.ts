/**
 * The `context` an extension gets in a frame (ADR 0236): the Extension API, built on messages to the
 * Client (`runtime-bridge.ts`).
 *
 * Three things differ from the context of an extension in the page:
 *
 * - **What the extension reads at once is a copy.** A setting, the theme, a stored value and the
 *   layout's facts are handed over as the frame starts and pushed at each change, so their members
 *   answer at once as they do in the page.
 * - **What the Client has to do answers a promise**, where the page answers at once: a block
 *   written, a concept's canonical name, every concept of the index.
 * - **What a frame cannot do is refused in words**: a member that hands over an element of the page,
 *   or one only the Built-in Extensions in the page may use.
 *
 * A [[Surface Frame]] runs the same code as the [[Extension Frame]], so `activate` runs in each. What
 * `activate` adds for the whole extension (a Command, a menu row, a chord, a fence) is added by the
 * Extension Frame alone. A Surface Frame keeps the one thing it is there to draw.
 */
import type { ExtensionContext, FenceOptions, FenceWidget, FramedInlinePanel, FramedInlinePanelOptions, FramedWindow, InlinePanelCloseReason, FramedWindowOptions, IndexUpdate, JournalPanel, ViewContribution } from '@appsoftwareltd/etherpk-extension-api'

import type { FrameInit } from '../frame-protocol'
import { declaredLinks } from '../pasted-link'
import type { RuntimeBridge } from './runtime-bridge'
import type { Supplied } from './surface'

const noop = () => {}

type Stored = Record<string, unknown>

/** The copy keys, which the Client's `frame-copies.ts` fills. */
export const COPY = {
    settings: 'settings',
    storage: 'storage',
    personStorage: 'personStorage',
    theme: 'theme',
    layout: 'layout',
    commands: 'commands',
    auth: 'auth',
    embeds: 'embeds',
    surface: 'surface',
    tokens: 'tokens',
    look: 'look',
    shared: 'shared',
} as const

/**
 * The links a fence declares it takes when pasted, as the page is sent them. Checked here, so a
 * declaration the Client would refuse fails the extension as it starts.
 */
function pastedLinks(fromPaste: unknown): { fromPaste?: { links: string[] } } {
    if (fromPaste === undefined) return {}
    if (typeof fromPaste === 'function') throw new Error('A fence of an extension in frames declares the links it takes when pasted, as fromPaste: { links: [...] }. A function cannot be asked in time.')
    return { fromPaste: { links: declaredLinks((fromPaste as { links?: unknown } | null)?.links) } }
}

/** Each icon the Client has answered, by its name and how it was asked for, as SVG text. */
const icons = new Map<string, string>()
/** Asked for and not yet answered. */
const iconsAsked = new Set<string>()

/**
 * One of the Client's icons, or one the extension's manifest gives, as SVG text for the extension
 * to put in its own page. The Client draws it, so a frame asks: the first time, this answers an
 * empty picture of the icon's size at once, and the icon takes its place when the Client's answer
 * arrives. After that it answers the icon itself.
 */
function iconMarkup(bridge: RuntimeBridge, name: string, options: { size?: number; strokeWidth?: number; label?: string } = {}): string {
    const key = JSON.stringify([name, options.size ?? null, options.strokeWidth ?? null, options.label ?? null])
    const known = icons.get(key)
    if (known !== undefined) return known
    if (!iconsAsked.has(key)) {
        iconsAsked.add(key)
        bridge.call<string>('icons.svg', name, options).then(
            (markup) => {
                if (typeof markup !== 'string') return
                icons.set(key, markup)
                if (typeof document === 'undefined') return
                // This file runs in an extension's frame, never in the Client's page: the frame has no
                // origin and no Trusted Types policy to write through, and the markup is an icon the
                // Client sent, put where the extension's own HTML holds the icon's place.
                // eslint-disable-next-line no-restricted-syntax -- the frame's own document, see above
                for (const waiting of document.querySelectorAll(`svg[data-etherpk-icon="${CSS.escape(key)}"]`)) waiting.outerHTML = markup
            },
            () => iconsAsked.delete(key),
        )
    }
    const size = Number(options.size ?? 16)
    return `<svg data-etherpk-icon="${key.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true"></svg>`
}

/** A member an extension in frames cannot use, and why. */
function unavailable(member: string, why: string): () => never {
    return () => {
        throw new Error(`context.${member} cannot be used by an extension in frames: ${why}`)
    }
}

const PAGE_ONLY = 'it draws a part of EtherPK in the extension’s own element, which a frame cannot hold.'
const BUILT_IN_ONLY = 'it is in the Proposed part of the Extension API, which only the extensions that come with EtherPK and run in the page may use.'

/** An index update as it crosses: its sets as lists. */
interface SentIndexUpdate {
    full: boolean
    changedConceptKeys: string[]
    backlinkTargetsChanged: string[]
    mapsChanged: boolean
}

export function createFrameContext(init: FrameInit, bridge: RuntimeBridge, supplied: Supplied): ExtensionContext {
    const id = init.extension.id
    /** Whether this frame adds what `activate` adds for the whole extension. */
    const wholeExtension = init.role.kind === 'extension'
    const ownCommands = new Set<string>()
    const own = (what: string, name: string) => {
        if (typeof name !== 'string' || !name.startsWith(`${id}.`)) throw new Error(`${what} "${String(name)}" must start with "${id}."`)
    }
    /** Add something for the whole extension: in a Surface Frame, nothing. */
    const addOnce = (method: string, ...args: unknown[]): (() => void) => (wholeExtension ? bridge.add(method, ...args) : noop)
    /** A call whose refusal has nowhere to go but the console, since the member answers nothing. */
    const tell = (method: string, ...args: unknown[]): void => {
        bridge.call(method, ...args).catch((error: unknown) => console.error(`[extension] context.${method} was refused`, error))
    }
    const stored = (key: string): Stored => bridge.copy<Stored>(key) ?? {}

    /** A store of values kept by key, read from a copy and written through the Client. */
    const store = (copy: string, method: string) => ({
        get<T>(key: string): T | undefined {
            return stored(copy)[key] as T | undefined
        },
        set(key: string, value: unknown): void {
            bridge.setCopy(copy, { ...stored(copy), [key]: value })
            tell(`${method}.set`, key, value)
        },
        remove(key: string): void {
            const rest = { ...stored(copy) }
            delete rest[key]
            bridge.setCopy(copy, rest)
            tell(`${method}.remove`, key)
        },
    })

    /** A row whose condition or words are a function: a frame's are declared, so the Client can read them at once. */
    const declaredOnly = (what: string, row: Record<string, unknown>, members: readonly string[]) => {
        for (const member of members) {
            if (typeof row[member] === 'function') throw new Error(`${what}: "${member}" is a function. An extension in frames declares it as text, which EtherPK reads without asking the extension.`)
        }
    }

    const context = {
        extensionId: id,
        graphId: init.graphId,
        clientVersion: init.clientVersion,
        dev: init.dev,
        part: init.role.kind,
        views: {
            register(kind: string, view: ViewContribution) {
                if (!init.extension.viewKinds.includes(kind)) throw new Error(`View kind "${kind}" is not declared in the manifest.`)
                supplied.views.set(kind, view)
                return () => {
                    if (supplied.views.get(kind) === view) supplied.views.delete(kind)
                }
            },
            setBadge: (kind: string, count: number | null, label?: string) => tell('views.setBadge', kind, count, label),
        },
        commands: {
            register(commandId: string, handler: (arg?: unknown) => unknown) {
                own('Command', commandId)
                if (!wholeExtension) return noop
                ownCommands.add(commandId)
                const undo = bridge.add('commands.register', commandId, handler)
                return () => {
                    ownCommands.delete(commandId)
                    undo()
                }
            },
            execute: (commandId: string, arg?: unknown) => bridge.call('commands.execute', commandId, arg),
            has: (commandId: string) => ownCommands.has(commandId) || (bridge.copy<string[]>(COPY.commands) ?? []).includes(commandId),
        },
        contextMenu: {
            register(item: Record<string, unknown>) {
                own('Context Menu row', item.id as string)
                declaredOnly(`Context Menu row "${String(item.id)}"`, item, ['when', 'label', 'separatorBefore'])
                return addOnce('contextMenu.register', item)
            },
            taskOf: unavailable('contextMenu.taskOf', 'a row’s target is not handed to a frame. Declare the row’s `when` as "task".'),
        },
        commandMenu: {
            register(item: Record<string, unknown>) {
                own('Command Menu row', item.id as string)
                declaredOnly(`Command Menu row "${String(item.id)}"`, item, ['when', 'detail'])
                return addOnce('commandMenu.register', item)
            },
        },
        commandBar: {
            register(button: Record<string, unknown>) {
                own('Command Bar button', button.id as string)
                return addOnce('commandBar.register', button)
            },
        },
        graphSidebar: {
            register(button: Record<string, unknown>) {
                own('Activity Bar shortcut', button.id as string)
                return addOnce('graphSidebar.register', button)
            },
        },
        shared: {
            get: <T>(key: string) => stored(COPY.shared)[key] as T | undefined,
            set(key: string, value: unknown) {
                const next = { ...stored(COPY.shared) }
                if (value === null || value === undefined) delete next[key]
                else next[key] = value
                // Here at once, and in every other part once the Client has told them.
                bridge.setCopy(COPY.shared, next)
                tell('shared.set', key, value ?? null)
            },
            subscribe: (listener: () => void) => bridge.onCopy(COPY.shared, () => listener()),
        },
        conditions: {
            set(name: string, value: string | number | boolean | null) {
                own('A fact', name)
                tell('conditions.set', name, value)
            },
        },
        keybindings: {
            register(binding: { key: string; command: string }) {
                own(`The chord ${binding.key}'s Command`, binding.command)
                return addOnce('keybindings.register', binding)
            },
        },
        events: {
            on: (name: string, listener: (payload: unknown) => void) => bridge.add('events.on', name, listener),
        },
        index: {
            allConcepts: () => bridge.call('index.allConcepts'),
            linkGraph: () => bridge.call('index.linkGraph'),
            onUpdated: (listener: (update: IndexUpdate) => void) =>
                bridge.add('index.onUpdated', (update: SentIndexUpdate) =>
                    listener({ full: update.full, changedConceptKeys: new Set(update.changedConceptKeys), backlinkTargetsChanged: new Set(update.backlinkTargetsChanged), mapsChanged: update.mapsChanged }),
                ),
        },
        documents: Object.fromEntries(['list', 'read', 'links', 'search', 'backlinks', 'formatGuide', 'tasks'].map((member) => [member, (...args: unknown[]) => bridge.call(`documents.${member}`, ...args)])),
        records: Object.fromEntries(['get', 'set', 'remove', 'keys'].map((member) => [member, (...args: unknown[]) => bridge.call(`records.${member}`, ...args)])),
        layout: {
            openView: (view: unknown, options?: unknown) => tell('layout.openView', view, options),
            closeView: (view: unknown) => tell('layout.closeView', view),
            reveal: (kind: string) => tell('layout.reveal', kind),
            openDocument: (concept: string, options?: unknown) => tell('layout.openDocument', concept, options),
            activeDocument: () => bridge.copy<{ activeDocument: string | null }>(COPY.layout)?.activeDocument ?? null,
            // The selection of the page's file is the page's: a frame is told nothing of it.
            activeFile: () => null,
            isDesktop: () => bridge.copy<{ desktop: boolean }>(COPY.layout)?.desktop ?? true,
            isDraft: unavailable('layout.isDraft', BUILT_IN_ONLY),
            /**
             * A window the Client draws over the page, holding the content registered under
             * `options.window`, which runs in a frame of its own. `closed` settles when the window does.
             */
            openWindow(options: FramedWindowOptions) {
                own('A window', options?.window)
                let settle: { resolve(result: unknown): void; reject(error: unknown): void } | undefined
                const closed = new Promise<unknown>((resolve, reject) => (settle = { resolve, reject }))
                // Whoever does not wait for it is not told of a refusal twice.
                closed.catch(() => {})
                const takeBack = bridge.addHeard(
                    'layout.openWindow',
                    [
                        { title: options.title, window: options.window, ...(options.size === undefined ? {} : { size: options.size }), ...(options.data === undefined ? {} : { data: options.data }), ...(options.closesOnOutsideClick ? { closesOnOutsideClick: true } : {}) },
                        (result: unknown) => {
                            settle?.resolve(result)
                            // The window is gone: what the Client keeps for it is given back.
                            takeBack()
                        },
                    ],
                    (error) => settle?.reject(error),
                )
                return {
                    close() {
                        // Taking the request back closes the window, and the Client then has nobody to tell.
                        settle?.resolve(undefined)
                        takeBack()
                    },
                    closed,
                }
            },
            // A frame can open no tab itself. The Client opens one, at a host the manifest names.
            openLink: (href: string) => bridge.call('layout.openLink', href),
        },
        concepts: {
            // As the Client keys a concept (`conceptKey`): by its lowercase name.
            key: (name: string) => name.toLowerCase(),
            canonicalName: (name: string) => bridge.call('concepts.canonicalName', name),
        },
        storage: store(COPY.storage, 'storage'),
        personStorage: {
            ...store(COPY.personStorage, 'personStorage'),
            subscribe: (listener: () => void) => bridge.onCopy(COPY.personStorage, () => listener()),
        },
        settings: {
            get: (setting: string) => stored(COPY.settings)[setting] as string | undefined,
            subscribe: (listener: () => void) => bridge.onCopy(COPY.settings, () => listener()),
            set: (setting: string, value: string | null) => tell('settings.set', setting, value),
        },
        auth: {
            get redirectUri() {
                return bridge.copy<{ redirectUri: string }>(COPY.auth)?.redirectUri ?? ''
            },
            // A signal cannot cross: a sign-in that is given up is given up by closing its window.
            authorize: (url: string) => bridge.call('auth.authorize', url),
        },
        theme: { isDark: () => bridge.copy<{ dark: boolean }>(COPY.theme)?.dark ?? false },
        icons: { svg: (name: string, options?: { size?: number; strokeWidth?: number; label?: string }) => iconMarkup(bridge, name, options) },
        notify: (text: string, options?: unknown) => tell('notify', text, options),
        editor: {
            /**
             * A fence. The widget is drawn in a Surface Frame of its own, wherever a block with its
             * info word is on screen. What the Client asks with nothing drawn (`publish`, `quote`) is
             * asked of this frame, the Extension Frame. A paste is decided at once, which a frame
             * cannot answer in time, so the links a fence takes are declared (`fromPaste.links`) and
             * the Client decides. `identify` is left out.
             */
            registerFence(info: string, widget: FenceWidget, options: FenceOptions = {}) {
                const dot = info.indexOf('.')
                if (!(dot === -1 ? info === id : info.slice(0, dot) === id)) throw new Error(`A fence's info word must be "${id}" or "${id}.<name>", not "${info}".`)
                if (init.role.kind === 'fence' && init.role.info === info) supplied.fences.set(info, widget)
                return addOnce('editor.registerFence', info, {
                    ...(options.title === undefined ? {} : { title: options.title }),
                    ...pastedLinks((options as { fromPaste?: unknown }).fromPaste),
                    ...(typeof options.publish === 'function' ? { publish: (fence: unknown) => options.publish!(fence as never) } : {}),
                    ...(typeof options.quote === 'function' ? { quote: (fence: unknown) => options.quote!(fence as never) } : {}),
                })
            },
            insertBlock: (text: string, options?: unknown) => bridge.call('editor.insertBlock', text, options),
            openPanel(options: FramedInlinePanelOptions) {
                own('An inline panel', options?.panel)
                let settle: { resolve(reason: InlinePanelCloseReason): void; reject(error: unknown): void } | undefined
                const closed = new Promise<InlinePanelCloseReason>((resolve, reject) => (settle = { resolve, reject }))
                // Whoever does not wait for it is not told of a refusal twice.
                closed.catch(() => {})
                const takeBack = bridge.addHeard(
                    'editor.openPanel',
                    [
                        { panel: options.panel, ...(options.height === undefined ? {} : { height: options.height }), ...(options.at === undefined ? {} : { at: options.at }), ...(options.data === undefined ? {} : { data: options.data }) },
                        (reason: InlinePanelCloseReason) => {
                            settle?.resolve(reason)
                            // The panel is gone: what the Client keeps for it is given back.
                            takeBack()
                        },
                    ],
                    (error) => settle?.reject(error),
                )
                return {
                    close() {
                        // Taking the request back closes the panel, and the Client then has nobody to tell.
                        settle?.resolve('closed')
                        takeBack()
                    },
                    closed,
                }
            },
            registerLinkActions: unavailable('editor.registerLinkActions', BUILT_IN_ONLY),
            blockAtCaret: unavailable('editor.blockAtCaret', BUILT_IN_ONLY),
            replaceBlock: unavailable('editor.replaceBlock', BUILT_IN_ONLY),
        },
        dialogs: {
            prompt: (options: unknown) => bridge.call('dialogs.prompt', options),
            choose: (options: unknown) => bridge.call('dialogs.choose', options),
            pickDate: unavailable('dialogs.pickDate', 'a date picker beside a frame’s own element is not built yet.'),
            form: unavailable('dialogs.form', BUILT_IN_ONLY),
            editBlock: unavailable('dialogs.editBlock', BUILT_IN_ONLY),
            frame: unavailable('dialogs.frame', BUILT_IN_ONLY),
        },
        embeds: {
            get frameHosts() {
                return bridge.copy<{ frameHosts: readonly string[] }>(COPY.embeds)?.frameHosts ?? []
            },
            frame: unavailable('embeds.frame', 'a frame cannot hold a player’s frame. A fence answers its player as data.'),
        },
        clipboard: { writeText: (text: string) => bridge.call('clipboard.writeText', text) },
        // A window's content, by name, as a fence's widget is by its info word: kept here only in the
        // frame the Client started to draw that window.
        windows: {
            register(windowName: string, made: FramedWindow) {
                own('A window', windowName)
                if (init.role.kind === 'window' && init.role.name === windowName) supplied.windows.set(windowName, made)
                return () => {
                    if (supplied.windows.get(windowName) === made) supplied.windows.delete(windowName)
                }
            },
        },
        // An inline panel's content, by name, kept only in the frame the Client started to draw that panel.
        inlinePanels: {
            register(panelName: string, made: FramedInlinePanel) {
                own('An inline panel', panelName)
                if (init.role.kind === 'inline-panel' && init.role.name === panelName) supplied.inlinePanels.set(panelName, made)
                return () => {
                    if (supplied.inlinePanels.get(panelName) === made) supplied.inlinePanels.delete(panelName)
                }
            },
        },
        journalPanels: {
            register(panel: JournalPanel) {
                own('Journal Panel', panel.id)
                if (init.role.kind === 'journal-panel' && init.role.id === panel.id) supplied.journalPanels.set(panel.id, panel)
                return addOnce('journalPanels.register', { id: panel.id })
            },
        },
        journal: { add: unavailable('journal.add', BUILT_IN_ONLY) },
        annotations: { registerAction: unavailable('annotations.registerAction', BUILT_IN_ONLY) },
        contributions: Object.fromEntries(['register', 'unregister', 'get', 'has', 'list'].map((member) => [member, unavailable(`contributions.${member}`, BUILT_IN_ONLY)])),
        personalRecords: Object.fromEntries(['problem', 'open', 'names', 'delete'].map((member) => [member, unavailable(`personalRecords.${member}`, BUILT_IN_ONLY)])),
        quotes: { mount: unavailable('quotes.mount', PAGE_ONLY) },
        nameFilters: { mount: unavailable('nameFilters.mount', PAGE_ONLY) },
        embeddedEditors: { mount: unavailable('embeddedEditors.mount', PAGE_ONLY) },
        assets: Object.fromEntries(['prepareImage', 'saveImage', 'storeImage', 'describe', 'imageUrl', 'viewImages'].map((member) => [member, unavailable(`assets.${member}`, 'the graph’s images are not handed to a frame yet.')])),
    }
    return context as unknown as ExtensionContext
}
