/**
 * What a [[Mind Map]] writes beyond its outline (ADR 0238), as changes to the page's text: records
 * of the [[Mind Map Block]] written or removed whole, the written id a record names its [[Node]] by,
 * and the page's `mindmap: true` mark, which the first of these sets. Pure: lines in, changes out,
 * in offsets of the text as it was.
 */

import { frontmatterLines } from '#lib/storage/fs/frontmatter-span.js'

import { frontmatterData } from '../frontmatter/frontmatter-yaml'
import { withFrontmatterPatch } from '../frontmatter/patch'
import { parseEmbedLine } from '../embed-line'
import { branchRange, bulletContent, contentStart } from '../outliner'
import { TASK_COMMENTS } from '../task-structure'
import type { TextChange } from '../types'
import type { Pin } from './connectors'
import { formatRecord, type InkRecord, type LinesEdit, type LinkRecord, MAP_FENCE, type MapBlock, type MapRecord, readMapBlock, recordKey, writeRecord } from './map-block'
import { MIND_MAP_KEY } from './mind-map-kind'
import { namedBullets, ownIds } from './named-nodes'
import { isNode, nodeTree } from './node-tree'
import { formatPoints, type Move, NO_MOVE } from './pen-lines'
import { stackOf, zPast } from './stacking'
import { newWrittenId, WRITTEN_ID } from './written-id'

/** The offset each line starts at, and the text's length. */
function offsets(lines: readonly string[]): { starts: number[]; length: number } {
    const starts: number[] = []
    let at = 0
    for (const line of lines) {
        starts.push(at)
        at += line.length + 1
    }
    return { starts, length: at - 1 }
}

/** `edits` with removals that follow one another made one, so the changes they become never share a line break. */
function joinedRemovals(edits: readonly LinesEdit[]): LinesEdit[] {
    const out: LinesEdit[] = []
    for (const edit of edits) {
        const last = out.at(-1)
        const joins = last && last.insert.length === 0 && edit.insert.length === 0 && last.count > 0 && edit.count > 0 && last.at + last.count === edit.at
        if (joins) out[out.length - 1] = { at: last.at, count: last.count + edit.count, insert: [] }
        else out.push(edit)
    }
    return out
}

/**
 * Line edits (page order, not overlapping) as changes to the text: whole lines, with their breaks.
 * Lines taken from the end of the text go with the break before them, since a text has none after
 * its last line. The last line is never replaced: a block's closer and the bullets above it never are.
 */
export function linesEditChanges(lines: readonly string[], edits: readonly LinesEdit[]): TextChange[] {
    const { starts, length } = offsets(lines)
    return joinedRemovals(edits).map((edit) => {
        const text = edit.insert.join('\n')
        // Past the last line: a break, then the new lines.
        if (edit.at >= lines.length) return { from: length, to: length, insert: `\n${text}` }
        if (edit.at + edit.count >= lines.length) {
            if (edit.insert.length > 0) throw new Error('A line edit cannot replace the last line of the text')
            return { from: Math.max(0, starts[edit.at] - 1), to: length, insert: '' }
        }
        return { from: starts[edit.at], to: starts[edit.at + edit.count], insert: edit.insert.length > 0 ? `${text}\n` : '' }
    })
}

/** The lines of a new block holding `write`, led by the map's own record. */
function blockLines(write: readonly MapRecord[]): string[] {
    const records: MapRecord[] = [{ kind: 'map', id: 'map', v: 1, layout: 'right' }, ...write.map((record) => ({ ...record, v: Math.max(record.v, 1) }) as MapRecord)]
    return ['```' + MAP_FENCE, ...records.map(formatRecord), '```']
}

/** A new block holding `records`, at the end of a page that has none, after a blank line and led by the map's own record. */
function newBlock(lines: readonly string[], write: readonly MapRecord[]): LinesEdit[] {
    // A text that ends with a line break keeps it: the block goes above the empty last line.
    const at = lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
    const lead = at > 0 && lines[at - 1].trim() !== '' ? [''] : []
    return [{ at, count: 0, insert: [...lead, ...blockLines(write)] }]
}

/** The line a block is taken away from: the blank line above it, where it has one. */
function blockTop(lines: readonly string[], block: { start: number }): number {
    return block.start > 0 && lines[block.start - 1].trim() === '' ? block.start - 1 : block.start
}

/**
 * The edits that make the page's blocks one where they stand one after another with nothing but
 * blank lines between (ADR 0238): the closer of the one, the blank lines and the opener of the next
 * are taken away, so the next one's records are the first one's. Nothing is moved: a record another
 * device is writing into either block at the same moment lands inside the one block they become.
 * Blocks with anything else between them are left as they are, and still read as one.
 */
function joinEdits(lines: readonly string[], block: MapBlock): LinesEdit[] {
    const blocks = [block, ...block.others]
    return blocks.slice(1).flatMap((next, i) => {
        const before = blocks[i]
        const between = lines.slice(before.end + 1, next.start)
        return between.every((line) => line.trim() === '') ? [{ at: before.end, count: next.start - before.end + 1, insert: [] }] : []
    })
}

/**
 * The edits that write `write` and take the records keyed `remove` out, in one step. A page with no
 * block gets one at its end. Each key is written or removed once, where its lines are. A page with
 * more than one block (two devices each wrote its first record while apart) has them joined.
 */
