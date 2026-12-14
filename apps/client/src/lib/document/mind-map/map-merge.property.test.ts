/**
 * Two devices editing one [[Mind Map]] at once, joined through Yjs as synced graphs are: the
 * property suite phase 0 of the Mind Maps plan asks for before any interface (ADR 0238). Each device
 * writes, rewrites and removes [[Mind Map Block]] records as whole lines, names bullets with written
 * ids, types inside bullets (right after an id too), and moves branches as block drag does. Updates
 * travel when the test delivers them, so edits are concurrent. After everything arrives:
 *
 * - both devices hold the same text;
 * - every line of the block still reads as a record: whole-line writes never interleave;
 * - every record that names a Node is drawn on the bullet it was written for, or on none ("Not on
 *   the map"), never on another bullet.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { type BranchSlot, moveBranchTo } from '../branch-move'
import { isBulletLine } from '../outliner'
import { branchMoveChanges } from '../view/branch-move-changes'
import { findMapBlocks, type LinesEdit, parseRecord, readMapBlock, recordKey, removeRecord, writeRecord } from './map-block'
import { isMindMapText } from './map-picture'
import { markChanges, placeNode, recordsChanges, removeRecords, unmarkChanges } from './map-records'
import { namedBullets, nodeLine } from './named-nodes'
import { strandedIdChanges } from './stranded-ids'
import { WRITTEN_ID, withWrittenId, writtenIdOf, writtenIdsOf } from './written-id'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

/** One device: a Y.Doc whose text is the page. */
class Device {
    readonly doc = new Y.Doc()
    readonly text = this.doc.getText('page')
    private sent = 0
    private readonly updates: Uint8Array[] = []

    constructor(clientID: number) {
        this.doc.clientID = clientID
        this.doc.on('update', (update: Uint8Array, origin: unknown) => {
            if (origin !== 'remote') this.updates.push(update)
        })
    }

    lines(): string[] {
        return this.text.toString().split('\n')
    }

    /** Line edits as whole-line changes: each replaces lines from a line's start to the next line's start. */
    applyLines(edits: readonly LinesEdit[]): void {
        const lines = this.lines()
        this.doc.transact(() => {
            for (const edit of [...edits].sort((a, b) => b.at - a.at)) {
                const starts = offsets(lines)
                if (edit.at >= lines.length) {
                    // At the end: a line break then the new lines, after the last line.
                    this.text.insert(this.text.length, edit.insert.map((line) => '\n' + line).join(''))
                    continue
                }
                const from = starts[edit.at]
                const to = edit.at + edit.count < lines.length ? starts[edit.at + edit.count] : this.text.length
                const tail = edit.at + edit.count < lines.length ? '\n' : ''
                if (to > from) this.text.delete(from, to - from)
                const insert = edit.insert.join('\n')
                if (edit.insert.length > 0) this.text.insert(from, insert + tail)
                else if (tail === '' && from > 0) this.text.delete(from - 1, 1)
            }
        })
    }

    insertAt(offset: number, text: string): void {
        this.text.insert(offset, text)
    }

    applyChanges(changes: readonly { from: number; to: number; insert: string }[]): void {
        this.doc.transact(() => {
            for (const change of [...changes].sort((a, b) => b.from - a.from)) {
                if (change.to > change.from) this.text.delete(change.from, change.to - change.from)
                if (change.insert) this.text.insert(change.from, change.insert)
            }
        })
    }

    deliverTo(other: Device): void {
        for (const update of this.updates.slice(this.sent)) Y.applyUpdate(other.doc, update, 'remote')
        this.sent = this.updates.length
    }
}

function offsets(lines: readonly string[]): number[] {
    const starts: number[] = []
    let at = 0
    for (const line of lines) {
        starts.push(at)
        at += line.length + 1
    }
    return starts
}

/** Each bullet starts with a token no edit types into, which says which bullet it is, whatever else changes. */
const tokenOf = (line: string) => /^\s*- (n\d+)/.exec(line)?.[1] ?? null

type Step =
    | { kind: 'name'; device: 0 | 1; pick: number; id: number }
    | { kind: 'place'; device: 0 | 1; pick: number; x: number }
    | { kind: 'link'; device: 0 | 1; a: number; b: number }
    | { kind: 'remove'; device: 0 | 1; pick: number }
    | { kind: 'type'; device: 0 | 1; pick: number; at: number; chars: string }
    | { kind: 'move'; device: 0 | 1; root: number; target: number; slot: 'before' | 'after' | 'firstChildOf' | 'lastChildOf' }
    | { kind: 'sync'; from: 0 | 1 }

