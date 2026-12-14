import { describe, expect, it } from 'vitest'

import type { TextChange } from '../types'
import { type MapRecord, readMapBlock } from './map-block'
import { CARRIED_LIMITS, rememberCarried } from './map-carried'
import { carriedFor, copyNodes, duplicateNodes, pastedOutline, pasteOnCanvas, pasteUnder, readCarried } from './map-clipboard'
import { namedBullets } from './named-nodes'

function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

const seeded = (seed: number) => () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
}

/**
 * Garden, with Beans (sky) over Runner, Peas (red) and Shed. Runner has a Pen Line drawn on it, moved
 * and sent behind. A second Pen Line is the canvas's. Beans is joined to Runner by a Connector with
 * every choice made, and to Peas by a plain one. Beans stands in front, and Shed is put by hand.
 */
const PAGE = [
    '---',
    'mindmap: true',
    '---',
    '- Garden ^g1111',
    '  - Beans ^b2n6d',
    '    - Runner ^r3333',
    '  - Peas ^p4444',
    '- Shed ^s2222',
    '',
    '```mindmap.map',
    '- {map: 1, layout: right}',
    '- {place: s2222, v: 1, px: 400, py: 40}',
    '- {fill: b2n6d, v: 1, colour: "#7dd3fc"}',
    '- {fill: p4444, v: 1, colour: "#fca5a5"}',
    '- {ink: k1aaa, v: 1, node: r3333, tool: pen, colour: red, width: 2.4, d: "0 30 60 30"}',
    '- {move: k1aaa, v: 1, dx: 4, dy: -2, scale: 1, turn: 0}',
    '- {stack: k1aaa, v: 1, z: -1}',
    '- {ink: k2bbb, v: 1, tool: pen, colour: blue, width: 2.4, d: "0 0 9 9"}',
    '- {link: e1ccc, v: 1, from: b2n6d, to: r3333, label: feeds, line: solid, ends: both, path: curved, bend: 22, fromSide: top, fromAt: 0.25, toSide: left}',
    '- {link: e2ddd, v: 1, from: b2n6d, to: p4444}',
    '- {stack: b2n6d, v: 1, z: 3}',
    '```',
]
const BEANS = 4
const PEAS = 6
const SHED = 7
const SOURCE_IDS = ['g1111', 'b2n6d', 'r3333', 'p4444', 's2222', 'k1aaa', 'k2bbb', 'e1ccc', 'e2ddd']

const records = (lines: readonly string[]) => [...readMapBlock(lines)!.records.values()]
const ofKind = <K extends MapRecord['kind']>(lines: readonly string[], kind: K) => records(lines).filter((record): record is Extract<MapRecord, { kind: K }> => record.kind === kind)
/** The written id of the bullet on `line`. */
const idOn = (lines: readonly string[], line: number) => / \^([a-z0-9]{5})$/.exec(lines[line])![1]

describe('what a copy of Nodes takes with it', () => {
    it('is each Node’s colour, the Pen Lines on them and the Connectors between them, and its text is the plain outline', () => {
        const copied = copyNodes(PAGE, [BEANS])
        expect(copied.text).toBe('- Beans\n  - Runner')
        const carried = readMapBlock(copied.carried.split('\n'))!
        const kinds = [...carried.records.values()].map((record) => record.kind).sort()
        // Beans's colour, Runner's line with its move and its place in the stack, and the Connector between the two.
        expect(kinds).toEqual(['fill', 'ink', 'link', 'move', 'stack'])
        expect(carried.damaged).toEqual([])
    })

    it('never carries an id of the page it was made from', () => {
        const copied = copyNodes(PAGE, [BEANS, PEAS, SHED])
        for (const id of SOURCE_IDS) expect(copied.carried).not.toContain(id)
        for (const id of SOURCE_IDS) expect(copied.text).not.toContain(id)
    })

    it('is nothing for Nodes that have only a place, a place in the stack or a line of the canvas’s', () => {
        expect(copyNodes(PAGE, [SHED])).toEqual({ text: '- Shed', carried: '' })
        expect(copyNodes(PAGE, [])).toEqual({ text: '', carried: '' })
    })

    it('leaves out a Connector with an end outside the copy', () => {
        const peas = copyNodes(PAGE, [PEAS])
        expect([...readMapBlock(peas.carried.split('\n'))!.records.values()].map((record) => record.kind)).toEqual(['fill'])
        // Beans and Peas copied together take the Connector between them too.
        const both = copyNodes(PAGE, [BEANS, PEAS])
        expect([...readMapBlock(both.carried.split('\n'))!.records.values()].filter((record) => record.kind === 'link')).toHaveLength(2)
    })
})

