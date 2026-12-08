/**
 * What the open graph takes on the Sync Server, as the [[Library]] says it under the files.
 *
 * Every member sees the graph's [[Storage Footprint]]: its documents, its files with their
 * thumbnails, and what the graph still keeps of earlier versions and deleted files. The person
 * who owns the graph also sees what all the graphs they own take, against their allowance where
 * there is one, because the allowance is theirs and counts every graph they own.
 *
 * A folder graph has no figure here: its files are on the person's own disk.
 */
import { UNLIMITED_ALLOWANCE, formatBytes, formatUsage } from '@appsoftwareltd/etherpk-shared'

/** The Sync Server's figures for one graph. The last two are absent from a server that keeps no versions. */
export interface GraphStorageFigures {
    docBytes: number
    assetBytes: number
    versionBytes?: number
    deletedAssetBytes?: number
}

/** The part of an account's entitlement this reads. */
export interface OwnedStorage {
    usage: { ownedStorageBytes: number }
    limits: { ownedStorageBytes: number }
}

export interface LibraryStorage {
    /** Everything the graph takes. */
    graphBytes: number
    /** What the graphs this person owns take, and their allowance. Null for anyone but the graph's owner. */
    owned: { usedBytes: number; limitBytes: number } | null
}

export function libraryStorageOf(figures: GraphStorageFigures, account: { entitlement: OwnedStorage } | null, owner: boolean): LibraryStorage {
    return {
        graphBytes: figures.docBytes + figures.assetBytes + (figures.versionBytes ?? 0) + (figures.deletedAssetBytes ?? 0),
        owned: owner && account ? { usedBytes: account.entitlement.usage.ownedStorageBytes, limitBytes: account.entitlement.limits.ownedStorageBytes } : null,
    }
}

/** The sentences under the files: the graph's figure, then the owner's. */
export function storageSentences(storage: LibraryStorage): string[] {
    const sentences = [`This graph uses ${formatBytes(storage.graphBytes)} of storage, with its earlier versions and deleted files.`]
    if (storage.owned) {
        const { usedBytes, limitBytes } = storage.owned
        sentences.push(
            limitBytes >= UNLIMITED_ALLOWANCE
                ? `The graphs you own use ${formatBytes(usedBytes)} in all.`
                : `The graphs you own use ${formatUsage(usedBytes, limitBytes, 'bytes')} in all.`,
        )
    }
    return sentences
}
