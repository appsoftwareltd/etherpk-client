/**
 * Properties of an upload's place (`upload-places.ts`; Editor Content Rules → *An upload in flight*):
 * whatever is typed, deleted or added between the paste and the moment the bytes land, the picture's
 * reference
 *
 * - lands in the block it was pasted into, on a line of its own (or as that block's own content
 *   when the block is empty), and nowhere else;
 * - only adds that line: every character of the text as it was just before it landed is still
 *   there, in order, so no word is split and no block is moved or left hanging;
 * - sits at its block's content column, so the outline is unbroken;
 * - lands nowhere when its block was deleted, and the upload names the file;
 * - lands as usual when its line was rewritten where it stands (a checkbox ticked over the whole
 *   line, a trailing space tidied away), or when its deletion was undone.
 *
 * The pasted-into block starts with the word `Kitchen`, which no edit here touches, so it identifies
 * the block for as long as the block lives. Fixed seed for CI; `EDITOR_FUZZ_SEED=<n>` and
 * `EDITOR_FUZZ_RUNS=<n>` hunt for new counterexamples.
 */

import type { TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { type AssetStore, type SavedAsset, buildAssetMarkdown } from '#lib/storage/fs/asset-store.js'

import { contentColumn, isBulletLine, lineIndent } from '../outliner'
import { defaultMaxImageDisplaySize, uploadAndInsert } from './asset-upload'
import { editorFixture, type HeadlessEditor } from './testing/editor-state-fixture'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

type Edit =
    | { kind: 'type'; word: string }
    | { kind: 'backspace' }
    | { kind: 'enter' }
    | { kind: 'tab' }
    | { kind: 'insert-above' }
    | { kind: 'delete-other'; pick: number }
    | { kind: 'delete-kitchen' }
    | { kind: 'caret'; pick: number }
    | { kind: 'rewrite-kitchen' }
    | { kind: 'tidy-kitchen' }
    | { kind: 'undo' }

const edit: fc.Arbitrary<Edit> = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom('weed', ' and peas', 'x', 'beans ').map((word) => ({ kind: 'type' as const, word })) },
    { weight: 3, arbitrary: fc.constant({ kind: 'backspace' as const }) },
    { weight: 3, arbitrary: fc.constant({ kind: 'enter' as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: 'tab' as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: 'insert-above' as const }) },
    { weight: 1, arbitrary: fc.nat(9).map((pick) => ({ kind: 'delete-other' as const, pick })) },
    { weight: 1, arbitrary: fc.constant({ kind: 'delete-kitchen' as const }) },
    { weight: 2, arbitrary: fc.nat(9).map((pick) => ({ kind: 'caret' as const, pick })) },
    { weight: 1, arbitrary: fc.constant({ kind: 'rewrite-kitchen' as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: 'tidy-kitchen' as const }) },
    { weight: 2, arbitrary: fc.constant({ kind: 'undo' as const }) },
)

/** The starting outline: some blocks, one of them `Kitchen …` with the caret at its end, or an empty Kitchen block. */
const start = fc.record({
    before: fc.array(fc.constantFrom('- Garden one', '- Garden two', '  - Garden nested'), { maxLength: 3 }),
    kitchen: fc.constantFrom('- Kitchen beans', '- Kitchen', '  - Kitchen peas', '- [ ] Kitchen task'),
    after: fc.array(fc.constantFrom('- Shed one', '  - Shed nested', '- Shed two'), { maxLength: 3 }),
})

