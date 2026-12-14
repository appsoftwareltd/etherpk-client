import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { cameraAbout, showsAny, viewMiddle } from './camera'
import { mapViewKey } from './map-device-memory'
import { MapViewMemory, parseKeptView } from './map-view-memory'

const viewMemoryKey = (target: string, graph = 'g1') => mapViewKey(graph, target)!

function storage(initial: Record<string, string> = {}) {
    const held = new Map(Object.entries(initial))
    return { held, getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value) }
}

describe('where a Mind Map was left', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('is nothing the first time a map is opened', () => {
        expect(new MapViewMemory(viewMemoryKey('Garden'), storage()).kept).toBeNull()
    })

    it('is written once the view has stood still, not on every move, and read at the next opening', () => {
        const store = storage()
        const memory = new MapViewMemory(viewMemoryKey('Garden'), store, 400)
        memory.keep({ x: 10, y: 20, zoom: 0.5 })
        vi.advanceTimersByTime(300)
        memory.keep({ x: 30.26, y: -40, zoom: 1.25 })
        vi.advanceTimersByTime(300)
        expect(store.held.size).toBe(0)
        vi.advanceTimersByTime(100)
        expect(store.held.get(viewMemoryKey('Garden'))).toBe('{"x":30.3,"y":-40,"zoom":1.25}')
        expect(new MapViewMemory(viewMemoryKey('Garden'), store).kept).toEqual({ x: 30.3, y: -40, zoom: 1.25 })
        expect(new MapViewMemory(viewMemoryKey('Kitchen'), store).kept).toBeNull()
    })

    it('is one graph’s: a page of the same name in another graph opens as for the first time', () => {
        const store = storage()
        const memory = new MapViewMemory(viewMemoryKey('Garden', 'g1'), store, 400)
        memory.keep({ x: 5, y: 6, zoom: 2 })
        memory.flush()
        expect(new MapViewMemory(viewMemoryKey('Garden', 'g1'), store).kept).toEqual({ x: 5, y: 6, zoom: 2 })
        expect(new MapViewMemory(viewMemoryKey('Garden', 'g2'), store).kept).toBeNull()
    })

    it('keeps nothing for a map with no graph open round it', () => {
        const store = storage()
        const memory = new MapViewMemory(null, store, 400)
        memory.keep({ x: 5, y: 6, zoom: 2 })
        memory.flush()
        expect(store.held.size).toBe(0)
        expect(memory.kept).toBeNull()
    })

    it('writes what is waiting when the View closes', () => {
        const store = storage()
        const memory = new MapViewMemory(viewMemoryKey('Garden'), store, 400)
        memory.keep({ x: 1, y: 2, zoom: 1 })
        memory.flush()
        expect(store.held.get(viewMemoryKey('Garden'))).toBe('{"x":1,"y":2,"zoom":1}')
        memory.flush()
        expect(store.held.size).toBe(1)
    })

    it('reads a damaged entry as none', () => {
        for (const raw of ['', 'not json', '{}', '{"x":1,"y":2}', '{"x":1,"y":2,"zoom":0}', '{"x":1,"y":2,"zoom":50}', '{"x":"1","y":2,"zoom":1}', '{"x":null,"y":2,"zoom":1}', 'null', '[1,2,3]']) expect(parseKeptView(raw), raw).toBeNull()
        expect(parseKeptView(null)).toBeNull()
    })

    it('holds for the visit where the device keeps nothing', () => {
        const refusing = {
            getItem: () => {
                throw new Error('no storage')
            },
            setItem: () => {
                throw new Error('no storage')
            },
        }
        const memory = new MapViewMemory(viewMemoryKey('Garden'), refusing, 0)
        expect(memory.kept).toBeNull()
        memory.keep({ x: 1, y: 2, zoom: 1 })
        expect(() => memory.flush()).not.toThrow()
        expect(() => new MapViewMemory(viewMemoryKey('Garden'), null).flush()).not.toThrow()
    })
})

describe('the camera a map opens with', () => {
    it('puts a point of the map in the middle of the View, and reads the same point back', () => {
        const camera = cameraAbout(300, -120, 0.5, 1000, 600)
        expect(camera).toEqual({ zoom: 0.5, left: 350, top: 360 })
        expect(viewMiddle(camera, 1000, 600)).toEqual({ x: 300, y: -120 })
        // The same point is in the middle of a narrower View.
        expect(viewMiddle(cameraAbout(300, -120, 0.5, 400, 300), 400, 300)).toEqual({ x: 300, y: -120 })
    })

    it('knows whether any Node shows', () => {
        const camera = cameraAbout(0, 0, 1, 1000, 600)
        expect(showsAny(camera, [{ x: 480, y: 0, w: 100, h: 40 }], 1000, 600)).toBe(true)
        expect(showsAny(camera, [{ x: 501, y: 0, w: 100, h: 40 }], 1000, 600)).toBe(false)
        expect(showsAny(camera, [{ x: 0, y: -400, w: 100, h: 40 }], 1000, 600)).toBe(false)
        expect(showsAny(camera, [], 1000, 600)).toBe(false)
    })
})
