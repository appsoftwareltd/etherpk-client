/**
 * Local Mirror (ADR 0008): a continuously-maintained, faithful plain-markdown reflection of a
 * Server-backed graph on the user's disk, for Data Ownership. The server is always master - the
 * mirror is written, never read back - and any Markdown file under journals/ and pages/ that is
 * not part of the server graph is deleted. In assets/ only files named the way the mirror names
 * them (`<stem>.<uuid>.<ext>`) are ever deleted; anything else there cannot be a copy the mirror
 * made, and is left alone. It writes settled document content and the [[Asset]] bytes the graph
 * holds, so the folder is a complete [[Export]] the user can back up with their own
 * sync service or version control, and can import to recreate the graph.
 *
 * One thing the graph holds can be left out on purpose (ADR 0216): with `excludeProtected`, no
 * [[Protected Document]] is written, a file one has is removed, and the protection record and the
 * Favourites that name one stay out too. Their attachments are still written: protection covers a
 * document's text and nothing else.
 *
 * A browser tab hears live updates only for the documents it shows, so the mirror also asks the
 * server which documents changed elsewhere: on every full pass (Mirror now included) and on a
 * timer while it runs.
 *
 * Three rules keep it honest, and each is here because its absence lost data (see
 * [[2026-09-09 Local Mirror Robustness And Assets]]):
 *
 * - **Nothing is written until its content is confirmed.** Documents are read through the store's
 *   batched, cache-seeded path rather than opened, and one whose content cannot be confirmed is
 *   skipped and named rather than written as an empty file over a good one.
 * - **Nothing is deleted against an unverified view.** Strays go only once the encrypted registry
 *   has been confirmed against the server this session; assets go only when every document's
 *   content was confirmed, because a skipped document's references are unknown.
 * - **Only what changed is written.** The folder is modelled in memory after one read pass, so a
 *   keystroke rewrites one file rather than all of them, and a file whose bytes would not change
 *   is not touched at all. That is what makes the folder usable as a git working tree.
 *
 * Framework-free: a materialized-content source plus a DirectoryAdapter (the same web-fs adapter
 * a Filesystem Backend uses), so it runs over OPFS in the browser suite and over memory in unit
 * tests.
 */
import type { QuickNote } from '#lib/document/quick-notes.js'
import { QUICK_NOTES_FILE, quickNotesFileText } from '#lib/storage/fs/quick-notes-file.js'
import type { Bookmark } from '#lib/document/bookmarks/bookmarks.js'
import { BOOKMARKS_FILE, bookmarksFileText } from '#lib/storage/fs/bookmarks-file.js'
import { ebookHashFromStateFile } from '#lib/document/ebook/file-ebook-state.js'
import type { EbookBookmark } from '#lib/document/ebook/ebook-bookmarks.js'
import { EBOOK_BOOKMARKS_FILE, ebookBookmarksFileText } from '#lib/storage/fs/ebook-bookmarks-file.js'
import { pdfHashFromStateFile } from '#lib/document/pdf/file-pdf-state.js'
import { personalRecordsFromFileName } from '#lib/extensions/personal-records.js'
import type { PdfBookmark } from '#lib/document/pdf/pdf-bookmarks.js'
import { PDF_BOOKMARKS_FILE, pdfBookmarksFileText } from '#lib/storage/fs/pdf-bookmarks-file.js'
import { DICTIONARY_FILE } from '#lib/storage/fs/dictionary-file.js'
import { dictionaryFileText } from '#lib/document/spelling/graph-dictionary.js'
import { graphThemeFileText, themeFileName, themeIdOfFileName } from '#lib/storage/fs/theme-files.js'
import type { GraphTheme } from '#lib/document/publish/theme/graph-theme.js'
import { serialiseProtectionRecord, type ProtectionRecord } from '#lib/crypto/index.js'
import { PROTECTION_FILE } from '#lib/document/protection/protection-store.js'
import { documentProtection } from '#lib/document/protection/cipher-fence.js'
import { type Favourite, favouriteConcept } from '#lib/document/favourite-entry.js'
import { withFrontmatterIdentity } from '#lib/document/frontmatter/identity.js'
import { conceptKey, fileStem } from '#lib/storage/fs/identity.js'
import type { DirectoryAdapter, Subdir } from '#lib/storage/fs/directory-adapter.js'
import { ensureMirrorAgentInstructions } from '#lib/storage/fs/agents-md.js'

import { RelayUnansweredError } from '#lib/sync/graph-sync.js'
import { referencedAssetNames } from './mirror-assets'
import { MIRROR_MARKER_FILE, mirrorMarkerText, removeMirrorMarker } from './mirror-marker'
import {
    type MirrorDocument,
    type MirrorFile,
    type MirrorNameCollision,
    type MirrorNamePlan,
    claimedConcept,
    mirrorSubdir,
    planMirrorNames,
} from './mirror-names'

export type { MirrorDocument, MirrorNameCollision }

/** One document's materialized text, and whether it can be trusted as its settled content. */
export interface MirrorText {
    text: string
    settled: boolean
}

/** What travels with the folder beside the documents: graph content, and the copier's own protection record. */
export interface MirrorMetadata {
    name?: string
    settings?: Record<string, unknown>
    quickNotes?: QuickNote[]
    /**
     * The copier's own [[Bookmark]]s (ADR 0159), written as `etherpk/bookmarks.json`, the file a
     * Filesystem Backend keeps them in. Only the copier's: a bookmark belongs to the person who
     * made it, and the folder is that person's copy. `undefined` leaves the file alone.
     */
    bookmarks?: Bookmark[]
    /** The copier's own [[PDF Bookmark]]s, written as `etherpk/pdf-bookmarks.json`. */
    pdfBookmarks?: PdfBookmark[]
    /** The copier's own EBook bookmarks, written as `etherpk/ebook-bookmarks.json`. */
    ebookBookmarks?: EbookBookmark[]
    /** The [[Graph Dictionary]] (ADR 0095), written as `etherpk/dictionary.txt`. */
    spellingDictionary?: string[]
    themes?: GraphTheme[]
    /**
     * The copier's passphrase-wrapped Protection Key record (ADR 0093), written as
     * `etherpk/protection.json` exactly as a Filesystem Backend keeps it. `null` says the graph
     * has none, so a file left from an earlier one is removed; `undefined` says it is not known
     * right now (a vault that could not be read), and the file is left alone.
     */
    protection?: ProtectionRecord | null
}

export interface MirrorSource {
    listDocuments(): MirrorDocument[]
    /** Full text for documents, without opening them. Batched and cache-seeded by the store. */
    readTexts(
        docIds: readonly string[],
        onProgress?: (done: number, total: number) => void,
    ): Promise<Map<string, MirrorText>>
    /**
     * Resolves true once the encrypted registry has been confirmed against the server this
     * session. False gates every deletion: offline, "not in the registry" does not mean
     * "deleted from the graph".
     */
    confirmRegistry(): Promise<boolean>
    /**
     * Which of these documents have changes on the server that `readTexts` has not seen: edits
     * made on another device, by a collaborator or by the Headless Client to documents this tab
     * is not showing. A browser tab hears live updates only for the documents it shows, so
     * without asking, a document written once would never be written again however often it
     * changed elsewhere. Null when the server cannot be asked right now, which is "unknown",
     * never "none". Absent on a source that is always current.
     */
    docsBehind?(docIds: readonly string[]): Promise<readonly string[] | null>
    /** [[Graph Settings]] and the [[Graph Name]] - graph content, so they travel with the folder. */
    metadata?(): MirrorMetadata | undefined
    /**
     * The copier's PDF state files, each `etherpk/pdf-<hash>.json`. They live in private documents
     * that have to be read, so this is asked apart from the metadata. Null: not known right now.
     */
    pdfStates?(): Promise<{ name: string; text: string }[] | null>
    /** The copier's EBook state files, each `etherpk/ebook-<hash>.json`, likewise. */
    ebookStates?(): Promise<{ name: string; text: string }[] | null>
    /** The copier's [[Personal Records]], each `etherpk/records.<extension>.<collection>.json`, likewise. */
    personalRecords?(): Promise<{ name: string; text: string }[] | null>
    /**
     * Every [[Asset]] the graph holds, by id. Null when the question cannot be answered right
     * now - offline, or no asset storage - which stops the asset pass rather than guessing.
     */
    listGraphAssets?(): Promise<readonly string[] | null>
    /** The asset an on-disk name or a document's reference identifies, or null for neither. */
    assetIdOf?(name: string): string | null
    /** One asset's plain bytes, with the name to store it under when no document names it. */
    fetchAsset?(assetId: string): Promise<MirrorAssetResult>
    /** Fires whenever materialized content or the document set changes. */
    onChange(listener: (change?: { concept: string }) => void): () => void
}