function apply(editor: HeadlessEditor, step: Edit): void {
    const lines = editor.text().split('\n')
    const offsetOf = (n: number) => lines.slice(0, n).reduce((sum, line) => sum + line.length + 1, 0)
    switch (step.kind) {
        case 'type':
            editor.type(step.word)
            return
        case 'backspace':
            // Never into the word that identifies the block: the oracle reads it.
            if (/Kitchen ?$/.test(editor.state.doc.lineAt(editor.head()).text.slice(0, editor.head() - editor.state.doc.lineAt(editor.head()).from))) return
            editor.key('Backspace')
            return
        case 'enter':
            editor.key('Enter')
            return
        case 'tab':
            editor.key('Tab')
            return
        case 'insert-above':
            editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- Garden new\n' } }))
            return
        case 'delete-other': {
            const others = lines.map((line, n) => ({ line, n })).filter(({ line }) => !line.includes('Kitchen'))
            if (others.length === 0 || lines.length < 2) return
            const { n } = others[step.pick % others.length]
            const from = n === lines.length - 1 ? offsetOf(n) - 1 : offsetOf(n)
            editor.dispatch(editor.state.update({ changes: { from, to: from + lines[n].length + 1 } }))
            return
        }
        case 'delete-kitchen': {
            const n = lines.findIndex((line) => line.includes('Kitchen'))
            if (n === -1) return
            const from = n === lines.length - 1 && n > 0 ? offsetOf(n) - 1 : offsetOf(n)
            const to = Math.min(from + lines[n].length + 1, editor.text().length)
            editor.dispatch(editor.state.update({ changes: { from, to }, userEvent: 'delete.line' }))
            return
        }
        case 'rewrite-kitchen':
        case 'tidy-kitchen': {
            // The whole line replaced where it stands, as a checkbox's click or the tidy on leaving a line writes it.
            const n = lines.findIndex((line) => line.includes('Kitchen'))
            if (n === -1) return
            const text = lines[n]
            const next =
                step.kind === 'tidy-kitchen'
                    ? text.replace(/\s+$/, '')
                    : text.includes('[ ]')
                      ? text.replace('[ ]', '[x]')
                      : text.includes('[x]')
                        ? text.replace('[x]', '[ ]')
                        : `${text} #P1`
            if (next === text) return
            editor.dispatch(editor.state.update({ changes: { from: offsetOf(n), to: offsetOf(n) + text.length, insert: next } }))
            return
        }
        case 'undo':
            editor.key('Mod-z')
            return
        case 'caret': {
            const n = step.pick % lines.length
            editor.select(offsetOf(n) + lines[n].length)
        }
    }
}

describe('an upload’s place, whatever is edited while the bytes are in flight', () => {
    it('lands as its own line in its block, only adds that line, or lands nowhere when the block went', async () => {
        await fc.assert(
            fc.asyncProperty(start, fc.array(edit, { minLength: 1, maxLength: 8 }), async ({ before, kitchen, after }, edits) => {
                const text = [...before, kitchen, ...after].join('\n')
                const caret = [...before, kitchen].join('\n').length
                const editor = editorFixture(text.slice(0, caret) + '|' + text.slice(caret))
                const view = {
                    get state() {
                        return editor.state
                    },
                    dispatch(spec: TransactionSpec) {
                        editor.dispatch(editor.state.update(spec))
                    },
                } as unknown as EditorView
                let release: () => void = () => {}
                const gate = new Promise<void>((r) => (release = r))
                const store: AssetStore = {
                    async save({ name }): Promise<SavedAsset> {
                        await gate
                        return { ref: `../assets/${name}`, name, stem: 'beds', isImage: true }
                    },
                    async readBytes() {
                        return null
                    },
                    async resolve() {
                        return null
                    },
                    dispose() {},
                }
                const run = uploadAndInsert(view, store, [new File([new Uint8Array(4)], 'beds.png', { type: 'image/png' })], editor.head())
                for (const step of edits) apply(editor, step)
                const landedOn = editor.text()
                // No edit here writes the word, so the block is there exactly when its word is.
                const kitchenDeleted = !landedOn.includes('Kitchen')
                release()
                const outcome = await run
                const final = editor.text()
                const md = buildAssetMarkdown({ ref: '../assets/beds.png', stem: 'beds', isImage: true }, defaultMaxImageDisplaySize())

                if (kitchenDeleted) {
                    expect(outcome.unplaced).toEqual(['beds.png'])
                    expect(final).toBe(landedOn)
                    return
                }
                expect(outcome.unplaced).toBeUndefined()
                expect(final.split(md)).toHaveLength(2)
                const lines = final.split('\n')
                const at = lines.findIndex((line) => line.includes(md))
                const line = lines[at]
                // Its own line: the reference and nothing else, after an empty block's marker or the content column.
                const owner = isBulletLine(line) ? at : lines.slice(0, at).findLastIndex((l) => isBulletLine(l) && lineIndent(l) < lineIndent(line))
                if (isBulletLine(line)) {
                    expect(line.slice(contentColumn(line))).toBe(md)
                } else {
                    expect(line.trim()).toBe(md)
                    expect(owner).toBeGreaterThanOrEqual(0)
                    expect(lineIndent(line)).toBe(contentColumn(lines[owner]))
                }
                // In the block it was pasted into: its own line, or one of its continuation lines.
                expect(lines[owner]).toContain('Kitchen')
                // Only that line was added: taking it out gives back the text it landed on.
                const without = isBulletLine(line) ? final.replace(md, '') : [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n')
                expect(without).toBe(landedOn)
            }),
            fuzz(300),
        )
    }, 120_000)
})
