import { describe, expect, it } from 'vitest'

import { createContributionRegistry } from './contribution-registry'
import { isDocumentTarget, listContextMenuItems, registerContextMenuItem, type ContextMenuTarget } from './context-menu'

const tab = (concept: string): ContextMenuTarget => ({ kind: 'document-tab', concept })

describe('context-menu contribution point', () => {
    it('lists applicable rows in order', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'b', label: 'B', icon: 'page', command: 'b', order: 20 })
        registerContextMenuItem(registry, { id: 'a', label: 'A', icon: 'page', command: 'a', order: 10 })

        expect(listContextMenuItems(registry, tab('Physics')).map((r) => r.label)).toEqual(['A', 'B'])
    })

    it('a row that is one choice of several says which is in force, and carries its tick', () => {
        const registry = createContributionRegistry()
        const inForce = 'text'
        for (const editor of ['markdown', 'text']) registerContextMenuItem(registry, { id: editor, label: editor, command: editor, checked: () => editor === inForce })
        registerContextMenuItem(registry, { id: 'act', label: 'act', command: 'act', icon: 'copy' })
        const rows = listContextMenuItems(registry, { kind: 'plain-editor', path: 'README.md' })
        expect(rows.map((row) => [row.checked, row.icon])).toEqual([
            [false, undefined],
            [true, 'check'],
            [undefined, 'copy'],
        ])
    })

    it('filters by target, so add/remove are exact complements', () => {
        // One favourited document must never show both "Add to favourites" and "Remove".
        const registry = createContributionRegistry()
        const favourited = new Set(['physics'])
        registerContextMenuItem(registry, {
            id: 'add',
            label: 'Add to favourites',
            icon: 'page', command: 'favourites.add',
            when: (t) => isDocumentTarget(t) && !favourited.has(t.concept.toLowerCase()),
        })
        registerContextMenuItem(registry, {
            id: 'remove',
            label: 'Remove from favourites',
            icon: 'page', command: 'favourites.remove',
            when: (t) => isDocumentTarget(t) && favourited.has(t.concept.toLowerCase()),
        })

        expect(listContextMenuItems(registry, tab('Physics')).map((r) => r.label)).toEqual(['Remove from favourites'])
        expect(listContextMenuItems(registry, tab('Recipes')).map((r) => r.label)).toEqual(['Add to favourites'])
    })

    // A menu raised in an editor inside a dialog (Editor Content Rules → Editors inside a dialog,
    // 2026-12-08): only the rows that work there, which say so. A row that opens a View, a tab or
    // another dialog, or changes the graph, would act behind the dialog; a row added later stays out
    // until it says it works there.
    it('in a dialog, lists only the rows that say they work there, and asks each row with the dialog in mind', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'backlinks.show', label: 'Show Backlinks', icon: 'page', command: 'a', order: 1 })
        registerContextMenuItem(registry, { id: 'copy', label: 'Copy wikilink', icon: 'copy', command: 'b', order: 2, inDialog: true, when: (t, context) => t.kind === 'document-tab' || (context.inDialog && t.kind === 'wikilink') })
        registerContextMenuItem(registry, { id: 'favourites.add', label: 'Add to favourites', icon: 'page', command: 'c', order: 3 })
        const link: ContextMenuTarget = { kind: 'wikilink', concept: 'Compost' }

        expect(listContextMenuItems(registry, link).map((r) => r.label)).toEqual(['Show Backlinks', 'Add to favourites'])
        expect(listContextMenuItems(registry, link, { inDialog: true }).map((r) => r.label)).toEqual(['Copy wikilink'])
        expect(listContextMenuItems(registry, tab('Physics'), { inDialog: false }).map((r) => r.label)).toEqual(['Show Backlinks', 'Copy wikilink', 'Add to favourites'])
    })

    it('lists only the rows a line target names, as the Command Bar’s Priority and Status buttons ask', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'task.setStatus.doing', label: 'Mark as Doing', icon: 'page', command: 'a', order: 1 })
        registerContextMenuItem(registry, { id: 'task.setPriority.1', label: 'Priority P1', icon: 'page', command: 'b', order: 2 })
        registerContextMenuItem(registry, { id: 'bookmarks.add', label: 'Bookmark', icon: 'page', command: 'c', order: 3 })
        const line = { kind: 'line', concept: 'Garden', line: 2, text: '- [ ] water the beans' } as const

        expect(listContextMenuItems(registry, line).map((r) => r.label)).toEqual(['Mark as Doing', 'Priority P1', 'Bookmark'])
        expect(listContextMenuItems(registry, { ...line, rows: 'task.setPriority.' }).map((r) => r.label)).toEqual(['Priority P1'])
    })

    it('carries a row’s icon through, and none for a row that says why it has none', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'k', label: 'Open Kanban Board', command: 'kanban.open', icon: 'kanban', order: 1 })
        registerContextMenuItem(registry, { id: 's', label: 'beans', command: 'spelling.suggestion', noIcon: 'The label is the suggested word.', order: 2 })

        const [kanban, suggestion] = listContextMenuItems(registry, tab('Physics'))
        expect(kanban.icon).toBe('kanban')
        expect(suggestion.icon).toBeUndefined()
    })

    it('a row must say what is drawn left of its label: an icon, a tick or the reason for neither', () => {
        const registry = createContributionRegistry()
        // @ts-expect-error A row with no icon, no tick and no reason is refused by the type.
        registerContextMenuItem(registry, { id: 'r', label: 'Rename…', command: 'document.rename' })
        // @ts-expect-error A choice row's picture is its tick: it takes no icon of its own.
        registerContextMenuItem(registry, { id: 'c', label: 'Left', command: 'align.left', icon: 'align-left', checked: () => true })
    })

    it('resolves a function label against the target', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'r', label: (t) => `Rename "${isDocumentTarget(t) ? t.concept : ""}"`, icon: 'page', command: 'document.rename' })
        expect(listContextMenuItems(registry, tab('Physics'))[0].label).toBe('Rename "Physics"')
    })

    it('can apply to some surfaces and not others', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, {
            id: 'unfav',
            label: 'Remove from favourites',
            icon: 'page', command: 'favourites.remove',
            when: (t) => t.kind === 'favourite',
        })
        expect(listContextMenuItems(registry, { kind: 'favourite', concept: 'Physics' })).toHaveLength(1)
        expect(listContextMenuItems(registry, tab('Physics'))).toHaveLength(0)
    })

    it('carries separatorBefore through for grouping', () => {
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'a', label: 'A', icon: 'page', command: 'a', order: 1 })
        registerContextMenuItem(registry, { id: 'b', label: 'B', icon: 'page', command: 'b', order: 2, separatorBefore: true })
        expect(listContextMenuItems(registry, tab('X')).map((r) => r.separatorBefore)).toEqual([false, true])
    })

    it('lets a row decide its separator from the target, when which row heads its group varies', () => {
        // A Kanban card's "Move to" rows leave out the card's own lane, so the row that heads the
        // group, and carries its separator, depends on where the card is.
        const registry = createContributionRegistry()
        registerContextMenuItem(registry, { id: 'open', label: 'Open', icon: 'page', command: 'open', order: 1 })
        registerContextMenuItem(registry, {
            id: 'first',
            label: 'First',
            icon: 'page', command: 'first',
            order: 2,
            when: (t) => t.kind !== 'tab',
            separatorBefore: true,
        })
        registerContextMenuItem(registry, {
            id: 'second',
            label: 'Second',
            icon: 'page', command: 'second',
            order: 3,
            separatorBefore: (t) => t.kind === 'tab',
        })
        expect(listContextMenuItems(registry, tab('X')).map((r) => r.separatorBefore)).toEqual([false, true, false])
        expect(listContextMenuItems(registry, { kind: 'tab', panelId: 'p' }).map((r) => r.separatorBefore)).toEqual([false, true])
    })

    it('takes only the document kinds for a document, never a kind added later', () => {
        // The guard listed the kinds that are NOT documents, so a new kind (a Kanban card, now an
        // extension's) passed as a document and the Favourites rows read a concept it does not have.
        for (const kind of ['document-tab', 'favourite', 'recent', 'document-row'] as const) {
            expect(isDocumentTarget({ kind, concept: 'Physics' })).toBe(true)
        }
        expect(
            isDocumentTarget({ kind: 'kanban.card', board: 'b', card: 'Acme:0', label: 'x', status: 'open', priority: null }),
        ).toBe(false)
        expect(isDocumentTarget({ kind: 'tab', panelId: 'p' })).toBe(false)
    })

    it('unregisters', () => {
        const registry = createContributionRegistry()
        const dispose = registerContextMenuItem(registry, { id: 'a', label: 'A', icon: 'page', command: 'a' })
        expect(listContextMenuItems(registry, tab('X'))).toHaveLength(1)
        dispose()
        expect(listContextMenuItems(registry, tab('X'))).toHaveLength(0)
    })
})
