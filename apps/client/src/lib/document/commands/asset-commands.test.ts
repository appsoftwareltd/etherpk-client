import { describe, expect, it, vi } from 'vitest'

import { AssetIntegrityError } from '#lib/storage/fs/asset-store.js'
import type { FileDeleteAnswer, FileDeleteQuestion } from '../file-delete-question'
import { createCommandRegistry, createContributionRegistry, listContextMenuItems } from '#lib/surface/index.js'
import type { AssetContextMenuTarget } from '#lib/surface/index.js'

import {
    ASSET_COPY_IMAGE,
    ASSET_DELETE,
    ASSET_DELETE_FILE,
    ASSET_DOWNLOAD,
    ASSET_REMOVE_REFERENCE,
    ASSET_RESTORE_FILE,
    ASSET_OPEN,
    ASSET_OPEN_IN_TAB,
    ASSET_OPEN_TO_THE_RIGHT,
    placeAssetToTheRight,
    ASSET_VIEW_IMAGE,
    type AssetCommandDeps,
    assetViewTarget,
    registerAssetCommands,
} from './asset-commands'

const REF = '../assets/q3-report.a1b2c3d4.pdf'
const ASSET_ID = 'q3-report.a1b2c3d4.pdf'
const target: AssetContextMenuTarget = { kind: 'asset', ref: REF, line: 3, occurrence: 0, concept: 'Garden' }
const IMAGE_REF = '../assets/chart.a1b2c3d4.png'
const imageTarget: AssetContextMenuTarget = { kind: 'asset', ref: IMAGE_REF, line: 5, occurrence: 0 }

const KEPT = 'Any member can restore it from the Library for 30 days.'

function harness(overrides: Partial<AssetCommandDeps> = {}, action: FileDeleteAnswer['action'] = 'delete') {
    const removed: string[][] = []
    const deps = {
        store: () => ({ resolve: async () => ({ url: 'blob:x', name: 'Q3 Report.pdf', type: 'application/pdf' }) }),
        tools: () => ({
            identify: (ref: string) => (ref === REF ? ASSET_ID : null),
            readyToDeleteBytes: async () => ({ ready: true }),
            remove: async (ids: string[]) => {
                removed.push(ids)
                return ids.length
            },
            scan: async () => ({ orphans: [], totalAssets: 0, scannedDocuments: 0 }),
        }),
        index: () => ({
            isBuilding: () => false,
            assetUsage: async () => ({ references: 1, documents: [{ concept: 'Alpha', kind: 'page', references: 1 }] }),
        }),
        download: vi.fn(),
        copyImage: vi.fn(async () => {}),
        openAsset: vi.fn(),
        canOpen: () => true,
        canCopyImage: (ref: string) => ref.endsWith('.png'),
        viewImage: vi.fn(),
        onNotice: vi.fn(),
        applyToEditor: vi.fn(() => true),
        askDelete: vi.fn(async () => ({ action, include: false })),
        keptSentence: async () => KEPT,
        permanent: async () => false,
        deleted: vi.fn(),
        noteDeleted: vi.fn(),
        onError: vi.fn(),
        ...overrides,
    } as unknown as AssetCommandDeps & Record<string, ReturnType<typeof vi.fn>>

    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    const dispose = registerAssetCommands(commands, contributions, deps)
    return { commands, contributions, deps, removed, dispose }
}

describe('asset.download', () => {
    it('hands the browser the resolved bytes under the asset\'s own name', async () => {
        const h = harness()

        await h.commands.execute(ASSET_DOWNLOAD, target)

        expect(h.deps.download).toHaveBeenCalledWith('blob:x', 'Q3 Report.pdf')
    })

    it('reports a missing asset rather than downloading an empty file', async () => {
        const h = harness({ store: () => ({ resolve: async () => null }) as never })

        await h.commands.execute(ASSET_DOWNLOAD, target)

        expect(h.deps.download).not.toHaveBeenCalled()
        expect(h.deps.onError).toHaveBeenCalledWith('That file is no longer in this graph.')
    })

    it('ignores a target that is not an asset', async () => {
        const h = harness()

        await h.commands.execute(ASSET_DOWNLOAD, { kind: 'favourite', concept: 'Physics' })

        expect(h.deps.download).not.toHaveBeenCalled()
    })
})

