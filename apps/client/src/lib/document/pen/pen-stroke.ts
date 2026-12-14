/**
 * A pen line as it is drawn: the points a pointer gives, steadied as they arrive, with the pen's
 * pressure where it has one, and settled once the pen comes off. The PDF reader's pen and a
 * [[Mind Map]]'s [[Pen Line]]s (ADR 0239) both capture with it, in whatever unit their surface uses.
 */

import { createStreamline, settleStroke, type Streamline } from './pen-geometry'

/** How far a stylus's pressure moves toward each new reading. */
export const PRESSURE_FOLLOW = 0.3

/** The points the browser merged into `event` since the last frame, or the event alone. */
export function samplesOf(event: PointerEvent): readonly PointerEvent[] {
    const events = event.getCoalescedEvents?.() ?? []
    return events.length > 0 ? events : [event]
}

export class PenStroke {
    /** The steadied points so far, a list of x, y. */
    readonly points: number[]
    /** One for each point when the pen gives pressure, else null. */
    readonly pressures: number[] | null
    private readonly steady: Streamline
    /** Where the pointer really is, which the steadied line trails. */
    private reached: [number, number]

    /**
     * Start at `x`, `y`. `minStep` is about one pixel on screen in the surface's unit, so the hand
     * settling adds no points; `pressure` is the first reading, or null to draw at one width.
     */
    constructor(x: number, y: number, minStep: number, pressure: number | null) {
        this.steady = createStreamline(minStep)
        this.steady.next(x, y)
        this.points = [x, y]
        this.pressures = pressure === null ? null : [pressure]
        this.reached = [x, y]
    }

    /** The pointer is at `x`, `y` with `pressure`: a point is added when the steadied line moves. */
    add(x: number, y: number, pressure: number): void {
        this.reached = [x, y]
        const steadied = this.steady.next(x, y)
        if (!steadied) return
        this.points.push(...steadied)
        if (this.pressures) {
            // A hand's pressure jitters more than its line does, and a width that jumps shows at once.
            const held = this.pressures[this.pressures.length - 1]
            this.pressures.push(Math.round((held + (pressure - held) * PRESSURE_FOLLOW) * 100) / 100)
        }
    }

    /** The finished stroke: it ends where the pen came off, and is settled once. */
    finish(): { points: number[]; pressures: number[] | null } {
        const { points, pressures, reached } = this
        // The steadied line trails the pointer, and the stroke ends where the pen came off the page.
        if (points.length > 2 || reached[0] !== points[0] || reached[1] !== points[1]) {
            points.push(...reached)
            if (pressures) pressures.push(pressures[pressures.length - 1])
        }
        return { points: settleStroke(points), pressures }
    }
}
