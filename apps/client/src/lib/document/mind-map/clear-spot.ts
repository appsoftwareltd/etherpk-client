/**
 * Where what is pasted on a [[Mind Map]] with nothing selected goes (Nodes, or a Node for pasted
 * files): the clear place nearest the middle of the view, so a paste lands in sight and on nothing.
 * A new Node a person asks for goes to the middle itself (`new-node-spot.ts`). Pure: boxes in, a
 * place out.
 */

import type { Box, Size } from './layout'

/** How far what is placed keeps from the Nodes round it. */
export const SPOT_GAP = 12
/** The pitch of the places tried, in map units: the dot grid's. */
const PITCH = 24
/** The most places tried across the view, and down it: a view zoomed far out is tried on a coarser pitch. */
const MOST = 48
/** Whether a Node of `size` at `at` stands within {@link SPOT_GAP} of `box`. */
function meets(at: { x: number; y: number }, size: Size, box: Box): boolean {
    return at.x < box.x + box.w + SPOT_GAP && at.x + size.w + SPOT_GAP > box.x && at.y < box.y + box.h + SPOT_GAP && at.y + size.h + SPOT_GAP > box.y
}

/** The pitch that tries no more than {@link MOST} places along `room` map units. */
const pitchFor = (room: number) => PITCH * Math.max(1, Math.ceil(room / PITCH / MOST))

/**
 * The places a Node of `size` can stand whole inside `view`, on a grid about the view's middle, the
 * nearest to the middle first. Places as far from it as each other come in one order every time: by
 * how far down they are, then how far across.
 */
export function spotsIn(view: Box, size: Size): { x: number; y: number }[] {
    const middle = { x: Math.round(view.x + view.w / 2 - size.w / 2), y: Math.round(view.y + view.h / 2 - size.h / 2) }
    const [stepX, stepY] = [pitchFor(view.w), pitchFor(view.h)]
    const across = Math.floor(Math.max(0, view.w - size.w) / 2 / stepX)
    const down = Math.floor(Math.max(0, view.h - size.h) / 2 / stepY)
    const out: { x: number; y: number; far: number }[] = []
    for (let j = -down; j <= down; j++) for (let i = -across; i <= across; i++) out.push({ x: middle.x + i * stepX, y: middle.y + j * stepY, far: (i * stepX) ** 2 + (j * stepY) ** 2 })
    return out.sort((a, b) => a.far - b.far || a.y - b.y || a.x - b.x).map(({ x, y }) => ({ x, y }))
}

/**
 * The top left corner for a Node of `size` in `view` (the part of the map in sight, in map
 * units): the place nearest the view's middle that stands clear of every Node of `boxes`, looked
 * for outwards in every direction and never outside the view. Where the view has no clear place,
 * the middle itself, over what is there: a Node made out of sight would look like nothing happened.
 */
export function clearSpot(boxes: Iterable<Box>, view: Box, size: Size): { x: number; y: number } {
    const near = [...boxes].filter((box) => box.x < view.x + view.w + SPOT_GAP && box.x + box.w + SPOT_GAP > view.x && box.y < view.y + view.h + SPOT_GAP && box.y + box.h + SPOT_GAP > view.y)
    const spots = spotsIn(view, size)
    return spots.find((at) => !near.some((box) => meets(at, size, box))) ?? spots[0]
}

/** Whether a Node of `size` at `at` stands clear of every Node of `boxes`. */
export function standsClear(at: { x: number; y: number }, size: Size, boxes: Iterable<Box>): boolean {
    for (const box of boxes) if (meets(at, size, box)) return false
    return true
}
