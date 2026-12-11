import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { FolderTreeAdapter } from './folder-tree-adapter'
import { createMemoryTreeAdapter } from './memory-tree-adapter'
import { createPlainFolderStore } from './plain-folder-store'

/**
 * A Plain Folder is written by other programs: an editor, an agent, a git checkout. Whatever
 * order a person's edits, the autosave, a rescan, a conflict choice and those outside writes and
 * removals come in, the store never writes over text another program put in the file unless the
 * person has been shown it, and never brings back a file another program removed unless they asked
 * (spec/folder-save, `PlainFolder.cfg`).
 *
 * Fixed seed and run count. `PLAIN_FUZZ_RUNS` and `PLAIN_FUZZ_SEED` change them.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.PLAIN_FUZZ_SEED
    return { numRuns: Number(process.env.PLAIN_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261121 : Number(seed) }
}

type Step = 'edit' | 'outside-write' | 'outside-remove' | 'autosave' | 'flush' | 'rescan' | 'keep-mine' | 'take-disk' | 'restore'

const steps = fc.array(
    fc.constantFrom<Step>('edit', 'outside-write', 'outside-remove', 'autosave', 'flush', 'rescan', 'keep-mine', 'take-disk', 'restore'),
    { minLength: 1, maxLength: 24 },
)

describe('A Plain Folder save and what another program wrote', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('never replaces unseen text, and never brings back a removed file unasked', async () => {
        await fc.assert(
            fc.asyncProperty(steps, async (run) => {
                let t = 1000
                const tree = createMemoryTreeAdapter({ now: () => (t += 1000), seed: { 'garden.md': 'beans\r\n' } })
                const text = async () => new TextDecoder().decode((await tree.read('garden.md')).bytes)
                /** Texts another program wrote (line feeds only, as a conflict shows them), and those the person has seen. */
                const outside = new Set<string>()
                const seen = new Set<string>()
                const lost: string[] = []
                const broughtBack: string[] = []
                /** A removal by another program that the person has not answered with Restore or Keep mine. */
                let removedUnanswered = false
                const watched: FolderTreeAdapter = {
                    ...tree,
                    write: async (path, bytes) => {
                        const next = new TextDecoder().decode(bytes)
                        if ((await tree.stat(path)) === null) {
                            if (removedUnanswered) broughtBack.push(next)
                        } else {
                            const before = (await text()).replace(/\r\n/g, '\n')
                            if (outside.has(before) && !seen.has(before) && before !== next.replace(/\r\n/g, '\n')) lost.push(before)
                        }
                        return tree.write(path, bytes)
                    },
                }
                const store = createPlainFolderStore(watched, { autosaveMs: 400, onConflict: (c) => seen.add(c.diskText) })
                const doc = store.open('garden.md')
                doc.subscribe((shown) => seen.add(shown))
                await store.whenReady('garden.md')

                let n = 0
                for (const step of run) {
                    n++
                    if (step === 'edit') doc.applyChange({ from: 0, to: 0, insert: `e${n} ` })
                    else if (step === 'outside-write') {
                        outside.add(`outside ${n}\n`)
                        await tree.write('garden.md', new TextEncoder().encode(`outside ${n}\r\n`))
                        removedUnanswered = false
                    } else if (step === 'outside-remove') {
                        await tree.remove('garden.md')
                        removedUnanswered = true
                    } else if (step === 'autosave') await vi.advanceTimersByTimeAsync(400)
                    else if (step === 'flush') await store.flushDocument('garden.md')
                    else if (step === 'rescan') await store.reconcile()
                    else if (step === 'restore') {
                        removedUnanswered = false
                        await store.restore('garden.md')
                    } else {
                        // Keeping your version over a file that is gone is asking for it back.
                        if (step === 'keep-mine' && store.stateOf('garden.md')?.conflict) removedUnanswered = false
                        await store.resolveConflict('garden.md', step).catch(() => undefined)
                    }
                }
                expect(lost).toEqual([])
                expect(broughtBack).toEqual([])
            }),
            fuzz(400),
        )
    })
})