export function recordsEdit(lines: readonly string[], { write = [], remove = [] }: { write?: readonly MapRecord[]; remove?: readonly string[] }): LinesEdit[] {
    const block = readMapBlock(lines)
    if (!block) return write.length > 0 ? newBlock(lines, write) : []
    const keys = new Set(write.map(recordKey))
    const removing = remove.filter((key) => !keys.has(key) && block.linesOf.has(key))
    if (keys.size === 0 && removing.length === 0) return []
    const written = write.flatMap((record) => writeRecord(lines, record).edits)
    // Records the block already holds are replaced where they are. New ones all go before the first block's closer, as one edit.
    const replaced = written.filter((edit) => edit.count > 0)
    const added = written.filter((edit) => edit.count === 0).flatMap((edit) => edit.insert)
    const removed = removing.flatMap((key) => (block.linesOf.get(key) ?? []).map((at) => ({ at, count: 1, insert: [] })))
    // Where the first block is joined to the next, the new lines take the place of the closer and opener that go.
    const joins = joinEdits(lines, block).map((join) => (join.at === block.end ? { ...join, insert: added } : join))
    const closer: LinesEdit[] = added.length > 0 && !joins.some((join) => join.at === block.end) ? [{ at: block.end, count: 0, insert: added }] : []
    return [...replaced, ...removed, ...closer, ...joins].sort((a, b) => a.at - b.at)
}

/** {@link recordsEdit} as changes to the text. */
export function recordsChanges(lines: readonly string[], step: { write?: readonly MapRecord[]; remove?: readonly string[] }): TextChange[] {
    return linesEditChanges(lines, recordsEdit(lines, step))
}

/** The written ids `record` names Nodes by: as its place, the ends of a Connector, the Node a Pen Line is on, or the Node a `stack` record puts in front or behind. */
export function idsNamed(block: MapBlock, record: MapRecord): string[] {
    if (record.kind === 'place' || record.kind === 'fill' || record.kind === 'icon') return [record.id]
    if (record.kind === 'link') return [record.from, record.to]
    // A `stack` record is a Pen Line's when a line carries its id, else a Node's.
    if (record.kind === 'stack') return block.records.has(`ink:${record.id}`) ? [] : [record.id]
    return record.kind === 'ink' && record.node !== undefined ? [record.node] : []
}

/** The keys of the records that name a Node of `ids`: its place, its Connectors, its place in the stack, its Pen Lines and what is kept of them, in the block's order. */
export function recordKeysNaming(block: MapBlock, ids: ReadonlySet<string>): string[] {
    const naming = [...block.records.values()].filter((record) => idsNamed(block, record).some((id) => ids.has(id)))
    const inks = new Set(naming.filter((record) => record.kind === 'ink').map((record) => record.id))
    // A Pen Line's move and its place in the stack are written after it or before it: either way they go with it.
    return [...block.records].filter(([, record]) => naming.includes(record) || ((record.kind === 'move' || record.kind === 'stack') && inks.has(record.id))).map(([key]) => key)
}

/** A change to the page's frontmatter, and how many lines it adds above the body. */
type FrontmatterChange = { changes: TextChange[]; shift: number }

/** What a frontmatter block's lines say as YAML, without the `\r` that ends the last line of a CRLF block. Null when they do not read as YAML. */
function blockData(block: readonly string[]): Record<string, unknown> | null {
    return frontmatterData(block.join('\n').replace(/\r$/, ''))
}

/** Whether `block` says `expected`: a change of one line is read back before it is offered, so it never changes what another key says. */
function blockSays(block: readonly string[], expected: Record<string, unknown>): boolean {
    return JSON.stringify(blockData(block)) === JSON.stringify(expected)
}

/** The index in `block` of the one line that sets `key`: the key at the left margin, then its colon. -1 when no line does, or more than one. */
function keyLineOf(block: readonly string[], key: string): number {
    const named = block.flatMap((line, i) => (line.startsWith(key) && /^[ \t]*:/.test(line.slice(key.length)) ? [i] : []))
    return named.length === 1 ? named[0] : -1
}

/**
 * The change that writes the line `key: true` into a frontmatter block of `count` lines: as the
 * block's last line, or over the line that gave the key another value. Null when one line cannot
 * say it.
 */
function keyLineSet(lines: readonly string[], count: number, key: string): FrontmatterChange | null {
    const block = lines.slice(1, count - 1)
    const before = blockData(block)
    if (before === null) return null
    if (before[key] === true) return { changes: [], shift: 0 }
    const has = key in before
    const at = has ? keyLineOf(block, key) : block.length
    // A block written with CRLF keeps its endings: each line split at `\n` carries its `\r`.
    const written = `${key}: true${lines[0].endsWith('\r') ? '\r' : ''}`
    if (at < 0 || !blockSays([...block.slice(0, at), written, ...block.slice(has ? at + 1 : at)], { ...before, [key]: true })) return null
    const from = offsets(lines).starts[at + 1]
    if (has) return { changes: [{ from, to: from + lines[at + 1].length, insert: written }], shift: 0 }
    return { changes: [{ from, to: from, insert: `${written}\n` }], shift: 1 }
}

/**
 * The change that takes the line of `key` out of a frontmatter block of `count` lines, and the block
 * with it when that line is all the block holds. Null when one line cannot say it.
 */
function keyLineRemoved(lines: readonly string[], count: number, key: string): FrontmatterChange | null {
    const block = lines.slice(1, count - 1)
    const before = blockData(block)
    if (before === null) return null
    if (!(key in before)) return { changes: [], shift: 0 }
    const at = keyLineOf(block, key)
    const rest = Object.fromEntries(Object.entries(before).filter(([name]) => name !== key))
    if (at < 0 || !blockSays(block.filter((_, i) => i !== at), rest)) return null
    const { starts, length } = offsets(lines)
    // The block goes whole when the key's line is all it holds; at the end of the text, to the end.
    if (block.length === 1) return { changes: [{ from: 0, to: count < lines.length ? starts[count] : length, insert: '' }], shift: -count }
    return { changes: [{ from: starts[at + 1], to: starts[at + 2], insert: '' }], shift: -1 }
}

