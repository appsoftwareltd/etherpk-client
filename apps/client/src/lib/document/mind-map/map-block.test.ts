import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { applyLinesEdits, formatRecord, mapBlockBroken, type MapRecord, parseRecord, readMapBlock, recordKey, removeRecord, SIDES, writeRecord } from './map-block'

const PAGE = [
    '- Garden plan',
    '  - Beans ^b2n6d',
    '  - Wheelbarrow ^w9x3f',
    '- Ideas for next year ^p0q2z',
    '',
    '```mindmap.map',
    '- {map: 1, layout: right}',
    '- {place: p0q2z, v: 3, px: 620, py: 240}',
    '- {link: e4h8s, v: 1, from: b2n6d, to: w9x3f, label: carry}',
    '- {ink: s5v0g, v: 1, node: b2n6d, tool: pen, colour: red, width: 2.4, d: "0 0 30 40 52 -11"}',
    '- {move: s5v0g, v: 2, dx: 14, dy: -6, scale: 1.2, turn: 15}',
    '```',
]

describe('reading the Mind Map Block (ADR 0238)', () => {
    it('reads each record by its kind and id', () => {
        const block = readMapBlock(PAGE)!
        expect(block.start).toBe(5)
        expect(block.end).toBe(11)
        expect(block.records.get('place:p0q2z')).toEqual({ kind: 'place', id: 'p0q2z', v: 3, px: 620, py: 240 })
        expect(block.records.get('link:e4h8s')).toMatchObject({ from: 'b2n6d', to: 'w9x3f', label: 'carry' })
        expect(block.records.get('ink:s5v0g')).toMatchObject({ node: 'b2n6d', d: '0 0 30 40 52 -11' })
        expect(block.records.get('move:s5v0g')).toMatchObject({ dx: 14, scale: 1.2 })
        expect(block.damaged).toEqual([])
    })

    it('keeps the line with the highest v when two devices wrote one record, the text breaking a tie', () => {
        const lines = ['```mindmap.map', '- {place: a1, v: 2, px: 1, py: 1}', '- {place: a1, v: 3, px: 9, py: 9}', '- {place: b2, v: 1, px: 5, py: 5}', '- {place: b2, v: 1, px: 4, py: 4}', '```']
        const block = readMapBlock(lines)!
        expect(block.records.get('place:a1')).toMatchObject({ px: 9 })
        expect(block.records.get('place:b2')).toMatchObject({ px: 5 })
        expect(block.linesOf.get('place:a1')).toEqual([1, 2])
    })

    it('reports a line that does not read as a record, and keeps it', () => {
        const lines = ['```mindmap.map', '- {place: a1, v: 2, px: 1}', 'not a record', '- {link: l1, v: 1, from: a, to: b', '- {kind: x}', '```']
        expect(readMapBlock(lines)!.damaged.map((d) => d.line)).toEqual([1, 2, 3, 4])
    })

    it('a page with no block has none', () => {
        expect(readMapBlock(['- Garden'])).toBeNull()
    })
})

