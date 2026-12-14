/**
 * What a copy of [[Node]]s takes with it on a [[Mind Map]] beside its words (ADR 0238): each Node's
 * colour, the [[Pen Line]]s that belong to the copied Nodes, and the [[Connector]]s with both ends
 * among them. A hand-set place is not taken, nor a Node's place in the stack: a copy lands where it is
 * pasted, and the map lays it out.
 *
 * The records of the [[Mind Map Block]] name Nodes by written ids, and a copy never carries the id
 * of the Node it was made from. So what is taken names the copied Nodes by their line in the copy
 * ({@link Taken}), and is written under new ids where the copy lands ({@link recordsOf}).
 *
 * On the clipboard it travels as a second kind of data beside the plain outline
 * ({@link MAP_CLIPBOARD_TYPE}): the copied outline with a stand-in id on each Node a record names,
 * and a Mind Map Block of those records. A paste reads it with the reader a page's own block is read
 * with, and takes it only for the text it was copied with ({@link readCarried}), so the records of
 * one copy are never written onto the words of another. A page or another app that pastes reads the
 * plain text and nothing else.
 *
 * Pure, but for the last copy kept in memory ({@link rememberCarried}).
 */

import { type InkRecord, type LinkRecord, type MapBlock, type MapRecord, type MoveRecord, formatRecord, MAP_FENCE, readMapBlock } from './map-block'
import { nameable } from './map-records'
import { namedBullets, nodeFills, nodeIcons, nodeLine } from './named-nodes'
import { stackOf } from './stacking'
import { withWrittenId } from './written-id'

/**
 * The clipboard's second kind of data for a copy made on a map. A copy or a cut event can put any
 * kind of data beside the text, and a paste event in the same browser reads it back, in this tab or
 * another. A menu's Copy writes through the browser's clipboard API, which carries text alone in
 * some browsers: for that, the last copy is kept in memory too ({@link rememberCarried}).
 */
export const MAP_CLIPBOARD_TYPE = 'application/x-etherpk-mind-map'

/**
 * The most a clipboard's second kind of data is read at. Any program can put that data on a
 * clipboard, so it is held to what a copy made on a map could hold: a page's own block comes from
 * the person's own devices, and is read as written.
 */
export const CARRIED_LIMITS = {
    /** Characters of the whole of it. */
    chars: 8_000_000,
    /** Colours, icons, Pen Lines and Connectors together. */
    things: 5_000,
    /** Characters of a Connector's label. */
    label: 500,
    /** How far from its Node's corner a point of a Pen Line, a move or a Connector's bend may be, in map units. */
    reach: 1_000_000,
    /** A Pen Line's width, in map units. */
    width: 200,
    /** Points of one Pen Line. */
    points: 100_000,
    /** How much larger or smaller a moved Pen Line is drawn. */
    scale: 1_000,
} as const

/** One thing a copy takes with it, naming the copied Nodes by their line in the copy. */
export type Taken =
    | { kind: 'fill'; node: number; colour: string }
    | { kind: 'icon'; node: number; name: string }
    | { kind: 'ink'; node: number; record: InkRecord; move: MoveRecord | null; z: number }
    | { kind: 'link'; from: number; to: number; record: LinkRecord }

/** The Pen Line `record` as a copy takes it, when it belongs to a Node `lineOf` finds in the copy. */
function takenInk(block: MapBlock, record: MapRecord, lineOf: (id: string) => number | undefined): Taken | null {
    if (record.kind !== 'ink' || record.node === undefined) return null
    const node = lineOf(record.node)
    if (node === undefined) return null
    const move = block.records.get(`move:${record.id}`)
    return { kind: 'ink', node, record, move: move?.kind === 'move' ? move : null, z: stackOf(block, record.id) }
}

/** The Connector `record` as a copy takes it, when `lineOf` finds both its Nodes in the copy. One with an end outside stays behind: the copy would have nothing to join. */
function takenLink(record: MapRecord, lineOf: (id: string) => number | undefined): Taken | null {
    if (record.kind !== 'link') return null
    const [from, to] = [lineOf(record.from), lineOf(record.to)]
    return from !== undefined && to !== undefined ? { kind: 'link', from, to, record } : null
}

/**
 * The Pen Lines and the Connectors of `block` that a copy takes, where `lineOf` gives the line in the
 * copy of the Node an id names. In the block's own order, so Connectors between the same two Nodes
 * keep the order they were made in.
 */
function inksAndLinks(block: MapBlock, lineOf: (id: string) => number | undefined): Taken[] {
    return [...block.records.values()].flatMap((record) => takenInk(block, record, lineOf) ?? takenLink(record, lineOf) ?? [])
}

/**
 * What a copy of the page's lines `spans` takes with it. The copy's lines are those of each span in
 * turn, so the first line of the first span is line 0 of the copy.
 */
