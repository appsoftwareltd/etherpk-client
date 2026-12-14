/**
 * Properties of the changes a move to any slot is written as: applied to the page they give exactly
 * the lines `moveBranchTo` computed, and they write again the smaller of the branch and the lines it
 * passes over, keeping the other in place.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type BranchSlot, moveBranchTo } from '../branch-move'
import { isBulletLine } from '../outliner'
import { applyMoveChanges } from './anchored-move'
import { branchMoveChanges } from './branch-move-changes'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

const words = ['beans', 'peas', 'shed', 'hooks', 'paint the door', '[ ] water']
const item = fc.record({ up: fc.nat(3), down: fc.boolean(), soft: fc.boolean(), word: fc.constantFrom(...words) })
const outline = fc.tuple(fc.constantFrom('  ', '  ', '    ', '\t'), fc.array(item, { minLength: 2, maxLength: 24 })).map(([unit, items]) => {
    const lines: string[] = []
    let depth = 0
    items.forEach(({ up, down, soft, word }, k) => {
        // A soft line at its bullet's content column, two past the marker whatever the grid.
        if (soft && k > 0) return void lines.push(`${unit.repeat(depth)}  ${word}`)
        depth = k === 0 ? 0 : down ? depth + 1 : Math.max(0, depth - up)
        lines.push(`${unit.repeat(depth)}- ${word}`)
    })
    return lines
})
const scenario = outline.chain((lines) => {
    const bullets = lines.flatMap((line, i) => (isBulletLine(line) ? [i] : []))
    const slot = fc.tuple(fc.constantFrom('before', 'after', 'firstChildOf', 'lastChildOf'), fc.constantFrom(...bullets)).map(([kind, at]) => ({ [kind]: at }) as BranchSlot)
    return fc.tuple(fc.constant(lines), fc.constantFrom(...bullets), slot)
})

describe('branchMoveChanges properties', () => {
    it('gives exactly the moved page, writing again the smaller part', () => {
        fc.assert(
            fc.property(scenario, ([lines, root, slot]) => {
                const move = moveBranchTo(lines, root, slot)
                if (!move) return
                const { changes, rewritten } = branchMoveChanges(lines, move)
                expect(applyMoveChanges(lines.join('\n'), changes)).toBe(move.lines.join('\n'))
                const length = move.branch.end - move.branch.start + 1
                const passed = Math.abs(move.at - (move.at > move.branch.end ? move.branch.end + 1 : move.branch.start))
                // The branch kept in place is re-indented in spaces (anchored-move.ts), so a move that changes
                // a tab outline's depth writes the branch again whatever its length.
                const tabs = lines.some((line) => line.includes('\t'))
                if (rewritten === 'passed') expect(passed).toBeLessThanOrEqual(length)
                else if (!(tabs && move.indentDelta !== 0)) expect(length).toBeLessThan(passed)
            }),
            fuzz(500),
        )
    })
})
