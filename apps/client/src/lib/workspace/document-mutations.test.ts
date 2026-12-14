import { describe, expect, it, vi } from 'vitest'

import { createLayoutController } from '#lib/layout/controller.js'
import { createStubRenderer } from '#lib/layout/testing/stub-renderer.js'
import type { RenamePlan, RenameResult } from '#lib/storage/rename.js'

import {
    INDEX_CATCH_UP_MS,
    PREVIEW_CATCH_UP_MS,
    createDocumentMutationController,
    deleteDocumentMessage,
    deleteRefusedAsIncludeMessage,
    renameDocumentSummary,
} from './document-mutations'

const plan: RenamePlan = {
    direct: { from: 'Old', to: 'New', hasDocument: true, merges: false, redirects: false, into: 'New' },
    cascade: [{ from: '[[Old]] Child', to: '[[New]] Child', hasDocument: true, merges: false, redirects: false, into: '[[New]] Child' }],
    aliases: [],
    aliasOf: null,
    referencingDocuments: 2,
    refusal: null,
}

const result: RenameResult = {
    concept: 'New',
    aliasOf: null,
    rewritten: 2,
    rewrittenDocuments: ['Essay', 'Diary'],
    cascaded: 1,
    merged: 1,
    aliasesRewritten: ['P'],
}

/** A layout with the given documents open in one Pane, `front` at the front. */
function layoutWith(open: string[], front: string | null) {
    const key = (target: string) => `document:${target}`
    return {
        closeView: vi.fn(),
        replaceView: vi.fn(),
        isOpen: vi.fn((view: { target: string }) => open.includes(view.target)),
        serialize: () => ({
            model: {
                regions: {
                    main: {
                        panes: [{ id: 'main-1', views: open.map((target) => ({ panelId: key(target) })), activePanelId: front ? key(front) : null }],
                    },
                },
            },
        }),
    }
}

/** The document Views the layout was asked to re-key, `from -> to` by target, in order. Each page's map is re-keyed beside it. */
function replaced(layout: { replaceView: ReturnType<typeof vi.fn> }): string[] {
    return layout.replaceView.mock.calls.filter(([from]) => from.kind === 'document').map(([from, to]) => `${from.target} -> ${to.target}`)
}

