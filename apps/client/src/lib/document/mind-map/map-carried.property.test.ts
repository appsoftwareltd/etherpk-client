/**
 * Properties of what a copy of [[Node]]s takes with it on a [[Mind Map]] (`map-carried.ts`): over
 * many outlines with colours, [[Pen Line]]s and [[Connector]]s, copy then paste keeps the count of
 * each, gives every pasted thing an id of its own, and leaves the page whole.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { branchRange } from '../outliner'
import type { TextChange } from '../types'
import { formatRecord, inkColour, type MapRecord, parseRecord, readMapBlock } from './map-block'
import { CARRIED_LIMITS } from './map-carried'
import { copyNodes, duplicateNodes, pastedOutline, pasteOnCanvas, pasteUnder, readCarried } from './map-clipboard'
import { namedBullets } from './named-nodes'

function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

function params(runs: number): { numRuns: number; seed: number } {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261212 : Number(seed) }
}

/** A random source that follows a seed, so a failing case is found again. */
const seeded = (seed: number) => () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
}

const WORDS = ['Beans', 'Peas', 'Shed', 'Runner beans', '[ ] Sow', 'Water the pots', '']
const COLOURS = ['#7dd3fc', '#fca5a5', '#86efac']
/** Icons the table has, and one it does not: a copy takes each under the name written. */
const ICONS = ['database', 'brand-postgresql', 'an-icon-of-a-later-build']

interface Garden {
    /** The page's lines: an outline of bullets, each with an id, then its block. */
    lines: string[]
    /** How many bullets the outline has: they are lines 0 to `count - 1`. */
    count: number
}

/** A page: an outline of 2 to 9 bullets, each named, with colours, Pen Lines on Nodes and on the canvas, and Connectors between Nodes. */
const gardenArb: fc.Arbitrary<Garden> = fc
    .record({
        steps: fc.array(fc.tuple(fc.constantFrom(-1, 0, 1), fc.constantFrom(...WORDS)), { minLength: 2, maxLength: 9 }),
        fills: fc.array(fc.tuple(fc.nat(), fc.constantFrom(...COLOURS)), { maxLength: 4 }),
        icons: fc.array(fc.tuple(fc.nat(), fc.constantFrom(...ICONS)), { maxLength: 4 }),
        inks: fc.array(fc.tuple(fc.nat(), fc.boolean(), fc.boolean(), fc.constantFrom(0, -1, 2)), { maxLength: 4 }),
        links: fc.array(fc.tuple(fc.nat(), fc.nat(), fc.boolean()), { maxLength: 5 }),
        // Nodes put by hand, and Nodes put in front: a copy takes neither.
        places: fc.array(fc.nat(), { maxLength: 2 }),
        stacks: fc.array(fc.nat(), { maxLength: 2 }),
    })
    .map(({ steps, fills, icons, inks, links, places, stacks }) => {
        let depth = -1
        const id = (line: number) => `n${String(line).padStart(4, '0')}`
        const outline = steps.map(([step, words], line) => {
            depth = depth < 0 ? 0 : Math.max(0, Math.min(depth + 1, depth + step))
            return `${'  '.repeat(depth)}- ${words}${words === '' ? '' : ' '}^${id(line)}`.replace(/- \^/, '-  ^')
        })
        const count = outline.length
        const block: string[] = ['- {map: 1, layout: right}']
        const filled = new Set<number>()
        for (const [at, colour] of fills) {
            const line = at % count
            if (filled.has(line)) continue
            filled.add(line)
            block.push(`- {fill: ${id(line)}, v: 1, colour: "${colour}"}`)
        }
        const pictured = new Set<number>()
        for (const [at, name] of icons) {
            const line = at % count
            if (pictured.has(line)) continue
            pictured.add(line)
            block.push(`- {icon: ${id(line)}, v: 1, name: ${name}}`)
        }
        inks.forEach(([at, onNode, moved, z], n) => {
            const ink = `k${String(n).padStart(4, '0')}`
            block.push(`- {ink: ${ink}, v: 1, ${onNode ? `node: ${id(at % count)}, ` : ''}tool: pen, colour: red, width: 2.4, d: "0 0 ${10 + n} 20"}`)
            if (moved) block.push(`- {move: ${ink}, v: 1, dx: ${n}, dy: -3, scale: 1, turn: 0}`)
            if (z !== 0) block.push(`- {stack: ${ink}, v: 1, z: ${z}}`)
        })
        links.forEach(([a, b, pinned], n) => {
            const [from, to] = [a % count, b % count]
            if (from === to) return
            block.push(`- {link: e${String(n).padStart(4, '0')}, v: 1, from: ${id(from)}, to: ${id(to)}, label: join ${n}${pinned ? ', fromSide: top, fromAt: 0.25' : ''}}`)
        })
        for (const line of new Set(places.map((at) => at % count))) block.push(`- {place: ${id(line)}, v: 1, px: ${line * 10}, py: 5}`)
        for (const line of new Set(stacks.map((at) => at % count))) block.push(`- {stack: ${id(line)}, v: 1, z: 3}`)
        return { lines: [...outline, '', '```mindmap.map', ...block, '```'], count }
    })