const device = fc.constantFrom(0 as const, 1 as const)
const stepArb: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('name' as const), device, pick: fc.nat(), id: fc.nat() }),
    fc.record({ kind: fc.constant('place' as const), device, pick: fc.nat(), x: fc.integer({ min: -500, max: 500 }) }),
    fc.record({ kind: fc.constant('link' as const), device, a: fc.nat(), b: fc.nat() }),
    fc.record({ kind: fc.constant('remove' as const), device, pick: fc.nat() }),
    fc.record({ kind: fc.constant('type' as const), device, pick: fc.nat(), at: fc.nat(), chars: fc.constantFrom('z', ' ', 'ab', 'x1', '^', '9') }),
    fc.record({ kind: fc.constant('move' as const), device, root: fc.nat(), target: fc.nat(), slot: fc.constantFrom('before' as const, 'after' as const, 'firstChildOf' as const, 'lastChildOf' as const) }),
    fc.record({ kind: fc.constant('sync' as const), from: device }),
)

/** A page of bullets nested at most one level under the one before, each with its own token. */
const pageArb = fc.array(fc.constantFrom(-1, 0, 1, 1), { minLength: 3, maxLength: 10 }).map((steps) => {
    let depth = -1
    return steps.map((step, k) => {
        depth = depth < 0 ? 0 : Math.max(0, Math.min(depth + 1, depth + step))
        return `${'  '.repeat(depth)}- n${k} item`
    })
})

/** Ids made from step numbers, so the two devices never pick the same one by chance. */
const idFor = (device: number, n: number) => `${device === 0 ? 'a' : 'b'}${String(n % 10000).padStart(4, '0')}`

describe('a Mind Map edited on two devices at once', { timeout: 120_000 }, () => {
    it('converges, keeps every record readable, and draws a record on its own Node or none', () => {
        fc.assert(
            fc.property(pageArb, fc.array(stepArb, { minLength: 1, maxLength: 24 }), (page, steps) => {
                const devices = [new Device(1), new Device(2)] as const
                // A map with records ends with its block, so its outline never ends the page: a line
                // rewritten whole at the very end and a move written there would meet in an order Yjs
                // chooses (the same edge as Alt+Up's, outline-folds.property.test.ts).
                devices[0].text.insert(0, [...page, '', '```mindmap.map', '- {map: 1, layout: right}', '```'].join('\n'))
                devices[0].deliverTo(devices[1])
                /** The token each id was written onto: the bullet a record naming it is for. */
                const writtenFor = new Map<string, string>()
                let counter = 0
                for (const step of steps) {
                    if (step.kind === 'sync') {
                        devices[step.from].deliverTo(devices[1 - step.from])
                        continue
                    }
                    const self = devices[step.device]
                    const lines = self.lines()
                    const bullets = lines.flatMap((line, i) => (isBulletLine(line) && tokenOf(line) && i < (readMapBlock(lines)?.start ?? lines.length) ? [i] : []))
                    const named = [...namedBullets(lines).keys()]
                    if (step.kind === 'name' && bullets.length) {
                        const at = bullets[step.pick % bullets.length]
                        if (writtenIdOf(lines[at])) continue
                        const id = idFor(step.device, counter++)
                        writtenFor.set(id, tokenOf(lines[at])!)
                        self.applyLines([{ at, count: 1, insert: [withWrittenId(lines[at], id)] }])
                    } else if (step.kind === 'place' && named.length) {
                        self.applyLines(writeRecord(lines, { kind: 'place', id: named[step.pick % named.length], v: 0, px: step.x, py: 0 }).edits)
                    } else if (step.kind === 'link' && named.length) {
                        const [from, to] = [named[step.a % named.length], named[step.b % named.length]]
                        self.applyLines(writeRecord(lines, { kind: 'link', id: `l${from}`, v: 0, from, to }).edits)
                    } else if (step.kind === 'remove') {
                        const keys = [...(readMapBlock(lines)?.records.keys() ?? [])]
                        if (keys.length) self.applyLines(removeRecord(lines, keys[step.pick % keys.length]))
                    } else if (step.kind === 'type' && bullets.length) {
                        // Anywhere after the bullet's token: in its words, or right after its id.
                        const at = bullets[step.pick % bullets.length]
                        const line = lines[at]
                        const tokenEnd = line.indexOf(tokenOf(line)!) + tokenOf(line)!.length
                        const column = tokenEnd + (step.at % (line.length - tokenEnd + 1))
                        self.insertAt(offsets(lines)[at] + column, step.chars)
                    } else if (step.kind === 'move' && bullets.length) {
                        const slot = { [step.slot]: bullets[step.target % bullets.length] } as BranchSlot
                        const move = moveBranchTo(lines, bullets[step.root % bullets.length], slot)
                        // A move that would take the block into a branch is not one a drag offers.
                        if (move && !move.lines.slice(0, readMapBlock(move.lines)?.start ?? move.lines.length).some((l) => l.startsWith('```'))) {
                            self.applyChanges(branchMoveChanges(lines, move).changes)
                        }
                    }
                }
                devices[0].deliverTo(devices[1])
                devices[1].deliverTo(devices[0])
                const text = devices[0].text.toString()
                const info = `steps ${JSON.stringify(steps)}\npage:\n${text}`
                expect(devices[1].text.toString(), info).toBe(text)
                const lines = text.split('\n')
                const block = readMapBlock(lines)
                if (!block) return
                expect(block.damaged, info).toEqual([])
                const named = namedBullets(lines)
                for (const record of block.records.values()) {
                    const refs = record.kind === 'place' ? [record.id] : record.kind === 'link' ? [record.from, record.to] : []
                    for (const ref of refs) {
                        const at = nodeLine(named, ref)
                        if (at === null) continue
                        expect(tokenOf(lines[at]), `${recordKey(record)} names ${ref}: ${info}`).toBe(writtenFor.get(ref))
                    }
                }
            }),
            fuzz(400),
        )
    })
})

