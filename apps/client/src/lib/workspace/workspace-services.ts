/**
 * Generation-tagged bridge for the one open graph's services.
 *
 * Dockview mounts child Svelte roots, so those roots cannot inherit ordinary Svelte
 * context. The bridge publishes the graph-scoped service set as one generation. Older
 * narrow accessors delegate to this object so they remain compatible without creating
 * another mutable source of truth.
 */
import type { PlainProfile } from '#lib/plain/plain-profile.js'
import type { ReplaceOutcome, ReplaceRequest } from '#lib/document/find/replace-question.js'
import type { PublishEnvironment } from '#lib/document/publish/publish.js'
import type { PublishSource } from '#lib/document/publish/types.js'
import type { ReadingPositionStore } from '#lib/navigation/reading-positions.js'
import type { EbookGraphService } from '#lib/document/ebook/ebook-state.js'
import type { PdfGraphService } from '#lib/document/pdf/pdf-service.js'
import type { LockStatus } from '#lib/document/protection/lock-machine.js'
import type { LayoutController } from '#lib/layout/types.js'
import type { ViewFavourites } from '#lib/layout/view-favourites.js'
import type { RemoteGraphIndex } from '#lib/document/index-worker/client.js'
import type { DocumentStore } from '#lib/document/types.js'
import type { EpisodeEnd } from '#lib/document/view/augmentations/frontmatter-episode.js'
import type { AssetStore } from '#lib/storage/fs/asset-store.js'
import type { SyncApi } from '#lib/sync/sync-api.js'
import type { VersionHistory } from '#lib/sync/version-history/version-history.js'
import type { GraphSettings } from '#lib/storage/fs/graph-settings.js'
import type { CommandRegistry } from '#lib/surface/command-registry.js'
import type { ContributionRegistry } from '#lib/surface/contribution-registry.js'
import type { KeybindingTable } from '#lib/surface/keybindings.js'
import type { EventBus } from '#lib/surface/types.js'
import type { RecentsStore } from '#lib/navigation/recents.js'
import type { TaskFilterStore } from '#lib/document/task-filter-store.js'
import type { BacklinksPreferencesStore } from '#lib/document/backlinks-preferences.js'
import type { Backend, ProposalStep } from '#lib/document/frontmatter/proposal.js'
import type { DocumentIdentity } from './frontmatter-controller'
import type { LibraryFiles } from '#lib/library/library-files.js'
import type { FileDeleteAnswer, FileDeleteQuestion } from '#lib/document/file-delete-question.js'
import type { LibraryStorage } from '#lib/library/library-storage.js'
import type { Thumbnails } from '#lib/library/thumbnails.js'

export type WorkspaceHealthCode =
    | 'cache-unavailable'
    | 'document-open-failed'
    /** A [[Draft]]'s page could not be created on its first keystroke (ADR 0050). */
    | 'draft-promotion-failed'
    | 'document-seed-failed'
    | 'index-fallback'
    | 'index-refresh-failed'
    | 'mirror-resume-failed'
    | 'sync-degraded'

export interface WorkspaceHealthIssue {
    code: WorkspaceHealthCode
    message: string
    document?: string
}

export interface WorkspaceHealth {
    report(issue: WorkspaceHealthIssue): void
    clear(code: WorkspaceHealthCode, document?: string): void
    snapshot(): readonly WorkspaceHealthIssue[]
    subscribe(listener: (issues: readonly WorkspaceHealthIssue[]) => void): () => void
}

export function createWorkspaceHealth(): WorkspaceHealth {
    const issues = new Map<string, WorkspaceHealthIssue>()
    const listeners = new Set<(issues: readonly WorkspaceHealthIssue[]) => void>()
    const keyFor = (code: WorkspaceHealthCode, document?: string) =>
        `${code}:${document ?? ''}`
    const emit = () => {
        const snapshot = [...issues.values()]
        for (const listener of listeners) listener(snapshot)
    }
    return {
        report(issue) {
            issues.set(keyFor(issue.code, issue.document), issue)
            emit()
        },
        clear(code, document) {
            if (issues.delete(keyFor(code, document))) emit()
        },
        snapshot: () => [...issues.values()],
        subscribe(listener) {
            listeners.add(listener)
            listener([...issues.values()])
            return () => listeners.delete(listener)
        },
    }
}

