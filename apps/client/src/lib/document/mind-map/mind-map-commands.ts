/**
 * The ways into a [[Mind Map]]: **Open as mind
 * map** on a page's tab, a link to it, a Favourite, a Recent or a row of the Library, and in the
 * Command Menu for the page in front.
 */

import { type CommandRegistry, type ContextMenuItem, type ContextMenuTarget, type ContributionRegistry, isDocumentTarget, isWikilinkTarget, registerCommandMenuItem, registerContextMenuItem } from '../../surface'

import { getActiveDocument } from '../active-document'
import { MIND_MAP_KIND } from './mind-map-kind'
import { MIND_MAPS_NAME, MIND_MAPS_OPEN } from './mind-maps-view'

export { MIND_MAP_KIND }

export const OPEN_AS_MIND_MAP = 'mindmap.open'
export const OPEN_MAP_AS_DOCUMENT = 'mindmap.open-document'

/** The tab of a Mind Map. */
const onMapTab = (target: ContextMenuTarget): target is ContextMenuTarget & { kind: 'tab'; panelId: string; view: { kind: string; target: string } } => target.kind === 'tab' && target.view?.kind === MIND_MAP_KIND

export interface MindMapCommandDeps {
    /** Open `concept` as a mind map, in the Pane of `panelId` when there is one. */
    open(concept: string, panelId?: string): void
    /** Open the [[Mind Maps View]], or bring it to the front. */
    openList(): void
    /** Open `concept` as a document, in the Pane of `panelId`. */
    openDocument(concept: string, panelId: string): void
    /** Whether `concept` is a [[Protected Document]], which cannot be a Mind Map (ADR 0238): its text is sealed, and a map is drawn from text. */
    isProtected(concept: string): boolean
}

/**
 * What a [[Context Menu]] was raised on in a Mind Map: the canvas, a [[Node]], a [[Connector]] or the
 * [[Pen Line]]s held. The
 * View that raised it carries out the row chosen (`run`), since the row acts on that View's own
 * selection, and says what is so of the thing (`is`): a Node with Nodes under it, a dashed Connector.
 */
export interface MapMenuTarget {
    kind: 'mindmap.canvas' | 'mindmap.node' | 'mindmap.connector' | 'mindmap.ink'
    run(action: string): void
    is(what: string): boolean
    [field: string]: unknown
}

const onMap = (target: ContextMenuTarget, kind: MapMenuTarget['kind']): target is MapMenuTarget => target.kind === kind
const is = (what: string) => (target: ContextMenuTarget) => (target as MapMenuTarget).is(what)

/** A row of a Mind Map's menus, without what every one of them shares: its command is its id, and it shows on its own kind of target. */
type MapRow = { on: MapMenuTarget['kind']; action: string; label: string | ((target: ContextMenuTarget) => string); order: number; when?: string; separatorBefore?: boolean; danger?: boolean } & ({ icon: string } | { checked: string })

/** The rows of the four menus. A Node's, a Connector's and the Pen Lines' are the actions of its bar, under the same names, and a Node's has the two that stack it. */
const MAP_ROWS: readonly MapRow[] = [
    { on: 'mindmap.canvas', action: 'new', label: 'New node', icon: 'plus', order: 1 },
    { on: 'mindmap.canvas', action: 'attach', label: 'Attach a file here…', icon: 'image', order: 2 },
    { on: 'mindmap.canvas', action: 'paste', label: 'Paste here', icon: 'paste', order: 2.5 },
    { on: 'mindmap.canvas', action: 'fit', label: 'Fit the map', icon: 'fit', order: 3, separatorBefore: true },
    { on: 'mindmap.node', action: 'edit', label: 'Edit', icon: 'pdf-select', order: 1 },
    { on: 'mindmap.node', action: 'under', label: 'Add under', icon: 'node-child', order: 3 },
    { on: 'mindmap.node', action: 'attach', label: 'Attach a picture or a file…', icon: 'image', order: 4, separatorBefore: true },
    { on: 'mindmap.node', action: 'connect', label: 'Connect', icon: 'connector', order: 5 },
    { on: 'mindmap.node', action: 'colour', label: 'Colour…', icon: 'highlight', order: 5.5 },
    { on: 'mindmap.node', action: 'icon', label: 'Icon…', icon: 'node-icon', order: 5.7 },
    { on: 'mindmap.node', action: 'fold', label: (target) => (is('folded')(target) ? 'Unfold' : 'Fold'), icon: 'fold', order: 6, when: 'parent' },
    { on: 'mindmap.node', action: 'reset', label: 'Reset position', icon: 'reset', order: 7, when: 'placed' },
    { on: 'mindmap.node', action: 'front', label: 'Bring to front', icon: 'to-front', order: 8, separatorBefore: true },
    { on: 'mindmap.node', action: 'back', label: 'Send to back', icon: 'to-back', order: 9 },
    { on: 'mindmap.node', action: 'copy', label: 'Copy', icon: 'copy', order: 9.2, separatorBefore: true },
    { on: 'mindmap.node', action: 'cut', label: 'Cut', icon: 'cut', order: 9.4 },
    { on: 'mindmap.node', action: 'paste', label: 'Paste under', icon: 'paste', order: 9.6 },
    { on: 'mindmap.node', action: 'duplicate', label: 'Duplicate', icon: 'duplicate', order: 9.8 },
    { on: 'mindmap.node', action: 'delete', label: 'Delete', icon: 'trash', order: 10, separatorBefore: true, danger: true },
    { on: 'mindmap.ink', action: 'front', label: 'Bring to front', icon: 'to-front', order: 1 },
    { on: 'mindmap.ink', action: 'back', label: 'Send to back', icon: 'to-back', order: 2 },
    { on: 'mindmap.ink', action: 'duplicate', label: 'Duplicate', icon: 'duplicate', order: 3, separatorBefore: true },
    { on: 'mindmap.ink', action: 'delete', label: 'Delete', icon: 'trash', order: 4, separatorBefore: true, danger: true },
    { on: 'mindmap.connector', action: 'label', label: (target) => (is('labelled')(target) ? 'Change the label' : 'Add a label'), icon: 'pdf-select', order: 1 },
    { on: 'mindmap.connector', action: 'dashed', label: 'Dashed line', checked: 'dashed', order: 2, separatorBefore: true },
    { on: 'mindmap.connector', action: 'curved', label: 'Curved line', checked: 'curved', order: 3 },
    { on: 'mindmap.connector', action: 'end', label: 'Arrow at the end', checked: 'end', order: 4 },
    { on: 'mindmap.connector', action: 'start', label: 'Arrow at the start', checked: 'start', order: 5 },
    { on: 'mindmap.connector', action: 'delete', label: 'Delete', icon: 'trash', order: 6, separatorBefore: true, danger: true },
]

