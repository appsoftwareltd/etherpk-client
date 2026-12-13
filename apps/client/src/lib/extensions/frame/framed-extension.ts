/**
 * An extension that runs in frames, as the host starts it (ADR 0236): a module the Client writes in
 * the extension's place, whose `activate` is given the extension's scoped context like any other,
 * and which answers the extension's frames from it.
 *
 * - The [[Extension Frame]] starts as the extension does. It runs the extension's `activate`, so its
 *   Commands, menu rows and listeners are added through the scoped context, and go when it stops.
 * - Each View kind the manifest declares is supplied at once, as a View that opens a [[Surface
 *   Frame]] where it is mounted. The frame runs the same code and draws that one View.
 *
 * The Client fetches the release's code and stylesheets itself, through the service worker, and
 * hands them to each frame: a frame's own requests never reach the worker, so code a frame fetched
 * would not load with no network.
 *
 * What touches the page is handed in (`FramedDeps`), so this is tested in Node.
 */
import type { ExtensionContext, ExtensionModule, FenceContext, InlinePanelCloseReason, FenceEdit, FenceInfo, FenceWidget, MountedView, PublishedFence, SettingsSection, SettingsSectionTab, ViewContribution, ViewMountProps } from '@appsoftwareltd/etherpk-extension-api'

import type { CatalogueEntry } from '../catalogue'
import { frameAttributes } from '../frames'
import type { ClientServices } from '../services'
import { storagePrefixOf } from '../scoped-context'
import { type FrameBridge, type FrameMethods, createFrameBridge } from './frame-bridge'
import { type FrameCopies, createFrameCopies } from './frame-copies'
import type { FrameElement, FrameElementOptions } from './frame-element'
import { frameMethods, reportFault } from './frame-methods'
import { extensionFramePathForBase, reachableHosts } from './frame-policy'
import type { FrameInit, FrameRole } from './frame-protocol'
import { declaredLinks, pastedLink } from './pasted-link'

export type FramedEntry = Extract<CatalogueEntry, { source: 'loaded' }>

export interface FramedDeps {
    /** The Client's own origin, which no declared host may name. */
    clientOrigin?: string
    client: ClientServices
    /** The text at an address of the Client's own origin: a release's main module or a stylesheet. */
    fetchText(url: string): Promise<string>
    /** Put a frame in the page (`openFrameElement`). */
    openFrame(options: FrameElementOptions): FrameElement
    /** The Client's control classes (`controls.css`), which every Surface Frame draws with. */
    controlsCss: string
    tokens(): Record<string, string>
    look(): { fontFamily: string; fontSize: string; lineHeight: string; color: string }
    onResize(listener: () => void): () => void
    afterPaint(run: () => void): void
    nativeApp: boolean
    /** Draw why a surface has no frame, in the place the frame was, with a way to try again. */
    showProblem(into: HTMLElement, message: string, retry: () => void): () => void
    /**
     * Put a video player the Client built above a fence's frame, in the fence's own place, with
     * the attributes `frameAttributes` gave. Returns the way to size it again and to take it away.
     */
    showPlayer(into: HTMLElement, player: PlayerSize & { attributes: Record<string, string> }): { resize(height: number, maxWidth?: number): void; hide(): void }
    /** Open an address in a new browser tab, with nothing of the page handed to it. */
    openTab(href: string): void
    /** Whether a person has just pressed something, in the page or in a frame of it. */
    pressed(): boolean
    /** Put text on the clipboard, for the person. */
    copyText(text: string): void | Promise<void>
    /**
     * Keep the keyboard inside a window whose content is a frame in `host`: Tab past the end of the
     * frame comes round to the window's own controls. Returns the way to stop.
     */
    keepKeyboardIn(host: HTMLElement): () => void
}

/** How tall a player is, and the widest it is drawn. */
interface PlayerSize {
    height: number
    maxWidth?: number
}

/**
 * Why a frame cannot run, said after "<name> could not start:" for the extension itself and after
 * "<name> could not draw this." for one thing it draws: its page came without its sandbox, or did not load.
 */