describe('workspace document mutations', () => {
    // A document alone in a Pane beside another: closing it first emptied its Pane, which went, and
    // the new name opened in the Pane left over. The layout re-keys it in place (`replaceView`), which
    // keeps its Pane and its seat there (controller-replace.test.ts).
    it('re-keys a document in place, through the layout', async () => {
        const key = (target: string) => `document:${target}`
        const layout = {
            closeView: vi.fn(),
            replaceView: vi.fn(),
            isOpen: vi.fn((view: { target: string }) => ['Notes', 'Garden'].includes(view.target)),
            serialize: () => ({
                model: {
                    regions: {
                        main: {
                            panes: [
                                { id: 'main-1', views: [{ panelId: key('Notes') }], activePanelId: key('Notes') },
                                { id: 'main-2', views: [{ panelId: key('Garden') }], activePanelId: key('Garden') },
                            ],
                        },
                    },
                },
            }),
        }
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn().mockResolvedValue(null),
                renamePage: vi.fn().mockResolvedValue({ ...result, concept: 'Pantry', cascaded: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })

        await controller.rename('Garden', null, 'Pantry', 'rewrite')

        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: 'Garden' }, { kind: 'document', target: 'Pantry' })
        // The page's map is a View of the same page: its tab follows the name too, or it would name a page that is gone.
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'mindmap', target: 'Garden' }, { kind: 'mindmap', target: 'Pantry' })
        expect(layout.closeView).not.toHaveBeenCalled()
    })

    it('follows a rename that already happened: favourites, recents and the open View', async () => {
        const layout = layoutWith(['Kanban'], 'Kanban')
        const recents = { forget: vi.fn(), rename: vi.fn() }
        const renameFavourite = vi.fn().mockResolvedValue(undefined)
        const renameBookmarks = vi.fn().mockResolvedValue(undefined)
        const controller = createDocumentMutationController({
            store: () => undefined,
            index: () => undefined,
            layout: () => layout,
            recents: () => recents,
            renameFavourite,
            renameBookmarks,
        })

        await controller.followRename('Kanban', 'Kanban 2')

        expect(renameFavourite).toHaveBeenCalledWith('Kanban', 'Kanban 2')
        expect(renameBookmarks).toHaveBeenCalledWith('Kanban', 'Kanban 2')
        expect(recents.rename).toHaveBeenCalledWith('Kanban', 'Kanban 2')
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: 'Kanban' }, { kind: 'document', target: 'Kanban 2' })
    })

    it('refuses to delete a document a publication includes, naming where and what to undo', () => {
        expect(deleteRefusedAsIncludeMessage('Site Footer', ['docs'])).toBe(
            '"Site Footer" is used as an include by the publication docs, so it cannot be deleted. Remove it from that publication\'s includes in Settings → Publish, then delete it.',
        )
        expect(deleteRefusedAsIncludeMessage('Site Footer', ['blog', 'docs'])).toBe(
            '"Site Footer" is used as an include by the publications blog and docs, so it cannot be deleted. Remove it from those publications\' includes in Settings → Publish, then delete it.',
        )
    })

    it('keeps the established delete confirmation wording', () => {
        expect(deleteDocumentMessage('Notes', null)).toBe(
            '"Notes" will be removed. Nothing links to it. This cannot be undone.',
        )
        expect(deleteDocumentMessage('Notes', 1)).toBe(
            '"Notes" will be removed. 1 document links to it - those links will show as not-yet-created. This cannot be undone.',
        )
        expect(deleteDocumentMessage('Notes', 3)).toBe(
            '"Notes" will be removed. 3 documents link to it - those links will show as not-yet-created. This cannot be undone.',
        )
    })

    it('says how long a synced graph keeps a deleted document, and that it cannot be undone where it keeps none (ADR 0184)', () => {
        expect(deleteDocumentMessage('Notes', null, 30)).toBe(
            '"Notes" will be removed. Nothing links to it. Any member can restore it from the Library for 30 days.',
        )
        expect(deleteDocumentMessage('Notes', null, 1)).toBe(
            '"Notes" will be removed. Nothing links to it. Any member can restore it from the Library for 1 day.',
        )
        expect(deleteDocumentMessage('Notes', null, 0)).toBe('"Notes" will be removed. Nothing links to it. This cannot be undone.')
        // Synced, while the period is still being read.
        expect(deleteDocumentMessage('Notes', null, 'unknown')).toBe(
            '"Notes" will be removed. Nothing links to it. Any member can restore it from the Library for a while.',
        )
    })

    it('keeps rename outcome summaries explicit', () => {
        expect(renameDocumentSummary(result)).toBe(
            'Renamed to "New", 1 scoped document renamed, 1 merged, 2 documents updated, aliases updated in 1 document.',
        )
        expect(
            renameDocumentSummary({
                concept: 'New',
                aliasOf: null,
                rewritten: 0,
                rewrittenDocuments: [],
                cascaded: 0,
                merged: 0,
                aliasesRewritten: [],
            }),
        ).toBe('Renamed to "New".')
    })

    // A renamed alias leaves the page's title as it was (ADR 0065, amended 2026-10-04), so the notice
    // names the page that now answers to the new form, and does not count that page again among the
    // documents whose aliases changed.
    it('says which page answers to a renamed alias', () => {
        expect(
            renameDocumentSummary({
                concept: 'Boards',
                aliasOf: 'Kanban',
                rewritten: 1,
                rewrittenDocuments: ['Notes'],
                cascaded: 0,
                merged: 0,
                aliasesRewritten: ['Kanban'],
            }),
        ).toBe('"Kanban" now answers to "Boards", 1 document updated.')
        // A holder the cascade retitled is named as it is now, once, whatever case the lists use.
        expect(
            renameDocumentSummary({
                concept: 'New',
                aliasOf: '[[New]] Notes',
                rewritten: 0,
                rewrittenDocuments: [],
                cascaded: 1,
                merged: 0,
                aliasesRewritten: ['[[new]] notes'],
            }),
        ).toBe('"[[New]] Notes" now answers to "New", 1 scoped document renamed.')
    })

    it('plans, renames and deletes through explicit collaborators', async () => {
        const store = {
            planRename: vi.fn().mockResolvedValue(plan),
            renamePage: vi.fn().mockResolvedValue(result),
            deleteDocument: vi.fn().mockResolvedValue(undefined),
        }
        // Four groups link to Old's page; the third only carries it in its title (`[[Old]] Child`,
        // scoped by it - ADR 0083), and the fourth says another of its names. The rewrite changes
        // neither, so the body-rewrite count the dialog shows includes neither.
        const index = {
            backlinks: vi.fn().mockResolvedValue([
                { sourceConcept: 'Essay', refs: [{ kind: 'prose' }], bodyNames: ['old'] },
                { sourceConcept: 'Diary', refs: [{ kind: 'title' }, { kind: 'block' }], bodyNames: ['old'] },
                { sourceConcept: '[[Old]] Child', refs: [{ kind: 'title' }], bodyNames: [] },
                { sourceConcept: 'Journal', refs: [{ kind: 'prose' }], bodyNames: ['old name'] },
            ]),
        }
        const layout = layoutWith([], null)
        const recents = {
            forget: vi.fn(),
            rename: vi.fn(),
        }
        const renameFavourite = vi.fn().mockResolvedValue(undefined)
        const controller = createDocumentMutationController({
            store: () => store,
            index: () => index,
            layout: () => layout,
            recents: () => recents,
            renameFavourite,
        })

        await expect(controller.planRename('Old', 'New')).resolves.toBe(plan)
        expect(index.backlinks).toHaveBeenCalledWith('Old')
        expect(store.planRename).toHaveBeenCalledWith('Old', 'New', 2)

        await expect(controller.rename('Old', plan, 'New', 'rewrite')).resolves.toBe(result)
        // The rewrite hands the store the documents the index says reference the concept, body
        // links only: the scoped page is the cascade's, not a body to rewrite.
        expect(store.renamePage).toHaveBeenCalledWith('Old', 'New', { strategy: 'rewrite', referencing: ['Essay', 'Diary'] })
        expect(renameFavourite).toHaveBeenCalledWith('Old', 'New')
        expect(recents.rename).toHaveBeenCalledWith('Old', 'New')
        // Each document the rename moved is handed to the layout, which re-keys only the open ones:
        // neither was open here, so nothing opens. A rename never navigates.
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: 'Old' }, { kind: 'document', target: 'New' })
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: '[[Old]] Child' }, { kind: 'document', target: '[[New]] Child' })
        expect(layout.closeView).not.toHaveBeenCalled()

        await expect(controller.delete('New')).resolves.toBe(true)
        expect(store.deleteDocument).toHaveBeenCalledWith('New')
        expect(layout.closeView).toHaveBeenCalledWith({
            kind: 'document',
            target: 'New',
        })
        expect(recents.forget).toHaveBeenCalledWith('New')
    })

    it('closes the vacated Views by outcome, even when handed a stale preview plan', async () => {
        // Rename confirmed inside the preview debounce: the plan was computed for the unchanged
        // name, so every step reads from === to. The store still renamed; the Views must close.
        const stale: RenamePlan = {
            direct: { from: 'Old', to: 'Old', hasDocument: false, merges: false, redirects: false, into: 'Old' },
            cascade: [{ from: '[[Old]] Child', to: '[[Old]] Child', hasDocument: true, merges: false, redirects: false, into: '[[Old]] Child' }],
            aliases: [],
            aliasOf: null,
            referencingDocuments: 2,
            refusal: null,
        }
        const layout = layoutWith(['Old'], 'Old')
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn(),
                renamePage: vi.fn().mockResolvedValue({ concept: 'New', rewritten: 2, cascaded: 1, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })

        await controller.rename('Old', stale, 'New', 'rewrite')

        expect(replaced(layout).sort()).toEqual(['Old -> New', '[[Old]] Child -> [[New]] Child'].sort())
    })

    it('closes nothing when the rename changed nothing', async () => {
        const layout = layoutWith([], null)
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn(),
                renamePage: vi.fn().mockResolvedValue({ concept: 'Old', rewritten: 0, cascaded: 0, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        await controller.rename('Old', plan, 'Old', 'rewrite')
        expect(layout.closeView).not.toHaveBeenCalled()
        expect(layout.replaceView).not.toHaveBeenCalled()
    })

    it('re-keys open Views in place and never navigates (ADR 0065)', async () => {
        // "Old" is open but not active; "[[Old]] Child" is open AND active; the user is looking
        // at Child. After the rename Child must still be the active one, Old must be back in the
        // background under its new name, and nothing that was closed must open.
        const layout = layoutWith(['Old', '[[Old]] Child'], '[[Old]] Child')
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn(),
                renamePage: vi.fn().mockResolvedValue({ concept: 'New', rewritten: 1, cascaded: 1, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })

        await controller.rename('Old', plan, 'New', 'rewrite')

        // Re-keyed in place: the layout keeps which one is in front (controller-replace.test.ts).
        expect(replaced(layout).sort()).toEqual(['Old -> New', '[[Old]] Child -> [[New]] Child'].sort())
        expect(layout.closeView).not.toHaveBeenCalled()
    })

    it('carries an open Draft scoped by the renamed concept, which no plan can know about', async () => {
        // "[[Old]] Idea" has no document - it is a Draft someone opened from a link - so the
        // plan's cascade (documents only) does not list it. Its tab must still follow.
        const layout = layoutWith(['[[Old]] Idea', 'Notes'], 'Notes')
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn(),
                renamePage: vi.fn().mockResolvedValue({ concept: 'New', rewritten: 1, cascaded: 0, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        const bare: RenamePlan = { ...plan, cascade: [] }
        await controller.rename('Old', bare, 'New', 'rewrite')
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: '[[Old]] Idea' }, { kind: 'document', target: '[[New]] Idea' })
    })

    it('carries favourites and bookmarks through every document the rename moved, scoped ones first, and every member’s lists with them', async () => {
        // A favourite or bookmark on a scoped page follows the cascade, as the page's tab does.
        // The scoped moves come first and the renamed concept last, the order extensions hear.
        const store = {
            planRename: vi.fn().mockResolvedValue(plan),
            renamePage: vi.fn().mockResolvedValue({ ...result, merged: 0 }),
            deleteDocument: vi.fn(),
        }
        const order: string[] = []
        const renameFavourite = vi.fn(async (from: string, to: string) => void order.push(`favourite ${from} -> ${to}`))
        const renameBookmarks = vi.fn(async (from: string, to: string) => void order.push(`bookmarks ${from} -> ${to}`))
        const renameInMemberLists = vi.fn()
        const controller = createDocumentMutationController({
            store: () => store,
            index: () => undefined,
            layout: () => layoutWith([], null),
            recents: () => null,
            renameFavourite,
            renameBookmarks,
            renameInMemberLists,
        })

        await controller.rename('Old', plan, 'New', 'alias')

        expect(order).toEqual([
            'favourite [[Old]] Child -> [[New]] Child',
            'bookmarks [[Old]] Child -> [[New]] Child',
            'favourite Old -> New',
            'bookmarks Old -> New',
        ])
        expect(renameInMemberLists).toHaveBeenCalledWith([
            { from: '[[Old]] Child', to: '[[New]] Child' },
            { from: 'Old', to: 'New' },
        ])
    })

    it('finishes a rename whose favourites or bookmarks could not be written, and reports the list that did not follow', async () => {
        // The document has been renamed by the time the lists move: a bookmarks.json that cannot
        // be written must not leave the open tabs, recents, other members' lists and extensions on
        // the old name.
        const store = {
            planRename: vi.fn().mockResolvedValue(plan),
            renamePage: vi.fn().mockResolvedValue({ ...result, merged: 0 }),
            deleteDocument: vi.fn(),
        }
        const layout = layoutWith(['Old'], 'Old')
        const recents = { forget: vi.fn(), rename: vi.fn() }
        const refused = new Error('The disk is full.')
        const renameFavourite = vi.fn().mockResolvedValue(undefined)
        const renameBookmarks = vi.fn().mockRejectedValue(refused)
        const renameInMemberLists = vi.fn()
        const conceptRenamed = vi.fn()
        const listUpdateFailed = vi.fn()
        const controller = createDocumentMutationController({
            store: () => store,
            index: () => undefined,
            layout: () => layout,
            recents: () => recents,
            renameFavourite,
            renameBookmarks,
            renameInMemberLists,
            conceptRenamed,
            listUpdateFailed,
        })

        await expect(controller.rename('Old', plan, 'New', 'alias')).resolves.toEqual({ ...result, merged: 0 })

        // Every move was still tried in both lists, and the failure said once.
        expect(renameFavourite.mock.calls).toEqual([
            ['[[Old]] Child', '[[New]] Child'],
            ['Old', 'New'],
        ])
        expect(renameBookmarks).toHaveBeenCalledTimes(2)
        expect(listUpdateFailed).toHaveBeenCalledTimes(1)
        expect(listUpdateFailed).toHaveBeenCalledWith('bookmarks', refused, 'rename')
        // The rest of the rename happened.
        expect(renameInMemberLists).toHaveBeenCalledWith([
            { from: '[[Old]] Child', to: '[[New]] Child' },
            { from: 'Old', to: 'New' },
        ])
        expect(recents.rename).toHaveBeenCalledWith('Old', 'New')
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: 'Old' }, { kind: 'document', target: 'New' })
        expect(conceptRenamed).toHaveBeenCalledWith('Old', 'New')
    })

    it('follows a rename made elsewhere, and a concept moved by its link, when a list write fails, reporting it', async () => {
        const refused = new Error('The disk is full.')
        const renameFavourite = vi.fn().mockRejectedValue(refused)
        const renameBookmarks = vi.fn().mockResolvedValue(undefined)
        const listUpdateFailed = vi.fn()
        const recents = { forget: vi.fn(), rename: vi.fn() }
        const controller = createDocumentMutationController({
            store: () => undefined,
            index: () => undefined,
            layout: () => layoutWith([], null),
            recents: () => recents,
            renameFavourite,
            renameBookmarks,
            listUpdateFailed,
        })

        await expect(controller.followRename('Kanban', 'Kanban 2')).resolves.toBeUndefined()
        expect(renameBookmarks).toHaveBeenCalledWith('Kanban', 'Kanban 2')
        expect(recents.rename).toHaveBeenCalledWith('Kanban', 'Kanban 2')
        expect(listUpdateFailed).toHaveBeenCalledWith('favourites', refused, 'rename')

        await expect(controller.followConceptMove('Kitchen', 'Pantry')).resolves.toBeUndefined()
        expect(renameBookmarks).toHaveBeenLastCalledWith('Kitchen', 'Pantry')
        expect(listUpdateFailed).toHaveBeenCalledTimes(2)
    })

    it('carries the lists through a case-only rename, and every member’s lists through a concept moved by its link', async () => {
        const renameInMemberLists = vi.fn()
        const renameFavourite = vi.fn().mockResolvedValue(undefined)
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn().mockResolvedValue(null),
                renamePage: vi.fn().mockResolvedValue({ ...result, concept: 'OLD', cascaded: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => undefined,
            recents: () => null,
            renameFavourite,
            renameInMemberLists,
        })
        await controller.rename('Old', null, 'OLD', 'alias')
        expect(renameFavourite).toHaveBeenCalledWith('Old', 'OLD')
        expect(renameInMemberLists).toHaveBeenCalledWith([{ from: 'Old', to: 'OLD' }])

        await controller.followConceptMove('Kitchen', 'Pantry')
        expect(renameInMemberLists).toHaveBeenLastCalledWith([{ from: 'Kitchen', to: 'Pantry' }])
    })

    // The concept's key is unchanged, but the store retires the document open under the old
    // spelling: a tab left on it keeps the old name and edits a handle the store no longer holds.
    it('re-keys the open View through a case-only rename', async () => {
        const layout = layoutWith(['Notes', 'Garden'], 'Garden')
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn().mockResolvedValue(null),
                renamePage: vi.fn().mockResolvedValue({ ...result, concept: 'garden', cascaded: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })

        await controller.rename('Garden', null, 'garden', 'rewrite')

        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'document', target: 'Garden' }, { kind: 'document', target: 'garden' })
        expect(replaced(layout)).toEqual(['Garden -> garden'])
    })

    it('leaves the open View alone when the name it was given is the one it had', async () => {
        const layout = layoutWith(['Garden'], 'Garden')
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn().mockResolvedValue(null),
                renamePage: vi.fn().mockResolvedValue({ ...result, concept: 'Garden', cascaded: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })

        await controller.rename('Garden', null, 'Garden', 'rewrite')

        expect(layout.closeView).not.toHaveBeenCalled()
        expect(layout.replaceView).not.toHaveBeenCalled()
    })

    it('leaves other members’ lists alone when following a rename made elsewhere: the renaming Client updated them', async () => {
        const renameInMemberLists = vi.fn()
        const controller = createDocumentMutationController({
            store: () => undefined,
            index: () => undefined,
            layout: () => undefined,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
            renameInMemberLists,
        })
        await controller.followRename('Kanban', 'Kanban 2')
        expect(renameInMemberLists).not.toHaveBeenCalled()
    })

    it('follows a concept moved by its only link: the Draft over it, and over anything scoped by it', async () => {
        const layout = layoutWith(['Old', 'Really [[Complex [[Old]]]] Thing', 'Notes'], 'Notes')
        const recents = { forget: vi.fn(), rename: vi.fn() }
        const renameFavourite = vi.fn().mockResolvedValue(undefined)
        const controller = createDocumentMutationController({
            store: () => ({ planRename: vi.fn(), renamePage: vi.fn(), deleteDocument: vi.fn() }),
            index: () => undefined,
            layout: () => layout,
            recents: () => recents,
            renameFavourite,
        })
        await controller.followConceptMove('Old', 'New')
        // Notes is untouched.
        expect(replaced(layout).sort()).toEqual(['Old -> New', 'Really [[Complex [[Old]]]] Thing -> Really [[Complex [[New]]]] Thing'].sort())
        expect(recents.rename).toHaveBeenCalledWith('Old', 'New')
        expect(renameFavourite).toHaveBeenCalledWith('Old', 'New')
    })

    it('opens nothing when the renamed document was not open', async () => {
        const layout = createLayoutController({ renderer: createStubRenderer() })
        layout.openView({ kind: 'document', target: 'Notes' })
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn(),
                renamePage: vi.fn().mockResolvedValue({ concept: 'New', rewritten: 1, cascaded: 0, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        await controller.rename('Old', plan, 'New', 'rewrite')
        expect(layout.serialize().model.regions.main.panes[0].views.map((v) => v.panelId)).toEqual(['document:Notes'])
    })

    it('preserves no-op behaviour before the graph store exists', async () => {
        const controller = createDocumentMutationController({
            store: () => undefined,
            index: () => undefined,
            layout: () => undefined,
            recents: () => null,
            renameFavourite: vi.fn(),
        })

        await expect(controller.planRename('Old', 'New')).resolves.toBeNull()
        await expect(controller.delete('Old')).resolves.toBe(false)
    })
})

