/**
 * What a [[Surface Frame]] draws (ADR 0236): the one View, fence widget, Journal Panel or settings
 * section the frame was started for, mounted on the frame's own `<body>` with the props the page
 * around it copies in, and told when they change.
 *
 * The extension's `mount` is the same function it gives the Client in the page. What differs is that
 * a method of its props that writes, such as a fence's `edit`, answers a promise.
 */
import type { ExtensionContext, ExtensionModule, FenceContext, FenceInfo, FenceWidget, FramedInlinePanel, FramedWindow, JournalPanel, ViewContribution, ViewMountProps } from '@appsoftwareltd/etherpk-extension-api'

import type { FrameInit } from '../frame-protocol'
import { COPY } from './frame-context'
import type { RuntimeBridge } from './runtime-bridge'

/** What the extension's code supplied in this frame, for the runtime to draw. */
export interface Supplied {
    views: Map<string, ViewContribution>
    fences: Map<string, FenceWidget>
    journalPanels: Map<string, JournalPanel>
    windows: Map<string, FramedWindow>
    inlinePanels: Map<string, FramedInlinePanel>
}

export const nothingSupplied = (): Supplied => ({ views: new Map(), fences: new Map(), journalPanels: new Map(), windows: new Map(), inlinePanels: new Map() })

/** Where a surface is drawn, and how its height is watched: the frame's own document, but for tests. */
export interface SurfaceHost {
    body: HTMLElement
    /** Call `report` with the content's height now and at each change. Only a surface as tall as its content asks. */
    watchHeight?(report: (height: number) => void): void
}

/** Whether a surface is as tall as its content (a Journal Panel, a settings section) or fills its frame. */
export function surfaceGrows(role: FrameInit['role']): boolean {
    return role.kind === 'journal-panel' || role.kind === 'settings'
}

/** Whether a thing can be seen, as `visibility` hands it to the extension: read from the surface's copy. */
function visibilityOf(bridge: RuntimeBridge) {
    const listeners = new Set<(onScreen: boolean) => void>()
    const now = () => bridge.copy<{ onScreen?: boolean }>(COPY.surface)?.onScreen ?? true
    let last = now()
    bridge.onCopy(COPY.surface, () => {
        if (now() === last) return
        last = now()
        for (const listener of listeners) listener(last)
    })
    return {
        get onScreen() {
            return now()
        },
        subscribe(listener: (onScreen: boolean) => void) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
    }
}

function mountView(role: FrameInit['role'] & { kind: 'view' }, name: string, bridge: RuntimeBridge, supplied: Supplied, host: SurfaceHost): () => void {
    const view = supplied.views.get(role.viewKind)
    if (!view) throw new Error(`${name} did not supply this View.`)
    const read = () => bridge.copy<{ target: string; panelId?: string }>(COPY.surface) ?? { target: role.target }
    const visibility = visibilityOf(bridge)
    const props = (): ViewMountProps => {
        const now = read()
        return { view: { kind: role.viewKind, target: now.target }, ...(now.panelId === undefined ? {} : { panelId: now.panelId }), visibility }
    }
    let last = JSON.stringify([read().target, read().panelId])
    const mounted = view.mount(host.body, props())
    bridge.onCopy(COPY.surface, () => {
        const key = JSON.stringify([read().target, read().panelId])
        if (key === last) return
        last = key
        mounted.update?.(props())
    })
    return () => mounted.destroy()
}

/** A fence as the page copies it in. */
interface FenceCopy {
    info: string
    body: string[]
    document: string | null
    ordinal: number
    editing?: boolean
    writable: boolean
    dark: boolean
    onScreen: boolean
    presentation: FenceContext['presentation']
}

function mountFence(role: FrameInit['role'] & { kind: 'fence' }, name: string, bridge: RuntimeBridge, supplied: Supplied, host: SurfaceHost): () => void {
    const widget = supplied.fences.get(role.info)
    if (!widget) throw new Error(`${name} did not register the fence "${role.info}".`)
    const read = (): FenceCopy => bridge.copy<FenceCopy>(COPY.surface) ?? { info: role.info, body: [], document: null, ordinal: 0, writable: false, dark: false, onScreen: true, presentation: 'inline' }
    const info = (): FenceInfo => {
        const now = read()
        return { info: now.info, body: now.body, document: now.document, ordinal: now.ordinal, ...(now.editing === undefined ? {} : { editing: now.editing }) }
    }
    /** Tell the page how tall the widget says it is: the page keeps the answer, and asks nothing at once. */
    const reportHeight = () => {
        let height: number
        try {
            height = widget.height(info())
        } catch {
            return
        }
        if (typeof height === 'number' && Number.isFinite(height)) bridge.call('fence.resized', height).catch((error: unknown) => console.error('[extension] the fence could not be resized', error))
    }
    const say = (method: string, ...args: unknown[]) => void bridge.call(method, ...args).catch((error: unknown) => console.error(`[extension] ${method} was refused`, error))
    const context = (): FenceContext => {
        const now = read()
        const asked = {
            ...info(),
            writable: now.writable,
            dark: now.dark,
            onScreen: now.onScreen,
            presentation: now.presentation,
            // A write answers a promise in a frame: whether the page made the change.
            edit: (change: unknown) => bridge.call('fence.edit', change),
            editAsText: () => say('fence.editAsText'),
            // The frame goes with the fence, so what the person is told afterwards is said by the page.
            remove: (options?: unknown) => bridge.call('fence.remove', options),
            resized: reportHeight,
            takeFocus: () => bridge.call('fence.takeFocus'),
            openInTab: () => say('fence.openInTab'),
            openWindow: () => say('fence.openWindow'),
            closeWindow: () => say('fence.closeWindow'),
            // A player is the Client's to build: a frame with no origin can hold none.
            showPlayer: (player: unknown) => bridge.call('fence.showPlayer', player),
            hidePlayer: () => bridge.call('fence.hidePlayer'),
        }
        return asked as unknown as FenceContext
    }
    const mounted = widget.mount(host.body, context())
    reportHeight()
    let last = JSON.stringify(read())
    bridge.onCopy(COPY.surface, () => {
        const now = JSON.stringify(read())
        if (now === last) return
        last = now
        mounted.update(context())
        reportHeight()
    })
    return () => mounted.destroy()
}

