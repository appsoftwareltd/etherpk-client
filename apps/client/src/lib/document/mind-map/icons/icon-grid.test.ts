import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { gridNeighbour, type GridSpot, isGridKey } from './icon-grid'

/** Two groups: a row of four and a row of two, then, lower down, a row of three. */
const SPOTS: GridSpot[] = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 80, y: 0 },
    { x: 120, y: 0 },
    { x: 0, y: 40 },
    { x: 40, y: 40 },
    { x: 0, y: 110 },
    { x: 40, y: 110 },
    { x: 80, y: 110 },
]

describe('an arrow key on the picker’s grid', () => {
    it('goes to the icon before or after, across rows and groups, and stops at the ends', () => {
        expect(gridNeighbour(SPOTS, 3, 'ArrowRight')).toBe(4)
        expect(gridNeighbour(SPOTS, 6, 'ArrowLeft')).toBe(5)
        expect(gridNeighbour(SPOTS, 0, 'ArrowLeft')).toBe(0)
        expect(gridNeighbour(SPOTS, 8, 'ArrowRight')).toBe(8)
    })

    it('goes to the icon in line with it in the row below or above, or the nearest one there', () => {
        expect(gridNeighbour(SPOTS, 1, 'ArrowDown')).toBe(5)
        // The row below is shorter: the nearest icon of it.
        expect(gridNeighbour(SPOTS, 3, 'ArrowDown')).toBe(5)
        // Across the gap between two groups.
        expect(gridNeighbour(SPOTS, 5, 'ArrowDown')).toBe(7)
        expect(gridNeighbour(SPOTS, 8, 'ArrowUp')).toBe(5)
        expect(gridNeighbour(SPOTS, 2, 'ArrowUp')).toBe(2)
        expect(gridNeighbour(SPOTS, 7, 'ArrowDown')).toBe(7)
    })

    it('Home and End go to the first and the last', () => {
        expect(gridNeighbour(SPOTS, 4, 'Home')).toBe(0)
        expect(gridNeighbour(SPOTS, 4, 'End')).toBe(8)
        expect(gridNeighbour([], 0, 'Home')).toBe(-1)
    })

    it('always lands on an icon of the grid, and down then up from a full row comes back', () => {
        const gridArb = fc.tuple(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 40 })).map(([columns, count]) => ({ columns, spots: Array.from({ length: count }, (_, i) => ({ x: (i % columns) * 40, y: Math.floor(i / columns) * 40 })) }))
        fc.assert(
            fc.property(gridArb, fc.nat(), fc.constantFrom('ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'), ({ columns, spots }, pick, key) => {
                const at = pick % spots.length
                const next = gridNeighbour(spots, at, key as 'Home')
                expect(next).toBeGreaterThanOrEqual(0)
                expect(next).toBeLessThan(spots.length)
                // In a grid of whole rows, down is one row on in the same column, and up from there is back.
                if (key === 'ArrowDown' && at + columns < spots.length) {
                    expect(next).toBe(at + columns)
                    expect(gridNeighbour(spots, next, 'ArrowUp')).toBe(at)
                }
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })

    it('is one of six keys', () => {
        expect(isGridKey('ArrowDown')).toBe(true)
        expect(isGridKey('Enter')).toBe(false)
    })
})