/** A layout of one Pane holding the Views named by `keys` (`kanban.board:Acme`, `document:Notes`), `front` at the front. */
function layoutOf(keys: string[], front: string | null) {
    const key = (view: { kind: string; target: string }) => `${view.kind}:${view.target}`
    return {
        closeView: vi.fn(),
        replaceView: vi.fn(),
        isOpen: vi.fn((view: { kind: string; target: string }) => keys.includes(key(view))),
        serialize: () => ({
            model: { regions: { main: { panes: [{ id: 'main-1', views: keys.map((panelId) => ({ panelId })), activePanelId: front }] } } },
        }),
    }
}

/** A board is about a concept, as its registry entry says (ADR 0113). */
const boards = (kind: string) => kind === 'kanban.board'

function controllerOver(layout: ReturnType<typeof layoutOf>, renamedTo = 'New', followsConcept: (kind: string) => boolean = boards) {
    return createDocumentMutationController({
        followsConcept,
        store: () => ({
            planRename: vi.fn(),
            renamePage: vi.fn().mockResolvedValue({ concept: renamedTo, rewritten: 0, cascaded: 0, merged: 0 }),
            deleteDocument: vi.fn(),
        }),
        index: () => undefined,
        layout: () => layout,
        recents: () => null,
        renameFavourite: vi.fn().mockResolvedValue(undefined),
    })
}

