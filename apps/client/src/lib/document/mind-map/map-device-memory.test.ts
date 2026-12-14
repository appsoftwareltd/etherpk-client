import { describe, expect, it } from 'vitest'

import { mapFoldsKey, mapMemoryKeysIn, mapViewKey } from './map-device-memory'

/** A `localStorage` of the given keys. */
function storageOf(keys: string[]) {
    return { length: keys.length, key: (i: number) => keys[i] ?? null }
}

describe('what a device keeps for a Mind Map', () => {
    it('is kept under the graph and the page, so two graphs with a page of one name share nothing', () => {
        expect(mapViewKey('g1', 'Garden')).not.toBe(mapViewKey('g2', 'Garden'))
        expect(mapFoldsKey('g1', 'Garden')).not.toBe(mapFoldsKey('g2', 'Garden'))
        expect(mapViewKey('g1', 'Garden')).not.toBe(mapFoldsKey('g1', 'Garden'))
    })

    it('tells a page whose name holds a colon from a graph whose id starts another’s', () => {
        // Graph `g1` with a page `x:Garden`, and graph `g1:x` with a page `Garden`.
        expect(mapViewKey('g1', 'x:Garden')).not.toBe(mapViewKey('g1:x', 'Garden'))
        const own = [mapViewKey('g1', 'x:Garden')!, mapFoldsKey('g1', 'Garden')!]
        const keys = [...own, mapViewKey('g1:x', 'Garden')!, mapViewKey('g10', 'Garden')!, 'etherpk:folds:g1']
        expect(mapMemoryKeysIn(storageOf(keys), 'g1')).toEqual(own)
    })

    it('is nothing for a map with no graph open round it', () => {
        expect(mapViewKey(null, 'Garden')).toBeNull()
        expect(mapFoldsKey(null, 'Garden')).toBeNull()
    })
})
