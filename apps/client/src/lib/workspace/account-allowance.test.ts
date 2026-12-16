import { describe, expect, it } from 'vitest'

import { UNLIMITED_ALLOWANCE } from '@appsoftwareltd/etherpk-shared'

import { graphAllowanceLine } from './account-allowance'

const MIB = 1024 * 1024
const limits = (over: Partial<Parameters<typeof graphAllowanceLine>[0]> = {}) => ({
    ownedGraphs: 25,
    playersPerGraph: 10,
    assetBytes: 512 * MIB,
    ...over,
})

describe('graphAllowanceLine', () => {
    it('says how many players a graph takes and how large a file can be', () => {
        expect(graphAllowanceLine(limits())).toBe('10 players per graph · files up to 512 MiB')
    })

    it('uses the singular for one player', () => {
        expect(graphAllowanceLine(limits({ playersPerGraph: 1 }))).toBe('1 player per graph · files up to 512 MiB')
    })

    it('leaves out a part that has no limit', () => {
        expect(graphAllowanceLine(limits({ playersPerGraph: UNLIMITED_ALLOWANCE }))).toBe('Files up to 512 MiB')
        expect(graphAllowanceLine(limits({ assetBytes: UNLIMITED_ALLOWANCE }))).toBe('10 players per graph')
    })

    // A self-hosted server sets no limits, and its account card says nothing about them.
    it('is null where nothing is limited', () => {
        expect(graphAllowanceLine(limits({ playersPerGraph: UNLIMITED_ALLOWANCE, assetBytes: UNLIMITED_ALLOWANCE }))).toBeNull()
    })

    // An account that may own no graph has none to share or fill, so the limits would describe nothing.
    it('is null for an account that may own no graph', () => {
        expect(graphAllowanceLine(limits({ ownedGraphs: 0 }))).toBeNull()
    })
})
