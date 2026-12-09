import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fencedBlocks, linesInFencedBlocks } from './fenced-code'
import { journalPlacement } from './journal-placement'
import { frontmatterLineOffset } from './reveal'

/**
 * Whatever today's journal entry holds, a new Task or Flashcard is written under the entry's first
 * top-level Block linking its concept alone, or under a new one at the end, and nothing that was in
 * the entry is changed or moved. A second item for the same concept never starts a second Block.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

/** Garden, with Plot as an alias of it. */
const isGarden = (name: string) => ['garden', 'plot'].includes(name.trim().toLowerCase())

/** The lines an entry is made of: the concept's Block under its names, other Blocks, nested lines, prose, blank lines and fences holding look-alikes. */
const entryLine = fc.constantFrom(
    '- [[Garden]]',
    '- [[plot]]',
    '- [[Kitchen]]',
    '- talked about [[Garden]]',
    '  - [[Garden]]',
    '  - water the beans',
    '    - twice',
    '- [ ] wipe the shelves',
    'some prose',
    '',
    '```',
    '# Shed',
)

const entry = fc
    .tuple(fc.boolean(), fc.array(entryLine, { maxLength: 14 }), fc.boolean())
    .map(([frontmatter, lines, endsWithNewline]) => (frontmatter ? '---\ntitle: 2026-11-03\n---\n' : '') + lines.join('\n') + (endsWithNewline && lines.length > 0 ? '\n' : ''))

/** An item and what is nested under it, at the left margin. */
const item = fc.constantFrom(['- [ ] #P1 Build the shed', '  - measure the floor'], ['- When do beans want water? [[Flashcard]]'], ['- [ ] sow the peas'])

const apply = (text: string, change: { from: number; to: number; insert: string }) => text.slice(0, change.from) + change.insert + text.slice(change.to)

/** The top-level Blocks, outside fences and past the frontmatter, that hold a link to Garden and nothing else. */
function gardenBlocks(text: string): number[] {
    const lines = text.split('\n')
    const fenced = linesInFencedBlocks(fencedBlocks(lines))
    const start = frontmatterLineOffset(text)
    return lines.flatMap((line, i) => (i >= start && !fenced.has(i) && /^- \[\[([^\]]+)\]\]$/.test(line) && isGarden(/^- \[\[([^\]]+)\]\]$/.exec(line)![1]) ? [i] : []))
}

/** The lines of `after` with the item's lines taken out: what was there before, if nothing else changed. */
function withoutItem(after: string, at: number, count: number): string[] {
    const lines = after.split('\n')
    lines.splice(at, count)
    return lines
}

describe('journalPlacement', () => {
    it('only adds lines: everything the entry held stays, in order', () => {
        fc.assert(
            fc.property(entry, item, fc.boolean(), (text, lines, withConcept) => {
                const placement = journalPlacement(text, withConcept ? 'Garden' : null, isGarden, lines)
                expect(placement.from).toBe(placement.to)
                const after = apply(text, placement)
                // Every line before is still there, in order: the after text is the before text with lines inserted.
                const before = text.split('\n').filter((line) => line !== '')
                const kept = after.split('\n').filter((line) => line !== '')
                let at = 0
                for (const line of kept) if (at < before.length && line === before[at]) at++
                expect(at).toBe(before.length)
            }),
            fuzz(400),
        )
    })

    it("puts the item, nested one level, under the first top-level Block linking the concept alone, and says where its first line is", () => {
        fc.assert(
            fc.property(entry, item, (text, lines) => {
                const placement = journalPlacement(text, 'Garden', isGarden, lines)
                const after = apply(text, placement)
                const body = frontmatterLineOffset(after)
                const all = after.split('\n')
                const first = body + placement.line
                expect(all[first]).toBe(placement.text)
                expect(placement.text).toBe(`  ${lines[0]}`)
                // The item's lines follow its first, each one level deeper than written.
                for (let i = 1; i < lines.length; i++) expect(all[first + i]).toBe(`  ${lines[i]}`)
                // Its parent is a Block linking Garden alone: the first such Block when the entry had one.
                const existing = gardenBlocks(text)
                let parent = first - 1
                while (parent >= 0 && all[parent].startsWith(' ')) parent--
                expect(gardenBlocks(after)).toContain(parent)
                if (existing.length > 0) expect(parent).toBe(existing[0])
                // The item is the parent's last child: the next line, if any, is no deeper than the parent.
                const next = all[first + lines.length]
                if (next !== undefined && next !== '') expect(next.startsWith(' ')).toBe(false)
            }),
            fuzz(400),
        )
    })

    it('never starts a second Block for a concept: two items for one concept share one', () => {
        fc.assert(
            fc.property(entry, item, item, (text, one, two) => {
                const once = apply(text, journalPlacement(text, 'Garden', isGarden, one))
                const twice = apply(once, journalPlacement(once, 'Garden', isGarden, two))
                expect(gardenBlocks(twice).length).toBe(gardenBlocks(once).length)
                expect(gardenBlocks(once).length).toBe(Math.max(1, gardenBlocks(text).length))
            }),
            fuzz(400),
        )
    })

    it('writes an item with no concept at the top level, at the end', () => {
        fc.assert(
            fc.property(entry, item, (text, lines) => {
                const placement = journalPlacement(text, null, isGarden, lines)
                expect(placement.from).toBe(text.length)
                const after = apply(text, placement)
                const first = frontmatterLineOffset(after) + placement.line
                expect(after.split('\n')[first]).toBe(lines[0])
                expect(withoutItem(after, first, lines.length).join('\n').replace(/\n+$/, '')).toBe(text.replace(/\n+$/, ''))
            }),
            fuzz(400),
        )
    })
})
