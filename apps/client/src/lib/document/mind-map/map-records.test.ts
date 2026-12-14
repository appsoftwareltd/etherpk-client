import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { TextChange } from '../types'
import { applyLinesEdits, type LinesEdit, MAX_Z, readMapBlock } from './map-block'
import { namedBullets, nodeIcons } from './named-nodes'
import { layerOf, stackOf } from './stacking'
import { addPlacedNode, fillNodes, iconNodes, moveSelection, restack, removeInks, replaceInks, mapParts, nameable, unmarkChanges, addJoinedNode, addLink, changeLink, pinFields, addInk, duplicateInks, linesEditChanges, moveInks, placeNode, recordKeysNaming, recordsChanges, recordsEdit, removeRecords, resetPlace, restyleInks } from './map-records'

/** `lines` with `changes` applied: offsets are of the text as it was. */
function apply(lines: readonly string[], changes: readonly TextChange[]): string[] {
    let text = lines.join('\n')
    // From the last to the first, and two at one offset in their own order, as the editor applies them.
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

const seeded = (seed: number) => () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
}

const PAGE = ['- Garden', '  - Beans ^b2n6d', '  - Peas', '- Shed']
const BLOCK = ['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 2, px: 10, py: 20}', '```']

describe('line edits as changes to the text', () => {
    it('gives the same lines as the edits do, wherever they fall', () => {
        const lineArb = fc.constantFrom('- a', '  - b', '', 'words')
        const editsArb = (count: number) =>
            fc.uniqueArray(fc.nat(count), { maxLength: 4 }).chain((ats) =>
                fc.tuple(
                    ...ats
                        .sort((a, b) => a - b)
                        .map((at, i, all) =>
                            fc.record({
                                at: fc.constant(at),
                                count: fc.nat(Math.max(0, Math.min(2, (all[i + 1] ?? count) - at))),
                                insert: fc.array(lineArb, { maxLength: 2 }),
                            }),
                        ),
                ),
            )
        fc.assert(
            fc.property(
                fc.array(lineArb, { minLength: 1, maxLength: 8 }).chain((lines) => fc.tuple(fc.constant(lines), editsArb(lines.length))),
                ([lines, edits]) => {
                    const real = (edits as LinesEdit[]).filter((edit) => edit.count > 0 || edit.insert.length > 0)
                    // The edits a map makes never take the last line: a block's closer stays.
                    fc.pre(real.every((edit) => edit.at >= lines.length || edit.at + edit.count < lines.length))
                    expect(apply(lines, linesEditChanges(lines, real))).toEqual(applyLinesEdits(lines, real))
                },
            ),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 500) },
        )
    })
})

describe('writing records', () => {
    it('starts the block with the map record at the end of a page that has none', () => {
        const edits = recordsEdit(PAGE, { write: [{ kind: 'place', id: 'b2n6d', v: 0, px: 4, py: 5 }] })
        expect(applyLinesEdits(PAGE, edits).slice(PAGE.length)).toEqual(['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 4, py: 5}', '```'])
    })

    it('keeps the line break a page ends with', () => {
        const lines = [...PAGE, '']
        const after = apply(lines, recordsChanges(lines, { write: [{ kind: 'place', id: 'b2n6d', v: 0, px: 4, py: 5 }] }))
        expect(after.slice(PAGE.length)).toEqual(['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 4, py: 5}', '```', ''])
    })

    it('writes several records and removes others in one step', () => {
        const lines = [...PAGE, ...BLOCK]
        const edits = recordsEdit(lines, {
            write: [
                { kind: 'place', id: 'b2n6d', v: 0, px: 1, py: 2 },
                { kind: 'link', id: 'l1abc', v: 0, from: 'b2n6d', to: 'zzzzz' },
                { kind: 'place', id: 'zzzzz', v: 0, px: 3, py: 4 },
            ],
        })
        const after = applyLinesEdits(lines, edits)
        expect(after.slice(-5)).toEqual(['- {map: 1, layout: right}', '- {place: b2n6d, v: 3, px: 1, py: 2}', '- {link: l1abc, v: 1, from: b2n6d, to: zzzzz}', '- {place: zzzzz, v: 1, px: 3, py: 4}', '```'])
        const gone = applyLinesEdits(after, recordsEdit(after, { remove: ['place:b2n6d', 'link:l1abc'] }))
        expect([...readMapBlock(gone)!.records.keys()]).toEqual(['map:map', 'place:zzzzz'])
    })
})

describe('a hand-placed Node', () => {
    it('gets a written id, a place record and the page’s mindmap mark, and its line is followed', () => {
        const { changes, line } = placeNode(PAGE, 2, { x: 120.4, y: -33.6 }, seeded(7))
        const after = apply(PAGE, changes)
        expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
        expect(after[line]).toMatch(/^ {2}- Peas \^[a-z0-9]{5}$/)
        const id = /\^(\w{5})$/.exec(after[line])![1]
        expect(readMapBlock(after)!.records.get(`place:${id}`)).toMatchObject({ px: 120, py: -34 })
    })

    it('a Node with no words keeps its bullet’s space, and its id a space of its own', () => {
        const lines = ['- Garden', '- ']
        const after = apply(lines, placeNode(lines, 1, { x: 1, y: 2 }, seeded(2)).changes)
        expect(after[4]).toMatch(/^- {2}\^[a-z0-9]{5}$/)
    })

    it('keeps the id it has and raises the record’s v', () => {
        const lines = ['---', 'mindmap: true', '---', ...PAGE, ...BLOCK]
        const { changes, line } = placeNode(lines, 4, { x: 7, y: 8 })
        const after = apply(lines, changes)
        expect(line).toBe(4)
        expect(after[4]).toBe('  - Beans ^b2n6d')
        expect(after).toContain('- {place: b2n6d, v: 3, px: 7, py: 8}')
    })

    it('reset takes the record away and leaves the id: another device may be writing a record for it', () => {
        const lines = [...PAGE, ...BLOCK]
        const after = apply(lines, resetPlace(lines, 1))
        expect(after[1]).toBe('  - Beans ^b2n6d')
        expect(readMapBlock(after)!.records.has('place:b2n6d')).toBe(false)
    })

    it('reset takes the place under each id of a Node two devices named', () => {
        const lines = ['- Garden', '  - Beans ^b2n6d ^w9x3f', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 1, py: 2}', '- {place: w9x3f, v: 1, px: 3, py: 4}', '```']
        expect([...readMapBlock(apply(lines, resetPlace(lines, 1)))!.records.keys()]).toEqual(['map:map'])
    })
})

describe('the records that name a Node', () => {
    it('are its place, its connectors, its pen lines and their moves', () => {
        const lines = [
            '```mindmap.map',
            '- {place: aaaaa, v: 1, px: 1, py: 1}',
            '- {link: l1, v: 1, from: aaaaa, to: bbbbb}',
            '- {link: l2, v: 1, from: bbbbb, to: ccccc}',
            '- {ink: s1, v: 1, node: aaaaa, tool: pen, colour: red, width: 2, d: "0 0 1 1"}',
            '- {move: s1, v: 1, dx: 1, dy: 1, scale: 1, turn: 0}',
            '- {ink: s2, v: 1, tool: pen, colour: red, width: 2, d: "0 0 1 1"}',
            '```',
        ]
        expect(recordKeysNaming(readMapBlock(lines)!, new Set(['aaaaa']))).toEqual(['place:aaaaa', 'link:l1', 'ink:s1', 'move:s1'])
    })
})

