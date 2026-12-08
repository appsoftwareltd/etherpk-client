import { describe, expect, it, vi } from 'vitest'

import type { GraphFile } from '#lib/storage/graph-files.js'

import { createThumbnails, thumbnailKey, type ThumbnailCache, type ThumbnailDeps, type ThumbnailRemote } from './thumbnails'

const file = (name: string, extra: Partial<GraphFile> = {}): GraphFile => ({ id: name, ref: `../assets/${name}`, name, size: 1000, ...extra })
const picture = (text: string) => new Blob([text])
const text = async (blob: Blob | null) => (blob ? await blob.text() : null)

function memoryCache(): ThumbnailCache & { kept: Map<string, Blob | null> } {
    const kept = new Map<string, Blob | null>()
    return { kept, get: async (key) => kept.get(key), put: async (key, blob) => void kept.set(key, blob) }
}

function fakeRemote(held: Record<string, string> = {}): ThumbnailRemote & { reads: string[][]; stored: Map<string, Blob> } {
    const reads: string[][] = []
    const stored = new Map<string, Blob>()
    return {
        reads,
        stored,
        read: async (ids) => {
            reads.push([...ids])
            return new Map(ids.filter((id) => id in held).map((id) => [id, picture(held[id])]))
        },
        store: async (id, blob) => void stored.set(id, blob),
    }
}

function setup(overrides: Partial<ThumbnailDeps> = {}) {
    const cache = memoryCache()
    const draw = vi.fn(async (_kind: string, url: string) => picture(`drawn from ${url}`))
    const resolve = vi.fn(async (f: GraphFile) => `blob:${f.id}`)
    const thumbnails = createThumbnails({ cache, resolve, draw, gather: () => Promise.resolve(), ...overrides })
    return { thumbnails, cache, draw, resolve }
}