// A Kanban Board follows its concept through a rename and is retitled in place (ADR 0113).
describe('boards follow their concept', () => {
    it('re-keys an open board in place, through the layout', async () => {
        const layout = layoutOf(['document:Notes', 'kanban.board:Old'], 'kanban.board:Old')
        await controllerOver(layout).rename('Old', plan, 'New', 'rewrite')
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'kanban.board', target: 'Old' }, { kind: 'kanban.board', target: 'New' })
    })

    it("matches a board's concept whatever the case", async () => {
        const layout = layoutOf(['document:Notes', 'kanban.board:old'], 'document:Notes')
        await controllerOver(layout).rename('Old', plan, 'New', 'rewrite')
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'kanban.board', target: 'old' }, { kind: 'kanban.board', target: 'New' })
    })

    it('carries a board over a concept the renamed one scopes, and leaves other boards alone', async () => {
        const layout = layoutOf(['kanban.board:[[Old]] Website', 'kanban.board:Other'], 'kanban.board:Other')
        await controllerOver(layout).rename('Old', plan, 'New', 'rewrite')
        expect(layout.replaceView).toHaveBeenCalledWith({ kind: 'kanban.board', target: '[[Old]] Website' }, { kind: 'kanban.board', target: '[[New]] Website' })
        expect(replaced(layout).filter((line) => line.startsWith('Other'))).toEqual([])
    })

    it('follows a rename made elsewhere, and a concept moved by its only link', async () => {
        const elsewhere = layoutOf(['kanban.board:Old'], 'kanban.board:Old')
        await controllerOver(elsewhere).followRename('Old', 'New')
        expect(elsewhere.replaceView).toHaveBeenCalledWith({ kind: 'kanban.board', target: 'Old' }, { kind: 'kanban.board', target: 'New' })

        const moved = layoutOf(['kanban.board:Old', 'kanban.board:[[Old]] Idea'], null)
        await controllerOver(moved).followConceptMove('Old', 'New')
        expect(moved.replaceView).toHaveBeenCalledWith({ kind: 'kanban.board', target: 'Old' }, { kind: 'kanban.board', target: 'New' })
        expect(moved.replaceView).toHaveBeenCalledWith({ kind: 'kanban.board', target: '[[Old]] Idea' }, { kind: 'kanban.board', target: '[[New]] Idea' })
    })

    it('keeps a board open when its document is deleted: its tasks can still answer to the concept', async () => {
        const layout = layoutOf(['document:Old', 'kanban.board:Old'], 'document:Old')
        await controllerOver(layout).delete('Old')
        // The page's own tab and its map's: a map of a page that is gone would write the page back at the next key.
        expect(layout.closeView).toHaveBeenCalledTimes(2)
        expect(layout.closeView).toHaveBeenCalledWith({ kind: 'document', target: 'Old' })
        expect(layout.closeView).toHaveBeenCalledWith({ kind: 'mindmap', target: 'Old' })
    })
})