describe('Pen Lines as records', () => {
    const INK = { tool: 'pen' as const, colour: '#dc2626', width: 2.5, points: [0, 0, 10.04, 5.26, 20, 0] }

    it('a line drawn over a Node names it, by an id written for it, and marks the page', () => {
        const after = apply(PAGE, addInk(PAGE, { ...INK, pressures: [0.5, 0.612, 0.4] }, 2, seeded(3)))
        expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
        const id = /\^(\w{5})$/.exec(after[5])![1]
        const ink = [...readMapBlock(after)!.records.values()].find((record) => record.kind === 'ink')
        expect(ink).toMatchObject({ node: id, tool: 'pen', colour: '#dc2626', width: 2.5, d: '0 0 10 5.3 20 0', p: '0.5 0.61 0.4' })
    })

    it('a line drawn on the canvas names no Node, and no bullet changes', () => {
        const after = apply(PAGE, addInk(PAGE, INK, null, seeded(3)))
        expect(after.slice(3, 7)).toEqual(PAGE)
        const ink = [...readMapBlock(after)!.records.values()].find((record) => record.kind === 'ink')
        expect(ink).not.toHaveProperty('node')
        expect(ink).not.toHaveProperty('p')
    })

    it('a line just drawn is in front of every Node and line then on the map, also those brought to the front', () => {
        const stacked = [...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: s1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '- {stack: b2n6d, v: 1, z: 3}', '- {stack: s1abc, v: 1, z: 2}', '```']
        const after = apply(stacked, addInk(stacked, INK, null, seeded(3)))
        const block = readMapBlock(after)!
        const inks = [...block.records.values()].filter((record) => record.kind === 'ink')
        const drawn = inks.at(-1)!
        expect(drawn.id).not.toBe('s1abc')
        // As far forward as the Node furthest forward: a Pen Line is drawn over a Node of its own `z`, and
        // over a line of its own `z` that the block writes before it.
        expect(stackOf(block, drawn.id)).toBe(3)
        expect(layerOf(stackOf(block, drawn.id), 'ink')).toBeGreaterThan(layerOf(stackOf(block, 'b2n6d'), 'node'))
        // Bring to front still puts the Node over it after.
        const front = apply(after, restack(after, { nodes: [after.indexOf('  - Beans ^b2n6d')] }, 'front').changes)
        expect(stackOf(readMapBlock(front), 'b2n6d')).toBe(4)
    })

    it('a line drawn on a map with nothing brought to the front writes no place in the stack', () => {
        const behind = [...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {stack: b2n6d, v: 1, z: -2}', '```']
        for (const page of [PAGE, behind]) {
            const after = apply(page, addInk(page, INK, null, seeded(3)))
            const block = readMapBlock(after)!
            const drawn = [...block.records.values()].find((record) => record.kind === 'ink')!
            expect(block.records.has(`stack:${drawn.id}`)).toBe(false)
        }
    })

    it('a line just drawn is in front, whatever stands in the stack', () => {
        const z = fc.integer({ min: -MAX_Z, max: MAX_Z }).filter((value) => value !== 0)
        fc.assert(
            fc.property(fc.array(z, { maxLength: 6 }), fc.array(z, { maxLength: 6 }), (nodes, lines) => {
                // Nodes named a0, a1, …, each with a place in the stack, and Pen Lines i0, i1, … with theirs.
                const page = [...nodes.map((_, i) => `- Bed ${i} ^a${i}aaa`), '', '```mindmap.map', '- {map: 1, layout: right}', ...lines.map((_, i) => `- {ink: i${i}aaa, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}`), ...nodes.map((value, i) => `- {stack: a${i}aaa, v: 1, z: ${value}}`), ...lines.map((value, i) => `- {stack: i${i}aaa, v: 1, z: ${value}}`), '```']
                const after = apply(page, addInk(page, INK, null, seeded(3)))
                const block = readMapBlock(after)!
                const order = [...block.records.values()].filter((record) => record.kind === 'ink').map((record) => record.id)
                const drawn = order.at(-1)!
                expect(order.slice(0, -1)).toEqual(lines.map((_, i) => `i${i}aaa`))
                const top = layerOf(stackOf(block, drawn), 'ink')
                // Over every Node, and over every line: a line of the same layer written before it is under it.
                for (const i of nodes.keys()) expect(top).toBeGreaterThan(layerOf(stackOf(block, `a${i}aaa`), 'node'))
                for (const i of lines.keys()) expect(top).toBeGreaterThanOrEqual(layerOf(stackOf(block, `i${i}aaa`), 'ink'))
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })

    const WITH_INK = [...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: s1abc, v: 1, node: b2n6d, tool: pen, colour: red, width: 2, d: "0 0 10 0 20 0 30 0"}', '- {ink: s2abc, v: 1, tool: highlighter, colour: yellow, width: 16, d: "5 5 9 9"}', '```']

    it('a move is one short record, replaced by the next, and taken away when it moves nothing', () => {
        const moved = apply(WITH_INK, moveInks(WITH_INK, new Map([['s1abc', { dx: 14, dy: -6, scale: 1.2, turn: 375 }]])))
        expect(moved).toContain('- {move: s1abc, v: 1, dx: 14, dy: -6, scale: 1.2, turn: 15}')
        expect(moved).toContain(WITH_INK[7])
        const again = apply(moved, moveInks(moved, new Map([['s1abc', { dx: 1, dy: 1, scale: 1, turn: 0 }]])))
        expect(again.filter((line) => line.includes('move: s1abc'))).toEqual(['- {move: s1abc, v: 2, dx: 1, dy: 1, scale: 1, turn: 0}'])
        const back = apply(again, moveInks(again, new Map([['s1abc', { dx: 0, dy: 0, scale: 1, turn: 0 }]])))
        expect(back).toEqual(WITH_INK)
    })

    it('removing a line takes its move too', () => {
        const moved = apply(WITH_INK, moveInks(WITH_INK, new Map([['s1abc', { dx: 14, dy: -6, scale: 1, turn: 0 }]])))
        const records = [...readMapBlock(apply(moved, removeInks(moved, ['s1abc'])))!.records.keys()]
        expect(records).toEqual(['map:map', 'ink:s2abc'])
    })

    it('what an eraser left replaces the line, each piece on the same Node and drawn the same', () => {
        const cut = { pieces: [{ points: [0, 0, 10, 0] }, { points: [20, 0, 30, 0] }], scale: 1 }
        const after = apply(WITH_INK, replaceInks(WITH_INK, new Map([['s1abc', cut]]), seeded(9)))
        const inks = [...readMapBlock(after)!.records.values()].filter((record) => record.kind === 'ink' && record.node === 'b2n6d')
        expect(inks.map((record) => (record.kind === 'ink' ? record.d : ''))).toEqual(['0 0 10 0', '20 0 30 0'])
        expect(inks.every((record) => record.kind === 'ink' && record.colour === 'red' && record.width === 2)).toBe(true)
        expect(readMapBlock(after)!.records.has('ink:s1abc')).toBe(false)
    })

    it('a line the eraser left nothing of goes whole, and its Node keeps its id', () => {
        const after = apply(WITH_INK, replaceInks(WITH_INK, new Map([['s1abc', { pieces: [], scale: 1 }]])))
        expect(after[1]).toBe('  - Beans ^b2n6d')
        expect([...readMapBlock(after)!.records.keys()]).toEqual(['map:map', 'ink:s2abc'])
    })

    it('a new colour or thickness rewrites the line where it is', () => {
        const after = apply(WITH_INK, restyleInks(WITH_INK, ['s1abc'], { colour: '#2563eb' }))
        expect(after[7]).toBe('- {ink: s1abc, v: 2, node: b2n6d, tool: pen, colour: "#2563eb", width: 2, d: "0 0 10 0 20 0 30 0"}')
    })

    it('a copy stands beside the line it was made from', () => {
        const { changes, ids } = duplicateInks(WITH_INK, ['s2abc'], { dx: 16, dy: 16 }, seeded(5))
        const block = readMapBlock(apply(WITH_INK, changes))!
        expect(block.records.get(`ink:${ids[0]}`)).toMatchObject({ tool: 'highlighter', d: '5 5 9 9' })
        expect(block.records.get(`move:${ids[0]}`)).toMatchObject({ dx: 16, dy: 16, scale: 1, turn: 0 })
    })
})

describe('Connectors as records', () => {
    it('joins two Nodes by their written ids, writing an id for each that has none', () => {
        const { changes, id } = addLink(PAGE, 1, 3, seeded(11))
        const after = apply(PAGE, changes)
        const shed = /- Shed \^(\w{5})$/.exec(after[6])![1]
        expect(after[4]).toBe('  - Beans ^b2n6d')
        expect(shed).not.toBe('b2n6d')
        expect(readMapBlock(after)!.records.get(`link:${id}`)).toEqual({ kind: 'link', id, v: 1, from: 'b2n6d', to: shed })
    })

    it('two new ids written at once are different', () => {
        // The same five numbers twice over, as two devices' luck might run: the second id is drawn again.
        let calls = 0
        const after = apply(PAGE, addLink(PAGE, 0, 2, () => (calls++ < 10 ? 0.5 : 0.1)).changes)
        const ids = [after[3], after[5]].map((line) => /\^(\w{5})$/.exec(line)![1])
        expect(ids[0]).not.toBe(ids[1])
    })

    const LINKED = [...PAGE.slice(0, 3), '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {link: l1abc, v: 1, from: b2n6d, to: s2222}', '```']

    it('a label, a line, ends and a path are written into the record, and an empty label is taken out', () => {
        const labelled = apply(LINKED, changeLink(LINKED, 'l1abc', { label: 'carry: the spade', line: 'solid', ends: 'both', path: 'straight' }))
        expect(labelled[7]).toBe('- {link: l1abc, v: 2, from: b2n6d, to: s2222, label: "carry: the spade", line: solid, ends: both, path: straight}')
        expect(readMapBlock(labelled)!.records.get('link:l1abc')).toMatchObject({ label: 'carry: the spade' })
        expect(apply(labelled, changeLink(labelled, 'l1abc', { label: '' }))[7]).toBe('- {link: l1abc, v: 3, from: b2n6d, to: s2222, line: solid, ends: both, path: straight}')
        // An arrow at its start alone, and a bend its middle was dragged to: both read back, and the bend can be taken off.
        const bent = apply(LINKED, changeLink(LINKED, 'l1abc', { ends: 'start', path: 'curved', bend: -42.4 }))
        expect(bent[7]).toBe('- {link: l1abc, v: 2, from: b2n6d, to: s2222, ends: start, path: curved, bend: -42.4}')
        expect(readMapBlock(bent)!.records.get('link:l1abc')).toMatchObject({ ends: 'start', bend: -42.4 })
        expect(apply(bent, changeLink(bent, 'l1abc', { path: 'straight', bend: undefined }))[7]).toBe('- {link: l1abc, v: 3, from: b2n6d, to: s2222, ends: start, path: straight}')
    })

    it('an end pinned when it is made is written with the Connector: its side, and its place along the side unless that is the middle', () => {
        const { changes, id } = addLink(PAGE, 1, 3, seeded(11), { from: { side: 'top', at: 0.25 }, to: { side: 'left', at: 0.5 } })
        const after = apply(PAGE, changes)
        expect(after.find((line) => line.startsWith(`- {link: ${id},`))).toMatch(/, fromSide: top, fromAt: 0\.25, toSide: left\}$/)
        // An end the map places has no field at all.
        const plain = addLink(PAGE, 1, 3, seeded(11), { from: null, to: { side: 'bottom', at: 0.8 } })
        expect(apply(PAGE, plain.changes).find((line) => line.startsWith(`- {link: ${plain.id},`))).toMatch(/to: \w{5}, toSide: bottom, toAt: 0\.8\}$/)
    })

    it('an end is pinned, moved along its side and let go again, each by one write of the record', () => {
        const pinned = apply(LINKED, changeLink(LINKED, 'l1abc', pinFields('to', { side: 'right', at: 0.3 })))
        expect(pinned[7]).toBe('- {link: l1abc, v: 2, from: b2n6d, to: s2222, toSide: right, toAt: 0.3}')
        const middle = apply(pinned, changeLink(pinned, 'l1abc', { ...pinFields('to', { side: 'top', at: 0.5 }), ...pinFields('from', { side: 'bottom', at: 1 }) }))
        expect(middle[7]).toBe('- {link: l1abc, v: 3, from: b2n6d, to: s2222, fromSide: bottom, fromAt: 1, toSide: top}')
        // Let go, the end is the map's to place again, and the other end keeps its pin.
        expect(apply(middle, changeLink(middle, 'l1abc', pinFields('to', null)))[7]).toBe('- {link: l1abc, v: 4, from: b2n6d, to: s2222, fromSide: bottom, fromAt: 1}')
    })

    it('two Nodes are joined again by a second Connector, a record of its own after the first', () => {
        const { changes, id } = addLink(LINKED, 1, 3, seeded(7))
        const after = apply(LINKED, changes)
        expect(id).not.toBe('l1abc')
        expect(after.filter((line) => line.startsWith('- {link:'))).toEqual(['- {link: l1abc, v: 1, from: b2n6d, to: s2222}', `- {link: ${id}, v: 1, from: b2n6d, to: s2222}`])
    })

    it('removing it leaves the ids it named on their bullets, a person’s own among them', () => {
        const after = apply(LINKED, removeRecords(LINKED, ['link:l1abc']))
        expect(after.slice(0, 4)).toEqual(LINKED.slice(0, 4))
        expect(readMapBlock(after)!.records.has('link:l1abc')).toBe(false)
        // An id a person wrote reads as a written id on a Mind Map: a Connector to it comes and goes, and the id stays.
        const own = ['---', 'mindmap: true', '---', '- Garden', '- Note ^draft', '', '```mindmap.map', '- {map: 1, layout: right}', '```']
        const linked = apply(own, addLink(own, 3, 4, seeded(3)).changes)
        const link = [...readMapBlock(linked)!.records.values()].find((record) => record.kind === 'link')!
        expect(link).toMatchObject({ to: 'draft' })
        expect(apply(linked, removeRecords(linked, [`link:${link.id}`]))[4]).toBe('- Note ^draft')
    })

    it('a Connector dropped on empty canvas makes the Node it joins to: a new root, put where it was dropped', () => {
        const { changes, line, link } = addJoinedNode(LINKED, 2, { x: 400.2, y: 120.7 }, seeded(4))
        const after = apply(LINKED, changes)
        expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
        expect(after[line]).toMatch(/^- {2}\^\w{5}$/)
        const made = /\^(\w{5})$/.exec(after[line])![1]
        const peas = /- Peas \^(\w{5})$/.exec(after[5])![1]
        const block = readMapBlock(after)!
        expect(block.records.get(`place:${made}`)).toMatchObject({ px: 400, py: 121 })
        expect(block.records.get(`link:${link}`)).toMatchObject({ from: peas, to: made })
        // Dragged out of a pinned start, the Connector keeps that pin.
        const out = addJoinedNode(LINKED, 2, { x: 400, y: 120 }, seeded(4), { side: 'right', at: 0.5 })
        expect(readMapBlock(apply(LINKED, out.changes))!.records.get(`link:${out.link}`)).toMatchObject({ fromSide: 'right' })
        // The new Node is the last of the outline, above the block and the blank line before it.
        expect(after[line + 1]).toBe('')
        expect(after[line + 2]).toBe('```mindmap.map')
    })
})

describe('Remove as mind map', () => {
    const MAP = ['---', 'title: Garden', 'mindmap: true', '---', '- Garden', '  - Beans ^b2n6d', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 3, py: 4}', '- {link: l1abc, v: 1, from: b2n6d, to: s2222}', '- {ink: s1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '- {move: s1abc, v: 1, dx: 1, dy: 1, scale: 1, turn: 0}', '```', '']

    it('counts what the map holds beyond its outline', () => {
        expect(mapParts(MAP)).toEqual({ places: 1, links: 1, inks: 1, stacks: 0, fills: 0, icons: 0 })
        expect(mapParts(PAGE)).toEqual({ places: 0, links: 0, inks: 0, stacks: 0, fills: 0, icons: 0 })
        expect(mapParts([...MAP.slice(0, 10), '- {stack: s2222, v: 1, z: 2}', '```'])).toEqual({ places: 0, links: 0, inks: 0, stacks: 1, fills: 0, icons: 0 })
    })

    it('takes the mark, the block and every written id, and leaves the outline', () => {
        expect(apply(MAP, unmarkChanges(MAP))).toEqual(['---', 'title: Garden', '---', '- Garden', '  - Beans', '- Shed', ''])
    })

    it('takes a frontmatter that held the mark alone, and a block that ends the text', () => {
        const lines = ['---', 'mindmap: true', '---', '- Garden ^g1111', '', '```mindmap.map', '- {map: 1, layout: right}', '```']
        expect(apply(lines, unmarkChanges(lines))).toEqual(['- Garden'])
    })

    it('changes nothing on a page that is no map', () => {
        expect(unmarkChanges(PAGE.map((line) => line.replace(' ^b2n6d', '')))).toEqual([])
    })
})

describe('a line that is not a Node is never named', () => {
    // A stale line number: the block's fence or a record stands where a Node did. An id written there would break the block.
    const page = ['- Garden', '  - Beans', '', '```mindmap.map', '- {map: 1, layout: right}', '```', '']

    /** `write` refused: it throws, saying the line is no Node, or it gives no change. Either way nothing is written. */
    function refused(write: () => { changes: TextChange[] } | TextChange[]): boolean {
        try {
            const made = write()
            return (Array.isArray(made) ? made : made.changes).length === 0
        } catch (error) {
            return /not a node/i.test(String(error))
        }
    }

    it('a place, a colour, an icon, a Connector and a Pen Line on such a line write nothing', () => {
        for (const line of [2, 3, 4, 5, 6, 30]) {
            expect(refused(() => placeNode(page, line, { x: 1, y: 2 })), `place ${line}`).toBe(true)
            expect(refused(() => fillNodes(page, [line], '#7dd3fc')), `fill ${line}`).toBe(true)
            expect(refused(() => iconNodes(page, [line], 'database')), `icon ${line}`).toBe(true)
            expect(refused(() => addLink(page, 0, line)), `link ${line}`).toBe(true)
            expect(refused(() => addInk(page, { tool: 'pen', colour: '#111111', width: 2, points: [0, 0, 4, 4], pressures: null }, line)), `ink ${line}`).toBe(true)
        }
        // A record line reads as a bullet, and is the case an id would be written on: it throws.
        expect(() => placeNode(page, 4, { x: 1, y: 2 })).toThrow(/not a node/i)
    })

    it('a Node is named as before', () => {
        expect(placeNode(page, 1, { x: 1, y: 2 }).changes.length).toBeGreaterThan(0)
    })
})

describe('a bullet a record can name', () => {
    it('is any bullet of words, and one that already carries an id', () => {
        expect(nameable('- Beans')).toBe(true)
        expect(nameable('  - [ ] Water the pots')).toBe(true)
        expect(nameable('- ')).toBe(true)
        expect(nameable('- ![Rows](../assets/rows.webp) ^k3j9a')).toBe(true)
    })

    it('is not one that must hold one thing only: a picture, a player, a code block’s opener, a task’s Comments', () => {
        expect(nameable('- ![Rows|240](../assets/rows.webp)')).toBe(false)
        expect(nameable('  - ![Song](../assets/song.mp3)')).toBe(false)
        expect(nameable('- ```js')).toBe(false)
        expect(nameable('    - Comments')).toBe(false)
        // Words beside a picture make the line a line of words.
        expect(nameable('- Rows ![Rows](../assets/rows.webp)')).toBe(true)
    })
})

describe('a Node made on the canvas', () => {
    it('is a new root at the end of the outline, with no words, put where it was asked for', () => {
        const lines = [...PAGE, ...BLOCK]
        const { changes, line } = addPlacedNode(lines, { x: 120.4, y: -33.6 }, {}, seeded(3))
        const after = apply(lines, changes)
        expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
        expect(after[line]).toMatch(/^- {2}\^\w{5}$/)
        expect(after[line - 1]).toBe('- Shed')
        expect(after[line + 1]).toBe('')
        const id = /\^(\w{5})$/.exec(after[line])![1]
        expect(readMapBlock(after)!.records.get(`place:${id}`)).toMatchObject({ px: 120, py: -34 })
    })

    it('is put in front of everything on the map when asked: a stack record one past the furthest forward', () => {
        // Nothing has a place in the stack yet: the new Node is one in front of all that has none.
        const plain = [...PAGE, ...BLOCK]
        const first = addPlacedNode(plain, { x: 10, y: 20 }, { front: true }, seeded(3))
        const after = apply(plain, first.changes)
        const id = /\^(\w{5})$/.exec(after[first.line])![1]
        expect(readMapBlock(after)!.records.get(`stack:${id}`)).toMatchObject({ z: 1 })
        expect(readMapBlock(after)!.records.get(`place:${id}`)).toMatchObject({ px: 10, py: 20 })
        // A Node and a Pen Line brought forward before: the new Node is one past the furthest of them.
        const stacked = [...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: s1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '- {stack: s1abc, v: 1, z: 4}', '- {stack: gone1, v: 1, z: -2}', '```']
        const second = addPlacedNode(stacked, { x: 10, y: 20 }, { front: true }, seeded(3))
        const later = apply(stacked, second.changes)
        const made = /\^(\w{5})$/.exec(later[second.line])![1]
        expect(readMapBlock(later)!.records.get(`stack:${made}`)).toMatchObject({ z: 5 })
        // As the first Node of a page with none, it is written with its place and its place in the stack.
        const empty = addPlacedNode([''], { x: 5, y: 6 }, { front: true }, seeded(3))
        const only = apply([''], empty.changes)
        const sole = /\^(\w{5})$/.exec(only[empty.line])![1]
        expect(readMapBlock(only)!.records.get(`stack:${sole}`)).toMatchObject({ z: 1 })
    })

    it('has no place in the stack unless it is asked for one', () => {
        const lines = [...PAGE, ...BLOCK]
        const { changes } = addPlacedNode(lines, { x: 10, y: 20 }, {}, seeded(3))
        expect([...readMapBlock(apply(lines, changes))!.records.keys()].some((key) => key.startsWith('stack:'))).toBe(false)
    })

    it('holds the files dropped there, a line each under it', () => {
        const { changes, line } = addPlacedNode(PAGE, { x: 0, y: 0 }, { body: ['![Plan](../assets/plan.png)', '[Notes](../assets/notes.pdf)'] }, seeded(3))
        const after = apply(PAGE, changes)
        expect(after.slice(line + 1, line + 3)).toEqual(['  ![Plan](../assets/plan.png)', '  [Notes](../assets/notes.pdf)'])
        // The block follows the files, after a blank line.
        expect(after.slice(line + 3, line + 5)).toEqual(['', '```mindmap.map'])
    })

    it('is the first Node of a page with none, above a block the page already has', () => {
        const empty = addPlacedNode([''], { x: 5, y: 6 }, {}, seeded(3))
        const first = apply([''], empty.changes)
        expect(first[empty.line]).toMatch(/^- {2}\^\w{5}$/)
        expect(readMapBlock(first)!.records.size).toBe(2)
        const blockOnly = ['', '```mindmap.map', '- {map: 1, layout: right}', '```']
        const made = addPlacedNode(blockOnly, { x: 5, y: 6 }, {}, seeded(3))
        const after = apply(blockOnly, made.changes)
        expect(after[made.line]).toMatch(/^- {2}\^\w{5}$/)
        expect(after.indexOf('```mindmap.map')).toBeGreaterThan(made.line)
    })
})

describe('what the lasso holds, moved', () => {
    const lines = [...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: s1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '```']

    it('writes each Node’s place and each Pen Line’s move as one step, with ids that differ', () => {
        const step = moveSelection(lines, { places: new Map([[2, { x: 10.2, y: 20 }], [3, { x: -5, y: 7.7 }]]), moves: new Map([['s1abc', { dx: 4, dy: 5, scale: 1, turn: 0 }]]) }, seeded(7))
        const after = apply(lines, step.changes)
        expect(step.shift).toBe(3)
        const peas = /- Peas \^(\w{5})$/.exec(after[5])![1]
        const shed = /- Shed \^(\w{5})$/.exec(after[6])![1]
        expect(peas).not.toBe(shed)
        const block = readMapBlock(after)!
        expect(block.records.get(`place:${peas}`)).toMatchObject({ px: 10, py: 20 })
        expect(block.records.get(`place:${shed}`)).toMatchObject({ px: -5, py: 8 })
        expect(block.records.get('move:s1abc')).toMatchObject({ dx: 4, dy: 5 })
        expect(block.damaged).toEqual([])
    })

    it('leaves a Node that can carry no id where the layout puts it, and writes nothing for nothing', () => {
        const picture = ['- ![Plan](../assets/plan.png)', '- Shed']
        expect(moveSelection(picture, { places: new Map([[0, { x: 1, y: 2 }]]) }).changes).toEqual([])
        expect(moveSelection(lines, {}).changes).toEqual([])
        // Pen Lines alone do not mark the page: they are on a page that is a Mind Map already.
        expect(moveSelection(lines, { moves: new Map([['s1abc', { dx: 1, dy: 0, scale: 1, turn: 0 }]]) }).shift).toBe(0)
    })
})

describe('what is in front of what', () => {
    // A page that is a Mind Map already: Garden on line 3, Beans 4, Peas 5, Shed 6.
    const lines = ['---', 'mindmap: true', '---', ...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: s1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '- {ink: s2abc, v: 1, node: b2n6d, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '```']
    const stackOf = (text: readonly string[]) => new Map([...readMapBlock(text)!.records.values()].flatMap((record) => (record.kind === 'stack' ? [[record.id, record.z] as const] : [])))

    it('Bring to front gives a Pen Line or a Node a `stack` record past every other, and a Node an id where it has none', () => {
        const first = apply(lines, restack(lines, { inks: ['s1abc'] }, 'front').changes)
        expect([...stackOf(first)]).toEqual([['s1abc', 1]])
        // Peas, with no id yet, in front of the line that is in front.
        const step = restack(first, { nodes: [5] }, 'front', seeded(5))
        const second = apply(first, step.changes)
        const peas = /- Peas \^(\w{5})$/.exec(second[5])![1]
        expect(stackOf(second).get(peas)).toBe(2)
        expect(readMapBlock(second)!.damaged).toEqual([])
    })

    it('Send to back goes behind everything, also what has no record', () => {
        const after = apply(lines, restack(lines, { inks: ['s2abc'] }, 'back').changes)
        expect(stackOf(after).get('s2abc')).toBe(-1)
        const again = apply(after, restack(after, { nodes: [4] }, 'back').changes)
        expect(stackOf(again).get('b2n6d')).toBe(-2)
    })

    it('writes nothing for what already stands there, for a Pen Line that is gone, or for a Node that can carry no id', () => {
        const front = apply(lines, restack(lines, { inks: ['s1abc'] }, 'front').changes)
        expect(restack(front, { inks: ['s1abc'] }, 'front').changes).toEqual([])
        expect(restack(lines, { inks: ['nosuch'] }, 'front').changes).toEqual([])
        const picture = ['- ![Plan](../assets/plan.png)', '- Shed']
        expect(restack(picture, { nodes: [0] }, 'back').changes).toEqual([])
    })

    it('marks the page as a Mind Map, as a place does: an id written for the record is drawn as the map’s', () => {
        const step = restack(PAGE, { nodes: [3] }, 'front', seeded(2))
        const after = apply(PAGE, step.changes)
        expect(step.shift).toBe(3)
        expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
    })

    it('several things at once keep their own order, all past the rest', () => {
        const after = apply(lines, restack(lines, { nodes: [4], inks: ['s1abc', 's2abc'] }, 'front').changes)
        expect([...stackOf(after).values()]).toEqual([1, 1, 1])
    })

    it('holds for any run of them: the last thing brought to the front is in front of everything, the last sent back behind it', () => {
        const things = ['s1abc', 's2abc', 'b2n6d'] as const
        const stepArb = fc.record({ what: fc.constantFrom(...things), to: fc.constantFrom('front' as const, 'back' as const) })
        fc.assert(
            fc.property(fc.array(stepArb, { minLength: 1, maxLength: 12 }), (steps) => {
                let text: string[] = lines
                for (const step of steps) text = apply(text, restack(text, step.what === 'b2n6d' ? { nodes: [4] } : { inks: [step.what] }, step.to).changes)
                const stack = stackOf(text)
                const last = steps.at(-1)!
                const z = stack.get(last.what) ?? 0
                for (const other of things) {
                    if (other === last.what) continue
                    const theirs = stack.get(other) ?? 0
                    expect(last.to === 'front' ? z > theirs : z < theirs).toBe(true)
                }
                // The Node keeps its id through it all, and the block stays whole.
                expect(text[4]).toBe('  - Beans ^b2n6d')
                expect(readMapBlock(text)!.damaged).toEqual([])
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 200) },
        )
        // Each run reads and writes the block a dozen times: a long run has a minute.
    }, 60_000)

    it('a Pen Line taken off the map takes its place in the stack with it, and so do its pieces and its copy keep it', () => {
        const back = apply(lines, restack(lines, { inks: ['s1abc'] }, 'back').changes)
        expect([...stackOf(apply(back, removeInks(back, ['s1abc'])))]).toEqual([])
        const cut = apply(back, replaceInks(back, new Map([['s1abc', { pieces: [{ points: [0, 0, 3, 3] }, { points: [6, 6, 9, 9] }], scale: 1 }]]), seeded(9)))
        expect([...stackOf(cut).values()]).toEqual([-1, -1])
        expect(stackOf(cut).has('s1abc')).toBe(false)
        const copy = duplicateInks(back, ['s1abc'], { dx: 5, dy: 5 }, seeded(4))
        expect(stackOf(apply(back, copy.changes)).get(copy.ids[0])).toBe(-1)
    })

    it('a Node keeps its id while a `stack` record names it, and loses the record with the Node', () => {
        const named = apply(PAGE, restack(PAGE, { nodes: [3] }, 'back', seeded(2)).changes)
        const shed = named.findIndex((line) => line.startsWith('- Shed'))
        const id = /\^(\w{5})$/.exec(named[shed])![1]
        expect(recordKeysNaming(readMapBlock(named)!, new Set([id]))).toEqual([`stack:${id}`])
    })
})

describe('a Pen Line moved onto a Node, or off one', () => {
    const lines = [...PAGE, '', '```mindmap.map', '- {map: 1, layout: right}', '- {ink: s1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '- {ink: s2abc, v: 1, node: b2n6d, tool: pen, colour: red, width: 2, d: "0 0 9 9"}', '```']
    const ink = (text: readonly string[], id: string) => readMapBlock(text)!.records.get(`ink:${id}`)
    const move = { dx: 3, dy: 4, scale: 1, turn: 0 }

    it('onto a Node: the line names it, by an id written for it, and keeps its points', () => {
        const after = apply(lines, moveSelection(lines, { moves: new Map([['s1abc', move]]), homes: new Map([['s1abc', 2]]) }, seeded(6)).changes)
        const peas = /- Peas \^(\w{5})$/.exec(after[2])![1]
        expect(ink(after, 's1abc')).toMatchObject({ node: peas, d: '0 0 9 9' })
        expect(readMapBlock(after)!.records.get('move:s1abc')).toMatchObject({ dx: 3, dy: 4 })
    })

    it('off its Node: the line names none, and the Node keeps its id', () => {
        const after = apply(lines, moveSelection(lines, { moves: new Map([['s2abc', move]]), homes: new Map([['s2abc', null]]) }).changes)
        expect(ink(after, 's2abc')).not.toHaveProperty('node')
        expect(after[1]).toBe('  - Beans ^b2n6d')
        expect(readMapBlock(after)!.damaged).toEqual([])
    })

    it('onto a Node that can carry no id, the line stays as it was written', () => {
        const picture = ['- ![Plan](../assets/plan.png)', ...lines]
        const after = apply(picture, moveSelection(picture, { moves: new Map([['s1abc', move]]), homes: new Map([['s1abc', 0]]) }).changes)
        expect(ink(after, 's1abc')).not.toHaveProperty('node')
    })
})

describe('an id more than one bullet carries, and a bullet with more than one id (ADR 0238)', () => {
    const MARK = ['---', 'mindmap: true', '---']
    const COPIED = [...MARK, '- Garden', '  - Beans ^b2n6d', '  - Beans ^b2n6d', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 10, py: 20}', '```']

    it('a copy placed gets an id of its own in place of the copied one, and the first bullet keeps its place', () => {
        const after = apply(COPIED, placeNode(COPIED, 5, { x: 300, y: 40 }, seeded(5)).changes)
        const made = /^ {2}- Beans \^(\w{5})$/.exec(after[5])![1]
        expect(made).not.toBe('b2n6d')
        expect(after[4]).toBe('  - Beans ^b2n6d')
        expect(readMapBlock(after)!.records.get('place:b2n6d')).toMatchObject({ px: 10, py: 20 })
        expect(readMapBlock(after)!.records.get(`place:${made}`)).toMatchObject({ px: 300, py: 40 })
    })

    it('a Node two devices named keeps both ids, and a new record uses the last', () => {
        const both = [...MARK, '- Garden', '  - Beans ^b2n6d ^w9x3f', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 10, py: 20}', '```']
        const after = apply(both, placeNode(both, 4, { x: 7, y: 8 }).changes)
        expect(after[4]).toBe('  - Beans ^b2n6d ^w9x3f')
        expect(readMapBlock(after)!.records.get('place:w9x3f')).toMatchObject({ px: 7, py: 8 })
    })
})

