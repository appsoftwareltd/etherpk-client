/**
 * The rows the [[Library]] adds to a file's [[Context Menu]], and how a row reaches the tab.
 *
 * A file's row in the Files tab raises the menu an [[Asset Reference]] raises (View larger, Copy
 * image, Download, Open in a new tab), since those act on the file whatever raised them. Three
 * more act on the file itself and belong to the Library alone: Copy link, Rename and Delete. A
 * menu row runs a Command, and a Command is registered by the workspace, which cannot see the
 * tab's state (its selection, its rename field, its delete question). So each of the three hands
 * the file to whichever Files tab is listening, through this module.
 */

import type { CommandRegistry } from '#lib/surface/command-registry.js'
import { type ContextMenuTarget, isAssetTarget, registerContextMenuItem, type TabContextMenuTarget } from '#lib/surface/context-menu.js'
import type { ContributionRegistry } from '#lib/surface/contribution-registry.js'

export type LibraryFileAction = 'copy-link' | 'rename' | 'delete'

export const LIBRARY_FILE_COPY_LINK = 'library.file.copy-link'
export const LIBRARY_FILE_RENAME = 'library.file.rename'
export const LIBRARY_FILE_DELETE = 'library.file.delete'

type Listener = (action: LibraryFileAction, fileId: string) => void

const listeners = new Set<Listener>()

/** Hear what a file's menu asks for. The Files tab listens while it is mounted. Returns the unsubscribe. */
export function onLibraryFileAction(listener: Listener): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

const fileOf = (target: unknown): string | null => {
    const menu = target as ContextMenuTarget | undefined
    return menu && isAssetTarget(menu) && menu.library ? menu.library.fileId : null
}

/** Register the three Commands and their menu rows. Returns what takes them back. */
export function registerLibraryFileRows(commands: CommandRegistry, contributions: ContributionRegistry): () => void {
    const fromLibrary = (target: ContextMenuTarget) => fileOf(target) !== null
    const run = (action: LibraryFileAction) => (target?: unknown) => {
        const fileId = fileOf(target)
        if (fileId !== null) for (const listener of [...listeners]) listener(action, fileId)
    }
    const disposers = [
        commands.register(LIBRARY_FILE_COPY_LINK, run('copy-link')),
        commands.register(LIBRARY_FILE_RENAME, run('rename')),
        commands.register(LIBRARY_FILE_DELETE, run('delete')),
        // After Copy image (5), with the other row that copies.
        registerContextMenuItem(contributions, { id: LIBRARY_FILE_COPY_LINK, label: 'Copy link', command: LIBRARY_FILE_COPY_LINK, icon: 'copy', order: 6, when: fromLibrary }),
        // After Open in a new tab (20).
        registerContextMenuItem(contributions, { id: LIBRARY_FILE_RENAME, label: 'Rename…', command: LIBRARY_FILE_RENAME, icon: 'rename', order: 25, when: fromLibrary }),
        // Apart from the rows that keep the file, as a document's Delete is.
        registerContextMenuItem(contributions, { id: LIBRARY_FILE_DELETE, label: 'Delete…', command: LIBRARY_FILE_DELETE, icon: 'trash', order: 30, separatorBefore: true, danger: true, when: fromLibrary }),
    ]
    return () => disposers.forEach((dispose) => dispose())
}

export const LIBRARY_SHOW_FILE = 'library.show-file'
export const LIBRARY_TAB_SHOW = 'library.tab.show-in-library'
export const LIBRARY_TAB_DELETE = 'library.tab.delete'

const UUID_TARGET = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.[^.]+)?$/

/**
 * The reference a document would use for the file a tab shows, from the tab's View target (the
 * Asset's identity, `asset-commands.ts` `assetViewTarget`) and its title. A folder's identity is the
 * file's name; a synced one is an id, which a reference wears inside a stem made from the name.
 */
export function assetRefOfTab(target: string, title: string): string {
    const synced = UUID_TARGET.exec(target)
    if (!synced) return `../assets/${target}`
    const extension = synced[2] ?? ''
    const stem =
        title
            .replace(/\.[^.]+$/, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '') || 'asset'
    return `../assets/${stem}.${synced[1]}${extension}`
}

/** The file a tab's menu was raised on: a tab showing one of the graph's files, or null. */
function fileTabOf(target: unknown): { ref: string; name: string } | null {
    const tab = target as TabContextMenuTarget | undefined
    if (tab?.kind !== 'tab' || tab.view?.kind !== 'asset') return null
    const name = tab.title ?? tab.view.target
    return { ref: assetRefOfTab(tab.view.target, name), name }
}

export interface AssetTabRowDeps {
    /** Run a Command: the asset Commands' delete, which asks in the one delete dialog. */
    execute(command: string, arg: unknown): unknown
    /** Open the Library on Files with the file a reference names in front. */
    showInLibrary(ref: string): void
}

/**
 * The rows a file's tab adds to its menu (ADR 0227): **Show in Library**, and **Delete…**, last and
 * in the danger colour, which asks the question the Library and the readers ask. Every kind of
 * file's tab has them, a picture's, a PDF's, a recording's and one EtherPK cannot show.
 */
export function registerAssetTabRows(commands: CommandRegistry, contributions: ContributionRegistry, deps: AssetTabRowDeps): () => void {
    const isFileTab = (target: ContextMenuTarget) => fileTabOf(target) !== null
    const disposers = [
        commands.register(LIBRARY_SHOW_FILE, (arg) => {
            const ref = (arg as { ref?: unknown } | undefined)?.ref
            if (typeof ref === 'string') deps.showInLibrary(ref)
        }),
        commands.register(LIBRARY_TAB_SHOW, (target) => {
            const file = fileTabOf(target)
            if (file) deps.showInLibrary(file.ref)
        }),
        commands.register(LIBRARY_TAB_DELETE, (target) => {
            const file = fileTabOf(target)
            return file ? deps.execute('asset.delete-file', { kind: 'asset', ref: file.ref, name: file.name }) : undefined
        }),
        // After Add to favourites and Pin tab, before the rows that close tabs.
        registerContextMenuItem(contributions, { id: LIBRARY_TAB_SHOW, label: 'Show in Library', command: LIBRARY_TAB_SHOW, icon: 'library', order: 95, when: isFileTab }),
        // Last, apart from every row that keeps the file.
        registerContextMenuItem(contributions, { id: LIBRARY_TAB_DELETE, label: 'Delete…', command: LIBRARY_TAB_DELETE, icon: 'trash', order: 300, separatorBefore: true, danger: true, when: isFileTab }),
    ]
    return () => disposers.forEach((dispose) => dispose())
}