// A delete takes the document out of the person's lists, and every Member's on a synced graph
// (ADR 0036 §4, amended 2026-11-03): its favourites and the bookmarks into it, by any of its names.
describe('a delete forgets the document in the lists', () => {
    function deleting(options: { forgetFavourites?: () => Promise<void>; forgetBookmarks?: () => Promise<void> } = {}) {
        const order: string[] = []
        const store = {
            planRename: vi.fn(),
            renamePage: vi.fn(),
            deleteDocument: vi.fn(async (concept: string) => void order.push(`delete ${concept}`)),
            listDocuments: vi.fn(() => {
                order.push('names')
                return [
                    { concept: 'Kitchen', aliases: [] },
                    { concept: 'Garden', aliases: ['Yard', 'Allotment'] },
                ]
            }),
        }
        const forgetFavourites = vi.fn(options.forgetFavourites ?? (async (names: readonly string[]) => void order.push(`favourites ${names.join(', ')}`)))
        const forgetBookmarks = vi.fn(options.forgetBookmarks ?? (async (names: readonly string[]) => void order.push(`bookmarks ${names.join(', ')}`)))
        const forgetInMemberLists = vi.fn((names: readonly string[]) => void order.push(`members ${names.join(', ')}`))
        const listUpdateFailed = vi.fn()
        const controller = createDocumentMutationController({
            store: () => store,
            index: () => undefined,
            layout: () => layoutWith(['Garden'], 'Garden'),
            recents: () => ({ forget: vi.fn(), rename: vi.fn() }),
            renameFavourite: vi.fn(),
            forgetFavourites,
            forgetBookmarks,
            forgetInMemberLists,
            listUpdateFailed,
        })
        return { controller, order, store, forgetFavourites, forgetBookmarks, forgetInMemberLists, listUpdateFailed }
    }

    it('reads its names before the delete, then forgets it by its title and every alias, in this person’s lists and every Member’s', async () => {
        const { controller, order } = deleting()
        await expect(controller.delete('garden')).resolves.toBe(true)
        // The names come from the registry, which no longer holds the document after the delete.
        expect(order).toEqual([
            'names',
            'delete garden',
            'favourites Garden, Yard, Allotment',
            'bookmarks Garden, Yard, Allotment',
            'members Garden, Yard, Allotment',
        ])
    })

    it('forgets the name it was given when the store does not know the document', async () => {
        const { controller, forgetFavourites, store } = deleting()
        store.listDocuments.mockReturnValue([])
        await controller.delete('Shed')
        expect(forgetFavourites).toHaveBeenCalledWith(['Shed'])
    })

    it('still deletes, and says which list kept the name, when a list cannot be written', async () => {
        const refused = new Error('read-only folder')
        const { controller, forgetBookmarks, forgetInMemberLists, listUpdateFailed } = deleting({ forgetFavourites: () => Promise.reject(refused) })
        await expect(controller.delete('Garden')).resolves.toBe(true)
        expect(listUpdateFailed).toHaveBeenCalledTimes(1)
        expect(listUpdateFailed).toHaveBeenCalledWith('favourites', refused, 'delete')
        // The other lists still lose it: the document has gone either way.
        expect(forgetBookmarks).toHaveBeenCalled()
        expect(forgetInMemberLists).toHaveBeenCalled()
    })

    it('touches no list when the delete itself fails', async () => {
        const { controller, store, forgetFavourites, forgetInMemberLists } = deleting()
        store.deleteDocument.mockRejectedValue(new Error('offline'))
        await expect(controller.delete('Garden')).rejects.toThrow('offline')
        expect(forgetFavourites).not.toHaveBeenCalled()
        expect(forgetInMemberLists).not.toHaveBeenCalled()
    })
})

