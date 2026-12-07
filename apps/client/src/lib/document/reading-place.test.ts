import { describe, expect, it } from 'vitest'

import { type KeptPlace, placeInForce, placeOnDevice, sanitizeForgotAt } from './reading-place'

interface Page {
    page: number
    at: number
}

/** One browser's storage for one file, which two windows read and write. */
function storage(initial: KeptPlace<Page> = {}) {
    let stored = initial
    return {
        stored: () => stored,
        memory: {
            read: () => stored,
            write: (change: KeptPlace<Page>) => {
                stored = { ...stored, ...change }
            },
        },
    }
}

describe('a place in force', () => {
    it('is the stored place when it was never forgotten', () => {
        expect(placeInForce({ page: 4, at: 10 }, undefined)).toEqual({ page: 4, at: 10 })
    })

    it('is none when the place was reached before it was forgotten, or as it was', () => {
        expect(placeInForce({ page: 4, at: 10 }, 20)).toBeUndefined()
        expect(placeInForce({ page: 4, at: 20 }, 20)).toBeUndefined()
    })

    it('is a place reached after the forget', () => {
        expect(placeInForce({ page: 9, at: 21 }, 20)).toEqual({ page: 9, at: 21 })
    })

    it('is none when there is no place', () => {
        expect(placeInForce(undefined, 20)).toBeUndefined()
        expect(placeInForce(null, undefined)).toBeUndefined()
    })

    it('reads a forget time only when it is a time', () => {
        expect(sanitizeForgotAt(20)).toBe(20)
        for (const raw of [undefined, null, 'soon', Number.NaN, -1, Infinity, {}]) expect(sanitizeForgotAt(raw)).toBeUndefined()
    })
})

describe('a place kept on the device', () => {
    it('starts from what the device holds, leaving out a forgotten place', () => {
        const { memory } = storage({ place: { page: 4, at: 10 }, forgotAt: 20 })
        expect(placeOnDevice(memory, () => {}).kept()).toEqual({ forgotAt: 20 })
    })

    it('writes a place for the next open', () => {
        const { memory, stored } = storage()
        const kept = placeOnDevice(memory, () => {})
        kept.setPlace({ page: 7, at: 3 })
        expect(kept.kept()).toEqual({ place: { page: 7, at: 3 } })
        expect(stored().place).toEqual({ page: 7, at: 3 })
    })

    it('forgets the place, tells its listeners, and brings it back on undo', () => {
        const { memory, stored } = storage({ place: { page: 7, at: 3 } })
        let heard = 0
        const kept = placeOnDevice(memory, () => heard++)
        const undo = kept.forgetPlace(9)
        expect(kept.kept()).toEqual({ forgotAt: 9 })
        expect(stored().forgotAt).toBe(9)
        expect(heard).toBe(1)
        undo()
        expect(kept.kept()).toEqual({ place: { page: 7, at: 3 } })
        expect(stored().forgotAt).toBeUndefined()
        expect(heard).toBe(2)
    })

    it('goes back to the forget before it on undo, not to none', () => {
        const { memory } = storage({ place: { page: 7, at: 30 }, forgotAt: 20 })
        const kept = placeOnDevice(memory, () => {})
        kept.forgetPlace(40)()
        expect(kept.kept()).toEqual({ place: { page: 7, at: 30 }, forgotAt: 20 })
    })

    it('leaves a later forget from another window alone when an earlier one is undone', () => {
        const { memory, stored } = storage({ place: { page: 7, at: 3 } })
        const here = placeOnDevice(memory, () => {})
        const there = placeOnDevice(memory, () => {})
        const undo = here.forgetPlace(9)
        there.forgetPlace(12)
        undo()
        expect(stored().forgotAt).toBe(12)
    })

    it('drops a write from a window that had not heard the place was forgotten, and tells that window', () => {
        const { memory, stored } = storage({ place: { page: 7, at: 3 } })
        let heard = 0
        const stale = placeOnDevice(memory, () => heard++)
        placeOnDevice(memory, () => {}).forgetPlace(9)
        // Reached after the forget, by a window still reading on from the forgotten place.
        stale.setPlace({ page: 8, at: 11 })
        expect(stored().place).toEqual({ page: 7, at: 3 })
        expect(stale.kept()).toEqual({ forgotAt: 9 })
        expect(heard).toBe(1)
        // Now that the window knows, what it reads on to is kept.
        stale.setPlace({ page: 12, at: 15 })
        expect(stale.kept()).toEqual({ place: { page: 12, at: 15 }, forgotAt: 9 })
    })

    it('never shows a place written with a time before the forget', () => {
        const { memory } = storage({ forgotAt: 9 })
        const kept = placeOnDevice(memory, () => {})
        kept.setPlace({ page: 8, at: 5 })
        expect(kept.kept()).toEqual({ forgotAt: 9 })
        expect(placeOnDevice(memory, () => {}).kept()).toEqual({ forgotAt: 9 })
    })
})
