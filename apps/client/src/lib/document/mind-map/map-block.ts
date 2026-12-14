/**
 * The [[Mind Map Block]] (ADR 0238): the fenced block at the end of a [[Mind Map]] that holds what the
 * page's outline cannot, one record to a line:
 *
 * ```mindmap.map
 * - {map: 1, layout: right}
 * - {place: p0q2z, v: 3, px: 620, py: 240}
 * - {link: e4h8s, v: 1, from: b2n6d, to: w9x3f, label: carry}
 * - {ink: s5v0g, v: 1, node: k3j9a, tool: pen, colour: red, width: 2.4, d: "0 0 30 40 52 -11"}
 * - {move: s5v0g, v: 2, dx: 14, dy: -6, scale: 1.2, turn: 15}
 * - {stack: s5v0g, v: 1, z: -1}
 * - {fill: k3j9a, v: 1, colour: "#7dd3fc"}
 * - {icon: k3j9a, v: 1, name: database}
 * ```
 *
 * A record is a YAML flow map on a line of its own, and is always replaced whole: two devices
 * changing different records never touch the same line, so their edits merge as text. Each carries
 * `v`, a counter its writer raises past every `v` it has seen for that record, and the reader keeps
 * the line with the highest `v` (the line's text breaks a tie, the same way on every device): "the
 * later line" in the text would follow Yjs's client order, not time. Keys are never `on`, `off`,
 * `y`, `n`, `yes` or `no`, which a YAML 1.1 reader takes for booleans. A line that does not read as a
 * record is kept as it was written and reported, never dropped.
 *
 * A page has one block. Two devices that each write a page's first record while apart leave two:
 * every block of the page is read as one, and the next write joins blocks that stand one after
 * another, by taking away the closer and the opener between them. No record line is moved.
 *
 * Pure, over the page's lines.
 */

import { parse } from 'yaml'

import { isIconName } from './icons/node-icons'

import { fencedBlocks, fenceLineInfo } from '../fenced-code'
import { isBulletLine } from '../outliner'

/** The fence's info word: an [[Extension Fence]] name core reads. */
export const MAP_FENCE = 'mindmap.map'

/** A hand-set position of a [[Node]], in map units from the map's origin. */
export interface PlaceRecord {
    kind: 'place'
    id: string
    v: number
    px: number
    py: number
}

/** The sides of a [[Node]] a [[Connector]]'s end can be pinned to. */
export const SIDES = ['top', 'right', 'bottom', 'left'] as const
export type Side = (typeof SIDES)[number]

/** A [[Connector]]: from one Node to another, by their written ids. */
export interface LinkRecord {
    kind: 'link'
    id: string
    v: number
    from: string
    to: string
    label?: string
    line?: 'dashed' | 'solid'
    /** Which ends carry an arrow head: `end` is the Node it runs to, `start` the Node it runs from. */
    ends?: 'none' | 'end' | 'start' | 'both'
    path?: 'curved' | 'straight'
    /**
     * How far the middle of a curved Connector stands from the straight line between its two Nodes'
     * middles, in map units: to the left of its travel when positive, to the right when negative.
     * Absent, the map chooses the curve.
     */
    bend?: number
    /**
     * Where the end at its `from` Node is pinned: the side of the Node it meets, and how far along
     * that side, from 0 at the side's left or top end to 1 at its right or bottom end. Without
     * `fromAt` it is the side's middle. Without `fromSide` the map places the end.
     */
    fromSide?: Side
    fromAt?: number
    /** The same for the end at its `to` Node. */
    toSide?: Side
    toAt?: number
}

/** A [[Pen Line]]: its points written once, relative to its Node or to the map's origin. */
export interface InkRecord {
    kind: 'ink'
    id: string
    v: number
    /** The written id of the Node it belongs to, absent for one on the canvas. */
    node?: string
    tool: 'pen' | 'highlighter'
    colour: string
    width: number
    /** Its points, x and y in turn, space separated. */
    d: string
    /** Its pressures, one for each point, when the pen gave them. */
    p?: string
}

/** A move, scale or turn of a Pen Line, so its points are never written again. */
export interface MoveRecord {
    kind: 'move'
    id: string
    v: number
    dx: number
    dy: number
    scale: number
    turn: number
}

