/**
 * Version History that keeps a synced graph's asset store told which files are deleted (ADR 0227):
 * a reference to a Deleted Asset shows the file as missing, never this device's copy of it or the
 * bytes the Sync Server keeps to restore it. Every way a file comes back or is listed goes through
 * here, so the store hears of each: a restore from the Library, an Undo, a version restored with
 * its files, and the Deleted tab's list, which is the whole truth when it arrives.
 */
import type { VersionHistory } from './version-history'

/** What the store is told. `ServerAssetStore` is one. */
export interface DeletedAssetsTracker {
    markRestored(assetId: string): void
    replaceDeleted(assetIds: Iterable<string>): void
}

export function trackingDeletedAssets(history: VersionHistory, tracker: DeletedAssetsTracker): VersionHistory {
    /** The whole list again, after something may have brought files back. */
    const relist = () => void wrapped.deleted().catch(() => undefined)
    const wrapped: VersionHistory = {
        ...history,
        async deleted() {
            const listing = await history.deleted()
            tracker.replaceDeleted(listing.assets.map((asset) => asset.assetId))
            return listing
        },
        async restoreAsset(assetId) {
            const outcome = await history.restoreAsset(assetId)
            if (outcome !== 'gone') tracker.markRestored(assetId)
            return outcome
        },
        async restore(docId, versionId, options) {
            const outcome = await history.restore(docId, versionId, options)
            // A restored version brings back the files it references: which, the list says.
            if (outcome.kind === 'restored') relist()
            return outcome
        },
        async removeAll() {
            const removed = await history.removeAll()
            tracker.replaceDeleted([])
            return removed
        },
    }
    return wrapped
}
