import { describe, expect, it } from 'vitest'

import { createCommandRegistry } from '#lib/surface/command-registry.js'
import { type ContextMenuTarget, listContextMenuItems } from '#lib/surface/context-menu.js'
import { createContributionRegistry } from '#lib/surface/contribution-registry.js'

import { LIBRARY_FILE_DELETE, LIBRARY_FILE_RENAME, LIBRARY_TAB_DELETE, LIBRARY_TAB_SHOW, assetRefOfTab, onLibraryFileAction, registerAssetTabRows, registerLibraryFileRows } from './library-file-actions'

function setup() {
    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    const detach = registerLibraryFileRows(commands, contributions)
    const labels = (target: ContextMenuTarget) => listContextMenuItems(contributions, target).map((item) => item.label)
    return { commands, contributions, detach, labels }
}

const fromLibrary: ContextMenuTarget = { kind: 'asset', ref: '../assets/seed-list.5e6f7a8b.pdf', library: { fileId: 'seed-list.5e6f7a8b.pdf' } }
const fromDocument: ContextMenuTarget = { kind: 'asset', ref: '../assets/seed-list.5e6f7a8b.pdf', line: 3, occurrence: 0 }

describe('a file_s menu rows in the Library', () => {
    it('adds Copy link, Rename and Delete to a menu raised on a row of the Library', () => {
        expect(setup().labels(fromLibrary)).toEqual(['Copy link', 'Rename…', 'Delete…'])
    })

    it('adds nothing to a reference in a document, or to anything that is not a file', () => {
        const { labels } = setup()
        expect(labels(fromDocument)).toEqual([])
        expect(labels({ kind: 'document-row', concept: 'Garden' })).toEqual([])
    })

    it('hands the file a row was raised on to the tab that is listening, and to none after it stops', async () => {
        const { commands } = setup()
        const heard: string[] = []
        const stop = onLibraryFileAction((action, fileId) => heard.push(`${action} ${fileId}`))
        await commands.execute(LIBRARY_FILE_RENAME, fromLibrary)
        await commands.execute(LIBRARY_FILE_DELETE, fromLibrary)
        // A Command run with no file, or on a document's reference, asks for nothing.
        await commands.execute(LIBRARY_FILE_DELETE)
        await commands.execute(LIBRARY_FILE_DELETE, fromDocument)
        stop()
        await commands.execute(LIBRARY_FILE_RENAME, fromLibrary)
        expect(heard).toEqual(['rename seed-list.5e6f7a8b.pdf', 'delete seed-list.5e6f7a8b.pdf'])
    })

    it('takes its Commands and rows back', () => {
        const { commands, labels, detach } = setup()
        detach()
        expect(commands.has(LIBRARY_FILE_RENAME)).toBe(false)
        expect(labels(fromLibrary)).toEqual([])
    })
})

describe('a file tab_s rows', () => {
    it('reads a tab_s file as the reference a document would write', () => {
        expect(assetRefOfTab('seed-list.5e6f7a8b.pdf', 'seed-list.pdf')).toBe('../assets/seed-list.5e6f7a8b.pdf')
        expect(assetRefOfTab('11111111-1111-4111-8111-111111111111.pdf', 'Seed List 2027.pdf')).toBe('../assets/seed-list-2027.11111111-1111-4111-8111-111111111111.pdf')
        expect(assetRefOfTab('11111111-1111-4111-8111-111111111111', '')).toBe('../assets/asset.11111111-1111-4111-8111-111111111111')
    })

    it('offers Show in Library and Delete on a file_s tab only, Delete last and in the danger colour, and deletes through the asset Command', async () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const executed: unknown[][] = []
        const shown: string[] = []
        registerAssetTabRows(commands, contributions, { execute: (command, arg) => executed.push([command, arg]), showInLibrary: (ref) => shown.push(ref) })
        const fileTab = { kind: 'tab' as const, panelId: 'asset:seed-list.5e6f7a8b.pdf', view: { kind: 'asset', target: 'seed-list.5e6f7a8b.pdf' }, title: 'seed-list.pdf' }
        const rows = listContextMenuItems(contributions, fileTab)
        expect(rows.map((row) => row.label)).toEqual(['Show in Library', 'Delete…'])
        expect(rows.at(-1)).toMatchObject({ danger: true, separatorBefore: true })
        expect(listContextMenuItems(contributions, { kind: 'tab', panelId: 'document:Garden', view: { kind: 'document', target: 'Garden' } })).toEqual([])

        await commands.execute(LIBRARY_TAB_DELETE, fileTab)
        expect(executed).toEqual([['asset.delete-file', { kind: 'asset', ref: '../assets/seed-list.5e6f7a8b.pdf', name: 'seed-list.pdf' }]])
        await commands.execute(LIBRARY_TAB_SHOW, fileTab)
        expect(shown).toEqual(['../assets/seed-list.5e6f7a8b.pdf'])
    })
})