/**
 * The change of one line that sets the frontmatter's `key` to `true` or takes it out (`null`), with
 * every other line of the block left byte for byte as it was written, in whatever style: the line
 * `key: true` added as the block's last or written over the line that gave the key another value,
 * or the key's line removed, and the block with it when that line is all the block holds. A page
 * with no block gets one that holds the line.
 *
 * Null when one line cannot say it: the block does not read as YAML, the key's value runs over more
 * lines, or the block is written so that a line added to it would not be a key of its own.
 */
function keyLineChange(lines: readonly string[], key: string, value: true | null): FrontmatterChange | null {
    const count = frontmatterLines(lines)
    if (count > 0) return value === null ? keyLineRemoved(lines, count, key) : keyLineSet(lines, count, key)
    return value === null ? { changes: [], shift: 0 } : { changes: [{ from: 0, to: 0, insert: `---\n${key}: true\n---\n` }], shift: 3 }
}

/**
 * The change that makes the page's frontmatter read as `patch` writes it, and how many lines it adds
 * above the body. One key set to `true` or taken out (`null`) is a change to that key's line alone
 * ({@link keyLineChange}), so a block a person or another tool wrote keeps its own style. Where one
 * line cannot say it, the block is written again whole, in the EtherPK style.
 */
function frontmatterChanges(lines: readonly string[], patch: Record<string, unknown>): FrontmatterChange {
    const keys = Object.entries(patch)
    if (keys.length === 1 && (keys[0][1] === true || keys[0][1] === null)) {
        const line = keyLineChange(lines, keys[0][0], keys[0][1])
        if (line) return line
    }
    const text = lines.join('\n')
    const patched = withFrontmatterPatch(text, patch, { addBlock: true })
    if (patched === text) return { changes: [], shift: 0 }
    // The patch changes the frontmatter alone: what differs is between the shared start and end.
    let start = 0
    while (start < text.length && text[start] === patched[start]) start++
    let end = 0
    // Never past the shared start, in the shorter of the two: a block taken out leaves text whose end repeats its start's.
    while (end < Math.min(text.length, patched.length) - start && text[text.length - 1 - end] === patched[patched.length - 1 - end]) end++
    const insert = patched.slice(start, patched.length - end)
    const removed = text.slice(start, text.length - end)
    return { changes: [{ from: start, to: text.length - end, insert }], shift: insert.split('\n').length - removed.split('\n').length }
}

/** Whether `line` is the mark as the map writes it, on a line of its own. A line split at `\n` may carry its `\r`. */
const isMarkLine = (line: string) => line.replace(/\s+$/, '') === `${MIND_MAP_KEY}: true`
const isFenceOfBlock = (line: string) => line.replace(/\s+$/, '') === '---'

/**
 * The marks a merge left on the page beside the first. Two devices that each write a page's first
 * record while apart each mark it, and a synced page keeps what both wrote: a second line of the
 * mark in the page's own frontmatter block, which then no longer reads as YAML, or, on a page that
 * had no block, a second block that holds the mark alone right under the first, which reads as text
 * of the page. They are found by their text, since the block may not read.
 *
 * `extra` are those lines, to take away. `all` are the lines to take away with them for a page with
 * no mark at all: every line of the mark, and the block itself where it holds nothing else.
 */
function marksLeftByAMerge(lines: readonly string[]): { extra: LinesEdit[]; all: LinesEdit[] } | null {
    const count = frontmatterLines(lines)
    const inBlock = count === 0 ? [] : lines.slice(1, count - 1).flatMap((line, i) => (isMarkLine(line) ? [i + 1] : []))
    const blocks = inBlock.length === 0 ? [] : markBlocksUnder(lines, count)
    if (inBlock.length + blocks.length < 2) return null
    const after = blocks.map((at) => linesTaken(at, 3))
    return { extra: [...inBlock.slice(1).map((at) => linesTaken(at)), ...after], all: [...ownBlockWithoutMarks(lines, count, inBlock), ...after] }
}

const linesTaken = (at: number, count = 1): LinesEdit => ({ at, count, insert: [] })

/** Where each block that holds the mark alone starts, right under the page's own block of `count` lines. */
function markBlocksUnder(lines: readonly string[], count: number): number[] {
    const blocks: number[] = []
    for (let at = count; isFenceOfBlock(lines[at] ?? '') && isMarkLine(lines[at + 1] ?? '') && isFenceOfBlock(lines[at + 2] ?? ''); at += 3) blocks.push(at)
    return blocks
}

/** The page's own block of `count` lines without the lines `marks` of the mark: the block goes whole when they are all it holds. */
function ownBlockWithoutMarks(lines: readonly string[], count: number, marks: readonly number[]): LinesEdit[] {
    const onlyMarks = lines.slice(1, count - 1).every((line, i) => marks.includes(i + 1) || line.trim() === '')
    return onlyMarks ? [linesTaken(0, count)] : marks.map((at) => linesTaken(at))
}

const linesGone = (edits: readonly LinesEdit[]) => edits.reduce((sum, edit) => sum + edit.count, 0)

/**
 * The marks a merge left on the page beside the first ({@link marksLeftByAMerge}) taken away, and
 * nothing where the page is marked once or not at all. A map that is open takes them away as soon
 * as it reads them (`MapPage.mendMarks`), and a change that marks the page does too
 * ({@link markChanges}). Two devices that do so at once take the same lines away.
 */
export function extraMarkChanges(lines: readonly string[]): TextChange[] {
    const twice = marksLeftByAMerge(lines)
    return twice ? linesEditChanges(lines, twice.extra) : []
}

