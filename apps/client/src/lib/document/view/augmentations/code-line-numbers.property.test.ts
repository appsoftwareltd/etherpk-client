/**
 * Property tests for the numbers beside the lines of a [[Fenced Code Block]] (Editor Content Rules →
 * Fenced Code Blocks → Line numbers). `code-lines.test.ts` pins the count for one block; these state
 * the rule for any document the editor can hold, fences paired or stray, nested or under bullets.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fenceLineInfo } from '../../fenced-code'
import { panelFencedBlocks } from '../outliner-context'
import { editorFixture } from '../testing/editor-state-fixture'
import { codeLineNumbers } from './code-highlight'

/**
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return {
        numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs),
        seed: seed === undefined ? 20261203 : Number(seed),
    }
}

const indentArb = fc.constantFrom('', '', '  ', '  ', '    ', '      ')
const runArb = fc.constantFrom('```', '```', '````')
const infoArb = fc.constantFrom('', '', 'py', 'js')
const wordArb = fc.constantFrom('water the beans', 'Garden', 'return 1', '- x', '# c', '- [ ] buy seeds', 'if x:')

/** One line of text, weighted towards fence lines so that blocks form often. */
const lineArb: fc.Arbitrary<string> = fc.oneof(
    { weight: 4, arbitrary: fc.tuple(indentArb, runArb, infoArb).map(([i, r, info]) => `${i}${r}${info}`) },
    { weight: 1, arbitrary: fc.tuple(indentArb, runArb, infoArb).map(([i, r, info]) => `${i}- ${r}${info}`) },
    { weight: 3, arbitrary: fc.tuple(indentArb, wordArb).map(([i, w]) => `${i}${w}`) },
    { weight: 1, arbitrary: fc.tuple(indentArb, wordArb).map(([i, w]) => `${i}- ${w}`) },
    { weight: 2, arbitrary: fc.constantFrom('', '  ') },
)

/** A document and a caret line in it: which blocks are drawn can depend on the caret (a half-typed fence). */
const documentArb = fc
    .array(lineArb, { minLength: 1, maxLength: 16 })
    .chain((lines) => fc.tuple(fc.constant(lines), fc.nat({ max: lines.length - 1 })))

/** The editor's state over `lines`, the caret at the end of line `caret`. `|` is the fixture's caret. */
function stateOf(lines: string[], caret: number) {
    return editorFixture(lines.map((line, i) => (i === caret ? `${line}|` : line)).join('\n')).state
}

describe('the numbers beside a document\'s code', () => {
    it('count from 1 without a gap over the lines between the fences of each block drawn', () => {
        fc.assert(
            fc.property(documentArb, ([lines, caret]) => {
                const state = stateOf(lines, caret)
                const numbers = codeLineNumbers(state)
                const expected = new Map<number, number>()
                // No generated document has frontmatter or a rendered fence: every panel is a code block.
                for (const block of panelFencedBlocks(state)) {
                    let next = 1
                    for (let line = block.start + 1; line < block.end; line++) expected.set(line + 1, next++)
                }
                expect([...numbers].sort((a, b) => a[0] - b[0])).toEqual([...expected].sort((a, b) => a[0] - b[0]))
            }),
            fuzz(300),
        )
    })

    it('are never on the opening or closing fence of a block, and never outside one', () => {
        fc.assert(
            fc.property(documentArb, ([lines, caret]) => {
                const state = stateOf(lines, caret)
                const blocks = panelFencedBlocks(state)
                for (const line of codeLineNumbers(state).keys()) {
                    const holder = blocks.find((block) => block.start < line - 1 && line - 1 < block.end)
                    expect(holder, `line ${line} is numbered and is no block's code`).toBeDefined()
                }
                for (const block of blocks) {
                    expect(codeLineNumbers(state).has(block.start + 1)).toBe(false)
                    expect(codeLineNumbers(state).has(block.end + 1)).toBe(false)
                }
            }),
            fuzz(300),
        )
    })

    it('are never in the frontmatter, though it holds a fence pair of its own', () => {
        fc.assert(
            fc.property(documentArb, ([lines]) => {
                // A block scalar holding backticks: YAML, and no code block.
                const frontmatter = ['---', 'note: >', '  ```', '  x', '  ```', '---']
                const state = stateOf([...frontmatter, ...lines, 'end'], frontmatter.length + lines.length)
                for (const line of codeLineNumbers(state).keys()) expect(line, 'a numbered line of the frontmatter').toBeGreaterThan(frontmatter.length)
            }),
            fuzz(200),
        )
    })

    it('number the fences of a block written inside a code sample, as lines of the sample', () => {
        fc.assert(
            fc.property(fc.array(fc.constantFrom('x', '', '  y'), { maxLength: 4 }), fc.array(fc.constantFrom('z', ''), { maxLength: 3 }), (inner, after) => {
                const lines = ['````', '```js', ...inner, '```', ...after, '````']
                const state = stateOf([...lines, 'end'], lines.length)
                const numbers = codeLineNumbers(state)
                // Every line between the four-backtick fences, the inner pair's fences included.
                expect([...numbers.keys()]).toEqual(lines.slice(1, -1).map((_, i) => i + 2))
                expect([...numbers.values()]).toEqual(lines.slice(1, -1).map((_, i) => i + 1))
                expect(fenceLineInfo(lines[1])).not.toBeNull()
            }),
            fuzz(100),
        )
    })
})