/**
 * What a pass is doing right now. The four phases are the four kinds of work a pass does, in the
 * order it does them, so a host can say which one is running rather than only that something is.
 *
 * `total` is 0 while it is not yet known; a bar drawn from that would be a lie, so hosts show the
 * label alone until it lands. Same rule as an [[Activity]] phase (ADR 0035).
 */
export interface MirrorProgress {
    phase: 'scanning' | 'reading' | 'writing' | 'assets'
    done: number
    total: number
}

/** The four phases in order, with the words a host should put on them. */
export const MIRROR_PHASE_LABELS: Record<MirrorProgress['phase'], string> = {
    scanning: 'Checking the folder',
    reading: 'Reading the graph',
    writing: 'Writing documents',
    assets: 'Downloading attachments',
}

/**
 * One asset's bytes, plus what to call it when no document names it. `unavailable` is an asset
 * the graph holds that did not come down this time, which every pass tries again.
 */
export type MirrorAssetResult = { bytes: Uint8Array<ArrayBuffer>; fileName: string } | 'unavailable'

/**
 * A document's link to an attachment the graph does not hold. An [[Import]] that could not carry
 * a source file across leaves exactly this, and no pass will ever resolve it - so it is named,
 * with the document that holds it, rather than retried for ever. Telling a person this was the
 * same as a failed download made a real graph report 195 attachments as pending indefinitely
 * while Mirror now changed nothing (2026-09-09).
 */
export interface MirrorDanglingLink {
    name: string
    concept: string
}

/**
 * Why a mirror stopped: the first two need the user, `error` only a retry, and `offline` the
 * connection back, which the host watches for so it can resume without being asked.
 */
export type MirrorPauseKind = 'permission' | 'folder' | 'error' | 'offline'

/** What an unreachable Sync Server is called, while it is retried and once the mirror pauses. */
export const OFFLINE_MESSAGE = "Can't reach the Sync Server. The mirror carries on when you're back online."

export interface MirrorPause {
    kind: MirrorPauseKind
    message: string
}

export interface MirrorStatus {
    /** The folder's display name, so the Mirror tab can say where the copy is. */
    folder: string
    running: boolean
    syncing: boolean
    /**
     * What the running pass is doing. A `full` pass reconsiders every document, name, stray and
     * asset; a `targeted` one writes the handful whose content just changed. Only the first is
     * worth showing anywhere but the Mirror tab.
     *
     * `requested` marks the pass `start`, `resume` or `sync` asked for (and its retries), as against
     * the full pass a change sets off. Only a requested pass is worth a notice: on load the graph's
     * metadata settles while the first pass runs, and each change takes a full pass of its own.
     */
    pass?: { kind: 'full' | 'targeted'; requested: boolean; progress: MirrorProgress }
    /** Set when mirroring has stopped and needs the user or a retry. */
    paused?: MirrorPause
    /**
     * Set while a failed pass waits for its retry: why it failed. The folder may be behind the
     * graph, so a host must not call it current while this is set.
     */
    retrying?: MirrorPause
    /** Epoch-ms of the last pass that completed without error. */
    lastSyncAt?: number
    documents: number
    assets: number
    /** Concepts whose content could not be confirmed, so their files were left alone. */
    skipped: string[]
    /**
     * How many [[Protected Document]]s the copy excludes (ADR 0216). A count and never their
     * names: the option exists to keep them out of sight. Zero while the option is off.
     */
    excludedProtected: number
    /** Documents whose file name had to be suffixed to avoid a collision. */
    collisions: MirrorNameCollision[]
    /** Assets the graph holds that could not be downloaded on the last pass. Retried. */
    missingAssets: string[]
    /** Document links to attachments this graph does not hold. Never retried. */
    danglingLinks: MirrorDanglingLink[]
    /**
     * Set when the last check could not ask the server which documents changed elsewhere
     * (offline, or no answer), so edits made on other devices may be missing from the folder. A
     * host must not call the folder complete, or say it matches the graph, while this is set.
     */
    changesElsewhereUnchecked: boolean
}

export interface LocalMirror {
    /** Start mirroring: a full pass now, then a debounced pass on every change. */
    start(): void
    /** Run a full pass now and wait for it (the tab's "Mirror now"). */
    sync(): Promise<void>
    /** Stop mirroring. The folder is left exactly as it is. */
    stop(): void
    /**
     * Stop mirroring for good, as **Stop mirroring** does: stop, wait for a pass under way to end,
     * then take the marker (`etherpk/mirror.json`) out of the folder, so the folder opens as a
     * folder graph again. Waiting first matters: a pass still running could write the marker back
     * after it was removed. Every other file stays, the note for agents in AGENTS.md included,
     * which says the folder is read only only while the marker is there.
     */
    unmark(): Promise<void>
    dispose(): void
    status(): MirrorStatus
    onStatus(listener: (status: MirrorStatus) => void): () => void
    /** Clear a pause and try again - after the user re-granted permission, say. */
    resume(): void
    /**
     * Exclude every [[Protected Document]] from the folder, or stop excluding them (ADR 0216). A
     * running mirror takes a full pass for it at once; a pass already under way finishes as it
     * started, and the next one applies the change.
     */
    setExcludeProtected(exclude: boolean): void
}

export interface LocalMirrorOptions {
    /** Display name of the mirrored folder. */
    folder?: string
    /** How long content must settle before it reaches the disk. */
    debounceMs?: number
    /** How many assets to download at once. */
    assetConcurrency?: number
    /** Backoff before retrying a failure that is neither permission nor a missing folder. */
    retryDelaysMs?: readonly number[]
    /** How often a running mirror asks the server which documents changed elsewhere. */
    catchUpIntervalMs?: number
    /** How soon it asks again after a check the server could not answer. */
    catchUpRetryMs?: number
    /**
     * Exclude every [[Protected Document]], the protection record and the Favourites that name
     * such a page from the copy (ADR 0216). Off unless set; {@link LocalMirror.setExcludeProtected}
     * changes it on a running mirror.
     */
    excludeProtected?: boolean
    /**
     * Mark the folder as this graph's [[Local Mirror]]: every full pass writes `etherpk/mirror.json`
     * with the graph's id and name before any document (mirror-marker.ts), and a note for coding
     * agents into the root AGENTS.md and CLAUDE.md. Set for a mirror, never for an export, which is
     * meant to open as a folder graph.
     */
    marker?: { graphId: string }
    /** Injectable for tests. */
    now?: () => number
}

/** What the mirror believes one file in the folder holds. */
interface DiskFile {
    /** The name as it really is on disk; the map is keyed case-insensitively. */
    name: string
    concept: string
    hash: string
    /**
     * The mtime this content was seen at. A listing is cheap and a read is not, so an unchanged
     * mtime is what lets a full pass skip re-reading the whole folder - the same fast path the
     * Filesystem Backend's reconciliation uses, and equally never trusted for equality itself.
     */
    mtime: number
}

/** What the mirror last wrote for one document. */
interface WrittenDocument {
    fileName: string
    /** Carried so a dangling link can name the document that holds it. */
    concept: string
    hash: string
    /** Concept plus aliases: what the [[Frontmatter]] block says, so a rename forces a rewrite. */
    identity: string
    /** Asset file names this document references, for the folder-wide wanted set. */
    refs: string[]
    /** Whether the text written is a [[Protected Document]]'s, so switching the exclusion on needs no read. */
    protected: boolean
}

/**
 * What a pass has decided before it writes: which documents the copy holds, what each is called,
 * and which are due a write.
 */
interface PassPlan {
    excluding: boolean
    /** The documents the copy holds: all of them, or all but the excluded ones. */
    included: readonly MirrorDocument[]
    names: MirrorNamePlan
    /** The documents due a write on this pass, by id. */
    targets: Set<string>
    texts: Map<string, MirrorText>
    /** Every file name the plan gives out, lower-cased. */
    targetKeys: Set<string>
    /** Old files of documents that could not be confirmed, per subdir: nothing else takes those names this pass. */
    kept: Map<Subdir, Set<string>>
}

/**
 * What deciding a pass's exclusions found (ADR 0216): whether a document joined or left the
 * excluded ones, and whether one that stayed excluded changed.
 */
interface ExclusionOutcome {
    changed: boolean
    protectedChanged: boolean
}

const DEFAULT_DEBOUNCE_MS = 5000
const DEFAULT_ASSET_CONCURRENCY = 4
const DEFAULT_RETRY_DELAYS_MS = [2000, 8000, 30000]
/**
 * A check costs one metadata request per 512 documents and writes nothing when nothing moved, so
 * every two minutes keeps "last checked" honest on a tab left open for days without costing a
 * large graph anything it would notice.
 */
const DEFAULT_CATCH_UP_INTERVAL_MS = 2 * 60_000
const DEFAULT_CATCH_UP_RETRY_MS = 30_000
/** Status announcements per phase are throttled to one in this many items (see `progress`). */
const PROGRESS_ANNOUNCE_EVERY = 25
const MIRRORED_SUBDIRS: readonly Subdir[] = ['journals', 'pages']

