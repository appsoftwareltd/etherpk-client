import { describe, expect, it } from 'vitest'

import { assetNameFromRef } from './asset-store'
import { folderAssetRef, listFolderFiles } from './folder-files'
import { referencedAssetNames } from '#lib/storage/synced/mirror-assets.js'

import { createMemoryDirectoryAdapter } from './memory-adapter'

function folder(assets: Record<string, string>) {
    let clock = 1000
    return createMemoryDirectoryAdapter({ now: () => (clock += 1000), seed: { assets } })
}

describe('listFolderFiles', () => {
    it('lists every file of assets/ with its name, size and modified time, in name order', async () => {
        const files = await listFolderFiles(folder({ 'seed-list.5e6f7a8b.pdf': 'pdf bytes', 'bean-rows.a1b2c3d4.webp': 'webp' }))
        expect(files).toEqual([
            { id: 'bean-rows.a1b2c3d4.webp', ref: '../assets/bean-rows.a1b2c3d4.webp', name: 'bean-rows.webp', size: 4, added: 3000, hash: 'a1b2c3d4' },
            { id: 'seed-list.5e6f7a8b.pdf', ref: '../assets/seed-list.5e6f7a8b.pdf', name: 'seed-list.pdf', size: 9, added: 2000, hash: '5e6f7a8b' },
        ])
    })

    it('lists a file a person copied in by hand under its own name, with a reference that reads back to it', async () => {
        const [file] = await listFolderFiles(folder({ 'Garden plan (2).png': 'x' }))
        expect(file).toMatchObject({ id: 'Garden plan (2).png', name: 'Garden plan (2).png', ref: '../assets/Garden%20plan%20%282%29.png' })
        expect(file.hash).toBeUndefined()
        expect(assetNameFromRef(file.ref)).toBe('Garden plan (2).png')
    })

    it('leaves out the folder_s own dot-files', async () => {
        const files = await listFolderFiles(folder({ '.gitkeep': '', '.DS_Store': 'x', 'pond.11112222.jpg': 'jpg' }))
        expect(files.map((f) => f.id)).toEqual(['pond.11112222.jpg'])
    })

    it('answers an empty list for a folder with no files', async () => {
        expect(await listFolderFiles(folder({}))).toEqual([])
    })
})

describe('folderAssetRef', () => {
    it('escapes what would end a markdown link early', () => {
        expect(folderAssetRef('a b#c?d.png')).toBe('../assets/a%20b%23c%3Fd.png')
    })

    // Found by the Library's usage property: a bracket that closes nothing ends a link's target.
    it('escapes a bracket, so a name with one that closes nothing is still read whole from a link', () => {
        expect(folderAssetRef('a).pdf')).toBe('../assets/a%29.pdf')
        expect(referencedAssetNames(`![x](${folderAssetRef('a).pdf')})`)).toEqual(['a).pdf'])
        expect(referencedAssetNames(`[plan](${folderAssetRef('plan (draft.pdf')})`)).toEqual(['plan (draft.pdf'])
    })
})