/**
 * The page marked as a Mind Map, where it is not yet: `mindmap: true` in its frontmatter. `shift`
 * is how many lines the mark adds above the body. On a page a merge left marked twice
 * ({@link marksLeftByAMerge}) it takes the marks after the first away, and `shift` is then negative.
 */
export function markChanges(lines: readonly string[]): { changes: TextChange[]; shift: number } {
    const twice = marksLeftByAMerge(lines)
    if (twice) return { changes: linesEditChanges(lines, twice.extra), shift: -linesGone(twice.extra) }
    return frontmatterChanges(lines, { [MIND_MAP_KEY]: true })
}

/** What Remove as mind map takes from a page: how many of each, for the map to say. */
export interface MapParts {
    places: number
    links: number
    inks: number
    /** Nodes and Pen Lines brought to the front or sent to the back. */
    stacks: number
    /** Nodes given a colour. */
    fills: number
    /** Nodes given an icon. */
    icons: number
}

export function mapParts(lines: readonly string[]): MapParts {
    const records = [...(readMapBlock(lines)?.records.values() ?? [])]
    const count = (kind: MapRecord['kind']) => records.filter((record) => record.kind === kind).length
    return { places: count('place'), links: count('link'), inks: count('ink'), stacks: count('stack'), fills: count('fill'), icons: count('icon') }
}

/**
 * The page as an ordinary page again: its `mindmap` mark gone, its Mind Map Block gone with the blank
 * line above it, and every written id off its bullets. The outline is left as it is.
 */
export function unmarkChanges(lines: readonly string[]): TextChange[] {
    // A page a merge left marked twice loses every mark, taken by its text: its block may not read as YAML.
    const twice = marksLeftByAMerge(lines)
    const mark = twice ? linesEditChanges(lines, twice.all) : frontmatterChanges(lines, { [MIND_MAP_KEY]: null }).changes
    const ids = [...namedBullets([...lines]).values()].flat().flatMap((line) => idRemoval(lines, line))
    const block = readMapBlock(lines)
    if (!block) return [...mark, ...ids]
    // Each block's lines go with their breaks; at the end of the text, with the break before them.
    const gone = [block, ...block.others].map((each) => ({ at: blockTop(lines, each), count: each.end - blockTop(lines, each) + 1, insert: [] }))
    return [...mark, ...ids, ...linesEditChanges(lines, gone)]
}

/**
 * Whether a record can name the bullet on `line`: whether an id can be written at its end. A bullet
 * that must hold one thing only cannot carry one (ADR 0238): a picture or a player alone on its
 * bullet, the opener of a code block, a task's Comments bullet. Words written after any of them
 * would make it something else.
 */
