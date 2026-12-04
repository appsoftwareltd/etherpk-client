/**
 * Property tests for the code a copy takes from a [[Fenced Code Block]] (Editor Content Rules →
 * Fenced Code Blocks → Copying code): whatever a block holds and wherever it stands in an outline,
 * the copied text is its code, and written back between fences it is the same block.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { codeOfBlock, codeOfLine } from './code-lines'
import { fencedBlocks } from './fenced-code'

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

/** A line of code as a person writes it: its own indentation, of spaces or a tab, then its text or nothing. */
const codeArb = fc.tuple(fc.constantFrom('', '', '  ', '    ', '\t'), fc.constantFrom('return 1', 'water(beans)', '- x', '# c', '- [ ] buy seeds', '```', '', '')).map(([indent, text]) => (text === '' ? '' : indent + text))

/** A block of that code at a fence column, as it stands in a document: under a bullet when the column is not 0. */
const blockArb = fc.tuple(fc.constantFrom(0, 2, 4, 6), fc.array(codeArb, { maxLength: 8 }), fc.boolean()).map(([column, code, blankShort]) => {
    const pad = ' '.repeat(column)
    // Four backticks, so a line of three in the code is code. A blank line is written with the fence
    // column's spaces or, as other tools write it, with none.
    const body = code.map((line) => (line === '' && blankShort ? '' : pad + line))
    const lines = [...(column > 0 ? [`${' '.repeat(column - 2)}- item`] : []), `${pad}\`\`\`\`js`, ...body, `${pad}\`\`\`\``]
    return { column, code, lines, start: column > 0 ? 1 : 0 }
})

describe('the code a copy takes from any block', () => {
    it('is each line of the block as it was written, without the fence column', () => {
        fc.assert(
            fc.property(blockArb, ({ column, code, lines, start }) => {
                const block = fencedBlocks(lines).find((found) => found.start === start)
                expect(block, 'the generated text is one block').toBeDefined()
                expect(block!.fenceColumn).toBe(column)
                expect(codeOfBlock(lines, block!)).toBe(code.join('\n'))
            }),
            fuzz(300),
        )
    })

    it('written back between fences at the margin is the same block', () => {
        fc.assert(
            fc.property(blockArb, ({ lines, start }) => {
                const block = fencedBlocks(lines).find((found) => found.start === start)!
                const copied = codeOfBlock(lines, block)
                const pasted = ['````', ...(block.end - block.start > 1 ? copied.split('\n') : []), '````']
                const again = fencedBlocks(pasted).find((found) => found.start === 0)
                expect(again, 'the pasted text is one block').toBeDefined()
                expect(codeOfBlock(pasted, again!)).toBe(copied)
            }),
            fuzz(300),
        )
    })

    it('copies one line as the same line of the whole block', () => {
        fc.assert(
            fc.property(blockArb, ({ lines, start }) => {
                const block = fencedBlocks(lines).find((found) => found.start === start)!
                const whole = block.end - block.start > 1 ? codeOfBlock(lines, block).split('\n') : []
                for (let line = block.start + 1; line < block.end; line++) expect(codeOfLine(lines[line], block.fenceColumn)).toBe(whole[line - block.start - 1])
            }),
            fuzz(200),
        )
    })
})
