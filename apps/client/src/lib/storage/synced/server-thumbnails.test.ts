import { describe, expect, it } from 'vitest'

import { createGraphKeyring } from '#lib/crypto/index.js'
import { fixedSyncToken } from '#lib/sync/sync-token.js'

import { MAX_THUMBNAIL_BYTES, THUMBNAIL_READ_BATCH, readServerThumbnails, storeServerThumbnail, type ServerThumbnailDeps } from './server-thumbnails'

const GRAPH = 'g-thumbs'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** A Sync Server that keeps what is stored and answers it back, recording each request. */
function server(options: { status?: number } = {}) {
    const held = new Map<string, string>()
    const requests: string[] = []
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input))
        requests.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`)
        if (options.status) return new Response(null, { status: options.status })
        if (init?.method === 'PUT') {
            held.set(url.pathname.split('/')[6], (JSON.parse(String(init.body)) as { encryptedThumbnail: string }).encryptedThumbnail)
            return Response.json({ ok: true })
        }
        const asked = (url.searchParams.get('thumbnails') ?? '').split(',')
        return Response.json({ thumbnails: asked.filter((asset) => held.has(asset)).map((assetId) => ({ assetId, encryptedThumbnail: held.get(assetId) })) })
    }) as typeof fetch
    return { f, held, requests }
}

const depsFor = (f: typeof fetch, keyring = createGraphKeyring(GRAPH)): ServerThumbnailDeps => ({ graphId: GRAPH, baseUrl: 'https://sync.example.com/', syncToken: fixedSyncToken('t'), keyring: () => keyring, fetch: f })

describe('a synced graph_s thumbnails', () => {
    it('stores a picture sealed, and reads it back as it was', async () => {
        const { f, held, requests } = server()
        const deps = depsFor(f)
        const picture = new Uint8Array([1, 2, 3, 4, 5])
        expect(await storeServerThumbnail(deps, id(1), picture)).toBe(true)
        expect(requests).toEqual([`PUT /api/v1/sync/assets/${GRAPH}/${id(1)}/thumbnail`])
        // What travels is not the picture.
        expect(held.get(id(1))).not.toContain(Buffer.from(picture).toString('base64url'))

        const read = await readServerThumbnails(deps, [id(1), id(2)])
        expect([...read.keys()]).toEqual([id(1)])
        expect([...read.get(id(1))!]).toEqual([1, 2, 3, 4, 5])
    })

    it('treats a thumbnail as absent when it is another asset_s, or sealed under a key this device lacks', async () => {
        const { f, held } = server()
        const deps = depsFor(f)
        await storeServerThumbnail(deps, id(1), new Uint8Array([9]))
        // The server answers asset 1's sealed picture as asset 2's.
        held.set(id(2), held.get(id(1))!)
        expect([...(await readServerThumbnails(deps, [id(2)])).keys()]).toEqual([])
        expect([...(await readServerThumbnails(depsFor(f), [id(1)])).keys()]).toEqual([])
    })

    it('sends no picture that is empty or too large', async () => {
        const { f, requests } = server()
        expect(await storeServerThumbnail(depsFor(f), id(1), new Uint8Array(0))).toBe(false)
        expect(await storeServerThumbnail(depsFor(f), id(1), new Uint8Array(MAX_THUMBNAIL_BYTES + 1))).toBe(false)
        expect(requests).toEqual([])
    })

    it('answers false for an asset the server lacks or a picture it refuses as too large, and throws for any other refusal', async () => {
        expect(await storeServerThumbnail(depsFor(server({ status: 404 }).f), id(1), new Uint8Array([1]))).toBe(false)
        expect(await storeServerThumbnail(depsFor(server({ status: 413 }).f), id(1), new Uint8Array([1]))).toBe(false)
        await expect(storeServerThumbnail(depsFor(server({ status: 503 }).f), id(1), new Uint8Array([1]))).rejects.toThrow('thumbnail store failed: 503')
        await expect(readServerThumbnails(depsFor(server({ status: 503 }).f), [id(1)])).rejects.toThrow('thumbnail read failed: 503')
    })

    it('reads many thumbnails in requests of fifty, and none for an empty list', async () => {
        const { f, requests } = server()
        const deps = depsFor(f)
        await readServerThumbnails(deps, [])
        expect(requests).toEqual([])
        await readServerThumbnails(deps, Array.from({ length: THUMBNAIL_READ_BATCH * 2 + 3 }, (_, n) => id(n)))
        expect(requests.map((request) => new URL(`https://x${request.slice(4)}`).searchParams.get('thumbnails')!.split(',').length)).toEqual([50, 50, 3])
    })

    it('reads nothing from a Sync Server from before thumbnails, which answers its plain listing', async () => {
        const f = (async () => Response.json({ assets: [] })) as typeof fetch
        expect((await readServerThumbnails(depsFor(f), [id(1)])).size).toBe(0)
    })
})