export function nameable(line: string): boolean {
    if (WRITTEN_ID.test(line)) return true
    const words = bulletContent(line).trim()
    return parseEmbedLine(line)?.kind !== 'bullet' && !/^(`{3,}|~{3,})/.test(words) && words !== TASK_COMMENTS
}

/** The written ids that name the bullet on line `node`: its own, without those it carries as a copy of a bullet above it. */
export function idsOfNode(lines: readonly string[], node: number): string[] {
    return ownIds(namedBullets([...lines]), lines[node] ?? '', node)
}

/**
 * The written id of the bullet on line `node`, with the change that writes a new one, none of `also`,
 * where it has none. A bullet that carries only another bullet's id (a copy of it) gets a new one in
 * that id's place: the id stays the first bullet's.
 *
 * Throws where the line is not a Node (`isNode`). A stale line number would otherwise have an id
 * written on a line of the Mind Map Block or the frontmatter, and a record naming it. Every record
 * that names a Node gets its id here, so none is written for such a line.
 */
export function ensureId(lines: readonly string[], node: number, random: () => number = Math.random, also: Iterable<string> = []): { id: string; changes: TextChange[] } {
    if (!isNode(lines, node)) throw new Error(`Line ${node + 1} of the page is not a node of the mind map, so the map writes nothing for it.`)
    const named = namedBullets([...lines])
    const held = ownIds(named, lines[node], node).at(-1)
    if (held) return { id: held, changes: [] }
    const id = newWrittenId(new Set([...named.keys(), ...also]), random)
    const copied = WRITTEN_ID.exec(lines[node])
    if (copied) {
        const at = offsets(lines).starts[node] + copied.index
        return { id, changes: [{ from: at, to: at + copied[0].length, insert: ` ^${id}` }] }
    }
    // Written at the end of the words, never as the whole line: a letter typed in the line elsewhere merges.
    // A bullet with no words keeps the space that makes it a bullet: the id is led by a space of its own.
    const words = lines[node].slice(0, Math.max(contentStart(lines[node]), lines[node].replace(/[ \t]+$/, '').length))
    const from = offsets(lines).starts[node] + words.length
    return { id, changes: [{ from, to: from + lines[node].length - words.length, insert: ` ^${id}` }] }
}

/**
 * The Node on line `node` put by hand with its top left corner at `at`, in map units: its id
 * written, its place record written, and the page marked as a Mind Map. `line` is the Node's line
 * in the text after.
 */
export function placeNode(lines: readonly string[], node: number, at: { x: number; y: number }, random: () => number = Math.random): { changes: TextChange[]; line: number } {
    const named = ensureId(lines, node, random)
    const mark = markChanges(lines)
    const record: MapRecord = { kind: 'place', id: named.id, v: 0, px: Math.round(at.x), py: Math.round(at.y) }
    return { changes: [...mark.changes, ...named.changes, ...recordsChanges(lines, { write: [record] })], line: node + mark.shift }
}

/** The change that takes the written ids off line `node`: what Remove as mind map does, and nothing else. */
function idRemoval(lines: readonly string[], node: number): TextChange[] {
    const match = WRITTEN_ID.exec(lines[node])
    if (!match) return []
    const from = offsets(lines).starts[node] + match.index
    return [{ from, to: from + match[0].length, insert: '' }]
}

/**
 * The records keyed `keys` taken out of the block. A Node they named keeps its written id (ADR 0238):
 * another device may be writing a record for it, and the id may be a person's own.
 */
export function removeRecords(lines: readonly string[], keys: readonly string[]): TextChange[] {
    return recordsChanges(lines, { remove: keys })
}

/** The Node on line `node` back where the layout puts it: its place records gone. */
export function resetPlace(lines: readonly string[], node: number): TextChange[] {
    return removeRecords(lines, idsOfNode(lines, node).map((id) => `place:${id}`))
}

// ── Pen Lines ───────────────────────────────────────────────────────────────────────────────

/** A line as the pen drew it: its points in the frame it is written in, and how it is drawn. */
export interface Ink {
    tool: 'pen' | 'highlighter'
    colour: string
    width: number
    points: readonly number[]
    pressures?: readonly number[] | null
}

/** A new id for a record of `block`, none of those its records carry. */
export function newRecordId(block: MapBlock | null, random: () => number = Math.random, also: ReadonlySet<string> = new Set()): string {
    const taken = new Set([...(block?.records.values() ?? [])].map((record) => record.id))
    for (const id of also) taken.add(id)
    return newWrittenId(taken, random)
}

function inkRecord(id: string, ink: Ink, node: string | undefined): InkRecord {
    const record: InkRecord = { kind: 'ink', id, v: 0, tool: ink.tool, colour: ink.colour, width: ink.width, d: formatPoints(ink.points) }
    if (node !== undefined) record.node = node
    if (ink.pressures && ink.pressures.length > 0) record.p = ink.pressures.map((value) => String(Math.round(value * 100) / 100)).join(' ')
    return record
}

/**
 * A new Pen Line: `ink`'s points are from the top left corner of the Node on line `node`, whose id is
 * written where it has none, or from the map's origin when `node` is null. The page is marked as a
 * Mind Map.
 *
 * The line is in front of every Node and Pen Line then on the map. With nothing brought to the front
 * it is so by being the last line written: a Pen Line is over every Node of its own `z`, and over the
 * lines of its own `z` written before it. Where something has been brought to the front, the line
 * is given the same `z` as the thing furthest forward, which puts it over that thing for the same
 * reason. Bring to front on a Node afterwards puts the Node over the line again.
 */
export function addInk(lines: readonly string[], ink: Ink, node: number | null, random: () => number = Math.random): TextChange[] {
    const block = readMapBlock(lines)
    const named = node === null ? null : ensureId(lines, node, random)
    const record = inkRecord(newRecordId(block, random), ink, named?.id)
    const front = Math.max(0, ...[...(block?.records.values() ?? [])].map((each) => (each.kind === 'stack' ? each.z : 0)))
    const write: MapRecord[] = front > 0 ? [record, { kind: 'stack', id: record.id, v: 0, z: front }] : [record]
    return [...markChanges(lines).changes, ...(named?.changes ?? []), ...recordsChanges(lines, { write })]
}

/** The keys of everything the block keeps of the Pen Line `id`: the line, its move and its place in the stack. */
const inkKeys = (id: string) => [`ink:${id}`, `move:${id}`, `stack:${id}`]

/** Pen Lines taken off the map, with their moves and their places in the stack. */
export function removeInks(lines: readonly string[], ids: Iterable<string>): TextChange[] {
    return removeRecords(lines, [...ids].flatMap(inkKeys))
}

/** Each Pen Line of `moves` left where its move puts it. A move that changes nothing is taken away. */
export function moveInks(lines: readonly string[], moves: ReadonlyMap<string, Move>): TextChange[] {
    return moveSelection(lines, { moves }).changes
}

/** What an eraser left of one Pen Line: its pieces, with their points where they already stood, and how much its move had scaled it. */
export interface InkCut {
    pieces: readonly { points: readonly number[]; pressures?: readonly number[] }[]
    scale: number
}

/**
 * Each Pen Line of `cuts` replaced by what an eraser left of it: every piece a line of its own in
 * the same frame, drawn as the line was. The pieces' points are where the line's move had put them,
 * so the move goes, and its scale is kept in their width.
 */
export function replaceInks(lines: readonly string[], cuts: ReadonlyMap<string, InkCut>, random: () => number = Math.random): TextChange[] {
    const block = readMapBlock(lines)
    const taken = new Set<string>()
    const write: MapRecord[] = []
    const replaced: string[] = []
    /** Lines the eraser left nothing of: they go as any removed line does, with an id nothing names any more. */
    const gone: string[] = []
    for (const [id, cut] of cuts) {
        const old = block?.records.get(`ink:${id}`)
        if (old?.kind !== 'ink') continue
        if (cut.pieces.length === 0) gone.push(id)
        else replaced.push(...inkKeys(id))
        const z = stackOf(block, id)
        for (const piece of cut.pieces) {
            const fresh = newRecordId(block, random, taken)
            taken.add(fresh)
            // Each piece stands where the line stood among what it overlaps.
            if (z !== 0) write.push({ kind: 'stack', id: fresh, v: 0, z })
            write.push(inkRecord(fresh, { tool: old.tool, colour: old.colour, width: Math.round(old.width * cut.scale * 100) / 100, points: piece.points, pressures: piece.pressures }, old.node))
        }
    }
    return [...removeInks(lines, gone), ...recordsChanges(lines, { write, remove: replaced })]
}

/** The Pen Lines `ids` drawn in another colour or thickness. */
export function restyleInks(lines: readonly string[], ids: Iterable<string>, style: { colour?: string; width?: number }): TextChange[] {
    const block = readMapBlock(lines)
    const write = [...ids].flatMap((id) => {
        const record = block?.records.get(`ink:${id}`)
        return record?.kind === 'ink' ? [{ ...record, ...style }] : []
    })
    return recordsChanges(lines, { write })
}

/** A copy of each Pen Line of `ids`, shifted by `by` so it shows beside the one it was made from. The copies' ids, in order. */
export function duplicateInks(lines: readonly string[], ids: Iterable<string>, by: { dx: number; dy: number }, random: () => number = Math.random): { changes: TextChange[]; ids: string[] } {
    const block = readMapBlock(lines)
    const taken = new Set<string>()
    const write: MapRecord[] = []
    const made: string[] = []
    for (const id of ids) {
        const record = block?.records.get(`ink:${id}`)
        if (record?.kind !== 'ink') continue
        const fresh = newRecordId(block, random, taken)
        taken.add(fresh)
        made.push(fresh)
        const move = block?.records.get(`move:${id}`)
        const from: Move = move?.kind === 'move' ? move : NO_MOVE
        write.push({ ...record, id: fresh, v: 0 }, { kind: 'move', id: fresh, v: 0, dx: from.dx + by.dx, dy: from.dy + by.dy, scale: from.scale, turn: from.turn })
        const z = stackOf(block, id)
        if (z !== 0) write.push({ kind: 'stack', id: fresh, v: 0, z })
    }
    return { changes: recordsChanges(lines, { write }), ids: made }
}

// ── Connectors ──────────────────────────────────────────────────────────────────────────────

/** A new Connector from the Node on line `from` to the one on line `to`, each given a written id where it has none. Its id. */
export function addLink(lines: readonly string[], from: number, to: number, random: () => number = Math.random, pins: { from?: Pin | null; to?: Pin | null } = {}): { changes: TextChange[]; id: string } {
    const a = ensureId(lines, from, random)
    const b = ensureId(lines, to, random, [a.id])
    const id = newRecordId(readMapBlock(lines), random)
    const record: MapRecord = { kind: 'link', id, v: 0, from: a.id, to: b.id, ...pinFields('from', pins.from ?? null), ...pinFields('to', pins.to ?? null) }
    return { changes: [...markChanges(lines).changes, ...a.changes, ...b.changes, ...recordsChanges(lines, { write: [record] })], id }
}

/** The fields of a `link` record that keep where its `end` is pinned. A field that is undefined is not written: no pin, or the middle of the side. */
export function pinFields(end: 'from' | 'to', pin: Pin | null): Partial<Pick<LinkRecord, 'fromSide' | 'fromAt' | 'toSide' | 'toAt'>> {
    return { [`${end}Side`]: pin?.side, [`${end}At`]: pin && pin.at !== 0.5 ? pin.at : undefined }
}

/** The Connector `id` with `patch` written into it. An empty label takes the label out, and a field that is undefined is taken out: the bend, or an end's pin ({@link pinFields}). */
export function changeLink(lines: readonly string[], id: string, patch: Partial<Pick<LinkRecord, 'label' | 'line' | 'ends' | 'path' | 'bend' | 'fromSide' | 'fromAt' | 'toSide' | 'toAt'>>): TextChange[] {
    const old = readMapBlock(lines)?.records.get(`link:${id}`)
    if (old?.kind !== 'link') return []
    const next: LinkRecord = { ...old, ...patch }
    if (!next.label?.trim()) delete next.label
    else next.label = next.label.trim()
    return recordsChanges(lines, { write: [next] })
}

/**
 * A new Node for a Connector let go on empty canvas: a new root at the end of the outline, put by
 * hand where the Connector was dropped (`at`, its top left corner in map units), and joined from the
 * Node on line `from`, from where `pin` says when the Connector's start was pinned. `line` is the new
 * Node's line in the text after, and `link` the Connector's id.
 */
export function addJoinedNode(lines: readonly string[], from: number, at: { x: number; y: number }, random: () => number = Math.random, pin: Pin | null = null): { changes: TextChange[]; line: number; link: string } {
    const mark = markChanges(lines)
    const source = ensureId(lines, from, random)
    const made = newWrittenId(new Set([...namedBullets([...lines]).keys(), source.id]), random)
    // After the last root's whole branch: the last line of the outline.
    const root = nodeTree([...lines]).roots.at(-1)?.line ?? from
    const end = branchRange([...lines], root).end
    const after = offsets(lines).starts[end] + lines[end].length
    const link = newRecordId(readMapBlock(lines), random)
    const records: MapRecord[] = [
        { kind: 'place', id: made, v: 0, px: Math.round(at.x), py: Math.round(at.y) },
        { kind: 'link', id: link, v: 0, from: source.id, to: made, ...pinFields('from', pin) },
    ]
    // Two spaces: the bullet's own, and the one a written id is led by. The words are typed between them.
    const bullet: TextChange = { from: after, to: after, insert: `\n-  ^${made}` }
    return { changes: [...mark.changes, ...source.changes, bullet, ...recordsChanges(lines, { write: records })], line: end + 1 + mark.shift, link }
}

// ── Nodes made on the canvas, and a selection moved ─────────────────────────────────────────

/**
 * The change that writes `bullet` as the first bullet of a page with no Node: after the frontmatter
 * and anything else on the page, above a Mind Map Block. `line` is its line in the text after.
 */
export function firstBullet(lines: readonly string[], bullet: string): { change: TextChange; line: number } {
    const block = readMapBlock(lines)
    const { starts, length } = offsets(lines)
    if (block) {
        // On a line of its own above the block, past the blank line the block keeps above it.
        const blankAbove = block.start > 0 && lines[block.start - 1].trim() === ''
        const before = blankAbove ? block.start - 1 : block.start
        return { change: { from: starts[before], to: starts[before], insert: blankAbove ? `${bullet}\n` : `${bullet}\n\n` }, line: before }
    }
    const last = lines.length - 1
    if (lines.length === 1 && lines[0] === '') return { change: { from: 0, to: 0, insert: bullet }, line: 0 }
    if (lines[last] === '') return { change: { from: length, to: length, insert: bullet }, line: last }
    return { change: { from: length, to: length, insert: `\n${bullet}` }, line: last + 1 }
}

/**
 * `bullet` written as the first bullet of a page with no Node, with the records `write` that name
 * it. On a page with no block yet the block is written with the bullet, as one change, so a blank
 * line stands between them whatever the page ends with. `line` is the bullet's line in the text after.
 */
export function firstBulletWith(lines: readonly string[], bullet: string, write: readonly MapRecord[]): { changes: TextChange[]; line: number } {
    if (write.length === 0 || readMapBlock(lines)) {
        const first = firstBullet(lines, bullet)
        return { changes: [first.change, ...recordsChanges(lines, { write })], line: first.line }
    }
    const first = firstBullet(lines, [bullet, '', ...blockLines(write)].join('\n'))
    return { changes: [first.change], line: first.line }
}

/**
 * A new Node made on the canvas: a new root at the end of the outline with no words yet, put by hand
 * with its top left corner at `at`, in map units. `body` is written under it, a line each: the
 * references of files dropped there. `line` is the new Node's line in the text after.
 *
 * With `front`, the Node is in front of everything then on the map, Pen Lines among it: a `stack`
 * record one past the furthest forward, as Bring to front writes (`zPast`). A Node a person asks
 * for is made where they are looking, over whatever stands there, and must be seen. Where the
 * stack has no room left in front, the Node is made with no place in it.
 */
export function addPlacedNode(lines: readonly string[], at: { x: number; y: number }, { body = [], front = false }: { body?: readonly string[]; front?: boolean } = {}, random: () => number = Math.random): { changes: TextChange[]; line: number } {
    const mark = markChanges(lines)
    const block = readMapBlock(lines)
    const id = newWrittenId(new Set(namedBullets([...lines]).keys()), random)
    // Two spaces: the bullet's own, and the one a written id is led by. The words are typed between them.
    const text = [`-  ^${id}`, ...body.map((each) => `  ${each}`)].join('\n')
    const root = nodeTree([...lines]).roots.at(-1)
    const write: MapRecord[] = [{ kind: 'place', id, v: 0, px: Math.round(at.x), py: Math.round(at.y) }]
    const z = front ? zPast([...(block?.records.values() ?? [])].flatMap((each) => (each.kind === 'stack' ? [each.z] : [])), 'front') : null
    if (z !== null) write.push({ kind: 'stack', id, v: 0, z })
    if (!root) {
        const first = firstBulletWith(lines, text, write)
        return { changes: [...mark.changes, ...first.changes], line: first.line + mark.shift }
    }
    const records = recordsChanges(lines, { write })
    // After the last root's whole branch: the last line of the outline.
    const end = branchRange([...lines], root.line).end
    const after = offsets(lines).starts[end] + lines[end].length
    return { changes: [...mark.changes, { from: after, to: after, insert: `\n${text}` }, ...records], line: end + 1 + mark.shift }
}

/**
 * The written ids of the bullets one step names: each bullet's own, or a new one, the same however
 * many of the step's records name it. `changes` writes the new ones.
 */
function namer(lines: readonly string[], random: () => number) {
    const ids = new Map<number, string>()
    const changes: TextChange[] = []
    return {
        changes,
        /** The id of the bullet on `line`, or null when it can carry none. */
        id(line: number): string | null {
            if (!nameable(lines[line] ?? '')) return null
            const held = ids.get(line)
            if (held) return held
            const named = ensureId(lines, line, random, ids.values())
            ids.set(line, named.id)
            changes.push(...named.changes)
            return named.id
        },
    }
}
type Namer = ReturnType<typeof namer>

/** A `place` record for each Node of `places` that can carry an id. */
function placeRecords(places: ReadonlyMap<number, { x: number; y: number }>, name: Namer): MapRecord[] {
    return [...places].flatMap(([line, at]): MapRecord[] => {
        const id = name.id(line)
        return id === null ? [] : [{ kind: 'place', id, v: 0, px: Math.round(at.x), py: Math.round(at.y) }]
    })
}

/** A `move` record for each Pen Line of `moves`. A move that changes nothing is taken away. */
function moveRecords(moves: ReadonlyMap<string, Move>): { write: MapRecord[]; remove: string[] } {
    const still = (move: Move) => Math.abs(move.dx) < 0.005 && Math.abs(move.dy) < 0.005 && Math.abs(move.scale - 1) < 0.005 && Math.abs(move.turn) < 0.005
    const write: MapRecord[] = []
    const remove: string[] = []
    for (const [id, move] of moves) {
        if (still(move)) remove.push(`move:${id}`)
        else write.push({ kind: 'move', id, v: 0, dx: move.dx, dy: move.dy, scale: move.scale, turn: ((move.turn % 360) + 360) % 360 })
    }
    return { write, remove }
}

/**
 * Each Pen Line of `homes` written as the line of the Node it is now on (by the Node's line in the
 * page), or as the canvas's for null. Its points are left as they are: the move written with it says
 * where they stand from the new Node's corner. A Node that can carry no id leaves the line as it was.
 */
function homeRecords(lines: readonly string[], homes: ReadonlyMap<string, number | null>, name: Namer): MapRecord[] {
    const block = readMapBlock(lines)
    return [...homes].flatMap(([id, line]): MapRecord[] => {
        const record = block?.records.get(`ink:${id}`)
        if (record?.kind !== 'ink') return []
        if (line === null) {
            const { node: _node, ...free } = record
            return [free]
        }
        const node = name.id(line)
        return node === null ? [] : [{ ...record, node }]
    })
}

/** What a selection moved writes: see {@link moveSelection}. */
export interface SelectionMove {
    places?: ReadonlyMap<number, { x: number; y: number }>
    moves?: ReadonlyMap<string, Move>
    /** The Pen Lines that are another Node's, or the canvas's, where the move left them. */
    homes?: ReadonlyMap<string, number | null>
}

/**
 * What the lasso holds left where it was moved to, as one step: each Node of `places` (by its line)
 * put by hand with its top left corner there, each Pen Line of `moves` given its move, and each of
 * `homes` written as the line of the Node it now stands on, or of none. A Node that can carry no id
 * stays where the layout puts it. `shift` is how many lines the step adds above the body.
 */
export function moveSelection(lines: readonly string[], step: SelectionMove, random: () => number = Math.random): { changes: TextChange[]; shift: number } {
    const name = namer(lines, random)
    const moved = moveRecords(step.moves ?? new Map())
    const write = [...placeRecords(step.places ?? new Map(), name), ...homeRecords(lines, step.homes ?? new Map(), name), ...moved.write]
    const remove = moved.remove
    if (write.length === 0 && remove.length === 0) return { changes: [], shift: 0 }
    // The page is marked as a Mind Map by its first place, as by any hand-set position.
    const mark = write.some((record) => record.kind === 'place') ? markChanges(lines) : { changes: [], shift: 0 }
    return { changes: [...mark.changes, ...name.changes, ...recordsChanges(lines, { write, remove })], shift: mark.shift }
}

// ── What is in front of what ────────────────────────────────────────────────────────────────

/**
 * The Nodes on `nodes` (by line) and the Pen Lines `inks` put in front of everything else on the map,
 * or behind it: each given a `stack` record one past the furthest of the others, and a Node an id
 * where it has none. Nothing is written when they already stand there. `shift` is how many lines the
 * step adds above the body.
 */
export function restack(lines: readonly string[], what: { nodes?: readonly number[]; inks?: readonly string[] }, to: 'front' | 'back', random: () => number = Math.random): { changes: TextChange[]; shift: number } {
    const block = readMapBlock(lines)
    const name = namer(lines, random)
    const nodes = (what.nodes ?? []).flatMap((line) => name.id(line) ?? [])
    const inks = (what.inks ?? []).filter((id) => block?.records.has(`ink:${id}`))
    const ids = new Set([...nodes, ...inks])
    const others = [...(block?.records.values() ?? [])].flatMap((record) => (record.kind === 'stack' && !ids.has(record.id) ? [record.z] : []))
    const z = zPast(others, to)
    const none = { changes: [], shift: 0 }
    if (ids.size === 0 || z === null) return none
    // Already past all the others: one step further would write a record that draws nothing differently.
    const there = (id: string) => (to === 'front' ? stackOf(block, id) >= z : stackOf(block, id) <= z)
    if ([...ids].every(there)) return none
    // A Node named marks the page as a Mind Map, as its place does. Pen Lines are on a page that is one already.
    const mark = nodes.length > 0 ? markChanges(lines) : { changes: [], shift: 0 }
    const write: MapRecord[] = [...ids].map((id) => ({ kind: 'stack', id, v: 0, z }))
    return { changes: [...mark.changes, ...name.changes, ...recordsChanges(lines, { write })], shift: mark.shift }
}

// ── A Node's colour and its icon ────────────────────────────────────────────────────────────

/**
 * One record of `kind` on each of the Nodes on `nodes` (by line): written as `record` makes it for
 * the Node's id, under an id written where the Node has none, or removed with null. A Node that can
 * carry no id is left as it is. `shift` is how many lines the step adds above the body.
 */
function recordOnNodes(lines: readonly string[], nodes: readonly number[], kind: 'fill' | 'icon', record: ((id: string) => MapRecord) | null, random: () => number): { changes: TextChange[]; shift: number } {
    if (record === null) {
        const keys = nodes.flatMap((line) => idsOfNode(lines, line).map((id) => `${kind}:${id}`))
        return { changes: removeRecords(lines, keys), shift: 0 }
    }
    const naming = namer(lines, random)
    const write = nodes.flatMap((line): MapRecord[] => {
        const id = naming.id(line)
        return id === null ? [] : [record(id)]
    })
    if (write.length === 0) return { changes: [], shift: 0 }
    // A Node named marks the page as a Mind Map, as its place does.
    const mark = markChanges(lines)
    return { changes: [...mark.changes, ...naming.changes, ...recordsChanges(lines, { write })], shift: mark.shift }
}

/**
 * The Nodes on `nodes` (by line) filled with `colour` (`#rrggbb`), or given back the look their place
 * in the tree has with null: each a `fill` record written or removed.
 */
export function fillNodes(lines: readonly string[], nodes: readonly number[], colour: string | null, random: () => number = Math.random): { changes: TextChange[]; shift: number } {
    return recordOnNodes(lines, nodes, 'fill', colour === null ? null : (id) => ({ kind: 'fill', id, v: 0, colour: colour.toLowerCase() }), random)
}

/** The Nodes on `nodes` (by line) given the icon `name`, or made ordinary Nodes again with null: each an `icon` record written or removed. */
export function iconNodes(lines: readonly string[], nodes: readonly number[], name: string | null, random: () => number = Math.random): { changes: TextChange[]; shift: number } {
    return recordOnNodes(lines, nodes, 'icon', name === null ? null : (id) => ({ kind: 'icon', id, v: 0, name }), random)
}
