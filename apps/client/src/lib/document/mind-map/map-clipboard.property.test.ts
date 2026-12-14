/**
 * Properties of text pasted on a [[Mind Map]] (`map-clipboard.ts`): whatever the text holds, the
 * page's [[Mind Map Block]] after the paste is the one the map's own writers made. Pasted text never
 * brings a block of its own, an opening line of one, or a record.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fenceLineInfo } from '../fenced-code'
import type { TextChange } from '../types'
import { findMapBlocks, mapBlockBroken, readMapBlock } from './map-block'
import { pastedOutline, pasteOnCanvas, pasteUnder } from './map-clipboard'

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

const seeded = (seed: number) => () => {
    seed = (seed * 9301 + 49297) % 233280
    return seed / 233280
}

/** A page with a block, and one that is no Mind Map yet. */
const WITH_BLOCK = ['---', 'mindmap: true', '---', '- Garden', '  - Beans ^b2n6d', '- Shed', '', '```mindmap.map', '- {map: 1, layout: right}', '- {fill: b2n6d, v: 1, colour: "#7dd3fc"}', '```']
const PLAIN = ['- Garden', '  - Beans', '- Shed']

/** Lines a pasted text is made of: words, bullets, fences of every kind, and records. */
const LINE = fc.constantFrom(
    'Compost',
    '- Looks harmless',
    '- Peas ^p1111',
    '',
    '```mindmap.map',
    '```',
    '````',
    '````mindmap.map',
    '```js',
    '- ```mindmap.map',
    '- ```',
    '~~~mindmap.map',
    '- {map: 99, layout: down}',
    '- {ink: zzzzz, v: 1, tool: pen, colour: red, width: 40, d: "0 0 500 500"}',
    '- {fill: b2n6d, v: 9, colour: "#000000"}',
    '---',
    'mindmap: true',
)
const PASTED = fc.array(fc.tuple(fc.constantFrom(0, 1, 2, 3, 4, 6), LINE), { minLength: 1, maxLength: 14 }).map((lines) => lines.map(([indent, line]) => ' '.repeat(indent) + line).join('\n'))

/** The records a page reads, as their written keys and versions. */
const records = (lines: readonly string[]) => [...(readMapBlock(lines)?.records.entries() ?? [])].map(([key, record]) => `${key}@${record.v}`).sort()

describe('text pasted on a map, whatever it holds', { timeout: 120_000 }, () => {
    it('is an outline with no Mind Map Block and no opening line of one', () => {
        fc.assert(
            fc.property(PASTED, (text) => {
                const outline = pastedOutline(text)
                expect(findMapBlocks(outline)).toEqual([])
                expect(mapBlockBroken(outline)).toBe(false)
                // No line of it opens a block where it is written: not at its own column, nor indented under a Node.
                for (const line of outline) {
                    const fence = fenceLineInfo(line)
                    expect(fence !== null && !fence.bullet && fence.info === 'mindmap.map').toBe(false)
                }
            }),
            params(2000),
        )
    })

    it('pasted under a Node leaves the page’s block and its records as they were', () => {
        fc.assert(
            fc.property(PASTED, fc.constantFrom(WITH_BLOCK, PLAIN), fc.nat(), (text, page, pick) => {
                const outline = pastedOutline(text)
                fc.pre(outline.length > 0)
                const nodes = page.flatMap((line, i) => (/^\s*- /.test(line) && !line.includes('{') ? [i] : []))
                const after = apply(page, pasteUnder(page, nodes[pick % nodes.length], outline, [], seeded(pick)).changes)
                expect(findMapBlocks(after)).toHaveLength(findMapBlocks(page).length)
                expect(mapBlockBroken(after)).toBe(false)
                expect(records(after)).toEqual(records(page))
            }),
            params(1000),
        )
    })

    it('pasted on the canvas writes the places of its Nodes and no other record', () => {
        fc.assert(
            fc.property(PASTED, fc.constantFrom(WITH_BLOCK, PLAIN), fc.nat(), (text, page, seed) => {
                const outline = pastedOutline(text)
                fc.pre(outline.length > 0)
                const after = apply(page, pasteOnCanvas(page, outline, { x: 0, y: 0 }, 40, [], seeded(seed)).changes)
                // One block at most: the page's own, or the one the places are written into. A Node that can carry no id has no place.
                expect(findMapBlocks(after).length).toBeGreaterThanOrEqual(findMapBlocks(page).length)
                expect(findMapBlocks(after).length).toBeLessThanOrEqual(1)
                expect(mapBlockBroken(after)).toBe(false)
                const before = new Set(records(page))
                const added = records(after).filter((record) => !before.has(record))
                for (const record of added) expect(record).toMatch(/^(place:[a-z0-9]{5}@1|map:map@1)$/)
                for (const record of before) expect(records(after)).toContain(record)
            }),
            params(1000),
        )
    })
})