export function takenWith(lines: readonly string[], spans: readonly { from: number; to: number }[]): Taken[] {
    const block = readMapBlock(lines)
    if (!block) return []
    const named = namedBullets([...lines])
    /** Each copied line of the page, and its line in the copy. */
    const inCopy = new Map<number, number>()
    for (const span of spans) for (let line = span.from; line <= span.to; line++) inCopy.set(line, inCopy.size)
    const copied = (id: string): number | undefined => {
        const line = nodeLine(named, id)
        return line === null ? undefined : inCopy.get(line)
    }
    const fills = [...nodeFills(block, named, lines)].flatMap(([line, colour]): Taken[] => {
        const node = inCopy.get(line)
        return node === undefined ? [] : [{ kind: 'fill', node, colour }]
    })
    // An icon is taken under the name its record carries, whether or not this build's table has it.
    const icons = [...nodeIcons(block, named, lines)].flatMap(([line, name]): Taken[] => {
        const node = inCopy.get(line)
        return node === undefined ? [] : [{ kind: 'icon', node, name }]
    })
    return [...fills, ...icons, ...inksAndLinks(block, copied)]
}

/** Where the ids of a copy's Nodes and records come from: new ones of the page it lands on, or stand-ins on the clipboard. */
export interface CopyIds {
    node(): string
    record(): string
}

/**
 * The id each line of `written` (a copy's lines) is named by, written on the line the first time it is
 * asked for. Null for a line that can carry no id (`nameable`), which is then left as it is.
 */
export function copyNamer(written: string[], id: () => string): (line: number) => string | null {
    const names = new Map<number, string | null>()
    return (line) => {
        if (!names.has(line)) {
            const text = written[line]
            const name = text !== undefined && nameable(text) ? id() : null
            names.set(line, name)
            if (name !== null) written[line] = withWrittenId(text, name)
        }
        return names.get(line)!
    }
}

/** The `ink` of a Pen Line a copy took, with its `move` and its `stack`, under a new id: nothing when its Node can carry no id. */
function inkRecords(each: Extract<Taken, { kind: 'ink' }>, name: (line: number) => string | null, recordId: () => string): MapRecord[] {
    const node = name(each.node)
    if (node === null) return []
    const id = recordId()
    const records: MapRecord[] = [{ ...each.record, id, v: 0, node }]
    if (each.move) records.push({ ...each.move, id, v: 0 })
    if (each.z !== 0) records.push({ kind: 'stack', id, v: 0, z: each.z })
    return records
}

/** The `link` of a Connector a copy took, under a new id: nothing when one of its Nodes can carry no id. */
function linkRecords(each: Extract<Taken, { kind: 'link' }>, name: (line: number) => string | null, recordId: () => string): MapRecord[] {
    const [from, to] = [name(each.from), name(each.to)]
    return from !== null && to !== null ? [{ ...each.record, id: recordId(), v: 0, from, to }] : []
}

/**
 * The records that write `taken` for a copy whose Nodes `name` names: a `fill` for each colour, an
 * `icon` for each icon, an `ink` with its `move` and its `stack` for each Pen Line, and a `link` for each Connector, each under
 * a new id. What names a Node that can carry no id is left out.
 */
export function recordsOf(taken: readonly Taken[], name: (line: number) => string | null, recordId: () => string): MapRecord[] {
    return taken.flatMap((each): MapRecord[] => {
        if (each.kind === 'ink') return inkRecords(each, name, recordId)
        if (each.kind === 'link') return linkRecords(each, name, recordId)
        const id = name(each.node)
        if (id === null) return []
        return each.kind === 'icon' ? [{ kind: 'icon', id, v: 0, name: each.name }] : [{ kind: 'fill', id, v: 0, colour: each.colour }]
    })
}

/** Stand-in ids, in order: a letter and a count, which reads as a word in the block and is the id of nothing on any page. */
function standIns(letter: string): () => string {
    let count = 0
    return () => letter + (count++).toString(36).padStart(4, '0')
}

/**
 * What `taken` is on the clipboard, for the copy whose lines are `copy`: the copy with a stand-in id
 * on each Node a record names, then a Mind Map Block of the records. Empty when nothing is taken.
 */
export function carriedText(copy: readonly string[], taken: readonly Taken[]): string {
    const written = [...copy]
    const records = recordsOf(taken, copyNamer(written, standIns('c')), standIns('r'))
    if (records.length === 0) return ''
    return [...written, '', '```' + MAP_FENCE, ...records.map(formatRecord), '```'].join('\n')
}

/**
 * What the clipboard's `carried` holds for the outline being pasted. `withIds` is `carried` read as
 * that outline is read from its text, with its stand-in ids kept, and `outline` is what is pasted.
 * Nothing when the two are not the same outline: the records were copied with other words. A line
 * that does not read as a record is dropped, and so is a record of a kind a copy never carries, one
 * that names no pasted Node, and one out of bounds ({@link CARRIED_LIMITS}).
 */