export const FRAME_NOT_SANDBOXED = (name: string) =>
    `The frame an extension runs in loaded without the limits that keep the extension away from your notes. Reload the page. If ${name} still does not start, tell the person who runs this EtherPK.`
export const FRAME_NOT_LOADED = (name: string) => `The frame ${name} runs in did not load. Check the connection.`
/** What stands in place of one thing an extension draws, when its frame cannot run. */
export const COULD_NOT_DRAW = (name: string, why: string) => `${name} could not draw this. ${why}`

const relative = (path: string) => path.replace(/^\.\//, '')

/** How tall a fence's widget is before its frame has said, and the least and most a frame may make it. */
export const FENCE_HEIGHT_DEFAULT = 120
export const SURFACE_HEIGHT_MIN = 24
export const SURFACE_HEIGHT_MAX = 4000
const clampHeight = (height: number) => Math.min(SURFACE_HEIGHT_MAX, Math.max(SURFACE_HEIGHT_MIN, Math.round(height)))

type Fields = Record<string, unknown>
type Callback = (...args: unknown[]) => Promise<unknown>

/** One change to a fence's body as a frame sent it, or null when it is not one. */
function fenceEdit(raw: unknown): FenceEdit | null {
    if (typeof raw !== 'object' || raw === null) return null
    const { kind, line } = raw as Fields
    if (typeof line !== 'number' || !Number.isSafeInteger(line) || line < 0) return null
    const make = typeof kind === 'string' && Object.hasOwn(FENCE_EDITS, kind) ? FENCE_EDITS[kind] : undefined
    return make?.(line, raw as Fields) ?? null
}

const isText = (value: unknown): value is string => typeof value === 'string'

/** Each kind of change to a fence's body, made from the fields a frame sent when they are the ones the kind needs. */
const FENCE_EDITS: Record<string, (line: number, fields: Fields) => FenceEdit | null> = {
    insert: (line, { text }) => (isText(text) ? { kind: 'insert', line, text } : null),
    replace: (line, { text, expect }) => (isText(text) && isText(expect) ? { kind: 'replace', line, expect, text } : null),
    remove: (line, { expect }) => (isText(expect) ? { kind: 'remove', line, expect } : null),
}

/** How often a surface's frame may load again in {@link STARTS_AGAIN_MS} before the Client stops it. */
const STARTS_AGAIN_MAX = 8
const STARTS_AGAIN_MS = 10_000

/** How long a window's content has to answer before the person's next press closes the window over it. */
const CLOSE_ANSWER_MS = 3000
/** The longest heading a window may be given. */
const WINDOW_TITLE_MAX = 120

/** Which one of its kind a frame draws, for whoever looks for it in the page. */
function surfaceName(role: Exclude<FrameRole, { kind: 'extension' }>): string {
    if (role.kind === 'view') return role.viewKind
    if (role.kind === 'fence') return role.info
    return role.kind === 'window' || role.kind === 'inline-panel' ? role.name : role.id
}

const PANEL_PLACES = ['caret', 'end', 'caret-or-end'] as const

/** The inline panel a frame asked for: the name of content the extension registered under its own id, a height and where it opens. */
function panelAsked(asked: Fields, id: string): { panel: string; height?: number; at?: (typeof PANEL_PLACES)[number]; data: unknown } {
    const { panel, height, at, data } = asked
    if (typeof panel !== 'string' || !panel.startsWith(`${id}.`)) throw new Error(`An inline panel "${String(panel)}" must start with "${id}."`)
    return {
        panel,
        ...(typeof height === 'number' && Number.isFinite(height) ? { height: clampHeight(height) } : {}),
        ...(PANEL_PLACES.includes(at as never) ? { at: at as (typeof PANEL_PLACES)[number] } : {}),
        data,
    }
}

/** The window a frame asked for: a heading, a size, and the name of content the extension registered under its own id. */
function windowAsked(asked: Fields, id: string): { title: string; size: 'whole' | 'dialog'; window: string; data: unknown; outside: boolean } {
    const { title, window, size, data, closesOnOutsideClick } = asked
    if (typeof title !== 'string' || title.trim() === '') throw new Error('A window needs a title, which is its heading.')
    if (typeof window !== 'string' || !window.startsWith(`${id}.`)) throw new Error(`A window "${String(window)}" must start with "${id}."`)
    return { title: title.trim().slice(0, WINDOW_TITLE_MAX), size: size === 'dialog' ? 'dialog' : 'whole', window, data, outside: closesOnOutsideClick === true }
}

/** The player a fence's frame asked for: a video's address, a title, and a size held to what a frame may be. */
function playerAsked(asked: Fields): { src: string; title: string; size: PlayerSize } {
    const { src, title, height, maxWidth } = asked
    if (typeof src !== 'string' || typeof title !== 'string') throw new Error('A player needs the address of a video and a title.')
    if (typeof height !== 'number' || !(height > 0)) throw new Error('A player needs its height in pixels.')
    const wide = typeof maxWidth === 'number' && maxWidth > 0 ? { maxWidth: Math.round(maxWidth) } : {}
    return { src, title, size: { height: Math.min(SURFACE_HEIGHT_MAX, Math.round(height)), ...wide } }
}

/** Whether an entry runs in frames: a loaded one whose manifest says so. */
export function isFramed(entry: CatalogueEntry): boolean {
    return entry.source === 'loaded' && entry.package.manifest.isolation === 'frames'
}

/** What a framed extension's module tells the host after `activate` has returned. */
export interface FramedReport {
    /** The Extension Frame cannot run the extension's code: the host stops the extension and says why in its Views and in Settings. */
    failed(error: Error): void
    /** What the module exports changed, such as its settings sections: whoever draws them reads again. */
    changed(): void
    /** The Extension Frame ran the extension's code: its Commands, menu rows and fences are in place. */
    started(): void
}

/** The module the host runs for a framed extension. */
export function framedModule(entry: FramedEntry, deps: FramedDeps, report: FramedReport): ExtensionModule {
    const manifest = entry.package.manifest
    const name = manifest.displayName
    const path = extensionFramePathForBase(entry.base)
    /** The settings sections of the start that is running, read when Settings draws them. */
    const framedSections = new Map<ExtensionContext, () => SettingsSection[]>()
    let running: ExtensionContext | undefined

    return {
        // What the extension's own module exports, told by its Extension Frame once its code has run.
        get settingsSections() {
            return running ? (framedSections.get(running)?.() ?? []) : []
        },
        activate(context: ExtensionContext) {
            running = context
            let stopped = false
            /** What stops with the extension: its copies, and each frame still running. */
            const stops = new Set<() => void>()

            // Fetched once for every frame of this start, and again by the next start, which may be another release.
            const code = deps.fetchText(`${entry.base}${relative(manifest.main)}`)
            code.catch(() => {})
            let styles: Promise<string[]> | undefined
            const surfaceStyles = () => (styles ??= Promise.all((manifest.styles ?? []).map((style) => deps.fetchText(`${entry.base}${relative(style)}`))).then((own) => [deps.controlsCss, ...own]))

            /** What the extension's parts share while the graph is open (`context.shared`), kept here for every frame. */
            const shared: Record<string, unknown> = {}
            const copies: FrameCopies = createFrameCopies({ id: entry.id, manifest, storagePrefix: storagePrefixOf(entry), context, client: deps.client, tokens: deps.tokens, look: deps.look, shared: () => shared, onResize: deps.onResize, afterPaint: deps.afterPaint })
            /**
             * The graph's links as the index last answered, kept until the index says something
             * changed: each frame of the extension asks for itself, and all of them are answered
             * from one read.
             */
            let linkGraph: ReturnType<ExtensionContext['index']['linkGraph']> | null = null
            stops.add(
                context.index.onUpdated(() => {
                    linkGraph = null
                }),
            )
            const readLinkGraph = () => {
                const read = (linkGraph ??= context.index.linkGraph())
                read.catch(() => {
                    if (linkGraph === read) linkGraph = null
                })
                return read
            }
            const afterTheme = (run: () => void) =>
                deps.afterPaint(() => {
                    for (const key of ['theme', 'tokens', 'look']) copies.refresh(key)
                    run()
                })
            stops.add(() => copies.stop())

            /** Start one frame. `methods` are what this frame may call besides the API. `problem` is told why it cannot run, once. */
            function startFrame(
                role: FrameRole,
                into: HTMLElement | null,
                extraCopies: () => Record<string, unknown>,
                problem: (message: string) => void,
                methods: FrameMethods = {},
                started?: () => void,
                readyAgain?: () => boolean,
            ): { bridge: FrameBridge; element: HTMLElement; stop(): void } {
                let done = false
                const fail = (message: string) => {
                    if (done) return
                    stop()
                    problem(message)
                }
                const frame = deps.openFrame({
                    path,
                    title: name,
                    into,
                    ...(into && role.kind !== 'extension' ? { surface: role.kind, surfaceOf: surfaceName(role) } : {}),
                    nativeApp: deps.nativeApp,
                    onMessage: (message) => bridge.receive(message),
                    // The Client moved the frame's element, and its page loaded again: a surface that can be drawn again is.
                    onLoadedAgain() {
                        if (readyAgain?.()) bridge.handAgain()
                    },
                    onUnusable(reason, detail) {
                        console.error(`[extensions] ${entry.id}: ${detail} Nothing was handed to that page.`)
                        fail(reason === 'has-origin' ? FRAME_NOT_SANDBOXED(name) : FRAME_NOT_LOADED(name))
                    },
                })
                const bridge = createFrameBridge({
                    name,
                    permissions: manifest.permissions ?? [],
                    methods: {
                        ...frameMethods({ context, name, changed: (copy) => copies.refresh(copy), shared, afterTheme, linkGraph: readLinkGraph, hosts: reachableHosts(manifest.hosts ?? [], deps.clientOrigin), permissions: manifest.permissions ?? [], openTab: deps.openTab, pressed: deps.pressed, copyText: deps.copyText }),
                        // Any frame of the extension may open a window: a Journal Panel's has no room for one of its own.
                        ...windowMethods,
                        ...panelMethods,
                        ...methods,
                    },
                    post: (message) => frame.post(message),
                    async init(): Promise<FrameInit> {
                        return {
                            role,
                            extension: { id: entry.id, displayName: name, version: entry.package.version, viewKinds: (manifest.views ?? []).map((view) => view.kind) },
                            graphId: context.graphId,
                            clientVersion: context.clientVersion,
                            dev: context.dev,
                            code: await code.catch((error: unknown) => {
                                throw new Error(`The code of ${name} could not be fetched: ${error instanceof Error ? error.message : String(error)}`)
                            }),
                            styles: role.kind === 'extension' ? [] : await surfaceStyles(),
                            copies: { ...copies.snapshot(), ...extraCopies() },
                        }
                    },
                    ...(started ? { onStarted: started } : {}),
                    onFailed: fail,
                })
                const unsubscribe = copies.subscribe((key, value) => bridge.push(key, value))
                function stop() {
                    if (done) return
                    done = true
                    stops.delete(stop)
                    unsubscribe()
                    bridge.close()
                    frame.remove()
                }
                stops.add(stop)
                return { bridge, element: frame.element, stop }
            }

            /**
             * A Surface Frame in `element`, drawing what `role` names with the props `surface` answers.
             * Where its frame cannot run, the reason is drawn in its place with Try again. A surface as
             * tall as its content (`grows`) sets its frame's height from what the frame reports.
             */
            function openSurface(role: FrameRole, element: HTMLElement, surface: () => unknown, methods: FrameMethods = {}, grows = false, wait = false): { push(): void; start(): void; focus(): void; stop(): void } {
                let frame: ReturnType<typeof startFrame> | undefined
                let clearProblem: (() => void) | undefined
                let gone = false
                let begun = false
                /** When the frame's page last loaded again, most recent last. */
                let loadedAgain: number[] = []
                /**
                 * The frame's page loaded again, which a browser does when the page moves a frame's
                 * element, as the editor moves a panel to another line. The new page draws the surface
                 * from the start. A frame that keeps loading again is stopped, with why in its place.
                 */
                const readyAgain = (): boolean => {
                    const at = Date.now()
                    loadedAgain = [...loadedAgain.filter((time) => at - time < STARTS_AGAIN_MS), at]
                    if (loadedAgain.length <= STARTS_AGAIN_MAX) return true
                    loadedAgain = []
                    frame?.stop()
                    frame = undefined
                    if (!gone) clearProblem = deps.showProblem(element, COULD_NOT_DRAW(name, 'Its frame kept loading again.'), open)
                    return false
                }
                const open = () => {
                    clearProblem?.()
                    clearProblem = undefined
                    const started = startFrame(
                        role,
                        element,
                        () => ({ surface: surface() }),
                        (message) => {
                            frame = undefined
                            if (!gone) clearProblem = deps.showProblem(element, COULD_NOT_DRAW(name, message), open)
                        },
                        grows
                            ? {
                                  ...methods,
                                  // As tall as what it holds, down to nothing for a surface that draws nothing, and
                                  // no taller than a frame may be: a frame cannot push the page about without limit.
                                  'surface.height': { args: ['number'], run: (args) => void (started.element.style.height = `${Math.min(SURFACE_HEIGHT_MAX, Math.max(0, Math.round(args[0] as number)))}px`) },
                              }
                            : methods,
                        undefined,
                        readyAgain,
                    )
                    // No room until the frame says how tall its content is: a frame's own default is 150 pixels.
                    if (grows) started.element.style.height = '0px'
                    frame = started
                }
                const start = () => {
                    if (begun || gone) return
                    begun = true
                    open()
                }
                // A surface nobody can see yet starts no frame: its caller says when it is first on screen.
                if (!wait) start()
                return {
                    push: () => frame?.bridge.push('surface', surface()),
                    start,
                    // The keyboard goes to the frame, so what the frame then focuses inside itself has it.
                    focus: () => frame?.element.focus?.(),
                    stop() {
                        gone = true
                        clearProblem?.()
                        frame?.stop()
                    },
                }
            }

            /** The sections the extension's module exports for Settings, as its Extension Frame declared them. */
            let sections: SettingsSection[] = []
            framedSections.set(context, () => sections)
            /** The height each fence's widget last said it has, by where the fence is. */
            const fenceHeights = new Map<string, number>()
            const fenceKey = (info: FenceInfo) => `${info.info}\n${info.document ?? ''}\n${info.ordinal}`

            /**
             * A window the Client draws over the page, whose content is a Surface Frame: the
             * extension's code, run again, drawing what it registered under the window's name.
             */
            const windowMethods: FrameMethods = {
                'layout.openWindow': {
                    args: ['object', 'callback?'],
                    adds: true,
                    run(args, tools) {
                        const asked = windowAsked(args[0] as Fields, entry.id)
                        // A window over the whole page is the person's to ask for, never an extension's to raise by itself.
                        if (!deps.pressed()) throw new Error(`${name} opens a window only when a person presses something.`)
                        const closed = args[1] as Callback | undefined
                        let result: unknown
                        /** How the window's content is asked before the person closes it, once it has asked to be. */
                        let guard: Callback | undefined
                        /** When the content was last asked and has not yet answered. */
                        let asking = 0
                        const opened = context.layout.openWindow({
                            title: asked.title,
                            size: asked.size,
                            ...(asked.size === 'dialog' ? { closesOnOutsideClick: () => asked.outside } : {}),
                            beforeClose() {
                                if (!guard) return true
                                // Asked, and silent for too long: the person's next press closes the window.
                                if (asking !== 0 && Date.now() - asking > CLOSE_ANSWER_MS) return true
                                if (asking === 0) {
                                    asking = Date.now()
                                    guard()
                                        .catch((error: unknown) => {
                                            // The content cannot answer: its frame stopped, or loaded again and has
                                            // not asked again. The person asked to close, so the window closes.
                                            console.error(`[extensions] ${entry.id}: its window could not be asked before it closed`, error)
                                            guard = undefined
                                            opened.close()
                                        })
                                        .finally(() => (asking = 0))
                                }
                                return false
                            },
                            mount(host, shown) {
                                const surface = openSurface({ kind: 'window', name: asked.window }, host, () => ({ data: asked.data }), {
                                    'window.close': {
                                        args: ['data?'],
                                        run(closeArgs) {
                                            result = closeArgs[0]
                                            // The content closes its own window: nothing is asked.
                                            guard = undefined
                                            shown.close()
                                        },
                                    },
                                    'window.guardClose': { args: ['callback'], run: (guardArgs) => void (guard = guardArgs[0] as Callback) },
                                })
                                // The keyboard goes into the window's frame, and comes round to the close button after it.
                                surface.focus()
                                const untrap = deps.keepKeyboardIn(host)
                                return {
                                    destroy() {
                                        untrap()
                                        surface.stop()
                                    },
                                }
                            },
                            onClose: () => void closed?.(result).catch(reportFault(name, 'being told its window closed')),
                        })
                        tools.keep(() => opened.close())
                    },
                },
            }

            /**
             * A panel the Client places beneath a line of the document (ADR 0147), whose content is a
             * Surface Frame: the extension's code, run again, drawing what it registered under the
             * panel's name. The panel itself stays in the page, so the frame reaches it by message.
             */
            const panelMethods: FrameMethods = {
                'editor.openPanel': {
                    args: ['object', 'callback?'],
                    adds: true,
                    run(args, tools) {
                        const asked = panelAsked(args[0] as Fields, entry.id)
                        const closed = args[1] as Callback | undefined
                        const tell = (reason: InlinePanelCloseReason) => void closed?.(reason).catch(reportFault(name, 'being told its panel closed'))
                        const panel = context.editor.openPanel({
                            ...(asked.height === undefined ? {} : { height: asked.height }),
                            ...(asked.at === undefined ? {} : { at: asked.at }),
                            mount(host, opened) {
                                const surface = openSurface({ kind: 'inline-panel', name: asked.panel }, host, () => ({ data: asked.data, document: opened.document }), {
                                    'panel.insertBlock': { args: ['text'], permission: 'documents.write', run: (panelArgs) => opened.insertBlock(panelArgs[0] as string) },
                                    'panel.focus': { args: [], run: () => opened.focus() },
                                    'panel.resize': { args: ['number'], run: (panelArgs) => opened.resize(clampHeight(panelArgs[0] as number)) },
                                    'panel.outline': { args: [], permission: 'documents.read', run: () => opened.outline() },
                                    'panel.lineText': { args: [], permission: 'documents.read', run: () => opened.lineText() },
                                    'panel.close': { args: [], run: () => opened.close() },
                                })
                                return { destroy: () => surface.stop() }
                            },
                            // A Client from before the reason was added passes none.
                            onClose: (reason) => tell(reason ?? 'closed'),
                        })
                        // The document can hold no panel: the opener hears it as a panel the Client closed.
                        if (!panel) return tell('unavailable')
                        tools.keep(() => panel.close())
                    },
                },
            }

            // The Extension Frame: `activate`, with nothing to draw. What it adds that the Client draws
            // (a fence, a Journal Panel, a settings section) is registered here as a Surface Frame.
            startFrame(
                { kind: 'extension' },
                null,
                () => ({}),
                (message) => {
                    if (!stopped) report.failed(new Error(message))
                },
                {
                    'editor.registerFence': {
                        args: ['text', 'object'],
                        adds: true,
                        run(args, tools) {
                            const info = args[0] as string
                            const options = args[1] as Fields
                            const asked = (name: 'publish' | 'quote') => (typeof options[name] === 'function' ? (fence: unknown) => (options[name] as Callback)(fence) as Promise<PublishedFence | null> : undefined)
                            const publish = asked('publish')
                            const quote = asked('quote')
                            // The links the fence takes when one is pasted alone, decided here: no frame is asked or told.
                            const links = options.fromPaste === undefined ? null : declaredLinks((options.fromPaste as Fields | null)?.links)
                            const fromPaste = links
                                ? (text: string) => {
                                      const link = pastedLink(text, links)
                                      return link === null ? null : [link]
                                  }
                                : undefined
                            const widget: FenceWidget = {
                                // The last height the widget's own frame said, kept: the editor asks at each redraw and cannot wait.
                                height: (fence) => fenceHeights.get(fenceKey(fence)) ?? FENCE_HEIGHT_DEFAULT,
                                mount(host: HTMLElement, mountedWith: FenceContext) {
                                    let current = mountedWith
                                    const copy = () => ({
                                        info: current.info,
                                        body: [...current.body],
                                        document: current.document,
                                        ordinal: current.ordinal,
                                        ...(current.editing === undefined ? {} : { editing: current.editing }),
                                        writable: current.writable,
                                        dark: current.dark,
                                        onScreen: current.onScreen,
                                        presentation: current.presentation,
                                    })
                                    /** The player the Client is showing above this fence's frame, when it shows one. */
                                    let player: { src: string; title: string; shown: ReturnType<FramedDeps['showPlayer']> } | undefined
                                    const surface = openSurface({ kind: 'fence', info }, host, copy, {
                                        'fence.showPlayer': {
                                            args: ['object'],
                                            run(playerArgs) {
                                                const { src, title, size } = playerAsked(playerArgs[0] as Fields)
                                                // Throws for any address that is not one video's at a player the Client frames.
                                                const attributes = frameAttributes({ src, title })
                                                // The same video, asked for again, is sized again and plays on: building it again would start it over.
                                                if (player?.src === src && player.title === title) return player.shown.resize(size.height, size.maxWidth)
                                                // A new player loads a page from another site and takes the keyboard: the person's to ask for.
                                                if (!deps.pressed()) throw new Error(`${name} shows a video player only when a person presses something.`)
                                                player?.shown.hide()
                                                player = { src, title, shown: deps.showPlayer(host, { attributes, ...size }) }
                                            },
                                        },
                                        'fence.hidePlayer': {
                                            args: [],
                                            run() {
                                                player?.shown.hide()
                                                player = undefined
                                            },
                                        },
                                        'fence.edit': {
                                            args: ['data'],
                                            run(editArgs) {
                                                const asked = Array.isArray(editArgs[0]) ? editArgs[0] : [editArgs[0]]
                                                const edits = asked.map(fenceEdit)
                                                if (edits.length === 0 || edits.includes(null)) throw new Error('A fence’s edit is { kind, line, text } to insert, { kind, line, expect, text } to replace, or { kind, line, expect } to remove.')
                                                return current.edit(edits as FenceEdit[])
                                            },
                                        },
                                        'fence.editAsText': { args: [], run: () => current.editAsText() },
                                        'fence.remove': {
                                            args: ['object?'],
                                            run(removeArgs) {
                                                const notice = (removeArgs[0] as Fields | undefined)?.notice
                                                const removed = current.remove()
                                                // The widget's frame went with the block, so the page says what the widget asked it to.
                                                if (removed && typeof notice === 'string' && notice.trim() !== '') context.notify(notice)
                                                return removed
                                            },
                                        },
                                        'fence.resized': {
                                            args: ['number'],
                                            run(heightArgs) {
                                                const height = clampHeight(heightArgs[0] as number)
                                                const key = fenceKey(current)
                                                if (fenceHeights.get(key) === height) return
                                                fenceHeights.set(key, height)
                                                current.resized()
                                            },
                                        },
                                        'fence.takeFocus': {
                                            args: [],
                                            run() {
                                                const take = current.takeFocus()
                                                // The widget is to take the keyboard: its frame takes it first, or a focus inside the frame is not the page's.
                                                if (take) surface.focus()
                                                return take
                                            },
                                        },
                                        'fence.openInTab': { args: [], run: () => current.openInTab() },
                                        'fence.openWindow': { args: [], run: () => current.openWindow() },
                                        'fence.closeWindow': { args: [], run: () => current.closeWindow() },
                                    })
                                    return {
                                        update(next: FenceContext) {
                                            current = next
                                            surface.push()
                                        },
                                        destroy() {
                                            player?.shown.hide()
                                            surface.stop()
                                        },
                                        // The widget is its frame: a node inside the host is the frame itself.
                                        owns: (node: Node) => host.contains(node),
                                    }
                                },
                            }
                            tools.keep(
                                context.editor.registerFence(info, widget, {
                                    ...(typeof options.title === 'string' ? { title: options.title } : {}),
                                    ...(publish ? { publish } : {}),
                                    ...(quote ? { quote } : {}),
                                    ...(fromPaste ? { fromPaste } : {}),
                                }),
                            )
                        },
                    },
                    'journalPanels.register': {
                        args: ['object'],
                        adds: true,
                        run(args, tools) {
                            const id = (args[0] as Fields).id
                            if (typeof id !== 'string') throw new Error('A Journal Panel needs an id.')
                            tools.keep(
                                context.journalPanels.register({
                                    id,
                                    mount(element, props) {
                                        let onScreen = props.visibility.onScreen
                                        const surface = openSurface({ kind: 'journal-panel', id }, element, () => ({ day: props.day, ...(props.panelId === undefined ? {} : { panelId: props.panelId }), onScreen }), {}, true)
                                        const unwatch = props.visibility.subscribe((next) => {
                                            onScreen = next
                                            surface.push()
                                        })
                                        return {
                                            destroy() {
                                                unwatch()
                                                surface.stop()
                                            },
                                        }
                                    },
                                }),
                            )
                        },
                    },
                    'settingsSections.declare': {
                        args: ['list'],
                        run(args) {
                            sections = (args[0] as unknown[]).flatMap((raw): SettingsSection[] => {
                                const { id, tab } = (raw ?? {}) as Fields
                                // Refused whole, so the extension hears why rather than missing a section.
                                if (typeof id !== 'string' || (tab !== 'extension' && tab !== 'agents')) throw new Error('A settings section needs an id, and a tab of "extension" or "agents".')
                                // The section's own context is the frame's: the Client hands this `mount` an element and nothing more.
                                return [{ id, tab: tab as SettingsSectionTab, mount: (element) => ({ destroy: openSurface({ kind: 'settings', id }, element, () => ({}), {}, true).stop }) }]
                            })
                            report.changed()
                        },
                    },
                },
                // The code ran: what `activate` added is in place, and the host may say the extension runs.
                () => {
                    if (!stopped) report.started()
                },
            )

            // Each declared View, supplied now: its frame starts where the View is mounted.
            for (const declared of manifest.views ?? []) {
                const view: ViewContribution = {
                    mount(element: HTMLElement, props: ViewMountProps): MountedView {
                        let current = props
                        let onScreen = props.visibility.onScreen
                        // The desktop mounts every tab as a graph opens. A View behind another starts its
                        // frame the first time it is on screen, so a graph opens with no frame nobody sees.
                        const surface = openSurface(
                            { kind: 'view', viewKind: declared.kind, target: props.view.target },
                            element,
                            () => ({ target: current.view.target, ...(current.panelId === undefined ? {} : { panelId: current.panelId }), onScreen }),
                            {},
                            false,
                            !onScreen,
                        )
                        const unwatch = props.visibility.subscribe((next) => {
                            onScreen = next
                            if (next) surface.start()
                            surface.push()
                        })
                        return {
                            update(next) {
                                current = next
                                surface.push()
                            },
                            destroy() {
                                unwatch()
                                surface.stop()
                            },
                        }
                    },
                }
                context.views.register(declared.kind, view)
            }

            return () => {
                stopped = true
                framedSections.delete(context)
                if (running === context) running = undefined
                for (const stop of [...stops].reverse()) stop()
                stops.clear()
            }
        },
    }
}
