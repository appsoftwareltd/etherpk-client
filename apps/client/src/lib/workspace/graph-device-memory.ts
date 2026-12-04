/**
 * Removing a graph from this browser: everything the browser holds for it, and nothing else.
 *
 * A graph leaves more behind than its registry record. A synced graph has its Local Cache (the
 * documents and the outbox of unsent changes) and a link to its mirror folder; every graph has a
 * search index, the records extensions keep for it (an [[Agent Chat]]'s chats, ADR 0147), and a
 * set of localStorage entries the workspace keeps per graph, of which
 * [[Recents]] and the [[Layout]] carry document titles and the image footprints picture
 * references (`image-footprints.ts`). Forget and "Remove synced graphs from this
 * browser" both come through here, so the list lives in one place. A folder graph's own files
 * are the person's and are never touched; neither is a mirror folder's content.
 *
 * Unsent changes are the caller's to settle first (`discardUnlessUnsent`): deleting the Local
 * Cache deletes them.
 */
import { BACKLINKS_PREFERENCES_KEY_PREFIX } from '#lib/document/backlinks-preferences.js'
import { discardIndexPool } from '#lib/document/index-pool-discard.js'
import { localProtectionKey } from '#lib/document/protection/protection-store.js'
import { SPELLING_LANGUAGES_KEY_PREFIX } from '#lib/document/spelling/languages.js'
import { TASK_FILTER_KEY_PREFIX } from '#lib/document/task-filter-store.js'
import { foldMemoryKey, foldMemoryKeysIn } from '#lib/document/view/augmentations/fold-memory.js'
import { imageFootprintsKey } from '#lib/document/view/augmentations/image-footprints.js'
import { LOCAL_LAYOUT_KEY_PREFIX } from '#lib/layout/store.js'
import { READING_POSITIONS_KEY_PREFIX } from '#lib/navigation/reading-positions.js'
import { RECENTS_KEY_PREFIX } from '#lib/navigation/recents.js'
import {
    clearLastGraphId,
    createIdbGraphRegistry,
    forgetMirrorFolder,
    getLastGraphId,
    type GraphRecord,
    readMirrorFolder,
} from '#lib/storage/index.js'
import { releaseFolder } from '#lib/storage/release-folder.js'
import { FOLDER_PATH_KEY_PREFIX, FOLDER_PATH_SKIPPED_KEY_PREFIX } from '#lib/storage/fs/folder-path.js'
import { deleteGraphCache } from '#lib/sync/local-cache.js'
import { deleteAssetCopies } from '#lib/storage/synced/asset-copies.js'
import { deleteGraphRecords } from '#lib/extensions/graph-records.js'

import { APP_APPROVED_KEY_PREFIX, APP_STARTING_KEY_PREFIX } from '#lib/document/view/app/app-run-memory.js'

import { COPY_EXCLUSIONS_KEY_PREFIX, LAST_PUBLICATION_KEY_PREFIX, SETTINGS_TAB_KEY_PREFIX } from './device-memory'

/** Every localStorage key the Client keeps for one graph. */
export function graphDeviceMemoryKeys(graphId: string): string[] {
    return [
        `${RECENTS_KEY_PREFIX}${graphId}`,
        `${LOCAL_LAYOUT_KEY_PREFIX}${graphId}`,
        `${READING_POSITIONS_KEY_PREFIX}${graphId}`,
        `${BACKLINKS_PREFERENCES_KEY_PREFIX}${graphId}`,
        `${TASK_FILTER_KEY_PREFIX}${graphId}`,
        `${SETTINGS_TAB_KEY_PREFIX}${graphId}`,
        `${LAST_PUBLICATION_KEY_PREFIX}${graphId}`,
        `${COPY_EXCLUSIONS_KEY_PREFIX}${graphId}`,
        `${SPELLING_LANGUAGES_KEY_PREFIX}${graphId}`,
        localProtectionKey(graphId),
        `${FOLDER_PATH_KEY_PREFIX}${graphId}`,
        `${FOLDER_PATH_SKIPPED_KEY_PREFIX}${graphId}`,
        imageFootprintsKey(graphId),
        foldMemoryKey(graphId),
        `${APP_APPROVED_KEY_PREFIX}${graphId}`,
        `${APP_STARTING_KEY_PREFIX}${graphId}`,
    ]
}

export interface ForgetGraphDeps {
    storage: Storage | undefined
    deleteGraphCache(graphId: string): Promise<void>
    /** The graph's kept asset copies and queued uploads (ADR 0143). */
    deleteAssetCopies(graphId: string): Promise<void>
    /** What extensions keep on this device for the graph, an Agent Chat's chats among them (ADR 0147). */
    deleteExtensionRecords(graphId: string): Promise<void>
    /** Not awaited by the default: a tab that still holds the index keeps it until the next sweep. */
    discardIndex(graphId: string): void
    forgetMirrorFolder(graphId: string): Promise<void>
    removeRecord(graphId: string): Promise<void>
    lastGraphId(): string | null
    clearLastGraphId(): void
}

const browserDeps = (): ForgetGraphDeps => ({
    storage: globalThis.localStorage,
    deleteGraphCache,
    deleteAssetCopies,
    deleteExtensionRecords: deleteGraphRecords,
    discardIndex: (graphId) => {
        void discardIndexPool(graphId).catch((error) =>
            console.warn('[index] could not discard the search index of', graphId, error),
        )
    },
    forgetMirrorFolder: async (graphId) => {
        const mirror = await readMirrorFolder(graphId)
        await forgetMirrorFolder(graphId)
        await releaseFolder(mirror?.handle)
    },
    removeRecord: async (graphId) => {
        const registry = createIdbGraphRegistry()
        const graph = await registry.getGraph(graphId)
        await registry.removeGraph(graphId)
        await releaseFolder(graph?.handle)
    },
    lastGraphId: getLastGraphId,
    clearLastGraphId,
})

/**
 * Remove `record`'s graph from this browser. The record goes after the data it points at, so a
 * failure part-way leaves a record the next attempt can find again rather than orphaned data.
 */
export async function forgetGraphOnDevice(
    record: Pick<GraphRecord, 'id' | 'backend'>,
    deps: ForgetGraphDeps = browserDeps(),
): Promise<void> {
    if (record.backend === 'server') {
        await deps.deleteGraphCache(record.id)
        await deps.deleteAssetCopies(record.id)
        await deps.forgetMirrorFolder(record.id)
    }
    await deps.deleteExtensionRecords(record.id)
    deps.discardIndex(record.id)
    forgetGraphDeviceMemory(record.id, deps.storage)
    await deps.removeRecord(record.id)
    if (deps.lastGraphId() === record.id) deps.clearLastGraphId()
}

/** Remove the localStorage entries the Client keeps for one graph. Best effort: a blocked store is skipped. */
export function forgetGraphDeviceMemory(graphId: string, storage: Storage | undefined = globalThis.localStorage): void {
    try {
        for (const key of graphDeviceMemoryKeys(graphId)) storage?.removeItem(key)
        // The folds have a key for each document, under the graph's (fold-memory.ts).
        if (storage) for (const key of foldMemoryKeysIn(storage, graphId)) storage.removeItem(key)
    } catch {
        /* storage blocked */
    }
}
