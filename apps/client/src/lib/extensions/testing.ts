/**
 * Stand-ins for the extension host's tests: a Storage over a map, and the services a workspace
 * would give, over the Client's real registries and bus. Imported by tests only.
 */
import { vi } from 'vitest'

import { createCommandRegistry, createContributionRegistry, createEventBus } from '#lib/surface/index.js'

import { createPersonSettings, type PersonSettings } from '#lib/person-settings/person-settings.js'

import { extensionPersonalRecords, memoryPersonalRecords } from './personal-records'
import type { ClientServices, GraphServices } from './services'
import type { TrustedMarkup } from '#lib/security/trusted-types.js'

/** A Storage over a plain map, as localStorage behaves. */
export function memoryStorage(initial: Record<string, string> = {}): Storage {
    const values = new Map(Object.entries(initial))
    return {
        get length() {
            return values.size
        },
        clear: () => values.clear(),
        getItem: (key) => values.get(key) ?? null,
        key: (index) => [...values.keys()][index] ?? null,
        removeItem: (key) => void values.delete(key),
        setItem: (key, value) => void values.set(key, value),
    }
}

/** One open graph's services over fresh registries, with the chords already bound listed. */
export function fakeGraphServices(graphId = 'g1') {
    const bindings: { key: string; command: string }[] = [{ key: 'Alt+J', command: 'document.openTodayJournal' }]
    const indexListeners = new Set<() => void>()
    const personalRecordsBackend = memoryPersonalRecords()
    const services: GraphServices = {
        graphId,
        commands: createCommandRegistry(),
        contributions: createContributionRegistry(),
        events: createEventBus(graphId),
        index: {
            allConcepts: () => [],
            linkGraph: async () => ({ concepts: [], links: [] }),
            onUpdated: (listener) => {
                indexListeners.add(listener as () => void)
                return () => indexListeners.delete(listener as () => void)
            },
        },
        layout: { openView: vi.fn(), closeView: vi.fn(), reveal: vi.fn(), openDocument: vi.fn(), activeFile: () => null, activeDocument: () => null, isDesktop: () => true, isDraft: () => false, openWindow: vi.fn(() => ({ close: vi.fn() })) },
        concepts: { key: (name) => name.toLowerCase(), canonicalName: (name) => name },
        keybindings: {
            add(binding) {
                if (bindings.some((bound) => bound.key === binding.key)) throw new Error(`${binding.key} is bound already.`)
                bindings.push(binding)
                return () => void bindings.splice(bindings.indexOf(binding), 1)
            },
        },
        notify: vi.fn(),
        menuTask: () => null,
        isProtected: () => false,
        documents: {
            list: vi.fn(async () => ({ documents: [], total: 0, hasMore: false })),
            read: vi.fn(async () => null),
            links: vi.fn(async () => null),
            search: vi.fn(async () => ({ results: [], total: 0, hasMore: false })),
            backlinks: vi.fn(async () => null),
            formatGuide: () => '### Document syntax',
            tasks: vi.fn(async () => ({ tasks: [], total: 0, hasMore: false })),
        },
        records: (extensionId) => {
            const kept = new Map<string, unknown>()
            const at = (key: string) => `${extensionId}:${key}`
            return {
                get: async <T>(key: string) => kept.get(at(key)) as T | undefined,
                set: async (key, value) => void kept.set(at(key), value),
                remove: async (key) => void kept.delete(at(key)),
                keys: async () => [...kept.keys()].map((key) => key.slice(extensionId.length + 1)).sort(),
            }
        },
        personalRecords: (extensionId) => extensionPersonalRecords(personalRecordsBackend, extensionId),
        quotes: { mount: vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() })) },
        nameFilters: { mount: vi.fn(() => ({ set: vi.fn(), destroy: vi.fn() })) },
        embeddedEditors: { mount: vi.fn(() => ({ set: vi.fn(), focus: vi.fn(() => true), text: vi.fn(() => ''), shownLine: vi.fn(() => null), addFile: vi.fn(async () => {}), destroy: vi.fn() })) },
        assets: {
            prepareImage: vi.fn(async (image: Blob) => image),
            saveImage: vi.fn(async () => '![image](assets/image.webp)'),
            storeImage: vi.fn(async () => ({ stored: true as const, ref: 'assets/image.webp', markdown: '![image](assets/image.webp)' })),
            describe: vi.fn(() => null),
            imageUrl: vi.fn(async () => null),
            viewImages: vi.fn(async () => {}),
        },
        editor: {
            insertBlock: vi.fn(() => true),
            openPanel: vi.fn(() => null),
            blockAtCaret: vi.fn(() => null),
            replaceBlock: vi.fn(async (place: { document: string }) => ({ where: 'in-place' as const, document: place.document, line: 0 })),
        },
        journal: { add: vi.fn(async () => '2026-11-03') },
    }
    return { services, bindings, indexListeners }
}

/** The Client's services, drawing every icon as a tag that names it. */
export function fakeClientServices(storage: Storage = memoryStorage(), settings: PersonSettings = createPersonSettings(() => memoryStorage())): ClientServices {
    return {
        clientVersion: '0.8.54',
        dev: false,
        isDark: () => false,
        // A stand-in for trusted markup: tests read it as the string it is underneath.
        iconSvg: (name) => `<svg data-icon="${name}"/>` as unknown as TrustedMarkup,
        storage,
        settings,
        dialogs: {
            prompt: vi.fn(async () => undefined),
            choose: vi.fn(async () => undefined),
            pickDate: vi.fn(async () => undefined),
            form: vi.fn(async () => undefined),
            editBlock: vi.fn(async () => undefined),
            frame: vi.fn(() => ({ set: vi.fn(), destroy: vi.fn() })),
        },
        // A sign-in that the service answers at once, with a code and the state it was given.
        signIn: {
            redirectUri: 'https://client.example/extension-sign-in',
            authorize: vi.fn(async (url: string) => ({ code: 'c1', state: new URL(url).searchParams.get('state') ?? '' })),
        },
    }
}

/**
 * A synced graph holding `pages`, written on one device and read on another over the loopback relay:
 * what an extension's test of its writes on a synced graph starts from. `here` is the device the
 * extension runs on, which has not read any page yet. The test imports `fake-indexeddb/auto` first,
 * for each device's Local Cache. Loaded on first use, so other tests do not load the sync engine.
 */
export async function syncedGraphOnTwoDevices(pages: Record<string, string>) {
    const [{ createGraphKeyring }, { createLoopbackRelay }, fixture] = await Promise.all([
        import('#lib/crypto/index.js'),
        import('#lib/sync/loopback-relay.js'),
        import('#lib/storage/synced/sync-device-fixture.js'),
    ])
    const relay = createLoopbackRelay()
    const keyring = createGraphKeyring(`extension-${crypto.randomUUID()}`)
    const elsewhere = await fixture.device(relay, keyring)
    for (const [name, text] of Object.entries(pages)) await elsewhere.store.createPage(name, text)
    await elsewhere.graph.flushAll()
    const here = await fixture.device(relay, keyring)
    const names = Object.keys(pages).sort()
    await fixture.eventually(() => {
        if (here.store.listIdentities().map((identity) => identity.concept).sort().join('\n') !== names.join('\n')) throw new Error('the pages have not reached this device yet')
    })
    /** `name`'s text as the other device holds it, once this device's writes have reached it. */
    async function textElsewhere(name: string): Promise<string> {
        await here.graph.flushAll()
        return fixture.textOf(elsewhere, name)
    }
    return { here: here.store, elsewhere: elsewhere.store, textElsewhere, eventually: fixture.eventually }
}
