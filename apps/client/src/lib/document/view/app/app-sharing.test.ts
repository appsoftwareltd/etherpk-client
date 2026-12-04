import { describe, expect, it } from 'vitest'

import type { GraphMember, ServerGraphRecord } from '#lib/sync/sync-api.js'

import { createGraphSharing, type GraphSharingDeps } from './app-sharing'

const graph = (id: string, role: string): ServerGraphRecord => ({ id, rootDocId: 'root', role })
const member = (role: string, status?: GraphMember['status']): GraphMember => ({ userId: `${role}-${status ?? 'active'}`, email: 'person@example.test', role, status })

function sharing(over: Partial<GraphSharingDeps> & { graphs?: ServerGraphRecord[]; members?: GraphMember[] } = {}) {
    const asked: string[] = []
    const shared = createGraphSharing({
        backend: () => 'server',
        graphId: () => 'garden',
        api: () => ({
            listGraphs: async () => (asked.push('graphs'), over.graphs ?? [graph('garden', 'owner')]),
            graphMembers: async () => (asked.push('members'), over.members ?? []),
        }),
        ...over,
    })
    return { shared, asked }
}

describe('whether a graph has other members', () => {
    it('is no for a graph kept on this device, with no question asked', async () => {
        const { shared, asked } = sharing({ backend: () => 'filesystem' })
        expect(await shared()).toBe(false)
        expect(asked).toEqual([])
    })

    it('is no for an editor outside a graph', async () => {
        expect(await sharing({ backend: () => undefined }).shared()).toBe(false)
    })

    it('is no for a synced graph the person owns alone', async () => {
        expect(await sharing({ members: [member('owner')] }).shared()).toBe(false)
    })

    it('is no while the only other member has not accepted the invite', async () => {
        expect(await sharing({ members: [member('owner'), member('player', 'invited')] }).shared()).toBe(false)
    })

    it('is yes with a member who has accepted', async () => {
        expect(await sharing({ members: [member('owner'), member('player', 'active')] }).shared()).toBe(true)
        expect(await sharing({ members: [member('player')] }).shared()).toBe(true)
    })

    it('is yes for a Player, who is in somebody else’s graph, without asking for the members', async () => {
        const { shared, asked } = sharing({ graphs: [graph('garden', 'player')] })
        expect(await shared()).toBe(true)
        expect(asked).toEqual(['graphs'])
    })

    it.each([
        ['there is no server to ask', { api: () => null }],
        ['the server cannot be reached', { api: () => ({ listGraphs: async () => Promise.reject(new Error('offline')), graphMembers: async () => [] }) }],
        ['the graph is not listed', { graphs: [graph('kitchen', 'owner')] }],
        ['no graph is open', { graphId: () => undefined }],
    ])('cannot tell when %s', async (_what, over) => {
        expect(await sharing(over as Partial<GraphSharingDeps>).shared()).toBeNull()
    })

    it('asks again after five minutes, and at once after an answer it could not get', async () => {
        let now = 0
        let fail = true
        const asked: number[] = []
        const shared = createGraphSharing({
            backend: () => 'server',
            graphId: () => 'garden',
            now: () => now,
            api: () => ({
                listGraphs: async () => {
                    asked.push(now)
                    if (fail) throw new Error('offline')
                    return [graph('garden', 'owner')]
                },
                graphMembers: async () => [],
            }),
        })
        expect(await shared()).toBeNull()
        fail = false
        expect(await shared()).toBe(false)
        now = 4 * 60_000
        expect(await shared()).toBe(false)
        now = 6 * 60_000
        expect(await shared()).toBe(false)
        expect(asked).toEqual([0, 0, 6 * 60_000])
    })
})
