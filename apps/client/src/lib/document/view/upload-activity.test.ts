/**
 * The upload seam refuses a locked Protected Document before a byte moves (`upload-activity.ts`):
 * the one check that covers the dialog, drag-and-drop and paste, surfaced as a failed Activity
 * so a refused drop is seen rather than silently dropped.
 */
import { EditorState, type TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AssetStore, SavedAsset } from '#lib/storage/fs/asset-store.js'
import { HttpFailure } from '#lib/storage/synced/server-asset-store.js'

import { type ProtectionStatus, setActiveProtectionStatus } from '../protection/active-protection'

import { isProtectedDocumentFacet } from './augmentations/protected-fence'
import { LOCKED_BODY_MESSAGE } from './body-writable'
import type { ImageOptimizer } from './image-optimize'
import { editorFixture } from './testing/editor-state-fixture'
import { startAssetUpload, unplacedDetail, uploadDetail } from './upload-activity'
import { uploadPlacesField } from './upload-places'

function status(readable: boolean): ProtectionStatus {
    return { reasonAt: () => 'locked', isReadable: () => readable, requestUnlock() {}, lockNow() {} }
}

/** A view over a real state (the predicate reads its facet) that records what it was asked to insert. */
function fakeView(isProtected: boolean) {
    const inserts: string[] = []
    const state = EditorState.create({
        doc: '---\ntitle: x\n---\n',
        extensions: [isProtectedDocumentFacet.of(() => isProtected)],
    })
    const view = {
        state,
        dispatch(spec: { changes?: { insert: string } }) {
            if (spec.changes) inserts.push(spec.changes.insert)
        },
    } as unknown as EditorView
    return { view, inserts }
}

function store() {
    const save = vi.fn(
        async ({ name }: { name: string; bytes: Uint8Array }): Promise<SavedAsset> => ({
            ref: `../assets/${name}`,
            name,
            stem: name.replace(/\.pdf$/, ''),
            isImage: false,
        }),
    )
    const s: AssetStore = {
        save,
        async readBytes() {
            return null
        },
        async resolve() {
            return null
        },
        dispose() {},
    }
    return { store: s, save }
}

const pdf = () => new File([new Uint8Array(4)], 'doc.pdf', { type: 'application/pdf' })

describe('startAssetUpload on a Protected Document', () => {
    afterEach(() => setActiveProtectionStatus(null))

    it('refuses while locked: the Activity fails with the locked message and the store never saves', async () => {
        setActiveProtectionStatus(status(false))
        const { view, inserts } = fakeView(true)
        const { store: s, save } = store()

        const activity = await startAssetUpload(view, s, [pdf()], 4)

        expect(activity.state).toBe('failed')
        expect(activity.detail).toBe(LOCKED_BODY_MESSAGE)
        expect(save).not.toHaveBeenCalled()
        expect(inserts).toEqual([])
    })

    it('uploads and inserts while unlocked', async () => {
        setActiveProtectionStatus(status(true))
        const { view, inserts } = fakeView(true)
        const { store: s, save } = store()

        const activity = await startAssetUpload(view, s, [pdf()], 4)

        expect(activity.state).toBe('done')
        expect(save).toHaveBeenCalledTimes(1)
        expect(inserts).toHaveLength(1)
    })

    // A file added to a Protected Document is not protected with it (ADR 0224). A drop and a paste
    // have no surface to say so before the file is stored, so the outcome says it.
    it('ends the outcome with the note about files, worded for where the graph keeps them', async () => {
        setActiveProtectionStatus(status(true))
        const { store: s } = store()

        const synced = await startAssetUpload(fakeView(true).view, s, [pdf()], 4, { backend: 'server' })
        expect(synced.detail).toBe('1 asset uploaded. Files are not protected with this document: any member of the graph can open them.')

        const folder = await startAssetUpload(fakeView(true).view, s, [pdf()], 4, { backend: 'filesystem' })
        expect(folder.detail).toBe('1 asset uploaded. Files are not protected with this document: they are ordinary files in the graph folder.')
    })

    it('does not repeat the note when the caller has said it already, as the upload dialog has', async () => {
        setActiveProtectionStatus(status(true))
        const { store: s } = store()

        const activity = await startAssetUpload(fakeView(true).view, s, [pdf()], 4, { backend: 'server', notedAlready: true })

        expect(activity.detail).toBe('1 asset uploaded')
    })

    it('says nothing about protection after an upload into an ordinary document', async () => {
        const { store: s } = store()

        const activity = await startAssetUpload(fakeView(false).view, s, [pdf()], 4, { backend: 'server' })

        expect(activity.detail).toBe('1 asset uploaded')
    })

    it('leaves an ordinary document alone even with the graph locked', async () => {
        setActiveProtectionStatus(status(false))
        const { view } = fakeView(false)
        const { store: s, save } = store()

        const activity = await startAssetUpload(view, s, [pdf()], 4)

        expect(activity.state).toBe('done')
        expect(save).toHaveBeenCalledTimes(1)
    })
})

describe('startAssetUpload when the Sync Server refuses', () => {
    it('fails with a sentence a person can act on, not the request that failed', async () => {
        const { view } = fakeView(false)
        const { store: s, save } = store()
        save.mockRejectedValueOnce(new HttpFailure(400, 'asset begin failed: 400'))
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

        const activity = await startAssetUpload(view, s, [pdf()], 4)

        expect(activity.state).toBe('failed')
        expect(activity.detail).toBe('The Sync Server refused to store doc.pdf. Try again in a moment. If it is refused again, the server needs attention.')
        warn.mockRestore()
    })
})