describe('asset.copy-image', () => {
    it('hands the clipboard the resolved asset as a promise, so the write starts inside the click', async () => {
        const h = harness()

        await h.commands.execute(ASSET_COPY_IMAGE, imageTarget)

        expect(h.deps.copyImage).toHaveBeenCalledTimes(1)
        const [handed] = (h.deps.copyImage as ReturnType<typeof vi.fn>).mock.calls[0] as [Promise<unknown>]
        expect(handed).toBeInstanceOf(Promise)
        await expect(handed).resolves.toEqual({ url: 'blob:x', name: 'Q3 Report.pdf', type: 'application/pdf' })
    })

    it('hands over before anything is awaited: the write must begin inside the user activation', async () => {
        const h = harness()

        const run = h.commands.execute(ASSET_COPY_IMAGE, imageTarget)

        // Safari and Firefox check for activation at the clipboard call itself; an `await` ahead of
        // the hand-over would pass every other test here and fail in both browsers.
        expect(h.deps.copyImage).toHaveBeenCalledTimes(1)
        await run
    })

    it('confirms the copy, since nothing on screen changes', async () => {
        const h = harness()

        expect(await h.commands.execute(ASSET_COPY_IMAGE, imageTarget)).toBe(true)
        expect(h.deps.onNotice).toHaveBeenCalledWith('Image copied.')
    })

    it('reports a missing asset in the same words as download, and confirms nothing', async () => {
        const h = harness({
            store: () => ({ resolve: async () => null }) as never,
            // A real clipboard write surfaces whatever the handed promise rejects with.
            copyImage: vi.fn(async (asset: Promise<unknown>) => {
                await asset
            }),
        } as never)

        expect(await h.commands.execute(ASSET_COPY_IMAGE, imageTarget)).toBe(false)
        expect(h.deps.onError).toHaveBeenCalledWith('That file is no longer in this graph.')
        expect(h.deps.onNotice).not.toHaveBeenCalled()
    })

    it('reports a blocked clipboard rather than confirming a copy that did not happen', async () => {
        const h = harness({
            copyImage: vi.fn(async () => {
                throw new Error('Could not copy the image: the browser blocked the clipboard.')
            }),
        } as never)

        expect(await h.commands.execute(ASSET_COPY_IMAGE, imageTarget)).toBe(false)
        expect(h.deps.onError).toHaveBeenCalledWith('Could not copy the image: the browser blocked the clipboard.')
        expect(h.deps.onNotice).not.toHaveBeenCalled()
    })

    it('ignores a target that is not an asset', async () => {
        const h = harness()

        await h.commands.execute(ASSET_COPY_IMAGE, { kind: 'favourite', concept: 'Physics' })

        expect(h.deps.copyImage).not.toHaveBeenCalled()
    })
})

describe('asset.open', () => {
    it('opens the tab on the asset identity, not on the reference text', async () => {
        const h = harness()

        await h.commands.execute(ASSET_OPEN, target)

        // The filesystem identity is already the file name, extension and all.
        expect(h.deps.openAsset).toHaveBeenCalledWith(ASSET_ID, REF, target.line, 'Garden', undefined, 'click')
    })

    it('opens a PDF as a tab, or in the Pane to the right, when the menu asks for one of them', async () => {
        const h = harness()

        await h.commands.execute(ASSET_OPEN_IN_TAB, target)
        await h.commands.execute(ASSET_OPEN_TO_THE_RIGHT, target)

        expect(h.deps.openAsset).toHaveBeenNthCalledWith(1, ASSET_ID, REF, target.line, 'Garden', undefined, 'tab')
        expect(h.deps.openAsset).toHaveBeenNthCalledWith(2, ASSET_ID, REF, target.line, 'Garden', undefined, 'right')
    })

    it('on a click, puts a PDF or an EBook that is not open in the Pane to the right, and brings an open one to the front where it is', () => {
        expect(placeAssetToTheRight('click', { reader: true, open: false, asked: false })).toBe(true)
        expect(placeAssetToTheRight('click', { reader: true, open: true, asked: false })).toBe(false)
        // Any other file a viewer can show opens as a tab, unless its link asks for the Pane beside it.
        expect(placeAssetToTheRight('click', { reader: false, open: false, asked: false })).toBe(false)
        expect(placeAssetToTheRight('click', { reader: false, open: true, asked: true })).toBe(true)
        // Asked for outright, the place is the one asked for, open or not.
        expect(placeAssetToTheRight('right', { reader: true, open: true, asked: false })).toBe(true)
        expect(placeAssetToTheRight('tab', { reader: true, open: false, asked: true })).toBe(false)
    })

    it('opens the tab beside the panel a link asks for, as a link in an extension\'s quote does', async () => {
        const h = harness()

        await h.commands.execute(ASSET_OPEN, { kind: 'asset', ref: REF, beside: 'flashcards.review' } satisfies AssetContextMenuTarget)

        expect(h.deps.openAsset).toHaveBeenCalledWith(ASSET_ID, REF, undefined, undefined, 'flashcards.review', 'click')
    })
})