type FirstStep = { kind: 'place'; device: 0 | 1; pick: number; x: number } | { kind: 'remove'; device: 0 | 1; pick: number } | { kind: 'sync'; from: 0 | 1 }

const firstStepArb: fc.Arbitrary<FirstStep> = fc.oneof(
    { arbitrary: fc.record({ kind: fc.constant('place' as const), device, pick: fc.nat(), x: fc.integer({ min: -500, max: 500 }) }), weight: 4 },
    { arbitrary: fc.record({ kind: fc.constant('remove' as const), device, pick: fc.nat() }), weight: 1 },
    { arbitrary: fc.record({ kind: fc.constant('sync' as const), from: device }), weight: 2 },
)

describe('two devices that each write a page’s first record while apart', { timeout: 120_000 }, () => {
    const IDS = ['a0001', 'a0002', 'a0003', 'a0004']

    it('leave blocks that read as one and are joined by the next write, with no record outside a block', () => {
        fc.assert(
            fc.property(fc.array(firstStepArb, { minLength: 2, maxLength: 20 }), fc.boolean(), (steps, endsWithBreak) => {
                const devices = [new Device(1), new Device(2)] as const
                // A page with named bullets and no block: the first record either device writes makes one.
                devices[0].text.insert(0, IDS.map((id, n) => `- n${n} item ^${id}`).join('\n') + (endsWithBreak ? '\n' : ''))
                devices[0].deliverTo(devices[1])
                for (const step of steps) {
                    if (step.kind === 'sync') {
                        devices[step.from].deliverTo(devices[1 - step.from])
                        continue
                    }
                    const self = devices[step.device]
                    const lines = self.lines()
                    if (step.kind === 'place') self.applyChanges(recordsChanges(lines, { write: [{ kind: 'place', id: IDS[step.pick % IDS.length], v: 0, px: step.x, py: 0 }] }))
                    else {
                        const keys = [...(readMapBlock(lines)?.records.keys() ?? [])].filter((key) => key !== 'map:map')
                        if (keys.length) self.applyChanges(removeRecords(lines, [keys[step.pick % keys.length]]))
                    }
                }
                devices[0].deliverTo(devices[1])
                devices[1].deliverTo(devices[0])
                const text = devices[0].text.toString()
                const info = `steps ${JSON.stringify(steps)}\npage:\n${text}`
                expect(devices[1].text.toString(), info).toBe(text)
                const lines = text.split('\n')
                const block = readMapBlock(lines)
                // No line that reads as a record is outside a block: none was left behind as a bullet of the outline.
                const inside = (line: number) => findMapBlocks(lines).some((each) => line > each.start && line < each.end)
                expect(lines.flatMap((line, i) => (parseRecord(line) && !inside(i) ? [line] : [])), info).toEqual([])
                expect(block?.damaged ?? [], info).toEqual([])
                if (!block) return
                // Every record written into any block of the page is read, whichever block it is in.
                const writtenKeys = lines.flatMap((line, i) => (inside(i) && parseRecord(line) ? [recordKey(parseRecord(line)!)] : []))
                for (const key of writtenKeys) expect(block.records.has(key), `${key} is read: ${info}`).toBe(true)
                // One more write, on one device: the blocks are one, and every record still reads as it did.
                const before = new Map(block.records)
                devices[0].applyChanges(recordsChanges(lines, { write: [{ kind: 'place', id: 'zzzzz', v: 0, px: 1, py: 1 }] }))
                devices[0].deliverTo(devices[1])
                const joined = readMapBlock(devices[1].lines())!
                expect(joined.others, info).toEqual([])
                expect(joined.damaged, info).toEqual([])
                for (const [key, record] of before) expect(joined.records.get(key), `${key}: ${info}`).toEqual(record)
            }),
            fuzz(400),
        )
    })
})

