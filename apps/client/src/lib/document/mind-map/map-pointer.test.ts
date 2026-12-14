import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { Camera } from './camera'
import type { Gesture } from './map-gesture'
import { MapPointer } from './map-pointer'

/** What a press is on: empty canvas, or a control of the map's own (the editor of a Node being typed in, a bar). */
type On = 'canvas' | 'own'

/** A pointer event of the map, at `x`, `y` of the View. */
function event(type: string, id: number, x: number, y: number, with_: { on?: On; pointerType?: string; isPrimary?: boolean; timeStamp?: number } = {}): PointerEvent {
    const own = with_.on === 'own'
    const target = { closest: (selector: string) => (own && selector.includes('.mm-editor') ? {} : null) }
    return { type, pointerId: id, clientX: x, clientY: y, target, pointerType: with_.pointerType ?? 'touch', isPrimary: with_.isPrimary ?? false, button: 0, timeStamp: with_.timeStamp ?? 0, isTrusted: false } as unknown as PointerEvent
}

/** The map's pointers over a canvas that only keeps its camera, with every gesture a press starts noted. */
function rig(tool: 'select' | 'pen' = 'select') {
    const canvas = { surface: null, local: (at: MouseEvent) => ({ x: at.clientX, y: at.clientY }), camera: { left: 0, top: 0, zoom: 1 } as Camera, drag: null }
    const started: { id: number; moves: number; ups: number; cancels: number }[] = []
    const gestures = {
        start: (at: PointerEvent): Gesture => {
            const note = { id: at.pointerId, moves: 0, ups: 0, cancels: 0 }
            started.push(note)
            return { immediate: tool === 'pen', move: () => void note.moves++, up: () => void note.ups++, cancel: () => void note.cancels++ }
        },
        overLine: () => false,
        hover: () => {},
        leave: () => {},
    }
    const pointer = new MapPointer({ locked: false }, canvas as never, { tool }, gestures, { open: () => {} })
    return {
        pointer,
        canvas,
        started,
        down: (id: number, x: number, y: number, with_: Parameters<typeof event>[4] = {}) => pointer.onDown(event('pointerdown', id, x, y, with_)),
        move: (id: number, x: number, y: number, with_: Parameters<typeof event>[4] = {}) => pointer.onMove(event('pointermove', id, x, y, with_)),
        up: (id: number, with_: Parameters<typeof event>[4] = {}) => pointer.onUp(event('pointerup', id, 0, 0, with_)),
        cancel: (id: number) => pointer.onUp(event('pointercancel', id, 0, 0)),
    }
}

/** Two fresh fingers come down 100px apart and spread to 200px: the zoom they leave the map at. */
function freshPinch(map: ReturnType<typeof rig>, ids: [number, number] = [90, 91]): number {
    const before = map.canvas.camera.zoom
    map.down(ids[0], 100, 300, { isPrimary: true })
    map.down(ids[1], 200, 300)
    map.move(ids[1], 300, 300)
    const after = map.canvas.camera.zoom
    map.up(ids[0])
    map.up(ids[1])
    return after / before
}

