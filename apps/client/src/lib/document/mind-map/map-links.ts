/**
 * The [[Connector]]s of a [[Mind Map]] as they are drawn (ADR 0238): each `link` record of the [[Mind
 * Map Block]] with the lines of the two [[Node]]s it joins, found by their written ids. A Connector
 * with a Node that is no longer on the page is not drawn: it is counted, so the map can say so and
 * offer to remove it. Two Nodes can have more than one Connector: each has a lane, so the map draws
 * them apart. Pure, over what the block reads as.
 */

import { type ConnectorShape, connectorShape, type Pin } from './connectors'
import type { Box } from './layout'
import type { LinkRecord, MapBlock } from './map-block'
import { nodeLine } from './named-nodes'

export interface MapLink {
    id: string
    /** The lines of the Nodes it runs from and to. */
    from: number
    to: number
    label: string
    line: NonNullable<LinkRecord['line']>
    ends: NonNullable<LinkRecord['ends']>
    path: NonNullable<LinkRecord['path']>
    /** The bend a person gave it, or null where the map chooses the curve. */
    bend: number | null
    /** Where a person pinned each end, or null where the map places it. */
    fromPin: Pin | null
    toPin: Pin | null
    /** Its lane among the Connectors of the same two Nodes ({@link laneOf}): 0 for the first. */
    lane: number
}

/** The pin a record gives one of its ends: a side, and the side's middle unless it says where. */
const pinOf = (side: LinkRecord['fromSide'], at: number | undefined): Pin | null => (side === undefined ? null : { side, at: at ?? 0.5 })

/** A `link` record between the Nodes on lines `from` and `to`, as it is drawn: dashed and curved, with an arrow at its end, until a person says otherwise. */
function drawnLink(record: LinkRecord, from: number, to: number, lane: number): MapLink {
    return {
        id: record.id,
        from,
        to,
        label: record.label ?? '',
        line: record.line ?? 'dashed',
        ends: record.ends ?? 'end',
        path: record.path ?? 'curved',
        bend: record.bend ?? null,
        fromPin: pinOf(record.fromSide, record.fromAt),
        toPin: pinOf(record.toSide, record.toAt),
        lane,
    }
}

/**
 * The lane of a Connector that `before` others of the same two Nodes come before, in the block's
 * order. The first has lane 0 and is drawn as it would be alone. The next ones go to either side of
 * it in turn, one step further out each second time: the right of the first one's travel, then its
 * left. A lane is a side of the Connector's own travel, so one that runs the other way (`against`)
 * has the other sign.
 *
 * The block's order is the order the Connectors were made in, and a Connector changed is written
 * where it was. So a new Connector never moves one that is there, and restyling, bending or pinning
 * one moves none of the others: a bent Connector keeps its lane and does not use it. Taking one away
 * moves those made after it in by a lane.
 *
 * A Connector with a pinned end is drawn where its pins put it, so its lane is counted apart: among
 * the Connectors of the same two Nodes that are pinned alike at both Nodes. Two of those would be
 * drawn as one line, and each after the first takes a lane beside it. One pinned as no other is has
 * lane 0. A Connector with no pin still counts every Connector of its two Nodes before it, so pinning
 * one moves none of them.
 */
export function laneOf(before: number, against: boolean): number {
    if (before === 0) return 0
    const side = before % 2 === 1 ? -1 : 1
    return (against ? -side : side) * Math.ceil(before / 2)
}

/** Connectors counted so far under a key: the Node the first of them runs from, and how many there are. */
type Counted = Map<string, { from: number; count: number }>

/** The lane of the next Connector of `counted` under `key`, which runs from the Node on `from`. */
function nextLane(counted: Counted, key: string, from: number): number {
    const group = counted.get(key) ?? { from, count: 0 }
    counted.set(key, { from: group.from, count: group.count + 1 })
    return laneOf(group.count, group.from !== from)
}

const pinKey = (pin: Pin | null) => (pin ? `${pin.side}:${pin.at}` : 'free')

/**
 * How `record` is pinned, as a key Connectors pinned alike share, or null with no pinned end. The
 * pins are in the order of the two Nodes' lines (`forward` is whether the record runs that way), so
 * one that runs the other way reads the same.
 */
function pinsKey(record: LinkRecord, forward: boolean): string | null {
    const [fromPin, toPin] = [pinOf(record.fromSide, record.fromAt), pinOf(record.toSide, record.toAt)]
    if (!fromPin && !toPin) return null
    return forward ? `${pinKey(fromPin)} ${pinKey(toPin)}` : `${pinKey(toPin)} ${pinKey(fromPin)}`
}

/** The Connectors to draw, in the block's order, and the ids of those with a Node that is gone. */
export function readLinks(block: MapBlock | null, named: ReadonlyMap<string, readonly number[]>): { links: MapLink[]; lost: string[] } {
    const links: MapLink[] = []
    const lost: string[] = []
    /** Each two Nodes joined so far, by their lines: the Node their first Connector runs from, and how many Connectors they have. */
    const pairs: Counted = new Map()
    /** The same for the Connectors of two Nodes that are pinned alike at each of the two. */
    const pinnedAlike: Counted = new Map()
    for (const record of block?.records.values() ?? []) {
        if (record.kind !== 'link') continue
        const from = nodeLine(named, record.from)
        const to = nodeLine(named, record.to)
        if (from === null || to === null) lost.push(record.id)
        else if (from !== to) {
            const key = `${Math.min(from, to)} ${Math.max(from, to)}`
            const lane = nextLane(pairs, key, from)
            const alike = pinsKey(record, from < to)
            links.push(drawnLink(record, from, to, alike === null ? lane : nextLane(pinnedAlike, `${key} ${alike}`, from)))
        }
    }
    return { links, lost }
}

/**
 * How the Connector `link` is drawn between its two Nodes' boxes, or null where one of them is not
 * drawn, as when it is folded away. It goes round the other Nodes of `boxes` where its two stand
 * one over the other.
 */
export function linkShape(link: MapLink, boxes: ReadonlyMap<number, Box>): ConnectorShape | null {
    const [from, to] = [boxes.get(link.from), boxes.get(link.to)]
    if (!from || !to) return null
    const others = [...boxes.values()].filter((box) => box !== from && box !== to)
    return connectorShape(from, to, link, others)
}

/** `ends` with the arrow head at one end put on, or taken off: each end's arrow is its own. */
export function toggleArrow(ends: MapLink['ends'], at: 'start' | 'end'): MapLink['ends'] {
    const has = { start: ends === 'start' || ends === 'both', end: ends === 'end' || ends === 'both' }
    has[at] = !has[at]
    if (has.start && has.end) return 'both'
    return has.start ? 'start' : has.end ? 'end' : 'none'
}
