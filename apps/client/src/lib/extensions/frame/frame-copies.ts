/**
 * What an extension in frames reads at once (ADR 0236): the values the Client copies into each of
 * the extension's frames as it starts, and pushes at each change, so `settings.get`, `theme.isDark`
 * and the like answer in a frame as they do in the page.
 *
 * Only the extension's own: its settings, what it stored on this device and with the person, and a
 * few facts of the Client that every extension may read. The keys are the Frame Runtime's `COPY`.
 */
import type { ExtensionContext, ExtensionManifest } from '@appsoftwareltd/etherpk-extension-api'
import { PLAYER_FRAME_HOSTS } from '@appsoftwareltd/etherpk-shared/frame-hosts'

import { extensionDataKey } from '#lib/person-settings/person-settings.js'

import type { ClientServices } from '../services'

export interface FrameCopiesDeps {
    id: string
    manifest: ExtensionManifest
    /** What the extension's stored values are kept under (`storagePrefixOf`). */
    storagePrefix: string
    context: ExtensionContext
    client: Pick<ClientServices, 'storage' | 'settings'>
    /** The Client's `--gk-*` tokens as the page has them now, by name. */
    tokens(): Record<string, string>
    /** What the extension's parts share while the graph is open (`context.shared`). */
    shared(): Record<string, unknown>
    /** The page's own type: what a View in the page inherits and a frame is handed. */
    look(): { fontFamily: string; fontSize: string; lineHeight: string; color: string }
    /** Hear the window change size, where the layout may change between desktop and phone. Returns the unsubscribe. */
    onResize(listener: () => void): () => void
    /** Run after the page has drawn again, where the theme's tokens have their new values. */
    afterPaint(run: () => void): void
}

export interface FrameCopies {
    /** Every copy as it stands now. */
    snapshot(): Record<string, unknown>
    /** Read one copy again and tell the listeners if it changed: after the extension wrote through a frame. */
    refresh(key: string): void
    /** Hear a copy change. Returns the unsubscribe. */
    subscribe(listener: (key: string, value: unknown) => void): () => void
    /** Stop listening to the Client. */
    stop(): void
}

function parsed(raw: string | null | undefined): unknown {
    if (raw === null || raw === undefined) return undefined
    try {
        return JSON.parse(raw)
    } catch {
        return undefined
    }
}

export function createFrameCopies(deps: FrameCopiesDeps): FrameCopies {
    const { id, context, client } = deps
    const storagePrefix = deps.storagePrefix
    const dataPrefix = extensionDataKey(id, '')
    const readsDocuments = (deps.manifest.permissions ?? []).includes('documents.read')

    const readers: Record<string, () => unknown> = {
        settings: () => Object.fromEntries((deps.manifest.settings ?? []).map((setting) => [setting.id, context.settings.get(setting.id)])),
        storage() {
            const stored: Record<string, unknown> = {}
            const storage = client.storage
            try {
                for (let n = 0; storage && n < storage.length; n++) {
                    const key = storage.key(n)
                    if (key?.startsWith(storagePrefix)) stored[key.slice(storagePrefix.length)] = parsed(storage.getItem(key))
                }
            } catch {
                // A browser refusing storage keeps nothing, which the API allows.
            }
            return stored
        },
        personStorage: () => Object.fromEntries(client.settings.keys(dataPrefix).map((key) => [key.slice(dataPrefix.length), parsed(client.settings.get(key))])),
        theme: () => ({ dark: context.theme.isDark() }),
        tokens: () => deps.tokens(),
        look: () => deps.look(),
        shared: () => ({ ...deps.shared() }),
        // The name of the document in front is a document's name: told only to an extension that may read documents.
        layout: () => ({ desktop: context.layout.isDesktop(), activeDocument: readsDocuments ? context.layout.activeDocument() : null }),
        auth: () => ({ redirectUri: context.auth.redirectUri }),
        embeds: () => ({ frameHosts: [...PLAYER_FRAME_HOSTS] }),
    }

    const last = new Map<string, string>()
    const listeners = new Set<(key: string, value: unknown) => void>()
    const read = (key: string): unknown => {
        const value = readers[key]()
        last.set(key, JSON.stringify(value))
        return value
    }
    const refresh = (key: string) => {
        if (!Object.hasOwn(readers, key)) return
        const before = last.get(key)
        const value = readers[key]()
        const now = JSON.stringify(value)
        if (now === before) return
        last.set(key, now)
        for (const listener of listeners) listener(key, value)
    }

    const stops = [
        context.settings.subscribe(() => {
            refresh('settings')
            refresh('personStorage')
        }),
        context.events.on('theme:changed', () => {
            refresh('theme')
            // The tokens take their new values once the page has drawn with the new theme.
            deps.afterPaint(() => {
                refresh('tokens')
                refresh('look')
            })
        }),
        context.events.on('document:active-changed', () => refresh('layout')),
        deps.onResize(() => refresh('layout')),
    ]

    return {
        snapshot: () => Object.fromEntries(Object.keys(readers).map((key) => [key, read(key)])),
        refresh,
        subscribe(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
        stop() {
            for (const stop of stops.splice(0)) stop()
            listeners.clear()
        },
    }
}
