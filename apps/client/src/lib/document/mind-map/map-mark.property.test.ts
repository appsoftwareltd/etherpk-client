/**
 * The `mindmap: true` mark over frontmatter blocks of many shapes (ADR 0238): keys in any order, in
 * flow and block styles, quoted and plain, with comments and blank lines between them, with LF or
 * CRLF endings. Whatever the block:
 *
 * - marking adds one line and changes no other;
 * - taking the mark off removes its line, wherever in the block it is, and changes no other;
 * - marking, then taking the mark off, gives the page back byte for byte.
 *
 * A block with no line between its delimiters is the one shape left out: once marked it holds the
 * mark alone, and such a block goes whole with the mark.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { TextChange } from '../types'
import { markChanges, unmarkChanges } from './map-records'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261212 : Number(seed) }
}

/** `text` with `changes` applied: offsets are of the text as it was. */
function apply(text: string, changes: readonly TextChange[]): string {
    const ordered = changes.map((change, i) => ({ change, i })).sort((a, b) => b.change.from - a.change.from || b.i - a.i)
    for (const { change } of ordered) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text
}

/** One key of a block, in each form a person or a tool may write it: the lines it takes. */
const KEYS: string[][][] = [
    [['title: Garden'], ['title: "Garden"'], ["title:   'Garden'"]],
    [['tags: [beans, peas]'], ['tags:', '- beans', '- peas'], ['tags:', '  - beans', '  - peas'], ['tags: [ beans ,  peas ]']],
    [["author: 'Sam Spade'"], ['author: Sam Spade # the gardener']],
    [['public: false'], ['public: "false"']],
    [['place: {bed: 3, row: 2}'], ['place:', '    bed: 3', '    row: 2']],
    [['summary: |', '  water the beans', '  then the peas'], ['summary: "water the beans: then the peas"']],
    [['publications: []'], ['publications:']],
    [['aliases: [Plot]'], ['aliases:', '  - "Plot"']],
    [['date: 2026-01-05'], ["date: '2026-01-05'"]],
]

/** A line between keys that says nothing: a comment or a blank line. */
const filler = fc.constantFrom('# About the garden', '#the shed', '', '  ')

/** The lines of a block: some of the keys, each in one of its forms, in any order, with fillers between them. */
const blockLines = fc
    .shuffledSubarray(KEYS)
    .chain((keys) => fc.tuple(...keys.map((forms) => fc.tuple(fc.constantFrom(...forms), fc.array(filler, { maxLength: 2 })))))
    .chain((keys) => fc.array(filler, { maxLength: 2 }).map((lead) => [...lead, ...keys.flatMap(([lines, after]) => [...lines, ...after])]))
    .filter((lines) => lines.length > 0)

/** Where the block's keys start: the places a line of its own can go without splitting a key's lines. */
function keyStarts(lines: readonly string[]): number[] {
    return [...lines.keys(), lines.length].filter((at) => at === lines.length || !/^(\s|-)/.test(lines[at]) || lines[at].trim() === '')
}

const BODY = ['- Garden', '  - Beans', '- Shed', '']

const page = (block: readonly string[], eol: string) => ['---', ...block, '---', ...BODY].join(eol)

describe('the Mind Map mark over frontmatter of any shape', () => {
    it('adds one line when it marks, and gives the page back when the mark is taken off', () => {
        fc.assert(
            fc.property(blockLines, fc.constantFrom('\n', '\r\n'), (block, eol) => {
                const text = page(block, eol)
                const mark = markChanges(text.split('\n'))
                const marked = apply(text, mark.changes)
                expect(marked).toBe(page([...block, 'mindmap: true'], eol))
                expect(mark.shift).toBe(1)
                expect(apply(marked, unmarkChanges(marked.split('\n')))).toBe(text)
            }),
            fuzz(300),
        )
    })

    it('takes the line of the mark alone, wherever in the block it is written', () => {
        fc.assert(
            fc.property(blockLines, fc.nat(), fc.constantFrom('\n', '\r\n'), fc.constantFrom('mindmap: true', 'mindmap:   true', 'mindmap: true # drawn'), (block, pick, eol, mark) => {
                const starts = keyStarts(block)
                const at = starts[pick % starts.length]
                const marked = page([...block.slice(0, at), mark, ...block.slice(at)], eol)
                expect(apply(marked, unmarkChanges(marked.split('\n')))).toBe(page(block, eol))
            }),
            fuzz(300),
        )
    })

    it('starts a block on a page with none, and takes it whole with the mark', () => {
        fc.assert(
            fc.property(fc.array(fc.constantFrom('- Garden', '  - Beans', '- Shed', 'water the beans', ''), { maxLength: 6 }), (body) => {
                const text = body.join('\n')
                const marked = apply(text, markChanges(body).changes)
                expect(marked).toBe(`---\nmindmap: true\n---\n${text}`)
                expect(apply(marked, unmarkChanges(marked.split('\n')))).toBe(text)
            }),
            fuzz(100),
        )
    })
})
