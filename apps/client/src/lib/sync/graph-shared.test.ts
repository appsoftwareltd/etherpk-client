import { describe, expect, it } from 'vitest'

import { graphIsShared, readGraphShared } from './graph-shared'

const owner = (userId: string) => ({ userId, role: 'owner', status: 'active' as const })
const active = (userId: string) => ({ userId, role: 'player', status: 'active' as const })
const invited = (userId: string) => ({ userId, role: 'player', status: 'invited' as const })

describe('graphIsShared', () => {
    it('is shared for a member who does not own the graph: its Owner reads the journal', () => {
        expect(graphIsShared({ owner: false, members: null, otherLists: false })).toBe(true)
    })

    it("follows the Owner's roster, leaving out people invited who have not joined", () => {
        expect(graphIsShared({ owner: true, members: [owner('me')], otherLists: true })).toBe(false)
        expect(graphIsShared({ owner: true, members: [owner('me'), invited('them')], otherLists: false })).toBe(false)
        expect(graphIsShared({ owner: true, members: [owner('me'), active('them')], otherLists: false })).toBe(true)
    })

    it("falls back on other members' lists in this device's copy when the server cannot be asked", () => {
        expect(graphIsShared({ owner: null, members: null, otherLists: true })).toBe(true)
        expect(graphIsShared({ owner: null, members: null, otherLists: false })).toBe(false)
        expect(graphIsShared({ owner: true, members: null, otherLists: true })).toBe(true)
    })
})

describe('readGraphShared', () => {
    it('asks the roster only of the Owner, the one person the server shows it to', async () => {
        const asked: string[] = []
        const api = {
            listGraphs: async () => [{ id: 'g1', role: 'player' }],
            graphMembers: async (id: string) => (asked.push(id), [owner('me'), active('them')]),
        }
        expect(await readGraphShared(api, 'g1', false)).toBe(true)
        expect(asked).toEqual([])
    })

    it("reads the Owner's roster", async () => {
        const api = { listGraphs: async () => [{ id: 'g1', role: 'owner' }], graphMembers: async () => [owner('me')] }
        expect(await readGraphShared(api, 'g1', true)).toBe(false)
    })

    it("says what the device's copy says when the server cannot be reached", async () => {
        const offline = async (): Promise<never> => {
            throw new Error('offline')
        }
        expect(await readGraphShared({ listGraphs: offline, graphMembers: offline }, 'g1', true)).toBe(true)
        expect(await readGraphShared({ listGraphs: offline, graphMembers: offline }, 'g1', false)).toBe(false)
    })
})
