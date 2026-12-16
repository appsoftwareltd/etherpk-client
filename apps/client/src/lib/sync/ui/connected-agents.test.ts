import { describe, expect, it } from 'vitest'

import { agentTokensOf, describeAgentTokenUse, describeAgentTokenExpiry, revokeFailureMessage, wasAlreadyRevoked, type AccessTokenRecord } from './connected-agents'
import { SyncApiError } from '../sync-api'

const token = (over: Partial<AccessTokenRecord> = {}): AccessTokenRecord => ({
    id: '6f0c2f4e-1d7b-4c59-9a55-0d3d7a1b2c01',
    name: 'Agent on garden-laptop',
    prefix: 'epk_agt_ab12cd',
    kind: 'agent',
    lastUsedAt: null,
    createdAt: '2026-03-01T10:00:00.000Z',
    expiresAt: '2026-04-01T10:00:00.000Z',
    ...over,
})

describe('agentTokensOf', () => {
    it('keeps the agents\' tokens and leaves any other kind out', () => {
        const agent = token()
        const standard = token({ id: 'a', kind: 'standard', name: 'Kitchen script' })
        expect(agentTokensOf([standard, agent])).toEqual([agent])
    })

    it('lists the newest first, whatever order the server answered in', () => {
        const older = token({ id: 'older', createdAt: '2026-01-01T00:00:00.000Z' })
        const newer = token({ id: 'newer', createdAt: '2026-02-01T00:00:00.000Z' })
        expect(agentTokensOf([older, newer]).map((entry) => entry.id)).toEqual(['newer', 'older'])
        expect(agentTokensOf([newer, older]).map((entry) => entry.id)).toEqual(['newer', 'older'])
    })

    it('is empty for an account with no agent', () => {
        expect(agentTokensOf([])).toEqual([])
    })
})

describe('describeAgentTokenUse', () => {
    const now = new Date('2026-03-01T13:00:00.000Z')

    it('says when the token was made and that it was never used', () => {
        expect(describeAgentTokenUse(token(), now, 'en-GB')).toBe('Created 1 Mar 2026 · Never used')
    })

    it('says how long ago the agent last used it', () => {
        expect(describeAgentTokenUse(token({ lastUsedAt: '2026-03-01T10:00:00.000Z' }), now, 'en-GB'))
            .toBe('Created 1 Mar 2026 · Last used 3 hours ago')
    })
})

describe('describeAgentTokenExpiry', () => {
    it('says the day it expires, and that use moves the day on', () => {
        expect(describeAgentTokenExpiry(token(), 'en-GB')).toBe('Expires 1 Apr 2026 unless the agent uses it before then')
    })

    it('says nothing for a token with no expiry', () => {
        expect(describeAgentTokenExpiry(token({ expiresAt: null }), 'en-GB')).toBeNull()
    })
})

describe('wasAlreadyRevoked', () => {
    it('is true only for the server saying it has no such token', () => {
        expect(wasAlreadyRevoked(new SyncApiError('Not found', 404))).toBe(true)
        expect(wasAlreadyRevoked(new SyncApiError('Unauthorized', 401))).toBe(false)
        expect(wasAlreadyRevoked(new TypeError('Failed to fetch'))).toBe(false)
    })
})

describe('revokeFailureMessage', () => {
    it('names the agent and says the token still works when the server could not be reached', () => {
        expect(revokeFailureMessage(token(), new TypeError('Failed to fetch')))
            .toBe('"Agent on garden-laptop" is still signed in because the Sync Server could not be reached. Check your connection and try again.')
    })

    it('asks for a sign-in when the server no longer accepts this one', () => {
        expect(revokeFailureMessage(token(), new SyncApiError('Unauthorized', 401)))
            .toBe('"Agent on garden-laptop" is still signed in because your sign-in has ended. Sign in again, then revoke the agent.')
    })

    it('says the request failed for anything else, with no status code', () => {
        const message = revokeFailureMessage(token(), new SyncApiError('Internal error', 500))
        expect(message).toBe('"Agent on garden-laptop" is still signed in because the request failed. Try again.')
        expect(message).not.toMatch(/500/)
    })
})