describe('asset.view-image', () => {
    it('opens the Lightbox on the image, named as its actions name it, read only when it is shown', async () => {
        const resolve = vi.fn(async () => ({ url: 'blob:chart', name: 'chart.png', type: 'image/png' }))
        const viewImage = vi.fn()
        const h = harness({ store: () => ({ resolve }), viewImage } as never)

        expect(await h.commands.execute(ASSET_VIEW_IMAGE, imageTarget)).toBe(true)

        expect(viewImage).toHaveBeenCalledTimes(1)
        const image = viewImage.mock.calls[0][0] as { name: string; load: () => Promise<string | null> }
        expect(image.name).toBe('chart.png')
        expect(resolve).not.toHaveBeenCalled()
        expect(await image.load()).toBe('blob:chart')
        expect(resolve).toHaveBeenCalledWith(IMAGE_REF)
    })

    it('shows an image the graph no longer holds as one that could not be loaded', async () => {
        const viewImage = vi.fn()
        const h = harness({ store: () => ({ resolve: async () => null }), viewImage } as never)

        await h.commands.execute(ASSET_VIEW_IMAGE, imageTarget)

        const image = viewImage.mock.calls[0][0] as { load: () => Promise<string | null> }
        await expect(image.load()).rejects.toThrow('That file is no longer in this graph.')
    })

    it('ignores a file that is not an image, and a target that is not an asset', async () => {
        const h = harness()

        await h.commands.execute(ASSET_VIEW_IMAGE, target)
        await h.commands.execute(ASSET_VIEW_IMAGE, { kind: 'favourite', concept: 'Physics' })

        expect(h.deps.viewImage).not.toHaveBeenCalled()
    })
})

describe('assetViewTarget', () => {
    it('leaves a filesystem identity alone: the file name already carries its type', () => {
        expect(assetViewTarget('q3-report.a1b2c3d4.pdf', '../assets/q3-report.a1b2c3d4.pdf')).toBe(
            'q3-report.a1b2c3d4.pdf',
        )
    })

    it("gives a server uuid the reference's extension, so a viewer can be chosen before the bytes arrive", () => {
        const uuid = '7f3a1b2c-0000-4000-8000-000000000001'

        expect(assetViewTarget(uuid, `../assets/q3-report.${uuid}.pdf`)).toBe(`${uuid}.pdf`)
    })

    it('keeps one Asset to one tab however its references are labelled', () => {
        const uuid = '7f3a1b2c-0000-4000-8000-000000000001'

        expect(assetViewTarget(uuid, `../assets/q3-report.${uuid}.pdf`)).toBe(
            assetViewTarget(uuid, `../assets/report-q3.${uuid}.pdf`),
        )
    })

    it('falls back to the bare identity when the reference names no type', () => {
        const uuid = '7f3a1b2c-0000-4000-8000-000000000001'

        expect(assetViewTarget(uuid, `../assets/${uuid}`)).toBe(uuid)
    })
})