function mapRow(row: MapRow): ContextMenuItem {
    const id = `${row.on}.${row.action}`
    const when = (target: ContextMenuTarget) => onMap(target, row.on) && (row.when === undefined || target.is(row.when))
    const shared = { id, label: row.label, command: id, order: row.order, when, ...(row.separatorBefore ? { separatorBefore: true } : {}), ...(row.danger ? { danger: true } : {}) }
    return 'checked' in row ? { ...shared, checked: is(row.checked) } : { ...shared, icon: row.icon }
}

/** A target that names a page: a document's tab or row, or a wikilink to it. */
const onConcept = (target: ContextMenuTarget): target is ContextMenuTarget & { concept: string; panelId?: string } => isDocumentTarget(target) || isWikilinkTarget(target)

export function registerMindMapCommands(commands: CommandRegistry, contributions: ContributionRegistry, deps: MindMapCommandDeps): () => void {
    const disposers = [
        // Each row of a map's menus is carried out by the View the menu was raised on.
        ...MAP_ROWS.flatMap((row) => [
            commands.register(`${row.on}.${row.action}`, (arg?: unknown) => {
                const target = arg && typeof arg === 'object' ? (arg as ContextMenuTarget) : null
                if (target && onMap(target, row.on)) target.run(row.action)
            }),
            registerContextMenuItem(contributions, mapRow(row)),
        ]),
        commands.register(OPEN_AS_MIND_MAP, (arg?: unknown) => {
            const target = arg && typeof arg === 'object' ? (arg as ContextMenuTarget) : null
            if (target && onConcept(target)) return deps.open(target.concept, target.panelId)
            const concept = getActiveDocument()
            if (concept) deps.open(concept)
        }),
        registerContextMenuItem(contributions, {
            id: OPEN_AS_MIND_MAP,
            label: 'Open as mind map',
            command: OPEN_AS_MIND_MAP,
            icon: 'mindmap',
            // The last of the rows that show a concept another way, after Show Tasks (9) and Show Flashcards (9.5).
            order: 9.7,
            when: (target) => onConcept(target) && !deps.isProtected(target.concept),
        }),
        commands.register(MIND_MAPS_OPEN, () => deps.openList()),
        registerCommandMenuItem(contributions, {
            id: MIND_MAPS_OPEN,
            title: MIND_MAPS_NAME,
            detail: 'List the mind maps in this graph, to open one or make one',
            icon: 'mindmap',
            group: 'Go to',
            order: 12.5,
            keywords: ['mind map', 'maps', 'list', 'new mind map', 'opml'],
            command: MIND_MAPS_OPEN,
        }),
        // On a Mind Map's own tab, the way back: the page as a document, in the same Pane.
        commands.register(OPEN_MAP_AS_DOCUMENT, (arg?: unknown) => {
            const target = arg && typeof arg === 'object' ? (arg as ContextMenuTarget) : null
            if (target && onMapTab(target)) deps.openDocument(target.view.target, target.panelId)
        }),
        registerContextMenuItem(contributions, {
            id: OPEN_MAP_AS_DOCUMENT,
            label: 'Open as document',
            command: OPEN_MAP_AS_DOCUMENT,
            icon: 'list',
            order: 9.7,
            when: onMapTab,
        }),
        registerCommandMenuItem(contributions, {
            id: OPEN_AS_MIND_MAP,
            title: 'Open as mind map',
            detail: 'Draw the page in front as a mind map: its blocks as boxes, nested blocks as branches',
            icon: 'mindmap',
            group: 'Go to',
            order: 13,
            keywords: ['mind map', 'map', 'outline', 'tree', 'diagram'],
            command: OPEN_AS_MIND_MAP,
            when: () => {
                const concept = getActiveDocument()
                return concept !== null && !deps.isProtected(concept)
            },
        }),
    ]
    return () => {
        for (const dispose of disposers) dispose()
    }
}