/**
 * Where a [[Node]] or a [[Pen Line]] stands among what it overlaps, by its written id or the line's
 * id: `z` above zero is in front of everything with a lower `z`, below zero behind. One with no
 * record is at zero, where Pen Lines are drawn over Nodes.
 */
export interface StackRecord {
    kind: 'stack'
    id: string
    v: number
    z: number
}

/**
 * The colour a [[Node]] is filled with, by its written id: `#rrggbb`. A Node with no record is drawn
 * as its place in the tree has it. The words on it take whichever ink reads on the colour.
 */
export interface FillRecord {
    kind: 'fill'
    id: string
    v: number
    colour: string
}

/**
 * The icon a [[Node]] carries, by its written id: a name of EtherPK's table of Node icons
 * (`icons/node-icons.ts`, ADR 0240). The Node is then drawn as the icon with its words under it. A
 * name the table does not have is read and kept all the same: the Node is drawn with no icon, and a
 * newer build that knows the name draws it.
 */
export interface IconRecord {
    kind: 'icon'
    id: string
    v: number
    name: string
}

/** The map's own settings. Its id is always `map`. */
export interface MapSettingsRecord {
    kind: 'map'
    id: 'map'
    v: number
    layout: 'right' | 'both' | 'down'
}

export type MapRecord = PlaceRecord | LinkRecord | InkRecord | MoveRecord | StackRecord | FillRecord | IconRecord | MapSettingsRecord

const KINDS = ['map', 'place', 'link', 'ink', 'move', 'stack', 'fill', 'icon'] as const
type Kind = (typeof KINDS)[number]

/** A record's identity: its kind and id. A `move` is keyed apart from the `ink` it moves. */
export function recordKey(record: { kind: Kind; id: string }): string {
    return `${record.kind}:${record.id}`
}

/** A line of the block that does not read as a record. */
export interface DamagedLine {
    /** 0-based line of the page. */
    line: number
    text: string
}

export interface MapBlock {
    /** The opening and closing lines of the page's first block, 0-based: the one records are written into. */
    start: number
    end: number
    /** The page's other blocks, in page order: read with the first, and joined to it by the next write where they stand next to it. */
    others: { start: number; end: number }[]
    /** The record each key reads as: the line with the highest `v`. */
    records: Map<string, MapRecord>
    /** Every line of each key, 0-based, in page order: more than one after two devices wrote it at once. */
    linesOf: Map<string, number[]>
    /** The line each key is read from. */
    lineOf: Map<string, number>
    damaged: DamagedLine[]
}

/**
 * Every Mind Map Block of the page, in page order. The map's block stands at column 0, in no bullet,
 * where the map writes it. A fenced `mindmap.map` block inside a bullet is that bullet's code: text
 * typed or pasted into a Node lands inside its bullet, so it can never become the block a map reads
 * its records from or writes them into.
 */