// Any View an extension says is about a concept follows it the same way: a Map View (ADR 0118).
describe('other concept Views follow their concept', () => {
    const maps = (kind: string) => kind === 'maps.map'

    it('re-keys a Map View through a rename, a rename made elsewhere and a moved concept', async () => {
        const renamed = layoutOf(['document:Notes', 'maps.map:Old', 'maps.map:[[Old]] Website'], 'maps.map:Old')
        await controllerOver(renamed, 'New', maps).rename('Old', plan, 'New', 'rewrite')
        expect(renamed.replaceView).toHaveBeenCalledWith({ kind: 'maps.map', target: 'Old' }, { kind: 'maps.map', target: 'New' })
        expect(renamed.replaceView).toHaveBeenCalledWith({ kind: 'maps.map', target: '[[Old]] Website' }, { kind: 'maps.map', target: '[[New]] Website' })

        const elsewhere = layoutOf(['maps.map:Old'], null)
        await controllerOver(elsewhere, 'New', maps).followRename('Old', 'New')
        expect(elsewhere.replaceView).toHaveBeenCalledWith({ kind: 'maps.map', target: 'Old' }, { kind: 'maps.map', target: 'New' })

        const moved = layoutOf(['maps.map:Old'], 'maps.map:Old')
        await controllerOver(moved, 'New', maps).followConceptMove('Old', 'New')
        expect(moved.replaceView).toHaveBeenCalledWith({ kind: 'maps.map', target: 'Old' }, { kind: 'maps.map', target: 'New' })
    })

    it('leaves alone a View whose kind is not about a concept', async () => {
        const layout = layoutOf(['asset:Old', 'maps.whole:whole'], 'asset:Old')
        await controllerOver(layout, 'New', maps).rename('Old', plan, 'New', 'rewrite')
        expect(layout.replaceView).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'asset' }), expect.anything())
        expect(layout.replaceView).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'maps.whole' }), expect.anything())
    })
})