type MarkStep = { kind: 'write'; device: 0 | 1; pick: number; x: number } | { kind: 'sync'; from: 0 | 1 }

const markStepArb: fc.Arbitrary<MarkStep> = fc.oneof(
    { arbitrary: fc.record({ kind: fc.constant('write' as const), device, pick: fc.nat(), x: fc.integer({ min: -500, max: 500 }) }), weight: 3 },
    { arbitrary: fc.record({ kind: fc.constant('sync' as const), from: device }), weight: 2 },
)

describe('two devices that each mark a page as a Mind Map while apart', { timeout: 120_000 }, () => {
    const IDS = ['a0001', 'a0002', 'a0003']
    const BULLETS = IDS.map((id, n) => `- n${n} item ^${id}`)
    /** A change of the map as every one is written: the mark, where the page lacks it, and a record. */
    const write = (self: Device, pick: number, x: number) => {
        const lines = self.lines()
        self.applyChanges([...markChanges(lines).changes, ...recordsChanges(lines, { write: [{ kind: 'place', id: IDS[pick % IDS.length], v: 0, px: x, py: 0 }] })])
    }
    const marks = (text: string) => text.split('\n').filter((line) => line === 'mindmap: true').length

    it('are left with one mark by the next change of the map, on a page with a block of its own or with none', () => {
        fc.assert(
            fc.property(fc.array(markStepArb, { minLength: 2, maxLength: 12 }), fc.constantFrom<string[]>([], ['---', 'tags: [beans]', '---'], ['---', 'title: "Garden"', 'tags:', '- beans', '---']), fc.boolean(), (steps, block, bothHeal) => {
                const devices = [new Device(1), new Device(2)] as const
                devices[0].text.insert(0, [...block, ...BULLETS, ''].join('\n'))
                devices[0].deliverTo(devices[1])
                for (const step of steps) {
                    if (step.kind === 'sync') devices[step.from].deliverTo(devices[1 - step.from])
                    else write(devices[step.device], step.pick, step.x)
                }
                devices[0].deliverTo(devices[1])
                devices[1].deliverTo(devices[0])
                const merged = devices[0].text.toString()
                const info = `steps ${JSON.stringify(steps)}\npage:\n${merged}`
                expect(devices[1].text.toString(), info).toBe(merged)
                if (marks(merged) === 0) return
                // One more change, on one device that holds everything or on both at once: one mark, in the page's one block.
                write(devices[0], 0, 7)
                if (bothHeal) write(devices[1], 1, 9)
                devices[0].deliverTo(devices[1])
                devices[1].deliverTo(devices[0])
                const text = devices[0].text.toString()
                const after = `${info}\nafter:\n${text}`
                expect(devices[1].text.toString(), after).toBe(text)
                expect(marks(text), after).toBe(1)
                expect(isMindMapText(text), after).toBe(true)
                // Every line the page had is still there, in order, and the outline starts right under the block.
                const lines = text.split('\n')
                const top = lines.indexOf(BULLETS[0])
                expect(lines.slice(top, top + BULLETS.length), after).toEqual(BULLETS)
                expect(lines.slice(0, top).filter((line) => line !== 'mindmap: true'), after).toEqual(block.length > 0 ? block : ['---', '---'])
                expect(readMapBlock(lines)?.damaged ?? [], after).toEqual([])
                // Remove as mind map then leaves no mark.
                devices[0].applyChanges(unmarkChanges(devices[0].lines()))
                expect(marks(devices[0].text.toString()), after).toBe(0)
            }),
            fuzz(300),
        )
    })
})

