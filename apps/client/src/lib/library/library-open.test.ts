import { describe, expect, it } from 'vitest'

import { type ViewRef, viewKey } from '#lib/layout/view-ref.js'

import { type LibraryLayout, keepOneLibrary, libraryPlace, openLibrary, switchLibraryTab } from './library-open'
import { ALL_DOCUMENTS_KIND, libraryView } from './library-view'

interface Pane {
    id: string
    views: ViewRef[]
    front: ViewRef | null
}

/** A layout of panes in the main region that opens and closes as the controller does, and records it. */
function layoutOf(panes: Pane[]): LibraryLayout & { panes: Pane[]; log: string[] } {
    const log: string[] = []
    const same = (a: ViewRef, b: ViewRef) => viewKey(a) === viewKey(b)
    return {
        panes,
        log,
        openView(view, options = {}) {
            log.push(`open ${viewKey(view)}`)
            const held = panes.find((pane) => pane.views.some((v) => same(v, view)))
            const pane = held ?? panes.find((p) => p.id === options.paneId) ?? panes[0]
            if (!held) pane.views.push(view)
            if (options.activate !== false) pane.front = view
        },
        closeView(view) {
            log.push(`close ${viewKey(view)}`)
            for (const pane of [...panes]) {
                if (!pane.views.some((v) => same(v, view))) continue
                pane.views = pane.views.filter((v) => !same(v, view))
                if (pane.front && same(pane.front, view)) pane.front = pane.views.at(-1) ?? null
                // A Pane left with nothing is removed, as the controller removes one.
                if (pane.views.length === 0) panes.splice(panes.indexOf(pane), 1)
            }
        },
        focusView(view) {
            log.push(`focus ${viewKey(view)}`)
            const pane = panes.find((p) => p.views.some((v) => same(v, view)))
            if (pane) pane.front = view
        },
        serialize() {
            return { model: { regions: { main: { panes: panes.map((pane) => ({ id: pane.id, views: pane.views.map((v) => ({ panelId: viewKey(v) })), activePanelId: pane.front ? viewKey(pane.front) : null })) } } } }
        },
    }
}

const garden: ViewRef = { kind: 'document', target: 'Garden' }
const soil: ViewRef = { kind: 'document', target: 'Soil' }

describe('openLibrary', () => {
    it('opens on Documents when the Library is not open', () => {
        const layout = layoutOf([{ id: 'p1', views: [garden], front: garden }])
        openLibrary(layout)
        expect(layout.panes[0].views).toEqual([garden, libraryView('documents')])
        expect(layout.panes[0].front).toEqual(libraryView('documents'))
    })

    it('opens on the tab asked for', () => {
        const layout = layoutOf([{ id: 'p1', views: [garden], front: garden }])
        openLibrary(layout, 'deleted')
        expect(layout.panes[0].front).toEqual(libraryView('deleted'))
    })

    it('brings the open Library to the front on the tab it shows, never opening a second', () => {
        const files = libraryView('files')
        const layout = layoutOf([{ id: 'p1', views: [files, garden], front: garden }])
        openLibrary(layout)
        expect(layout.panes[0].views).toEqual([files, garden])
        expect(layout.panes[0].front).toEqual(files)
        expect(layout.log).toEqual([`focus ${viewKey(files)}`])
    })

    it('moves the open Library to the tab asked for, in its own Pane, and brings it to the front', () => {
        const layout = layoutOf([
            { id: 'p1', views: [garden], front: garden },
            { id: 'p2', views: [libraryView('documents'), soil], front: soil },
        ])
        openLibrary(layout, 'files')
        expect(layout.panes[1].views).toEqual([soil, libraryView('files')])
        expect(layout.panes[1].front).toEqual(libraryView('files'))
        expect(layout.panes[0].views).toEqual([garden])
    })

    it('takes the place of a View a Layout saved as All Documents', () => {
        const old: ViewRef = { kind: ALL_DOCUMENTS_KIND, target: 'all-documents' }
        const layout = layoutOf([{ id: 'p1', views: [old], front: old }])
        expect(libraryPlace(layout)?.view).toEqual(old)
        openLibrary(layout, 'documents')
        expect(layout.panes[0].views).toEqual([libraryView('documents')])
    })
})

describe('keepOneLibrary', () => {
    it('closes every other Library, in any Pane, and leaves the one named and everything else', () => {
        const layout = layoutOf([
            { id: 'p1', views: [libraryView('documents'), garden], front: garden },
            { id: 'p2', views: [soil, libraryView('deleted')], front: libraryView('deleted') },
        ])
        keepOneLibrary(layout, libraryView('deleted'))
        expect(layout.panes[0].views).toEqual([garden])
        expect(layout.panes[1].views).toEqual([soil, libraryView('deleted')])
        expect(layout.panes[1].front).toEqual(libraryView('deleted'))
    })

    it('does nothing when the one named is the only Library', () => {
        const layout = layoutOf([{ id: 'p1', views: [libraryView('files'), garden], front: garden }])
        keepOneLibrary(layout, libraryView('files'))
        expect(layout.log).toEqual([])
    })
})

describe('switchLibraryTab', () => {
    it('moves the Library that asked, not another one a saved Layout still holds', () => {
        const layout = layoutOf([
            { id: 'p1', views: [libraryView('documents')], front: libraryView('documents') },
            { id: 'p2', views: [libraryView('deleted')], front: libraryView('deleted') },
        ])
        switchLibraryTab(layout, libraryView('deleted'), 'files')
        expect(layout.panes[1].views).toEqual([libraryView('files')])
        expect(layout.panes[0].views).toEqual([libraryView('documents')])
    })

    it('opens the new tab before the old one closes, so a Library alone in its Pane keeps the Pane', () => {
        const documents = libraryView('documents')
        const layout = layoutOf([
            { id: 'p1', views: [garden], front: garden },
            { id: 'p2', views: [documents], front: documents },
        ])
        switchLibraryTab(layout, documents, 'deleted')
        expect(layout.log).toEqual([`open ${viewKey(libraryView('deleted'))}`, `close ${viewKey(documents)}`])
        expect(layout.panes.map((pane) => pane.id)).toEqual(['p1', 'p2'])
        expect(layout.panes[1].views).toEqual([libraryView('deleted')])
        expect(layout.panes[1].front).toEqual(libraryView('deleted'))
    })

    it('leaves a Library that was behind another tab behind it', () => {
        const documents = libraryView('documents')
        const layout = layoutOf([{ id: 'p1', views: [documents, garden], front: garden }])
        switchLibraryTab(layout, documents, 'files')
        expect(layout.panes[0].front).toEqual(garden)
        expect(layout.panes[0].views).toEqual([garden, libraryView('files')])
    })

    it('does nothing when the tab asked for is the one showing', () => {
        const files = libraryView('files')
        const layout = layoutOf([{ id: 'p1', views: [files, garden], front: garden }])
        switchLibraryTab(layout, files, 'files')
        expect(layout.log).toEqual([])
    })

    it('opens the Library afresh when the View that asked has closed', () => {
        const layout = layoutOf([{ id: 'p1', views: [garden], front: garden }])
        switchLibraryTab(layout, libraryView('documents'), 'files')
        expect(layout.panes[0].views).toEqual([garden, libraryView('files')])
    })
})