describe('thumbnails', () => {
    it('answers none for a kind with no picture, and reads nothing', async () => {
        const { thumbnails, resolve } = setup()
        expect(await thumbnails.get(file('dawn-chorus.flac'))).toBeNull()
        expect(await thumbnails.get(file('pond-notes.txt'))).toBeNull()
        expect(resolve).not.toHaveBeenCalled()
    })

    it('draws a picture from the file once, keeps it on this device, and answers every caller with it', async () => {
        const { thumbnails, cache, draw } = setup()
        const beans = file('bean-rows.png')
        const [first, second] = await Promise.all([thumbnails.get(beans), thumbnails.get(beans)])
        expect(await text(first)).toBe('drawn from blob:bean-rows.png')
        expect(second).toBe(first)
        expect(draw).toHaveBeenCalledTimes(1)
        expect(draw).toHaveBeenCalledWith('image', 'blob:bean-rows.png')
        expect(await text(cache.kept.get(thumbnailKey(beans, false)) ?? null)).toBe('drawn from blob:bean-rows.png')
    })

    it('answers from this device_s store without reading the file', async () => {
        const cache = memoryCache()
        const beans = file('bean-rows.png')
        cache.kept.set(thumbnailKey(beans, false), picture('kept'))
        const { thumbnails, resolve } = setup({ cache })
        expect(await text(await thumbnails.get(beans))).toBe('kept')
        expect(resolve).not.toHaveBeenCalled()
    })

    it('remembers a file that gives no picture, so it is read once', async () => {
        const cache = memoryCache()
        const draw = vi.fn(async () => null)
        expect(await setup({ cache, draw }).thumbnails.get(file('locked.pdf'))).toBeNull()
        const again = setup({ cache })
        expect(await again.thumbnails.get(file('locked.pdf'))).toBeNull()
        expect(again.draw).not.toHaveBeenCalled()
    })

    it('keys a folder_s file by its size and time too, so a file replaced under its name is drawn again', () => {
        expect(thumbnailKey(file('plan.pdf', { size: 10, added: 5 }), false)).not.toBe(thumbnailKey(file('plan.pdf', { size: 12, added: 9 }), false))
        expect(thumbnailKey(file('plan.pdf', { size: 10, added: 5 }), true)).toBe('plan.pdf')
    })

    it('reads the Sync Server_s pictures for the files asked for together in one request, and draws none of them', async () => {
        const remote = fakeRemote({ a: 'from the server a', b: 'from the server b' })
        const { thumbnails, cache, draw } = setup({ remote })
        const files = [file('a', { name: 'a.png', hasThumbnail: true }), file('b', { name: 'b.pdf', hasThumbnail: true })]
        expect(await Promise.all(files.map(async (f) => text(await thumbnails.get(f))))).toEqual(['from the server a', 'from the server b'])
        expect(remote.reads).toEqual([['a', 'b']])
        expect(draw).not.toHaveBeenCalled()
        expect([...cache.kept.keys()]).toEqual(['a', 'b'])
    })

    it('draws a synced file that has no picture yet and stores the picture for the other devices', async () => {
        const remote = fakeRemote()
        const { thumbnails } = setup({ remote })
        expect(await text(await thumbnails.get(file('a', { name: 'a.png' })))).toBe('drawn from blob:a')
        expect(remote.reads).toEqual([])
        await vi.waitFor(() => expect(remote.stored.has('a')).toBe(true))
    })

    it('draws the file when the server says it has a picture and then answers none', async () => {
        const remote = fakeRemote()
        const { thumbnails } = setup({ remote })
        expect(await text(await thumbnails.get(file('a', { name: 'a.png', hasThumbnail: true })))).toBe('drawn from blob:a')
    })

    it('leaves a file too large to read without a picture, and asks again next time', async () => {
        const { thumbnails, resolve, cache } = setup({ maxDrawBytes: 500 })
        const large = file('harvest.webm', { size: 501 })
        expect(await thumbnails.get(large)).toBeNull()
        expect(resolve).not.toHaveBeenCalled()
        expect(cache.kept.size).toBe(0)
        // The device that holds the file has since stored its picture, and the listing says so.
        const remote = fakeRemote({ 'harvest.webm': 'from the uploader' })
        const later = setup({ maxDrawBytes: 500, remote, cache })
        expect(await text(await later.thumbnails.get({ ...large, hasThumbnail: true }))).toBe('from the uploader')
    })

    it('draws a file just added from the bytes in hand, whatever its size', async () => {
        const remote = fakeRemote()
        const { thumbnails, resolve } = setup({ remote, maxDrawBytes: 500 })
        const large = file('harvest', { name: 'harvest.webm', size: 9000 })
        await thumbnails.added(large, 'blob:in-hand')
        expect(await text(await thumbnails.get(large))).toBe('drawn from blob:in-hand')
        expect(resolve).not.toHaveBeenCalled()
        await vi.waitFor(() => expect(remote.stored.has('harvest')).toBe(true))
    })

    it('answers none when the graph cannot give the file, without remembering that', async () => {
        const resolve = vi.fn().mockResolvedValueOnce(null).mockResolvedValue('blob:back')
        const { thumbnails, cache } = setup({ resolve })
        const beans = file('bean-rows.png')
        expect(await thumbnails.get(beans)).toBeNull()
        expect(cache.kept.size).toBe(0)
        expect(await text(await thumbnails.get(beans))).toBe('drawn from blob:back')
    })

    it('asks again after a draw that threw', async () => {
        const draw = vi.fn().mockRejectedValueOnce(new Error('out of memory')).mockResolvedValue(picture('second try'))
        const { thumbnails } = setup({ draw })
        const beans = file('bean-rows.png')
        expect(await thumbnails.get(beans)).toBeNull()
        expect(await text(await thumbnails.get(beans))).toBe('second try')
    })

    it('still answers when the Sync Server cannot be read, by drawing the file', async () => {
        const remote: ThumbnailRemote = { read: async () => Promise.reject(new Error('offline')), store: async () => {} }
        const { thumbnails } = setup({ remote })
        expect(await text(await thumbnails.get(file('a', { name: 'a.png', hasThumbnail: true })))).toBe('drawn from blob:a')
    })

    it('draws at most two pictures at a time', async () => {
        let running = 0
        let most = 0
        const draw = vi.fn(async (_kind: string, url: string) => {
            running += 1
            most = Math.max(most, running)
            await new Promise((resolve) => setTimeout(resolve, 2))
            running -= 1
            return picture(url)
        })
        const { thumbnails } = setup({ draw })
        await Promise.all(Array.from({ length: 7 }, (_, n) => thumbnails.get(file(`row-${n}.png`))))
        expect(draw).toHaveBeenCalledTimes(7)
        expect(most).toBe(2)
    })
})