const recordsOf = (lines: readonly string[]) => [...(readMapBlock(lines)?.records.values() ?? [])]
const count = (records: readonly MapRecord[], kind: MapRecord['kind']) => records.filter((record) => record.kind === kind).length
/** Every id a page holds: on its bullets, and of its records. */
const idsOf = (lines: readonly string[]) => new Set([...namedBullets([...lines]).keys(), ...recordsOf(lines).map((record) => record.id)])

/** The lines of the branches of `tops`: each top with every Node under it. */
function covered(lines: readonly string[], tops: readonly number[]): Set<number> {
    const out = new Set<number>()
    for (const top of tops) for (let line = top; line <= branchRange([...lines], top).end; line++) out.add(line)
    return out
}

/** What a copy of `tops` should take: how many colours, Pen Lines (with their moves and places in the stack) and Connectors. */
function expected(garden: Garden, tops: readonly number[]) {
    const within = covered(garden.lines, tops)
    const lineOf = (id: string) => Number(id.slice(1))
    const records = recordsOf(garden.lines)
    const inks = records.filter((record) => record.kind === 'ink' && record.node !== undefined && within.has(lineOf(record.node)))
    const inkIds = new Set(inks.map((ink) => ink.id))
    return {
        fill: records.filter((record) => record.kind === 'fill' && within.has(lineOf(record.id))).length,
        icon: records.filter((record) => record.kind === 'icon' && within.has(lineOf(record.id))).length,
        ink: inks.length,
        move: records.filter((record) => record.kind === 'move' && inkIds.has(record.id)).length,
        stack: records.filter((record) => record.kind === 'stack' && inkIds.has(record.id)).length,
        // A Connector with one end in the copy and one outside it is not counted: the copy leaves it behind.
        link: records.filter((record) => record.kind === 'link' && within.has(lineOf(record.from)) && within.has(lineOf(record.to))).length,
    }
}

/** What a page must still be after a paste or a duplicate: its block whole, every record naming a Node that is there, and no id on two bullets. */
function expectWhole(lines: readonly string[]): void {
    const block = readMapBlock(lines)
    expect(block?.damaged ?? []).toEqual([])
    const named = namedBullets([...lines])
    for (const [, holders] of named) expect(holders).toHaveLength(1)
    const inks = new Set(recordsOf(lines).flatMap((record) => (record.kind === 'ink' ? [record.id] : [])))
    for (const record of recordsOf(lines)) {
        if (record.kind === 'fill' || record.kind === 'icon' || record.kind === 'place') expect(named.has(record.id)).toBe(true)
        if (record.kind === 'ink' && record.node !== undefined) expect(named.has(record.node)).toBe(true)
        if (record.kind === 'link') expect(named.has(record.from) && named.has(record.to)).toBe(true)
        if (record.kind === 'move') expect(inks.has(record.id)).toBe(true)
        if (record.kind === 'stack') expect(inks.has(record.id) || named.has(record.id)).toBe(true)
    }
    // No two records share a key: each kind's ids are its own.
    const keys = recordsOf(lines).map((record) => `${record.kind}:${record.id}`)
    expect(new Set(keys).size).toBe(keys.length)
}

