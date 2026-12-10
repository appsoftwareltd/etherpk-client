/**
 * Property tests over the Inline Math scan, `scanInlineMath` (Editor Content Rules → Rendered fences
 * and Inline Math). The rows in `outliner-keymap.rules.test.ts` pin the documented cases one at a
 * time; these state Pandoc's rule as sentences that must hold for any line, and let fast-check look
 * for a line that breaks them.
 *
 * The generated lines are made of the characters the rule turns on: dollars, digits, spaces,
 * backslashes and backticks, between words and prices.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { scanInlineMath } from './math-inline-core'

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

// ── Generators ───────────────────────────────────────────────────────────────────────────────

/** A piece of a line, weighted towards the characters the rule decides on. */
const pieceArb = fc.oneof(
    { weight: 6, arbitrary: fc.constantFrom('$', '$', ' ', 'a', 'x', '1', '0.40', '\\', '`', ',', '.', '^2', '{', '}') },
    { weight: 2, arbitrary: fc.constantFrom('the seeds', 'cost', 'water the beans', '$5', '$10', '$0.40', 'E=mc^2', '\\$') },
)
const lineArb = fc.array(pieceArb, { maxLength: 24 }).map((pieces) => pieces.join(''))

/** A price: a dollar and digits, perhaps with pence. */
const priceArb = fc.tuple(fc.integer({ min: 0, max: 99999 }), fc.option(fc.integer({ min: 0, max: 99 }))).map(([pounds, pence]) => (pence === null ? `$${pounds}` : `$${pounds}.${String(pence).padStart(2, '0')}`))
const wordsArb = fc.constantFrom('', ' ', ' the seeds cost ', ', and the shed ', ' each, ', ' per packet at the stall by the gate ')

/** TeX with no dollar, backtick or backslash, and no space at either end. */
const texArb = fc
    .array(fc.constantFrom('a', 'x', '1', '=', '+', ' ', '^', '{', '}', '_', '(', ')'), { minLength: 1, maxLength: 12 })
    .map((chars) => chars.join(''))
    .filter((tex) => tex.trim() === tex && tex.length > 0)
/** Plain words around a formula: no dollar, backtick or backslash. */
const plainArb = fc.array(fc.constantFrom('a', 'b', ' ', '1', ',', '.'), { maxLength: 10 }).map((chars) => chars.join(''))

function isEscaped(line: string, index: number): boolean {
    let backslashes = 0
    for (let i = index - 1; i >= 0 && line[i] === '\\'; i--) backslashes++
    return backslashes % 2 === 1
}

describe('scanInlineMath, over any line', () => {
    it('a line of prices and words is never maths, however many prices it holds', () => {
        fc.assert(
            fc.property(fc.array(fc.tuple(wordsArb, priceArb), { maxLength: 6 }), wordsArb, (pairs, tail) => {
                const line = `- ${pairs.map(([words, price]) => `${words}${price}`).join('')}${tail}`
                expect(scanInlineMath(line)).toEqual([])
            }),
            fuzz(500),
        )
    })

    it('every span it finds keeps the rule: a non-space inside each dollar, no digit after the closing one, no dollar touching either', () => {
        fc.assert(
            fc.property(lineArb, (line) => {
                let last = 0
                for (const span of scanInlineMath(line)) {
                    const close = span.to - 1
                    expect(span.from).toBeGreaterThanOrEqual(last)
                    expect(line[span.from]).toBe('$')
                    expect(line[close]).toBe('$')
                    expect(span.tex).toBe(line.slice(span.from + 1, close))
                    expect(isEscaped(line, span.from)).toBe(false)
                    expect(isEscaped(line, close)).toBe(false)
                    expect(line[span.from + 1]).toMatch(/\S/)
                    expect(line[close - 1]).toMatch(/\S/)
                    expect(line[span.to] ?? '').not.toMatch(/[0-9]/)
                    expect(line[span.from - 1] === '$' && !isEscaped(line, span.from - 1)).toBe(false)
                    expect(line[span.to]).not.toBe('$')
                    expect(span.tex.length).toBeGreaterThan(0)
                    // The closing dollar is the first unescaped one after the opening dollar (one in inline code aside).
                    if (!span.tex.includes('`')) for (let i = span.from + 1; i < close; i++) expect(line[i] === '$' && !isEscaped(line, i)).toBe(false)
                    last = span.to
                }
            }),
            fuzz(2000),
        )
    })

    it('a formula with spaces around it on a line of plain words is one span holding its TeX', () => {
        fc.assert(
            fc.property(plainArb, texArb, plainArb, (before, tex, after) => {
                const line = `${before} $${tex}$ ${after}`
                expect(scanInlineMath(line).map((span) => span.tex)).toEqual([tex])
            }),
            fuzz(500),
        )
    })
})
