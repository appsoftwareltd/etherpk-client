import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { pressureWidth, strokeShape } from './pen-geometry'
import { PenStroke } from './pen-stroke'

describe('a pen line as it is drawn', () => {
    it('drops movements under a step, and ends where the pen came off', () => {
        const stroke = new PenStroke(0, 0, 1, null)
        stroke.add(0.2, 0.2, 0.5)
        expect(stroke.points).toEqual([0, 0])
        stroke.add(10, 0, 0.5)
        expect(stroke.points.length).toBe(4)
        const { points, pressures } = stroke.finish()
        expect(points.slice(-2)).toEqual([10, 0])
        expect(pressures).toBeNull()
    })

    it('eases its pressure toward each reading, one for each point', () => {
        const stroke = new PenStroke(0, 0, 1, 0.2)
        stroke.add(10, 0, 1)
        stroke.add(20, 0, 1)
        expect(stroke.pressures).toEqual([0.2, 0.44, 0.61])
        const { points, pressures } = stroke.finish()
        expect(pressures!.length).toBe(points.length / 2)
    })

    it('for any pressures, the line keeps each point’s width when the pen lifts: only the last point is added, at the last width', () => {
        fc.assert(
            fc.property(fc.array(fc.tuple(fc.integer({ min: 2, max: 40 }), fc.double({ min: 0, max: 1, noNaN: true })), { minLength: 1, maxLength: 40 }), fc.double({ min: 0, max: 1, noNaN: true }), (steps, first) => {
                const stroke = new PenStroke(0, 0, 1, first)
                let x = 0
                for (const [dx, pressure] of steps) stroke.add((x += dx), 0, pressure)
                const live = [...stroke.pressures!]
                const { points, pressures } = stroke.finish()
                expect(pressures!.slice(0, live.length)).toEqual(live)
                expect(pressures!.length).toBe(points.length / 2)
                expect(pressures!.at(-1)).toBe(live.at(-1))
            }),
        )
    })
})

describe('how a pen line is drawn, while it is drawn and once it is kept', () => {
    it('a line with pressures fills the outline its pressures give, and a line with none strokes its path', () => {
        const shaped = strokeShape([0, 0, 10, 0, 20, 0], [0.1, 0.1, 0.1], 4)
        expect(shaped.filled).toBe(true)
        // Half the width a pressure of 0.1 gives, on each side of the line.
        const half = pressureWidth(4, 0.1) / 2
        expect(shaped.d.startsWith(`M0 ${Math.round(half * 100) / 100}`)).toBe(true)
        const plain = strokeShape([0, 0, 10, 0, 20, 0], null, 4)
        expect(plain).toEqual({ d: 'M0 0Q10 0 15 0L20 0', filled: false })
    })

    it('a pen that has only touched down draws a dot of its pressure’s width', () => {
        const stroke = new PenStroke(5, 5, 1, 0.5)
        const dot = strokeShape(stroke.points, stroke.pressures, 4)
        expect(dot.filled).toBe(true)
        expect(dot.d).toMatch(/^M3 5A2 2 /)
    })
})
