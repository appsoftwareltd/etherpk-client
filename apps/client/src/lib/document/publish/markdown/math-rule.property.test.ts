/**
 * The publisher reads inline maths exactly as the editor does: for any line, the formulas a
 * published page draws are the spans `scanInlineMath` finds, in order (Publishing → syntax table,
 * CONTEXT.md → Inline Math). KaTeX is replaced by a marker here, so the TeX each formula was given
 * can be read back from the page.
 */

import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'

import { scanInlineMath } from '../../view/augmentations/math-inline-core'
import { createDocumentRenderer } from './render'

vi.mock('katex', () => ({
    default: { renderToString: (tex: string) => `⟦${tex}⟧` },
}))

/**
 * A fixed seed keeps the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return {
        numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs),
        seed: seed === undefined ? 20261210 : Number(seed),
    }
}

/**
 * One line of a paragraph. It starts with a word, so markdown reads it as prose and not as a list
 * or a heading, and it leaves out what the two read differently for reasons other than maths: HTML,
 * entities, links, and the code spans whose backticks run two or more long or follow a backslash
 * (the editor's scan pairs single backticks).
 */
const lineArb = fc
    .array(fc.constantFrom('$', '$', '$', ' ', 'a', 'x', '1', '0.40', '\\', '`', ',', '.', '^2', '*', '_', '{', '}', '$5', '$10', 'E=mc^2', '\\$'), { maxLength: 24 })
    .map((pieces) => `w ${pieces.join('')}`)
    .filter((line) => !line.includes('``') && !line.includes('\\`'))

const renderer = createDocumentRenderer({ resolve: () => ({ href: '#', missing: false }), assetHref: () => null })

/** The TeX of each formula the published page draws, in order. */
function published(line: string): string[] {
    const { html } = renderer.render(line)
    return [...html.matchAll(/<span class="math math-inline">⟦([^⟧]*)⟧<\/span>/g)].map((match) => match[1])
}

describe('the publisher and the editor read inline maths the same', () => {
    it('the formulas on a published line are the spans the editor finds', () => {
        fc.assert(
            fc.property(lineArb, (line) => {
                // A trailing space is trimmed from a paragraph, which no span can end in.
                expect(published(line)).toEqual(scanInlineMath(line.trimEnd()).map((span) => span.tex))
            }),
            fuzz(1000),
        )
    })

    it('two dollars together are text on a published page, as in the editor', () => {
        expect(published('w $$x$$')).toEqual([])
        expect(published('w the seeds cost $0.40, and the shed $10')).toEqual([])
    })
})
