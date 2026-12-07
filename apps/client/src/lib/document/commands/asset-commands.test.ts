import { describe, expect, it, vi } from 'vitest'

import { AssetIntegrityError } from '#lib/storage/fs/asset-store.js'
import { createCommandRegistry, createContributionRegistry, listContextMenuItems } from '#lib/surface/index.js'
import type { AssetContextMenuTarget } from '#lib/surface/index.js'

import {
    ASSET_COPY_IMAGE,
    ASSET_DELETE,
    ASSET_DOWNLOAD,
    ASSET_OPEN,
    ASSET_VIEW_IMAGE,
    type AssetCommandDeps,
    type AssetDeleteChoice,
    assetViewTarget,
    registerAssetCommands,
} from './asset-commands'

const REF = '../assets/q3-report.a1b2c3d4.pdf'
const ASSET_ID = 'q3-report.a1b2c3d4.pdf'
const target: AssetContextMenuTarget = { kind: 'asset', ref: REF, line: 3, occurrence: 0, concept: 'Garden' }
const IMAGE_REF = '../assets/chart.a1b2c3d4.png'
const imageTarget: AssetContextMenuTarget = { kind: 'asset', ref: IMAGE_REF, line: 5, occurrence: 0 }

function harness(overrides: Partial<AssetCommandDeps> = {}, choice: AssetDeleteChoice = 'delete') {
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
        promptDelete: vi.fn(async () => choice),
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
        expect(h.deps.openAsset).toHaveBeenCalledWith(ASSET_ID, REF, target.line, 'Garden', undefined)
    })

    it('opens the tab beside the panel a link asks for, as a link in an extension\'s quote does', async () => {
        const h = harness()

        await h.commands.execute(ASSET_OPEN, { kind: 'asset', ref: REF, beside: 'flashcards.review' } satisfies AssetContextMenuTarget)

        expect(h.deps.openAsset).toHaveBeenCalledWith(ASSET_ID, REF, undefined, undefined, 'flashcards.review')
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

describe('asset.delete', () => {
    it('removes the reference and destroys the bytes when it is the last one', async () => {
        const h = harness()

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.applyToEditor).toHaveBeenCalled()
        expect(h.removed).toEqual([[ASSET_ID]])
    })

    it('names the asset and the plan to the dialog', async () => {
        const h = harness()

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.promptDelete).toHaveBeenCalledWith({
            name: 'Q3 Report.pdf',
            plan: {
                deleteBytes: true,
                references: 1,
                documents: [{ concept: 'Alpha', kind: 'page', references: 1 }],
            },
        })
    })

    it('tells the dialog when annotations go with the file, and only when the file goes', async () => {
        const h = harness({ holdsNotes: async () => true })
        await h.commands.execute(ASSET_DELETE, target)
        expect(h.deps.promptDelete).toHaveBeenCalledWith(expect.objectContaining({ takesNotes: true }))

        const unsure = harness({ holdsNotes: async () => Promise.reject(new Error('offline')) })
        await unsure.commands.execute(ASSET_DELETE, target)
        expect(unsure.deps.promptDelete).toHaveBeenCalledWith(expect.not.objectContaining({ takesNotes: true }))
    })

    it('does nothing at all when the dialog is cancelled', async () => {
        const h = harness({}, 'cancel')

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.applyToEditor).not.toHaveBeenCalled()
        expect(h.removed).toEqual([])
    })

    it('removes only the reference when the user chose to unlink', async () => {
        const h = harness({}, 'unlink')

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.applyToEditor).toHaveBeenCalled()
        expect(h.removed).toEqual([])
    })

    it('keeps the bytes when the asset is used elsewhere, whatever the dialog returns', async () => {
        const h = harness({
            index: () => ({
                isBuilding: () => false,
                assetUsage: async () => ({
                    references: 3,
                    documents: [{ concept: 'Alpha', kind: 'page', references: 2 }],
                }),
            }),
        } as never)

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.removed).toEqual([])
    })

    it('never destroys bytes without first removing the reference', async () => {
        // The editor moved on: the line was edited away while the dialog was open. Destroying
        // the bytes now would leave a live reference pointing at nothing.
        const h = harness({ applyToEditor: vi.fn(() => false) } as never)

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.removed).toEqual([])
    })

    it('keeps the bytes while the index is still building', async () => {
        const h = harness({
            index: () => ({ isBuilding: () => true, assetUsage: async () => ({ references: 0, documents: [] }) }),
        } as never)

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.promptDelete).toHaveBeenCalledWith(
            expect.objectContaining({ plan: expect.objectContaining({ deleteBytes: false, blockedBy: 'index-building' }) }),
        )
        expect(h.removed).toEqual([])
    })

    it('keeps the bytes when the synced graph cannot prove it is current', async () => {
        const h = harness({
            tools: () => ({
                identify: () => ASSET_ID,
                readyToDeleteBytes: async () => ({ ready: false, reason: 'offline' }),
                remove: async () => 0,
                scan: async () => ({ orphans: [], totalAssets: 0, scannedDocuments: 0 }),
            }),
        } as never)

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.promptDelete).toHaveBeenCalledWith(
            expect.objectContaining({ plan: expect.objectContaining({ deleteBytes: false, blockedBy: 'offline' }) }),
        )
    })

    it('destroys the bytes past a locked protected document, asking it with the asset identity', async () => {
        // The index never holds a protected document, so it is asked on its own.
        const protectedUsage = vi.fn(async () => ({ references: 0, documents: [], locked: 1, unread: 0 }))
        const h = harness({ protectedUsage } as never)

        await h.commands.execute(ASSET_DELETE, target)

        expect(protectedUsage).toHaveBeenCalledWith([ASSET_ID])
        expect(h.deps.promptDelete).toHaveBeenCalledWith(
            expect.objectContaining({ plan: expect.objectContaining({ deleteBytes: true, lockedProtected: 1 }) }),
        )
        expect(h.removed).toEqual([[ASSET_ID]])
    })

    it('destroys the bytes past a protected document that could not be read at all', async () => {
        const protectedUsage = vi.fn(async () => ({ references: 0, documents: [], locked: 0, unread: 1 }))
        const h = harness({ protectedUsage } as never)

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.promptDelete).toHaveBeenCalledWith(
            expect.objectContaining({ plan: expect.objectContaining({ deleteBytes: true, unreadProtected: 1 }) }),
        )
        expect(h.removed).toEqual([[ASSET_ID]])
    })

    it('falls back to the reference when the asset cannot be resolved for a name', async () => {
        const h = harness({ store: () => ({ resolve: async () => null }) as never })

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.promptDelete).toHaveBeenCalledWith(expect.objectContaining({ name: REF }))
    })

    it('still deletes a file that arrived damaged or cannot be fetched: the name is only for the prompt', async () => {
        const h = harness({
            store: () => ({
                resolve: async () => {
                    throw new AssetIntegrityError()
                },
            }) as never,
        })

        await h.commands.execute(ASSET_DELETE, target)

        expect(h.deps.promptDelete).toHaveBeenCalledWith(expect.objectContaining({ name: REF }))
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
        // The Backlinks View renders another document's line. Delete edits the ACTIVE editor,
        // which is not that document, so there is nothing here it could correctly remove.
        const h = harness()

        await h.commands.execute(ASSET_DELETE, { kind: 'asset', ref: REF })

        expect(h.deps.promptDelete).not.toHaveBeenCalled()
        expect(h.deps.applyToEditor).not.toHaveBeenCalled()
        expect(h.removed).toEqual([])
    })
})

describe('the context menu rows', () => {
    it('offers all three on an asset, with delete grouped away', () => {
        const h = harness()

        const rows = listContextMenuItems(h.contributions, target)

        expect(rows.map((r) => r.label)).toEqual(['Download', 'Open in a new tab', 'Delete…'])
        expect(rows[2].separatorBefore).toBe(true)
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