/**
 * The only shape of name the mirror writes into `assets/`: `<stem>.<uuid>` with an optional
 * extension, as an upload mints it and as {@link MirrorSource.fetchAsset} names an unreferenced
 * one. The stem is required, so a bare `<uuid>.png` does not match either.
 */
const MIRROR_ASSET_FILE_NAME = /^.+\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.[^.]+)?$/

/**
 * Whether a file in `assets/` could be one the mirror wrote. Only such a file is ever deleted
 * from there: any other name is the user's - a website's images, a vault's attachments -
 * and the folder may have been chosen by mistake.
 */
export function isMirrorAssetFileName(name: string): boolean {
    return MIRROR_ASSET_FILE_NAME.test(name)
}

/**
 * What the asset pass does with one file in `assets/`:
 *
 * - `foreign`: not a name the mirror writes (see {@link isMirrorAssetFileName}), so never touched.
 *   A folder with a website's `assets/photo.jpg` in it may have been chosen by mistake, and its
 *   images are not the mirror's to delete.
 * - `not-held`: the mirror's name for an asset the graph no longer holds. Removed.
 * - `stale-name`: a second copy of a held asset under a name no document uses, while a file under
 *   the name the documents use is present. Removed; the bytes stay under that name.
 * - `held`: an asset the graph holds, kept.
 *
 * Faithful, and never at the cost of the last copy. `wantedById` is the names the documents use
 * for each asset; null when they are not known (the takeover dialog, which has not read the
 * documents), and then no file is judged stale.
 */
export type AssetFileFate = 'foreign' | 'not-held' | 'stale-name' | 'held'

export function assetFileFates(
    names: readonly string[],
    assetIdOf: (name: string) => string | null,
    graphAssets: ReadonlySet<string>,
    wantedById: ReadonlyMap<string, ReadonlySet<string>> | null,
): Map<string, AssetFileFate> {
    const namesOf = new Map<string, string[]>()
    for (const name of names) {
        const assetId = assetIdOf(name)
        if (assetId) namesOf.set(assetId, [...(namesOf.get(assetId) ?? []), name])
    }
    const fates = new Map<string, AssetFileFate>()
    for (const name of names) {
        const assetId = assetIdOf(name)
        if (!assetId || !isMirrorAssetFileName(name)) fates.set(name, 'foreign')
        else if (!graphAssets.has(assetId)) fates.set(name, 'not-held')
        else {
            const wanted = wantedById?.get(assetId)
            const stale =
                wanted !== undefined &&
                !wanted.has(name) &&
                namesOf.get(assetId)!.some((other) => wanted.has(other))
            fates.set(name, stale ? 'stale-name' : 'held')
        }
    }
    return fates
}

/** A person's PDF state or PDF Bookmarks file. */
function isPdfMetadataFile(name: string): boolean {
    return name === PDF_BOOKMARKS_FILE || pdfHashFromStateFile(name) !== null
}

/** A person's EBook state or EBook bookmarks file. */
function isEbookMetadataFile(name: string): boolean {
    return name === EBOOK_BOOKMARKS_FILE || ebookHashFromStateFile(name) !== null
}

/** The files in `etherpk/` the mirror writes under one fixed name each. */
const FIXED_METADATA_FILES: ReadonlySet<string> = new Set([
    'settings.json',
    'graph.json',
    MIRROR_MARKER_FILE,
    QUICK_NOTES_FILE,
    BOOKMARKS_FILE,
    DICTIONARY_FILE,
    PROTECTION_FILE,
])

/** Whether a file in `etherpk/` is one {@link MirrorSource.metadata} writes or removes. */
export function isMirrorMetadataFileName(name: string): boolean {
    return (
        FIXED_METADATA_FILES.has(name) ||
        isPdfMetadataFile(name) ||
        isEbookMetadataFile(name) ||
        personalRecordsFromFileName(name) !== null ||
        themeIdOfFileName(name) !== null
    )
}

/** SHA-256 of a string, hex. Change detection only - never identity. */
async function hashText(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** Concept plus aliases, as one unambiguously comparable string. */
function identityOf(doc: MirrorDocument): string {
    return JSON.stringify([doc.concept, ...(doc.aliases ?? [])])
}

/**
 * The file's text: the document's text with the registry's identity in its [[Frontmatter]]
 * (ADR 0061). A block the text already carries is merged into - its other keys kept, its `title`
 * and `aliases` set to what the registry says - rather than having a second block written above
 * it. A page always gets a block, because on a Filesystem Backend the title is the identity. A
 * journal is named by its date and gets one only for its aliases, unless a collision moved it off
 * that name, where the block is the only thing left saying which day it is.
 */
export function mirrorFileText(doc: MirrorDocument, fileName: string, text: string): string {
    const aliases = [...(doc.aliases ?? [])]
    if (doc.kind === 'page') {
        return withFrontmatterIdentity(text, { title: doc.concept, aliases }, { addBlock: true })
    }
    const renamed = fileStem(fileName) !== doc.concept
    return withFrontmatterIdentity(
        text,
        { ...(renamed ? { title: doc.concept } : {}), aliases },
        { addBlock: renamed || aliases.length > 0 },
    )
}

/** What a write failure says about the folder, and how the user gets mirroring back. */
export function classifyMirrorFailure(error: unknown): MirrorPause {
    const name = (error as DOMException | null)?.name
    if (name === 'NotAllowedError' || name === 'SecurityError') {
        return {
            kind: 'permission',
            message: 'EtherPK no longer has permission to write to this folder.',
        }
    }
    if (name === 'NotFoundError') {
        return { kind: 'folder', message: 'The mirror folder is no longer there.' }
    }
    // The Sync Server out of reach, or the browser offline: said in words, and retried. After the
    // folder's own failures, which going offline does not cause and coming back does not fix.
    if (error instanceof RelayUnansweredError || globalThis.navigator?.onLine === false) {
        return { kind: 'offline', message: OFFLINE_MESSAGE }
    }
    return { kind: 'error', message: (error as Error)?.message || 'Writing to the folder failed.' }
}

/** Run `work` over `items` with at most `limit` in flight. */
async function pool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
    let next = 0
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) await work(items[next++])
    })
    await Promise.all(runners)
}