describe('a copy pasted on a map', () => {
    const copied = copyNodes(PAGE, [BEANS])
    const outline = pastedOutline(copied.text)

    it('under a Node gives the pasted Nodes ids of their own and writes what was carried under them', () => {
        const step = pasteUnder(PAGE, SHED, outline, readCarried(copied.carried, outline), seeded(3))
        const after = apply(PAGE, step.changes)
        expect(step.made).toEqual([8])
        expect(after[8]).toMatch(/^ {2}- Beans \^[a-z0-9]{5}$/)
        expect(after[9]).toMatch(/^ {4}- Runner \^[a-z0-9]{5}$/)
        const [beans, runner] = [idOn(after, 8), idOn(after, 9)]
        const block = readMapBlock(after)!
        expect(block.damaged).toEqual([])
        expect(block.records.get(`fill:${beans}`)).toMatchObject({ colour: '#7dd3fc' })
        const line = ofKind(after, 'ink').find((ink) => ink.node === runner)!
        expect(line).toMatchObject({ tool: 'pen', colour: 'red', width: 2.4, d: '0 30 60 30' })
        expect(block.records.get(`move:${line.id}`)).toMatchObject({ dx: 4, dy: -2, scale: 1, turn: 0 })
        expect(block.records.get(`stack:${line.id}`)).toMatchObject({ z: -1 })
        const link = ofKind(after, 'link').find((each) => each.from === beans)!
        expect(link).toMatchObject({ to: runner, label: 'feeds', line: 'solid', ends: 'both', path: 'curved', bend: 22, fromSide: 'top', fromAt: 0.25, toSide: 'left' })
        // No hand-set place and no place in the stack for the pasted Nodes: the map lays them out.
        expect(block.records.has(`place:${beans}`)).toBe(false)
        expect(block.records.has(`stack:${beans}`)).toBe(false)
        // Nothing of the Nodes copied from is changed, and no id is on two bullets.
        for (const record of records(PAGE)) expect(block.records.get(`${record.kind}:${record.id}`)).toEqual(record)
        for (const [, holders] of namedBullets(after)) expect(holders).toHaveLength(1)
        for (const id of [beans, runner, line.id, link.id]) expect(SOURCE_IDS).not.toContain(id)
    })

    it('twice gives two sets of ids', () => {
        const once = apply(PAGE, pasteUnder(PAGE, SHED, outline, readCarried(copied.carried, outline), seeded(3)).changes)
        const twice = apply(once, pasteUnder(once, SHED, outline, readCarried(copied.carried, outline), seeded(3)).changes)
        expect(ofKind(twice, 'fill')).toHaveLength(4)
        expect(ofKind(twice, 'ink')).toHaveLength(4)
        expect(ofKind(twice, 'link')).toHaveLength(4)
        expect(new Set(records(twice).map((record) => `${record.kind}:${record.id}`)).size).toBe(records(twice).length)
        for (const [, holders] of namedBullets(twice)) expect(holders).toHaveLength(1)
        expect(readMapBlock(twice)!.damaged).toEqual([])
    })

    it('on the canvas names a top Node once, for its place and its colour', () => {
        const step = pasteOnCanvas(PAGE, outline, { x: 100, y: 200 }, 56, readCarried(copied.carried, outline), seeded(5))
        const after = apply(PAGE, step.changes)
        const beans = idOn(after, step.made[0])
        expect(after[step.made[0]]).toBe(`- Beans ^${beans}`)
        const block = readMapBlock(after)!
        expect(block.records.get(`place:${beans}`)).toMatchObject({ px: 100, py: 200 })
        expect(block.records.get(`fill:${beans}`)).toMatchObject({ colour: '#7dd3fc' })
    })

    it('marks a page that was not a Mind Map yet, and says where the pasted Nodes are', () => {
        const plain = ['- Pond', '  - Frogs']
        const step = pasteUnder(plain, 1, outline, readCarried(copied.carried, outline), seeded(7))
        const after = apply(plain, step.changes)
        expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
        expect(after[step.made[0]]).toMatch(/^ {4}- Beans \^[a-z0-9]{5}$/)
        expect(ofKind(after, 'fill')).toHaveLength(1)
    })

    it('with nothing carried writes no record and no id', () => {
        const step = pasteUnder(PAGE, SHED, outline)
        const after = apply(PAGE, step.changes)
        expect(after.slice(8, 10)).toEqual(['  - Beans', '    - Runner'])
        expect(records(after)).toEqual(records(PAGE))
    })
})

