import { describe, expect, it } from 'vitest'
import { buildClientNewSyncedGraphUrl, NEW_GRAPH_PARAM, NEW_GRAPH_SYNCED } from './new-synced-graph'

describe('the address that ends the way from the Synced Graph panel to the naming dialog', () => {
    it("opens the naming dialog on the Client's Dashboard", () => {
        expect(buildClientNewSyncedGraphUrl('https://app.example.com')).toBe('https://app.example.com/dashboard?new=synced')
        expect([NEW_GRAPH_PARAM, NEW_GRAPH_SYNCED]).toEqual(['new', 'synced'])
    })

    it('refuses an origin that is not one', () => {
        expect(() => buildClientNewSyncedGraphUrl('https://app.example.com/path')).toThrow()
        expect(() => buildClientNewSyncedGraphUrl('javascript:alert(1)')).toThrow()
    })
})