/**
 * What the Nodes on `copy` (lines of the page, in the copy's order) carry, each named by its place in
 * the copy and not by its id: a copy and what it was made from then read the same, whatever ids
 * they are under.
 */
function carriedBy(lines: readonly string[], copy: readonly number[]): string[] {
    const place = new Map<string, number>()
    for (const [id, holders] of namedBullets([...lines])) {
        const at = copy.indexOf(holders[0])
        if (at >= 0) place.set(id, at)
    }
    const all = recordsOf(lines)
    const moved = new Set(all.flatMap((record) => (record.kind === 'move' ? [record.id] : [])))
    const stacked = new Map(all.flatMap((record): [string, number][] => (record.kind === 'stack' ? [[record.id, record.z]] : [])))
    return all
        .flatMap((record): string[] => {
            if (record.kind === 'fill' && place.has(record.id)) return [`fill ${place.get(record.id)} ${record.colour}`]
            if (record.kind === 'icon' && place.has(record.id)) return [`icon ${place.get(record.id)} ${record.name}`]
            if (record.kind === 'ink' && record.node !== undefined && place.has(record.node)) return [`ink ${place.get(record.node)} ${record.d} ${moved.has(record.id)} ${stacked.get(record.id) ?? 0}`]
            if (record.kind === 'link' && place.has(record.from) && place.has(record.to)) return [`link ${place.get(record.from)} ${place.get(record.to)} ${record.label} ${record.fromSide} ${record.fromAt}`]
            return []
        })
        .sort()
}