describe('what was carried, read back from a clipboard', () => {
    const copied = copyNodes(PAGE, [BEANS])
    const outline = pastedOutline(copied.text)

    it('is nothing for text it was not copied with', () => {
        expect(readCarried(copied.carried, pastedOutline('- Beans\n  - Runner beans'))).toEqual([])
        expect(readCarried(copied.carried, pastedOutline('- Beans'))).toEqual([])
        expect(readCarried('', outline)).toEqual([])
        expect(readCarried('not a map at all', outline)).toEqual([])
    })

    it('drops a line that does not read as a record, a record of a kind a copy never carries, and one that names no pasted Node', () => {
        const lines = copied.carried.split('\n')
        const close = lines.lastIndexOf('```')
        const meddled = [...lines.slice(0, close), '- {fill: zzzzz, v: 1, colour: "#000000"}', '- {place: c0000, v: 1, px: 1, py: 2}', '- {map: 1, layout: down}', '- {link: x1, v: 1, from: c0000, to: zzzzz}', '- {fill: c0000, v: 9, colour: red}', 'not a record', '```'].join('\n')
        const taken = readCarried(meddled, outline)
        expect(taken.map((each) => each.kind).sort()).toEqual(['fill', 'ink', 'link'])
        const after = apply(PAGE, pasteUnder(PAGE, SHED, outline, taken, seeded(3)).changes)
        expect(ofKind(after, 'place')).toHaveLength(1)
        expect(ofKind(after, 'map')[0]).toMatchObject({ layout: 'right' })
        expect(readMapBlock(after)!.damaged).toEqual([])
    })

    it('takes only what is within bounds: a Pen Line far off the map, too wide or of no colour, a Connector with a label too long, and a move out of all scale are left behind', () => {
        const carried = (records: string[]) => ['- Beans ^c0000', '  - Runner ^c0001', '', '```mindmap.map', ...records, '```'].join('\n')
        const ink = (fields: string) => `- {ink: r0000, v: 1, node: c0000, tool: pen, ${fields}}`
        const good = [ink('colour: "#dc2626", width: 2.4, d: "0 0 30 40"'), '- {link: r0001, v: 1, from: c0000, to: c0001, label: carry, bend: 40}']
        expect(readCarried(carried(good), outline).map((each) => each.kind)).toEqual(['ink', 'link'])
        const bad = [
            ink('colour: "url(https://example.com/p.svg#a)", width: 2.4, d: "0 0 30 40"'),
            ink('colour: "#dc2626", width: 5000, d: "0 0 30 40"'),
            ink('colour: "#dc2626", width: -1, d: "0 0 30 40"'),
            ink('colour: "#dc2626", width: 2.4, d: "0 0 1.8e306 40"'),
            ink('colour: "#dc2626", width: 2.4, d: "0 0 30"'),
            ink('colour: "#dc2626", width: 2.4, d: "0 0 30 40", p: "0.5 7"'),
            `- {link: r0001, v: 1, from: c0000, to: c0001, label: "${'x'.repeat(CARRIED_LIMITS.label + 1)}"}`,
            '- {link: r0002, v: 1, from: c0000, to: c0001, bend: 1.8e306}',
        ]
        for (const record of bad) expect(readCarried(carried([record]), outline), record.slice(0, 60)).toEqual([])
        // A Pen Line whose move is out of all scale comes without the move.
        const moved = readCarried(carried([good[0], '- {move: r0000, v: 1, dx: 1.8e306, dy: 0, scale: 1, turn: 0}']), outline)
        expect(moved).toHaveLength(1)
        expect(moved[0]).toMatchObject({ kind: 'ink', move: null })
    })

    it('reads nothing from a clipboard that brings more than a copy on a map could hold', () => {
        const fills = Array.from({ length: CARRIED_LIMITS.things + 1 }, (_, n) => `- {fill: c0000, v: ${n + 1}, colour: "#7dd3fc"}`)
        const lines = Array.from({ length: CARRIED_LIMITS.things + 1 }, (_, n) => `- {link: r${n.toString(36).padStart(4, '0')}, v: 1, from: c0000, to: c0001}`)
        const carried = (records: string[]) => ['- Beans ^c0000', '  - Runner ^c0001', '', '```mindmap.map', ...records, '```'].join('\n')
        // The same record many times is one record.
        expect(readCarried(carried(fills), outline)).toHaveLength(1)
        expect(readCarried(carried(lines), outline)).toEqual([])
        expect(readCarried(carried(['- {fill: c0000, v: 1, colour: "#7dd3fc"}']) + '\n' + ' '.repeat(CARRIED_LIMITS.chars), outline)).toEqual([])
    })

    it('is read for a Node whose words end in spaces before its id, which the id written on the clipboard takes away', () => {
        const spaced = PAGE.map((line) => (line === '  - Beans ^b2n6d' ? '  - Beans   ^b2n6d' : line))
        const again = copyNodes(spaced, [BEANS])
        expect(again.text).toBe('- Beans  \n  - Runner')
        expect(readCarried(again.carried, pastedOutline(again.text)).map((each) => each.kind).sort()).toEqual(['fill', 'ink', 'link'])
    })

    it('comes from the last copy made on a map where the clipboard brings none, and only for that copy’s text', () => {
        rememberCarried(copied.carried, 'menu')
        expect(carriedFor(outline, '', 'keys').map((each) => each.kind).sort()).toEqual(['fill', 'ink', 'link'])
        expect(carriedFor(outline, '', 'menu').map((each) => each.kind).sort()).toEqual(['fill', 'ink', 'link'])
        expect(carriedFor(pastedOutline('- Peas'), '', 'menu')).toEqual([])
        // What the clipboard brings counts first.
        const peas = copyNodes(PAGE, [PEAS])
        expect(carriedFor(pastedOutline(peas.text), peas.carried, 'keys').map((each) => each.kind)).toEqual(['fill'])
        // A copy made with the keys put its data on the clipboard: a paste with the keys that finds none there has other text.
        rememberCarried(copied.carried, 'keys')
        expect(carriedFor(outline, '', 'keys')).toEqual([])
        expect(carriedFor(outline, '', 'menu').map((each) => each.kind).sort()).toEqual(['fill', 'ink', 'link'])
        // A copy with nothing to carry forgets the one before it.
        rememberCarried('', 'menu')
        expect(carriedFor(outline, '', 'menu')).toEqual([])
    })
})

