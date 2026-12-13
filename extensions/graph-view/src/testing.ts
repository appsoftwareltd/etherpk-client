/**
 * Test support: an extension context over plain maps, recording what the Graph View adds, as the
 * Client would hold it. Only the Extension API's types are used, as an extension built outside
 * the Client can only use them. Imported by tests only.
 */
import type { ContextMenuItem, ExtensionContext, FramedExtensionContext, IconMarkup, Keybinding, MenuTarget, ViewContribution, ViewRef } from '@appsoftwareltd/etherpk-extension-api'
import { declaredCondition } from '@appsoftwareltd/etherpk-extension-api'
import { vi } from 'vitest'

export function fakeContext(options: { desktop?: boolean } = {}) {
    const views = new Map<string, ViewContribution>()
    const commands = new Map<string, (arg?: unknown) => unknown>()
    const rows: ContextMenuItem[] = []
    const keybindings: Keybinding[] = []
    const layout = {
        openView: vi.fn<(view: ViewRef, options?: { inPaneOf?: string; beside?: string }) => void>(),
        closeView: vi.fn<(view: ViewRef) => void>(),
        reveal: vi.fn<(kind: string) => void>(),
        openDocument: vi.fn<(concept: string, options?: { line?: number; inPaneOf?: string; beside?: string }) => void>(),
        activeDocument: () => null,
        activeFile: () => null,
        isDesktop: () => options.desktop ?? true,
        isDraft: () => false,
        openWindow: vi.fn(() => ({ close: () => {} })),
    }
    // What the extension's parts share: in these tests, one part.
    const sharedValues = new Map<string, unknown>()
    const sharedListeners = new Set<() => void>()
    const shared: ExtensionContext['shared'] = {
        get: <T>(key: string) => sharedValues.get(key) as T | undefined,
        set(key, value) {
            if (value === null || value === undefined) sharedValues.delete(key)
            else sharedValues.set(key, value)
            for (const listener of [...sharedListeners]) listener()
        },
        subscribe(listener) {
            sharedListeners.add(listener)
            return () => sharedListeners.delete(listener)
        },
    }
    // The context a page would give. A frame's differs in the few members that answer a promise there (below).
    const whole: ExtensionContext = {
        extensionId: 'graph-view',
        graphId: 'g1',
        clientVersion: '0.8.54',
        dev: false,
        part: 'extension',
        conditions: { set: () => {} },
        shared,
        views: {
            register(kind, view) {
                views.set(kind, view)
                return () => views.delete(kind)
            },
            setBadge: () => {},
        },
        commands: {
            register(id, handler) {
                commands.set(id, handler)
                return () => commands.delete(id)
            },
            execute: async (id, arg) => commands.get(id)?.(arg),
            has: (id) => commands.has(id),
        },
        contextMenu: {
            register(item) {
                rows.push(item)
                return () => rows.splice(rows.indexOf(item), 1)
            },
            taskOf: () => null,
        },
        commandMenu: { register: () => () => {} },
        graphSidebar: { register: () => () => {} },
        commandBar: { register: () => () => {} },
        journalPanels: { register: () => () => {} },
        journal: {
            add: async () => {
                throw new Error('No journal is written in these tests.')
            },
        },
        keybindings: {
            register(binding) {
                keybindings.push(binding)
                return () => keybindings.splice(keybindings.indexOf(binding), 1)
            },
        },
        contributions: { register: () => () => {}, unregister: () => {}, get: () => undefined, has: () => false, list: () => [] },
        events: { on: () => () => {} },
        index: { allConcepts: () => [], linkGraph: async () => ({ concepts: [], links: [] }), onUpdated: () => () => {} },
        // The Graph View reads no document text, keeps no records and saves no images.
        documents: {
            list: async () => ({ documents: [], total: 0, hasMore: false }),
            read: async () => null,
            links: async () => null,
            search: async () => ({ results: [], total: 0, hasMore: false }),
            backlinks: async () => null,
            formatGuide: () => '',
            tasks: async () => ({ tasks: [], total: 0, hasMore: false }),
        },
        records: { get: async () => undefined, set: async () => {}, remove: async () => {}, keys: async () => [] },
        personalRecords: {
            problem: () => null,
            open: async () => {
                throw new Error('No Personal Records in this test.')
            },
            names: async () => [],
            delete: async () => {},
        },
        quotes: { mount: () => ({ update: () => {}, destroy: () => {} }) },
        annotations: { registerAction: () => () => {} },
        nameFilters: { mount: () => ({ set: () => {}, focus: () => {}, destroy: () => {} }) },
        embeddedEditors: {
            mount: () => {
                throw new Error('No embedded editors in these tests.')
            },
        },
        assets: { prepareImage: async (image) => image, saveImage: async () => null, storeImage: async () => ({ stored: false, reason: 'unused' }), describe: () => null, imageUrl: async () => null, viewImages: async () => {} },
        layout,
        concepts: { key: (name) => name.toLowerCase(), canonicalName: (name) => name },
        storage: { get: () => undefined, set: () => {}, remove: () => {} },
        settings: { get: () => undefined, subscribe: () => () => {}, set: () => {} },
        personStorage: { get: () => undefined, set: () => {}, remove: () => {}, subscribe: () => () => {} },
        auth: {
            redirectUri: 'https://client.example/extension-sign-in',
            authorize: async () => {
                throw new Error('No sign-ins in these tests.')
            },
        },
        theme: { isDark: () => false },
        // A stand-in for the Client's markup: tests read it as the string it is underneath.
        icons: { svg: (name) => `<svg data-icon="${name}"/>` as unknown as IconMarkup },
        notify: vi.fn(),
        // The Graph View draws no fences or panels, asks nothing and shows no frames.
        editor: {
            registerFence: () => () => {},
            insertBlock: () => false,
            openPanel: () => null,
            registerLinkActions: () => () => {},
            blockAtCaret: () => null,
            replaceBlock: async () => {
                throw new Error('No Blocks are written in these tests.')
            },
        },
        dialogs: {
            prompt: async () => undefined,
            choose: async () => undefined,
            pickDate: async () => undefined,
            form: async () => undefined,
            editBlock: async () => undefined,
            frame: () => {
                throw new Error('No dialog frames in these tests.')
            },
        },
        embeds: {
            frameHosts: [],
            frame: () => {
                throw new Error('No frames in these tests.')
            },
        },
    }
    const context = {
        ...whole,
        concepts: { ...whole.concepts, canonicalName: async (name: string) => whole.concepts.canonicalName(name) },
        index: { ...whole.index, allConcepts: async () => whole.index.allConcepts() },
    } as unknown as FramedExtensionContext
    /** The rows a Context Menu raised on `target` would list. */
    const rowsFor = (target: MenuTarget) =>
        rows.filter((row) => {
            if (typeof row.when === 'function') return row.when(target)
            if (typeof row.when !== 'string') return true
            // A declared condition, answered as the Client answers it: from the target's facts.
            const fields = target as { kind: string; concept?: unknown }
            return declaredCondition(row.when)({ kind: fields.kind, concept: typeof fields.concept === 'string' ? fields.concept : undefined, desktop: layout.isDesktop() })
        })
    return { context, views, commands, rows, rowsFor, keybindings, layout }
}