type SaveStep =
    | { kind: 'type'; at: number; text: string }
    | { kind: 'erase'; at: number; length: number }
    | { kind: 'undo-all' }
    | { kind: 'save' }
    | { kind: 'revert' }
    | { kind: 'outside-write'; text: string }
    | { kind: 'rescan' }
    | { kind: 'take-disk' }
    | { kind: 'keep-mine' }

const saveSteps = fc.array(
    fc.oneof(
        fc.record({ kind: fc.constant('type' as const), at: fc.nat(40), text: fc.constantFrom('a', 'peas', '\n', '- ') }),
        fc.record({ kind: fc.constant('erase' as const), at: fc.nat(40), length: fc.integer({ min: 1, max: 4 }) }),
        fc.constantFrom<SaveStep>({ kind: 'undo-all' }, { kind: 'save' }, { kind: 'revert' }, { kind: 'rescan' }, { kind: 'take-disk' }, { kind: 'keep-mine' }),
        fc.record({ kind: fc.constant('outside-write' as const), text: fc.constantFrom('beans\r\n', 'leeks\r\n', 'beans\r\npeas\r\n') }),
    ),
    { minLength: 1, maxLength: 30 },
)

describe('Saving when the person saves (ADR 0235)', () => {
    it('a file has unsaved edits exactly while its text differs from the file, and a save with none writes nothing', async () => {
        await fc.assert(
            fc.asyncProperty(saveSteps, async (run) => {
                let t = 1000
                const tree = createMemoryTreeAdapter({ now: () => (t += 1000), seed: { 'garden.md': 'beans\r\n' } })
                let ourWrites = 0
                const counted: FolderTreeAdapter = {
                    ...tree,
                    write: async (path, bytes, expected) => {
                        ourWrites++
                        return tree.write(path, bytes, expected)
                    },
                }
                const store = createPlainFolderStore(counted, { saveAsYouType: false })
                const doc = store.open('garden.md')
                await store.whenReady('garden.md')
                const disk = async () => new TextDecoder().decode((await tree.read('garden.md')).bytes).replace(/\r\n/g, '\n')
                let saved = doc.getText()

                for (const step of run) {
                    const text = doc.getText()
                    let wasUnsaved = false
                    if (step.kind === 'type') {
                        const at = Math.min(step.at, text.length)
                        doc.applyChange({ from: at, to: at, insert: step.text })
                    } else if (step.kind === 'erase') {
                        const from = Math.min(step.at, text.length)
                        doc.applyChange({ from, to: Math.min(from + step.length, text.length), insert: '' })
                    } else if (step.kind === 'undo-all') doc.applyChange({ from: 0, to: text.length, insert: saved })
                    else if (step.kind === 'save') {
                        const before = ourWrites
                        wasUnsaved = store.stateOf('garden.md')!.dirty
                        await store.flushDocument('garden.md')
                        if (!wasUnsaved) expect(ourWrites).toBe(before)
                    } else if (step.kind === 'revert') store.revert('garden.md')
                    else if (step.kind === 'outside-write') await tree.write('garden.md', new TextEncoder().encode(step.text))
                    else if (step.kind === 'rescan') await store.reconcile()
                    else await store.resolveConflict('garden.md', step.kind).catch(() => undefined)

                    const state = store.stateOf('garden.md')!
                    // After every step, settled and compared with the file once the store has looked at it.
                    if (step.kind === 'rescan' && !state.conflict) expect(state.dirty).toBe(doc.getText() !== (await disk()))
                    if (!state.conflict && !state.dirty) saved = doc.getText()
                    // A save of a file with unsaved edits leaves it holding them, unless it stopped at a conflict.
                    if (step.kind === 'save' && wasUnsaved && !state.conflict && !state.removedElsewhere) {
                        expect(state.dirty).toBe(false)
                        expect(await disk()).toBe(doc.getText())
                    }
                }
            }),
            fuzz(400),
        )
    })
})
