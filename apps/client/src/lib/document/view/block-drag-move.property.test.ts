/**
 * Properties of a dragged Block's drop on two devices joined through Yjs (`testing/yjs-devices.ts`):
 * whatever slot the peer drops a Block on while this device types, both devices end with the same
 * text; a word typed into the part of the page the drop does not write again is kept where it was
 * typed; and a Block folded on this device stays folded when the peer drops it elsewhere.
 *
 * Fixed seeds keep the suite deterministic in CI. To hunt for new counterexamples, run with
 * `EDITOR_FUZZ_SEED=<n>` (any integer) and optionally `EDITOR_FUZZ_RUNS=<n>`.
 */

import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type BranchSlot, moveBranchTo } from '../branch-move'
import { foldedBulletLines, isFoldableBullet, toggleBulletFoldSpec } from './augmentations/outline-folds'
import { moveBlocksTransaction } from './block-drag-move'
import { branchMoveChanges } from './branch-move-changes'
import { type HeadlessEditor } from './testing/editor-state-fixture'
import { pair } from './testing/yjs-devices'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

/** Outlines of distinct words, each bullet at most one level under the one before it. */
const outline = fc.array(fc.record({ step: fc.constantFrom(-2, -1, 0, 1, 1), soft: fc.constantFrom(false, false, true) }), { minLength: 3, maxLength: 14 }).map((items) => {
    const lines: string[] = []
    let level = -1
    items.forEach(({ step, soft }, k) => {
        level = level < 0 ? 0 : Math.max(0, Math.min(level + 1, level + step))
        lines.push(`${'  '.repeat(level)}- item ${k + 1}`)
        if (soft) lines.push(`${'  '.repeat(level + 1)}note ${k + 1}`)
    })
    return lines
})

const slotOf = (kind: string, at: number) => ({ [kind]: at }) as BranchSlot
const scenario = fc.tuple(outline, fc.nat(), fc.constantFrom('before', 'after', 'firstChildOf', 'lastChildOf'), fc.nat(), fc.nat())

function bulletLines(editor: HeadlessEditor): number[] {
    return editor
        .text()
        .split('\n')
        .flatMap((line, i) => (/^\s*- /.test(line) ? [i] : []))
}

const words = (line: string) => line.replace(/^\s*- /, '').trim()

describe('a Block dropped on another device', { timeout: 60_000 }, () => {
    it('both devices end with the same text, and a word typed where the drop writes nothing again stays', () => {
        fc.assert(
            fc.property(scenario, ([lines, pick, kind, target, typed]) => {
                const [me, peer] = pair(lines.join('\n'))
                const bullets = bulletLines(peer.editor)
                const root = bullets[pick % bullets.length]
                const slot = slotOf(kind, bullets[target % bullets.length])
                const move = moveBranchTo(lines, root, slot)
                const tr = moveBlocksTransaction(peer.editor.state, [root], slot)
                if (!move || !tr) return
                const { rewritten, changes } = branchMoveChanges(lines, move)
                // A line of the part that stays where it is: the branch when the passed lines are written again.
                const inBranch = (i: number) => i >= move.branch.start && i <= move.branch.end
                const kept = lines.map((_, i) => i).filter((i) => (rewritten === 'passed' ? inBranch(i) : !inBranch(i)))
                const at = kept[typed % kept.length]
                const was = lines[at]
                // Lines written again at the document's end go where the word is typed at the end of the
                // last line, and which comes first is Yjs's to choose: the word lands whole, in one line or
                // the other (as for Alt+Up in outline-folds.property.test.ts).
                const end = lines.join('\n').length
                if (at === lines.length - 1 && changes.some((c) => c.from === end && c.insert !== '')) return
                me.editor.select(me.editor.state.doc.line(at + 1).to)
                me.editor.type('zz')
                peer.editor.dispatch(tr)
                me.deliverTo(peer)
                peer.deliverTo(me)
                const info = `typed "zz" on ${JSON.stringify(was)} while the peer dropped line ${root} on ${JSON.stringify(slot)} (${rewritten} written again): ${JSON.stringify(me.editor.text())}`
                expect(me.editor.text(), info).toBe(peer.editor.text())
                expect(me.editor.text().split('\n').some((line) => line.trim() === `${was.trim()}zz`), info).toBe(true)
            }),
            fuzz(400),
        )
    })

    it('a Block folded on this device stays folded when the peer drops it elsewhere', () => {
        fc.assert(
            fc.property(scenario, ([lines, pick, kind, target]) => {
                const [me, peer] = pair(lines.join('\n'))
                const foldable = bulletLines(me.editor).filter((i) => isFoldableBullet(me.editor.state, i + 1))
                if (foldable.length === 0) return
                const root = foldable[pick % foldable.length]
                const bullets = bulletLines(peer.editor)
                const slot = slotOf(kind, bullets[target % bullets.length])
                const tr = moveBlocksTransaction(peer.editor.state, [root], slot)
                if (!tr) return
                me.editor.dispatch(me.editor.state.update(toggleBulletFoldSpec(me.editor.state, root + 1)!))
                const name = words(lines[root])
                peer.editor.dispatch(tr)
                peer.deliverTo(me)
                const now = me.editor.text().split('\n').findIndex((line) => words(line) === name)
                expect(foldedBulletLines(me.editor.state), `${name} dropped on ${JSON.stringify(slot)}: ${JSON.stringify(me.editor.text())}`).toContain(now + 1)
            }),
            fuzz(400),
        )
    })
})