type TypeStep = { kind: 'name'; x: number } | { kind: 'type'; chars: string } | { kind: 'sync'; from: 0 | 1 }

const typeStepArb: fc.Arbitrary<TypeStep> = fc.oneof(
    { arbitrary: fc.record({ kind: fc.constant('name' as const), x: fc.integer({ min: -500, max: 500 }) }), weight: 2 },
    { arbitrary: fc.record({ kind: fc.constant('type' as const), chars: fc.constantFrom('z', ' and b', 'ab', 'x1', ',', '9') }), weight: 5 },
    { arbitrary: fc.record({ kind: fc.constant('sync' as const), from: device }), weight: 2 },
)

describe('one device types at the end of a Node while the other names it', { timeout: 120_000 }, () => {
    const START = ['---', 'mindmap: true', '---', '- n0 Garden', '  - n1 Peas', '  - n2 Beans ^b0001', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b0001, v: 1, px: 1, py: 2}', '```', '']
    const peasOf = (lines: readonly string[]) => lines.findIndex((line) => tokenOf(line) === 'n1')
    /** A change of the map as the page writes every one: a stranded id put right first, then the change itself. */
    const write = (self: Device, make: (lines: string[]) => { from: number; to: number; insert: string }[]) => {
        self.applyChanges(strandedIdChanges(self.lines()))
        self.applyChanges(make(self.lines()))
    }
    const place = (x: number) => (lines: string[]) => [...markChanges(lines).changes, ...recordsChanges(lines, { write: [{ kind: 'place', id: 'b0001', v: 0, px: x, py: 0 }] })]

    it('leaves the words typed before the id, at the end of the line, after the next change or two of the map', () => {
        fc.assert(
            fc.property(fc.array(typeStepArb, { minLength: 2, maxLength: 14 }), fc.boolean(), (steps, bothMend) => {
                const devices = [new Device(1), new Device(2)] as const
                devices[0].text.insert(0, START.join('\n'))
                devices[0].deliverTo(devices[1])
                let typed = ''
                let names = 0
                for (const step of steps) {
                    if (step.kind === 'sync') devices[step.from].deliverTo(devices[1 - step.from])
                    else if (step.kind === 'name') {
                        // The first device puts Peas by hand: its line gets an id at its end, where it has none.
                        const lines = devices[0].lines()
                        let n = names++
                        devices[0].applyChanges(placeNode(lines, peasOf(lines), { x: step.x, y: 0 }, () => ((n++ * 7 + 3) % 36) / 36).changes)
                    } else {
                        // The second device types at the end of the words: before an id it can see, as its editor keeps the caret.
                        const lines = devices[1].lines()
                        const at = peasOf(lines)
                        const run = WRITTEN_ID.exec(lines[at])
                        devices[1].insertAt(offsets(lines)[at] + (run ? run.index : lines[at].length), step.chars)
                        typed += step.chars
                    }
                }
                devices[0].deliverTo(devices[1])
                devices[1].deliverTo(devices[0])
                const merged = devices[0].text.toString()
                const info = `steps ${JSON.stringify(steps)}\npage:\n${merged}`
                expect(devices[1].text.toString(), info).toBe(merged)
                // The next change of the map, on one device or on both at once, and one more after the two have met.
                write(devices[0], place(7))
                if (bothMend) write(devices[1], place(9))
                devices[0].deliverTo(devices[1])
                devices[1].deliverTo(devices[0])
                write(devices[1], place(11))
                devices[1].deliverTo(devices[0])
                const text = devices[0].text.toString()
                const after = `${info}\nafter:\n${text}`
                expect(devices[1].text.toString(), after).toBe(text)
                const lines = text.split('\n')
                const peas = lines[peasOf(lines)]
                // Every letter typed is in the Node's words, in order, and nothing of an id is among them.
                expect(peas.replace(WRITTEN_ID, ''), after).toBe(`  - n1 Peas${typed}`)
                const ids = writtenIdsOf(peas)
                expect(new Set(ids).size, after).toBe(ids.length)
                // Every record names a Node: the place written for Peas is on Peas.
                const named = namedBullets(lines)
                const block = readMapBlock(lines)!
                expect(block.damaged, after).toEqual([])
                for (const record of block.records.values()) if (record.kind === 'place') expect(nodeLine(named, record.id), `${record.id}: ${after}`).not.toBeNull()
                expect(ids.length > 0, after).toBe(names > 0)
                expect(strandedIdChanges(lines), after).toEqual([])
            }),
            fuzz(400),
        )
    })
})