export function findMapBlocks(lines: readonly string[]): { start: number; end: number }[] {
    return fencedBlocks(lines)
        .filter((block) => block.fenceColumn === 0 && lines[block.start].trim().replace(/^`{3,}|^~{3,}/, '').trim() === MAP_FENCE)
        .map((block) => ({ start: block.start, end: block.end }))
}

/** The page's first Mind Map Block, or null when it has none. */
export function findMapBlock(lines: readonly string[]): { start: number; end: number } | null {
    return findMapBlocks(lines)[0] ?? null
}

/**
 * Whether the page has the opening line of a Mind Map Block that no closing line ends: a closing
 * fence typed over, or deleted. Its records then read as bullets of the outline, so a map of the page
 * would draw them as Nodes and write a second block after them. The map draws nothing and writes
 * nothing while this holds. An opening line quoted inside another code block is that block's text.
 */
export function mapBlockBroken(lines: readonly string[]): boolean {
    const blocks = fencedBlocks(lines)
    const opens = new Set(blocks.map((block) => block.start))
    const quoted = (line: number) => blocks.some((block) => line > block.start && line < block.end)
    // A bullet whose words are the block's opening line is a Node with those words: the block's own opener is never a bullet's line.
    return lines.some((line, i) => fenceLineInfo(line)?.info.trim() === MAP_FENCE && !opens.has(i) && !quoted(i) && !isBulletLine(line))
}

/** The page's Mind Map Block, read: every block of the page as one. */
export function readMapBlock(lines: readonly string[]): MapBlock | null {
    const [found, ...others] = findMapBlocks(lines)
    if (!found) return null
    const records = new Map<string, MapRecord>()
    const texts = new Map<string, string>()
    const linesOf = new Map<string, number[]>()
    const lineOf = new Map<string, number>()
    const damaged: DamagedLine[] = []
    const inside = [found, ...others].flatMap((block) => Array.from({ length: block.end - block.start - 1 }, (_, n) => block.start + 1 + n))
    for (const i of inside) {
        const text = lines[i]
        if (text.trim() === '') continue
        const record = parseRecord(text)
        if (!record) {
            damaged.push({ line: i, text })
            continue
        }
        const key = recordKey(record)
        linesOf.set(key, [...(linesOf.get(key) ?? []), i])
        const held = records.get(key)
        if (!held || record.v > held.v || (record.v === held.v && text.trim() > texts.get(key)!)) {
            records.set(key, record)
            texts.set(key, text.trim())
            lineOf.set(key, i)
        }
    }
    return { ...found, others, records, linesOf, lineOf, damaged }
}

/** A colour as a fill is written: `#rrggbb`. */
export const hexColour = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
/**
 * A Pen Line's colour: a hex colour (`#rgb`, `#rrggbb`, `#rrggbbaa`) or a colour's name. It is drawn
 * as the `fill` or the `stroke` of a path, and a page comes from other devices and other programs, so
 * nothing else reads: not a `url(…)`, a `var(…)` or a function.
 */
export const inkColour = (value: unknown): value is string => typeof value === 'string' && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|#[0-9a-f]{8}|[a-z]{3,24})$/i.test(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const word = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9]{1,16}$/.test(value)
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]): value is T => typeof value === 'string' && (allowed as readonly string[]).includes(value)

/** One line of the block as a record, or null. */
export function parseRecord(text: string): MapRecord | null {
    const fields = flowMap(text)
    const kind = fields ? KINDS.find((k) => k in fields) : undefined
    if (!fields || !kind) return null
    if (kind === 'map') return parseSettings(fields)
    const id = fields[kind]
    const v = fields.v
    if (!word(id) || !finite(v)) return null
    return PARSERS[kind](id, v, fields)
}

/** A line's YAML flow map (`- {key: value, …}`), or null. */
function flowMap(text: string): Record<string, unknown> | null {
    const body = text.trim().replace(/^- /, '')
    if (!body.startsWith('{') || !body.endsWith('}')) return null
    try {
        const raw: unknown = parse(body, { version: '1.2', uniqueKeys: true })
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
    } catch {
        return null
    }
}

function parseSettings(fields: Record<string, unknown>): MapSettingsRecord | null {
    const layout = fields.layout ?? 'right'
    return finite(fields.map) && oneOf(layout, ['right', 'both', 'down']) ? { kind: 'map', id: 'map', v: fields.map, layout } : null
}

type Fields = Record<string, unknown>
const PARSERS: Record<Exclude<Kind, 'map'>, (id: string, v: number, fields: Fields) => MapRecord | null> = {
    place: (id, v, f) => (finite(f.px) && finite(f.py) ? { kind: 'place', id, v, px: f.px, py: f.py } : null),
    move: (id, v, f) => (finite(f.dx) && finite(f.dy) && finite(f.scale) && finite(f.turn) ? { kind: 'move', id, v, dx: f.dx, dy: f.dy, scale: f.scale, turn: f.turn } : null),
    link: parseLink,
    ink: parseInk,
    fill: (id, v, f) => (hexColour(f.colour) ? { kind: 'fill', id, v, colour: f.colour.toLowerCase() } : null),
    // Any name that is spelled as one, whether or not this build's table has it.
    icon: (id, v, f) => (isIconName(f.name) ? { kind: 'icon', id, v, name: f.name } : null),
    // A whole number, and never zero: a Node or a Pen Line at zero has no record.
    stack: (id, v, f) => (finite(f.z) && Number.isInteger(f.z) && f.z !== 0 && Math.abs(f.z) <= MAX_Z ? { kind: 'stack', id, v, z: f.z } : null),
}

/** The furthest forward or back a `stack` record reads. */
export const MAX_Z = 1_000_000

function parseLink(id: string, v: number, fields: Fields): LinkRecord | null {
    if (!word(fields.from) || !word(fields.to)) return null
    const record: LinkRecord = { kind: 'link', id, v, from: fields.from, to: fields.to }
    if (typeof fields.label === 'string') record.label = fields.label
    if (oneOf(fields.line, ['dashed', 'solid'])) record.line = fields.line
    if (oneOf(fields.ends, ['none', 'end', 'start', 'both'])) record.ends = fields.ends
    if (oneOf(fields.path, ['curved', 'straight'])) record.path = fields.path
    if (finite(fields.bend)) record.bend = fields.bend
    readPin(record, fields, 'from')
    readPin(record, fields, 'to')
    return record
}

/** Where `fields` pin one end of a Connector, read into `record`: a side, and a place along it from 0 to 1 unless that is the middle. */
function readPin(record: LinkRecord, fields: Fields, end: 'from' | 'to'): void {
    const [side, at] = [fields[`${end}Side`], fields[`${end}At`]]
    // A place along a side with no side named says nothing.
    if (!oneOf(side, SIDES)) return
    record[`${end}Side`] = side
    if (finite(at) && at !== 0.5) record[`${end}At`] = Math.max(0, Math.min(1, at))
}

/** An optional field: ABSENT when it is not there, its value when good, undefined when it is there and bad. */
const ABSENT = Symbol('absent')
function optional<T>(value: unknown, good: (value: unknown) => value is T): T | typeof ABSENT | undefined {
    if (value === undefined) return ABSENT
    return good(value) ? value : undefined
}
const numberList = (value: unknown): value is string => typeof value === 'string' && numbers(value)

function parseInk(id: string, v: number, fields: Fields): InkRecord | null {
    const tool = fields.tool ?? 'pen'
    if (!numberList(fields.d) || !finite(fields.width) || !inkColour(fields.colour) || !oneOf(tool, ['pen', 'highlighter'])) return null
    const node = optional(fields.node, word)
    const p = optional(fields.p, numberList)
    if (node === undefined || p === undefined) return null
    const record: InkRecord = { kind: 'ink', id, v, tool, colour: fields.colour, width: fields.width, d: fields.d }
    if (node !== ABSENT) record.node = node
    if (p !== ABSENT) record.p = p
    return record
}

/** Whether `text` is numbers separated by spaces, an even count of them for points. */
function numbers(text: string): boolean {
    return text.trim() === '' || text.trim().split(/\s+/).every((n) => Number.isFinite(Number(n)))
}

/** A string written as a YAML plain scalar where that reads back the same, else double-quoted. */
function scalar(value: string): string {
    return /^[a-z0-9][a-z0-9 -]*$/i.test(value) && !/^(on|off|y|n|yes|no|true|false|null|~)$/i.test(value.trim()) && value.trim() === value && !/^\d/.test(value) ? value : JSON.stringify(value)
}

/**
 * A number as it is written: at most two decimals. A number too large to round is written as it is,
 * so the line still reads. One that is no number is a fault of the caller, and nothing is written for it.
 */
function num(value: number): string {
    if (!Number.isFinite(value)) throw new Error(`mind map: a record's number must be finite, not ${value}`)
    const rounded = Math.round(value * 100) / 100
    return String(Number.isFinite(rounded) ? rounded : value)
}

type Written = [string, string | undefined][]

/** Each kind of record's fields as written, in a fixed order so every device writes it alike; undefined ones are left out. */
const FIELDS: { [K in MapRecord['kind']]: (record: Extract<MapRecord, { kind: K }>) => Written } = {
    map: (record) => [['map', num(record.v)], ['layout', record.layout]],
    place: (record) => [['place', scalar(record.id)], ['v', num(record.v)], ['px', num(record.px)], ['py', num(record.py)]],
    move: (record) => [['move', scalar(record.id)], ['v', num(record.v)], ['dx', num(record.dx)], ['dy', num(record.dy)], ['scale', num(record.scale)], ['turn', num(record.turn)]],
    stack: (record) => [['stack', scalar(record.id)], ['v', num(record.v)], ['z', num(record.z)]],
    fill: (record) => [['fill', scalar(record.id)], ['v', num(record.v)], ['colour', JSON.stringify(record.colour)]],
    icon: (record) => [['icon', scalar(record.id)], ['v', num(record.v)], ['name', scalar(record.name)]],
    link: (record) => [
        ['link', scalar(record.id)],
        ['v', num(record.v)],
        ['from', scalar(record.from)],
        ['to', scalar(record.to)],
        ['label', record.label === undefined ? undefined : scalar(record.label)],
        ['line', record.line],
        ['ends', record.ends],
        ['path', record.path],
        ['bend', record.bend === undefined ? undefined : num(record.bend)],
        ['fromSide', record.fromSide],
        ['fromAt', record.fromSide === undefined || record.fromAt === undefined ? undefined : num(record.fromAt)],
        ['toSide', record.toSide],
        ['toAt', record.toSide === undefined || record.toAt === undefined ? undefined : num(record.toAt)],
    ],
    ink: (record) => [
        ['ink', scalar(record.id)],
        ['v', num(record.v)],
        ['node', record.node === undefined ? undefined : scalar(record.node)],
        ['tool', record.tool],
        ['colour', scalar(record.colour)],
        ['width', num(record.width)],
        ['d', JSON.stringify(record.d)],
        ['p', record.p === undefined ? undefined : JSON.stringify(record.p)],
    ],
}

/** A record's fields as written. */
function fieldsOf(record: MapRecord): Written {
    return (FIELDS[record.kind] as (record: MapRecord) => Written)(record)
}

/** A record as its line in the block. */
export function formatRecord(record: MapRecord): string {
    const parts = fieldsOf(record).flatMap(([key, value]) => (value === undefined ? [] : [`${key}: ${value}`]))
    return `- {${parts.join(', ')}}`
}

/** A change to the page's lines: replace `count` lines from `at` with `insert`. */
export interface LinesEdit {
    at: number
    count: number
    insert: string[]
}

/**
 * The edits that write `record` into the page: its `v` raised past every line of its key, the
 * key's other lines removed, and the new line in place of the first of them, or before the fence's
 * closer. A page with no block gets one at its end, after a blank line. Edits are in page order and
 * do not overlap; apply them from the last.
 */
export function writeRecord(lines: readonly string[], record: MapRecord): { edits: LinesEdit[]; written: MapRecord } {
    const block = readMapBlock(lines)
    if (!block) {
        const written = { ...record, v: Math.max(record.v, 1) } as MapRecord
        const lead = lines.length > 0 && lines[lines.length - 1].trim() !== '' ? [''] : []
        return { edits: [{ at: lines.length, count: 0, insert: [...lead, '```' + MAP_FENCE, formatRecord(written), '```'] }], written }
    }
    const key = recordKey(record)
    const own = block.linesOf.get(key) ?? []
    const seen = own.map((i) => parseRecord(lines[i])?.v ?? 0)
    const written = { ...record, v: Math.max(record.v, ...seen.map((v) => v + 1), 1) } as MapRecord
    const line = formatRecord(written)
    if (own.length === 0) return { edits: [{ at: block.end, count: 0, insert: [line] }], written }
    const edits: LinesEdit[] = own.map((at, i) => ({ at, count: 1, insert: i === 0 ? [line] : [] }))
    return { edits, written }
}

/** The edits that take every line of the record `key` out of the block. */
export function removeRecord(lines: readonly string[], key: string): LinesEdit[] {
    const block = readMapBlock(lines)
    return (block?.linesOf.get(key) ?? []).map((at) => ({ at, count: 1, insert: [] }))
}

/** `lines` with `edits` applied (page order, not overlapping). */
export function applyLinesEdits(lines: readonly string[], edits: readonly LinesEdit[]): string[] {
    const out = [...lines]
    for (const edit of [...edits].sort((a, b) => b.at - a.at)) out.splice(edit.at, edit.count, ...edit.insert)
    return out
}