describe('writing a record', () => {
    it('raises v past every line of its key and replaces them with one line', () => {
        const lines = ['```mindmap.map', '- {place: a1, v: 2, px: 1, py: 1}', '- {place: a1, v: 3, px: 9, py: 9}', '```']
        const { edits, written } = writeRecord(lines, { kind: 'place', id: 'a1', v: 0, px: 5, py: 6 })
        expect(written.v).toBe(4)
        expect(applyLinesEdits(lines, edits)).toEqual(['```mindmap.map', '- {place: a1, v: 4, px: 5, py: 6}', '```'])
    })

    it('adds a new record before the closer, and a block at the end of a page that has none', () => {
        const added = applyLinesEdits(PAGE, writeRecord(PAGE, { kind: 'place', id: 'b2n6d', v: 0, px: 1, py: 2 }).edits)
        expect(added.at(-2)).toBe('- {place: b2n6d, v: 1, px: 1, py: 2}')
        expect(applyLinesEdits(['- Garden'], writeRecord(['- Garden'], { kind: 'map', id: 'map', v: 1, layout: 'right' }).edits)).toEqual(['- Garden', '', '```mindmap.map', '- {map: 1, layout: right}', '```'])
    })

    it('removes every line of a record', () => {
        expect(readMapBlock(applyLinesEdits(PAGE, removeRecord(PAGE, 'link:e4h8s')))!.records.has('link:e4h8s')).toBe(false)
    })

    it('never writes a key a YAML 1.1 reader takes for a boolean', () => {
        const all: MapRecord[] = [...readMapBlock(PAGE)!.records.values()]
        for (const record of all) expect(formatRecord(record)).not.toMatch(/[{,] (on|off|y|n|yes|no):/)
    })
})

const idArb = fc.stringMatching(/^[a-z0-9]{1,8}$/)
const numArb = fc.double({ min: -5000, max: 5000, noNaN: true }).map((n) => Math.round(n * 100) / 100 + 0)
const pinArb = fc.option(
    fc.record({ side: fc.constantFrom(...SIDES), at: fc.integer({ min: 0, max: 100 }).filter((n) => n !== 50).map((n) => n / 100) }, { requiredKeys: ['side'] }),
    { nil: null },
)
const recordArb: fc.Arbitrary<MapRecord> = fc.oneof(
    fc.record({ kind: fc.constant('place' as const), id: idArb, v: fc.nat(50), px: numArb, py: numArb }),
    fc.record({ kind: fc.constant('stack' as const), id: idArb, v: fc.nat(50), z: fc.integer({ min: -1000, max: 1000 }).filter((z) => z !== 0) }),
    fc.record({ kind: fc.constant('fill' as const), id: idArb, v: fc.nat(50), colour: fc.constantFrom('#7dd3fc', '#fcd34d', '#000000', '#ffffff') }),
    // A name the table has, names it does not, and names a YAML reader could take for something else.
    fc.record({ kind: fc.constant('icon' as const), id: idArb, v: fc.nat(50), name: fc.oneof(fc.constantFrom('database', 'brand-postgresql', 'stack-2', 'x', 'made-up-name', 'null', 'true', 'no', '2fa', '12', 'on'), fc.stringMatching(/^[a-z0-9]{1,6}(-[a-z0-9]{1,6}){0,3}$/)) }),
    fc.record({ kind: fc.constant('move' as const), id: idArb, v: fc.nat(50), dx: numArb, dy: numArb, scale: numArb, turn: numArb }),
    fc
        .tuple(
            fc.record(
                { kind: fc.constant('link' as const), id: idArb, v: fc.nat(50), from: idArb, to: idArb, label: fc.string({ maxLength: 20 }).filter((s) => !s.includes('\n')) },
                { requiredKeys: ['kind', 'id', 'v', 'from', 'to'] },
            ),
            pinArb,
            pinArb,
        )
        // An end is pinned to a side, with a place along it only where that is not the side's middle.
        .map(([link, from, to]) => ({
            ...link,
            ...(from ? { fromSide: from.side, ...(from.at === undefined ? {} : { fromAt: from.at }) } : {}),
            ...(to ? { toSide: to.side, ...(to.at === undefined ? {} : { toAt: to.at }) } : {}),
        })),
    fc.record(
        {
            kind: fc.constant('ink' as const),
            id: idArb,
            v: fc.nat(50),
            node: idArb,
            tool: fc.constantFrom('pen' as const, 'highlighter' as const),
            colour: fc.constantFrom('red', 'blue', '#16a34a', 'off', 'yes', 'null'),
            width: numArb,
            d: fc.array(numArb, { maxLength: 8 }).map((n) => n.join(' ')),
        },
        { requiredKeys: ['kind', 'id', 'v', 'tool', 'colour', 'width', 'd'] },
    ),
)

describe('a record’s line', () => {
    it('reads back as the record it was written from', () => {
        fc.assert(
            fc.property(recordArb, (record) => {
                const line = formatRecord(record)
                expect(line).not.toContain('\n')
                expect(parseRecord(line)).toEqual(record)
                expect(recordKey(parseRecord(line)!)).toBe(recordKey(record))
            }),
            { seed: 20261210, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 500) },
        )
    })
})

