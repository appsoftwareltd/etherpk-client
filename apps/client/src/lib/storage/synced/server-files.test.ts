import { describe, expect, it } from 'vitest'

import { contextAad, createGraphKeyring, currentEpoch, sealSymmetric, toBase64Url, utf8 } from '#lib/crypto/index.js'
import { fixedSyncToken } from '#lib/sync/sync-token.js'

import { assetIdFromRef } from './server-asset-store'
import { listServerFiles } from './server-files'

const GRAPH = 'g-files'
const BEANS = '11111111-1111-1111-1111-111111111111'
const SEEDS = '22222222-2222-2222-2222-222222222222'
const POND = '33333333-3333-3333-3333-333333333333'

type Keyring = ReturnType<typeof createGraphKeyring>

/** An asset's metadata as an upload seals it (server-asset-store.ts `save`). */
async function sealed(keyring: Keyring, assetId: string, name: string, hash = 'h'): Promise<string> {
    const envelope = await sealSymmetric({
        key: currentEpoch(keyring).key,
        epochId: currentEpoch(keyring).epochId,
        plaintext: utf8(JSON.stringify({ name, type: 'application/octet-stream', hash, isImage: false, perAssetKey: toBase64Url(new Uint8Array(32)) })),
        aad: contextAad('asset-meta', `graph:${GRAPH}`, `id:${assetId}`),
    })
    return toBase64Url(envelope)
}

interface Row {
    assetId: string
    size: number
    status?: string
    encryptedMetadata: string
    createdAt?: string
}

/** A Sync Server that answers the detailed listing in pages, recording each request. */
function pagedServer(rows: Row[]) {
    const requests: string[] = []
    const f = (async (input: RequestInfo | URL) => {
        const url = new URL(String(input))
        requests.push(url.pathname + url.search)
        const limit = Number(url.searchParams.get('limit'))
        const after = url.searchParams.get('after')
        const ordered = [...rows].sort((a, b) => a.assetId.localeCompare(b.assetId)).filter((r) => after === null || r.assetId > after)
        const page = ordered.slice(0, limit)
        return Response.json({
            assets: page.map((r) => ({ chunkCount: 1, status: 'complete', hasDedupToken: true, ...r })),
            next: ordered.length > limit ? page[page.length - 1].assetId : null,
        })
    }) as typeof fetch
    return { f, requests }
}

/** A Sync Server from before the detailed listing: every row at once, names only on each asset's own route. */
function olderServer(rows: Row[]) {
    const requests: string[] = []
    const f = (async (input: RequestInfo | URL) => {
        const url = new URL(String(input))
        requests.push(url.pathname + url.search)
        const assetId = url.pathname.split('/')[6]
        if (assetId) {
            const row = rows.find((r) => r.assetId === assetId)
            return row ? Response.json({ encryptedMetadata: row.encryptedMetadata, size: row.size }) : new Response('{}', { status: 404 })
        }
        return Response.json({ assets: rows.map((r) => ({ assetId: r.assetId, size: r.size, chunkCount: 1, status: r.status ?? 'complete', hasDedupToken: true })) })
    }) as typeof fetch
    return { f, requests }
}

function deps(keyring: Keyring, f: typeof fetch) {
    return { graphId: GRAPH, baseUrl: 'http://server/', syncToken: fixedSyncToken('t'), keyring, fetch: f }
}

