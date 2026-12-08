import { UNLIMITED_ALLOWANCE } from '@appsoftwareltd/etherpk-shared'
import { describe, expect, it } from 'vitest'

import { libraryStorageOf, storageSentences } from './library-storage'

const GIB = 1024 ** 3
const account = (used: number, limit: number) => ({ entitlement: { usage: { ownedStorageBytes: used }, limits: { ownedStorageBytes: limit } } })

describe('libraryStorageOf', () => {
    it('adds every part of the graph_s footprint', () => {
        expect(libraryStorageOf({ docBytes: 10, assetBytes: 200, versionBytes: 30, deletedAssetBytes: 4 }, null, false).graphBytes).toBe(244)
        expect(libraryStorageOf({ docBytes: 10, assetBytes: 200 }, null, false).graphBytes).toBe(210)
    })

    it('gives the allowance to the graph_s owner and to nobody else', () => {
        const figures = { docBytes: 1, assetBytes: 1 }
        expect(libraryStorageOf(figures, account(5, 100), true).owned).toEqual({ usedBytes: 5, limitBytes: 100 })
        expect(libraryStorageOf(figures, account(5, 100), false).owned).toBeNull()
        expect(libraryStorageOf(figures, null, true).owned).toBeNull()
    })
})

describe('storageSentences', () => {
    it('says what the graph uses, to every member', () => {
        expect(storageSentences({ graphBytes: 1.5 * GIB, owned: null })).toEqual(['This graph uses 1.5 GiB of storage, with its earlier versions and deleted files.'])
    })

    it('adds what the owner_s graphs use against the allowance', () => {
        expect(storageSentences({ graphBytes: GIB, owned: { usedBytes: 2 * GIB, limitBytes: 10 * GIB } })[1]).toBe('The graphs you own use 2 GiB of 10 GiB in all.')
    })

    it('leaves the allowance out where the server sets none', () => {
        expect(storageSentences({ graphBytes: GIB, owned: { usedBytes: 2 * GIB, limitBytes: UNLIMITED_ALLOWANCE } })[1]).toBe('The graphs you own use 2 GiB in all.')
    })
})