describe('a `link` record’s pinned ends', () => {
    it('reads each end’s side, and its place along the side from 0 to 1, the middle when none is written', () => {
        expect(parseRecord('- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, fromSide: top, fromAt: 0.25, toSide: left}')).toEqual({ kind: 'link', id: 'l1abc', v: 1, from: 'aaaaa', to: 'bbbbb', fromSide: 'top', fromAt: 0.25, toSide: 'left' })
        // The middle is not written, and is not kept when it is.
        expect(parseRecord('- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, toSide: bottom, toAt: 0.5}')).toEqual({ kind: 'link', id: 'l1abc', v: 1, from: 'aaaaa', to: 'bbbbb', toSide: 'bottom' })
        expect(formatRecord({ kind: 'link', id: 'l1abc', v: 1, from: 'aaaaa', to: 'bbbbb', fromSide: 'right', toSide: 'top', toAt: 0.8 })).toBe('- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, fromSide: right, toSide: top, toAt: 0.8}')
    })

    it('reads a place past the side’s ends as the end, and a place or a side it cannot read as an end the map places', () => {
        expect(parseRecord('- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, fromSide: top, fromAt: 4, toSide: left, toAt: -1}')).toMatchObject({ fromSide: 'top', fromAt: 1, toSide: 'left', toAt: 0 })
        // A place with no side, a side that is no side, and a place that is no number: the Connector still reads.
        const loose = parseRecord('- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, fromAt: 0.3, toSide: middle, toAt: far}')
        expect(loose).toEqual({ kind: 'link', id: 'l1abc', v: 1, from: 'aaaaa', to: 'bbbbb' })
        expect(parseRecord('- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, fromSide: top, fromAt: far}')).toEqual({ kind: 'link', id: 'l1abc', v: 1, from: 'aaaaa', to: 'bbbbb', fromSide: 'top' })
    })
})

describe('a `fill` record', () => {
    it('reads a colour as #rrggbb, in lower case, and nothing else', () => {
        expect(parseRecord('- {fill: b2n6d, v: 1, colour: "#7DD3FC"}')).toEqual({ kind: 'fill', id: 'b2n6d', v: 1, colour: '#7dd3fc' })
        for (const colour of ['red', '"#7dd"', '"7dd3fc"', '"#7dd3fcff"', '12']) expect(parseRecord(`- {fill: b2n6d, v: 1, colour: ${colour}}`)).toBeNull()
        expect(parseRecord('- {fill: b2n6d, v: 1}')).toBeNull()
    })
})

describe('an `icon` record', () => {
    it('reads any name spelled as one, whether or not the table of icons has it', () => {
        expect(parseRecord('- {icon: b2n6d, v: 1, name: database}')).toEqual({ kind: 'icon', id: 'b2n6d', v: 1, name: 'database' })
        expect(parseRecord('- {icon: b2n6d, v: 2, name: an-icon-of-a-later-build}')).toEqual({ kind: 'icon', id: 'b2n6d', v: 2, name: 'an-icon-of-a-later-build' })
        expect(formatRecord({ kind: 'icon', id: 'b2n6d', v: 1, name: 'brand-postgresql' })).toBe('- {icon: b2n6d, v: 1, name: brand-postgresql}')
    })

    it('is a damaged line with a name that is not spelled as one, or with none', () => {
        for (const name of ['Database', '"data base"', 'a--b', '-a', '12', 'true', '"<svg>"', `"${'a'.repeat(65)}"`]) expect(parseRecord(`- {icon: b2n6d, v: 1, name: ${name}}`), name).toBeNull()
        expect(parseRecord('- {icon: b2n6d, v: 1}')).toBeNull()
    })

    it('writes a name a YAML reader would take for a number or a boolean in quotes', () => {
        for (const name of ['12', 'true', 'no', 'null', '2fa']) {
            const line = formatRecord({ kind: 'icon', id: 'b2n6d', v: 1, name })
            expect(line).toBe(`- {icon: b2n6d, v: 1, name: "${name}"}`)
            expect(parseRecord(line)).toEqual({ kind: 'icon', id: 'b2n6d', v: 1, name })
        }
    })
})

describe('a `stack` record', () => {
    it('reads as a whole number other than zero, and is a damaged line otherwise', () => {
        expect(parseRecord('- {stack: b2n6d, v: 1, z: -3}')).toEqual({ kind: 'stack', id: 'b2n6d', v: 1, z: -3 })
        // Zero is what having no record means, and a half step orders nothing.
        for (const z of ['0', '1.5', 'front', '99999999']) expect(parseRecord(`- {stack: b2n6d, v: 1, z: ${z}}`)).toBeNull()
        expect(parseRecord('- {stack: b2n6d, v: 1}')).toBeNull()
    })
})

