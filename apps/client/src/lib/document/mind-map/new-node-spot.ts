/**
 * Where a new [[Node]] goes when a person asks for one on a [[Mind Map]]'s toolbar (New node): the
 * middle of the View, where they are looking, over whatever stands there. The Node is put in front
 * of everything on the map (`addPlacedNode`), so it is seen over what it covers. Pure: the camera
 * and the Nodes' boxes in, a place out.
 */

import { type Camera, toMap } from './camera'
import type { Box, Size } from './layout'

/** How far down and across a new Node steps from a Node that stands where it would: the dot grid's pitch. */
export const CASCADE_STEP = 24

interface Corner {
    x: number
    y: number
}

/** Whether a Node with its corner at `a` stands on the spot of one with its corner at `b`: less than half a step from it, across and down. */
const onSameSpot = (a: Corner, b: Corner): boolean => Math.abs(a.x - b.x) < CASCADE_STEP / 2 && Math.abs(a.y - b.y) < CASCADE_STEP / 2

/** The middle of a box. */
const middleOf = (box: Box): Corner => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 })

/** Whether a Node of `size` with its corner at `at` covers all of `box`. */
const coversWhole = (at: Corner, size: Size, box: Box): boolean => box.x >= at.x && box.y >= at.y && box.x + box.w <= at.x + size.w && box.y + box.h <= at.y + size.h

/**
 * The top left corner of a Node of `size` whose middle is the middle of a View `width` by `height`,
 * in whole map units, as a `place` record keeps it.
 */
export function middleSpot(camera: Camera, width: number, height: number, size: Size): Corner {
    const [x, y] = toMap(camera, width / 2, height / 2)
    return { x: Math.round(x - size.w / 2), y: Math.round(y - size.h / 2) }
}

/**
 * `at`, or the first place a step down and to the right of it where a new Node of `size` hides no
 * Node of `boxes`. It would hide:
 *
 * - a Node that has its corner on the same spot. New node pressed again from the same view would
 *   otherwise put each Node exactly over the last one made there, which keeps its corner whatever
 *   it has grown to;
 * - a Node that has its middle on the same spot, such as the centre Node in the middle of the view
 *   a map opens with: only its rim would show round the new Node;
 * - a Node that lies whole under it.
 *
 * A Node that only reaches under the spot is no reason to step: the new Node is in front of it, and
 * most of it shows.
 */
export function cascaded(at: Corner, size: Size, boxes: Iterable<Box>): Corner {
    const others = [...boxes]
    const hides = (spot: Corner) => others.some((box) => onSameSpot(spot, box) || onSameSpot(middleOf({ ...spot, ...size }), middleOf(box)) || coversWhole(spot, size, box))
    let spot = at
    // A Node is hidden from the spot its corner is on, from the one its middle is on, and from the places where
    // it lies whole under the new Node, which are no further apart than the new Node is wide or tall. So a free
    // place is within that many steps for each Node.
    const most = others.length * (3 + Math.ceil(Math.max(size.w, size.h) / CASCADE_STEP))
    for (let steps = 0; steps < most && hides(spot); steps++) spot = { x: spot.x + CASCADE_STEP, y: spot.y + CASCADE_STEP }
    return spot
}
