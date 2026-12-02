import { describe, expect, it, vi } from 'vitest'
import { fixedSyncToken } from '#lib/sync/sync-token.js'
import { createVersionApi } from './version-api'

const GRAPH = '11111111-1111-4111-8111-111111111111'
const ID = '22222222-2222-4222-8222-222222222222'

describe('version api', () => {
    // A built SvelteKit server refuses a write from another origin that names no Content-Type,
    // before any of the Sync Server's code runs, and `vite dev` skips the check. So this walks every
    // method: one added later is covered without touching this test.
    it('names a content type on every write, and on no read', async () => {
        const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }))
        const api = createVersionApi({ graphId: GRAPH, baseUrl: 'https://sync.example.com', syncToken: fixedSyncToken('token'), fetch: fetchMock })
        const version = { versionId: ID, epochId: 1, reason: 'idle', envelope: new Uint8Array([1]) }

        await Promise.allSettled(Object.values(api).map(async (method) => (method as (...args: unknown[]) => Promise<unknown>)(ID, method === api.upload ? version : ID)))

        const requests = fetchMock.mock.calls.map(([url, init]) => ({
            request: `${init?.method ?? 'GET'} ${String(url)}`,
            contentType: new Headers(init?.headers).get('content-type'),
        }))
        const writes = requests.filter(({ request }) => !request.startsWith('GET '))
        // Upload, verify, remove a document's history, remove all, restore a file, remove a file for good.
        expect(writes.length).toBeGreaterThanOrEqual(6)
        expect(writes.filter(({ contentType }) => contentType !== 'application/json')).toEqual([])
        expect(requests.filter(({ request, contentType }) => request.startsWith('GET ') && contentType !== null)).toEqual([])
    })
})