describe('an `ink` record’s colour', () => {
    const ink = (colour: string) => parseRecord(`- {ink: s5v0g, v: 1, tool: pen, colour: ${JSON.stringify(colour)}, width: 2, d: "0 0 1 1"}`)

    it('is a hex colour or a colour’s name, and a line with anything else does not read', () => {
        for (const colour of ['#dc2626', '#DC2626', '#f00', '#dc262680', 'red', 'rebeccapurple']) expect(ink(colour)).toMatchObject({ colour })
        for (const colour of ['url(https://example.com/paint.svg#p)', 'red; stroke-width: 900', 'var(--gk-accent)', 'rgb(1 2 3)', '#12', '', 'Red Dwarf']) expect(ink(colour)).toBeNull()
    })
})

describe('a number in a record’s line', () => {
    it('is written finite however large it is, and reads back', () => {
        const line = formatRecord({ kind: 'place', id: 'p0q2z', v: 1, px: 1.8e306, py: -1.8e306 })
        expect(line).not.toMatch(/Infinity|NaN/)
        expect(parseRecord(line)).toMatchObject({ px: 1.8e306, py: -1.8e306 })
    })

    it('that is no number at all is refused by the writer', () => {
        expect(() => formatRecord({ kind: 'place', id: 'p0q2z', v: 1, px: Number.NaN, py: 0 })).toThrow(/finite/)
        expect(() => formatRecord({ kind: 'place', id: 'p0q2z', v: 1, px: 0, py: Number.POSITIVE_INFINITY })).toThrow(/finite/)
    })
})

describe('a fenced `mindmap.map` block inside a bullet', () => {
    const inBullet = ['- Garden', '  ```mindmap.map', '  - {map: 9, layout: down}', '  - {place: s2222, v: 9, px: 5, py: 5}', '  ```', '- Shed ^s2222']

    it('is that bullet’s code, not the page’s Mind Map Block: the map’s block stands at column 0', () => {
        expect(readMapBlock(inBullet)).toBeNull()
        expect(mapBlockBroken(inBullet)).toBe(false)
        const page = [...inBullet, '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 1, py: 2}', '```']
        const block = readMapBlock(page)!
        expect([block.start, block.end]).toEqual([7, 10])
        expect(block.others).toEqual([])
        expect(block.records.get('place:s2222')).toMatchObject({ v: 1, px: 1 })
        expect(block.records.get('map:map')).toMatchObject({ layout: 'right' })
    })

    it('gets no record written into it: a page with no block of its own gets one at its end', () => {
        const { edits } = writeRecord(inBullet, { kind: 'place', id: 's2222', v: 0, px: 3, py: 4 })
        expect(applyLinesEdits(inBullet, edits).slice(6)).toEqual(['', '```mindmap.map', '- {place: s2222, v: 1, px: 3, py: 4}', '```'])
    })
})

describe('a Mind Map Block with no closing line', () => {
    const whole = ['- Garden', '', '```mindmap.map', '- {map: 1, layout: right}', '```']

    it('is told apart from a whole block and from a page with none', () => {
        expect(mapBlockBroken(whole)).toBe(false)
        expect(mapBlockBroken(['- Garden'])).toBe(false)
        // A character typed after the closing fence: the block is never closed, and its records read as bullets.
        expect(mapBlockBroken([...whole.slice(0, -1), '```-'])).toBe(true)
        expect(mapBlockBroken(whole.slice(0, -1))).toBe(true)
        expect(readMapBlock([...whole.slice(0, -1), '```-'])).toBeNull()
    })

    it('leaves an opening line quoted in another code block alone', () => {
        expect(mapBlockBroken(['````markdown', '```mindmap.map', '- {map: 1, layout: right}', '````'])).toBe(false)
    })

    it('a bullet whose words are the block’s opening line is words, and does not stop the map', () => {
        const page = ['- Garden', '  - ```mindmap.map', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 1, py: 2}', '```']
        expect(mapBlockBroken(page)).toBe(false)
        expect(readMapBlock(page)!.records.has('place:s2222')).toBe(true)
    })
})
