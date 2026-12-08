import { describe, expect, it, vi } from 'vitest'

import { type AssetByteReadiness, type FileDeleteInputs, type ProtectedAssetUsage, planFileDelete } from './asset-delete'
import type { AssetUsage } from './index-db'

/**
 * A delete a person asks for (ADR 0227): a file that documents link to can be deleted, and the
 * references show it as missing. Only being offline, and an index still building before a delete
 * that cannot be undone, refuse.
 */

const used = (...concepts: string[]): AssetUsage => ({ references: concepts.length, documents: concepts.map((concept) => ({ concept, kind: 'page' as const, references: 1 })) })
const ready = async (): Promise<AssetByteReadiness> => ({ ready: true })

function inputs(overrides: Partial<FileDeleteInputs> = {}): FileDeleteInputs {
    return { usage: async () => used(), readiness: ready, permanent: false, ...overrides }
}

describe('planFileDelete', () => {
    it('allows a delete of a file nothing links to, and says it is not linked', async () => {
        expect(await planFileDelete(inputs())).toEqual({ allowed: true, usageKnown: true, documents: [], references: 0, linked: false })
    })

    it('allows a delete of a file documents link to, naming them', async () => {
        const plan = await planFileDelete(inputs({ usage: async () => used('Garden', 'Watering') }))
        expect(plan).toMatchObject({ allowed: true, linked: true, references: 2 })
        expect(plan.documents.map((d) => d.concept)).toEqual(['Garden', 'Watering'])
    })

    it('counts the reference a trash click removes as its own, so a file used only there is not linked', async () => {
        expect((await planFileDelete(inputs({ usage: async () => used('Garden'), ownReferences: 1 }))).linked).toBe(false)
        expect((await planFileDelete(inputs({ usage: async () => used('Garden', 'Watering'), ownReferences: 1 }))).linked).toBe(true)
    })

    it('counts a Quick Note as a link', async () => {
        const plan = await planFileDelete(inputs({ quickNoteReferences: () => 1 }))
        expect(plan).toMatchObject({ allowed: true, linked: true, quickNotes: 1, references: 1 })
    })

    it('reads protected documents, names those it read, and reports those it could not', async () => {
        const hidden: ProtectedAssetUsage = { references: 1, documents: [{ concept: 'Vault', kind: 'page', references: 1 }], locked: 2, unread: 1 }
        const plan = await planFileDelete(inputs({ protectedUsage: async () => hidden }))
        expect(plan).toMatchObject({ allowed: true, linked: true, lockedProtected: 2, unreadProtected: 1 })
        expect(plan.documents.map((d) => d.concept)).toEqual(['Vault'])
    })

    it('refuses only while offline on a synced graph, and lets a device that is behind go ahead', async () => {
        expect(await planFileDelete(inputs({ readiness: async () => ({ ready: false, reason: 'offline' }) }))).toMatchObject({ allowed: false, blockedBy: 'offline' })
        expect(await planFileDelete(inputs({ readiness: async () => ({ ready: false, reason: 'behind' }) }))).toMatchObject({ allowed: true })
    })

    it('lets a delete that can be undone go while the index builds, saying where the file is used is not known', async () => {
        const plan = await planFileDelete(inputs({ usage: async () => null }))
        expect(plan).toEqual({ allowed: true, usageKnown: false, documents: [], references: 0, linked: false })
    })

    it('makes a delete that cannot be undone wait for the index, and asks nothing else', async () => {
        const readiness = vi.fn(ready)
        const protectedUsage = vi.fn(async (): Promise<ProtectedAssetUsage> => ({ references: 0, documents: [], locked: 0, unread: 0 }))
        const plan = await planFileDelete(inputs({ usage: async () => null, permanent: true, readiness, protectedUsage }))
        expect(plan).toEqual({ allowed: false, blockedBy: 'index-building', usageKnown: false, documents: [], references: 0, linked: false })
        expect(readiness).not.toHaveBeenCalled()
        expect(protectedUsage).not.toHaveBeenCalled()
    })
})
