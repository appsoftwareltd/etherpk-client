import { describe, expect, it, vi } from 'vitest'

import type { ImageOptimizer } from '#lib/document/view/image-optimize.js'
import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'
import { HttpFailure } from '#lib/storage/synced/server-asset-store.js'

import { startLibraryUpload, uploadToGraph } from './library-upload'

/** A store that keeps names, reports a name it has seen as reused, and can fail or stall on one. */
function store(options: { failOn?: string; held?: string[] } = {}) {
    const held = new Set(options.held ?? [])
    const saves: string[] = []
    const save = vi.fn(async ({ name, bytes }: { name: string; bytes: Uint8Array }, onBytes?: (n: number) => void): Promise<SavedAsset> => {
        if (name === options.failOn) throw new Error(`The Sync Server refused ${name}.`)
        saves.push(name)
        const reused = held.has(name)
        held.add(name)
        if (!reused) onBytes?.(bytes.length)
        return { ref: `../assets/${name}`, name, stem: name.replace(/\.[^.]+$/, ''), isImage: /\.(png|webp)$/.test(name), ...(reused ? { reused: true } : {}) }
    })
    const s: AssetStore = { save, resolve: async () => null, readBytes: async () => null, dispose() {} }
    return { store: s, save, saves }
}

const file = (name: string, size = 10, type = 'application/octet-stream') => new File([new Uint8Array(size)], name, { type })

/** Halves a PNG into a WebP, as the browser's optimiser does when the copy is smaller. */
const halving: ImageOptimizer = async (given) =>
    given.name.endsWith('.png') ? { file: new File([new Uint8Array(given.size / 2)], given.name.replace(/\.png$/, '.webp'), { type: 'image/webp' }), optimized: true } : { file: given, optimized: false }

describe('uploadToGraph', () => {
    it('stores each file and answers them in the order given, with no document involved', async () => {
        const { store: s, saves } = store()
        const result = await uploadToGraph(s, [file('seed-list.pdf'), file('pond-notes.txt')], { optimizeImages: false })
        expect(result.saved.map((asset) => asset.name)).toEqual(['seed-list.pdf', 'pond-notes.txt'])
        expect(saves.sort()).toEqual(['pond-notes.txt', 'seed-list.pdf'])
        expect(result).toMatchObject({ uploaded: 2, reused: 0, cancelled: false, givenBytes: 20, storedBytes: 20 })
    })

    it('says which files the graph already held, and counts no bytes for them', async () => {
        const { store: s } = store({ held: ['seed-list.pdf'] })
        const result = await uploadToGraph(s, [file('seed-list.pdf'), file('pond-notes.txt')], { optimizeImages: false })
        expect(result.saved.map((asset) => asset.reused ?? false)).toEqual([true, false])
        expect(result).toMatchObject({ uploaded: 2, reused: 1, givenBytes: 10, storedBytes: 10 })
    })

    it('optimises a picture unless told not to, and reports the bytes that moved', async () => {
        const optimised = await uploadToGraph(store().store, [file('beans.png', 100, 'image/png')], { optimizer: halving })
        expect(optimised.saved[0].name).toBe('beans.webp')
        expect(optimised).toMatchObject({ optimized: 1, givenBytes: 100, storedBytes: 50 })

        const kept = await uploadToGraph(store().store, [file('beans.png', 100, 'image/png')], { optimizeImages: false, optimizer: halving })
        expect(kept.saved[0].name).toBe('beans.png')
        expect(kept).toMatchObject({ optimized: 0, storedBytes: 100 })
    })

    it('reports progress in bytes, against a total that shrinks by what optimising saved', async () => {
        const seen: [number, number][] = []
        await uploadToGraph(store().store, [file('beans.png', 100, 'image/png')], { optimizer: halving, onBytes: (done, total) => seen.push([done, total]) })
        expect(seen).toEqual([
            [0, 50],
            [50, 50],
        ])
    })

    it('reports each file’s own bytes, against what that file will store, ending at all of it', async () => {
        // The upload dialog shows a line per file with its percentage.
        const seen: [number, number, number][] = []
        await uploadToGraph(store().store, [file('beans.png', 100, 'image/png'), file('plan.pdf', 30)], {
            optimizer: halving,
            onFileBytes: (index, done, total) => seen.push([index, done, total]),
        })
        const last = (index: number) => seen.filter(([i]) => i === index).at(-1)
        expect(last(0)).toEqual([0, 50, 50])
        expect(last(1)).toEqual([1, 30, 30])
        for (const [, done, total] of seen) expect(done).toBeLessThanOrEqual(total)
    })

    it('rejects when a file cannot be stored', async () => {
        await expect(uploadToGraph(store({ failOn: 'pond-notes.txt' }).store, [file('pond-notes.txt')], { optimizeImages: false })).rejects.toThrow('The Sync Server refused pond-notes.txt.')
    })

    it('stops at a cancel between files and keeps what was stored', async () => {
        const abort = new AbortController()
        const { store: s, save } = store()
        save.mockImplementationOnce(async ({ name }) => {
            abort.abort(new Error('cancelled'))
            return { ref: `../assets/${name}`, name, stem: 'a', isImage: false }
        })
        const result = await uploadToGraph(s, Array.from({ length: 20 }, (_, n) => file(`f${n}.txt`)), { optimizeImages: false, signal: abort.signal })
        expect(result.cancelled).toBe(true)
        expect(result.saved.length).toBeGreaterThanOrEqual(1)
        expect(result.saved.length).toBeLessThan(20)
    })
})

describe('startLibraryUpload', () => {
    it('reports the upload as an Activity and hands back what was stored', async () => {
        const { activity, saved } = await startLibraryUpload(store().store, [file('seed-list.pdf'), file('pond-notes.txt')], { optimizeImages: false })
        expect(activity).toMatchObject({ state: 'done', title: 'Uploading 2 files', detail: '2 assets uploaded' })
        expect(saved).toHaveLength(2)
    })

    it('ends as a failed Activity that says why, and never rejects', async () => {
        const { activity, saved } = await startLibraryUpload(store({ failOn: 'seed-list.pdf' }).store, [file('seed-list.pdf')], { optimizeImages: false })
        expect(activity.state).toBe('failed')
        expect(activity.detail).toContain('The Sync Server refused seed-list.pdf.')
        expect(saved).toEqual([])
    })

    it('says a refusal in plain words, not the request that failed', async () => {
        const failing: AssetStore = { ...store().store, save: async () => Promise.reject(new HttpFailure(400, 'asset begin failed: 400')) }
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const { activity } = await startLibraryUpload(failing, [file('seed-list.pdf')], { optimizeImages: false })
        expect(activity.detail).toBe('The Sync Server refused to store seed-list.pdf. Try again in a moment. If it is refused again, the server needs attention.')
        warn.mockRestore()
    })
})