describe('two fingers on a Mind Map', () => {
    it('count a finger on a control that stops its press before the map hears it, heard on the way down', () => {
        // The editor's resize handle stops its press: the map hears it only on the way down (`onDownKept`).
        const kept = (id: number, x: number, y: number, on: string, pointerType = 'touch') => {
            const target = { closest: (selector: string) => (selector.split(',').some((each) => each.trim() === on) || (on === '.cm-md-resize-handle' && selector.includes('.mm-editor')) ? {} : null) }
            return { type: 'pointerdown', pointerId: id, clientX: x, clientY: y, target, pointerType, isPrimary: true, button: 0, timeStamp: 0, isTrusted: false } as unknown as PointerEvent
        }
        const map = rig()
        map.pointer.onDownKept(kept(1, 100, 300, '.cm-md-resize-handle'))
        expect(map.pointer.fingers).toBe(1)
        expect(map.started, 'the press is the handle’s own').toEqual([])
        // The second finger, on the canvas, makes a pinch of the two.
        map.down(2, 200, 300)
        map.move(2, 300, 300)
        expect(map.canvas.camera.zoom).toBeCloseTo(2)
        // A finger anywhere else is heard on the way up, as ever, and a mouse or a pen on the handle is not counted.
        const other = rig()
        other.pointer.onDownKept(kept(1, 100, 300, '.mm-node'))
        other.pointer.onDownKept(kept(2, 100, 300, '.cm-md-resize-handle', 'pen'))
        expect(other.pointer.fingers).toBe(0)
    })

    it('zoom the map as they spread, and give up the press the first one began', () => {
        const map = rig()
        expect(freshPinch(map)).toBeCloseTo(2)
        expect(map.started).toEqual([{ id: 90, moves: 0, ups: 0, cancels: 1 }])
        expect(map.pointer.fingers).toBe(0)
    })

    it('zoom the map when they are on the Node being typed in, or one of them on a bar', () => {
        const both = rig()
        both.down(1, 100, 300, { on: 'own', isPrimary: true })
        both.down(2, 200, 300, { on: 'own' })
        both.move(2, 300, 300)
        expect(both.canvas.camera.zoom).toBeCloseTo(2)
        // Neither finger starts a gesture of the map's: a press on the editor is the editor's.
        expect(both.started).toEqual([])

        const one = rig()
        one.down(1, 100, 300, { on: 'own', isPrimary: true })
        one.down(2, 200, 300)
        one.move(2, 300, 300)
        expect(one.canvas.camera.zoom).toBeCloseTo(2)
        expect(one.started).toEqual([])
    })

    it('leave one finger on a control of the map’s own to that control', () => {
        const map = rig()
        map.down(1, 100, 300, { on: 'own', isPrimary: true })
        map.move(1, 160, 300)
        map.up(1)
        expect(map.started).toEqual([])
        expect(map.canvas.camera).toEqual({ left: 0, top: 0, zoom: 1 })
    })

    it('still zoom after a finger whose release the map never heard', () => {
        const map = rig()
        map.down(1, 100, 300, { isPrimary: true })
        map.down(2, 200, 300)
        // The second finger lifts and its release is heard. The first one's never arrives.
        map.up(2)
        expect(freshPinch(map)).toBeCloseTo(2)
        expect(map.pointer.fingers).toBe(0)
    })

    it('give up the press of a finger whose release never came, when the next finger comes down', () => {
        const map = rig()
        map.down(1, 100, 300, { isPrimary: true })
        map.move(1, 150, 300)
        // No release. The next first finger shows the last one is gone.
        map.down(2, 400, 300, { isPrimary: true })
        expect(map.started[0]).toMatchObject({ id: 1, cancels: 1, ups: 0 })
        expect(map.started[1]).toMatchObject({ id: 2 })
        expect(map.pointer.fingers).toBe(1)
    })

    it('start nothing with a third finger, and go on from where they are when it lifts', () => {
        const map = rig('pen')
        map.down(1, 100, 300, { isPrimary: true })
        map.down(2, 200, 300)
        map.down(3, 500, 500)
        // The third finger draws no Pen Line.
        expect(map.started.map((each) => each.id)).toEqual([1])
        map.move(2, 300, 300)
        expect(map.canvas.camera.zoom).toBeCloseTo(2)
        // The first finger lifts: the two left are 200px and more apart, and the map does not jump to their span.
        const before = map.canvas.camera
        map.up(1)
        map.move(3, 500, 501)
        expect(map.canvas.camera.zoom).toBeCloseTo(before.zoom, 1)
        map.up(2)
        map.up(3)
        expect(map.pointer.fingers).toBe(0)
    })

    it('zoom with a pen tool in hand, and write no line for the first finger', () => {
        const map = rig('pen')
        expect(freshPinch(map)).toBeCloseTo(2)
        expect(map.started).toEqual([{ id: 90, moves: 0, ups: 0, cancels: 1 }])
    })

    it('are a resting hand while the pen is down', () => {
        const map = rig('pen')
        map.down(7, 50, 50, { pointerType: 'pen', isPrimary: true, timeStamp: 1000 })
        map.down(1, 100, 300, { isPrimary: true, timeStamp: 1010 })
        map.down(2, 200, 300, { timeStamp: 1020 })
        map.move(2, 300, 300, { timeStamp: 1030 })
        expect(map.canvas.camera.zoom).toBe(1)
        // The pen's line goes on.
        expect(map.started).toEqual([{ id: 7, moves: 0, ups: 0, cancels: 0 }])
    })

    it('hear a release that comes to the window and not to the map', () => {
        const map = rig()
        map.down(1, 100, 300, { isPrimary: true })
        map.pointer.onReleaseElsewhere(event('pointerup', 1, 0, 0))
        expect(map.pointer.fingers).toBe(0)
        // One the map does not hold changes nothing.
        map.pointer.onReleaseElsewhere(event('pointerup', 5, 0, 0))
        expect(map.started).toEqual([{ id: 1, moves: 0, ups: 1, cancels: 0 }])
    })
})

describe('any run of fingers on a Mind Map', () => {
    /** One step: a finger comes down on the canvas or a control, lifts with its release heard, is cancelled, or lifts unheard. */
    const step = fc.record({ finger: fc.integer({ min: 0, max: 3 }), does: fc.constantFrom('down', 'down-own', 'up', 'cancel', 'lost', 'move') })
    const runs = Number(process.env.EDITOR_FUZZ_RUNS ?? 500)

    /** Plays `steps` as a screen would send them. Returns the fingers still down. */
    function play(map: ReturnType<typeof rig>, steps: readonly { finger: number; does: string }[], lose: boolean): Set<number> {
        const down = new Set<number>()
        let next = 1
        const ids = new Map<number, number>()
        for (const { finger, does } of steps) {
            if (does === 'down' || does === 'down-own') {
                if (down.has(finger)) continue
                // A screen gives each touch a new id, and calls the first finger down the primary one.
                ids.set(finger, next++)
                map.down(ids.get(finger)!, 100 + finger * 90, 300, { on: does === 'down' ? 'canvas' : 'own', isPrimary: down.size === 0 })
                down.add(finger)
                continue
            }
            if (!down.has(finger)) continue
            if (does === 'move') map.move(ids.get(finger)!, 120 + finger * 95, 310)
            else {
                down.delete(finger)
                if (does === 'up') map.up(ids.get(finger)!)
                else if (does === 'cancel') map.cancel(ids.get(finger)!)
                else if (!lose) map.up(ids.get(finger)!)
            }
        }
        for (const finger of down) map.up(ids.get(finger)!)
        return down
    }

    it('counts no finger once each has lifted and been heard', () => {
        fc.assert(
            fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
                const map = rig()
                play(map, steps, false)
                expect(map.pointer.fingers).toBe(0)
                expect(freshPinch(map, [900, 901])).toBeCloseTo(2)
            }),
            { seed: 20261212, numRuns: runs },
        )
    })

    it('zooms with two fresh fingers, whatever releases went unheard before', () => {
        fc.assert(
            fc.property(fc.array(step, { maxLength: 30 }), (steps) => {
                const map = rig()
                play(map, steps, true)
                expect(freshPinch(map, [900, 901])).toBeCloseTo(2)
                expect(map.pointer.fingers).toBe(0)
            }),
            { seed: 20261212, numRuns: runs },
        )
    })
})