function mountJournalPanel(role: FrameInit['role'] & { kind: 'journal-panel' }, name: string, bridge: RuntimeBridge, supplied: Supplied, host: SurfaceHost): () => void {
    const panel = supplied.journalPanels.get(role.id)
    if (!panel) throw new Error(`${name} did not register the Journal Panel "${role.id}".`)
    const now = bridge.copy<{ day: string; panelId?: string }>(COPY.surface) ?? { day: '' }
    const mounted = panel.mount(host.body, { day: now.day, ...(now.panelId === undefined ? {} : { panelId: now.panelId }), visibility: visibilityOf(bridge) })
    return () => mounted.destroy()
}

function mountWindow(role: FrameInit['role'] & { kind: 'window' }, name: string, bridge: RuntimeBridge, supplied: Supplied, host: SurfaceHost): () => void {
    const made = supplied.windows.get(role.name)
    if (!made) throw new Error(`${name} did not register the window "${role.name}".`)
    const mounted = made.mount(host.body, {
        data: bridge.copy<{ data?: unknown }>(COPY.surface)?.data,
        close: (result?: unknown) => void bridge.call('window.close', result).catch((error: unknown) => console.error('[extension] the window was not closed', error)),
        // The page asks this frame before the person closes the window, once the content has asked to be asked.
        onCloseRequest: (handler: () => void) => void bridge.call('window.guardClose', () => handler()).catch((error: unknown) => console.error('[extension] the window could not ask to be asked before it closes', error)),
    })
    return () => mounted.destroy()
}

function mountInlinePanel(role: FrameInit['role'] & { kind: 'inline-panel' }, name: string, bridge: RuntimeBridge, supplied: Supplied, host: SurfaceHost): () => void {
    const made = supplied.inlinePanels.get(role.name)
    if (!made) throw new Error(`${name} did not register the inline panel "${role.name}".`)
    const opened = bridge.copy<{ data?: unknown; document?: string | null }>(COPY.surface)
    /** Something the panel is told to do, which answers nothing: a refusal goes to the console. */
    const tell = (method: string, ...args: unknown[]) => void bridge.call(method, ...args).catch((error: unknown) => console.error(`[extension] the panel's ${method} was refused`, error))
    const mounted = made.mount(host.body, {
        data: opened?.data,
        document: opened?.document ?? null,
        insertBlock: (text: string) => bridge.call<boolean>('panel.insertBlock', text),
        focus: () => tell('panel.focus'),
        resize: (height: number) => tell('panel.resize', height),
        outline: () => bridge.call<string | null>('panel.outline'),
        lineText: () => bridge.call<string | null>('panel.lineText'),
        close: () => tell('panel.close'),
    })
    return () => mounted.destroy()
}

function mountSettings(role: FrameInit['role'] & { kind: 'settings' }, name: string, module: Partial<ExtensionModule>, context: ExtensionContext, host: SurfaceHost): () => void {
    const section = (module.settingsSections ?? []).find((candidate) => candidate.id === role.id)
    if (!section) throw new Error(`${name} has no settings section "${role.id}".`)
    const mounted = section.mount(host.body, { extensionId: context.extensionId, settings: context.settings, personStorage: context.personStorage, auth: context.auth, theme: context.theme, notify: (text) => context.notify(text) })
    return () => mounted.destroy()
}

/** Draw what this frame is for. Throws, in words, when the extension's code supplied nothing for it. Returns the way to take it down. */
export function mountSurface(init: FrameInit, bridge: RuntimeBridge, supplied: Supplied, module: Partial<ExtensionModule>, context: ExtensionContext, host: SurfaceHost): () => void {
    const { role } = init
    const name = init.extension.displayName
    let unmount: () => void
    if (role.kind === 'view') unmount = mountView(role, name, bridge, supplied, host)
    else if (role.kind === 'fence') unmount = mountFence(role, name, bridge, supplied, host)
    else if (role.kind === 'journal-panel') unmount = mountJournalPanel(role, name, bridge, supplied, host)
    else if (role.kind === 'settings') unmount = mountSettings(role, name, module, context, host)
    else if (role.kind === 'window') unmount = mountWindow(role, name, bridge, supplied, host)
    else if (role.kind === 'inline-panel') unmount = mountInlinePanel(role, name, bridge, supplied, host)
    else return () => {}
    if (surfaceGrows(role)) host.watchHeight?.((height) => void bridge.call('surface.height', height).catch((error: unknown) => console.error('[extension] its height could not be told to EtherPK', error)))
    return unmount
}

/** The settings sections a module exports, as the page is told of them: each one's id and tab. */
export function declaredSettingsSections(module: Partial<ExtensionModule>): { id: string; tab: string }[] {
    const sections = Array.isArray(module.settingsSections) ? module.settingsSections : []
    return sections.filter((section) => typeof section?.id === 'string' && typeof section.tab === 'string' && typeof section.mount === 'function').map((section) => ({ id: section.id, tab: section.tab }))
}