/** The question the dialog was asked, last. */
const asked = (h: ReturnType<typeof harness>): FileDeleteQuestion => (vi.mocked(h.deps.askDelete).mock.calls.at(-1) as [FileDeleteQuestion])[0]
const usedIn = (...concepts: string[]) => () =>
    ({ isBuilding: () => false, assetUsage: async () => ({ references: concepts.length, documents: concepts.map((concept) => ({ concept, kind: 'page', references: 1 })) }) }) as never

describe('asset.delete (the trash on a reference)', () => {
    it('removes the reference and deletes the file when it is the only place the file is used', async () => {
        const h = harness({ index: usedIn('Garden') })
        await h.commands.execute(ASSET_DELETE, target)
        expect(asked(h)).toMatchObject({
            title: 'Delete Q3 Report.pdf?',
            lines: ['This is the only place the file is used.', KEPT],
            unlink: true,
            confirm: 'Delete the file',
        })
        expect(h.deps.applyToEditor).toHaveBeenCalled()
        expect(h.removed).toEqual([[ASSET_ID]])
        // Used nowhere else: an undo in the editor brings the reference and the file back together.
        expect(h.deps.noteDeleted).toHaveBeenCalledWith(ASSET_ID)
        expect(h.deps.deleted).not.toHaveBeenCalled()
    })

    it('deletes a file other documents link to, naming them, and says so with a notice whose Undo restores it', async () => {
        const h = harness({ index: usedIn('Garden', 'Watering', 'Soil') })
        await h.commands.execute(ASSET_DELETE, target)
        expect(asked(h).lines[0]).toBe('Watering and Soil also link to this file. Those links will show the file as missing.')
        expect(h.removed).toEqual([[ASSET_ID]])
        // Those references would restore it the moment they were drawn, so the editor's undo does not.
        expect(h.deps.noteDeleted).not.toHaveBeenCalled()
        expect(h.deps.deleted).toHaveBeenCalledWith([{ assetId: ASSET_ID, name: 'Q3 Report.pdf' }])
    })

    it('says what the person loses with the file, and nothing when that cannot be told', async () => {
        const h = harness({ holdings: async () => ({ annotated: true, favourite: false }) })
        await h.commands.execute(ASSET_DELETE, target)
        expect(asked(h).lines).toContain('Your annotations on Q3 Report.pdf are removed with the file.')

        const unsure = harness({ holdings: async () => Promise.reject(new Error('offline')) })
        await unsure.commands.execute(ASSET_DELETE, target)
        expect(asked(unsure).lines).toHaveLength(2)
    })

    it('does nothing at all when the dialog is cancelled', async () => {
        const h = harness({}, 'cancel')
        await h.commands.execute(ASSET_DELETE, target)
        expect(h.deps.applyToEditor).not.toHaveBeenCalled()
        expect(h.removed).toEqual([])
    })

    it('removes only the reference when the person chose to remove it', async () => {
        const h = harness({}, 'unlink')
        await h.commands.execute(ASSET_DELETE, target)
        expect(h.deps.applyToEditor).toHaveBeenCalled()
        expect(h.removed).toEqual([])
    })

    it('never deletes the file without first removing the reference', async () => {
        // The editor moved on: the line was edited away while the dialog was open.
        const h = harness({ applyToEditor: vi.fn(() => false) } as never)
        await h.commands.execute(ASSET_DELETE, target)
        expect(h.removed).toEqual([])
    })

    it('while the index builds: deletes a file the graph keeps, saying where it is used is not known, and refuses one it would delete permanently', async () => {
        const building = () => ({ isBuilding: () => true, assetUsage: async () => ({ references: 0, documents: [] }) }) as never
        const kept = harness({ index: building })
        await kept.commands.execute(ASSET_DELETE, target)
        expect(asked(kept).lines[0]).toMatch(/^Where this file is used is not known yet/)
        expect(kept.removed).toEqual([[ASSET_ID]])
        // Not known, so not proved unused: the notice's Undo is the way back, not the editor's.
        expect(kept.deps.noteDeleted).not.toHaveBeenCalled()

        const folder = harness({ index: building, permanent: async () => true })
        await folder.commands.execute(ASSET_DELETE, target)
        expect(asked(folder)).toMatchObject({ confirm: null, unlink: true })
        expect(folder.removed).toEqual([])
    })

    it('refuses to delete the file while offline, and still lets the reference go', async () => {
        const h = harness({
            tools: () => ({ identify: () => ASSET_ID, readyToDeleteBytes: async () => ({ ready: false, reason: 'offline' }), remove: async () => 0 }),
        } as never)
        await h.commands.execute(ASSET_DELETE, target)
        expect(asked(h)).toMatchObject({ confirm: null, unlink: true })
        expect(h.removed).toEqual([])
    })

    it('warns about a protected document it could not check, asking it with the asset identity, and deletes', async () => {
        const protectedUsage = vi.fn(async () => ({ references: 0, documents: [], locked: 1, unread: 0 }))
        const h = harness({ protectedUsage } as never)
        await h.commands.execute(ASSET_DELETE, target)
        expect(protectedUsage).toHaveBeenCalledWith([ASSET_ID])
        expect(asked(h).warning).toBe('1 protected document was not checked. A link to this file there will show the file as missing.')
        expect(h.removed).toEqual([[ASSET_ID]])
    })

    it('names the file by its reference when it cannot be fetched, and still deletes it', async () => {
        const h = harness({
            store: () => ({
                resolve: async () => {
                    throw new AssetIntegrityError()
                },
            }) as never,
        })
        await h.commands.execute(ASSET_DELETE, target)
        expect(asked(h).title).toBe('Delete q3-report.pdf?')
        expect(h.removed).toEqual([[ASSET_ID]])
        expect(h.deps.onError).not.toHaveBeenCalled()
    })

    it('reports a damaged file on download in words the user can act on', async () => {
        const h = harness({
            store: () => ({
                resolve: async () => {
                    throw new AssetIntegrityError()
                },
            }) as never,
        })
        await h.commands.execute(ASSET_DOWNLOAD, target)
        expect(h.deps.download).not.toHaveBeenCalled()
        expect(h.deps.onError).toHaveBeenCalledWith('This file did not arrive complete, so it was not opened. Try again in a moment.')
    })

    it('refuses a reference the surface only shows, having no line to take it out of', async () => {
        const h = harness()
        await h.commands.execute(ASSET_DELETE, { kind: 'asset', ref: REF })
        expect(h.deps.askDelete).not.toHaveBeenCalled()
        expect(h.deps.applyToEditor).not.toHaveBeenCalled()
        expect(h.removed).toEqual([])
    })
})

