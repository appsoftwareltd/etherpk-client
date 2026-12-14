/**
 * Which [[Node]] each written id names (ADR 0238): the bullets of the outline that carry one, outside
 * code and the frontmatter. A record names its Node by id. An id no bullet carries leaves the record
 * "Not on the map", where a person attaches it again. An id two bullets carry (a block copied,
 * pasted or made from a Template) is the first one's in the page: the others have none of their own
 * until the map names them, and it then writes a new id in place of the copied one.
 */

import { fencedBlocks } from '../fenced-code'
import { isBulletLine, opaqueLineFlags } from '../outliner'
import type { FillRecord, IconRecord, MapBlock, PlaceRecord, StackRecord } from './map-block'
import { writtenIdsOf } from './written-id'

/** Each written id and the 0-based bullet lines that carry it. */
export function namedBullets(lines: string[]): Map<string, number[]> {
    const opaque = opaqueLineFlags(lines, fencedBlocks(lines))
    const named = new Map<string, number[]>()
    for (let i = 0; i < lines.length; i++) {
        if (opaque[i] || !isBulletLine(lines[i])) continue
        for (const id of writtenIdsOf(lines[i])) named.set(id, [...(named.get(id) ?? []), i])
    }
    return named
}

/** The bullet line `id` names: the first in the page that carries it, or null when none does. */
export function nodeLine(named: ReadonlyMap<string, readonly number[]>, id: string): number | null {
    return named.get(id)?.[0] ?? null
}

/**
 * The ids that name the bullet whose text is `text` on line `line`, in the order written: those of
 * its run that no bullet above it carries. The last is its own, which new records use.
 */
export function ownIds(named: ReadonlyMap<string, readonly number[]>, text: string, line: number): string[] {
    return writtenIdsOf(text).filter((id) => named.get(id)?.[0] === line)
}

/** The id new records name the bullet by: the last of {@link ownIds}, or null when it has none of its own. */
export function ownId(named: ReadonlyMap<string, readonly number[]>, text: string, line: number): string | null {
    return ownIds(named, text, line).at(-1) ?? null
}

/**
 * Of `records`, each naming a Node by `id`, the one that counts for each Node, by the Node's line. A
 * Node with more than one id (two devices named it while apart) can have a record under each: the one
 * under the id written last counts, which is the id a later write uses.
 */
export function recordByNode<T extends { id: string }>(records: Iterable<T>, named: ReadonlyMap<string, readonly number[]>, lines: readonly string[]): Map<number, T> {
    const out = new Map<number, { record: T; rank: number }>()
    for (const record of records) {
        const line = nodeLine(named, record.id)
        if (line === null) continue
        const rank = writtenIdsOf(lines[line]).lastIndexOf(record.id)
        const held = out.get(line)
        if (!held || rank > held.rank) out.set(line, { record, rank })
    }
    return new Map([...out].map(([line, { record }]) => [line, record]))
}

/** Hand-set positions, by the line of the Node each names. */
export function nodePlaces(block: MapBlock | null, named: ReadonlyMap<string, readonly number[]>, lines: readonly string[]): Map<number, { x: number; y: number }> {
    const places = [...(block?.records.values() ?? [])].filter((record): record is PlaceRecord => record.kind === 'place')
    return new Map([...recordByNode(places, named, lines)].map(([line, record]) => [line, { x: record.px, y: record.py }]))
}

/** The `z` of each Node a `stack` record puts in front of the rest or behind it, by its line. A `stack` record with a Pen Line's id is that line's. */
export function nodeStack(block: MapBlock | null, named: ReadonlyMap<string, readonly number[]>, lines: readonly string[]): Map<number, number> {
    const stacks = [...(block?.records.values() ?? [])].filter((record): record is StackRecord => record.kind === 'stack' && !block!.records.has(`ink:${record.id}`))
    return new Map([...recordByNode(stacks, named, lines)].map(([line, record]) => [line, record.z]))
}

/** The colour each Node is filled with, by its line: those a `fill` record names. */
export function nodeFills(block: MapBlock | null, named: ReadonlyMap<string, readonly number[]>, lines: readonly string[]): Map<number, string> {
    const fills = [...(block?.records.values() ?? [])].filter((record): record is FillRecord => record.kind === 'fill')
    return new Map([...recordByNode(fills, named, lines)].map(([line, record]) => [line, record.colour]))
}

/** The name of the icon each Node carries, by its line: those an `icon` record names. A name is given whether or not the table of icons has it. */
export function nodeIcons(block: MapBlock | null, named: ReadonlyMap<string, readonly number[]>, lines: readonly string[]): Map<number, string> {
    const icons = [...(block?.records.values() ?? [])].filter((record): record is IconRecord => record.kind === 'icon')
    return new Map([...recordByNode(icons, named, lines)].map(([line, record]) => [line, record.name]))
}
