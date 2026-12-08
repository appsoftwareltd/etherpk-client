import { describe, expect, it } from 'vitest'

import { createAddressBook } from '#lib/extensions/addresses.js'

import { EXTENSION_ADDRESS_KIND } from '#lib/extensions/addresses.js'

import { assetUrl, documentUrl, encodeConceptPath, graphUrl, libraryUrl, themeUrl, viewUrl, withSearch } from './document-url'
import { setExtensionAddresses } from './extension-addresses'

describe("an extension View's address", () => {
    it('is what its manifest declares, once a workspace has handed the address book over', () => {
        const view = { kind: 'timeline.day', target: '2026-10-02' }
        expect(viewUrl({ where: 'sync', name: 'g1' }, view)).toBeNull()
        setExtensionAddresses(
            createAddressBook([
                {
                    id: 'timeline',
                    package: {
                        manifest: {
                            id: 'timeline',
                            displayName: 'Timeline',
                            publisher: 'App Software',
                            main: './src/extension.ts',
                            views: [{ kind: 'timeline.day', title: 'Day: {target}', region: 'main', address: { segment: 'day', target: 'concept' } }],
                        },
                    },
                },
            ]),
        )
        try {
            expect(viewUrl({ where: 'sync', name: 'g1' }, view)).toBe('/graph/sync/g1/day/2026-10-02')
        } finally {
            setExtensionAddresses(null)
        }
    })
})

describe('encodeConceptPath', () => {
    it('encodes each segment but preserves slashes as path separators', () => {
        expect(encodeConceptPath('Meeting Notes')).toBe('Meeting%20Notes')
        expect(encodeConceptPath('a/b c')).toBe('a/b%20c')
    })
    it('encodes characters that would corrupt a URL', () => {
        expect(encodeConceptPath('50% done?')).toBe('50%25%20done%3F')
        expect(encodeConceptPath('a#b&c')).toBe('a%23b%26c')
    })
    it('passes plain names through readably', () => {
        expect(encodeConceptPath('Physics')).toBe('Physics')
        expect(encodeConceptPath('2026-07-13')).toBe('2026-07-13')
    })
})

describe('documentUrl / graphUrl', () => {
    it('builds the /graph/sync/[graphId]/d/[...concept] form', () => {
        expect(documentUrl({ where: 'sync', name: 'g1' }, 'Meeting Notes')).toBe('/graph/sync/g1/d/Meeting%20Notes')
    })
    it('encodes the graph id too', () => {
        expect(graphUrl({ where: 'sync', name: 'a b' })).toBe('/graph/sync/a%20b')
    })
})

describe('assetUrl', () => {
    it('addresses an Asset by identity', () => {
        expect(assetUrl({ where: 'sync', name: 'g1' }, 'q3-report.a1b2c3d4.pdf')).toBe('/graph/sync/g1/a/q3-report.a1b2c3d4.pdf')
        expect(assetUrl({ where: 'sync', name: 'g1' }, '7f3a1b2c-0000-4000-8000-000000000001.pdf')).toBe(
            '/graph/sync/g1/a/7f3a1b2c-0000-4000-8000-000000000001.pdf',
        )
    })

    it('encodes an identity that needs it', () => {
        expect(assetUrl({ where: 'sync', name: 'g1' }, 'my file.aa.pdf')).toBe('/graph/sync/g1/a/my%20file.aa.pdf')
    })
})

describe('viewUrl', () => {
    it('addresses the two kinds that are places you go', () => {
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'document', target: 'Physics' })).toBe('/graph/sync/g1/d/Physics')
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'asset', target: 'chart.aa.png' })).toBe('/graph/sync/g1/a/chart.aa.png')
    })

    it('keeps the address of a page whose extension is not installed here, each segment encoded', () => {
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: EXTENSION_ADDRESS_KIND, target: 'pear/branches/Old pear' })).toBe('/graph/sync/g1/x/pear/branches/Old%20pear')
    })

    it('refuses the kinds that are chrome you look through', () => {
        // Sidebar residents are not Visits (ADR 0023), so they have no address.
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'backlinks', target: 'Physics' })).toBeNull()
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'tasks', target: 'tasks' })).toBeNull()
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'document-tree', target: 'root' })).toBeNull()
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'graph-view.local', target: 'local' })).toBeNull()
    })
})

describe('libraryUrl', () => {
    it('names the Library and the tab in front', () => {
        expect(libraryUrl({ where: 'sync', name: 'g1' }, 'files')).toBe('/graph/sync/g1/library/files')
        expect(libraryUrl({ where: 'folder', name: 'garden notes' }, 'documents')).toBe('/graph/folder/garden%20notes/library/documents')
    })

    it('is the address of a Library View, whose target is its tab', () => {
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'library', target: 'deleted' })).toBe('/graph/sync/g1/library/deleted')
    })

    it('gives the kind All Documents had no address, as it never had one', () => {
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'all-documents', target: 'all-documents' })).toBeNull()
    })
})

describe('themeUrl', () => {
    // A Theme in its editor is a main-region View like an Asset tab, and before it had an
    // address opening one pushed no history entry, so Back walked straight past it (ADR 0023,
    // 2026-09-20).
    it('addresses a graph Theme by its id', () => {
        expect(themeUrl({ where: 'sync', name: 'g1' }, 'docs-theme')).toBe('/graph/sync/g1/t/docs-theme')
    })

    it('encodes an id that needs it', () => {
        expect(themeUrl({ where: 'sync', name: 'g1' }, 'my theme')).toBe('/graph/sync/g1/t/my%20theme')
    })

    it('is what viewUrl gives a theme View', () => {
        expect(viewUrl({ where: 'sync', name: 'g1' }, { kind: 'theme', target: 'docs-theme' })).toBe('/graph/sync/g1/t/docs-theme')
    })
})

describe('withSearch', () => {
    it('puts the query before the fragment, where a browser reads it', () => {
        expect(withSearch('/graph/sync/g/d/Garden#block=1-abcdef012345', '?autosaveMs=150')).toBe('/graph/sync/g/d/Garden?autosaveMs=150#block=1-abcdef012345')
        expect(withSearch('/graph/sync/g/d/Garden', '?a=1')).toBe('/graph/sync/g/d/Garden?a=1')
        expect(withSearch('/graph/sync/g/d/Garden#x', '')).toBe('/graph/sync/g/d/Garden#x')
    })
})