export function createLocalMirror(
    source: MirrorSource,
    adapter: DirectoryAdapter,
    options: LocalMirrorOptions = {},
): LocalMirror {
    const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
    const assetConcurrency = options.assetConcurrency ?? DEFAULT_ASSET_CONCURRENCY
    const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS
    const catchUpIntervalMs = options.catchUpIntervalMs ?? DEFAULT_CATCH_UP_INTERVAL_MS
    const catchUpRetryMs = options.catchUpRetryMs ?? DEFAULT_CATCH_UP_RETRY_MS
    const now = options.now ?? (() => Date.now())

    /** The folder as the mirror believes it to be, after one read pass. */
    let disk: Map<Subdir, Map<string, DiskFile>> | undefined
    const written = new Map<string, WrittenDocument>()
    /** Documents whose content changed since they were last written. */
    const dirty = new Set<string>()
    /** Concepts a change named, resolved to document ids on the next pass. */
    const dirtyConcepts = new Set<string>()
    /** Referenced assets that could not be downloaded; retried on every pass. */
    let missingAssets: string[] = []
    /** Document links to attachments the graph does not hold; reported, never fetched. */
    let danglingLinks: MirrorDanglingLink[] = []
    let skipped: string[] = []
    let stateFilesLeftOut: string[] = []
    let collisions: MirrorNameCollision[] = []
    let assetCount = 0
    /** Whether [[Protected Document]]s are excluded (ADR 0216). A pass reads it once, as it starts. */
    let excludeProtected = options.excludeProtected ?? false
    /**
     * The documents excluded because their confirmed text is a [[Protected Document]]'s. One is
     * read again only when it changes, as a written document is. Empty while the option is off.
     */
    const excluded = new Set<string>()
    /** The names (concepts and aliases) only excluded documents answer to, as concept keys. */
    let excludedNames = new Set<string>()

    let timer: ReturnType<typeof setTimeout> | undefined
    /** The next timed check for edits made elsewhere; armed only while mirroring continuously. */
    let catchUpTimer: ReturnType<typeof setTimeout> | undefined
    let detach: (() => void) | undefined
    let disposed = false
    let running = false
    /**
     * Mirroring for as long as the graph is open (`start`, `resume`), rather than one pass on
     * request: an export's single `sync()` must not leave a timer behind.
     */
    let continuous = false
    let syncing = false
    /** Whether the next pass also sweeps strays, assets and metadata. */
    let sweepPending = true
    /** Whether the next full pass is the one `start`, `resume` or `sync` asked for; it stays so until one completes. */
    let requestPending = false
    /** Whether the next pass asks the server which documents changed elsewhere. A sweep always does. */
    let checkPending = false
    /** The last such question went unanswered, so the folder may be missing edits made elsewhere. */
    let changesElsewhereUnchecked = false
    let queued = false
    let retries = 0
    let lastSyncAt: number | undefined
    let paused: MirrorPause | undefined
    let retrying: MirrorPause | undefined
    let pass: MirrorStatus['pass']
    const statusListeners = new Set<(status: MirrorStatus) => void>()

    function snapshot(): MirrorStatus {
        return {
            folder: options.folder ?? '',
            running,
            syncing,
            pass: pass && { kind: pass.kind, requested: pass.requested, progress: { ...pass.progress } },
            paused,
            ...(retrying ? { retrying } : {}),
            lastSyncAt,
            documents: written.size,
            assets: assetCount,
            skipped: [...skipped, ...stateFilesLeftOut],
            excludedProtected: excluded.size,
            collisions: [...collisions],
            missingAssets: [...missingAssets],
            danglingLinks: [...danglingLinks],
            changesElsewhereUnchecked,
        }
    }

    function announce(): void {
        const status = snapshot()
        for (const listener of statusListeners) listener(status)
    }

    /**
     * Move the running pass to a phase, or advance it within one. A host that only hears about
     * the start and the end of a long pass can say nothing useful during the part that takes
     * time, so this announces - but not per file: every announcement snapshots every list the
     * status carries, and a listener cannot read 3,000 of them in the time they take to make.
     * Phase changes and the last item always go out; in between, one in every
     * PROGRESS_ANNOUNCE_EVERY.
     */
    function progress(phase: MirrorProgress['phase'], done: number, total: number): void {
        if (!pass) return
        const phaseChanged = pass.progress.phase !== phase
        pass.progress = { phase, done, total }
        if (phaseChanged || done === total || done % PROGRESS_ANNOUNCE_EVERY === 0) announce()
    }

    /** True once the pass under way should stop where it is: the mirror was stopped or disposed. */
    function halted(): boolean {
        return disposed || !running
    }

    function listen(): void {
        if (detach) return
        detach = source.onChange((change) => {
            if (disposed || !running) return
            // A named change is one document's content. An unnamed one moved the registry, so
            // the next pass has to reconsider every name, stray and asset.
            if (change?.concept) dirtyConcepts.add(conceptKey(change.concept))
            else sweepPending = true
            schedule(debounceMs)
        })
    }

    /**
     * Bring the in-memory view of the folder in line with what is actually there. The first pass
     * of a session reads every file, which is how the delta after any interruption is established
     * without downloading anything; after that only a file whose mtime moved is read again, so a
     * hand edit or an external delete is still found (ADR 0008: the server is master) at the cost
     * of one directory listing.
     */
    async function refreshDisk(): Promise<void> {
        const model = new Map<Subdir, Map<string, DiskFile>>()
        const listings = new Map<Subdir, Awaited<ReturnType<DirectoryAdapter['list']>>>()
        for (const subdir of MIRRORED_SUBDIRS) listings.set(subdir, await adapter.list(subdir))
        const markdown = [...listings.values()].flat().filter((entry) => entry.name.toLowerCase().endsWith('.md'))
        let scanned = 0
        progress('scanning', 0, markdown.length)
        for (const subdir of MIRRORED_SUBDIRS) {
            const before = disk?.get(subdir)
            const files = new Map<string, DiskFile>()
            for (const entry of listings.get(subdir)!) {
                if (!entry.name.toLowerCase().endsWith('.md')) continue
                progress('scanning', ++scanned, markdown.length)
                const key = entry.name.toLowerCase()
                const known = before?.get(key)
                if (known && known.mtime === entry.lastModified) {
                    files.set(key, known)
                    continue
                }
                let text: string
                try {
                    text = (await adapter.read(subdir, entry.name)).text
                } catch {
                    continue // vanished between the listing and the read
                }
                files.set(key, {
                    name: entry.name,
                    concept: claimedConcept(entry.name, text),
                    hash: await hashText(text),
                    mtime: entry.lastModified,
                })
            }
            model.set(subdir, files)
        }
        disk = model
    }

    /** The folder's markdown as the name planner needs it: real names and the concepts claimed. */
    function existingFiles(): Map<Subdir, MirrorFile[]> {
        const out = new Map<Subdir, MirrorFile[]>()
        for (const subdir of MIRRORED_SUBDIRS) {
            out.set(subdir, [...(disk?.get(subdir)?.values() ?? [])].map(({ name, concept }) => ({ name, concept })))
        }
        return out
    }

    function needsWrite(doc: MirrorDocument, fileName: string): boolean {
        const previous = written.get(doc.docId)
        if (!previous) return true
        if (previous.fileName !== fileName) return true
        if (previous.identity !== identityOf(doc)) return true
        if (dirty.has(doc.docId)) return true
        // Edited or deleted behind our back: the folder is app-managed, so put it right.
        const current = disk?.get(mirrorSubdir(doc.kind))?.get(fileName.toLowerCase())
        return !current || current.hash !== previous.hash
    }

    /**
     * Ask the server which documents changed elsewhere, and mark them dirty so this pass - or
     * the one it starts - writes them. `needsWrite` skips a written, unchanged document, and a
     * tab hears no change for a document it is not showing, so without this question an edit
     * made on another device would never reach the folder while the tab stayed open.
     *
     * Every document is asked about, not only those already written: the answer is also how the
     * mirror knows whether it could ask at all, which the status reports. Only runs under
     * `syncing`, so a pass writing a document cannot clear a mark this sets while it reads.
     */
    async function markChangedElsewhere(docs: readonly MirrorDocument[]): Promise<void> {
        if (!source.docsBehind) return
        let behind: readonly string[] | null
        try {
            behind = await source.docsBehind(docs.map((doc) => doc.docId))
        } catch {
            behind = null
        }
        changesElsewhereUnchecked = behind === null
        for (const docId of behind ?? []) dirty.add(docId)
    }

    /**
     * Arm the next timed check. Only a continuous mirror has one, and only after a pass that
     * asked: a keystroke's targeted pass does not ask, and must not keep pushing the check back.
     */
    function armCatchUp(delay: number): void {
        if (catchUpTimer) clearTimeout(catchUpTimer)
        catchUpTimer = undefined
        if (disposed || !running || !continuous || paused || !source.docsBehind) return
        catchUpTimer = setTimeout(() => {
            catchUpTimer = undefined
            checkPending = true
            void pump()
        }, delay)
    }

    function disarmCatchUp(): void {
        if (catchUpTimer) clearTimeout(catchUpTimer)
        catchUpTimer = undefined
    }

    /**
     * One pass. Resolves true when it ran to the end, false when it was halted part way.
     * `check` asks the server which documents changed elsewhere before choosing what to write.
     */
    async function runSync(sweep: boolean, check: boolean): Promise<boolean> {
        // Read once: a switch made while this pass runs is the next pass's (ADR 0216).
        const excluding = excludeProtected
        await prepareFolder(sweep)
        // A targeted pass writes one document's own change, so the folder cannot have moved
        // under it in a way that pass would act on; a full one always looks first.
        if (sweep || !disk) await refreshDisk()
        const docs = source.listDocuments()

        if (check) {
            await markChangedElsewhere(docs)
            if (halted()) return false
        }
        markNamedChanges(docs)

        // Which documents the copy excludes has to be known before any name is planned: an
        // excluded document claims no file name, so nothing is suffixed to make room for it.
        const texts = new Map<string, MirrorText>()
        const exclusion = await decideExclusions(excluding, docs, texts)
        if (!exclusion) return false
        const pass = await planWrites(excluding, docs, texts)
        if (!pass || !(await vacateNames(pass))) return false
        const wrote = await writeDocuments(pass)
        if (!wrote) return false
        settleExclusions(docs, sweep, exclusion, wrote.excludedLate)
        forgetUnwritten(pass.included)

        const registryConfirmed = sweep ? await source.confirmRegistry() : false
        if (halted()) return false
        if (registryConfirmed) {
            const claimed = new Map<Subdir, Set<string>>()
            for (const subdir of MIRRORED_SUBDIRS) {
                claimed.set(subdir, new Set([...pass.names.claimed.get(subdir)!, ...pass.kept.get(subdir)!]))
            }
            await removeStrays(claimed)
        }
        // A full pass always reconciles assets. A targeted one does so only when a document's
        // references moved - pasting an image is a content change like any other, and waiting
        // for the next registry change to fetch its bytes would leave the folder holding a link
        // to a file that is not in it - and otherwise costs no listing and no server call at all.
        // An excluded document counts as moved when it changed or was excluded on this pass: its
        // references cannot be read, and its attachments stay in the folder.
        const refsChanged = wrote.refsChanged || wrote.excludedLate || exclusion.changed || exclusion.protectedChanged
        if (sweep || refsChanged) {
            if (!(await syncAssets())) return false
        }
        if (sweep) await writeGraphMetadata(excluding)
        return true
    }

    /** Resolve the concepts a change named to the documents that hold them now. */
    function markNamedChanges(docs: readonly MirrorDocument[]): void {
        if (dirtyConcepts.size === 0) return
        for (const doc of docs) {
            if (dirtyConcepts.has(conceptKey(doc.concept))) dirty.add(doc.docId)
        }
        dirtyConcepts.clear()
    }

    /** The pass's exclusions: decided from the documents with the option on, none with it off. Null when halted. */
    async function decideExclusions(
        excluding: boolean,
        docs: readonly MirrorDocument[],
        texts: Map<string, MirrorText>,
    ): Promise<ExclusionOutcome | null> {
        if (excluding) return excludeProtectedDocuments(docs, texts)
        excluded.clear()
        excludedNames = new Set()
        return { changed: false, protectedChanged: false }
    }

    /**
     * Name the documents the copy holds, choose the ones due a write, and read those not read
     * yet. Resolves null when the pass was halted.
     */
    async function planWrites(
        excluding: boolean,
        docs: readonly MirrorDocument[],
        texts: Map<string, MirrorText>,
    ): Promise<PassPlan | null> {
        const included = excluding ? docs.filter((doc) => !excluded.has(doc.docId)) : docs
        const names = planMirrorNames(included, existingFiles())
        collisions = names.collisions

        const targets = new Set(
            included.filter((doc) => needsWrite(doc, names.byDocId.get(doc.docId)!)).map((doc) => doc.docId),
        )
        // The exclusion has read every new and changed document already; what is left is a
        // document written before whose name, identity or file moved.
        const unread = [...targets].filter((docId) => !texts.has(docId))
        progress('reading', 0, unread.length)
        if (unread.length > 0) {
            const more = await source.readTexts(unread, (done, total) => progress('reading', done, total))
            for (const [docId, text] of more) texts.set(docId, text)
        }
        if (halted()) return null
        progress('writing', 0, targets.size)

        const targetKeys = new Set([...names.byDocId.values()].map((name) => name.toLowerCase()))
        return { excluding, included, names, targets, texts, targetKeys, kept: heldNames(included, names, targets, texts) }
    }

    /**
     * The old files that stay untouched this pass: a document whose content cannot be confirmed
     * keeps its old file, which means nothing else may take that name.
     */
    function heldNames(
        included: readonly MirrorDocument[],
        names: MirrorNamePlan,
        targets: ReadonlySet<string>,
        texts: ReadonlyMap<string, MirrorText>,
    ): Map<Subdir, Set<string>> {
        const kept = new Map<Subdir, Set<string>>([
            ['journals', new Set<string>()],
            ['pages', new Set<string>()],
        ])
        for (const doc of included) {
            const old = names.renameFrom.get(doc.docId)
            // A document not due a write already has its file under the planned name. What the
            // plan read as its old file is a second file claiming its title (left by a document
            // of the same title that has since gone), and the sweep takes it like any stray.
            if (!old || !targets.has(doc.docId)) continue
            if (!texts.get(doc.docId)?.settled) kept.get(mirrorSubdir(doc.kind))!.add(old.toLowerCase())
        }
        return kept
    }

    /**
     * Remove the files that have to go before anything is written, and bring in the documents
     * that displaces. Resolves false when the pass was halted.
     *
     * A rename is a remove and a write, and the order matters twice over. A file whose old name
     * is what some document is about to be written as - including its own name in another case,
     * which a case-insensitive filesystem treats as the same file - has to go BEFORE that write,
     * or the write lands in it and the later remove destroys the result. Every other rename
     * writes first and removes after, so a failure part way leaves the old copy rather than
     * nothing.
     */
    async function vacateNames(pass: PassPlan): Promise<boolean> {
        const { included, names, targets, texts, targetKeys } = pass
        /** Names removed ahead of the writes, per subdir. */
        const vacated = new Map<Subdir, Set<string>>([
            ['journals', new Set<string>()],
            ['pages', new Set<string>()],
        ])
        for (const doc of included) {
            const old = names.renameFrom.get(doc.docId)
            if (!old || !targets.has(doc.docId) || !texts.get(doc.docId)?.settled) continue
            if (!targetKeys.has(old.toLowerCase())) continue
            if (halted()) return false
            const subdir = mirrorSubdir(doc.kind)
            await adapter.remove(subdir, old)
            disk!.get(subdir)!.delete(old.toLowerCase())
            vacated.get(subdir)!.add(old.toLowerCase())
        }
        // A name vacated above may be the name of a document that was not due a write: two
        // documents with one title, where the folder cannot say whose file is whose and the plan
        // took the second one's file for the first's. That document is written again on this
        // pass. Left for the next one, its file was missing from the folder until then.
        const displaced = included.filter(
            (doc) => !targets.has(doc.docId) && vacated.get(mirrorSubdir(doc.kind))!.has(names.byDocId.get(doc.docId)!.toLowerCase()),
        )
        if (displaced.length === 0) return true
        const more = await source.readTexts(displaced.map((doc) => doc.docId))
        if (halted()) return false
        for (const doc of displaced) {
            targets.add(doc.docId)
            const text = more.get(doc.docId)
            if (text) texts.set(doc.docId, text)
        }
        return true
    }

    /**
     * Write every document due one. Resolves whether any document's asset references moved and
     * whether one was found protected only now, or null when the pass was halted.
     */
    async function writeDocuments(pass: PassPlan): Promise<{ refsChanged: boolean; excludedLate: boolean } | null> {
        const nextSkipped: string[] = []
        const result = { refsChanged: false, excludedLate: false }
        let considered = 0
        for (const doc of pass.included) {
            if (!pass.targets.has(doc.docId)) continue
            if (halted()) return null
            progress('writing', ++considered, pass.targets.size)
            const outcome = await writeDocument(doc, pass)
            if (outcome === 'skipped') nextSkipped.push(doc.concept)
            result.excludedLate ||= outcome === 'excluded'
            result.refsChanged ||= outcome === 'refs-moved'
        }
        skipped = nextSkipped
        return result
    }

    /** Write one document due a write, or say why it was not written. */
    async function writeDocument(doc: MirrorDocument, pass: PassPlan): Promise<'skipped' | 'excluded' | 'refs-moved' | 'written'> {
        const fileName = pass.names.byDocId.get(doc.docId)!
        const got = pass.texts.get(doc.docId)
        // Never put an unconfirmed body on disk: on a warm cache an unread document reads empty,
        // and writing that would replace real content with nothing. Nor is a name taken that a
        // document which could not be confirmed this pass still holds.
        if (!got?.settled || pass.kept.get(mirrorSubdir(doc.kind))!.has(fileName.toLowerCase())) return 'skipped'
        const isProtected = documentProtection(got.text).kind === 'document'
        if (pass.excluding && isProtected) {
            // Protected on another device since this tab last read it, and read now only
            // because its file or name moved. It is excluded like any other; the name the plan
            // gave it stays taken until the full pass this sets off.
            await removeFileOf(doc, written.get(doc.docId)?.fileName ?? pass.names.currentFile.get(doc.docId))
            excluded.add(doc.docId)
            written.delete(doc.docId)
            dirty.delete(doc.docId)
            return 'excluded'
        }
        const text = mirrorFileText(doc, fileName, got.text)
        const hash = await hashText(text)
        await putFile(doc, fileName, text, hash, pass)
        // A document that moved to another name leaves its old file behind. It is not
        // touched here: it claims a concept nothing holds now, so the sweep takes it, and
        // hiding it from the sweep is what left renamed pages duplicated in the folder.
        const refs = referencedAssetNames(text)
        const previous = written.get(doc.docId)
        // A protected document is mirrored as ciphertext, where no reference can be read: any
        // change to one may have added or dropped an attachment, so it counts as a moved one.
        const moved = !previous || previous.refs.join('\n') !== refs.join('\n') || (previous.hash !== hash && isProtected)
        written.set(doc.docId, { fileName, concept: doc.concept, hash, identity: identityOf(doc), refs, protected: isProtected })
        dirty.delete(doc.docId)
        return moved ? 'refs-moved' : 'written'
    }

    /** Put one document's text in its file, and take its old file away when the plan renamed it. */
    async function putFile(doc: MirrorDocument, fileName: string, text: string, hash: string, pass: PassPlan): Promise<void> {
        const files = disk!.get(mirrorSubdir(doc.kind))!
        const subdir = mirrorSubdir(doc.kind)
        const old = pass.names.renameFrom.get(doc.docId)
        let current = files.get(fileName.toLowerCase())
        if (current && current.name !== fileName) {
            // A file under this name in another case. A filesystem that tells the two apart
            // would keep both, and the folder's model, keyed without case, would then lose
            // sight of the other one for good. The plan gave this name to this document, and a
            // document still waiting on that file holds the name through `kept`. The file is
            // gone now, so the write below happens whatever it held.
            await adapter.remove(subdir, current.name)
            files.delete(fileName.toLowerCase())
            current = undefined
        }
        if (old || !current || current.hash !== hash) {
            const { lastModified } = await adapter.write(subdir, fileName, text)
            files.set(fileName.toLowerCase(), { name: fileName, concept: claimedConcept(fileName, text), hash, mtime: lastModified })
        }
        if (!old || old.toLowerCase() === fileName.toLowerCase() || !files.has(old.toLowerCase())) return
        // A name the plan gives to a document went before the writes, when it had to go. A file
        // under it now is the one its own document has just been written to, so it stays: with
        // two documents of one title, the plan can read that document's file as this one's.
        if (pass.targetKeys.has(old.toLowerCase())) return
        await adapter.remove(subdir, old)
        files.delete(old.toLowerCase())
    }

    /**
     * After the writes: a document found protected only now joins the excluded names, and a
     * document that left or rejoined the copy outside a full pass still owes one, for the
     * Favourites in etherpk/ and the names of the documents it shared a file name with.
     */
    function settleExclusions(docs: readonly MirrorDocument[], sweep: boolean, exclusion: ExclusionOutcome, excludedLate: boolean): void {
        if (excludedLate) excludedNames = namesOnlyExcludedHave(docs)
        if (!continuous || !(excludedLate || (exclusion.changed && !sweep))) return
        sweepPending = true
        queued = true
    }

    /** Forget what was written for a document the graph or the copy no longer holds. */
    function forgetUnwritten(included: readonly MirrorDocument[]): void {
        const live = new Set(included.map((doc) => doc.docId))
        for (const docId of [...written.keys()]) if (!live.has(docId) || excluded.has(docId)) written.delete(docId)
    }

    /**
     * Decide which documents this pass excludes as [[Protected Document]]s (ADR 0216), and remove
     * the file of each one that joins them. Resolves null when the pass was halted.
     *
     * Whether a document is protected is known from its text alone, so every document that is new
     * to the mirror or has changed is read here, into `texts`, where the write that follows finds
     * it. One whose content cannot be confirmed stays as it was: a file it has is kept, and it is
     * named as waiting like any other. A document already written as protected text (the option was
     * just switched on) needs no read.
     *
     * The file goes on this pass, without waiting for the registry to be confirmed. That wait
     * guards a file whose document may only be missing from a partial view; here the document is
     * in the registry and its own content says to exclude it. A page protected while no mirror
     * ran has its readable text in the folder until this runs.
     */
    async function excludeProtectedDocuments(
        docs: readonly MirrorDocument[],
        texts: Map<string, MirrorText>,
    ): Promise<ExclusionOutcome | null> {
        const live = new Set(docs.map((doc) => doc.docId))
        for (const docId of [...excluded]) if (!live.has(docId)) excluded.delete(docId)

        const joining = new Set<string>()
        for (const [docId, record] of written) if (record.protected) joining.add(docId)
        const outcome: ExclusionOutcome = { changed: false, protectedChanged: false }

        const unknown = docs.filter((doc) => dirty.has(doc.docId) || (!written.has(doc.docId) && !excluded.has(doc.docId)))
        if (unknown.length > 0 && !(await classifyUnknown(unknown, texts, joining, outcome))) return null
        if (joining.size > 0) {
            if (!(await removeJoining(docs, joining, texts))) return null
            outcome.changed = true
        }
        excludedNames = namesOnlyExcludedHave(docs)
        return outcome
    }

    /** Read the documents whose kind is not known, and sort each by its confirmed text. False when halted. */
    async function classifyUnknown(
        unknown: readonly MirrorDocument[],
        texts: Map<string, MirrorText>,
        joining: Set<string>,
        outcome: ExclusionOutcome,
    ): Promise<boolean> {
        progress('reading', 0, unknown.length)
        const read = await source.readTexts(
            unknown.map((doc) => doc.docId),
            (done, total) => progress('reading', done, total),
        )
        if (halted()) return false
        for (const doc of unknown) {
            const got = read.get(doc.docId)
            if (got) texts.set(doc.docId, got)
            if (got?.settled) classify(doc, got.text, joining, outcome)
        }
        return true
    }

    /** Sort one document by its confirmed text: protected (joining, or still excluded), or part of the copy. */
    function classify(doc: MirrorDocument, text: string, joining: Set<string>, outcome: ExclusionOutcome): void {
        if (documentProtection(text).kind !== 'document') {
            joining.delete(doc.docId)
            if (excluded.delete(doc.docId)) outcome.changed = true
            return
        }
        if (excluded.has(doc.docId)) outcome.protectedChanged = true
        else joining.add(doc.docId)
        dirty.delete(doc.docId)
    }

    /** Exclude the documents that join, removing the file each has. False when halted. */
    async function removeJoining(docs: readonly MirrorDocument[], joining: ReadonlySet<string>, texts: Map<string, MirrorText>): Promise<boolean> {
        // Which file is whose is read from the folder, as a rename's is.
        const held = planMirrorNames(docs.filter((doc) => !excluded.has(doc.docId)), existingFiles()).currentFile
        for (const doc of docs) {
            if (!joining.has(doc.docId)) continue
            if (halted()) return false
            await removeFileOf(doc, written.get(doc.docId)?.fileName ?? held.get(doc.docId))
            excluded.add(doc.docId)
            written.delete(doc.docId)
            texts.delete(doc.docId)
        }
        return true
    }

    /** Remove a document's file from the folder, when it has one there. */
    async function removeFileOf(doc: MirrorDocument, fileName: string | undefined): Promise<void> {
        if (!fileName) return
        const files = disk!.get(mirrorSubdir(doc.kind))!
        const file = files.get(fileName.toLowerCase())
        if (!file) return
        await adapter.remove(mirrorSubdir(doc.kind), file.name)
        files.delete(fileName.toLowerCase())
    }

    /**
     * The names, as concept keys, that only excluded documents answer to. A name a document in
     * the copy still has (two registry entries with one title, or an alias another page shares)
     * is not one: a Favourite under it still leads somewhere.
     */
    function namesOnlyExcludedHave(docs: readonly MirrorDocument[]): Set<string> {
        const namesOf = (doc: MirrorDocument) => [doc.concept, ...(doc.aliases ?? [])].map(conceptKey)
        const kept = new Set(docs.filter((doc) => !excluded.has(doc.docId)).flatMap(namesOf))
        return new Set(docs.filter((doc) => excluded.has(doc.docId)).flatMap(namesOf).filter((name) => !kept.has(name)))
    }

    /**
     * The settings as the copy carries them: with the option on, without the Favourites that name
     * an excluded page, as a document or as a View of it. Everything else is as given.
     */
    function settingsForCopy(settings: Record<string, unknown>, excluding: boolean): Record<string, unknown> {
        const { favourites } = settings
        if (!excluding || !Array.isArray(favourites)) return settings
        const names = (entry: unknown): entry is Favourite => typeof entry === 'string' || (typeof entry === 'object' && entry !== null)
        return {
            ...settings,
            favourites: favourites.filter((entry: unknown) => {
                const concept = names(entry) ? favouriteConcept(entry) : undefined
                return typeof concept !== 'string' || !excludedNames.has(conceptKey(concept))
            }),
        }
    }

    /** Faithful reflection: any `.md` the server graph no longer contains goes. */
    async function removeStrays(claimed: Map<Subdir, Set<string>>): Promise<void> {
        for (const subdir of MIRRORED_SUBDIRS) {
            const held = disk!.get(subdir)!
            for (const [key, file] of [...held]) {
                if (claimed.get(subdir)!.has(key)) continue
                await adapter.remove(subdir, file.name)
                held.delete(key)
            }
        }
    }

    /**
     * Bring `assets/` in line with **what the graph holds**, which the server can enumerate, and
     * not with what a regex found in the documents.
     *
     * That distinction is the whole safety of this pass. Reference scanning cannot see inside a
     * [[Protected Document]] - its body is ciphertext in a fence - so an attachment used only
     * there was never downloaded, and worse, was deleted from the folder as a stray. Anything the
     * scan failed to see, it removed. Enumeration answers "does the graph hold this?" directly,
     * which is ADR 0008's rule stated rather than inferred, and it backs up an [[Orphaned Asset]]
     * too: the graph holds it and it counts against the account's storage, so the copy the user
     * owns should have it. Cleaning orphans up from Settings removes them from the folder on the
     * next pass, because they leave the server's list.
     *
     * The documents still decide **names**: one asset can be referenced under several stems, and a
     * link only resolves in another tool if the file is called what the markdown says. An asset
     * nothing names is stored under the name its own metadata carries.
     */
    async function syncAssets(): Promise<boolean> {
        const { listGraphAssets, fetchAsset, assetIdOf } = source
        if (!listGraphAssets || !fetchAsset || !assetIdOf) return true
        const held = await listGraphAssets()
        if (halted()) return false
        // The server could not be asked, so the folder is left exactly as it is. Deleting against
        // a list that could not be fetched is the one move nothing can undo.
        if (!held) return true
        const graphAssets = new Set(held)

        // What the documents point at, grouped by the asset each reference names.
        const namesById = new Map<string, Set<string>>()
        const dangling: MirrorDanglingLink[] = []
        for (const record of written.values()) {
            for (const name of record.refs) {
                const assetId = assetIdOf(name)
                if (!assetId || !graphAssets.has(assetId)) {
                    // A link to something this graph does not hold. An [[Import]] that could not
                    // carry a file across leaves exactly this, and no pass will ever resolve it,
                    // so it is named for the user rather than retried for ever.
                    dangling.push({ name, concept: record.concept })
                    continue
                }
                const names = namesById.get(assetId) ?? new Set<string>()
                names.add(name)
                namesById.set(assetId, names)
            }
        }

        const onDisk = await adapter.list('assets')
        const filesById = new Map<string, string[]>()
        for (const entry of onDisk) {
            const assetId = assetIdOf(entry.name)
            if (!assetId) continue // not an asset of this graph, and not the mirror's to touch
            filesById.set(assetId, [...(filesById.get(assetId) ?? []), entry.name])
        }

        const work: Array<{ assetId: string; names: string[]; copyFrom?: string }> = []
        for (const assetId of graphAssets) {
            const present = filesById.get(assetId) ?? []
            const wanted = [...(namesById.get(assetId) ?? [])]
            const absent = wanted.filter((name) => !present.includes(name))
            if (present.length === 0 && wanted.length === 0) work.push({ assetId, names: [] })
            else if (absent.length > 0) {
                // A reference whose stem changed needs another name, not another download: the
                // bytes are already here under the old one.
                work.push({ assetId, names: absent, ...(present.length > 0 ? { copyFrom: present[0] } : {}) })
            }
        }

        const failed: string[] = []
        let done = 0
        progress('assets', 0, work.length)
        await pool(work, assetConcurrency, async (item) => {
            if (halted()) return
            try {
                if (item.copyFrom) {
                    const { bytes } = await adapter.readBinary('assets', item.copyFrom)
                    for (const name of item.names) await adapter.writeBinary('assets', name, bytes)
                } else {
                    const result = await fetchAsset(item.assetId)
                    if (result === 'unavailable') failed.push(labelFor(item))
                    else {
                        const names = item.names.length > 0 ? item.names : [result.fileName]
                        for (const name of names) await adapter.writeBinary('assets', name, result.bytes)
                    }
                }
            } catch (error) {
                // One asset that will not come down is one asset's problem. Only a folder that
                // cannot be written to at all stops the mirror, so those failures still throw.
                if (classifyMirrorFailure(error).kind !== 'error') throw error
                failed.push(labelFor(item))
            }
            progress('assets', ++done, work.length)
        })

        // Judged on the folder as it is NOW, after the writes above: a name that has just been
        // replaced is only stale once its replacement exists. The rule is `assetFileFates`, which
        // the takeover dialog runs too, so what it promises and what this does cannot drift.
        const fates = assetFileFates(
            (await adapter.list('assets')).map((entry) => entry.name),
            assetIdOf,
            graphAssets,
            namesById,
        )
        if (halted()) return false
        for (const [name, fate] of fates) {
            if (fate === 'not-held' || fate === 'stale-name') await adapter.remove('assets', name)
        }

        missingAssets = failed
        danglingLinks = dangling
        // The graph's attachments, not every file that happens to sit in the folder beside them.
        assetCount = (await adapter.list('assets')).filter((entry) => {
            const assetId = assetIdOf(entry.name)
            return assetId !== null && graphAssets.has(assetId)
        }).length
        return true
    }

    /** What to call an asset in a report before its own name has been fetched. */
    function labelFor(item: { assetId: string; names: string[] }): string {
        return item.names[0] ?? `${item.assetId.slice(0, 8)}…`
    }

    /**
     * [[Graph Settings]] and the [[Graph Name]] are graph content, not per-device state, so they
     * travel with the folder - which is what makes it a complete Export rather than only its
     * documents. Written under the same compare-first rule as everything else.
     */
    async function writeGraphMetadata(excluding: boolean): Promise<void> {
        await writePersonStateFiles()
        const meta = source.metadata?.()
        // With the documents excluded, the record would offer nothing but a passphrase to guess
        // (ADR 0216), so it goes whatever the graph holds, and whether or not that is known.
        if (excluding && (await adapter.exists('etherpk', PROTECTION_FILE))) await adapter.remove('etherpk', PROTECTION_FILE)
        if (!meta) return
        // The settings carry the copier's own favourites (ADR 0159), so the file follows them even
        // when they leave nothing in it: a folder mirrored before per-person lists holds the shared
        // favourites, other Members' among them, and an emptied list must replace those. No
        // settings, no file: a folder that never had one does not grow an empty one. Settings that
        // are not known right now (undefined) leave the file alone.
        if (meta.settings && (Object.keys(meta.settings).length > 0 || (await hasMetadataFile('settings.json')))) {
            await writeTextIfChanged('settings.json', `${JSON.stringify(settingsForCopy(meta.settings, excluding), null, 2)}\n`)
        }
        await writeIfChanged('graph.json', meta.name ? { name: meta.name } : undefined)
        // Quick Notes are content that has not reached a journal yet (ADR 0078); the folder
        // is only a complete copy of the graph if it holds them too.
        if (meta.quickNotes) await writeTextIfChanged(QUICK_NOTES_FILE, quickNotesFileText(meta.quickNotes))
        // The copier's Bookmarks (ADR 0159), so the folder opened as a Folder graph, or
        // imported, keeps the lines they marked.
        if (meta.bookmarks) await writeTextIfChanged(BOOKMARKS_FILE, bookmarksFileText(meta.bookmarks))
        await writeReadingBookmarksFiles(meta)
        // The Graph Dictionary (ADR 0095). No words, no file: a graph that never added one does
        // not grow an empty file; one that had words and removed them all has it emptied.
        if (meta.spellingDictionary) {
            if (meta.spellingDictionary.length > 0 || (await hasMetadataFile(DICTIONARY_FILE))) {
                await writeTextIfChanged(DICTIONARY_FILE, dictionaryFileText(meta.spellingDictionary))
            }
        }
        if (meta.themes) await writeThemeFiles(meta.themes)
        if (!excluding) await writeProtectionRecord(meta.protection)
    }

    /**
     * Themes are graph content too (ADR 0082): one file each, and a file for a theme the graph no
     * longer has is a stray, removed like any other.
     */
    async function writeThemeFiles(themes: readonly GraphTheme[]): Promise<void> {
        const keep = new Set<string>()
        for (const theme of themes) {
            keep.add(themeFileName(theme.id))
            await writeTextIfChanged(themeFileName(theme.id), graphThemeFileText(theme))
        }
        let entries: { name: string }[] = []
        try {
            entries = await adapter.list('etherpk')
        } catch {
            // No etherpk/ yet: nothing stale to remove.
        }
        for (const entry of entries) {
            if (themeIdOfFileName(entry.name) !== null && !keep.has(entry.name)) await adapter.remove('etherpk', entry.name)
        }
    }

    /**
     * The copier's own protection record (ADR 0093): the one thing that lets the protected
     * documents in this folder be opened again without the account, by whoever holds the
     * passphrase. A record that cannot be read right now is not the same as no record.
     */
    async function writeProtectionRecord(protection: ProtectionRecord | null | undefined): Promise<void> {
        if (protection) await writeTextIfChanged(PROTECTION_FILE, `${serialiseProtectionRecord(protection)}\n`)
        else if (protection === null && (await adapter.exists('etherpk', PROTECTION_FILE))) await adapter.remove('etherpk', PROTECTION_FILE)
    }

    /** The copier's own PDF and EBook bookmarks. Not known right now (undefined) leaves a file alone. */
    async function writeReadingBookmarksFiles({ pdfBookmarks, ebookBookmarks }: { pdfBookmarks?: readonly PdfBookmark[]; ebookBookmarks?: readonly EbookBookmark[] }): Promise<void> {
        if (pdfBookmarks) await writeTextIfChanged(PDF_BOOKMARKS_FILE, pdfBookmarksFileText(pdfBookmarks))
        if (ebookBookmarks) await writeTextIfChanged(EBOOK_BOOKMARKS_FILE, ebookBookmarksFileText(ebookBookmarks))
    }

    /** A list that could not be brought up to date is named, so an Export does not call itself complete. */
    async function writePersonStateFiles(): Promise<void> {
        const pdfs = await source.pdfStates?.()
        const ebooks = await source.ebookStates?.()
        const records = await source.personalRecords?.()
        await writeStateFiles(pdfs, (name) => pdfHashFromStateFile(name) !== null)
        await writeStateFiles(ebooks, (name) => ebookHashFromStateFile(name) !== null)
        await writeStateFiles(records, (name) => personalRecordsFromFileName(name) !== null)
        stateFilesLeftOut = [
            ...(pdfs === null ? ['Your annotations on PDFs'] : []),
            ...(ebooks === null ? ['Your highlights on EBooks'] : []),
            ...(records === null ? ['Your records from extensions'] : []),
        ]
    }

    /**
     * The copier's own state on PDFs or EBooks, or their records from extensions, one file for each.
     * A file of the kind (`isKind`) that none of them names goes.
     */
    async function writeStateFiles(files: { name: string; text: string }[] | null | undefined, isKind: (name: string) => boolean): Promise<void> {
        if (!files) return
        const keep = new Set(files.map((file) => file.name))
        for (const file of files) await writeTextIfChanged(file.name, file.text)
        let entries: { name: string }[] = []
        try {
            entries = await adapter.list('etherpk')
        } catch {
            // No etherpk/ yet: nothing stale to remove.
        }
        for (const entry of entries) {
            if (isKind(entry.name) && !keep.has(entry.name)) await adapter.remove('etherpk', entry.name)
        }
    }

    /**
     * Say in the folder what it is: the marker any EtherPK given the folder reads before opening it
     * (mirror-marker.ts), and the note for agents in AGENTS.md and CLAUDE.md. Both are written only
     * when their bytes would change, and only for a mirror: an export has no marker. Nothing is
     * written once the mirror was stopped, so a pass under `unmark` cannot write the marker back;
     * the pass itself stops at its next check.
     */
    async function markFolder(): Promise<void> {
        const marker = options.marker
        if (!marker || halted()) return
        await writeTextIfChanged(MIRROR_MARKER_FILE, mirrorMarkerText({ graphId: marker.graphId, name: source.metadata?.()?.name }))
        await ensureMirrorAgentInstructions(adapter)
    }

    /**
     * The four subfolders, and on a full pass the marker and the note for agents, first, so a folder
     * a failed first pass left half-written already says it is a mirror.
     */
    async function prepareFolder(sweep: boolean): Promise<void> {
        await adapter.ensureSkeleton()
        if (sweep) await markFolder()
    }

    async function writeIfChanged(name: string, value: Record<string, unknown> | undefined): Promise<void> {
        if (!value) return
        await writeTextIfChanged(name, `${JSON.stringify(value, null, 2)}\n`)
    }

    async function hasMetadataFile(name: string): Promise<boolean> {
        try {
            await adapter.read('etherpk', name)
            return true
        } catch {
            return false
        }
    }

    async function writeTextIfChanged(name: string, text: string): Promise<void> {
        try {
            if ((await adapter.read('etherpk', name)).text === text) return
        } catch {
            // Absent, so write it.
        }
        await adapter.write('etherpk', name, text)
    }

    function schedule(delay: number): void {
        if (disposed || !running || paused) return
        if (timer) clearTimeout(timer)
        timer = setTimeout(() => {
            timer = undefined
            void pump()
        }, delay)
    }

    /** The pass under way, so a caller that needs to wait for it can. */
    let inFlight: Promise<void> | undefined

    function pump(): Promise<void> {
        if (disposed || !running || paused) return Promise.resolve()
        if (syncing) {
            queued = true
            return inFlight ?? Promise.resolve()
        }
        inFlight = runPass().finally(() => {
            inFlight = undefined
        })
        return inFlight
    }

    /**
     * A timed check with nothing else to do asks its one question before announcing anything. When
     * nothing changed elsewhere it ends there: announcing a pass would turn the toolbar dot amber
     * every couple of minutes for a write that never happens. Resolves whether a pass is still
     * needed, and whether the check alone completed.
     */
    async function askBeforePass(): Promise<{ needsPass: boolean; completed: boolean }> {
        await markChangedElsewhere(source.listDocuments())
        if (dirty.size > 0) return { needsPass: true, completed: false }
        if (halted()) return { needsPass: false, completed: false }
        // Answered with nothing behind: the folder matched the graph just now.
        if (!changesElsewhereUnchecked) lastSyncAt = now()
        return { needsPass: false, completed: true }
    }

    /** Run one announced pass. Resolves whether it ran to the end. */
    async function announcedPass(sweep: boolean, checkInPass: boolean): Promise<boolean> {
        const requested = sweep && requestPending
        pass = { kind: sweep ? 'full' : 'targeted', requested, progress: { phase: 'scanning', done: 0, total: 0 } }
        announce()
        if (await runSync(sweep, checkInPass)) {
            lastSyncAt = now()
            retries = 0
            if (requested) requestPending = false
            return true
        }
        // Halted part way: what it did not get to is still to do.
        sweepPending = sweepPending || sweep
        checkPending = checkPending || checkInPass
        return false
    }

    /** After a failed pass: schedule its retry (true), or pause until the user or the connection is back. */
    function retryOrPause(failure: MirrorPause): boolean {
        if ((failure.kind === 'error' || failure.kind === 'offline') && retries < retryDelays.length) {
            const delay = retryDelays[retries++]
            retrying = failure
            // The retry is a full pass, which asks and re-arms the timed check itself; a check
            // armed before the failure would only start a pass in the middle of the backoff.
            disarmCatchUp()
            announce()
            schedule(delay)
            return true
        }
        retrying = undefined
        paused = failure
        running = false
        disarmCatchUp()
        return false
    }

    async function runPass(): Promise<void> {
        const sweep = sweepPending
        const check = sweep || checkPending
        sweepPending = false
        checkPending = false
        queued = false
        syncing = true
        let failure: MirrorPause | undefined
        /** Whether the pass ran to the end; a completed pass that asked re-arms the timed check. */
        let completed = false
        try {
            const askFirst = !sweep && check && dirty.size === 0 && dirtyConcepts.size === 0
            const asked = askFirst ? await askBeforePass() : { needsPass: true, completed: false }
            completed = asked.needsPass ? await announcedPass(sweep, check && !askFirst) : asked.completed
        } catch (error) {
            failure = classifyMirrorFailure(error)
            // The in-memory view of the folder is suspect after a failure; read it again.
            disk = undefined
            sweepPending = true
        } finally {
            syncing = false
            pass = undefined
        }
        if (failure && retryOrPause(failure)) return
        if (completed) retrying = undefined
        // Asked and done: the next question is due after the interval, or sooner when this one
        // went unanswered, so a device coming back online is not left unchecked for minutes.
        if (completed && check) armCatchUp(changesElsewhereUnchecked ? catchUpRetryMs : catchUpIntervalMs)
        announce()
        if (queued && !paused) schedule(debounceMs)
    }

    function stop(): void {
        running = false
        continuous = false
        retrying = undefined
        disarmCatchUp()
        if (timer) clearTimeout(timer)
        timer = undefined
        detach?.()
        detach = undefined
        announce()
    }

    return {
        start() {
            // A paused mirror is not started over the top of its pause: `resume` is the way back,
            // because a pause is a fact about the folder that starting again would not change.
            if (disposed || running || paused) return
            running = true
            continuous = true
            sweepPending = true
            requestPending = true
            listen()
            announce()
            void pump()
        },
        async sync() {
            if (disposed || paused) return
            running = true
            sweepPending = true
            requestPending = true
            listen()
            // "Now" means now: a pass already waiting on the debounce is folded into this one.
            if (timer) {
                clearTimeout(timer)
                timer = undefined
            }
            // A pass already under way may be a targeted one that will not sweep. Let it finish,
            // then run the full pass this call asked for, and resolve only once that has ended -
            // a "Mirror now" that resolved while the folder was still being written was a lie.
            if (syncing) {
                queued = true
                await inFlight
                // The pass that just ended saw `queued` and put a follow-up on the debounce. This
                // call IS that follow-up, run now rather than later, so that timer has no job.
                if (timer) {
                    clearTimeout(timer)
                    timer = undefined
                }
            }
            if (sweepPending) await pump()
        },
        stop,
        async unmark() {
            stop()
            // A pass that fails has already been caught and reported in runPass.
            await inFlight
            await removeMirrorMarker(adapter)
        },
        dispose() {
            disposed = true
            running = false
            continuous = false
            disarmCatchUp()
            if (timer) clearTimeout(timer)
            timer = undefined
            detach?.()
            detach = undefined
            statusListeners.clear()
        },
        status: snapshot,
        onStatus(listener) {
            statusListeners.add(listener)
            return () => statusListeners.delete(listener)
        },
        setExcludeProtected(exclude) {
            if (disposed || exclude === excludeProtected) return
            excludeProtected = exclude
            // Every name, stray and file in etherpk/ is reconsidered, as after a registry change.
            sweepPending = true
            if (!running || paused) return
            if (timer) {
                clearTimeout(timer)
                timer = undefined
            }
            void pump()
        },
        resume() {
            if (disposed) return
            paused = undefined
            retrying = undefined
            retries = 0
            disk = undefined
            running = true
            continuous = true
            sweepPending = true
            requestPending = true
            listen()
            announce()
            void pump()
        },
    }
}
