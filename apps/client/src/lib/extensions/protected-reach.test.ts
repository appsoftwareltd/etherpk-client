import { describe, expect, it } from 'vitest'

import { BLOCK_VIEW_KIND, blockViewTarget } from '#lib/document/block-view.js'
import type { CommandMenuContext } from '#lib/surface/command-menu.js'

import { commandMenuContextForExtension, targetFromProtectedDocument } from './protected-reach'

/** Shed is the one Protected Document. */
const isProtected = (concept: string) => concept === 'Shed'

describe('targetFromProtectedDocument', () => {
    it.each([
        ['a line', { kind: 'line', concept: 'Shed', line: 3, text: '- water the beans' }],
        ['a Block', { kind: 'block', concept: 'Shed', line: 3, text: '- water the beans' }],
        ['a link, by the document its editor names or it is quoted from', { kind: 'wikilink', concept: 'Garden', document: 'Shed' }],
        ['a link, by the line it is on', { kind: 'wikilink', concept: 'Garden', line: { concept: 'Shed', line: 3, text: '- see [[Garden]]' } }],
        ['a misspelt word, by the line it is on', { kind: 'misspelling', word: 'beens', from: 1, to: 6, suggestions: [], line: { concept: 'Shed', line: 3, text: 'beens' } }],
        ['a file link, by its document', { kind: 'asset', ref: '../assets/plan.pdf', concept: 'Shed', line: 3, occurrence: 0 }],
        ['a file link, by the line it is on', { kind: 'asset', ref: '../assets/plan.pdf', editorLine: { concept: 'Shed', line: 3, text: 'plan' } }],
        ['a row of a table', { kind: 'table-row', concept: 'Shed', header: false, columns: 2, align: null, selectedRows: 1, selectedColumns: 1 }],
        ['a column of a table', { kind: 'table-column', concept: 'Shed', header: false, columns: 2, align: null, selectedRows: 1, selectedColumns: 1 }],
        ['a task a list shows', { kind: 'task', document: 'Shed', line: 2, label: 'water the beans', done: false }],
        ['a reference in a backlinks list', { kind: 'backlink', concept: 'Shed', panelId: 'p1', line: 2 }],
        ["a document's bookmarks", { kind: 'bookmark-group', concept: 'Shed' }],
    ])('is true for %s of a Protected Document', (_what, target) => {
        expect(targetFromProtectedDocument(target, isProtected)).toBe(true)
        // The same thing in a document that is not protected is the extension's to see.
        const elsewhere = JSON.parse(JSON.stringify(target).replaceAll('"Shed"', '"Kitchen"')) as unknown
        expect(targetFromProtectedDocument(elsewhere, isProtected)).toBe(false)
    })

    it.each([
        ['a link that names neither its document nor its line', { kind: 'wikilink', concept: 'Garden', panelId: 'p1' }],
        ['a tab that carries a title and not the View it shows', { kind: 'tab', panelId: 'p1', title: 'Block: water the beans', vertical: true }],
        ['a misspelt word whose line could not be read', { kind: 'misspelling', word: 'beens', from: 1, to: 6, suggestions: [] }],
        ['a file link that names no document', { kind: 'asset', ref: '../assets/plan.pdf' }],
        ['a line that names no document', { kind: 'line', line: 3, text: '- water the beans' }],
    ])('is true for %s: it holds text, and nothing says the text is not protected', (_what, target) => {
        expect(targetFromProtectedDocument(target, isProtected)).toBe(true)
    })

    it.each([
        ["a Protected Document's tab", { kind: 'document-tab', concept: 'Shed', panelId: 'p1' }],
        ['a favourite', { kind: 'favourite', concept: 'Shed' }],
        ['a recent document', { kind: 'recent', concept: 'Shed' }],
        ['a row of the Library', { kind: 'document-row', concept: 'Shed' }],
        ['a tab that is no document', { kind: 'tab', panelId: 'p1' }],
        ['a tab of a View about a concept, with its title', { kind: 'tab', panelId: 'p1', view: { kind: 'kanban.board', target: 'Shed' }, title: 'Kanban: Shed' }],
        ['a file in the Library', { kind: 'asset', ref: '../assets/plan.pdf', library: { fileId: 'f1' } }],
        ['a bookmark', { kind: 'bookmark', id: 'b1' }],
        ['a View kept as a favourite', { kind: 'view-favourite', favourite: { kind: 'kanban.whole', target: '' } }],
        ['an icon of the Activity Bar', { kind: 'sidebar-view', viewKind: 'kanban.board', panelId: 'p1' }],
        ['the Activity Bar', { kind: 'activity-bar' }],
        ["a Plain Folder's entry", { kind: 'plain-entry', path: 'notes.md', entry: 'file' }],
        ["a Plain Folder's editor", { kind: 'plain-editor', path: 'notes.md' }],
        ["a thing of an extension's own", { kind: 'kanban.card', document: 'Shed', line: 2 }],
    ])('is false for %s, which holds none of a document’s text', (_what, target) => {
        expect(targetFromProtectedDocument(target, isProtected)).toBe(false)
    })

    it.each([
        ['a kind the rule has not been told about', { kind: 'margin-note', concept: 'Kitchen' }],
        ['a target with no kind', { concept: 'Kitchen' }],
        ['nothing', null],
        ['text', 'line'],
    ])('is true for %s, so an extension is never handed what the rule cannot place', (_what, target) => {
        expect(targetFromProtectedDocument(target, isProtected)).toBe(true)
    })
})