describe('a Node duplicated', () => {
    it('takes its colour, the Pen Lines on it and the Connectors between its Nodes, under ids of the copy’s own', () => {
        const step = duplicateNodes(PAGE, [BEANS], () => null, seeded(9))
        const after = apply(PAGE, step.changes)
        expect(step.made).toEqual([6])
        const [beans, runner] = [idOn(after, 6), idOn(after, 7)]
        expect([beans, runner]).not.toContain('b2n6d')
        const block = readMapBlock(after)!
        expect(block.records.get(`fill:${beans}`)).toMatchObject({ colour: '#7dd3fc' })
        expect(ofKind(after, 'ink').filter((ink) => ink.node === runner)).toHaveLength(1)
        expect(ofKind(after, 'link').filter((link) => link.from === beans && link.to === runner)).toHaveLength(1)
        // The Connector to Peas has an end outside the copy: the copy has none.
        expect(ofKind(after, 'link')).toHaveLength(3)
        expect(block.damaged).toEqual([])
    })

    it('two Nodes at once take the Connector between them', () => {
        const step = duplicateNodes(PAGE, [BEANS, PEAS], () => null, seeded(9))
        const after = apply(PAGE, step.changes)
        const [beans, peas] = [idOn(after, step.made[0]), idOn(after, step.made[1])]
        expect(ofKind(after, 'link').filter((link) => link.from === beans && link.to === peas)).toHaveLength(1)
        expect(readMapBlock(after)!.records.get(`fill:${peas}`)).toMatchObject({ colour: '#fca5a5' })
    })
})