describe('copy then paste on a Mind Map, over many pages', { timeout: 120_000 }, () => {
    it('gives each pasted Node the colour, the icon, the Pen Lines and the Connectors of the Node it was copied from', () => {
        fc.assert(
            fc.property(gardenArb, fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), fc.nat(), fc.boolean(), fc.nat(), (garden, picks, onto, onCanvas, seed) => {
                const tops = picks.map((pick) => pick % garden.count)
                const copied = copyNodes(garden.lines, tops)
                const outline = pastedOutline(copied.text)
                const taken = readCarried(copied.carried, outline)
                const step = onCanvas ? pasteOnCanvas(garden.lines, outline, { x: 10, y: 20 }, 56, taken, seeded(seed)) : pasteUnder(garden.lines, onto % garden.count, outline, taken, seeded(seed))
                const after = apply(garden.lines, step.changes)
                // The copy's lines in the page it was made from, and the pasted lines in the page after, in the same order.
                const from = [...covered(garden.lines, tops)].sort((a, b) => a - b)
                const pasted = step.made.flatMap((top) => [...covered(after, [top])].sort((a, b) => a - b))
                expect(pasted).toHaveLength(from.length)
                expect(carriedBy(after, pasted)).toEqual(carriedBy(garden.lines, from))
            }),
            params(300),
        )
    })

    it('keeps the count of colours, Pen Lines and inner Connectors, and leaves a Connector with an end outside behind', () => {
        fc.assert(
            fc.property(gardenArb, fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), fc.nat(), fc.boolean(), fc.nat(), (garden, picks, onto, onCanvas, seed) => {
                const tops = picks.map((pick) => pick % garden.count)
                const copied = copyNodes(garden.lines, tops)
                const outline = pastedOutline(copied.text)
                const taken = readCarried(copied.carried, outline)
                const want = expected(garden, tops)
                const before = recordsOf(garden.lines)
                const step = onCanvas ? pasteOnCanvas(garden.lines, outline, { x: 10, y: 20 }, 56, taken, seeded(seed)) : pasteUnder(garden.lines, onto % garden.count, outline, taken, seeded(seed))
                const after = apply(garden.lines, step.changes)
                const now = recordsOf(after)
                for (const kind of ['fill', 'icon', 'ink', 'move', 'link'] as const) expect(count(now, kind) - count(before, kind)).toBe(want[kind])
                // A Pen Line's place in the stack comes with it, and a Node's does not. No pasted Node has a place but the top ones put on the canvas.
                expect(count(now, 'stack') - count(before, 'stack')).toBe(want.stack)
                if (!onCanvas) expect(count(now, 'place')).toBe(count(before, 'place'))
                expectWhole(after)
                // Every record the page had is as it was.
                for (const record of before) expect(now).toContainEqual(record)
            }),
            params(300),
        )
    })

    it('gives no pasted Node or record an id of the page it was copied from, and the clipboard carries none', () => {
        fc.assert(
            fc.property(gardenArb, fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), fc.nat(), fc.nat(), (garden, picks, onto, seed) => {
                const tops = picks.map((pick) => pick % garden.count)
                const copied = copyNodes(garden.lines, tops)
                // The map's own settings record is named `map` on every page, and is no Node's or line's id.
                const source = new Set([...idsOf(garden.lines)].filter((id) => id !== 'map'))
                for (const id of source) expect(copied.carried.includes(id)).toBe(false)
                const outline = pastedOutline(copied.text)
                // Pasted onto another page: nothing there carries an id of the first.
                const other = ['- Pond ^p0000', '  - Frogs']
                const step = pasteUnder(other, onto % 2, outline, readCarried(copied.carried, outline), seeded(seed))
                const after = apply(other, step.changes)
                for (const id of idsOf(after)) if (id !== 'p0000') expect(source.has(id)).toBe(false)
                expectWhole(after)
            }),
            params(200),
        )
    })

    it('pasted twice gives two sets of ids, and twice the count', () => {
        fc.assert(
            fc.property(gardenArb, fc.nat(), fc.nat(), fc.nat(), (garden, pick, onto, seed) => {
                const tops = [pick % garden.count]
                const copied = copyNodes(garden.lines, tops)
                const outline = pastedOutline(copied.text)
                const taken = readCarried(copied.carried, outline)
                const want = expected(garden, tops)
                const random = seeded(seed)
                const first = pasteUnder(garden.lines, onto % garden.count, outline, taken, random)
                const once = apply(garden.lines, first.changes)
                // The second lands under the first one's top Node, wherever the first paste left it.
                const twice = apply(once, pasteUnder(once, first.made[0], outline, taken, random).changes)
                for (const kind of ['fill', 'icon', 'ink', 'link'] as const) expect(count(recordsOf(twice), kind) - count(recordsOf(garden.lines), kind)).toBe(2 * want[kind])
                expectWhole(twice)
            }),
            params(200),
        )
    })

    it('a duplicate takes the same as a copy pasted', () => {
        fc.assert(
            fc.property(gardenArb, fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), fc.nat(), (garden, picks, seed) => {
                const tops = picks.map((pick) => pick % garden.count)
                const want = expected(garden, tops)
                const before = recordsOf(garden.lines)
                const step = duplicateNodes(garden.lines, tops, () => null, seeded(seed))
                const after = apply(garden.lines, step.changes)
                const now = recordsOf(after)
                for (const kind of ['fill', 'icon', 'ink', 'move', 'stack', 'link'] as const) expect(count(now, kind) - count(before, kind)).toBe(want[kind])
                expectWhole(after)
                for (const record of before) expect(now).toContainEqual(record)
            }),
            params(200),
        )
    })
})

/** A number as some other program might write it on a clipboard: ordinary, huge, tiny, or no number. */
const wildNumber = fc.oneof(fc.double({ noNaN: false }), fc.constantFrom(0, 0.5, 1, 2.4, 40, -40, 1e7, 1.8e306, -1.8e306, 5000, -1)).map((n) => (Number.isNaN(n) ? '.nan' : n === Infinity ? '.inf' : n === -Infinity ? '-.inf' : String(n)))
/** A word or a phrase as some other program might write it. */
const wildString = fc.oneof(fc.string({ maxLength: 30 }), fc.constantFrom('#dc2626', 'red', 'url(https://example.com/paint.svg#a)', 'var(--x)', 'database', 'x'.repeat(CARRIED_LIMITS.label + 1), 'c0000', 'c0001')).map((text) => JSON.stringify(text))
const wildList = fc.array(wildNumber, { maxLength: 8 }).map((numbers) => JSON.stringify(numbers.join(' ')))

