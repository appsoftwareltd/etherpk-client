/**
 * ServerDocumentStore (plan Phase 3 Task 6): the DocumentStore seam over the E2EE sync
 * engine. Mirrors FilesystemDocumentStore's surface so every workspace consumer (tree,
 * backlink index, journal, DocumentView) is unchanged — but text lives in a Yjs Y.Text
 * per document, and identity/title/date live ONLY in the encrypted graph-root registry
 * (ADR 0024), never on the server as plaintext.
 */
import * as Y from 'yjs'
import type { Awareness } from 'y-protocols/awareness'
import { dayIsNotAPageName, isJournalConcept } from '#lib/document/journal-concept.js'
import { lineFeedChanges } from '#lib/document/line-endings.js'
import { normaliseAliases, withFrontmatterIdentity } from '#lib/document/frontmatter/identity.js'
import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'
import { frontmatterSpan } from '#lib/storage/fs/frontmatter-span.js'
import { conceptKey } from '#lib/storage/fs/identity.js'
import type { DocumentEntry } from '#lib/storage/fs/scan.js'
import {
    type ChangeOrigin,
    DocumentNotCaughtUpError,
    DocumentNotFoundError,
    DocumentReleasedError,
    DocumentSyncDegradedError,
    DocumentUnconfirmedError,
    type EditorDocument,
    type HoldCurrentOptions,
    type SpliceOutcome,
    type TextChange,
} from '#lib/document/types.js'
import { includeFactsOf } from '#lib/document/publish/publication.js'
import { reachedWithin } from '#lib/reached-within.js'
import { propertiesOf } from '#lib/document/properties.js'
import { isTemplate } from '#lib/document/templates/template-page.js'
import type { IndexDocSnapshot } from '#lib/storage/fs/filesystem-store.js'
import type {
    IndexChangeCheckpoint,
    IndexSnapshotOptions,
    StoreChangeListener,
} from '#lib/document/backlinks/live-index.js'
import { createBreather } from '#lib/activity/breathe.js'
import type { GraphSync, RegistryEntry } from '#lib/sync/graph-sync.js'
import type { VersionReason } from '@appsoftwareltd/etherpk-shared'
import type { VersionSnapshot } from '#lib/sync/version-history/version-recorder.js'
import { CACHE_SEED, REMOTE, SUPPRESSED, contentBlocked } from '#lib/sync/doc-sync.js'
import { type TextSplice, countWikilinkTargets, wikilinkScopeSplices } from '#lib/document/wikilink/rename.js'
import { documentProtection } from '#lib/document/protection/cipher-fence.js'
import { containsCipherFence } from '#lib/document/protection/fence-info.js'
import { mergeDocuments } from '../merge'
import { mergedText } from './duplicate-names'
import { aliasesAfterRename, planRename, refuseProtectedMerges } from '../rename-plan'
import {
    type AliasRewrite,
    type RenameOptions,
    type RenamePlan,
    type RenameResult,
    RenameUnconfirmedError,
    landedName,
    mergeCount,
    renameSteps,
} from '../rename'

export interface ServerDocumentStoreOptions {
    /** Bounded wait (ms) for an initial relay connection in scan(). */
    readyTimeoutMs?: number
    /**
     * A document deleted elsewhere was brought back by a local edit (ADR 0039 §4). The
     * workspace tells the editor, because a document silently returning is inexplicable to
     * whoever deleted it.
     */
    onResurrected?: (concept: string) => void
    /**
     * Make a [[Document Version]] of a document before an operation changes it (ADR 0184). Called
     * synchronously, just before the write, so the version holds the text as it was. `snapshot` is
     * given where the store had to read the text first; otherwise the callee reads it now.
     */
    recordVersion?: (docId: string, reason: VersionReason, snapshot?: VersionSnapshot) => void
}

/**
 * One document's identity keyed by the id that survives a rename. The [[Local Mirror]] needs the
 * id rather than the concept: a concurrent creation race can leave two registry entries with the
 * same title or date, and a concept alone can neither tell them apart nor keep their files stable.
 */
export interface DocumentIdentity {
    docId: string
    kind: RegistryEntry['kind']
    concept: string
    aliases: string[]
}

/**
 * What a [[Merge]] of a [[Duplicate Name]] did (ADR 0157):
 * - `merged`: one document is left, holding every text.
 * - `gone`: a document was deleted, or renamed, since the person read it. Nothing was written.
 * - `offline`: nothing was written. A Merge deletes only what the relay has confirmed.
 * - `unconfirmed`: a document could not be brought current. Nothing was written.
 * - `protected`: one is a [[Protected Document]], which never merges. Nothing was written.
 * - `changed`: a text changed since the person read it. Nothing was written.
 * - `not-acknowledged`: the text was added to the first document, and the relay has not
 *   confirmed it yet. Nothing was deleted. Merging again adds nothing twice.
 * - `changed-after-append`: the text was added and confirmed, but another document changed
 *   while that happened, so it was kept.
 */
export type MergeDuplicatesOutcome =
    | 'merged'
    | 'gone'
    | 'offline'
    | 'unconfirmed'
    | 'protected'
    | 'changed'
    | 'not-acknowledged'
    | 'changed-after-append'

export interface CreateJournalOptions {
    /**
     * The [[Journal Template]] that `body` starts with. It is seeded as one identical CRDT write,
     * so two devices that start the day with the same template hold one copy of it (ADR 0157).
     */
    template?: string
}

/** A document's full text, and whether it can be trusted as the document's settled content. */
export interface DocumentText {
    text: string
    /**
     * False when the text may not be the document's real content - its history has not arrived,
     * its key is missing, or its ciphertext will not open. A consumer that writes somewhere
     * durable must skip it rather than record an empty document.
     */
    settled: boolean
}

/** What {@link ServerDocumentStore.restoreVersion} did. */
export type RestoreVersionOutcome =
    | { kind: 'restored'; concept: string }
    | { kind: 'name-taken'; name: string }
    | { kind: 'unconfirmed' }

/** Structural mirror of FilesystemDocumentStore (documented in document/types.ts). */
export interface ServerDocumentStore {
    open(target: string): EditorDocument
    /**
     * Resolves when a document has seeded from the Local Cache and, for a cold empty seed,
     * applied its first relay page. This is enough to present content; full historical
     * reconciliation continues independently to its terminal page.
     */
    whenReady(target: string): Promise<void>
    /**
     * Resolves once the document has caught up with the relay, within the ready bound, and keeps
     * its engine until the returned function is called: what a write from outside an editor reads
     * through (`DocumentStore.holdCurrent`).
     */
    holdCurrent(target: string, options?: HoldCurrentOptions): Promise<() => void>
    /** The collab buffer for a target — DocumentView mounts y-codemirror over it. */
    getYText(target: string): Y.Text | undefined
    /** The per-doc presence handle for a target — remote cursors (ADR 0024). */
    getAwareness(target: string): Awareness | undefined
    /** Retain relay content and presence while a real view consumes this document. */
    retainDocument(target: string): () => void
    /**
     * Hear other devices' edits to these documents while the returned function is not called, as
     * `onChange` events, without showing them (`GraphSync.watchDocs`). Names without a document are
     * passed over.
     */
    watchDocuments(targets: readonly string[]): () => void
    scan(): Promise<void>
    listDocuments(): DocumentEntry[]
    /** Every document's identity, keyed by document id ({@link DocumentIdentity}). */
    listIdentities(): DocumentIdentity[]
    /**
     * The id of the document a name opens now, or undefined. A plain read: unlike `open` and
     * `getYText` it creates no engine and writes nothing, so a view can ask it on every registry
     * change to learn whether its name has moved to another document (ADR 0157).
     */
    documentIdOf(target: string): string | undefined
    /**
     * Full materialized text for documents nobody has open, in bounded batches seeded from the
     * [[Local Cache]] and retired again - never through {@link open}, which starts a live editing
     * engine per document and keeps it for the session.
     *
     * A cached row is believed only when the relay's watermark says it is current (one bounded
     * metadata request per 512 documents): a document edited elsewhere while this tab was not
     * showing it, and so not subscribed to it, gets a bounded relay catch-up first. An empty
     * seed is a cache miss as often as it is an empty document, and gets the same catch-up
     * before its emptiness is believed. Whatever is still unconfirmed comes back with
     * `settled: false`; offline, the cache is believed as it stands.
     */
    readTexts(
        docIds: readonly string[],
        options?: { timeoutMs?: number; onProgress?: (done: number, total: number) => void },
    ): Promise<Map<string, DocumentText>>
    /**
     * Which of these documents the relay holds changes for that this device's Local Cache does
     * not: edits made elsewhere (another device, a collaborator, the Headless Client) to
     * documents this tab is not showing, and so not subscribed to. One bounded metadata request
     * per 512 documents, and no engine is created. Null when the relay cannot be asked right
     * now - offline, or no answer in `timeoutMs` - which means "unknown", never "none".
     */
    docsBehind(docIds: readonly string[], timeoutMs?: number): Promise<string[] | null>
    /**
     * Resolves true once the encrypted registry has been confirmed against the server this
     * session. Anything that deletes on the strength of "not in the registry" has to wait for
     * this: offline, the registry can be a partial cached one.
     */
    confirmRegistry(timeoutMs?: number): Promise<boolean>
    onDocumentsChanged(listener: () => void): () => void
    onDocumentRemoved(listener: (target: string) => void): () => void
    /**
     * A document renamed somewhere other than this tab (another device or tab, the Headless
     * Client), by its old and new names. Its old name is not reported removed. A rename made here
     * is followed where it is made, so it is not reported.
     */
    onDocumentRenamed(listener: (from: string, to: string) => void): () => void
    /**
     * Every rename from elsewhere this store has seen, one per document with its first and latest
     * name, including those that arrived before anything listened: the renames made while this
     * device was away reach it as `scan()` catches the root up.
     */
    renamesObserved(): { from: string; to: string }[]
    onChange(listener: StoreChangeListener): () => void
    snapshotForIndex(): Promise<IndexDocSnapshot[]>
    streamForIndex(options?: IndexSnapshotOptions): Promise<{
        total: number
        batches: AsyncIterable<readonly IndexDocSnapshot[]>
    }>
    /** Start bounded relay catch-up for every indexed document after a warm reopen. */
    catchUpPersistedIndex(): Promise<void>
    /** Durable Local Cache boundaries not yet represented by a committed index operation. */
    pendingIndexChanges(): Promise<IndexChangeCheckpoint>
    /**
     * One document's index snapshot, for a listener that knows which one changed. Waits for the
     * document's Local Cache row when no engine has read it yet.
     */
    snapshotDocument(concept: string): Promise<IndexDocSnapshot | null>
    reconcile(): Promise<void>
    resolveConflict(target: string, choice: 'keep-mine' | 'take-disk'): Promise<void>
    /**
     * Create the [[Journal Entry]] for `date` (a `YYYY-MM-DD` day), seeded with `body`.
     * The day is the identity here too - it is the registry entry, not a title (ADR 0056).
     */
    createJournal(date: string, body?: string, options?: CreateJournalOptions): Promise<string>
    /** `body` seeds the new document's content, so a promoting [[Draft]] needs no second write (ADR 0050). */
    createPage(title: string, body?: string): Promise<string>
    /** What a rename would do, before anything is written (ADR 0038 §1) — the dialog's preview. */
    planRename(from: string, to: string, referencingDocuments?: number): Promise<RenamePlan>
    /** Apply a rename: the document, its scoped concepts, and any merges (ADR 0037, 0038). */
    renamePage(from: string, to: string, options: RenameOptions): Promise<RenameResult>
    /**
     * Delete a document (ADR 0039). A [[Document Version]] of it is made first (ADR 0184), from
     * which any Member can restore it for the retention period.
     */
    deleteDocument(concept: string): Promise<void>
    /**
     * A document's text and identity as they stand now, for a [[Document Version]] (ADR 0184).
     * Null when it has no registry entry or has not loaded yet: a version of an empty seed would
     * record a document as empty.
     */
    versionSnapshot(docId: string): VersionSnapshot | null
    /**
     * Set a document to a [[Document Version]]'s text (ADR 0184), as one edit every device receives.
     *
     * A live document keeps its current name and aliases, and a version of what it held is made
     * first. A [[Deleted Document]] comes back under the same id with the version's identity, or as
     * a page called `options.name`; when another document has taken a name it needs, nothing is
     * written and the answer is `name-taken`. `unconfirmed`: the document could not be brought
     * current in time, so nothing was written.
     */
    restoreVersion(docId: string, version: VersionSnapshot, options?: { name?: string; timeoutMs?: number }): Promise<RestoreVersionOutcome>
    /**
     * Drop deleted content from a document's Local Cache row. After protecting a document the
     * row otherwise keeps the pre-protection body for the document's lifetime, readable from
     * the profile directory with no key. The live document collects on its own (the write
     * runs under an untracked origin); the row is what has to be told.
     */
    compactDocument(target: string): Promise<void>
    /**
     * Upload a consolidated encrypted [[Snapshot]] of a document to the relay now, instead of
     * waiting for the idle trigger, and read it back to verify it (ADR 0025, amended). Nothing
     * in the app calls this on a timer; it is the manual and e2e handle on compaction.
     */
    uploadSnapshot(target: string): Promise<void>
    /**
     * Set a document's aliases (ADR 0061): the registry entry, then the block, which is added when
     * the document has aliases and none (amended 2026-10-03). Normalised: trimmed, unique, never
     * the document's own name.
     */
    setAliases(target: string, aliases: readonly string[]): Promise<void>
    /**
     * Write `splices` into a document only if it holds exactly `expected`, the text a
     * [[Formatting Scan]] read (ADR 0109). The splices are in `expected`'s offsets and go in one
     * store-origin transaction, applied from the last back, which no undo manager tracks and every
     * device receives. Keyed by docId, so a document renamed since the scan is still the one
     * fixed. `timeoutMs` bounds the wait to bring a document current (default 15 s).
     */
    spliceIfUnchanged(docId: string, expected: string, splices: readonly TextSplice[], options?: { timeoutMs?: number }): Promise<SpliceOutcome>
    /**
     * Merge the documents of a [[Duplicate Name]] into the first of `docIds` (ADR 0157). Each must
     * still answer to one name and hold exactly its text in `expected`, as the person read it. The
     * others' text is appended to the first ({@link mergedText}) and their aliases join its own.
     * Only once the relay has acknowledged the addition is each other document deleted, and only
     * while its text is still what was added. `timeoutMs` bounds each wait (default 15 s).
     */
    mergeDuplicates(
        docIds: readonly string[],
        expected: ReadonlyMap<string, string>,
        options?: { timeoutMs?: number },
    ): Promise<MergeDuplicatesOutcome>
    dispose(): Promise<void>
}

