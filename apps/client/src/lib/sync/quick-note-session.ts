/**
 * One [[Quick Note]] written to a synced graph over a short-lived engine session, from outside
 * an open workspace: the Quick Note page's direct write (ADR 0087, amended 2026-09-21; ADR 0230).
 *
 * The note is held first: appended to the person's Quick Notes Y.Array, which needs neither the
 * relay's history nor the root doc's catch-up, because a CRDT insert merges with whatever the relay
 * holds. `addQuickNoteToJournalOverSession` then moves this device's held notes into the journal
 * (`quick-note-drain.ts`) when the relay opens and the registry is confirmed within the session's
 * bounds; otherwise they stay held, and the workspace moves them on its next open. The
 * shape of `rename-graph.ts`'s meta session with an append instead of a meta write, and with
 * weaker demands: an append to the person's Quick Notes Y.Array needs neither the relay's history nor
 * the root doc's catch-up, because a CRDT insert merges with whatever the relay holds.
 *
 * Three claims, each made only once the engine's contract supports it:
 *
 * 1. **Saved on this device** once `flushAll()` resolves: the append is a durable outbox
 *    operation in the Local Cache before it is ever transmitted, and it replays on the next
 *    engine for this graph (`onSaved` fires here).
 * 2. **Synced** once `awaitAcked()` settles: the relay has acknowledged it.
 * 3. Otherwise saved but not synced - the socket never opened within the timeout, or the relay
 *    went quiet - which `awaitAcked` itself documents as a weaker claim, not a loss.
 *
 * The session is disposed before this resolves, so the caller can open the workspace over the
 * same cache afterwards without two engines on one graph in one tab. A caller that wants the
 * workspace sooner aborts `signal`: the wait for the relay ends at once, the note stays in the
 * outbox for the workspace's own engine to ship, and the result is honestly "not synced".
 */
import type { GraphKeyring } from '#lib/crypto/index.js'
import { drainHeldQuickNotes } from '#lib/document/quick-note-drain.js'
import { drainLock, placedLog } from '#lib/document/quick-note-outbox.js'
import { journalTemplateText, localDayOf, noteInJournal, placeQuickNote, type PlacedQuickNote, type QuickNoteJournal } from '#lib/document/quick-note-place.js'
import type { QuickNote } from '#lib/document/quick-notes.js'
import { sameConcept } from '#lib/document/concept-rules.js'
import { templateBodyOf } from '#lib/document/templates/template-page.js'
import { createServerDocumentStore } from '#lib/storage/synced/server-document-store.js'
import { sanitizeGraphSettings } from '#lib/storage/fs/graph-settings.js'

import { browserTransport, createGraphSync, type GraphSync, type TransportSocket } from './graph-sync'
import { openGraphCache } from './local-cache'
import { personalQuickNotes } from './member-lists'
import type { SyncTokenSource } from './sync-token'

export interface QuickNoteSessionDeps {
    graphId: string
    rootDocId: string
    keyring: GraphKeyring
    relayUrl: string
    token: SyncTokenSource
    /** Injectable for tests; defaults to the real browser WebSocket. */
    connect?: (url: string) => TransportSocket
    /** How long to wait for the relay to open the socket before settling for "saved". Default 6 seconds. */
    connectTimeoutMs?: number
    /** How long without an acknowledgement before settling for "saved". Default 8 seconds. */
    ackStallMs?: number
    /** The engine's append debounce; tests shorten it. */
    debounceMs?: number
    /** Ends the wait for the relay early (after the note is saved); the session then disposes. */
    signal?: AbortSignal
    /**
     * The sharing person's member key: the note joins their own `quickNotes:<memberKey>` array
     * (ADR 0159). Absent when the graph's record names no account, and then the note goes to the
     * shared `quickNotes` array, which the graph's Owner sees, rather than to nobody's list.
     */
    memberKey?: string
}

export interface QuickNoteDelivery {
    /** The relay acknowledged the append. False means it is saved here and will sync later. */
    synced: boolean
}

/** What the journal write over a session did: where the note went, or null when it stays held. */
export interface QuickNoteJournalDelivery extends QuickNoteDelivery {
    placed: PlacedQuickNote | null
}

export interface QuickNoteJournalSessionDeps extends QuickNoteSessionDeps {
    /** This device's id (`thisDevice`): the note carries it, and the drain moves this device's notes. */
    device: string
    /** How long the registry may take to be confirmed before the note is left held. Default 5 seconds. */
    confirmTimeoutMs?: number
    /** The store's bound on a document's catch-up before a write. Default 2 seconds. */
    readyTimeoutMs?: number
    /** The day a note belongs to, from the instant it was written. Local time by default. */
    dayOf?: (createdAt: number) => string
}

export interface QuickNoteSessionHooks {
    /** The append is durable on this device (in the outbox), whether or not the relay is reachable. */
    onSaved?: () => void
}