/**
 * What a surface outside the workspace needs to show and drive the graph's lock: the Protected
 * Documents View. The two readable fields are runes underneath, so a template that reads
 * them re-renders on a lock transition. Actions only — no key, no record, nothing to leak.
 */
export interface ProtectionControls {
    /** Whether the graph has a Protection Key at all. Reactive. */
    readonly isConfigured: boolean
    /** The lock state. Reactive. */
    readonly status: LockStatus
    /** Discard the key now. Graph-wide: the key is the unit (ADR 0058). */
    lockNow(): void
    /** Open the unlock prompt. */
    requestUnlock(): void
    /** What is known of the graph's record: it is read after the graph opens, and the read can fail. */
    record(): { state: 'reading' } | { state: 'problem'; message: string } | { state: 'none' } | { state: 'set-up' }
    /** Read the record again, after a problem. */
    readAgain(): Promise<void>
    /** This device's idle lock, in milliseconds; zero for never. */
    idleLockMs(): number
    /** Open the Protected Documents tab of Settings. */
    openSettings(): void
}

/**
 * What the editor needs to treat [[Frontmatter]] as a proposal (ADR 0061): the registry's
 * identity for a document, what its block proposes against it, and the two things an editor
 * reports - an editing episode in the block ended, and the mismatch mark's "Restore".
 */
export interface FrontmatterService {
    readonly backend: Backend
    identityOf(target: string): DocumentIdentity | null
    /** What `blockText` (the block alone) proposes for `target`; empty when it agrees or has none. */
    proposalFor(target: string, blockText: string): ProposalStep[]
    /** `end`: what the editor knows of the episode, such as whether it created the block. */
    episodeEnded(target: string, end?: EpisodeEnd): void
    restore(target: string): void
}

/**
 * What the editor reports when an editing episode inside a wikilink changed its concept
 * (ADR 0065). The workspace works out whether the old concept still exists elsewhere and,
 * if so, proposes the rename.
 */
export interface WikilinkRenameService {
    /** An edit of a link in `target` ended having changed these concepts, outermost first. */
    edited(target: string, edits: readonly { before: string; after: string }[]): void
}

/**
 * The question a replace from the find box asks before it changes the name in a wikilink (ADR
 * 0153): the workspace decides what to ask, asks in the rename dialog, has the box write the text,
 * and runs the renames that were ticked.
 */
export interface FindReplaceService {
    replace(request: ReplaceRequest): Promise<ReplaceOutcome>
}

/**
 * What a View needs to publish or preview the open graph (ADR 0082): the graph read the way the
 * publisher reads it, and the browser's environment (Mermaid, KaTeX assets, fetch).
 */
export interface PublishingService {
    readSource(): Promise<{ source: PublishSource; unsettled: string[] }>
    environment(): PublishEnvironment
}