describe('listServerFiles', () => {
    it('names every finished asset from the detailed listing, in name order, with its size and the time it was added', async () => {
        const keyring = createGraphKeyring(GRAPH)
        const { f, requests } = pagedServer([
            { assetId: SEEDS, size: 900, encryptedMetadata: await sealed(keyring, SEEDS, 'Seed List.pdf', 'abc'), createdAt: '2026-11-02T10:00:00.000Z' },
            { assetId: BEANS, size: 40, encryptedMetadata: await sealed(keyring, BEANS, 'bean rows.webp'), createdAt: '2026-12-05T09:30:00.000Z' },
        ])

        const files = await listServerFiles(deps(keyring, f))

        expect(files).toEqual([
            { id: BEANS, ref: `../assets/bean-rows.${BEANS}.webp`, name: 'bean rows.webp', size: 40, added: Date.parse('2026-12-05T09:30:00.000Z'), hash: 'h' },
            { id: SEEDS, ref: `../assets/seed-list.${SEEDS}.pdf`, name: 'Seed List.pdf', size: 900, added: Date.parse('2026-11-02T10:00:00.000Z'), hash: 'abc' },
        ])
        // One request, and no request for each asset.
        expect(requests).toEqual([`/api/v1/sync/assets/${GRAPH}?details=1&limit=500`])
        // The reference names the asset the row came from.
        for (const file of files) expect(assetIdFromRef(file.ref)).toBe(file.id)
    })

    it('follows the listing page by page until the server says there is no more', async () => {
        const keyring = createGraphKeyring(GRAPH)
        const ids = Array.from({ length: 1201 }, (_, n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`)
        const rows = await Promise.all(ids.map(async (assetId, n) => ({ assetId, size: n, encryptedMetadata: await sealed(keyring, assetId, `file-${n}.txt`) })))
        const { f, requests } = pagedServer(rows)

        const files = await listServerFiles(deps(keyring, f))

        expect(files).toHaveLength(1201)
        expect(new Set(files.map((file) => file.id)).size).toBe(1201)
        expect(requests).toHaveLength(3)
        expect(requests[1]).toContain(`after=${ids[499]}`)
    })

    it('leaves out an upload the server has not finished storing', async () => {
        const keyring = createGraphKeyring(GRAPH)
        const { f } = pagedServer([
            { assetId: BEANS, size: 40, encryptedMetadata: await sealed(keyring, BEANS, 'beans.webp') },
            { assetId: POND, size: 70, status: 'pending', encryptedMetadata: await sealed(keyring, POND, 'pond.jpg') },
        ])
        expect((await listServerFiles(deps(keyring, f))).map((file) => file.name)).toEqual(['beans.webp'])
    })

    it('lists an asset whose metadata this device cannot open, with no name, after the named ones', async () => {
        const keyring = createGraphKeyring(GRAPH)
        const stranger = createGraphKeyring(GRAPH)
        const { f } = pagedServer([
            { assetId: BEANS, size: 40, encryptedMetadata: await sealed(stranger, BEANS, 'beans.webp') },
            { assetId: SEEDS, size: 900, encryptedMetadata: await sealed(keyring, SEEDS, 'seeds.pdf') },
        ])
        const files = await listServerFiles(deps(keyring, f))
        expect(files.map((file) => [file.name, file.ref])).toEqual([
            ['seeds.pdf', `../assets/seeds.${SEEDS}.pdf`],
            ['', `../assets/${BEANS}`],
        ])
        expect(assetIdFromRef(files[1].ref)).toBe(BEANS)
    })

    it('reads each name from the asset_s own route on a Sync Server from before the detailed listing', async () => {
        const keyring = createGraphKeyring(GRAPH)
        const { f, requests } = olderServer([
            { assetId: BEANS, size: 40, encryptedMetadata: await sealed(keyring, BEANS, 'beans.webp') },
            { assetId: SEEDS, size: 900, encryptedMetadata: await sealed(keyring, SEEDS, 'seeds.pdf') },
        ])
        const files = await listServerFiles(deps(keyring, f))
        expect(files.map((file) => [file.name, file.size, file.added])).toEqual([
            ['beans.webp', 40, undefined],
            ['seeds.pdf', 900, undefined],
        ])
        expect(requests).toHaveLength(3)
    })

    it('fails when the listing itself is refused, so a caller never shows a graph as empty by mistake', async () => {
        const f = (async () => new Response('{}', { status: 503 })) as typeof fetch
        const refused = listServerFiles(deps(createGraphKeyring(GRAPH), f))
        await expect(refused).rejects.toThrow('asset list failed: 503')
        // A refusal is told apart from a server that could not be reached, with the status the server gave.
        await expect(refused).rejects.toMatchObject({ name: 'FileListRefused', status: 503 })
    })

    it('tells the listing_s rows as the server answered them, the unfinished ones among them', async () => {
        const keyring = createGraphKeyring(GRAPH)
        const { f } = pagedServer([
            { assetId: BEANS, size: 10, encryptedMetadata: await sealed(keyring, BEANS, 'beans.png') },
            { assetId: SEEDS, size: 20, status: 'pending', encryptedMetadata: await sealed(keyring, SEEDS, 'seeds.pdf') },
        ])
        const told: unknown[] = []
        await listServerFiles({ ...deps(keyring, f), onListed: (rows) => told.push(rows) })
        expect(told).toEqual([
            [
                { assetId: BEANS, status: 'complete', hasDedupToken: true },
                { assetId: SEEDS, status: 'pending', hasDedupToken: true },
            ],
        ])
    })

})