export async function addQuickNoteOverSession(
    deps: QuickNoteSessionDeps,
    note: QuickNote,
    hooks: QuickNoteSessionHooks = {},
): Promise<QuickNoteDelivery> {
    const { synced } = await overSession(deps, note, hooks, async () => null)
    return { synced }
}

/**
 * Hold the note, then move this device's held notes into the journal of the day each was written,
 * when the relay opens within the connect timeout and the registry is confirmed (a day's entry is
 * found by its day in the registry). Otherwise the notes stay held.
 */
export async function addQuickNoteToJournalOverSession(
    deps: QuickNoteJournalSessionDeps,
    note: QuickNote,
    hooks: QuickNoteSessionHooks = {},
): Promise<QuickNoteJournalDelivery> {
    return overSession(deps, { ...note, device: deps.device }, hooks, async (graph, keep) => {
        const store = createServerDocumentStore(graph, { readyTimeoutMs: deps.readyTimeoutMs ?? 2_000 })
        // Disposed after the relay's acknowledgement: the store's dispose flushes and ends the engine.
        keep(() => store.dispose())
        await store.scan()
        if (!(await store.confirmRegistry(deps.confirmTimeoutMs ?? 5_000))) return null
        const held = personalQuickNotes(graph, deps.memberKey, () => false)
        const dayOf = deps.dayOf ?? localDayOf
        const journal: QuickNoteJournal = {
            store,
            sameConcept,
            dayOf,
            template: (day) =>
                journalTemplateText(day, {
                    name: () => sanitizeGraphSettings(graph.getMeta().settings ?? {}).journalTemplate ?? null,
                    read: async (concept) => templateBodyOf(await store.snapshotDocument(concept).catch(() => null)),
                }),
        }
        const outcome = await drainHeldQuickNotes({
            device: deps.device,
            held: { list: () => held.list(), remove: async (ids) => held.remove(ids) },
            place: (waiting) => placeQuickNote(journal, waiting),
            stored: () => graph.flushAll(),
            inJournal: (waiting) => noteInJournal(journal, waiting),
            log: placedLog(deps.graphId),
            lock: drainLock(deps.graphId),
        })
        if (outcome.failed) console.warn('[quick-note] a held note could not be written into the journal', outcome.failed.error)
        return outcome.placed.find((placed) => placed.id === note.id) ?? null
    })
}

/**
 * The session both writes share: hold the note, report it saved, and, once the socket is open,
 * run `afterHeld` (the journal write, or nothing) before waiting for the relay's acknowledgement.
 */
async function overSession<T>(
    deps: QuickNoteSessionDeps,
    note: QuickNote,
    hooks: QuickNoteSessionHooks,
    afterHeld: (graph: GraphSync, keep: (release: () => Promise<void>) => void) => Promise<T | null>,
): Promise<QuickNoteDelivery & { placed: T | null }> {
    const releases: (() => Promise<void>)[] = []
    const cache = await openGraphCache(deps.graphId)
    const graph = createGraphSync({
        graphId: deps.graphId,
        rootDocId: deps.rootDocId,
        keyring: deps.keyring,
        relayUrl: deps.relayUrl,
        token: deps.token,
        cache,
        connect: deps.connect ?? browserTransport,
        debounceMs: deps.debounceMs,
    })
    try {
        // The root doc hydrated from the cache is all an append needs; no catch-up.
        await graph.ready()
        const notes = deps.memberKey ? graph.quickNotesOf(deps.memberKey) : graph.quickNotes()
        notes.add(note)
        // Past the append debounce and into the durable outbox. If the socket is not open yet
        // the bytes go nowhere for now, and the engine retransmits the outbox head on open.
        await graph.flushAll()
        hooks.onSaved?.()
        const connected = await connectedWithin(graph, deps.connectTimeoutMs ?? 6_000, deps.signal)
        if (!connected) return { synced: false, placed: null }
        const placed = deps.signal?.aborted ? null : await afterHeld(graph, (release) => releases.push(release)).catch((error: unknown) => {
            console.warn('[quick-note] the note is held; the journal could not be written', error)
            return null
        })
        const acked = await graph.awaitAcked({ stallMs: deps.ackStallMs ?? 8_000, signal: deps.signal })
        return { synced: acked.settled, placed }
    } finally {
        for (const release of releases) await release().catch((error: unknown) => console.warn('[quick-note] could not close the session store', error))
        graph.dispose()
        cache.dispose()
    }
}

/**
 * True once the socket opens, false when `ms` pass or `signal` aborts first; never throws,
 * since "saved" still stands either way.
 */
async function connectedWithin(graph: { connected(): Promise<void> }, ms: number, signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false
    let timer: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const timeout = new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), ms)
    })
    const aborted = new Promise<false>((resolve) => {
        onAbort = () => resolve(false)
        signal?.addEventListener('abort', onAbort, { once: true })
    })
    try {
        return await Promise.race([graph.connected().then(() => true), timeout, aborted])
    } finally {
        clearTimeout(timer)
        if (onAbort) signal?.removeEventListener('abort', onAbort)
    }
}
