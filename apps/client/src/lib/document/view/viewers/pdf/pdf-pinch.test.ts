import { afterEach, describe, expect, it, vi } from 'vitest'

import { listenForPinch, Pinch, type PinchChange, wheelZoomFactor } from './pdf-pinch'

describe('how far the wheel zooms a PDF', () => {
    it('takes one step of a mouse wheel, however large the browser reports it', () => {
        const step = wheelZoomFactor(-120, 0)
        expect(step).toBeGreaterThan(1.1)
        expect(step).toBeLessThan(1.3)
        expect(wheelZoomFactor(-600, 0)).toBe(step)
        expect(wheelZoomFactor(-3, 1)).toBe(step)
    })

    it('zooms out by the same step it zooms in', () => {
        expect(wheelZoomFactor(120, 0)).toBeCloseTo(1 / wheelZoomFactor(-120, 0))
    })

    it('follows the small movements of a trackpad pinch', () => {
        expect(wheelZoomFactor(-2, 0)).toBeLessThan(wheelZoomFactor(-8, 0))
        expect(wheelZoomFactor(-2, 0)).toBeGreaterThan(1)
    })
})

describe('two fingers on a page', () => {
    it('measure the zoom from where they took hold, however many moves it took', () => {
        const pinch = new Pinch({ distance: 100, origin: [0, 0] })
        for (let distance = 101; distance <= 200; distance++) pinch.move({ distance, origin: [0, 0] })
        // From 102, where the fingers had moved enough to mean a zoom.
        expect(pinch.take()?.zoom).toBeCloseTo(200 / 102)
    })

    it('do not zoom while they only move together', () => {
        const pinch = new Pinch({ distance: 100, origin: [0, 0] })
        pinch.move({ distance: 101, origin: [20, 30] })
        expect(pinch.take()).toEqual({ origin: [20, 30], pan: [20, 30], zoom: 1 })
        expect(pinch.take()).toBeNull()
    })
})

describe('listening for two fingers', () => {
    afterEach(() => vi.unstubAllGlobals())

    /** An element that keeps its listeners, and frames run by hand. */
    function rig() {
        const listeners = new Map<string, (event: unknown) => void>()
        const frames: (() => void)[] = []
        vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run))
        vi.stubGlobal('cancelAnimationFrame', () => void frames.splice(0))
        const changes: PinchChange[] = []
        const ended = vi.fn()
        const started = vi.fn()
        const abort = new AbortController()
        listenForPinch(
            { addEventListener: (type: string, run: (event: unknown) => void) => void listeners.set(type, run) } as unknown as HTMLElement,
            { onStart: started, onMove: (change) => void changes.push(change), onEnd: ended },
            abort.signal,
        )
        /** What the fingers are on: parts of a page, which keep their own listeners as any element does. */
        const under = [0, 1].map(() => {
            const own = new Map<string, (event: unknown) => void>()
            return { own, addEventListener: (type: string, run: (event: unknown) => void) => void own.set(type, run) }
        })
        const fingers = (spread: number, x = 0) => ({ touches: [{ clientX: x - spread / 2, clientY: 0, target: under[0] }, { clientX: x + spread / 2, clientY: 0, target: under[1] }], preventDefault: () => {} })
        return {
            changes,
            ended,
            abort,
            started,
            /** A finger lifts from a part of the page that was taken out of the page under it: the event comes to that part alone. */
            liftFromRemoved: (finger: 0 | 1, left: number) => under[finger].own.get('touchend')!({ touches: { length: left }, preventDefault: () => {} }),
            /** One finger comes down alone. */
            one: () => listeners.get('touchstart')!({ touches: [{ clientX: 0, clientY: 0, target: under[0] }], preventDefault: () => {} }),
            frame: () => frames.splice(0).forEach((run) => run()),
            fire: (type: string, spread: number, x?: number) => listeners.get(type)!(fingers(spread, x)),
            lift: () => listeners.get('touchend')!({ touches: [], preventDefault: () => {} }),
        }
    }

    it('tells one change a frame, with every move in it', () => {
        const { changes, fire, frame } = rig()
        fire('touchstart', 100)
        for (const spread of [110, 130, 150]) fire('touchmove', spread, spread - 100)
        expect(changes).toEqual([])
        frame()
        expect(changes).toHaveLength(1)
        expect(changes[0].pan).toEqual([50, 0])
        expect(changes[0].zoom).toBeCloseTo(150 / 110)
    })

    it('tells the last moves as the fingers lift, then that they have', () => {
        const { changes, ended, fire, lift } = rig()
        fire('touchstart', 100)
        fire('touchmove', 140, 5)
        lift()
        expect(changes).toHaveLength(1)
        expect(ended).toHaveBeenCalledTimes(1)
        lift()
        expect(ended).toHaveBeenCalledTimes(1)
    })

    it('hears the fingers lift from a part of the page that was redrawn under them', () => {
        const { ended, fire, liftFromRemoved } = rig()
        fire('touchstart', 100)
        fire('touchmove', 140, 5)
        // The page drew itself again mid pinch: what the fingers were on is out of the page, and their
        // lifting is told to it alone, never to the reader's scroller.
        liftFromRemoved(0, 1)
        expect(ended).toHaveBeenCalledTimes(1)
        liftFromRemoved(1, 0)
        expect(ended).toHaveBeenCalledTimes(1)
    })

    it('ends a pinch it never heard the end of when the next finger comes down', () => {
        const { ended, started, fire, one } = rig()
        fire('touchstart', 100)
        fire('touchmove', 140)
        // No lift is heard. A single finger then comes down: the two are gone.
        one()
        expect(ended).toHaveBeenCalledTimes(1)
        // And two that come down while a pinch is still in hand end it before they start their own.
        fire('touchstart', 100)
        fire('touchstart', 120)
        expect(started).toHaveBeenCalledTimes(3)
        expect(ended).toHaveBeenCalledTimes(2)
    })

    it('tells nothing once the reader has closed', () => {
        const { changes, abort, fire, frame } = rig()
        fire('touchstart', 100)
        fire('touchmove', 140)
        abort.abort()
        frame()
        expect(changes).toEqual([])
    })
})
