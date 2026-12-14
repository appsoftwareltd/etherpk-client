/**
 * A [[Mind Map]]'s written ids through the importers that rewrite a page's lines (ADR 0238). Over
 * any outline of bullets and tasks, written the way Obsidian, Logseq and AS Notes pages are (links,
 * embeds, emoji task metadata, tags, code spans), on a page whose frontmatter says `mindmap: true`:
 *
 * - every line ends with the ids it ended with, in the order written, and no line gains one;
 * - the Mind Map Block comes across byte for byte;
 * - the page is still a Mind Map.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `DOCUMENT_FUZZ_SEED=<n>` (any integer) and optionally `DOCUMENT_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { isMindMapText } from '#lib/document/mind-map/map-picture.js'
import { writtenIdsOf } from '#lib/document/mind-map/written-id.js'
import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'

import { convertSource } from './convert'
import type { ImportFormat, SourceFile } from './types'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261212 : Number(seed) }
}

const src = (path: string, content: string): SourceFile => ({ path, data: new Blob([content]) })

const WORDS = ['Sharpen', 'the', 'spade', 'Beans', '[[Shed]]', '[[Shed|the shed]]', '![[Shed]]', '[plot](Shed.md)', '#garden', '#P2', '`a ^k3j9a`', '📅 2026-01-05', '⏫', '==ripe==', '2^10', '((later))']
const MARKERS = ['- ', '- [ ] ', '- [x] ', '- TODO ', '- [/] ']

const id = fc.stringMatching(/^[a-z][a-z0-9]{4}$/)

/** One line of the outline: its indentation, its marker, its words, and the ids it ends with. */
const outlineLine = fc
    .record({
        step: fc.integer({ min: -2, max: 1 }),
        marker: fc.constantFrom(...MARKERS),
        words: fc.array(fc.constantFrom(...WORDS), { maxLength: 4 }),
        ids: fc.array(id, { maxLength: 2 }),
    })
    .map(({ step, marker, words, ids }) => ({ step, text: `${marker}${words.join(' ')}${ids.map((each) => ` ^${each}`).join('')}` }))

const outline = fc.array(outlineLine, { minLength: 1, maxLength: 8 }).map((items) => {
    let level = 0
    return items.map(({ step, text }, i) => {
        level = i === 0 ? 0 : Math.max(0, Math.min(level + 1, level + step))
        return '  '.repeat(level) + text
    })
})

const BLOCK = ['```mindmap.map', '- {map: 1, layout: right}', '- {place: w9x3f, v: 1, px: 620, py: 240}', '- {link: e4h8s, v: 1, from: b2n6d, to: w9x3f, label: "carry #P1 [[Shed]] ^zzzzz"}', '```', ''].join('\n')

const FORMATS: Array<{ format: ImportFormat; files: (page: string) => SourceFile[] }> = [
    { format: 'obsidian', files: (page) => [src('.obsidian/app.json', '{}'), src('Garden.md', page), src('Shed.md', '- Shed\n')] },
    { format: 'markdown', files: (page) => [src('Garden.md', page), src('Shed.md', '- Shed\n')] },
    { format: 'asnotes', files: (page) => [src('.asnotes/index.json', '{}'), src('Garden.md', page), src('Shed.md', '- Shed\n')] },
    { format: 'logseq', files: (page) => [src('logseq/config.edn', '{}'), src('pages/Garden.md', page), src('pages/Shed.md', '- Shed\n')] },
    { format: 'etherpk', files: (page) => [src('etherpk/settings.json', '{}'), src('pages/Garden.md', page), src('pages/Shed.md', '- Shed\n')] },
]

describe('the written ids of a Mind Map through an import', () => {
    it('end the lines they ended, and the Mind Map Block is carried as written', async () => {
        await fc.assert(
            fc.asyncProperty(outline, fc.constantFrom(...FORMATS), async (lines, { format, files }) => {
                const page = `---\ntitle: Garden\nmindmap: true\n---\n${lines.join('\n')}\n\n${BLOCK}`
                const graph = await convertSource(files(page), format)
                const text = graph.documents.find((doc) => doc.concept === 'Garden')!.text
                expect(isMindMapText(text)).toBe(true)
                const body = parseFrontmatter(text).body
                const at = body.indexOf('```mindmap.map')
                expect(body.slice(at)).toBe(BLOCK)
                const out = body.slice(0, at).split('\n')
                expect(out.length).toBe(lines.length + 2)
                lines.forEach((line, i) => expect(writtenIdsOf(out[i]), `"${line}" became "${out[i]}"`).toEqual(writtenIdsOf(line)))
            }),
            fuzz(200),
        )
    })
})
