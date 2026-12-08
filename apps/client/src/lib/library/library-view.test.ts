import { describe, expect, it } from 'vitest'

import { ALL_DOCUMENTS_KIND, LIBRARY_KIND, isLibraryView, libraryTabFromAddress, libraryTabOf, libraryTabs, libraryView, libraryViewOfRoute } from './library-view'

const SYNCED = { files: true, deleted: true }
const FOLDER = { files: true, deleted: false }

describe('the Library_s tabs', () => {
    it('are Documents, Files and Deleted on a synced graph, in that order', () => {
        expect(libraryTabs(SYNCED).map((tab) => tab.label)).toEqual(['Documents', 'Files', 'Deleted'])
    })

    it('leave out Deleted on a folder graph, which deletes for good', () => {
        expect(libraryTabs(FOLDER).map((tab) => tab.id)).toEqual(['documents', 'files'])
    })

    it('always have Documents', () => {
        expect(libraryTabs({ files: false, deleted: false }).map((tab) => tab.id)).toEqual(['documents'])
    })
})

describe('the tab a View shows', () => {
    it('is the one its target names', () => {
        expect(libraryTabOf(libraryView('deleted'), SYNCED)).toBe('deleted')
        expect(libraryTabOf(libraryView('files'), FOLDER)).toBe('files')
    })

    it('is Documents for a tab the graph does not have, so a link from a synced graph still opens on a folder graph', () => {
        expect(libraryTabOf(libraryView('deleted'), FOLDER)).toBe('documents')
    })

    it('is Documents for a target that names no tab, and for a View saved as All Documents', () => {
        expect(libraryTabOf({ kind: LIBRARY_KIND, target: 'garden' }, SYNCED)).toBe('documents')
        expect(libraryTabOf({ kind: ALL_DOCUMENTS_KIND, target: 'all-documents' }, SYNCED)).toBe('documents')
        // The old kind never names another tab, whatever its target.
        expect(libraryTabOf({ kind: ALL_DOCUMENTS_KIND, target: 'deleted' }, SYNCED)).toBe('documents')
    })
})

describe('recognising the Library', () => {
    it('knows both kinds, and no other', () => {
        expect(isLibraryView(libraryView('files'))).toBe(true)
        expect(isLibraryView({ kind: ALL_DOCUMENTS_KIND })).toBe(true)
        expect(isLibraryView({ kind: 'document' })).toBe(false)
    })

    it('reads a tab from an address, and nothing from a segment that names none', () => {
        expect(libraryTabFromAddress('files')).toBe('files')
        expect(libraryTabFromAddress('garden')).toBeNull()
        expect(libraryTabFromAddress(undefined)).toBeNull()
    })
})

describe('libraryViewOfRoute', () => {
    it('answers the tab an address names on the Library_s route, and Documents for none or for a word that is no tab', () => {
        const route = '/(app)/graph/[where=graphWhere]/[name]/(workspace)/library/[[tab]]'
        expect(libraryViewOfRoute(route, 'files')).toEqual(libraryView('files'))
        expect(libraryViewOfRoute(route, undefined)).toEqual(libraryView('documents'))
        expect(libraryViewOfRoute(route, 'shed')).toEqual(libraryView('documents'))
    })

    it('answers null for any other route', () => {
        expect(libraryViewOfRoute('/(app)/graph/[where=graphWhere]/[name]/(workspace)/d/[...concept]', 'files')).toBeNull()
        expect(libraryViewOfRoute(null, undefined)).toBeNull()
    })
})
