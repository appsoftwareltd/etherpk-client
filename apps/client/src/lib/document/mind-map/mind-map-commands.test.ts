import { describe, expect, it, vi } from 'vitest'

import { createCommandRegistry, createContributionRegistry, listContextMenuItems } from '#lib/surface/index.js'

import { type MapMenuTarget, OPEN_AS_MIND_MAP, OPEN_MAP_AS_DOCUMENT, registerMindMapCommands } from './mind-map-commands'
import { MIND_MAPS_OPEN, MIND_MAPS_VIEW, mindMapsViewOfRoute } from './mind-maps-view'

function setup(isProtected: (concept: string) => boolean = () => false) {
    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    const open = vi.fn()
    const openDocument = vi.fn()
    const openList = vi.fn()
    registerMindMapCommands(commands, contributions, { open, openDocument, openList, isProtected })
    const rows = (target: Parameters<typeof listContextMenuItems>[1]) => listContextMenuItems(contributions, target).map((item) => item.id)
    const labels = (target: Parameters<typeof listContextMenuItems>[1]) => listContextMenuItems(contributions, target).map((item) => item.label)
    return { commands, contributions, open, openDocument, openList, rows, labels }
}

describe('Open as mind map', () => {
    it('is offered on a page’s tab, its rows and a link to it, and opens the page named', () => {
        const { commands, open, rows } = setup()
        expect(rows({ kind: 'document-tab', concept: 'Garden', panelId: 'p1' })).toContain(OPEN_AS_MIND_MAP)
        expect(rows({ kind: 'wikilink', concept: 'Garden' })).toContain(OPEN_AS_MIND_MAP)
        expect(rows({ kind: 'document-row', concept: 'Garden' })).toContain(OPEN_AS_MIND_MAP)
        void commands.execute(OPEN_AS_MIND_MAP, { kind: 'document-tab', concept: 'Garden', panelId: 'p1' })
        expect(open).toHaveBeenCalledWith('Garden', 'p1')
    })

    it('is not offered on a Protected Document, which cannot be a Mind Map (ADR 0238)', () => {
        const { rows } = setup((concept) => concept === 'Secrets')
        expect(rows({ kind: 'document-tab', concept: 'Secrets', panelId: 'p1' })).not.toContain(OPEN_AS_MIND_MAP)
        expect(rows({ kind: 'wikilink', concept: 'Secrets' })).not.toContain(OPEN_AS_MIND_MAP)
        expect(rows({ kind: 'document-tab', concept: 'Garden', panelId: 'p1' })).toContain(OPEN_AS_MIND_MAP)
    })
})

describe('a Mind Map’s own tab', () => {
    it('offers Open as document, which opens the page in the tab’s Pane', () => {
        const { commands, openDocument, rows } = setup()
        const tab = { kind: 'tab' as const, panelId: 'p2', view: { kind: 'mindmap', target: 'Garden' }, title: 'Garden' }
        expect(rows(tab)).toContain(OPEN_MAP_AS_DOCUMENT)
        void commands.execute(OPEN_MAP_AS_DOCUMENT, tab)
        expect(openDocument).toHaveBeenCalledWith('Garden', 'p2')
        // Another View's tab, and a page's own, do not.
        expect(rows({ kind: 'tab', panelId: 'p3', view: { kind: 'library', target: 'documents' } })).not.toContain(OPEN_MAP_AS_DOCUMENT)
        expect(rows({ kind: 'document-tab', concept: 'Garden', panelId: 'p1' })).not.toContain(OPEN_MAP_AS_DOCUMENT)
    })
})

describe('the menus raised on a Mind Map', () => {
    const target = (kind: MapMenuTarget['kind'], so: readonly string[] = []) => {
        const run = vi.fn()
        return { run, target: { kind, run, is: (what: string) => so.includes(what) } satisfies MapMenuTarget }
    }

    it('on the canvas: a new Node, a file attached there, and the map fitted', () => {
        const { labels, rows } = setup()
        expect(labels(target('mindmap.canvas').target)).toEqual(['New node', 'Attach a file here…', 'Paste here', 'Fit the map'])
        // None of a page's rows, and none of a Node's.
        expect(rows(target('mindmap.canvas').target).every((id) => id.startsWith('mindmap.canvas.'))).toBe(true)
    })

    it('on a Node: the actions of its bar, with Fold and Reset position only where they apply', () => {
        const { labels } = setup()
        expect(labels(target('mindmap.node').target)).toEqual(['Edit', 'Add under', 'Attach a picture or a file…', 'Connect', 'Colour…', 'Icon…', 'Bring to front', 'Send to back', 'Copy', 'Cut', 'Paste under', 'Duplicate', 'Delete'])
        expect(labels(target('mindmap.node', ['parent', 'placed']).target)).toEqual(['Edit', 'Add under', 'Attach a picture or a file…', 'Connect', 'Colour…', 'Icon…', 'Fold', 'Reset position', 'Bring to front', 'Send to back', 'Copy', 'Cut', 'Paste under', 'Duplicate', 'Delete'])
        expect(labels(target('mindmap.node', ['parent', 'folded']).target)).toContain('Unfold')
    })

    it('on the Pen Lines held: what puts them in front or behind, a copy, and Delete', () => {
        const { labels, commands } = setup()
        const ink = target('mindmap.ink')
        expect(labels(ink.target)).toEqual(['Bring to front', 'Send to back', 'Duplicate', 'Delete'])
        void commands.execute('mindmap.ink.back', ink.target)
        expect(ink.run).toHaveBeenCalledWith('back')
    })

    it('on a Connector: its label, its line and its arrows as choices, ticked as they stand', () => {
        const { contributions, labels } = setup()
        const dashed = target('mindmap.connector', ['dashed', 'end', 'labelled']).target
        expect(labels(dashed)).toEqual(['Change the label', 'Dashed line', 'Curved line', 'Arrow at the end', 'Arrow at the start', 'Delete'])
        const ticked = listContextMenuItems(contributions, dashed).filter((item) => item.checked).map((item) => item.label)
        expect(ticked).toEqual(['Dashed line', 'Arrow at the end'])
        expect(labels(target('mindmap.connector').target)[0]).toBe('Add a label')
    })

    it('a row chosen is carried out by the View the menu was raised on', () => {
        const { commands } = setup()
        const node = target('mindmap.node')
        void commands.execute('mindmap.node.connect', node.target)
        expect(node.run).toHaveBeenCalledWith('connect')
        // A row of another menu does nothing to this target.
        void commands.execute('mindmap.canvas.new', node.target)
        expect(node.run).toHaveBeenCalledTimes(1)
    })
})

describe('the Mind Maps View', () => {
    it('opens from its Command', () => {
        const { commands, openList } = setup()
        void commands.execute(MIND_MAPS_OPEN)
        expect(openList).toHaveBeenCalledOnce()
    })

    it('is at its own address, and at the one the Library’s Mind maps tab had', () => {
        const base = '/(app)/graph/[where=graphWhere]/[name]/(workspace)'
        expect(mindMapsViewOfRoute(`${base}/mindmaps`, undefined)).toEqual(MIND_MAPS_VIEW)
        expect(mindMapsViewOfRoute(`${base}/library/[[tab]]`, 'mindmaps')).toEqual(MIND_MAPS_VIEW)
        expect(mindMapsViewOfRoute(`${base}/library/[[tab]]`, 'files')).toBeNull()
        expect(mindMapsViewOfRoute(`${base}/mindmap/[...map]`, undefined)).toBeNull()
    })
})
