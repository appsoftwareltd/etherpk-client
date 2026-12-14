import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { deriveDoc, type DerivedRows } from './index-derive'

/**
 * A [[Mind Map]]'s written ids (` ^w9x3f`, ADR 0238) in the [[Derived Index]]: over any outline, a
 * Mind Map whose bullets carry ids is read exactly as the same page with the ids taken off its
 * bullets (every label, every task and what Search reads), while each block keeps its lines and its
 * text as written. Read as any other page, the ids are a person's letters and stay in every label.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261212 : Number(seed) }
}

const WORDS = ['water', 'the', 'beans', 'Garden', '[[Shed]]', 'sharpen', 'spade', '#bug', 'seeds', '`^k3j9a`']
const words = fc.array(fc.constantFrom(...WORDS), { minLength: 1, maxLength: 4 }).map((list) => list.join(' '))
const id = fc.stringMatching(/^[a-z][a-z0-9]{4}$/)
/** No id, one, or the run two devices leave. */
const ids = fc.array(id, { maxLength: 2 }).map((list) => list.map((each) => ` ^${each}`).join(''))

const STARTS = ['- ', '- [ ] ', '- [x] ', '- [ ] #P1 ', '- [ ] #W #D-2026-12-12 ']

/** An outline of bullets and tasks, each with or without ids, and a paragraph or heading here and there that ends like one. */
const outline = fc
    .array(fc.record({ step: fc.integer({ min: -2, max: 1 }), kind: fc.constantFrom('bullet', 'bullet', 'bullet', 'continued', 'prose', 'heading'), start: fc.constantFrom(...STARTS), words, ids }), { minLength: 1, maxLength: 12 })
    .map((items) => {
        const written: string[] = []
        const bare: string[] = []
        let level = 0
        for (const item of items) {
            level = Math.max(0, level + item.step)
            const pad = '  '.repeat(level)
            if (item.kind === 'prose' || item.kind === 'heading') {
                // Not a bullet, so what looks like an id is its own text on a Mind Map too.
                const line = `${item.kind === 'heading' ? '# ' : ''}${item.words}${item.ids}`
                written.push('', line, '')
                bare.push('', line, '')
                level = 0
                continue
            }
            written.push(`${pad}${item.start}${item.words}${item.ids}`)
            bare.push(`${pad}${item.start}${item.words}`)
            if (item.kind === 'continued') {
                // A continuation line is not where an id is written, so it is kept as it is.
                written.push(`${pad}  more ${item.words}${item.ids}`)
                bare.push(`${pad}  more ${item.words}${item.ids}`)
            }
        }
        return { written: written.join('\n'), bare: bare.join('\n') }
    })

/** What the views show of a derivation: each block's label, the tasks, and what Search reads for each block. */
function shown(rows: DerivedRows) {
    return {
        labels: rows.blocks.map((block) => block.label),
        tasks: rows.tasks,
        search: rows.blocks.map((block) => rows.searchText.get(block.localId) ?? block.text),
        taskConcepts: rows.taskConcepts,
    }
}

/** Where each block is and what it holds, which a written id never changes. */
function stored(rows: DerivedRows) {
    return { blocks: rows.blocks.map(({ label: _label, ...block }) => block), links: rows.links }
}

describe('written ids in the Derived Index', () => {
    it('a Mind Map is read as the same page with the ids taken off its bullets', () => {
        fc.assert(
            fc.property(outline, ({ written, bare }) => {
                expect(shown(deriveDoc(written, { mindMap: true }))).toEqual(shown(deriveDoc(bare)))
            }),
            fuzz(300),
        )
    })

    it('each block of a Mind Map keeps its lines, its text and its links as written', () => {
        fc.assert(
            fc.property(outline, ({ written }) => {
                expect(stored(deriveDoc(written, { mindMap: true }))).toEqual(stored(deriveDoc(written)))
            }),
            fuzz(300),
        )
    })

    it('a page that is no Mind Map keeps every id in its labels', () => {
        fc.assert(
            fc.property(outline, ({ written }) => {
                const { blocks } = deriveDoc(written)
                for (const block of blocks) expect(block.text.split('\n', 1)[0].endsWith(block.label)).toBe(true)
            }),
            fuzz(300),
        )
    })
})
