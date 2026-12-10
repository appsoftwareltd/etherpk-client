/**
 * Properties of a pasted `data:` image (Editor Content Rules → *Rich Paste*): whatever its length and
 * bytes, and whatever line shape it was pasted as, it is stored as one [[Asset]] holding exactly those
 * bytes and its reference is rewritten to that Asset's, with no `data:` left in the text and no
 * exception on the way. A regular expression built from the source once failed for every source
 * from about 32 KB, and the Client's policy refused `fetch` a `data:` url at any size.
 *
 * Fixed seed for CI; `EDITOR_FUZZ_SEED=<n>` and `EDITOR_FUZZ_RUNS=<n>` hunt for new counterexamples.
 */

import type { EditorView } from '@codemirror/view'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'

import { RICH_PASTE_USER_EVENT } from './editor-history'
import { addPastedRange, pastedRangesField, startRemoteImageUpload } from './remote-image-upload'
import { editorFixture } from './testing/editor-state-fixture'
import { uploadingImagesField } from './uploading-images'

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

/** The line shapes an image reference is pasted as: a block, a task, a continuation line, prose. */
const SHAPES = [(md: string) => `\n- ${md}`, (md: string) => `\n- [ ] ${md}`, (md: string) => `\n- Garden\n  ${md}`, (md: string) => `\n${md}`]

/** Byte lengths around the edges that mattered: tiny, either side of 32 KB, up to the 256 KB text limit. */
const byteLength = fc.oneof(fc.integer({ min: 1, max: 64 }), fc.integer({ min: 20_000, max: 30_000 }), fc.integer({ min: 30_000, max: 190_000 }))

describe('a pasted data: image of any length', () => {
    it('is stored as one Asset holding its bytes, and its reference is rewritten to that Asset', async () => {
        await fc.assert(
            fc.asyncProperty(
                byteLength,
                fc.integer({ min: 0, max: 255 }),
                fc.constantFrom('png', 'jpeg', 'webp', 'gif'),
                fc.stringMatching(/^[A-Za-z ]{0,12}$/),
                fc.integer({ min: 0, max: SHAPES.length - 1 }),
                async (length, salt, kind, alt, shape) => {
                    const bytes = new Uint8Array(length).map((_, i) => (i * 31 + salt) & 0xff)
                    const src = `data:image/${kind};base64,${Buffer.from(bytes).toString('base64')}`
                    const editor = editorFixture('- Kitchen|', { extensions: [uploadingImagesField, pastedRangesField] })
                    const tr = editor.state.update(editor.state.replaceSelection(SHAPES[shape](`![${alt}](${src})`)), { userEvent: RICH_PASTE_USER_EVENT })
                    let from = Number.POSITIVE_INFINITY
                    let to = 0
                    tr.changes.iterChangedRanges((_a, _b, fromB, toB) => {
                        from = Math.min(from, fromB)
                        to = Math.max(to, toB)
                    })
                    editor.dispatch(tr)
                    editor.dispatch(editor.state.update({ effects: addPastedRange.of({ id: 1, from, to }) }))
                    const view = {
                        get state() {
                            return editor.state
                        },
                        dispatch(spec: Parameters<typeof editor.state.update>[0]) {
                            editor.dispatch(editor.state.update(spec))
                        },
                    } as unknown as EditorView
                    const saved: Uint8Array[] = []
                    const store: AssetStore = {
                        async save({ name, bytes: given }): Promise<SavedAsset> {
                            saved.push(given)
                            return { ref: `../assets/${name}`, name, stem: name, isImage: true }
                        },
                        async readBytes() {
                            return null
                        },
                        async resolve() {
                            return null
                        },
                        dispose() {},
                    }
                    const refusing = (async () => {
                        throw new TypeError('connect-src refuses data:')
                    }) as unknown as typeof fetch
                    const activity = await startRemoteImageUpload(view, store, [{ src, alt }], { pasteId: 1, fetch: refusing, optimizer: async (file) => ({ file, optimized: false }) })

                    expect(activity.state, activity.detail).toBe('done')
                    expect(saved).toHaveLength(1)
                    expect([...saved[0]]).toEqual([...bytes])
                    const text = editor.text()
                    expect(text).not.toContain('data:')
                    expect(text.match(/\]\(\.\.\/assets\/image-[^)]+\)/g)).toHaveLength(1)
                },
            ),
            fuzz(40),
        )
    }, 60_000)
})
