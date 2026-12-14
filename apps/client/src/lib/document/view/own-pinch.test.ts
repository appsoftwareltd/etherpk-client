import { describe, expect, it } from 'vitest'

import { keepPinchFromBrowser } from './own-pinch'

/** An element that keeps its listeners, and the events a screen sends it. */
function rig() {
    const listeners = new Map<string, { run: (event: Event) => void; passive: boolean | undefined }>()
    const abort = new AbortController()
    const element = { addEventListener: (type: string, run: (event: Event) => void, options: AddEventListenerOptions) => void listeners.set(type, { run, passive: options.passive }) }
    keepPinchFromBrowser(element as unknown as HTMLElement, abort.signal)
    const fire = (type: string, touches?: number, cancelable = true) => {
        let prevented = false
        listeners.get(type)!.run({ type, cancelable, touches: touches === undefined ? undefined : { length: touches }, preventDefault: () => void (prevented = true) } as unknown as Event)
        return prevented
    }
    return { listeners, fire }
}

describe('a surface that zooms itself', () => {
    it('refuses the pinch Safari would make of two fingers', () => {
        const { fire } = rig()
        expect(fire('gesturestart')).toBe(true)
        expect(fire('gesturechange')).toBe(true)
    })

    it('refuses the browser’s zoom of the page when two fingers are down, wherever on it they are', () => {
        const { fire } = rig()
        expect(fire('touchstart', 2)).toBe(true)
        expect(fire('touchmove', 2)).toBe(true)
        expect(fire('touchmove', 3)).toBe(true)
    })

    it('leaves one finger to scroll a list or press a button', () => {
        const { fire } = rig()
        expect(fire('touchstart', 1)).toBe(false)
        expect(fire('touchmove', 1)).toBe(false)
    })

    it('does not refuse what the browser says cannot be refused', () => {
        const { fire } = rig()
        expect(fire('touchmove', 2, false)).toBe(false)
    })

    it('listens so that it can refuse', () => {
        const { listeners } = rig()
        expect([...listeners.keys()].sort()).toEqual(['gesturechange', 'gesturestart', 'touchmove', 'touchstart'])
        for (const { passive } of listeners.values()) expect(passive).toBe(false)
    })
})
