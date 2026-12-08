import { describe, expect, it, vi } from 'vitest'

import { trackingDeletedAssets } from './deleted-assets'
import type { DeletedListing, VersionHistory } from './version-history'

const POLICY = { retentionDays: 30, reduction: null, removalPaused: false }
const listing = (...assetIds: string[]): DeletedListing => ({
    documents: [],
    assets: assetIds.map((assetId) => ({ assetId, name: null, size: 1, deletedAt: '2026-12-08T00:00:00Z', removeAt: null })),
    policy: POLICY,
})

function history(overrides: Partial<VersionHistory> = {}): VersionHistory {
    return {
        deleted: async () => listing('a', 'b'),
        restoreAsset: async () => 'restored',
        restore: async () => ({ kind: 'restored', missingAssets: [] }),
        removeAll: async () => ({ versions: 1, assets: 2 }),
        ...overrides,
    } as unknown as VersionHistory
}

describe('trackingDeletedAssets', () => {
    it('tells the store the whole list of deleted files whenever it is read', async () => {
        const tracker = { markRestored: vi.fn(), replaceDeleted: vi.fn() }
        await trackingDeletedAssets(history(), tracker).deleted()
        expect(tracker.replaceDeleted).toHaveBeenCalledWith(['a', 'b'])
    })

    it('tells the store a file is back after a restore, and not after one that found it deleted permanently', async () => {
        const tracker = { markRestored: vi.fn(), replaceDeleted: vi.fn() }
        await trackingDeletedAssets(history(), tracker).restoreAsset('a')
        expect(tracker.markRestored).toHaveBeenCalledWith('a')
        tracker.markRestored.mockClear()
        await trackingDeletedAssets(history({ restoreAsset: async () => 'gone' }), tracker).restoreAsset('b')
        expect(tracker.markRestored).not.toHaveBeenCalled()
    })

    it('reads the list again after a version is restored with its files', async () => {
        const tracker = { markRestored: vi.fn(), replaceDeleted: vi.fn() }
        const deleted = vi.fn(async () => listing('b'))
        await trackingDeletedAssets(history({ deleted }), tracker).restore('doc', 'v1')
        await vi.waitFor(() => expect(tracker.replaceDeleted).toHaveBeenCalledWith(['b']))
    })

    it('forgets every deleted file when the whole history is removed', async () => {
        const tracker = { markRestored: vi.fn(), replaceDeleted: vi.fn() }
        await trackingDeletedAssets(history(), tracker).removeAll()
        expect(tracker.replaceDeleted).toHaveBeenCalledWith([])
    })
})