describe('asset.delete-file (a file\'s tab, a reader, the Library)', () => {
    it('deletes the file and leaves every reference, naming the documents that link to it', async () => {
        const h = harness({ index: usedIn('Garden', 'Watering') })
        await h.commands.execute(ASSET_DELETE_FILE, { kind: 'asset', ref: REF, name: 'Q3 Report.pdf' })
        expect(asked(h)).toMatchObject({
            title: 'Delete Q3 Report.pdf?',
            lines: ['Garden and Watering link to this file. Those links will show the file as missing.', KEPT],
            unlink: false,
            confirm: 'Delete',
        })
        expect(h.deps.applyToEditor).not.toHaveBeenCalled()
        expect(h.removed).toEqual([[ASSET_ID]])
        expect(h.deps.deleted).toHaveBeenCalledWith([{ assetId: ASSET_ID, name: 'Q3 Report.pdf' }])
    })

    it('deletes nothing when cancelled, and asks nothing for a reference that names no file', async () => {
        const cancelled = harness({}, 'cancel')
        await cancelled.commands.execute(ASSET_DELETE_FILE, { kind: 'asset', ref: REF })
        expect(cancelled.removed).toEqual([])
        expect(cancelled.deps.deleted).not.toHaveBeenCalled()

        const unknown = harness()
        await unknown.commands.execute(ASSET_DELETE_FILE, { kind: 'asset', ref: '../assets/other.pdf' })
        expect(unknown.deps.askDelete).not.toHaveBeenCalled()
    })

    it('names the file from its reference when no name is given, without reading the file', async () => {
        const resolve = vi.fn(async () => ({ url: 'blob:x', name: 'Q3 Report.pdf', type: 'application/pdf' }))
        const h = harness({ store: () => ({ resolve }) as never })
        await h.commands.execute(ASSET_DELETE_FILE, { kind: 'asset', ref: REF })
        expect(asked(h).title).toBe('Delete q3-report.pdf?')
        expect(resolve).not.toHaveBeenCalled()
    })
})