describe('a page with more than one Mind Map Block (ADR 0238)', () => {
    // Two devices each wrote the page's first record while apart: each made a block.
    const TWO = ['---', 'mindmap: true', '---', '- Garden', '  - Beans ^b2n6d', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 10, py: 20}', '```', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 30, py: 40}', '- not a record', '```']

    it('reads every block as one', () => {
        const block = readMapBlock(TWO)!
        expect([...block.records.keys()]).toEqual(['map:map', 'place:b2n6d', 'place:s2222'])
        expect(block.others).toEqual([{ start: 12, end: 16 }])
        expect(block.damaged).toEqual([{ line: 15, text: '- not a record' }])
    })

    it('the next write joins them where they stand: the closer and opener between them go, and nothing is moved', () => {
        const after = apply(TWO, placeNode(TWO, 3, { x: 1, y: 2 }, seeded(7)).changes)
        const id = /^- Garden \^(\w{5})$/.exec(after[3])![1]
        expect(after.slice(6)).toEqual(['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 10, py: 20}', `- {place: ${id}, v: 1, px: 1, py: 2}`, '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 30, py: 40}', '- not a record', '```'])
        expect(readMapBlock(after)!.others).toEqual([])
    })

    it('a record of the second block is rewritten where it is', () => {
        const after = apply(TWO, placeNode(TWO, 5, { x: 5, y: 6 }).changes)
        expect(after.slice(6)).toEqual(['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 10, py: 20}', '- {map: 1, layout: right}', '- {place: s2222, v: 2, px: 5, py: 6}', '- not a record', '```'])
    })

    it('a record removed from the second block goes, and the blocks are joined', () => {
        const after = apply(TWO, removeRecords(TWO, ['place:s2222']))
        expect(after.slice(6)).toEqual(['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, px: 10, py: 20}', '- {map: 1, layout: right}', '- not a record', '```'])
    })

    it('a removal of nothing writes nothing', () => {
        expect(removeRecords(TWO, ['place:zzzzz', 'map:none'])).toEqual([])
    })

    it('blocks with words between them are left where they are, and still read and written as one', () => {
        const apart = [...TWO.slice(0, 11), 'Notes typed under the map.', ...TWO.slice(11)]
        expect([...readMapBlock(apart)!.records.keys()]).toEqual(['map:map', 'place:b2n6d', 'place:s2222'])
        const after = apply(apart, placeNode(apart, 5, { x: 5, y: 6 }).changes)
        expect(readMapBlock(after)!.others).toHaveLength(1)
        expect(readMapBlock(after)!.records.get('place:s2222')).toMatchObject({ v: 2, px: 5 })
        expect(after[11]).toBe('Notes typed under the map.')
    })

    it('Remove as mind map takes every block', () => {
        expect(apply(TWO, unmarkChanges(TWO))).toEqual(['- Garden', '  - Beans', '- Shed'])
    })
})