describe('startAssetUpload and Image Optimisation (ADR 0080)', () => {
    afterEach(() => setActiveProtectionStatus(null))

    const shot = () => new File([new Uint8Array(100)], 'shot.png', { type: 'image/png' })

    /** Halves a PNG into a WebP; records every file it was shown. */
    function halving() {
        const seen: string[] = []
        const optimizer: ImageOptimizer = async (file) => {
            seen.push(file.name)
            if (!file.name.endsWith('.png')) return { file, optimized: false }
            const half = new File([new Uint8Array(file.size / 2)], file.name.replace(/\.png$/, '.webp'), { type: 'image/webp' })
            return { file: half, optimized: true }
        }
        return { optimizer, seen }
    }

    it('optimises by default: every file passes through the optimiser and what it hands back is stored', async () => {
        const { view } = fakeView(false)
        const { store: s, save } = store()
        const { optimizer, seen } = halving()

        const activity = await startAssetUpload(view, s, [shot(), pdf()], 4, { optimizer })

        expect(activity.state).toBe('done')
        expect(seen).toEqual(['shot.png', 'doc.pdf'])
        expect(save.mock.calls.map(([f]) => [f.name, f.bytes.length])).toEqual([
            ['shot.webp', 50],
            ['doc.pdf', 4],
        ])
    })

    it('stores files exactly as given when optimisation is switched off for the upload', async () => {
        const { view } = fakeView(false)
        const { store: s, save } = store()
        const { optimizer, seen } = halving()

        await startAssetUpload(view, s, [shot()], 4, { optimizer, optimizeImages: false })

        expect(seen).toEqual([])
        expect(save.mock.calls.map(([f]) => [f.name, f.bytes.length])).toEqual([['shot.png', 100]])
    })

    it('reports the bytes before and after in the outcome line when something shrank', async () => {
        const { view } = fakeView(false)
        const { store: s } = store()

        const activity = await startAssetUpload(view, s, [shot(), pdf()], 4, { optimizer: halving().optimizer })

        expect(activity.detail).toBe('2 assets uploaded, 104 B → 54 B')
    })
})

describe('uploadDetail', () => {
    it('reads as before when nothing was optimised', () => {
        expect(uploadDetail({ uploaded: 1, reused: 0, optimized: 0, givenBytes: 10, storedBytes: 10 })).toBe('1 asset uploaded')
        expect(uploadDetail({ uploaded: 2, reused: 2, optimized: 0, givenBytes: 10, storedBytes: 10 })).toBe(
            '2 assets already in this graph, reused',
        )
    })

    it('appends the batch bytes before and after when a stored file was optimised', () => {
        expect(uploadDetail({ uploaded: 1, reused: 0, optimized: 1, givenBytes: 3_250_585, storedBytes: 491_520 })).toBe(
            '1 asset uploaded, 3.1 MiB → 480 KiB',
        )
        expect(uploadDetail({ uploaded: 3, reused: 1, optimized: 2, givenBytes: 2000, storedBytes: 900 })).toBe(
            '2 assets uploaded, 1 already in this graph, reused, 2 KiB → 900 B',
        )
    })

    it('says a file kept on this device uploads later, rather than claim it was uploaded', () => {
        expect(uploadDetail({ uploaded: 1, reused: 0, optimized: 0, givenBytes: 10, storedBytes: 10, queued: 1 })).toBe(
            '1 asset saved on this device, to upload when the sync server can be reached',
        )
        expect(uploadDetail({ uploaded: 3, reused: 1, optimized: 0, givenBytes: 10, storedBytes: 10, queued: 1 })).toBe(
            '1 asset uploaded, 1 already in this graph, reused, 1 saved on this device, to upload when the sync server can be reached',
        )
    })
})

describe('startAssetUpload when the block an upload went into is deleted before it lands', () => {
    /** A view over the fixture editor, with an upload that waits until released. */
    function held() {
        const editor = editorFixture('- water the beans|\n- pick the peas')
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
        const s: AssetStore = {
            async save({ name }): Promise<SavedAsset> {
                await gate
                return { ref: `../assets/${name}`, name, stem: name.replace(/\.[^.]+$/, ''), isImage: true }
            },
            async readBytes() {
                return null
            },
            async resolve() {
                return null
            },
            dispose() {},
        }
        return { editor, view, store: s, release: () => release() }
    }
    const png = (name: string) => new File([new Uint8Array(4)], name, { type: 'image/png' })

    it('keeps the Asset, inserts nothing, and says where to find it', async () => {
        const { editor, view, store: s, release } = held()
        const run = startAssetUpload(view, s, [png('beds.png')], editor.head(), { optimizeImages: false })
        // The upload holds its place once it starts; delete the block after that.
        await vi.waitFor(() => expect(editor.state.field(uploadPlacesField, false)).toHaveLength(1))
        editor.dispatch(editor.state.update({ changes: { from: 0, to: '- water the beans\n'.length } }))
        release()
        const activity = await run
        expect(editor.text()).toBe('- pick the peas')
        expect(activity.state).toBe('partial')
        expect(activity.detail).toBe('beds.png was uploaded, but its block was deleted. Find it in the Library.')
    })

    it('names every file that landed nowhere, after what did land', async () => {
        expect(unplacedDetail(['beds.png', 'peas.png'], 2)).toBe('beds.png and peas.png were uploaded, but their block was deleted. Find them in the Library.')
        expect(unplacedDetail(['a.png', 'b.png', 'c.png'], 3)).toBe('a.png, b.png and c.png were uploaded, but their block was deleted. Find them in the Library.')
        expect(unplacedDetail(['beds.png'], 2)).toBe('1 asset uploaded. beds.png was uploaded, but its block was deleted. Find it in the Library.')
    })
})
