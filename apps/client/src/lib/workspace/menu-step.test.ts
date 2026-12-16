import { describe, expect, it } from 'vitest'

import { menuStep } from './menu-step'

describe('menuStep', () => {
    it('moves down and up through the items, wrapping at each end', () => {
        expect(menuStep('ArrowDown', 0, 3)).toBe(1)
        expect(menuStep('ArrowDown', 2, 3)).toBe(0)
        expect(menuStep('ArrowUp', 2, 3)).toBe(1)
        expect(menuStep('ArrowUp', 0, 3)).toBe(2)
    })

    // -1 is the focus on the menu's button or on the menu itself.
    it('enters the menu at its first item on Down and its last on Up', () => {
        expect(menuStep('ArrowDown', -1, 2)).toBe(0)
        expect(menuStep('ArrowUp', -1, 2)).toBe(1)
    })

    it('goes to the first item on Home and the last on End', () => {
        expect(menuStep('Home', 1, 4)).toBe(0)
        expect(menuStep('End', 1, 4)).toBe(3)
    })

    it('moves nothing for any other key', () => {
        for (const key of ['Enter', ' ', 'Tab', 'a', 'Escape']) expect(menuStep(key, 0, 2)).toBeNull()
    })
})