// Extensions hear each concept a rename moved, as the `concept:renamed` Event (ADR 0121), before
// the Views about it follow, so one keeping state under the old name hands it over first.
describe('extensions hear each concept a rename moved', () => {
    function reporting(layout: ReturnType<typeof layoutOf>, planned: RenamePlan | null = null) {
        const heard: string[] = []
        const controller = createDocumentMutationController({
            conceptRenamed: (from, to) => heard.push(`${from} -> ${to}`),
            followsConcept: (kind) => kind === 'maps.map',
            store: () => ({
                planRename: vi.fn().mockResolvedValue(planned),
                renamePage: vi.fn().mockResolvedValue({ concept: 'New', rewritten: 0, cascaded: 1, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        // The layout re-keys only a View that is open, as `replaceView` does.
        layout.replaceView.mockImplementation((from: { kind: string; target: string }, to: { kind: string; target: string }) => {
            if (layout.isOpen(from)) heard.push(`opened ${to.kind}:${to.target}`)
        })
        return { controller, heard }
    }

    it('reports each concept the cascade moved and then the renamed one, before a View about one moves', async () => {
        const { controller, heard } = reporting(layoutOf(['maps.map:Old'], 'maps.map:Old'))
        await controller.rename('Old', plan, 'New', 'rewrite')
        expect(heard).toEqual(['[[Old]] Child -> [[New]] Child', 'Old -> New', 'opened maps.map:New'])
    })

    it('reports a rename made elsewhere, and a Pageless Concept moved by its only link', async () => {
        const elsewhere = reporting(layoutOf([], null))
        await elsewhere.controller.followRename('Old', 'New')
        expect(elsewhere.heard).toEqual(['Old -> New'])
        const moved = reporting(layoutOf([], null))
        await moved.controller.followConceptMove('Old', 'New')
        expect(moved.heard).toEqual(['Old -> New'])
    })

    it('reports nothing for a rename that changed nothing', async () => {
        const { controller, heard } = reporting(layoutOf([], null))
        await controller.followConceptMove('Same', 'Same')
        expect(heard).toEqual([])
    })

    // A listener moves what it keeps by exact name, Event by Event, so every concept that moved
    // is reported once: one the plan cannot name, a pageless concept a View is about, included.
    it('reports a View over a scoped concept no plan names, under the name the View moves to', async () => {
        const { controller, heard } = reporting(layoutOf(['maps.map:[[Old]] Website'], null))
        await controller.rename('Old', plan, 'New', 'rewrite')
        expect(heard).toEqual(['[[Old]] Child -> [[New]] Child', '[[Old]] Website -> [[New]] Website', 'Old -> New', 'opened maps.map:[[New]] Website'])
    })

    it('moves a View over a cascaded concept to where the rename put it, and reports it there', async () => {
        // The scoped page landed on another document's alias, so it lives on under that title.
        const landed: RenamePlan = { ...plan, cascade: [{ ...plan.cascade[0], merges: true, into: 'Kid' }] }
        const { controller, heard } = reporting(layoutOf(['maps.map:[[Old]] Child'], null))
        await controller.rename('Old', landed, 'New', 'rewrite')
        expect(heard).toEqual(['[[Old]] Child -> Kid', 'Old -> New', 'opened maps.map:Kid'])
    })

    it('reports each concept once, however the plan and the open Views spell it', async () => {
        const { controller, heard } = reporting(layoutOf(['maps.map:[[old]] child', 'maps.map:old'], null))
        await controller.rename('Old', plan, 'New', 'rewrite')
        expect(heard.filter((line) => !line.startsWith('opened'))).toEqual(['[[Old]] Child -> [[New]] Child', 'Old -> New'])
    })

    it('reports what a moved concept carried, an open Draft and a View scoped by it, before the concept', async () => {
        const { controller, heard } = reporting(layoutOf(['document:[[Old]] Idea', 'maps.map:[[Old]] Spot'], null))
        await controller.followConceptMove('Old', 'New')
        expect(heard.filter((line) => !line.startsWith('opened'))).toEqual(['[[Old]] Idea -> [[New]] Idea', '[[Old]] Spot -> [[New]] Spot', 'Old -> New'])
    })

    it('plans the rename itself when handed no plan, so the scoped documents are still reported', async () => {
        const { controller, heard } = reporting(layoutOf([], null), plan)
        await controller.rename('Old', null, 'New', 'rewrite')
        expect(heard).toEqual(['[[Old]] Child -> [[New]] Child', 'Old -> New'])
    })
})

/**
 * The index trails the store: by a debounce and an ingest, and by a whole rebuild after a change to
 * the graph's names. A rename that asked it too early left out documents that link by the name, and
 * on a synced graph the rewrite reads only the documents it names. So the rename waits for the
 * index to take in what it has seen, and when it does not in time, the store reads every document.
 */
describe('a rename asks the index only once it has caught up', () => {
    /** The index as the controller takes it. */
    type MutationIndex = NonNullable<ReturnType<Parameters<typeof createDocumentMutationController>[0]['index']>>

    function controllerWith(index: MutationIndex) {
        const store = {
            planRename: vi.fn().mockResolvedValue(plan),
            renamePage: vi.fn().mockResolvedValue(result),
            deleteDocument: vi.fn().mockResolvedValue(undefined),
        }
        const controller = createDocumentMutationController({
            store: () => store,
            index: () => index,
            layout: () => undefined,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        return { store, controller }
    }

    it('reads the backlinks after the index has settled', async () => {
        let settle = () => {}
        const settled = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)))
        const backlinks = vi.fn().mockResolvedValue([{ sourceConcept: 'Essay', refs: [{ kind: 'prose' }], bodyNames: ['old'] }])
        const { store, controller } = controllerWith({ settled, backlinks })

        const planned = controller.planRename('Old', 'New')
        await vi.waitFor(() => expect(settled).toHaveBeenCalled())
        expect(backlinks).not.toHaveBeenCalled()
        settle()
        await planned

        expect(store.planRename).toHaveBeenCalledWith('Old', 'New', 1)
    })

    it('previews with the index as it stands once a short wait runs out', async () => {
        vi.useFakeTimers()
        try {
            const backlinks = vi.fn().mockResolvedValue([{ sourceConcept: 'Essay', refs: [{ kind: 'prose' }], bodyNames: ['old'] }])
            const { store, controller } = controllerWith({ settled: () => new Promise<void>(() => {}), backlinks })

            const planned = controller.planRename('Old', 'New')
            await vi.advanceTimersByTimeAsync(PREVIEW_CATCH_UP_MS)
            await planned

            expect(store.planRename).toHaveBeenCalledWith('Old', 'New', 1)
        } finally {
            vi.useRealTimers()
        }
    })

    it('has the store read every document when the index does not catch up in time', async () => {
        vi.useFakeTimers()
        try {
            const backlinks = vi.fn()
            const { store, controller } = controllerWith({ settled: () => new Promise<void>(() => {}), backlinks })

            const renaming = controller.rename('Old', plan, 'New', 'rewrite')
            await vi.advanceTimersByTimeAsync(INDEX_CATCH_UP_MS)
            await renaming

            expect(backlinks).not.toHaveBeenCalled()
            expect(store.renamePage).toHaveBeenCalledWith('Old', 'New', { strategy: 'rewrite', referencing: undefined })
        } finally {
            vi.useRealTimers()
        }
    })
})

// A renamed tab keeps its seat in its strip (ADR 0065), driven through the real Layout controller:
// the new name once opened at the end of the strip, the old one closed.
describe('a renamed tab keeps its place', () => {
    async function renameInStrip(names: string[], front: string, from: string, to: string) {
        const renderer = createStubRenderer()
        const layout = createLayoutController({ renderer })
        for (const name of names) layout.openView({ kind: 'document', target: name })
        layout.focusView({ kind: 'document', target: front })
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn().mockResolvedValue(null),
                renamePage: vi.fn().mockResolvedValue({ ...result, concept: to, cascaded: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        await controller.rename(from, null, to, 'rewrite')
        const pane = layout.serialize().model.regions.main.panes[0]
        return { strip: pane.views.map((v) => v.panelId), front: pane.activePanelId, active: layout.activeView()?.panelId }
    }

    it('stays third of five, with the tab in front left in front', async () => {
        const after = await renameInStrip(['Kitchen', 'Pizza Oven', 'Garden', 'Pantry', 'Shed'], 'Pantry', 'Garden', 'Orchard')
        expect(after.strip).toEqual(['document:Kitchen', 'document:Pizza Oven', 'document:Orchard', 'document:Pantry', 'document:Shed'])
        expect(after.active).toBe('document:Pantry')
    })

    it('keeps the active tab in its seat and active', async () => {
        const after = await renameInStrip(['Kitchen', 'Garden', 'Shed'], 'Garden', 'Garden', 'Orchard')
        expect(after.strip).toEqual(['document:Kitchen', 'document:Orchard', 'document:Shed'])
        expect(after.active).toBe('document:Orchard')
    })

    it('keeps its seat when the rename is followed from another device', async () => {
        const renderer = createStubRenderer()
        const layout = createLayoutController({ renderer })
        for (const name of ['Kitchen', 'Garden', 'Shed']) layout.openView({ kind: 'document', target: name })
        const controller = createDocumentMutationController({
            store: () => undefined,
            index: () => undefined,
            layout: () => layout,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
        })
        await controller.followRename('Garden', 'Orchard')
        expect(layout.serialize().model.regions.main.panes[0].views.map((v) => v.panelId)).toEqual([
            'document:Kitchen',
            'document:Orchard',
            'document:Shed',
        ])
    })
})

// A rename that updated the links leaves nothing that answers to the old name, so a history entry
// under it needs a Former Name to reach the page (former-names.ts). One that keeps the old name as
// an alias leaves it answering, and records none.
describe('a rename leaves Former Names', () => {
    function renaming(strategy: 'rewrite' | 'alias') {
        const formerName = vi.fn()
        const begun = vi.fn(() => formerName)
        const controller = createDocumentMutationController({
            store: () => ({
                planRename: vi.fn().mockResolvedValue(plan),
                renamePage: vi.fn().mockResolvedValue({ ...result, merged: 0 }),
                deleteDocument: vi.fn(),
            }),
            index: () => undefined,
            layout: () => undefined,
            recents: () => null,
            renameFavourite: vi.fn().mockResolvedValue(undefined),
            formerNames: begun,
        })
        return { controller, formerName, begun, strategy }
    }

    it('records each name a rename that updated the links left, the scoped ones with it', async () => {
        const { controller, formerName, begun } = renaming('rewrite')
        await controller.rename('Old', plan, 'New', 'rewrite')
        // Begun before the store renamed, so what is followed meanwhile is recorded as newer.
        expect(begun).toHaveBeenCalledTimes(1)
        expect(formerName.mock.calls).toEqual([
            ['[[Old]] Child', '[[New]] Child'],
            ['Old', 'New'],
        ])
    })

    it('records none for a rename that kept the old name as an alias', async () => {
        const { controller, formerName, begun } = renaming('alias')
        await controller.rename('Old', plan, 'New', 'alias')
        expect(begun).not.toHaveBeenCalled()
        expect(formerName).not.toHaveBeenCalled()
    })

    it('records a rename followed from another device', async () => {
        const { controller, formerName } = renaming('rewrite')
        await controller.followRename('Garden', 'Vegetable Garden')
        expect(formerName).toHaveBeenCalledWith('Garden', 'Vegetable Garden')
    })
})