describe('a Node’s icon, copied', () => {
    /** Garden over a database (an icon the table has, on a sky tile) and a queue under a name of a later build. */
    const ICONS = [
        '- Garden ^g1111',
        '  - Orders ^d1111',
        '  - Queue ^q2222',
        '',
        '```mindmap.map',
        '- {map: 1, layout: right}',
        '- {icon: d1111, v: 1, name: database}',
        '- {fill: d1111, v: 1, colour: "#7dd3fc"}',
        '- {icon: q2222, v: 3, name: an-icon-of-a-later-build}',
        '```',
    ]

    it('goes with the copy under the name its record carries, whether or not the table of icons has it', () => {
        const copied = copyNodes(ICONS, [1, 2])
        expect(copied.text).toBe('- Orders\n- Queue')
        expect(copied.carried).not.toMatch(/d1111|q2222/)
        const outline = pastedOutline(copied.text)
        const taken = readCarried(copied.carried, outline)
        expect(taken.map((each) => each.kind).sort()).toEqual(['fill', 'icon', 'icon'])
        const other = ['- Pond ^p0000']
        const after = apply(other, pasteUnder(other, 0, outline, taken, seeded(9)).changes)
        const [orders, queue] = [idOn(after, after.findIndex((line) => line.includes('Orders'))), idOn(after, after.findIndex((line) => line.includes('Queue')))]
        const block = readMapBlock(after)!
        expect(block.records.get(`icon:${orders}`)).toMatchObject({ name: 'database', v: 1 })
        expect(block.records.get(`fill:${orders}`)).toMatchObject({ colour: '#7dd3fc' })
        expect(block.records.get(`icon:${queue}`)).toMatchObject({ name: 'an-icon-of-a-later-build' })
        expect(block.damaged).toEqual([])
    })

    it('goes with a duplicate, and leaves the Node it was made from as it was', () => {
        const step = duplicateNodes(ICONS, [1], () => null, seeded(4))
        const after = apply(ICONS, step.changes)
        expect(ofKind(after, 'icon')).toHaveLength(3)
        expect(ofKind(after, 'icon').filter((icon) => icon.name === 'database')).toHaveLength(2)
        expect(readMapBlock(after)!.records.get('icon:d1111')).toEqual({ kind: 'icon', id: 'd1111', v: 1, name: 'database' })
        for (const [, holders] of namedBullets(after)) expect(holders).toHaveLength(1)
    })

    it('is dropped from a clipboard that gives it a name not spelled as one', () => {
        const copied = copyNodes(ICONS, [1])
        const outline = pastedOutline(copied.text)
        const meddled = copied.carried.replace('name: database', 'name: "<svg onload=x>"')
        expect(readCarried(meddled, outline).map((each) => each.kind)).toEqual(['fill'])
    })
})