describe('the first Node of a page, made with its place', () => {
    it('keeps a blank line between the Node and the block it starts, whatever the page ends with', () => {
        for (const page of [[''], ['---', 'mindmap: true', '---', ''], ['---', 'mindmap: true', '---'], ['Words above.'], ['Words above.', '']]) {
            const step = addPlacedNode(page, { x: 1, y: 2 }, {}, seeded(9))
            const after = apply(page, step.changes)
            const at = after.findIndex((line) => /^- {2}\^\w{5}$/.test(line))
            expect(at, page.join('|')).toBeGreaterThanOrEqual(0)
            expect(after.slice(at + 1, at + 3), page.join('|')).toEqual(['', '```mindmap.map'])
            expect(readMapBlock(after)!.damaged).toEqual([])
            expect([...readMapBlock(after)!.records.keys()]).toHaveLength(2)
        }
    })
})

describe('a Node’s colour', () => {
    const MAP = ['---', 'mindmap: true', '---', ...PAGE, ...BLOCK]

    it('is a fill record under the Node’s id, written where it has none, and lower case', () => {
        const after = apply(MAP, fillNodes(MAP, [4, 5], '#7DD3FC', seeded(11)).changes)
        const peas = /^ {2}- Peas \^(\w{5})$/.exec(after[5])![1]
        expect(readMapBlock(after)!.records.get('fill:b2n6d')).toMatchObject({ colour: '#7dd3fc' })
        expect(readMapBlock(after)!.records.get(`fill:${peas}`)).toMatchObject({ colour: '#7dd3fc' })
        expect(after).toContain('- {fill: b2n6d, v: 1, colour: "#7dd3fc"}')
    })

    it('another colour rewrites the record, and none takes it away and leaves the id', () => {
        const blue = apply(MAP, fillNodes(MAP, [4], '#7dd3fc').changes)
        const pink = apply(blue, fillNodes(blue, [4], '#f9a8d4').changes)
        expect(pink).toContain('- {fill: b2n6d, v: 2, colour: "#f9a8d4"}')
        const none = apply(pink, fillNodes(pink, [4], null).changes)
        expect(readMapBlock(none)!.records.has('fill:b2n6d')).toBe(false)
        expect(none[4]).toBe('  - Beans ^b2n6d')
    })

    it('goes with its Node when the Node is deleted, and marks a page that was not a Mind Map', () => {
        const blue = apply(MAP, fillNodes(MAP, [4], '#7dd3fc').changes)
        expect(recordKeysNaming(readMapBlock(blue)!, new Set(['b2n6d']))).toContain('fill:b2n6d')
        const plain = apply(PAGE, fillNodes(PAGE, [3], '#bef264', seeded(2)).changes)
        expect(plain.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
    })

    it('a Node that can carry no id is left as it is', () => {
        const picture = ['- ![Plan](../assets/plan.png)']
        expect(fillNodes(picture, [0], '#7dd3fc').changes).toEqual([])
    })
})

describe('a Node’s icon', () => {
    const MAP = ['---', 'mindmap: true', '---', ...PAGE, ...BLOCK]
    const icons = (lines: readonly string[]) => nodeIcons(readMapBlock(lines), namedBullets([...lines]), lines)

    it('is an icon record under the Node’s id, written where it has none', () => {
        const after = apply(MAP, iconNodes(MAP, [4, 5], 'database', seeded(11)).changes)
        const peas = /^ {2}- Peas \^(\w{5})$/.exec(after[5])![1]
        expect(after).toContain('- {icon: b2n6d, v: 1, name: database}')
        expect(readMapBlock(after)!.records.get(`icon:${peas}`)).toMatchObject({ name: 'database' })
        expect(icons(after)).toEqual(new Map([[4, 'database'], [5, 'database']]))
        expect(mapParts(after).icons).toBe(2)
    })

    it('another icon rewrites the record, and none takes it away and leaves the id and the words', () => {
        const first = apply(MAP, iconNodes(MAP, [4], 'database').changes)
        const second = apply(first, iconNodes(first, [4], 'brand-postgresql').changes)
        expect(second).toContain('- {icon: b2n6d, v: 2, name: brand-postgresql}')
        const none = apply(second, iconNodes(second, [4], null).changes)
        expect(readMapBlock(none)!.records.has('icon:b2n6d')).toBe(false)
        expect(none[4]).toBe('  - Beans ^b2n6d')
        expect(icons(none).size).toBe(0)
    })

    it('stands beside the Node’s colour and its place, each a record of its own', () => {
        const filled = apply(MAP, fillNodes(MAP, [4], '#7dd3fc').changes)
        const both = apply(filled, iconNodes(filled, [4], 'server').changes)
        expect([...readMapBlock(both)!.records.keys()].filter((key) => key.endsWith(':b2n6d')).sort()).toEqual(['fill:b2n6d', 'icon:b2n6d', 'place:b2n6d'])
    })

    it('goes with its Node when the Node is deleted, and marks a page that was not a Mind Map', () => {
        const after = apply(MAP, iconNodes(MAP, [4], 'database').changes)
        expect(recordKeysNaming(readMapBlock(after)!, new Set(['b2n6d']))).toContain('icon:b2n6d')
        const plain = apply(PAGE, iconNodes(PAGE, [3], 'cloud', seeded(2)).changes)
        expect(plain.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
    })

    it('is given to a Node with no words, and not to one that can carry no id', () => {
        const empty = ['- Garden', '  - ']
        const after = apply(empty, iconNodes(empty, [1], 'database', seeded(3)).changes)
        expect(after.find((line) => /^ {2}- {2}\^\w{5}$/.test(line))).toBeDefined()
        expect(mapParts(after).icons).toBe(1)
        const picture = ['- ![Plan](../assets/plan.png)']
        expect(iconNodes(picture, [0], 'database').changes).toEqual([])
    })

    it('keeps a name the table of icons does not have, as written, through a change to another record', () => {
        const unknown = [...MAP.slice(0, -1), '- {icon: b2n6d, v: 1, name: an-icon-of-a-later-build}', '```']
        const after = apply(unknown, fillNodes(unknown, [5], '#7dd3fc', seeded(4)).changes)
        expect(after).toContain('- {icon: b2n6d, v: 1, name: an-icon-of-a-later-build}')
        expect(readMapBlock(after)!.damaged).toEqual([])
        expect(icons(after).get(4)).toBe('an-icon-of-a-later-build')
    })

    it('reads the same after it is written, for any name and any Node', () => {
        fc.assert(
            fc.property(fc.constantFrom(3, 4, 5, 6), fc.constantFrom('database', 'brand-postgresql', 'x', 'no', '12', 'an-icon-of-a-later-build'), fc.integer({ min: 1, max: 9999 }), (line, name, seed) => {
                const after = apply(MAP, iconNodes(MAP, [line], name, seeded(seed)).changes)
                const node = after.findIndex((text) => text === MAP[line] || text.startsWith(`${MAP[line]} ^`))
                expect(icons(after).get(node)).toBe(name)
                expect(readMapBlock(after)!.damaged).toEqual([])
                // And taken away, the page is as it was but for the id the Node was named by.
                const back = apply(after, iconNodes(after, [node], null).changes)
                expect(mapParts(back).icons).toBe(0)
                expect(back.map((text) => text.replace(/ \^\w{5}$/, ''))).toEqual(MAP.map((text) => text.replace(/ \^\w{5}$/, '')))
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 200) },
        )
    })
})
