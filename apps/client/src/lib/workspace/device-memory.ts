/**
 * Small per-device, per-graph conveniences the workspace remembers between visits, in
 * localStorage beside [[Recents]] and the folder path (ADR 0013): never synced, never in an
 * Export, and nothing breaks when the store is blocked or empty.
 *
 * - The Settings modal's last tab, so someone working on a publication is not sent back to
 *   General for every edit (2026-09-19).
 * - The publication last published from this device, so the Publish command can run it again
 *   without asking which.
 * - The keys last chosen in the Add frontmatter dialog, so it opens ticked the way the person
 *   works rather than at the defaults every time.
 * - Whether the graph's [[Local Mirror]] and its [[Export]] exclude [[Protected Document]]s
 *   (ADR 0216). A setting, where the rest are conveniences: a choice that could not be kept is
 *   reported, since the next session would otherwise copy what the person asked to keep out.
 */

import { ADDABLE_KEYS, type AddableKey, DEFAULT_ADD_FRONTMATTER_KEYS } from '#lib/document/frontmatter/add-frontmatter.js'

export const SETTINGS_TAB_KEY_PREFIX = 'etherpk-settings-tab:'
export const LAST_PUBLICATION_KEY_PREFIX = 'etherpk-last-publication:'
export const ADD_FRONTMATTER_KEYS_PREFIX = 'etherpk-add-frontmatter-keys:'
export const COPY_EXCLUSIONS_KEY_PREFIX = 'etherpk-copy-exclusions:'

export const SETTINGS_TABS = ['general', 'share', 'spelling', 'protection', 'mirror', 'agents', 'publish', 'extensions', 'install', 'maintenance'] as const
export type SettingsTab = (typeof SETTINGS_TABS)[number]

function read(key: string, storage: Storage | undefined): string | null {
    try {
        const raw = storage?.getItem(key)?.trim()
        return raw ? raw : null
    } catch {
        return null
    }
}

function write(key: string, value: string, storage: Storage | undefined): void {
    // Best-effort: a blocked or full store must not break the action that remembered the value.
    try {
        if (value.trim() === '') storage?.removeItem(key)
        else storage?.setItem(key, value.trim())
    } catch {
        /* storage blocked */
    }
}

/** The tab the Settings modal was last on for this graph, or null when unknown or not a tab. */
export function readSettingsTab(graphId: string, storage: Storage | undefined = globalThis.localStorage): SettingsTab | null {
    const raw = read(`${SETTINGS_TAB_KEY_PREFIX}${graphId}`, storage)
    return raw && (SETTINGS_TABS as readonly string[]).includes(raw) ? (raw as SettingsTab) : null
}

export function writeSettingsTab(graphId: string, tab: SettingsTab, storage: Storage | undefined = globalThis.localStorage): void {
    write(`${SETTINGS_TAB_KEY_PREFIX}${graphId}`, tab, storage)
}

/** The id of the publication last published from this device for the graph, or null. */
export function readLastPublication(graphId: string, storage: Storage | undefined = globalThis.localStorage): string | null {
    return read(`${LAST_PUBLICATION_KEY_PREFIX}${graphId}`, storage)
}

/** Remember the publication just published; blank forgets it. */
export function writeLastPublication(graphId: string, publicationId: string, storage: Storage | undefined = globalThis.localStorage): void {
    write(`${LAST_PUBLICATION_KEY_PREFIX}${graphId}`, publicationId, storage)
}

/** The keys to tick when the Add frontmatter dialog opens: the last choice, or the usual ones. */
export function readAddFrontmatterKeys(graphId: string, storage: Storage | undefined = globalThis.localStorage): AddableKey[] {
    const raw = read(`${ADD_FRONTMATTER_KEYS_PREFIX}${graphId}`, storage)
    if (raw === null) return [...DEFAULT_ADD_FRONTMATTER_KEYS]
    const chosen = raw.split(',')
    // Only keys the dialog knows, in its own order: a stale or edited value cannot tick nonsense.
    return ADDABLE_KEYS.filter((key) => chosen.includes(key))
}

export function writeAddFrontmatterKeys(graphId: string, keys: readonly AddableKey[], storage: Storage | undefined = globalThis.localStorage): void {
    write(`${ADD_FRONTMATTER_KEYS_PREFIX}${graphId}`, keys.join(','), storage)
}

/**
 * Whether each copy of a synced graph excludes its [[Protected Document]]s (ADR 0216): the
 * [[Local Mirror]]'s folder and an [[Export]]'s zip, chosen apart, because switching one off for a
 * single complete zip must not write the protected files into a folder that commits itself.
 */
export interface CopyExclusions {
    mirror: boolean
    export: boolean
}

const COPY_KINDS = ['mirror', 'export'] as const

/** What this device holds for the graph. Both are off until switched on, and when the store cannot be read. */
export function readCopyExclusions(graphId: string, storage: Storage | undefined = globalThis.localStorage): CopyExclusions {
    const chosen = (read(`${COPY_EXCLUSIONS_KEY_PREFIX}${graphId}`, storage) ?? '').split(',')
    return { mirror: chosen.includes('mirror'), export: chosen.includes('export') }
}

/**
 * Keep the choice for the graph on this device. Resolves false when it could not be kept (no
 * store, or a blocked or full one), so the caller can say that the choice lasts for this tab only.
 */
export function writeCopyExclusions(graphId: string, exclusions: CopyExclusions, storage: Storage | undefined = globalThis.localStorage): boolean {
    if (!storage) return false
    const key = `${COPY_EXCLUSIONS_KEY_PREFIX}${graphId}`
    const value = COPY_KINDS.filter((kind) => exclusions[kind]).join(',')
    try {
        if (value === '') storage.removeItem(key)
        else storage.setItem(key, value)
        return true
    } catch {
        return false
    }
}

/** The graph a storage key holds the copy exclusions of, or null for any other key: how a `storage` event from another tab is read. */
export function copyExclusionsGraphOf(key: string | null): string | null {
    return key?.startsWith(COPY_EXCLUSIONS_KEY_PREFIX) ? key.slice(COPY_EXCLUSIONS_KEY_PREFIX.length) : null
}