function conceptOf(entry: RegistryEntry): string {
    return entry.kind === 'journal' ? (entry.date ?? '') : (entry.title ?? '')
}

/** A registry entry as a version records it. */
export function versionIdentityOf(entry: RegistryEntry): VersionSnapshot['identity'] {
    return {
        kind: entry.kind,
        ...(entry.title !== undefined ? { title: entry.title } : {}),
        ...(entry.date !== undefined ? { date: entry.date } : {}),
        aliases: Array.isArray(entry.aliases) ? [...entry.aliases] : [],
    }
}


export function createServerDocumentStore(
    graph: GraphSync,
    options: ServerDocumentStoreOptions,
): ServerDocumentStore {
    /** The store's options, by a name that a rename's own `options` parameter does not hide. */
    const storeOptions = options
    const registry = graph.registry()
    /** Engines created between yields while snapshotting — small enough to keep frames free. */
    const ENGINE_BATCH = 100
    /** Longest a cold-empty document holds its loading state waiting for first catchup. */
    const COLD_CONTENT_TIMEOUT_MS = 15000
    /**
     * Longest a create waits, while connected, for the registry (and a journal's own document) to
     * catch up before it checks the name again (ADR 0157). Long enough for a reconnect's first
     * pages, short enough that a slow relay does not hold up a person who is typing.
     */
    const CREATE_CONFIRM_MS = 5000
    /** How long a delete waits to read a document nobody has open, for its version (ADR 0184). */
    const DELETE_VERSION_READ_MS = 5000
    const breathe = createBreather()

    const changeListeners = new Set<StoreChangeListener>()
    const docsChangedListeners = new Set<() => void>()
    const removedListeners = new Set<(target: string) => void>()
    const renamedListeners = new Set<(from: string, to: string) => void>()
    /** docId to the name it had when first seen renamed from elsewhere, and its latest name. */
    const renamesFromElsewhere = new Map<string, { from: string; to: string }>()
    const resurrectionClaims = new Map<string, RegistryEntry>()
    /**
     * Journal entries this device started before its registry had caught up (ADR 0157). A derived
     * id can already be a registry key that another device set and then deleted while this one was
     * away. Two concurrent sets of one Y.Map key keep one of them, and when the kept one is the
     * deleted one, this device's entry goes too: its text would be in the document but no name
     * would reach it. A claim sets the entry again when that happens, until the registry has
     * caught up once with this device connected, after which a delete is someone's decision.
     */
    const creationClaims = new Map<string, RegistryEntry>()
    const stopClaimWatches = new Set<() => void>()
    let disposed = false
    /** Whether the encrypted registry has been read to its terminal relay page this session. */
    let registryConfirmed = false

    /**
     * Bring documents to text this device can trust and KEEP their engines live until
     * `release()`, for a caller that is about to write through them. `readTexts` retires each
     * batch as it reads it, which is right for a copy and wrong for a rename: an engine created
     * again afterwards seeds from the cache asynchronously and reads as empty in between, which
     * is exactly how a rewrite came to skip every document nobody had open.
     *
     * The rule is `readTexts`'s: a cached row is believed when the relay's watermark says it is
     * current; a row the relay has moved past, and an empty seed (a cache miss as often as an
     * empty document), wait for a bounded catch-up. Offline there is no relay to ask, so the
     * cache is believed as it stands and only an empty seed is unconfirmed. Whatever could not
     * be confirmed is named, and the caller decides - a rename refuses on any.
     */
    async function materialise(docIds: readonly string[], timeoutMs: number): Promise<{ unconfirmed: string[]; release(): void }> {
        const unique = [...new Set(docIds)]
        // Each readyDocs takes one hold per document the moment it is called, whether or not its
        // reads succeed (graph-sync.ts), so release exactly the batches asked for: one never asked
        // for would free an engine that another walk still holds.
        const held: string[] = []
        const release = () => graph.retireDocs(held)
        try {
            for (let start = 0; start < unique.length; start += ENGINE_BATCH) {
                const batch = unique.slice(start, start + ENGINE_BATCH)
                held.push(...batch)
                await graph.readyDocs(batch)
            }
            const connected = graph.isConnected()
            const behind = new Set(connected ? await graph.docsNeedingCatchup(unique) : [])
            const unconfirmed: string[] = []
            const waits: Promise<void>[] = []
            for (const docId of unique) {
                const engine = graph.docSync(docId)
                const empty = engine.doc.getText('content').length === 0
                if (contentBlocked(engine.health())) {
                    unconfirmed.push(docId)
                    continue
                }
                if (!behind.has(docId) && !empty) continue
                if (!connected) {
                    // Behind is unknowable offline; an empty seed is the one case that stays unproven.
                    unconfirmed.push(docId)
                    continue
                }
                waits.push(
                    reachedWithin(graph.caughtUpDoc(docId), timeoutMs).then((reached) => {
                        if (!reached || contentBlocked(graph.docSync(docId).health())) unconfirmed.push(docId)
                    }),
                )
            }
            await Promise.all(waits)
            return { unconfirmed, release }
        } catch (error) {
            release()
            throw error
        }
    }

    interface RegistryIdentity {
        kind: RegistryEntry['kind']
        concept: string
        aliases: string[]
    }

    function currentRegistryIdentities(): Map<string, RegistryIdentity> {
        const out = new Map<string, RegistryIdentity>()
        registry.forEach((entry, docId) => {
            out.set(docId, {
                kind: entry.kind,
                concept: conceptOf(entry),
                // Alias order has no meaning in lookup or in the derived index. Normalising
                // here prevents a CRDT replay with reordered aliases from becoming an
                // unnamed full-index replacement.
                aliases: [...(entry.aliases ?? [])].sort((left, right) =>
                    left.localeCompare(right),
                ),
            })
        })
        return out
    }

    function sameIdentity(
        before: RegistryIdentity | undefined,
        after: RegistryIdentity | undefined,
    ): boolean {
        if (!before || !after) return before === after
        return (
            before.kind === after.kind &&
            before.concept === after.concept &&
            before.aliases.length === after.aliases.length &&
            before.aliases.every((alias, index) => alias === after.aliases[index])
        )
    }

    // key → concept, so a removal can report the CONCEPT (what a View is keyed by), not the
    // lower-cased key. The filesystem store reports the concept; consumers should not have to
    // know which backend they are talking to.
    let known = currentConcepts()
    let docIdsByConcept = currentDocIds()
    let knownRegistry = currentRegistryIdentities()

    function currentConcepts(): Map<string, string> {
        const out = new Map<string, string>()
        registry.forEach((entry) => {
            const concept = conceptOf(entry)
            out.set(conceptKey(concept), concept)
        })
        return out
    }

    /**
     * Every name a document answers to, to its docId. A page's own name outranks another page's
     * alias of the same name, whatever order the registry lists them in, as the index resolves it.
     *
     * A name that more than one document answers to (a [[Duplicate Name]], ADR 0157) keeps the
     * document it opened before, while that document still answers to it. The registry lists a key
     * that arrived by sync last, so without this a duplicate arriving would move every open tab
     * and link of the name onto the other device's document, and two devices would each open the
     * other's. A name moves only when its document leaves it: deleted, merged or renamed away.
     */
    function currentDocIds(previous?: ReadonlyMap<string, string>): Map<string, string> {
        const out = new Map<string, string>()
        registry.forEach((entry, docId) => {
            const key = conceptKey(conceptOf(entry))
            const held = out.get(key)
            if (held !== undefined && previous?.get(key) === held) return
            out.set(key, docId)
        })
        registry.forEach((entry, docId) => {
            for (const alias of entry.aliases ?? []) {
                const key = conceptKey(alias)
                if (!out.has(key)) out.set(key, docId)
            }
        })
        return out
    }

    // Registry membership → onDocumentsChanged (+ removals). A pure addition names the
    // exact concept so the index can ingest one document. Deletes, renames and mixed
    // transactions still require a replacement because they can remove several identities.
    const unobserveRegistry = (() => {
        const handler = (event: Y.YMapEvent<RegistryEntry>) => {
            const nextRegistry = currentRegistryIdentities()
            const changedDocIds = [...new Set([...knownRegistry.keys(), ...nextRegistry.keys()])]
                .filter((docId) => !sameIdentity(knownRegistry.get(docId), nextRegistry.get(docId)))
            // Yjs can replay a different CRDT struct which resolves to the same JSON value.
            // On graph reopen that is restored state, not a rename or membership change.
            // Emitting an unnamed index change here made every new tab walk the full graph.
            if (changedDocIds.length === 0) return

            // The root reading its Local Cache row restores the registry the previous session
            // left. A persisted index already holds those documents, and the cache journal names
            // any it missed (`pendingIndexChanges`), so the restore is a new document set but not
            // a change to any document, just as a content row's cache read is not (graph-sync).
            const restored = event.transaction.origin === CACHE_SEED
            // A document that keeps its docId under a new name was renamed. One renamed here is
            // followed by the rename that made it; one renamed elsewhere is reported as a rename,
            // so what is keyed by its old name can follow, and its old name is not a removal.
            const fromElsewhere = !restored && !event.transaction.local
            const additions: string[] = []
            const renames: Array<{ docId: string; from: string; to: string }> = []
            let additionsOnly = true
            // Every name a changed entry had or has, by key: what the index re-reads.
            const named = new Map<string, string>()
            for (const docId of changedDocIds) {
                const before = knownRegistry.get(docId)
                const after = nextRegistry.get(docId)
                for (const entry of [before, after]) if (entry) named.set(conceptKey(entry.concept), entry.concept)
                if (fromElsewhere && before && after && before.concept !== after.concept) {
                    renames.push({ docId, from: before.concept, to: after.concept })
                }
                if (before || !after) {
                    additionsOnly = false
                    continue
                }
                additions.push(after.concept)
            }
            const renamedAway = new Set(renames.map((rename) => conceptKey(rename.from)))
            const next = currentConcepts()
            for (const [key, concept] of known) {
                if (!next.has(key) && !renamedAway.has(key)) removedListeners.forEach((l) => l(concept))
            }
            known = next
            docIdsByConcept = currentDocIds(docIdsByConcept)
            knownRegistry = nextRegistry
            docsChangedListeners.forEach((l) => l())
            if (!restored) {
                if (additionsOnly) {
                    for (const concept of additions) {
                        changeListeners.forEach((listener) => listener({ concept }))
                    }
                } else {
                    // Each document whose names changed, under every title it had or has: the index
                    // reads it again under its title now and drops a title gone, and names alone
                    // could not see two titles swap. Then unnamed, for a consumer that reconsiders
                    // every name on a registry change (the Local Mirror moves files by it).
                    for (const concept of named.values()) {
                        changeListeners.forEach((listener) => listener({ concept }))
                    }
                    changeListeners.forEach((listener) => listener())
                }
            }
            for (const { docId, from, to } of renames) {
                const first = renamesFromElsewhere.get(docId)?.from ?? from
                if (first === to) renamesFromElsewhere.delete(docId)
                else renamesFromElsewhere.set(docId, { from: first, to })
                renamedListeners.forEach((listener) => listener(from, to))
            }
            for (const [docId, change] of event.changes.keys) {
                if (change.action !== 'delete') continue
                const created = creationClaims.get(docId)
                if (created) {
                    queueMicrotask(() => {
                        if (registry.has(docId) || !creationClaims.has(docId)) return
                        // A delete made here, or one whose document has already been cleared, is
                        // a delete. A document that still holds this device's text is not.
                        const engine = graph.docSync(docId)
                        if (engine.lifecycle() === 'deleting' || engine.doc.getText('content').length === 0) {
                            creationClaims.delete(docId)
                            return
                        }
                        registry.set(docId, created)
                    })
                }
                const claimed = resurrectionClaims.get(docId)
                if (!claimed) continue
                queueMicrotask(() => {
                    if (registry.has(docId)) return
                    registry.set(docId, claimed)
                    resurrectionClaims.delete(docId)
                    options.onResurrected?.(conceptOf(claimed))
                })
            }
        }
        registry.observe(handler)
        return () => registry.unobserve(handler)
    })()

    // Document *content* changes (Y.Text edits, local or remote) are also onChange — this is
    // what keeps the derived index and the Local Mirror current on edits, not just on
    // add/remove. (The registry itself is one of these docs; its handler above still runs.)
    //
    // The changed document is NAMED. Discarding it here is what made one keystroke mean
    // "everything changed", and cost a full re-index of the graph (~3.9s at 2431 documents).
    // A listener that can act on one document should; one that cannot ignores the argument.
    const unobserveDocUpdates = graph.onDocUpdate((docId) => {
        // The root document contains registry and graph metadata. Its registry observer above
        // has better information, while metadata does not affect the document index at all.
        // Forwarding the root update as unnamed turned every page creation into a full rebuild.
        if (graph.docSync(docId).doc === graph.rootDoc) return
        const entry = entryFor(docId)
        // No registry entry: a person's private document for a PDF (`pdf/synced-pdf-state.ts`), or a
        // document whose entry has not arrived. Nothing can index either, and the registry observer
        // above reports the second once its entry lands. Reporting it unnamed would re-index the graph.
        if (!entry) return
        changeListeners.forEach((l) => l({ concept: conceptOf(entry) }))
    })

    /** Find the registry docId whose concept matches `target` (case-insensitive). */
    function docIdFor(target: string): string | undefined {
        return docIdsByConcept.get(conceptKey(target))
    }

    /**
     * What the [[Derived Index]] derives over: the body below any [[Frontmatter]], as a Filesystem
     * Backend hands it (ADR 0061). The block is opaque to the index everywhere, so a wikilink
     * written up there makes no backlink on either backend - and line numbers it records stay
     * body-relative, which is what the reveal offset expects.
     */
    function bodyForIndex(text: string): string {
        return parseFrontmatter(text).body
    }

    /**
     * One document's index snapshot. Aliases come from the registry, not the block (ADR 0061);
     * the include facts a publication page declares have no registry home, so they are read
     * from the block here, as the Filesystem Backend reads them.
     */
    function indexSnapshotFor(entry: RegistryEntry, text: string): IndexDocSnapshot {
        const concept = conceptOf(entry)
        const includes = entry.kind === 'page' ? includeFactsOf({ concept, kind: entry.kind, text, aliases: [] }) : []
        // Properties are read from the block like the include facts; title and aliases are not
        // among them, since the index takes those from the registry (ADR 0107).
        const frontmatter = parseFrontmatter(text).data
        const properties = propertiesOf(frontmatter)
        return {
            concept,
            kind: entry.kind,
            aliases: entry.aliases ?? [],
            text: bodyForIndex(text),
            ...(includes.length > 0 ? { includes } : {}),
            ...(properties.length > 0 ? { properties } : {}),
            ...(isTemplate(frontmatter, entry.kind) ? { template: true } : {}),
        }
    }

    /**
     * Bring a block the text carries in line with the registry (ADR 0061). Part of the action that
     * changed the registry - a rename, an alias change - and never a reaction to one arriving: if
     * every member's device rewrote the block on seeing the registry move, the CRDT would merge N
     * identical concurrent edits into duplicated text. A journal's title is its date, so only its
     * aliases are mirrored.
     *
     * A document with aliases and no block is given one (amended 2026-10-03): an alias is never
     * invisible, so a page that answers to another name says so in its text. Without aliases a
     * document without a block keeps none. The caller has brought the text current first, or the
     * block would be written above a block still on its way.
     */
    /** What a restore writes to: the live document as it is, or a deleted one's returning entry. */
    function restoreTarget(docId: string, identity: VersionSnapshot['identity'], name?: string): { live: boolean; entry: RegistryEntry } | { taken: string } {
        const live = registry.get(docId)
        if (live) return { live: true, entry: live }
        const returning = returningEntry(docId, identity, name)
        return 'taken' in returning ? returning : { live: false, entry: returning.entry }
    }

    /**
     * Whether the document can be restored now: brought current, and, for a deleted one, known
     * here to be deleted. A deleted document's text is empty, which the relay confirms only online.
     */
    async function readyToRestore(docId: string, live: boolean, unconfirmed: boolean, timeoutMs: number): Promise<boolean> {
        if (unconfirmed && (live || !graph.isConnected())) return false
        return live || untilDeleted(docId, timeoutMs)
    }

    /** Write a restore and answer the document's name: a live one is versioned first, a deleted one named again. */
    function writeRestore(docId: string, target: { live: boolean; entry: RegistryEntry }, text: string): string {
        if (target.live) storeOptions.recordVersion?.(docId, 'before_restore')
        else registry.set(docId, target.entry)
        replaceWholeText(docId, text)
        // The version's block may name the document as it was. The registry is the document's
        // identity, so the block is written to match it rather than read as a proposal to rename
        // it back (ADR 0061).
        writeBackIdentity(docId)
        return conceptOf(registry.get(docId) ?? target.entry)
    }

    /** One version of each document an operation is about to change (ADR 0184). */
    function versionEach(docIds: readonly string[], reason: VersionReason): void {
        for (const docId of docIds) storeOptions.recordVersion?.(docId, reason)
    }

    /**
     * The registry entry a [[Deleted Document]] comes back under (ADR 0184): its version's identity,
     * or a page called `name`. Answers the name another document now holds instead, when it is
     * taken. An alias another document answers to is left off: the document is reachable by its name.
     */
    function returningEntry(docId: string, identity: VersionSnapshot['identity'], name?: string): { entry: RegistryEntry } | { taken: string } {
        const entry: RegistryEntry = name !== undefined ? { kind: 'page', title: name.trim() } : { kind: identity.kind }
        if (name === undefined && identity.title !== undefined) entry.title = identity.title
        if (name === undefined && identity.date !== undefined) entry.date = identity.date
        const concept = conceptOf(entry)
        const holder = docIdFor(concept)
        if (holder && holder !== docId) return { taken: concept }
        if (name !== undefined) return { entry }
        const free = identity.aliases.filter((alias) => [undefined, docId].includes(docIdFor(alias)))
        const aliases = normaliseAliases(free, concept)
        return { entry: aliases.length > 0 ? { ...entry, aliases } : entry }
    }

    /**
     * Wait until this device knows a document is deleted, asking the relay again, up to
     * `timeoutMs`. A restored document's text goes to the relay as its next generation (ADR 0043),
     * which this device sends only once it knows of the delete: an engine that caught up before
     * another device deleted the document still believes it active, and its write would be refused
     * as stale and dropped. A delete made here moments ago is still on its way to the relay.
     */
    async function untilDeleted(docId: string, timeoutMs: number): Promise<boolean> {
        const engine = graph.docSync(docId)
        const deadline = Date.now() + timeoutMs
        while (engine.lifecycle() !== 'deleted' && Date.now() < deadline) {
            if (engine.lifecycle() !== 'deleting') engine.resync()
            await reachedWithin(engine.caughtUp(), Math.max(0, deadline - Date.now()))
            if (engine.lifecycle() !== 'deleted') await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return engine.lifecycle() === 'deleted'
    }

    /**
     * Set a document's whole text in one transaction under the store's origin, which no undo
     * manager tracks: a restore is undone by restoring the version made before it.
     */
    function replaceWholeText(docId: string, text: string): void {
        const ytext = graph.docSync(docId).doc.getText('content')
        ytext.doc!.transact(() => {
            if (ytext.length > 0) ytext.delete(0, ytext.length)
            ytext.insert(0, text)
        }, STORE)
    }

    function writeBackIdentity(docId: string): void {
        const entry = registry.get(docId)
        if (!entry) return
        const ytext = graph.docSync(docId).doc.getText('content')
        const text = ytext.toString()
        const aliases = entry.aliases ?? []
        const next = withFrontmatterIdentity(
            text,
            { ...(entry.kind === 'page' ? { title: conceptOf(entry) } : {}), aliases },
            { addBlock: aliases.length > 0 },
        )
        replaceBlock(ytext, text, next)
    }

    /**
     * Write `next`'s block over `text`'s. Only the block is replaced: the body is verbatim in
     * `next`, and a whole-document rewrite would be a whole-document edit for every other member
     * to receive.
     */
    function replaceBlock(ytext: Y.Text, text: string, next: string): void {
        if (next === text) return
        const before = frontmatterSpan(text)?.end ?? 0
        const after = frontmatterSpan(next)?.end ?? 0
        ytext.doc!.transact(() => {
            if (before > 0) ytext.delete(0, before)
            ytext.insert(0, next.slice(0, after))
        }, STORE)
    }

    function entryFor(docId: string): RegistryEntry | undefined {
        return registry.get(docId)
    }

    /**
     * An edit outranks a delete (ADR 0039 §4), watched on the Y.Text rather than on
     * `applyChange`.
     *
     * On this backend the editor binds the Y.Text **directly** (yCollab), so `applyChange` is
     * never called for a Server-backed document - the resurrection check living only there
     * made the rule unreachable in the app while passing its unit tests. Reading the local
     * edit off the CRDT catches every way a document can be typed into.
     *
     * `registry` lives in the ROOT document and the Y.Text in the document's own, so writing
     * one from the other's observer is not re-entrant.
     */
    const resurrectors = new Map<string, () => void>()

    /**
     * The origin the store stamps on its OWN structural writes, so they are never mistaken for
     * a user's edit. Without it the deleter resurrected its own delete: `deleteDocument` drops
     * the registry entry and then clears the Y.Text, and that clear is a local content change
     * to a document with no entry - which is precisely the shape of a resurrection.
     */
    const STORE = Symbol('etherpk-store-write')

    function watchForResurrection(docId: string, openedAs: RegistryEntry | undefined): void {
        if (!openedAs || resurrectors.has(docId)) return
        const ytext = graph.docSync(docId).doc.getText('content')
        const handler = (_e: Y.YTextEvent, tx: Y.Transaction) => {
            if (tx.origin === REMOTE) return // someone else's edit asserts nothing on our behalf
            if (tx.origin === STORE) return // our own delete/merge, not a user asserting anything
            if (tx.origin === SUPPRESSED) return // ordered lifecycle clear, not an edit
            const lifecycle = graph.docSync(docId).lifecycle()
            if (lifecycle === 'deleted' || lifecycle === 'resurrecting') {
                resurrectionClaims.set(docId, openedAs)
            }
            if (registry.has(docId)) return
            registry.set(docId, openedAs)
            resurrectionClaims.delete(docId)
            options.onResurrected?.(conceptOf(openedAs))
        }
        ytext.observe(handler)
        resurrectors.set(docId, () => ytext.unobserve(handler))
    }

    return {
        open(target: string): EditorDocument {
            const docId = docIdFor(target)
            if (!docId) throw new DocumentNotFoundError(target)
            const ytext = graph.docSync(docId).doc.getText('content')
            // The entry as it was when opened, so a resurrection restores THIS document -
            // a journal comes back a journal, keeping its aliases - rather than a bare page.
            const openedAs = registry.get(docId)
            watchForResurrection(docId, openedAs)
            return {
                id: target,
                getText: () => ytext.toString(),
                applyChange(change: TextChange, origin: ChangeOrigin = 'editor') {
                    // The engine this handle was opened on has been retired: its document is no
                    // longer sent anywhere or saved, so the change would be lost without a word.
                    if (ytext.doc!.isDestroyed) throw new DocumentReleasedError(target)
                    // An edit outranks a delete (ADR 0039 §4): if the entry has gone while
                    // this document was open, typing in it asserts that it should exist.
                    if (openedAs && !registry.has(docId)) {
                        registry.set(docId, openedAs)
                        resurrectionClaims.delete(docId)
                        options.onResurrected?.(conceptOf(openedAs))
                    }
                    // Local edit → mutate the Y.Text (NOT REMOTE) so the engine sees it as
                    // local and syncs it. Never notifies our subscribers. An EXTERNAL write -
                    // protecting the document is one - goes under the store's own origin, which
                    // the collaborative editor's undo manager does not track: under the default
                    // origin it would pin the deleted plaintext against garbage collection, and
                    // every state this document is ever serialised to would carry the body it
                    // was protected to hide.
                    ytext.doc!.transact(
                        () => {
                            if (change.to > change.from) ytext.delete(change.from, change.to - change.from)
                            if (change.insert) ytext.insert(change.from, change.insert)
                        },
                        origin === 'external' ? STORE : undefined,
                    )
                },
                subscribe(listener: (text: string) => void) {
                    // External/remote edits only: fire on REMOTE-origin changes.
                    const handler = (_e: Y.YTextEvent, tx: Y.Transaction) => {
                        if (tx.origin === REMOTE) listener(ytext.toString())
                    }
                    ytext.observe(handler)
                    return () => ytext.unobserve(handler)
                },
            }
        },
        getYText(target: string): Y.Text | undefined {
            const docId = docIdFor(target)
            if (!docId) return undefined
            const ytext = graph.docSync(docId).doc.getText('content')
            // The editor binds to this Y.Text and CodeMirror holds line feeds only, so a `\r` here
            // would put every edit, and every remote edit shown, one character off per line ending
            // above it (ADR 0112). A synced document has no buffer of its own: the shared text is
            // the buffer, so it is given line feeds before the binding, in one store-origin
            // transaction that no undo manager tracks. Only a document holding a `\r` is written.
            const changes = lineFeedChanges(ytext.toString())
            if (changes.length > 0) {
                ytext.doc!.transact(() => {
                    for (let i = changes.length - 1; i >= 0; i--) {
                        const change = changes[i]
                        ytext.delete(change.from, change.to - change.from)
                        if (change.insert) ytext.insert(change.from, change.insert)
                    }
                }, STORE)
            }
            return ytext
        },
        async whenReady(target: string): Promise<void> {
            const docId = docIdFor(target)
            if (!docId) return
            await graph.whenReady(docId)
            // A cold cache seeds EMPTY — a miss, not content — while the real text is
            // still in flight over the wire. Resolving here dropped the loading overlay
            // onto 4.5s of blank editor (measured live, 2400-doc cold open). Hold until
            // the first catch-up page has applied; capped so an offline or silent server
            // leaves an editable empty document rather than an eternal spinner.
            if (graph.docSync(docId).doc.getText('content').length === 0 && graph.isConnected()) {
                await Promise.race([
                    graph.firstCatchupPageDoc(docId),
                    new Promise((resolve) => setTimeout(resolve, COLD_CONTENT_TIMEOUT_MS)),
                ])
                if (graph.docSync(docId).doc.getText('content').length === 0) {
                    // Caught up (or timed out) and STILL empty: either a genuinely empty
                    // document, or its history never arrived / never decrypted — the
                    // doc-sync skip counter warning says which. Name it either way.
                    console.warn(`[sync] "${target}" has no content after catchup — empty doc, or its history was skipped`)
                }
            }
            const health = graph.docSync(docId).health()
            // Only states that genuinely block content fail the open. A sequence gap or a
            // stale generation is a routine self-healing moment. The engine has already
            // requested catch-up when it sets them, and surfacing it as "opened without
            // its cached content" put a false failure banner on every open document while
            // busy peers kept the relay head moving (live, 2026-07-30).
            if (health === 'key-unavailable' || health === 'ciphertext-corrupt') {
                throw new DocumentSyncDegradedError(target, health)
            }
        },
        async holdCurrent(target: string, holdOptions: HoldCurrentOptions = {}): Promise<() => void> {
            const docId = docIdFor(target)
            if (!docId) return () => {}
            // Held from before the catch-up until the caller's write is made. Unheld, an engine
            // marked to retire (a watch let go, a walk over the cache) is destroyed the moment its
            // catch-up ends, and the reader opens a new engine whose cache seed has not landed: it
            // reads an empty document and refuses the write.
            const release = graph.holdDoc(docId)
            const bound = Math.max(0, options.readyTimeoutMs ?? 2000)
            try {
                if (holdOptions.requireCaughtUp) {
                    // The catch-up first, so a cold document is refused within the bound rather than
                    // after `whenReady`'s longer wait for its first page. `catchUpDoc` resolves at once
                    // while the relay is not connected, which is no catch-up: connected before and after.
                    await graph.whenReady(docId)
                    const reached = graph.isConnected() && (await reachedWithin(graph.catchUpDoc(docId), bound)) && graph.isConnected()
                    if (!reached) throw new DocumentNotCaughtUpError(target)
                    await this.whenReady(target)
                    return release
                }
                await this.whenReady(target)
                // A retained document is subscribed and hears every edit as it is made. Any other
                // engine heard the relay only up to its last catch-up, so it is asked again; a write
                // made on a copy that old would rewrite the line as it was then. Bounded, so a slow
                // or silent relay delays the write rather than refusing it.
                await reachedWithin(graph.catchUpDoc(docId), bound)
            } catch (error) {
                release()
                throw error
            }
            return release
        },
        getAwareness(target: string): Awareness | undefined {
            const docId = docIdFor(target)
            return docId ? graph.docSync(docId).awareness : undefined
        },
        retainDocument(target: string): () => void {
            const docId = docIdFor(target)
            return docId ? graph.retainDoc(docId) : () => {}
        },
        watchDocuments(targets: readonly string[]): () => void {
            const docIds = targets.map((target) => docIdFor(target)).filter((docId): docId is string => docId !== undefined)
            return graph.watchDocs(docIds)
        },
        async scan(): Promise<void> {
            // Seed the cached registry first. A cold offline open remains bounded, but once
            // connected we must consume the ROOT doc's terminal relay page before anything
            // identity-sensitive reads it. The first page can be a partial registry.
            await graph.ready()
            const reachedRelay =
                graph.isConnected() ||
                (await new Promise<boolean>((resolve) => {
                    let settled = false
                    const finish = (connected: boolean) => {
                        if (settled) return
                        settled = true
                        clearTimeout(timer)
                        resolve(connected)
                    }
                    const timer = setTimeout(
                        () => finish(false),
                        Math.max(0, options.readyTimeoutMs ?? 2000),
                    )
                    void graph.connected().then(() => finish(true))
                }))
            // Unless the relay turns this session away (4429: the account's connections to this
            // graph are all taken). The socket opens before it is closed, so the relay was
            // "reached", but the root cannot catch up until another tab or device closes. The
            // graph then opens from the Local Cache, as it does offline, and the registry is
            // confirmed by `confirmRegistry` once a place frees.
            if (reachedRelay && (await rootCaughtUpUnlessTurnedAway())) registryConfirmed = true
            known = currentConcepts()
            docIdsByConcept = currentDocIds(docIdsByConcept)
            knownRegistry = currentRegistryIdentities()
        },
        listDocuments(): DocumentEntry[] {
            const journals: DocumentEntry[] = []
            const pages: DocumentEntry[] = []
            registry.forEach((entry, docId) => {
                const concept = conceptOf(entry)
                const doc: DocumentEntry = {
                    kind: entry.kind,
                    concept,
                    key: conceptKey(concept),
                    // Server docs are not files; fabricate fs-shaped fields the tree ignores.
                    subdir: entry.kind === 'journal' ? 'journals' : 'pages',
                    fileName: docId,
                    aliases: entry.aliases ?? [],
                    lastModified: 0,
            // No file behind a server document; the Filesystem Backend's (mtime, size) fast path
            // needs the field on every DocumentEntry, and zero is as honest as the mtime above.
            size: 0,
                }
                ;(entry.kind === 'journal' ? journals : pages).push(doc)
            })
            journals.sort((a, b) => b.concept.localeCompare(a.concept)) // date-desc
            pages.sort((a, b) => a.concept.localeCompare(b.concept)) // alpha
            return [...journals, ...pages]
        },
        documentIdOf(target: string): string | undefined {
            return docIdFor(target)
        },
        listIdentities(): DocumentIdentity[] {
            const out: DocumentIdentity[] = []
            registry.forEach((entry, docId) => {
                out.push({
                    docId,
                    kind: entry.kind,
                    concept: conceptOf(entry),
                    aliases: [...(entry.aliases ?? [])],
                })
            })
            return out
        },
        async readTexts(docIds, readOptions): Promise<Map<string, DocumentText>> {
            const out = new Map<string, DocumentText>()
            const timeoutMs = readOptions?.timeoutMs ?? COLD_CONTENT_TIMEOUT_MS
            // Reported against the whole request, not the batch: a caller showing this to a
            // person is answering "how much of my graph is read", not "how far into batch 14".
            const report = () => readOptions?.onProgress?.(out.size, docIds.length)
            const read = (docId: string): { text: string; blocked: boolean } => ({
                text: graph.docSync(docId).doc.getText('content').toString(),
                blocked: contentBlocked(graph.docSync(docId).health()),
            })

            // The relay pushes live updates only for the documents this tab is showing, so the
            // cached row of a document nobody here has open is as old as this device's last look
            // at it: a page edited elsewhere (another device, the Headless Client) while this tab
            // was open would otherwise be believed from that row and published or mirrored as it
            // was. The watermark diff is what a warm reopen runs for the index - one bounded
            // metadata request per 512 documents, and only a document whose sequence moved is
            // materialised - so a graph where nothing changed still pays for no catch-up.
            // Offline there is no relay to ask, and the cache is the best this device has.
            const behind = new Set(graph.isConnected() ? await graph.docsNeedingCatchup(docIds) : [])
            const catchUp: string[] = []

            // Cache-only batches, retired as they are consumed: the cost of a mirror pass must
            // not scale with live engines the way opening every document does.
            for (let start = 0; start < docIds.length; start += ENGINE_BATCH) {
                if (disposed) break
                const batch = docIds.slice(start, start + ENGINE_BATCH)
                try {
                    await graph.seedDocsFromCache(batch)
                    for (const docId of batch) {
                        const { text, blocked } = read(docId)
                        const stale = behind.has(docId)
                        out.set(docId, { text, settled: !blocked && text.length > 0 && !stale })
                        if (!blocked && (text.length === 0 || stale)) catchUp.push(docId)
                    }
                } finally {
                    graph.retireDocs(batch)
                }
                report()
                await breathe()
            }

            // An empty seed is a cache miss as often as it is an empty document - the whole of
            // the mirror's "every page arrived without its body" bug - and a row the relay has
            // moved past is stale by definition. Only these pay for a relay catch-up.
            if (!graph.isConnected()) return out
            for (let start = 0; start < catchUp.length; start += ENGINE_BATCH) {
                if (disposed) break
                const batch = catchUp.slice(start, start + ENGINE_BATCH)
                try {
                    await graph.readyDocs(batch)
                    await Promise.all(
                        batch.map(async (docId) => {
                            const reached = await reachedWithin(graph.caughtUpDoc(docId), timeoutMs)
                            const { text, blocked } = read(docId)
                            // At the terminal page the text is current whatever it holds. Short
                            // of it, an empty seed that now has text has at least its first page,
                            // which is better than an empty file; a document known to be behind
                            // is still behind, and saying so is what keeps its stale text off a
                            // website or out of a folder.
                            const current = reached || (text.length > 0 && !behind.has(docId))
                            out.set(docId, { text, settled: !blocked && current })
                        }),
                    )
                } finally {
                    graph.retireDocs(batch)
                }
                await breathe()
            }
            return out
        },
        async docsBehind(docIds, timeoutMs = COLD_CONTENT_TIMEOUT_MS): Promise<string[] | null> {
            if (disposed || !graph.isConnected()) return null
            if (docIds.length === 0) return []
            // `docsNeedingCatchup` waits out a dropped socket for the reconnect, which is right
            // for a reader that must have an answer and wrong for a status check: a mirror pass
            // that hung on it would say "writing" for as long as the device stayed offline.
            let timer: ReturnType<typeof setTimeout> | undefined
            try {
                return await Promise.race([
                    graph.docsNeedingCatchup(docIds).catch(() => null),
                    new Promise<null>((resolve) => {
                        timer = setTimeout(() => resolve(null), timeoutMs)
                    }),
                ])
            } finally {
                if (timer) clearTimeout(timer)
            }
        },
        confirmRegistry,
        onDocumentsChanged(listener) {
            docsChangedListeners.add(listener)
            return () => docsChangedListeners.delete(listener)
        },
        onDocumentRemoved(listener) {
            removedListeners.add(listener)
            return () => removedListeners.delete(listener)
        },
        onDocumentRenamed(listener) {
            renamedListeners.add(listener)
            return () => renamedListeners.delete(listener)
        },
        renamesObserved() {
            return [...renamesFromElsewhere.values()].map((rename) => ({ ...rename }))
        },
        onChange(listener) {
            changeListeners.add(listener)
            return () => changeListeners.delete(listener)
        },
        async snapshotForIndex(options?: IndexSnapshotOptions): Promise<IndexDocSnapshot[]> {
            const snapshots: IndexDocSnapshot[] = []
            const stream = await this.streamForIndex(options)
            for await (const batch of stream.batches) snapshots.push(...batch)
            return snapshots
        },
        async streamForIndex(options?: IndexSnapshotOptions) {
            const entries: Array<[string, RegistryEntry]> = []
            registry.forEach((entry, docId) => entries.push([docId, entry]))
            return {
                total: entries.length,
                batches: (async function* () {
                    for (let start = 0; start < entries.length; start += ENGINE_BATCH) {
                        const batch = entries.slice(start, start + ENGINE_BATCH)
                        const docIds = batch.map(([docId]) => docId)
                        try {
                            const docs = await graph.seedDocsFromCache(docIds)
                            const snapshots = batch.map(([_docId, entry], index) =>
                                indexSnapshotFor(entry, docs[index].getText('content').toString()),
                            )
                            options?.onProgress?.({
                                phase: 'loading',
                                done: Math.min(start + batch.length, entries.length),
                                total: entries.length,
                            })
                            yield snapshots
                        } finally {
                            graph.retireDocs(docIds)
                        }
                        await breathe()
                    }
                })(),
            }
        },
        async catchUpPersistedIndex() {
            const docIds: string[] = []
            registry.forEach((_entry, docId) => docIds.push(docId))
            // One bounded metadata request per 512 documents replaces one catch-up request
            // per document. A warm 2,400-document graph therefore asks the relay five cheap
            // questions and only materialises documents whose sequence actually changed.
            const staleDocIds = await graph.docsNeedingCatchup(docIds)
            for (let start = 0; start < staleDocIds.length; start += ENGINE_BATCH) {
                if (disposed) return
                const batch = staleDocIds.slice(start, start + ENGINE_BATCH)
                try {
                    await graph.readyDocs(batch)
                    // Catch-up is serialized by GraphSync. Waiting for each terminal page
                    // keeps the graph-scoped cross-tab lock until the complete history has
                    // advanced the shared cache, while bounding live Y.Docs to one batch.
                    // If the browser starts offline, these promises stay pending and the
                    // batch remains alive until the socket eventually opens. Graph disposal
                    // releases the waits, so leaving an offline workspace cannot leak it.
                    await Promise.all(batch.map((docId) => graph.caughtUpDoc(docId)))
                } finally {
                    graph.retireDocs(batch)
                }
                if (disposed) return
                await breathe()
            }
        },
        async pendingIndexChanges() {
            const checkpoint = await graph.pendingIndexChanges()
            const root = new Y.Doc()
            try {
                if (checkpoint.rootUpdate) Y.applyUpdate(root, checkpoint.rootUpdate)
            } catch (error) {
                root.destroy()
                throw error
            }
            const checkpointRegistry = root.getMap<RegistryEntry>('registry')
            const entries: Array<[string, RegistryEntry]> = []
            checkpointRegistry.forEach((entry, docId) => entries.push([docId, entry]))
            root.destroy()
            const entriesByDocId = new Map(entries)

            const snapshot = async (
                docId: string,
                entry: RegistryEntry,
            ): Promise<IndexDocSnapshot> => {
                const update = await checkpoint.readDocument(docId)
                const doc = new Y.Doc()
                try {
                    if (update) Y.applyUpdate(doc, update)
                    return indexSnapshotFor(entry, doc.getText('content').toString())
                } finally {
                    doc.destroy()
                }
            }

            const checkpointStream: NonNullable<IndexChangeCheckpoint['streamForIndex']> =
                async (snapshotOptions) => ({
                    total: entries.length,
                    batches: (async function* () {
                        for (let start = 0; start < entries.length; start += ENGINE_BATCH) {
                            const batch = entries.slice(start, start + ENGINE_BATCH)
                            const snapshots = await Promise.all(
                                batch.map(([docId, entry]) => snapshot(docId, entry)),
                            )
                            snapshotOptions?.onProgress?.({
                                phase: 'loading',
                                done: Math.min(start + batch.length, entries.length),
                                total: entries.length,
                            })
                            yield snapshots
                            await breathe()
                        }
                    })(),
                })

            const concepts = new Map<string, string>()
            const documents: IndexDocSnapshot[] = []
            let namesMoved = false
            for (const docId of checkpoint.docIds) {
                const entry = entriesByDocId.get(docId)
                if (!entry) {
                    // The root document owns graph identity, aliases and membership, and a removed
                    // content document is absent here too. Either can add, remove or rename names,
                    // which the index reconciles against `listDocuments` and takes a document at
                    // a time; no snapshot is needed for it here.
                    namesMoved = true
                    continue
                }
                const concept = conceptOf(entry)
                concepts.set(conceptKey(concept), concept)
                documents.push(await snapshot(docId, entry))
            }
            return {
                changes: [...concepts.values()].map((concept) => ({ concept })),
                namesMoved,
                // The registry as this checkpoint has it, merged from every tab's cache: newer than
                // this tab's live one can be, when another tab renamed something.
                ...(namesMoved
                    ? { names: entries.map(([, entry]) => ({ concept: conceptOf(entry), kind: entry.kind, aliases: entry.aliases ?? [] })) }
                    : {}),
                documents,
                streamForIndex: checkpointStream,
                acknowledge: checkpoint.acknowledge,
            }
        },
        async snapshotDocument(concept: string): Promise<IndexDocSnapshot | null> {
            const docId = docIdFor(concept)
            if (!docId || !registry.has(docId)) return null
            // A named change can reach the index before any tab has opened the document, when its
            // engine does not exist or is still reading its Local Cache row, and so is empty. Hold
            // a synchronised engine until that read lands: the snapshot is then the cached content,
            // and the relay catch-up the engine starts names the document again with anything newer
            // (a page another device created has no cache row, and only that catch-up fetches it).
            // The engine is retired once it is idle, unless a tab has retained it meanwhile.
            try {
                await graph.readyDocs([docId])
                const entry = registry.get(docId)
                return entry
                    ? indexSnapshotFor(entry, graph.docSync(docId).doc.getText('content').toString())
                    : null
            } finally {
                graph.retireDocs([docId])
            }
        },

        async compactDocument(target: string): Promise<void> {
            const docId = docIdFor(target)
            if (docId) await graph.compactDoc(docId)
        },

        async uploadSnapshot(target: string): Promise<void> {
            const docId = docIdFor(target)
            if (docId) await graph.uploadSnapshot(docId)
        },

        async setAliases(target: string, aliases: readonly string[]): Promise<void> {
            const docId = docIdFor(target)
            const known = docId ? registry.get(docId) : undefined
            if (!docId || !known) throw new DocumentNotFoundError(target)
            // Written at once unless it gives the document its first block. A block the text has,
            // or aliases going, is the person's own edit coming back to the block, and a wait here
            // would leave a window in which an undo of that edit lands and is then written over. A first
            // block waits for the document to be current: written into text that has not arrived,
            // it would sit above the document's own block once that did.
            if (!givesFirstBlock(docId, known, aliases)) {
                writeAliases(docId, known, aliases)
                return
            }
            const materialised = await materialise([docId], COLD_CONTENT_TIMEOUT_MS)
            try {
                const entry = registry.get(docId)
                if (!entry) throw new DocumentNotFoundError(target) // deleted while it loaded
                if (materialised.unconfirmed.length > 0) throw new DocumentUnconfirmedError(target)
                writeAliases(docId, entry, aliases)
            } finally {
                materialised.release()
            }
        },
        async spliceIfUnchanged(docId, expected, splices, spliceOptions): Promise<SpliceOutcome> {
            if (!registry.has(docId)) return 'gone'
            // Held live until the write is done, as a rename holds its documents: an engine read
            // and retired seeds again asynchronously, and would compare as empty in between.
            const materialised = await materialise([docId], spliceOptions?.timeoutMs ?? COLD_CONTENT_TIMEOUT_MS)
            try {
                if (!registry.has(docId)) return 'gone' // deleted while it was brought current
                if (materialised.unconfirmed.length > 0) return 'unconfirmed'
                const ytext = graph.docSync(docId).doc.getText('content')
                // The comparison and the transaction share one synchronous turn, so no remote
                // update can land between them.
                const text = ytext.toString()
                if (containsCipherFence(text)) return 'protected'
                if (text !== expected) return 'changed'
                ytext.doc!.transact(() => {
                    for (let i = splices.length - 1; i >= 0; i--) {
                        const splice = splices[i]
                        if (splice.to > splice.from) ytext.delete(splice.from, splice.to - splice.from)
                        if (splice.insert) ytext.insert(splice.from, splice.insert)
                    }
                }, STORE)
                return 'written'
            } finally {
                materialised.release()
            }
        },
        async mergeDuplicates(docIds, expected, mergeOptions): Promise<MergeDuplicatesOutcome> {
            const timeoutMs = mergeOptions?.timeoutMs ?? COLD_CONTENT_TIMEOUT_MS
            const [first, ...others] = docIds
            if (!first || others.length === 0 || !oneName(docIds)) return 'gone'
            if (!graph.isConnected()) return 'offline'
            if (!(await confirmRegistry(timeoutMs))) return 'unconfirmed'
            // Held live until the deletes are done, as a rename holds its documents.
            const materialised = await materialise(docIds, timeoutMs)
            try {
                if (!oneName(docIds)) return 'gone'
                if (materialised.unconfirmed.length > 0) return 'unconfirmed'
                const texts = docIds.map((id) => graph.docSync(id).doc.getText('content').toString())
                if (texts.some((text) => documentProtection(text).kind === 'document')) return 'protected'
                if (docIds.some((id, index) => texts[index] !== expected.get(id))) return 'changed'

                // The read above and this write share one synchronous turn. The first document's
                // text already ending with what would be added is a Merge that was written and not
                // yet confirmed, or documents that hold the same text: either way it is not added
                // twice.
                const firstText = texts[0]
                const addition = mergedText(['', ...texts.slice(1)])
                // Every document of the Merge, before it changes: the first gains the others' text
                // and the others are deleted (ADR 0184).
                versionEach(docIds, 'before_rename')
                if (addition !== '' && !firstText.endsWith(addition)) {
                    const merged = mergedText(texts)
                    const ytext = graph.docSync(first).doc.getText('content')
                    ytext.doc!.transact(() => ytext.insert(firstText.length, merged.slice(firstText.length)), STORE)
                }
                const firstEntry = registry.get(first)!
                const aliases = others.reduce<string[]>(
                    (union, id) => mergeDocuments({ body: '', aliases: union }, { body: '', aliases: registry.get(id)?.aliases ?? [] }).aliases,
                    firstEntry.aliases ?? [],
                )
                if (aliases.length !== (firstEntry.aliases ?? []).length) writeAliases(first, firstEntry, aliases)

                if (!(await acknowledged(first, timeoutMs))) return 'not-acknowledged'
                // Deleted only while each still holds what was added: an edit made elsewhere
                // meanwhile would otherwise go with it.
                const changed = others.filter((id, index) => graph.docSync(id).doc.getText('content').toString() !== texts[index + 1])
                if (changed.length > 0 || !oneName(docIds)) return 'changed-after-append'
                for (const id of others) {
                    creationClaims.delete(id)
                    await graph.deleteDoc(id)
                    registry.delete(id)
                }
                return 'merged'
            } finally {
                materialised.release()
            }
        },
        // CRDTs merge — there is nothing to reconcile or resolve.
        async reconcile() {},
        async resolveConflict() {},
        async createJournal(date: string, body = '', createOptions?: CreateJournalOptions): Promise<string> {
            const day = date.trim()
            if (!isJournalConcept(day)) throw new Error(`"${date}" is not a calendar day.`)
            await confirmBeforeCreate()
            if (docIdFor(day)) throw new Error(`A document for "${day}" already exists`)
            // Derived from the day, so a device that starts the day without having heard of
            // another's entry writes into the same document (ADR 0157). The id can have a history:
            // a day deleted and started again reuses it.
            const docId = await graph.journalDocId(day)
            const engine = graph.docSync(docId)
            await graph.whenReady(docId)
            const connected = graph.isConnected()
            // Connected, the document's own catch-up says which generation the relay holds, so the
            // first text goes as a `resurrect` into a deleted one rather than being refused.
            const caughtUp = connected && (await reachedWithin(graph.caughtUpDoc(docId), CREATE_CONFIRM_MS))
            if (docIdFor(day)) throw new Error(`A document for "${day}" already exists`)
            const entry: RegistryEntry = { kind: 'journal', date: day }
            registry.set(docId, entry)
            engine.claimCreation()
            if (!caughtUp) holdCreationClaim(docId, entry)
            const ytext = engine.doc.getText('content')
            // Offline, what the engine holds came from this device's cache alone: the copy of a
            // day that was deleted, since the registry no longer names it. A day started again
            // starts empty. Text a connected catch-up brought is the relay's, and is kept.
            if (!connected && ytext.length > 0) ytext.doc!.transact(() => ytext.delete(0, ytext.length), STORE)
            else if (connected && !caughtUp && ytext.length > 0) {
                console.warn(`[sync] "${day}" was started before its document caught up; its earlier text is kept`)
            }
            const template = createOptions?.template ?? ''
            if (template !== '' && body.startsWith(template)) {
                await seedTemplate(docId, template)
                const rest = body.slice(template.length)
                if (rest !== '') ytext.doc!.transact(() => ytext.insert(template.length, rest))
            } else if (body !== '') {
                // Seeded in the same breath as the registry entry, exactly as createPage does, so
                // a promoting [[Draft]] never writes twice (ADR 0050).
                ytext.doc!.transact(() => ytext.insert(0, body))
            }
            return day
        },
        async createPage(title: string, body = ''): Promise<string> {
            // Refused, never redirected to createJournal: a page registered under a day mirrors
            // and exports to `pages/`, and a caller that means the day calls createJournal itself.
            if (isJournalConcept(title)) throw new Error(dayIsNotAPageName(title))
            if (docIdFor(title)) throw new Error(`A page for "${title}" already exists`)
            await confirmBeforeCreate()
            if (docIdFor(title)) throw new Error(`A page for "${title}" already exists`)
            const docId = crypto.randomUUID()
            registry.set(docId, { kind: 'page', title } satisfies RegistryEntry)
            // Seed the content in the same breath as the registry entry, so a promoting
            // [[Draft]] never has to write twice (ADR 0050). A local-origin insert, exactly
            // as a keystroke would be, so the sync engine carries it like any other edit.
            if (body !== '') {
                const ytext = graph.docSync(docId).doc.getText('content')
                ytext.doc!.transact(() => ytext.insert(0, body))
            }
            return title
        },

        async planRename(from: string, to: string, referencingDocuments?: number): Promise<RenamePlan> {
            // No entry is not a refusal: a [[Pageless Concept]] renames by rewriting its links,
            // and the plan says so through a null kind (ADR 0064). The kind is that of the document
            // whose TITLE `from` is: a name held only as an alias renames that alias, which the
            // planner reads from the aliases below (ADR 0065, amended 2026-10-04). `docIdFor`
            // resolves both, a title first.
            const docId = docIdFor(from)
            const resolved = docId ? registry.get(docId) : undefined
            const entry = resolved && conceptKey(conceptOf(resolved)) === conceptKey(from) ? resolved : undefined

            // Counting here materialises every Y.Doc in the graph. The caller usually has the
            // figure already (the backlink index knows it); the slow path stays for those that
            // do not.
            let counted = 0
            const concepts: string[] = []
            const aliases: { name: string; concept: string }[] = []
            registry.forEach((e, id) => {
                concepts.push(conceptOf(e))
                for (const alias of e.aliases ?? []) aliases.push({ name: alias, concept: conceptOf(e) })
                if (referencingDocuments !== undefined) return
                const text = graph.docSync(id).doc.getText('content').toString()
                if (countWikilinkTargets(text, from) > 0) counted += 1
            })
            const plan = planRename({
                from,
                to,
                kind: entry?.kind ?? null,
                concepts,
                aliases,
                referencingDocuments: referencingDocuments ?? counted,
            })
            // A Protected Document never merges (ADR 0062). Read from the live document, which
            // is what a merge would join.
            return refuseProtectedMerges(plan, (concept) => {
                const id = docIdFor(concept)
                if (!id) return false
                return documentProtection(graph.docSync(id).doc.getText('content').toString()).kind === 'document'
            })
        },

        /**
         * Apply a rename plan (ADR 0038). A server document's identity lives ONLY in the
         * encrypted registry (ADR 0024), so a rename is a registry write - there is no
         * frontmatter here, which is why the alias strategy keeps the old name in the registry
         * entry rather than in the document body - and a [[Merge]] is a content write into the
         * surviving doc plus dropping the absorbed entry. A step with no document behind it
         * (a [[Pageless Concept]], ADR 0064) is only the body pass below.
         */
        async renamePage(from: string, to: string, options: RenameOptions): Promise<RenameResult> {
            // Re-plan rather than trust the dialog's preview - the graph may have moved. Only
            // the preview reads the reference count, so the apply path does not pay for it.
            const plan = await this.planRename(from, to, 0)
            if (plan.refusal) throw new Error(plan.refusal)

            // Every document this rename reads has to be current before anything is written:
            // the steps' own documents (a merge joins two texts, and an unseeded one is empty),
            // and under the rewrite arm the referencing documents. The caller's index says
            // which those are; without a list every document is read, at the cost of a pass
            // over the graph. An engine created here stays live until the passes below are
            // done - `readTexts` retires as it goes, which is why it is not used here (ADR 0038,
            // note of 2026-09-20).
            const wanted = new Set<string>()
            for (const step of renameSteps(plan)) {
                for (const concept of [step.from, step.into]) {
                    const id = docIdFor(concept)
                    if (id) wanted.add(id)
                }
            }
            // A document whose alias the rename rewrites has its block written back, so it is
            // brought current too: the index derives no link from an alias, so `referencing`
            // never names it, and a cold one would keep a stale block that a later frontmatter
            // proposal turns back (ADR 0038, amended 2026-10-03).
            for (const alias of plan.aliases) {
                const id = docIdFor(alias.holder)
                if (id) wanted.add(id)
            }
            if (options.strategy === 'rewrite') {
                if (options.referencing) {
                    for (const concept of options.referencing) {
                        const id = docIdFor(concept)
                        if (id) wanted.add(id)
                    }
                } else {
                    registry.forEach((_entry, id) => wanted.add(id))
                }
            }
            const materialised = await materialise([...wanted], options.timeoutMs ?? COLD_CONTENT_TIMEOUT_MS)
            try {
                if (materialised.unconfirmed.length > 0) {
                    const names = materialised.unconfirmed.map((id) => {
                        const entry = registry.get(id)
                        return entry ? conceptOf(entry) : id
                    })
                    throw new RenameUnconfirmedError(names)
                }
                return applyRename(plan, options, [...wanted])
            } finally {
                materialised.release()
            }
        },

        versionSnapshot(docId: string): VersionSnapshot | null {
            const entry = registry.get(docId)
            if (!entry) return null
            const engine = graph.docSync(docId)
            if (engine.lifecycle() === 'seeding') return null
            return { text: engine.doc.getText('content').toString(), identity: versionIdentityOf(entry) }
        },

        async restoreVersion(docId, version, restoreOptions): Promise<RestoreVersionOutcome> {
            const target = restoreTarget(docId, version.identity, restoreOptions?.name)
            if ('taken' in target) return { kind: 'name-taken', name: target.taken }
            const timeoutMs = restoreOptions?.timeoutMs ?? COLD_CONTENT_TIMEOUT_MS
            const materialised = await materialise([docId], timeoutMs)
            try {
                if (!(await readyToRestore(docId, target.live, materialised.unconfirmed.length > 0, timeoutMs))) {
                    return { kind: 'unconfirmed' }
                }
                return { kind: 'restored', concept: writeRestore(docId, target, version.text) }
            } finally {
                materialised.release()
            }
        },

        /**
         * Delete a document (ADR 0039): the registry entry goes AND the stored content is
         * removed server-side, so [[Storage Footprint]] drops immediately rather than waiting
         * on compaction.
         */
        async deleteDocument(concept: string): Promise<void> {
            const docId = docIdFor(concept)
            if (!docId) return // already gone; deleting twice is not an error
            if (options.recordVersion) {
                // The document may be one nobody here has open, so its text is read the way an
                // export reads it: brought current from the relay, or believed from the Local Cache
                // offline. A text that cannot be confirmed makes no version rather than an empty one.
                const entry = registry.get(docId)
                const read = (await this.readTexts([docId], { timeoutMs: DELETE_VERSION_READ_MS })).get(docId)
                if (entry && read?.settled) {
                    options.recordVersion(docId, 'before_delete', { text: read.text, identity: versionIdentityOf(entry) })
                }
            }
            creationClaims.delete(docId)
            // The ordered content lifecycle transition is durable before the encrypted root
            // registry changes. A delayed old-generation append can no longer recreate rows.
            await graph.deleteDoc(docId)
            // Dropping the entry is what fires onDocumentRemoved. The registry is encrypted
            // client content, so it remains a separate convergent operation.
            registry.delete(docId)
        },

        async dispose() {
            disposed = true
            unobserveRegistry()
            unobserveDocUpdates()
            for (const stop of resurrectors.values()) stop()
            resurrectors.clear()
            for (const stop of stopClaimWatches) stop()
            stopClaimWatches.clear()
            await graph.flushAll()
            graph.dispose()
        },
    }

    /**
     * Confirm before create (ADR 0157): while connected, wait (bounded) for the registry's current
     * catch-up, so a name another device created moments ago is seen before a second document is
     * made for it. A reconnect starts a new catch-up cycle a microtask after the socket opens,
     * which the yield lets begin. Offline nothing can arrive, and the create goes ahead at once.
     */
    async function confirmBeforeCreate(): Promise<void> {
        if (!graph.isConnected()) return
        await Promise.resolve()
        await reachedWithin(graph.rootCaughtUp(), CREATE_CONFIRM_MS)
    }

    /**
     * Seed a [[Journal Template]] as one Yjs update whose client id is derived from the document,
     * its generation and the template's text (ADR 0157). Two devices that start the day with the
     * same template produce the same struct, which the CRDT keeps once. The generation keeps a day
     * started again after a delete from reusing the struct the deleted generation held. If the
     * struct is already here and deleted (a device's cached copy of that generation), it adds
     * nothing, and the template is inserted as an ordinary edit instead.
     */
    async function seedTemplate(docId: string, template: string): Promise<void> {
        const engine = graph.docSync(docId)
        const digest = new Uint8Array(
            await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${docId}\n${engine.generation()}\n${template}`)),
        )
        const seed = new Y.Doc()
        seed.clientID = new DataView(digest.buffer).getUint32(0)
        seed.getText('content').insert(0, template)
        Y.applyUpdate(engine.doc, Y.encodeStateAsUpdate(seed), STORE)
        seed.destroy()
        const ytext = engine.doc.getText('content')
        if (!ytext.toString().startsWith(template)) ytext.doc!.transact(() => ytext.insert(0, template), STORE)
    }

    /** Whether every one of `docIds` is still in the registry under one name. */
    function oneName(docIds: readonly string[]): boolean {
        const keys = new Set<string>()
        for (const id of docIds) {
            const entry = registry.get(id)
            if (!entry) return false
            keys.add(conceptKey(conceptOf(entry)))
        }
        return keys.size === 1
    }

    /**
     * Send a document's pending edits and wait, bounded, until the relay has acknowledged every
     * one of them: what a Merge waits for before it deletes anything. False when it has not.
     */
    async function acknowledged(docId: string, timeoutMs: number): Promise<boolean> {
        const engine = graph.docSync(docId)
        await engine.flush()
        const deadline = Date.now() + timeoutMs
        while (engine.unsentOperations() > 0) {
            if (disposed || Date.now() >= deadline) return false
            await new Promise((resolve) => setTimeout(resolve, 50))
        }
        return true
    }

    /**
     * Keep a creation claim until the registry has caught up once with this device connected
     * (`creationClaims`). Every concurrent set this device's entry could lose to is then here.
     */
    function holdCreationClaim(docId: string, entry: RegistryEntry): void {
        creationClaims.set(docId, entry)
        let released = false
        const release = () => {
            if (released) return
            released = true
            stop()
            stopClaimWatches.delete(stop)
            void (async () => {
                // The session starts the root's new catch-up cycle a microtask after the socket opens.
                await Promise.resolve()
                await graph.rootCaughtUp()
                if (creationClaims.get(docId) === entry) creationClaims.delete(docId)
            })().catch(() => {})
        }
        const stop = graph.onActivity((activity) => {
            if (activity.connection === 'open') release()
        })
        stopClaimWatches.add(stop)
        if (graph.isConnected()) release()
    }

    /** True once the root's catch-up finishes; false as soon as the relay turns the session away. */
    function rootCaughtUpUnlessTurnedAway(): Promise<boolean> {
        return new Promise<boolean>((resolve, reject) => {
            const turnedAway = () => graph.activity().connection === 'turned-away'
            const finish = (caughtUp: boolean) => {
                stop()
                resolve(caughtUp)
            }
            const stop = graph.onActivity(() => {
                if (turnedAway()) finish(false)
            })
            graph.rootCaughtUp().then(
                () => finish(true),
                (error: unknown) => {
                    stop()
                    reject(error)
                },
            )
            if (turnedAway()) finish(false)
        })
    }

    async function confirmRegistry(timeoutMs = 5000): Promise<boolean> {
        if (registryConfirmed) return true
        if (!graph.isConnected()) return false
        if (await reachedWithin(graph.rootCaughtUp(), timeoutMs)) registryConfirmed = true
        return registryConfirmed
    }

    /** Whether writing `aliases` back would give the document its first block (amended 2026-10-03). */
    function givesFirstBlock(docId: string, entry: RegistryEntry, aliases: readonly string[]): boolean {
        if (normaliseAliases(aliases, conceptOf(entry)).length === 0) return false
        return frontmatterSpan(graph.docSync(docId).doc.getText('content').toString()) === null
    }

    /** Write a document's aliases to the registry, the authority, and show them in its block, added if need be. */
    function writeAliases(docId: string, entry: RegistryEntry, aliases: readonly string[]): void {
        const next = normaliseAliases(aliases, conceptOf(entry))
        const updated: RegistryEntry = { ...entry }
        if (next.length > 0) updated.aliases = next
        else delete updated.aliases
        registry.set(docId, updated)
        writeBackIdentity(docId)
    }

    /**
     * The aliases a rename carries along (ADR 0038, amended 2026-10-03), after its title steps,
     * on both arms: each holder's registry list with its rewrites applied. A holder a step
     * retitled, or merged into another document, is found under the name it landed on. Returns
     * the holders, by their names now.
     */
    function rewriteScopedAliases(plan: RenamePlan, options: RenameOptions): string[] {
        const byHolder = new Map<string, AliasRewrite[]>()
        for (const rewrite of plan.aliases) {
            const docId = docIdFor(landedName(plan, rewrite.holder))
            if (docId) byHolder.set(docId, [...(byHolder.get(docId) ?? []), rewrite])
        }
        const holders: string[] = []
        for (const [docId, rewrites] of byHolder) {
            const entry = registry.get(docId)
            if (!entry) continue
            writeAliases(docId, entry, aliasesAfterRename(entry.aliases ?? [], rewrites, options.strategy))
            holders.push(conceptOf(entry))
        }
        return holders
    }

    /**
     * The writes of a rename, over documents `renamePage` has already brought current and
     * holds live: the registry steps, the scoped aliases, then the body pass over `readable`
     * (ADR 0038).
     */
    function applyRename(plan: RenamePlan, options: RenameOptions, readable: readonly string[]): RenameResult {
        // One version per document the rename changes, made just before its first write (ADR 0184).
        const versioned = new Set<string>()
        const versionBefore = (docId: string) => {
            if (versioned.has(docId)) return
            versioned.add(docId)
            storeOptions.recordVersion?.(docId, 'before_rename')
        }
        for (const step of renameSteps(plan)) {
            // A pageless concept, or a renamed alias: only links and aliases move (ADR 0064, and
            // ADR 0065 amended 2026-10-04). Asked of the plan, since `docIdFor` would resolve an
            // alias to its holder and retitle it.
            if (!step.hasDocument) continue
            const docId = docIdFor(step.from)
            if (!docId) continue
            const entry = registry.get(docId)
            if (!entry) continue

            let aliases = Array.isArray(entry.aliases) ? entry.aliases : []
            if (options.strategy === 'alias' && !aliases.some((a) => conceptKey(a) === conceptKey(step.from))) {
                // Every renamed document keeps its old name, cascaded ones included.
                aliases = [...aliases, step.from]
            }

            // The document that answers to the name - by title or alias (docIdFor resolves
            // both) - is the survivor, and keeps its own title (`step.into`).
            const targetId = step.merges ? docIdFor(step.into) : undefined
            if (targetId && targetId !== docId) {
                const survivor = graph.docSync(targetId).doc.getText('content')
                const absorbed = graph.docSync(docId).doc.getText('content')
                const survivorEntry = registry.get(targetId)
                // The absorbed document's block, if it has one, is identity the registry
                // already carries - its aliases union below, its title is the name being
                // vacated. As body text it would sit as a second `---` block inside the
                // survivor, so only what is below it is joined (as on a Filesystem Backend).
                const absorbedText = absorbed.toString()
                const absorbedBody = absorbedText.slice(frontmatterSpan(absorbedText)?.end ?? 0)
                const merged = mergeDocuments(
                    { body: survivor.toString(), aliases: survivorEntry?.aliases ?? [] },
                    { body: absorbedBody, aliases },
                )
                versionBefore(targetId)
                versionBefore(docId)
                survivor.doc!.transact(() => {
                    survivor.delete(0, survivor.length)
                    survivor.insert(0, merged.body)
                }, STORE)
                registry.set(targetId, {
                    ...(survivorEntry ?? { kind: entry.kind }),
                    title: step.into,
                    ...(merged.aliases.length > 0 ? { aliases: merged.aliases } : {}),
                })
                // The absorbed document's entry goes; its content is now in the survivor.
                registry.delete(docId)
                writeBackIdentity(targetId)
                continue
            }

            versionBefore(docId)
            // A page renamed onto one of its own aliases: the alias becomes the title and
            // is no longer an alias.
            const next: RegistryEntry = { ...entry, title: step.to }
            const kept = normaliseAliases(aliases, step.to)
            if (kept.length > 0) next.aliases = kept
            else delete next.aliases
            registry.set(docId, next)
            writeBackIdentity(docId)
        }

        const aliasesRewritten = rewriteScopedAliases(plan, options)

        // Bodies last, in one pass: the cascade rule fixes plain and scoped references
        // together. Each document is its own CRDT transaction — there is none spanning them
        // — and within a document the rewrite is a set of per-occurrence splices, never a
        // whole-text replace (ADR 0066): a delete-all would not cover anything typed
        // concurrently by a Player or another device, which then survived and was re-seated
        // at the start of the document. Applied back-to-front so earlier offsets stay valid.
        // Only the documents brought current above are read: the caller's index said which
        // reference the concept, and a document that was not read is not silently skipped
        // but simply not in the set - the fallback without an index read every document.
        let rewritten = 0
        const rewrittenDocuments: string[] = []
        if (options.strategy === 'rewrite') {
            const edits: { id: string; splices: TextSplice[] }[] = []
            for (const id of readable) {
                // A step above may have merged this document away.
                if (!registry.get(id)) continue
                const ytext = graph.docSync(id).doc.getText('content')
                // The body only, as on a Filesystem Backend: a block's title is the
                // write-back's to set, and anything else up there is not a reference.
                const text = ytext.toString()
                const prefix = frontmatterSpan(text)?.end ?? 0
                const splices = wikilinkScopeSplices(text.slice(prefix), plan.direct.from, plan.direct.to).map(
                    (s) => ({ ...s, from: s.from + prefix, to: s.to + prefix }),
                )
                if (splices.length > 0) edits.push({ id, splices })
            }
            for (const edit of edits) {
                versionBefore(edit.id)
                const ytext = graph.docSync(edit.id).doc.getText('content')
                ytext.doc!.transact(() => {
                    for (let i = edit.splices.length - 1; i >= 0; i--) {
                        const splice = edit.splices[i]
                        ytext.delete(splice.from, splice.to - splice.from)
                        ytext.insert(splice.from, splice.insert)
                    }
                }, STORE)
                rewritten += 1
                const entry = registry.get(edit.id)
                rewrittenDocuments.push(entry ? conceptOf(entry) : edit.id)
            }
        }

        return {
            concept: plan.direct.into,
            aliasOf: plan.aliasOf === null ? null : landedName(plan, plan.aliasOf),
            rewritten,
            rewrittenDocuments,
            cascaded: plan.cascade.length,
            merged: mergeCount(plan),
            aliasesRewritten,
        }
    }
}
