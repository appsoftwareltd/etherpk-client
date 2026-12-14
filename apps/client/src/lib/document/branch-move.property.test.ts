/**
 * Properties of `moveBranchTo` over well-formed outlines (bullets nested one level at a time, with
 * soft lines and fenced code at their bullet's content column): a move loses and duplicates no
 * line, changes only the branch's leading whitespace, leaves every other line as it was, puts the
 * branch under the parent its slot names, and is undone by the move back.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type BranchSlot, moveBranchTo } from './branch-move'
import { branchRange, isBulletLine, nextSiblingRange, ownerBulletIndex, parentIndex, prevSiblingRange } from './outliner'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

const words = ['beans', 'peas', 'shed', 'hooks', 'paint the door', '[ ] water', '[x] mow', 'runner']
const item = fc.record({ up: fc.nat(3), down: fc.boolean(), kind: fc.constantFrom('bullet', 'bullet', 'bullet', 'soft', 'fence'), word: fc.constantFrom(...words) })

/** An outline whose bullets nest at most one level deeper than the bullet before them, on one grid: two spaces, four, or tabs. */
const outline = fc.tuple(fc.constantFrom('  ', '  ', '    ', '\t'), fc.array(item, { minLength: 2, maxLength: 16 })).map(([unit, items]) => {
    const lines: string[] = []
    let depth = 0
    let first = true
    for (const { up, down, kind, word } of items) {
        if (kind !== 'bullet' && !first) {
            // A soft line or code at its bullet's content column, two past the marker whatever the grid.
            const column = unit.repeat(depth) + '  '
            if (kind === 'soft') lines.push(`${column}${word}`)
            else lines.push(`${column}\`\`\``, `${column}${word}`, `${column}\`\`\``)
            continue
        }
        depth = first ? 0 : down ? depth + 1 : Math.max(0, depth - up)
        first = false
        lines.push(`${unit.repeat(depth)}- ${word}`)
    }
    return lines
})

const bulletsOf = (lines: string[]) => lines.flatMap((line, i) => (isBulletLine(line) && !/^\s*```/.test(lines[i - 1] ?? '') ? [i] : []))

/** An outline, a branch root in it, and a slot named by another bullet. */
const scenario = outline
    .filter((lines) => bulletsOf(lines).length >= 2)
    .chain((lines) => {
        const bullets = bulletsOf(lines)
        const slot = fc.tuple(fc.constantFrom('before', 'after', 'firstChildOf', 'lastChildOf'), fc.constantFrom(...bullets)).map(([kind, at]) => ({ [kind]: at }) as BranchSlot)
        return fc.tuple(fc.constant(lines), fc.constantFrom(...bullets), slot)
    })

const slotTarget = (slot: BranchSlot) => Object.values(slot)[0] as number
const isChildSlot = (slot: BranchSlot) => 'firstChildOf' in slot || 'lastChildOf' in slot

/** Each line's words, and the words of the bullet it sits under: the outline, whatever its indentation. */
function shape(lines: string[]): [string, string | null][] {
    return lines.map((line, i) => {
        const owner = isBulletLine(line) ? parentIndex(lines, i) : ownerBulletIndex(lines, i)
        return [line.trim(), owner === null ? null : lines[owner].trim()]
    })
}

describe('moveBranchTo properties', () => {
    it('keeps every line, changes only the branch\'s indentation, and leaves the other lines as they were', () => {
        fc.assert(
            fc.property(scenario, ([lines, root, slot]) => {
                const move = moveBranchTo(lines, root, slot)
                if (!move) return
                const { branch, at, indentDelta } = move
                const length = branch.end - branch.start + 1
                const landed = at > branch.end ? at - length : at
                const trimmed = (all: string[]) => all.map((line) => line.trimStart()).sort()
                expect(trimmed(move.lines)).toEqual(trimmed(lines))
                const others = (all: string[], from: number) => [...all.slice(0, from), ...all.slice(from + length)]
                expect(others(move.lines, landed)).toEqual(others(lines, branch.start))
                const shifted = lines.slice(branch.start, branch.end + 1).map((line) => line.length - line.trimStart().length + indentDelta)
                expect(move.lines.slice(landed, landed + length).map((line) => line.length - line.trimStart().length)).toEqual(shifted)
            }),
            fuzz(400),
        )
    })

    it('puts the branch under the parent its slot names, and its own children stay its children', () => {
        fc.assert(
            fc.property(scenario, ([lines, root, slot]) => {
                const move = moveBranchTo(lines, root, slot)
                if (!move) return
                const { branch, at } = move
                const length = branch.end - branch.start + 1
                const landed = at > branch.end ? at - length : at
                const mapped = (i: number) => {
                    const without = i < branch.start ? i : i - length
                    return without < landed ? without : without + length
                }
                const target = slotTarget(slot)
                const parent = isChildSlot(slot) ? target : parentIndex(lines, target)
                expect(parentIndex(move.lines, landed)).toBe(parent === null ? null : mapped(parent))
                expect(branchRange(move.lines, landed).end).toBe(landed + length - 1)
                // Its place among its new siblings is the one the slot names.
                const prev = prevSiblingRange(move.lines, landed)?.start ?? null
                const next = nextSiblingRange(move.lines, landed)?.start ?? null
                if ('before' in slot) expect(next).toBe(mapped(slot.before))
                if ('after' in slot) expect(prev).toBe(mapped(slot.after))
                if ('firstChildOf' in slot) expect(prev).toBeNull()
                if ('lastChildOf' in slot) expect(next).toBeNull()
            }),
            fuzz(400),
        )
    })

    it('is undone by moving the branch back to where it was', () => {
        fc.assert(
            fc.property(scenario, ([lines, root, slot]) => {
                const move = moveBranchTo(lines, root, slot)
                if (!move) return
                const { branch, at } = move
                const length = branch.end - branch.start + 1
                const landed = at > branch.end ? at - length : at
                const mapped = (i: number) => {
                    const without = i < branch.start ? i : i - length
                    return without < landed ? without : without + length
                }
                const prev = prevSiblingRange(lines, root)
                const next = nextSiblingRange(lines, root)
                const parent = parentIndex(lines, root)
                const back: BranchSlot | null = prev ? { after: mapped(prev.start) } : parent !== null ? { firstChildOf: mapped(parent) } : next ? { before: mapped(next.start) } : null
                if (!back) return
                // The same outline: every line's words under the same bullet. Exact indentation can differ, since
                // a branch moved back under a bullet with no children left takes the outline's grid as the
                // outline now shows it.
                expect(shape(moveBranchTo(move.lines, landed, back)?.lines ?? move.lines)).toEqual(shape(lines))
            }),
            fuzz(400),
        )
    })
})
