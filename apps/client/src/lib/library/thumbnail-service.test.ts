import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'
import type { GraphFile } from '#lib/storage/graph-files.js'

import { drawThumbnailOnSave } from './thumbnail-service'
import type { Thumbnails } from './thumbnails'

const ID = '11111111-1111-4111-8111-111111111111'

function storeThatSaves(saved: Partial<SavedAsset> = {}): AssetStore {
    return {
        save: async (file) => ({ ref: `../assets/x.${ID}.png`, name: file.name, stem: 'x', isImage: true, ...saved }),
        resolve: async () => null,
        readBytes: async () => null,
        dispose: () => {},
    }
}

function recording(): Thumbnails & { added: ReturnType<typeof vi.fn> } {
    return { get: async () => null, added: vi.fn(async () => {}) }
}

const upload = (name: string) => ({ name, bytes: new Uint8Array([1, 2, 3]), type: 'image/png' })
const idOf = (ref: string) => /\.([0-9a-f-]{36})\./.exec(ref)?.[1] ?? null

afterEach(() => vi.unstubAllGlobals())

describe('drawThumbnailOnSave', () => {
    it('draws the picture of a file as it is added, from the bytes in hand, and answers the save as before', async () => {
        const revoked: string[] = []
        vi.stubGlobal('URL', { createObjectURL: () => 'blob:in-hand', revokeObjectURL: (url: string) => revoked.push(url) })
        const store = storeThatSaves()
        const thumbnails = recording()
        drawThumbnailOnSave(store, () => thumbnails, idOf)

        const saved = await store.save(upload('Bean rows.png'))
        expect(saved.ref).toBe(`../assets/x.${ID}.png`)
        expect(thumbnails.added).toHaveBeenCalledTimes(1)
        const [file, url] = thumbnails.added.mock.calls[0] as [GraphFile, string]
        expect(file).toEqual({ id: ID, ref: saved.ref, name: 'Bean rows.png', size: 3 })
        expect(url).toBe('blob:in-hand')
        await vi.waitFor(() => expect(revoked).toEqual(['blob:in-hand']))
    })

    it('draws nothing for a file the graph already held, a kind with no picture, or a reference with no id', async () => {
        vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} })
        const thumbnails = recording()
        const reused = storeThatSaves({ reused: true })
        drawThumbnailOnSave(reused, () => thumbnails, idOf)
        await reused.save(upload('Bean rows.png'))

        const text = storeThatSaves()
        drawThumbnailOnSave(text, () => thumbnails, idOf)
        await text.save(upload('pond-notes.txt'))

        const unnamed = storeThatSaves({ ref: '../assets/no-id.png' })
        drawThumbnailOnSave(unnamed, () => thumbnails, idOf)
        await unnamed.save(upload('Bean rows.png'))

        expect(thumbnails.added).not.toHaveBeenCalled()
    })

    it('saves the file all the same when the picture cannot be drawn, or no service is up yet', async () => {
        vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} })
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const failing: Thumbnails = { get: async () => null, added: async () => Promise.reject(new Error('no canvas')) }
        const store = storeThatSaves()
        drawThumbnailOnSave(store, () => failing, idOf)
        expect((await store.save(upload('Bean rows.png'))).isImage).toBe(true)
        await vi.waitFor(() => expect(warn).toHaveBeenCalled())
        warn.mockRestore()

        const early = storeThatSaves()
        drawThumbnailOnSave(early, () => undefined, idOf)
        expect((await early.save(upload('Bean rows.png'))).isImage).toBe(true)
    })
})
