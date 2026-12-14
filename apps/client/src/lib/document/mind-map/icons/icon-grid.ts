/**
 * Moving over the picker's grid of icons with the arrow keys. The grid wraps to the picker's width
 * and is broken into groups, so a row is whatever stands at one height: the key moves by where the
 * buttons are drawn, not by a count of columns.
 */

/** Where a button of the grid is drawn: its left and top. */
export interface GridSpot {
    x: number
    y: number
}

export type GridKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End'

export const isGridKey = (key: string): key is GridKey => ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)

/**
 * The button `key` moves to from the button at `at`, among `spots` in reading order. Left and right
 * go to the one before and after, across rows and groups. Up and down go to the nearest row above or
 * below, to the button nearest in line with this one. A key with nowhere to go stays.
 */
export function gridNeighbour(spots: readonly GridSpot[], at: number, key: GridKey): number {
    if (spots.length === 0) return -1
    if (key === 'Home') return 0
    if (key === 'End') return spots.length - 1
    if (key === 'ArrowLeft') return Math.max(0, at - 1)
    if (key === 'ArrowRight') return Math.min(spots.length - 1, at + 1)
    const here = spots[at]
    const down = key === 'ArrowDown'
    // The rows on the side asked for: half a pixel of slack, since a row's buttons can differ by a rounding.
    const beyond = spots.map((spot, index) => ({ spot, index })).filter(({ spot }) => (down ? spot.y > here.y + 0.5 : spot.y < here.y - 0.5))
    if (beyond.length === 0) return at
    const row = down ? Math.min(...beyond.map(({ spot }) => spot.y)) : Math.max(...beyond.map(({ spot }) => spot.y))
    const inRow = beyond.filter(({ spot }) => Math.abs(spot.y - row) <= 0.5)
    return inRow.reduce((best, each) => (Math.abs(each.spot.x - here.x) < Math.abs(best.spot.x - here.x) ? each : best)).index
}