/** A record's line as a clipboard might bring it: the right fields with any values, a field too many, or no record at all. */
const wildRecord = fc.oneof(
    fc.tuple(wildString, wildNumber, wildList, fc.option(wildList), fc.constantFrom('c0000', 'c0001')).map(([colour, width, d, p, node]) => `- {ink: r0000, v: 1, node: ${node}, tool: pen, colour: ${colour}, width: ${width}, d: ${d}${p === null ? '' : `, p: ${p}`}, more: 1}`),
    fc.tuple(wildNumber, wildNumber, wildNumber, wildNumber).map(([dx, dy, scale, turn]) => `- {move: r0000, v: 1, dx: ${dx}, dy: ${dy}, scale: ${scale}, turn: ${turn}}`),
    fc.tuple(wildString, wildNumber, wildNumber, fc.nat(3)).map(([label, bend, at, n]) => `- {link: r000${n + 1}, v: 1, from: c0000, to: c0001, label: ${label}, bend: ${bend}, fromSide: top, fromAt: ${at}}`),
    wildString.map((colour) => `- {fill: c0000, v: 1, colour: ${colour}}`),
    wildString.map((name) => `- {icon: c0001, v: 1, name: ${name}}`),
    wildNumber.map((z) => `- {stack: r0000, v: 1, z: ${z}}`),
    fc.string({ maxLength: 40 }).filter((text) => !text.includes('\n') && !text.includes('`')),
)

describe('what a clipboard brings beside the text, whatever it holds', { timeout: 120_000 }, () => {
    const PAGE = ['- Garden', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 400, py: 40}', '```']
    const outline = ['- Beans', '  - Runner']
    const numbersOf = (text: string) => (text.trim() === '' ? [] : text.trim().split(/\s+/).map(Number))

    it('writes only records that read, with every number, colour and label within bounds', () => {
        fc.assert(
            fc.property(fc.array(wildRecord, { maxLength: 12 }), fc.nat(), (wild, seed) => {
                const carried = ['- Beans ^c0000', '  - Runner ^c0001', '', '```mindmap.map', ...wild, '```'].join('\n')
                const taken = readCarried(carried, outline)
                const after = apply(PAGE, pasteUnder(PAGE, 0, outline, taken, seeded(seed)).changes)
                const block = readMapBlock(after)!
                // Every line the paste wrote reads, and reads as it would be written again.
                expect(block.damaged).toEqual([])
                for (const record of block.records.values()) {
                    expect(formatRecord(parseRecord(formatRecord(record))!)).toBe(formatRecord(record))
                    if (record.kind === 'ink') {
                        expect(inkColour(record.colour)).toBe(true)
                        expect(record.width > 0 && record.width <= CARRIED_LIMITS.width).toBe(true)
                        const d = numbersOf(record.d)
                        expect(d.length >= 2 && d.length % 2 === 0).toBe(true)
                        expect(d.every((n) => Math.abs(n) <= CARRIED_LIMITS.reach)).toBe(true)
                        expect(numbersOf(record.p ?? '').every((n) => n >= 0 && n <= 1)).toBe(true)
                    }
                    if (record.kind === 'move') expect([record.dx, record.dy].every((n) => Math.abs(n) <= CARRIED_LIMITS.reach) && record.scale > 0 && record.scale <= CARRIED_LIMITS.scale).toBe(true)
                    if (record.kind === 'link') {
                        expect((record.label ?? '').length).toBeLessThanOrEqual(CARRIED_LIMITS.label)
                        expect(Math.abs(record.bend ?? 0)).toBeLessThanOrEqual(CARRIED_LIMITS.reach)
                    }
                    if (record.kind === 'fill') expect(record.colour).toMatch(/^#[0-9a-f]{6}$/)
                }
                // The page's own records stand as they were.
                expect(block.records.get('place:s2222')).toMatchObject({ px: 400, py: 40 })
                expect(block.records.get('map:map')).toMatchObject({ layout: 'right' })
            }),
            params(1500),
        )
    })
})