export function takenFrom(carried: string, withIds: readonly string[], withoutIds: readonly string[], outline: readonly string[]): Taken[] {
    // Spaces at a line's end are not words: an id written on a line takes them away, so they are left out of the comparison.
    if (withoutIds.length !== outline.length || withoutIds.some((line, i) => line.trimEnd() !== outline[i].trimEnd())) return []
    const block = readMapBlock(carried.replace(/\r\n?/g, '\n').split('\n'))
    if (!block) return []
    const named = namedBullets([...withIds])
    const pasted = (id: string): number | undefined => named.get(id)?.[0]
    const ofNodes = [...block.records.values()].flatMap((record): Taken[] => {
        const node = record.kind === 'fill' || record.kind === 'icon' ? pasted(record.id) : undefined
        if (node === undefined) return []
        if (record.kind === 'fill') return [{ kind: 'fill', node, colour: record.colour }]
        return record.kind === 'icon' ? [{ kind: 'icon', node, name: record.name }] : []
    })
    return allBounded([...ofNodes, ...inksAndLinks(block, pasted)])
}

const within = (value: number, most: number): boolean => Math.abs(value) <= most
/** The smallest width or scale taken: a record's numbers are written to two decimals, and a smaller one would be written as nothing. */
const SMALLEST = 0.01

/** The numbers of a list written with spaces between them. */
const listed = (text: string): number[] => (text.trim() === '' ? [] : text.trim().split(/\s+/).map(Number))

/** Whether a Pen Line's points and pressures are those of a line a pen could draw: one point or more, in pairs within reach, and a pressure from 0 to 1 for each. */
function drawable(record: InkRecord): boolean {
    const d = listed(record.d)
    if (d.length < 2 || d.length % 2 !== 0 || d.length > CARRIED_LIMITS.points * 2 || !d.every((n) => within(n, CARRIED_LIMITS.reach))) return false
    const p = record.p === undefined ? null : listed(record.p)
    return p === null || (p.length <= d.length / 2 && p.every((n) => n >= 0 && n <= 1))
}

/** A move within bounds, or none: a Pen Line whose move is out of all scale is taken where it was drawn. */
function boundedMove(move: MoveRecord | null): MoveRecord | null {
    if (!move) return null
    const ok = within(move.dx, CARRIED_LIMITS.reach) && within(move.dy, CARRIED_LIMITS.reach) && move.scale >= SMALLEST && within(move.scale, CARRIED_LIMITS.scale) && within(move.turn, 360_000)
    return ok ? move : null
}

/** `each` as a clipboard may bring it ({@link CARRIED_LIMITS}), or null when it is out of bounds. Colours, icon names and the choices of a Connector are held to their forms by the block's reader. */
function bounded(each: Taken): Taken | null {
    if (each.kind === 'ink') {
        const ok = each.record.width >= SMALLEST && each.record.width <= CARRIED_LIMITS.width && drawable(each.record)
        return ok ? { ...each, move: boundedMove(each.move) } : null
    }
    if (each.kind === 'link') {
        const ok = (each.record.label ?? '').length <= CARRIED_LIMITS.label && within(each.record.bend ?? 0, CARRIED_LIMITS.reach)
        return ok ? each : null
    }
    return each
}

/**
 * What a clipboard brought, held to its bounds: each thing out of bounds left behind, and nothing at
 * all taken from a clipboard that brings more things than a copy holds.
 */
function allBounded(taken: readonly Taken[]): Taken[] {
    if (taken.length > CARRIED_LIMITS.things) return []
    return taken.flatMap((each) => bounded(each) ?? [])
}

/**
 * How a copy reached the clipboard, and how a paste reads it. `keys`: a copy, a cut or a paste event,
 * which puts the second kind of data beside the text and reads it back. `menu`: a row of a menu, which
 * goes through the browser's clipboard API and carries text alone in some browsers.
 */
export type ClipboardRoute = 'keys' | 'menu'

/**
 * The last copy made on a map, as the clipboard would carry it, and the route it took. A menu's Copy
 * cannot put it on the clipboard in every browser, and a menu's Paste cannot read it back, so those
 * look here. A paste event after a copy event does not: the clipboard itself carried the data, so a
 * clipboard that brings none holds the same words copied somewhere else since. It is taken only for
 * the text it was copied with, as any other, and it is forgotten when the graph closes.
 */
let last: { carried: string; route: ClipboardRoute } = { carried: '', route: 'keys' }

/** A copy was made on a map by `route`: what it carries, or nothing, which forgets the copy before it. */
export function rememberCarried(carried: string, route: ClipboardRoute): void {
    last = { carried, route }
}

/** What the last copy made on a map carried, for a paste made by `route`: nothing where the clipboard itself would have brought it. */
export function rememberedCarried(route: ClipboardRoute): string {
    return route === 'keys' && last.route === 'keys' ? '' : last.carried
}