export interface WorkspaceServices {
    graphId: string
    health: WorkspaceHealth
    store?: DocumentStore
    assets?: AssetStore
    index?: RemoteGraphIndex
    settings?: GraphSettings
    /**
     * The open synced graph's [[Version History]] (ADR 0184). Absent on a Folder graph, and on a
     * synced graph opened without the Sync Server's HTTP API.
     */
    versions?: VersionHistory
    /** The open graph's files, for the [[Library]]: listing them, where each is used, and deleting. */
    libraryFiles?: LibraryFiles
    /** The open graph's thumbnails: the small picture the [[Library]]'s grid draws for a file. */
    thumbnails?: Thumbnails
    /** Ask about a delete in the one delete dialog (ADR 0227). Answers what the person chose. */
    askFileDelete?: (question: FileDeleteQuestion) => Promise<FileDeleteAnswer>
    /** What the open synced graph takes on the Sync Server, for the [[Library]]. Absent on a folder graph. */
    libraryStorage?: () => Promise<LibraryStorage | null>
    /** The open graph's PDF state and the file operations that differ by backend. */
    pdf?: PdfGraphService
    /** The open graph's state for EBooks. Deleting, renaming and keeping a file go through `pdf`. */
    ebook?: EbookGraphService
    layout?: LayoutController
    events?: EventBus
    commands?: CommandRegistry
    contributions?: ContributionRegistry
    /**
     * The app's chords, live: the app's own and those extensions add as they start. What a
     * control reads to name its shortcut in its help text (the Explorer's buttons).
     */
    keybindings?: KeybindingTable
    readingPositions?: ReadingPositionStore
    recents?: RecentsStore
    taskFilter?: TaskFilterStore
    /** The Backlinks View's highlight toggle (remembered) and pin (session only). */
    backlinksPreferences?: BacklinksPreferencesStore
    /**
     * Retitle one open panel. Published by the workspace over whichever presenter is live, so a
     * View never holds a renderer - which is swapped out from under it at the breakpoint.
     */
    retitleView?: (panelId: string, title: string) => void
    /**
     * Write the open panel's address again in place, when it is the Visit the address bar names: a
     * [[Block View]] whose Block's words or place changed (ADR 0209). No new history entry.
     */
    readdressView?: (panelId: string) => void
    /** The graph's lock, for the sidebar. Absent on a graph with no Protection Key. */
    protection?: ProtectionControls
    frontmatter?: FrontmatterService
    wikilinkRename?: WikilinkRenameService
    findReplace?: FindReplaceService
    /** Which backend this graph stores documents on. */
    backend?: Backend
    /**
     * Set by a [[Plain Folder]]'s workspace, never a graph's: the editor then runs its plain
     * profile, and asks this for where a link leads and what a picture line shows.
     */
    plain?: PlainProfile
    /** Publishing over the open graph, for the Theme editor's preview. */
    publishing?: PublishingService
    /**
     * The Sync Server a request for this graph goes to, read at each request: the graph's own for
     * a synced graph, the device's main connection for a graph kept on this device, or null when
     * there is none. What place search asks through (ADR 0119).
     */
    syncServer?: () => { origin: string; api: SyncApi } | null
    /**
     * Which Views can be [[Favourite]]s and how a View favourite's Sidebar row reads (ADR 0169):
     * the layout's View kinds, and whether each one's extension is on here.
     */
    viewFavourites?: ViewFavourites
}

export type WorkspaceGeneration = number

let nextGeneration = 0
let current: { generation: WorkspaceGeneration; services: WorkspaceServices } | null = null

type OptionalWorkspaceServiceKey = Exclude<keyof WorkspaceServices, 'graphId' | 'health'>

/**
 * Compatibility seam for the established narrow `setActive*` accessors and development
 * harnesses. All setters mutate this one service object; none owns separate module state.
 * Production workspace construction should continue to use generation-checked publish/update.
 */
export function setWorkspaceService<K extends OptionalWorkspaceServiceKey>(
    key: K,
    value: WorkspaceServices[K],
): void {
    if (!current) {
        current = {
            generation: ++nextGeneration,
            services: {
                graphId: 'development-harness',
                health: createWorkspaceHealth(),
            },
        }
    }
    if (value === undefined) {
        delete current.services[key]
        return
    }
    current.services[key] = value
}

/** Read one optional service from the current generation. */
export function workspaceService<K extends OptionalWorkspaceServiceKey>(
    key: K,
): WorkspaceServices[K] {
    return current?.services[key]
}

export function publishWorkspaceServices(
    services: WorkspaceServices,
): WorkspaceGeneration {
    const generation = ++nextGeneration
    current = { generation, services }
    return generation
}

export function updateWorkspaceServices(
    generation: WorkspaceGeneration,
    update: Partial<WorkspaceServices>,
): boolean {
    if (!current || current.generation !== generation) return false
    Object.assign(current.services, update)
    return true
}

export function clearWorkspaceServices(generation: WorkspaceGeneration): void {
    if (!current || current.generation !== generation) return
    current = null
}

export function currentWorkspaceServices(
    expectedGraphId?: string,
): WorkspaceServices | null {
    if (!current) return null
    if (expectedGraphId && current.services.graphId !== expectedGraphId) return null
    return current.services
}