describe("a Block View's tab", () => {
    // Its title is the Block's words, and its target names the Block's document.
    const tabOf = (document: string) => ({
        kind: 'tab',
        panelId: 'p1',
        view: { kind: BLOCK_VIEW_KIND, target: blockViewTarget({ document, line: 4, fingerprint: 'a1b2c3d4e5f6' }) },
        title: 'Block: water the beans',
    })

    it('is a target from a Protected Document when its Block is in one', () => {
        expect(targetFromProtectedDocument(tabOf('Shed'), isProtected)).toBe(true)
    })

    it('is a tab like any other when its Block is in a document that is not protected', () => {
        expect(targetFromProtectedDocument(tabOf('Kitchen'), isProtected)).toBe(false)
    })

    it('counts as protected when its target names no Block', () => {
        const target = { kind: 'tab', panelId: 'p1', view: { kind: BLOCK_VIEW_KIND, target: 'not a block' }, title: 'Block: water the beans' }
        expect(targetFromProtectedDocument(target, isProtected)).toBe(true)
    })
})

describe('commandMenuContextForExtension', () => {
    const facts = { inTable: false, tableInsertable: true, bodyWritable: true }

    it('hands the menu’s own context on where the document is not protected', () => {
        const context: CommandMenuContext = { ...facts, conceptsAtCaret: ['Garden', 'Kitchen'] }
        expect(commandMenuContextForExtension(context)).toBe(context)
    })

    it('names no concept in a Protected Document, and never reads the ones the menu would work out', () => {
        let read = 0
        const context: CommandMenuContext = {
            ...facts,
            protectedDocument: true,
            get conceptsAtCaret() {
                read++
                return ['Garden', 'Shed']
            },
        }
        const given = commandMenuContextForExtension(context)
        expect(given.conceptsAtCaret).toEqual([])
        expect(read).toBe(0)
    })

    it('still says what a row may know of a Protected Document: that it is one, and what the caret’s Block is', () => {
        let read = 0
        const context: CommandMenuContext = {
            ...facts,
            bodyWritable: false,
            protectedDocument: true,
            get blockAtCaret() {
                read++
                return 'words' as const
            },
        }
        const given = commandMenuContextForExtension(context)
        expect(given.protectedDocument).toBe(true)
        expect(given.bodyWritable).toBe(false)
        // Worked out only when a row reads it, as in the menu's own context.
        expect(read).toBe(0)
        expect(given.blockAtCaret).toBe('words')
        expect(read).toBe(1)
    })
})