describe('asset.restore-file and asset.remove-reference (a reference whose file is missing)', () => {
    it('restores the file, and says plainly when it was deleted permanently', async () => {
        const restore = vi.fn(async () => 'restored' as const)
        const h = harness({ restore })
        expect(await h.commands.execute(ASSET_RESTORE_FILE, target)).toBe(true)
        expect(restore).toHaveBeenCalledWith(ASSET_ID)

        const gone = harness({ restore: async () => 'gone' as const })
        expect(await gone.commands.execute(ASSET_RESTORE_FILE, target)).toBe(false)
        expect(gone.deps.onError).toHaveBeenCalledWith('q3-report.pdf has been deleted permanently, so it cannot be restored.')
    })

    it('removes the reference alone, asking nothing, and only where there is a line to take it from', async () => {
        const h = harness()
        await h.commands.execute(ASSET_REMOVE_REFERENCE, target)
        expect(h.deps.applyToEditor).toHaveBeenCalledTimes(1)
        expect(h.deps.askDelete).not.toHaveBeenCalled()
        await h.commands.execute(ASSET_REMOVE_REFERENCE, { kind: 'asset', ref: REF })
        expect(h.deps.applyToEditor).toHaveBeenCalledTimes(1)
    })
})

describe('the context menu rows', () => {
    it('offers all three on an asset, with delete grouped away', () => {
        const h = harness()

        const rows = listContextMenuItems(h.contributions, target)

        expect(rows.map((r) => r.label)).toEqual(['Download', 'Open in a new tab', 'Delete…'])
        expect(rows[2].separatorBefore).toBe(true)
    })

    it('names both places a PDF can open, where a Pane can be beside the link’s, and only for a PDF or an EBook', () => {
        const h = harness({ canOpenBeside: () => true } as never)

        const rows = listContextMenuItems(h.contributions, target)
        expect(rows.map((r) => r.label)).toEqual(['Download', 'Open in pane to the right', 'Open in a new tab', 'Delete…'])
        expect(rows.map((r) => r.command).slice(1, 3)).toEqual([ASSET_OPEN_TO_THE_RIGHT, ASSET_OPEN_IN_TAB])
        // A picture opens as a tab, and has the one row.
        expect(listContextMenuItems(h.contributions, imageTarget).map((r) => r.label)).not.toContain('Open in pane to the right')
    })

    it('leads with copy on an image and offers View larger just before open, only on an image', () => {
        const h = harness()

        expect(listContextMenuItems(h.contributions, imageTarget).map((r) => r.label)).toEqual([
            'Copy image',
            'Download',
            'View larger',
            'Open in a new tab',
            'Delete…',
        ])
        expect(listContextMenuItems(h.contributions, target).map((r) => r.label)).not.toContain('Copy image')
        expect(listContextMenuItems(h.contributions, target).map((r) => r.label)).not.toContain('View larger')
    })

    it('hides open-in-a-tab when nothing can show the type', () => {
        const h = harness({ canOpen: () => false } as never)

        expect(listContextMenuItems(h.contributions, target).map((r) => r.label)).toEqual([
            'Download',
            'Delete…',
        ])
    })

    it('drops delete on a reference the surface only shows', () => {
        const h = harness()

        expect(listContextMenuItems(h.contributions, { kind: 'asset', ref: REF }).map((r) => r.label)).toEqual([
            'Download',
            'Open in a new tab',
        ])
    })

    it('offers none of them on a document target', () => {
        const h = harness()

        expect(listContextMenuItems(h.contributions, { kind: 'favourite', concept: 'Physics' })).toEqual([])
    })

    it('unregisters cleanly', () => {
        const h = harness()

        h.dispose()

        expect(listContextMenuItems(h.contributions, target)).toEqual([])
        expect(h.commands.has(ASSET_DELETE)).toBe(false)
    })
})
