import 'fake-indexeddb/auto'
import * as Y from 'yjs'
import { describe, expect, it, vi } from 'vitest'
import { createGraphKeyring } from '#lib/crypto/index.js'
import { createGraphSync, type TransportSocket } from '#lib/sync/graph-sync.js'
import { createLoopbackRelay } from '#lib/sync/loopback-relay.js'
import { createScriptedRelay, type ScriptedRelay } from '#lib/sync/testing/scripted-relay.js'
import { fixedSyncToken } from '#lib/sync/sync-token.js'
import { openGraphCache, type GraphCache } from '#lib/sync/local-cache.js'
import { DocumentNotFoundError } from '#lib/document/types.js'
import { createServerDocumentStore } from './server-document-store'

const ROOT = '018f47a0-7b5d-7cc5-b5c1-f0fbcde20000'
let cacheSeq = 0

async function store(relay: ReturnType<typeof createLoopbackRelay>, keyring = createGraphKeyring('g1')) {
    const cache = await openGraphCache(`g1-${++cacheSeq}`)
    const graph = createGraphSync({
        graphId: 'g1',
        rootDocId: ROOT,
        keyring,
        relayUrl: 'ws://loopback/sync',
        token: fixedSyncToken('t'),
        cache,
        connect: relay.connect,
        debounceMs: 5,
    })
    const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
    await s.scan()
    return s
}

describe('ServerDocumentStore', () => {
    it('scan answers from the Local Cache when the relay turns the session away (4429)', async () => {
        // The relay's limit of connections for one account on one graph: the socket opens and is
        // closed at once, on every attempt, for as long as the other tabs hold their places. The
        // root can never catch up, and a scan that waited for it kept the graph from opening.
        const cache = await openGraphCache(`g-turned-away-${++cacheSeq}`)
        let attempts = 0
        const connect = (): TransportSocket => {
            attempts += 1
            let onOpen = () => {}
            let onClose: (event?: { code: number; reason: string }) => void = () => {}
            queueMicrotask(() => {
                onOpen()
                onClose({ code: 4429, reason: 'too many connections for this graph' })
            })
            return {
                send: () => {},
                close: () => {},
                onOpen: (cb) => { onOpen = cb },
                onMessage: () => {},
                onClose: (cb) => { onClose = cb },
            }
        }
        const graph = createGraphSync({
            graphId: 'g-turned-away',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-turned-away'),
            relayUrl: 'ws://relay',
            token: fixedSyncToken('t'),
            cache,
            connect,
            turnedAwayRetryDelayMs: () => 20,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
        try {
            const scanned = await Promise.race([
                s.scan().then(() => 'scanned'),
                new Promise((resolve) => setTimeout(() => resolve('still waiting'), 1_000)),
            ])
            expect(scanned).toBe('scanned')
            expect(attempts).toBeGreaterThan(0)
            expect(graph.activity().connection).toBe('turned-away')
        } finally {
            s.dispose()
            graph.dispose()
            cache.dispose()
        }
    })

    it('maps durable cache boundaries to targeted index changes and acknowledges exactly', async () => {
        const relay = createLoopbackRelay()
        const cacheName = `index-checkpoint-${++cacheSeq}`
        const cache = await openGraphCache(cacheName)
        const graph = createGraphSync({
            graphId: 'g-index-checkpoint',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-index-checkpoint'),
            relayUrl: 'ws://relay',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })

        try {
            await s.scan()
            await s.createPage('Alpha')
            await graph.flushAll()

            // Registry state lives in the root doc. Its cache boundary can add, remove or rename
            // identities, which the index reconciles against the store's names: it re-reads the
            // documents whose names changed rather than replacing itself whole.
            const registryCheckpoint = await s.pendingIndexChanges()
            expect(registryCheckpoint.changes).not.toBeNull()
            expect(registryCheckpoint.namesMoved).toBe(true)
            // The names as the checkpoint's registry has them, merged from every tab's cache.
            expect(registryCheckpoint.names).toEqual([{ concept: 'Alpha', kind: 'page', aliases: [] }])
            await registryCheckpoint.acknowledge()
            const settled = await s.pendingIndexChanges()
            expect(settled.changes).toEqual([])
            expect(settled.namesMoved).toBe(false)

            // A deleted document's row is dirty with no registry entry: its name is gone, which
            // the same reconciliation finds.
            await s.createPage('Beta')
            await graph.flushAll()
            await (await s.pendingIndexChanges()).acknowledge()
            await s.deleteDocument('Beta')
            await graph.flushAll()
            const deletion = await s.pendingIndexChanges()
            expect(deletion.changes).not.toBeNull()
            expect(deletion.namesMoved).toBe(true)
            await deletion.acknowledge()

            // Keep this tab's engine empty, then let a peer persist newer CRDT bytes without
            // delivering them through this tab's relay connection. The checkpoint must bind
            // to the shared cache row, not the already-ready stale engine.
            const alphaDocId = [...graph.registry().keys()][0]!
            await graph.readyDocs([alphaDocId])
            const peer = await openGraphCache(cacheName)
            const peerDoc = new Y.Doc()
            peerDoc.getText('content').insert(0, 'from peer cache')
            await peer.docCache(alphaDocId).save({
                update: Y.encodeStateAsUpdate(peerDoc),
                lastSeq: 0,
                lastSyncedStateVector: Y.encodeStateVector(new Y.Doc()),
            })
            const peerCheckpoint = await s.pendingIndexChanges()
            expect(peerCheckpoint.documents).toEqual([
                expect.objectContaining({ concept: 'Alpha', text: 'from peer cache' }),
            ])
            await peerCheckpoint.acknowledge()
            peerDoc.destroy()
            peer.dispose()

            s.open('Alpha').applyChange({ from: 0, to: 0, insert: 'stale live text' })
            await graph.flushAll()
            await graph.awaitAcked({ stallMs: 1000 })
            await cache.docCache(alphaDocId).purge()
            const deletionCheckpoint = await s.pendingIndexChanges()
            expect(deletionCheckpoint.changes).toEqual([{ concept: 'Alpha' }])
            expect(deletionCheckpoint.documents).toEqual([
                expect.objectContaining({ concept: 'Alpha', text: '' }),
            ])
            await deletionCheckpoint.acknowledge()

            s.open('Alpha').applyChange({ from: 0, to: 0, insert: 'first' })
            await graph.flushAll()
            const firstContentCheckpoint = await s.pendingIndexChanges()
            expect(firstContentCheckpoint.changes).toEqual([{ concept: 'Alpha' }])

            // A later cache save must survive acknowledgement of the worker commit which
            // represented only the earlier snapshot.
            s.open('Alpha').applyChange({ from: 5, to: 5, insert: ' second' })
            await graph.flushAll()
            await firstContentCheckpoint.acknowledge()
            expect((await s.pendingIndexChanges()).changes).toEqual([{ concept: 'Alpha' }])
        } finally {
            await s.dispose()
            cache.dispose()
        }
    })

    it('scan waits for the terminal root catch-up page before exposing identities', async () => {
        const cache = await openGraphCache(`terminal-root-${++cacheSeq}`)
        let openSocket = () => {}
        const socket: TransportSocket = {
            send: () => {},
            close: () => {},
            onOpen: (callback) => {
                openSocket = callback
            },
            onMessage: () => {},
            onClose: () => {},
        }
        const graph = createGraphSync({
            graphId: 'g-terminal-root',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-terminal-root'),
            relayUrl: 'ws://relay',
            token: fixedSyncToken('t'),
            cache,
            connect: () => socket,
        })

        try {
            await graph.ready()
            await graph.docSync(ROOT).receive({
                type: 'catchup_batch',
                docId: ROOT,
                generation: 1,
                state: 'active',
                updates: [],
                throughSeq: 0,
                hasMore: true,
            })
            graph.registry().set('doc-after-first-page', {
                kind: 'page',
                title: 'Visible too soon',
            })

            const rootCaughtUp = vi.spyOn(graph, 'rootCaughtUp')
            const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
            let finished = false
            const scanning = s.scan().then(() => {
                finished = true
            })
            await new Promise((resolve) => setTimeout(resolve, 0))

            // A warm cache can already contain identities before token minting opens the
            // socket. That must not let scan bypass the imminent root reconciliation.
            expect(finished).toBe(false)
            openSocket()
            await graph.connected()
            await new Promise((resolve) => setTimeout(resolve, 0))

            // The registry is already non-empty and the first page has applied, but identity
            // bootstrap is unsafe until the relay says the root history is complete.
            expect(rootCaughtUp).toHaveBeenCalledOnce()
            expect(finished).toBe(false)

            await graph.docSync(ROOT).receive({
                type: 'catchup_batch',
                docId: ROOT,
                generation: 1,
                state: 'active',
                updates: [],
                throughSeq: 0,
                hasMore: false,
            })
            await scanning
            expect(s.listDocuments().map((entry) => entry.concept)).toEqual([
                'Visible too soon',
            ])
            await s.dispose()
        } finally {
            graph.dispose()
            cache.dispose()
        }
    })

    it('retires cache-only batch engines when an index seed read fails', async () => {
        const durableCache = await openGraphCache(`failed-seed-${++cacheSeq}`)
        const faultyCache: GraphCache = {
            docCache(docId) {
                const persistent = durableCache.docCache(docId)
                if (docId === ROOT) return persistent
                return {
                    ...persistent,
                    load: async () => {
                        throw new Error('cache read failed')
                    },
                }
            },
            listDocIds: () => durableCache.listDocIds(),
            watermarks: (docIds) => durableCache.watermarks(docIds),
            pendingDocIds: () => durableCache.pendingDocIds(),
            countPending: () => durableCache.countPending(),
            pendingIndexChanges: () => durableCache.pendingIndexChanges(),
            acknowledgeIndexChanges: (changes) =>
                durableCache.acknowledgeIndexChanges(changes),
            dispose: () => durableCache.dispose(),
        }
        const relay = createLoopbackRelay()
        const graph = createGraphSync({
            graphId: 'g-failed-seed',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-failed-seed'),
            relayUrl: 'ws://relay',
            token: fixedSyncToken('t'),
            cache: faultyCache,
            connect: relay.connect,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })

        try {
            await s.scan()
            await s.createPage('Unreadable')

            await expect(s.snapshotForIndex()).rejects.toThrow('cache read failed')
            await vi.waitFor(() => expect(graph.diagnostics().activeEngines).toBe(1))
        } finally {
            await s.dispose()
            durableCache.dispose()
        }
    })

    it('retires synchronized batch engines when their readiness read fails', async () => {
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`failed-ready-${++cacheSeq}`)
        const graph = createGraphSync({
            graphId: 'g-failed-ready',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-failed-ready'),
            relayUrl: 'ws://relay',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })

        try {
            await s.scan()
            await s.createPage('Unreadable')
            const [docId] = [...graph.registry().keys()]
            vi.spyOn(graph, 'docsNeedingCatchup').mockResolvedValue([docId])
            vi.spyOn(graph, 'readyDocs').mockRejectedValue(new Error('cache readiness failed'))
            const retire = vi.spyOn(graph, 'retireDocs')

            await expect(s.catchUpPersistedIndex()).rejects.toThrow('cache readiness failed')
            expect(retire).toHaveBeenCalledWith([docId])
        } finally {
            await s.dispose()
            cache.dispose()
        }
    })

    it('whenReady tolerates a self-healing sequence gap but fails undecryptable content', async () => {
        // A sequence gap means the engine has ALREADY requested catch-up; reporting it as
        // "opened without its cached content" painted a false failure banner on every open
        // document while busy peers kept the relay head moving (live, 2026-07-30). Only
        // states that genuinely block content may fail the open.
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`degraded-${++cacheSeq}`)
        const graph = createGraphSync({
            graphId: 'g1',
            rootDocId: ROOT,
            keyring,
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
        await s.scan()
        await s.createPage('Allotment')
        s.open('Allotment').applyChange({ from: 0, to: 0, insert: 'plot rules' })
        await graph.flushAll()

        let docId = ''
        graph.registry().forEach((entry, id) => {
            if (entry.title === 'Allotment') docId = id
        })
        expect(docId).not.toBe('')
        // The append's acknowledgement must have settled, or seq 2 below is itself a gap.
        await vi.waitFor(() => expect(graph.docSync(docId).isIdle()).toBe(true))

        // A far-future update: the engine records the gap and requests catch-up.
        await graph.docSync(docId).receive({
            type: 'update',
            docId,
            generation: 1,
            seq: 99,
            epochId: 1,
            envelope: 'AAEC',
        })
        expect(graph.docSync(docId).health()).toBe('sequence-gap')
        await expect(s.whenReady('Allotment')).resolves.toBeUndefined()

        // Undecryptable contiguous history is a genuine content failure and must surface.
        const contiguousSeq = 2
        await graph.docSync(docId).receive({
            type: 'catchup_batch',
            docId,
            generation: 1,
            state: 'active',
            throughSeq: contiguousSeq,
            hasMore: false,
            updates: [{ seq: contiguousSeq, epochId: 1, envelope: 'AAEC' }],
        })
        expect(graph.docSync(docId).health()).toBe('ciphertext-corrupt')
        await expect(s.whenReady('Allotment')).rejects.toThrow(/sync-degraded: ciphertext-corrupt/)

        await s.dispose()
        cache.dispose()
    })

    it('snapshotForIndex waits for cached content instead of reading empty documents', async () => {
        // Creating an engine does not load it: `ready()` seeds the Y.Doc from the Local Cache
        // over IndexedDB, asynchronously. Reading the text straight after materialising the
        // engine returned an EMPTY document, so a reopened graph indexed blank pages and then
        // corrected itself with one update per document.
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const cacheName = `reopen-${++cacheSeq}`

        const session = async () => {
            const cache = await openGraphCache(cacheName)
            const graph = createGraphSync({
                graphId: 'g1',
                rootDocId: ROOT,
                keyring,
                relayUrl: 'ws://loopback/sync',
                token: fixedSyncToken('t'),
                cache,
                connect: relay.connect,
                debounceMs: 5,
            })
            const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
            await s.scan()
            return { s, graph, cache }
        }

        const first = await session()
        await first.s.createPage('Physics')
        first.s.open('Physics').applyChange({ from: 0, to: 0, insert: '- gravity is [[Curvature]]' })
        await first.graph.flushAll()
        await vi.waitFor(async () => {
            const snap = await first.s.snapshotForIndex()
            expect(snap.find((d) => d.concept === 'Physics')?.text).toContain('Curvature')
        })
        await first.s.dispose()
        first.cache.dispose()

        // Reopen over the SAME cache: the first snapshot must already carry the text.
        const second = await session()
        const snapshot = await second.s.snapshotForIndex()
        expect(snapshot.find((d) => d.concept === 'Physics')?.text).toContain('Curvature')
        await second.s.dispose()
        second.cache.dispose()
    })

    it('snapshotDocument reads one document without touching the rest', async () => {
        const relay = createLoopbackRelay()
        const s = await store(relay)
        await s.createPage('Alpha')
        await s.createPage('Beta')
        s.open('Alpha').applyChange({ from: 0, to: 0, insert: '- alpha body' })

        expect((await s.snapshotDocument('Alpha'))?.text).toContain('alpha body')
        expect((await s.snapshotDocument('Beta'))?.text).toBe('')
        expect(await s.snapshotDocument('Nonexistent')).toBeNull()
        await s.dispose()
    })

    describe('reopening a graph from its Local Cache', () => {
        // A reload builds the store before the root document has read its cache row, so the
        // registry arrives afterwards, and every document it names starts with no engine.
        const keyring = createGraphKeyring('g1')

        async function session(relay: ReturnType<typeof createLoopbackRelay>, cacheName: string) {
            const cache = await openGraphCache(cacheName)
            const graph = createGraphSync({
                graphId: 'g1',
                rootDocId: ROOT,
                keyring,
                relayUrl: 'ws://loopback/sync',
                token: fixedSyncToken('t'),
                cache,
                connect: relay.connect,
                debounceMs: 5,
            })
            const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
            return { s, graph, cache }
        }

        /** A graph whose Source page links to Target, written through and closed. */
        async function writtenGraph(relay: ReturnType<typeof createLoopbackRelay>): Promise<string> {
            const cacheName = `reopen-index-${++cacheSeq}`
            const first = await session(relay, cacheName)
            await first.s.scan()
            await first.s.createPage('Target', '- the target')
            await first.s.createPage('Source', '- see [[Target]] here')
            await first.graph.flushAll()
            await vi.waitFor(async () => {
                const snapshot = await first.s.snapshotForIndex()
                expect(snapshot.find((d) => d.concept === 'Source')?.text).toContain('[[Target]]')
            })
            await first.s.dispose()
            first.cache.dispose()
            return cacheName
        }

        it('snapshotDocument reads a document no engine has loaded from the Local Cache', async () => {
            // An engine created on demand is empty until its cache read lands. Its snapshot has to
            // wait for that read: indexing the empty text would replace the document's rows, and
            // no later event would restore them.
            const relay = createLoopbackRelay()
            const second = await session(relay, await writtenGraph(relay))
            await second.s.scan()

            expect((await second.s.snapshotDocument('Source'))?.text).toBe('- see [[Target]] here')
            await second.s.dispose()
            second.cache.dispose()
        })

        it('reports the restored registry as a new document set, not as document changes', async () => {
            // The persisted index already holds these documents, and the Local Cache's own
            // journal names any the index missed, so naming each of them again on a reload would
            // only make the index read every one back.
            const relay = createLoopbackRelay()
            const second = await session(relay, await writtenGraph(relay))
            const changes = vi.fn()
            const documentSets = vi.fn()
            second.s.onChange(changes)
            second.s.onDocumentsChanged(documentSets)
            await second.s.scan()

            expect(second.s.listDocuments().map((d) => d.concept)).toEqual(['Source', 'Target'])
            expect(documentSets).toHaveBeenCalled()
            expect(changes).not.toHaveBeenCalled()
            await second.s.dispose()
            second.cache.dispose()
        })
    })

    it("a page's own name outranks another page's alias of the same name", async () => {
        // Whichever order the registry lists them in: the index resolves the name to the page.
        for (const order of [['Physics', 'Notes'], ['Notes', 'Physics']]) {
            const relay = createLoopbackRelay()
            const s = await store(relay)
            for (const title of order) await s.createPage(title, `- ${title.toLowerCase()}`)
            await s.setAliases('Notes', ['Physics'])

            expect(s.open('Physics').getText()).toBe('- physics')
            expect(s.open('Notes').getText()).toBe('---\ntitle: Notes\naliases:\n  - Physics\n---\n- notes')
            await s.dispose()
        }
    })

    it('a content edit names the document that changed', async () => {
        // The docId used to be discarded here, which is what turned one keystroke into a
        // full re-index of the graph.
        const relay = createLoopbackRelay()
        const s = await store(relay)
        await s.createPage('Alpha')

        const seen: Array<string | undefined> = []
        const off = s.onChange((change) => seen.push(change?.concept))
        s.open('Alpha').applyChange({ from: 0, to: 0, insert: 'typing' })
        await vi.waitFor(() => expect(seen).toContain('Alpha'))
        off()
        await s.dispose()
    })

    // A change to a document's names says which: both its titles, so the index re-reads it under
    // its title now and drops the one it had, and two titles that swap are both read again. Then
    // the unnamed change the Local Mirror needs to reconsider every name.
    it('a rename names both titles of the document, then says the names moved', async () => {
        const relay = createLoopbackRelay()
        const s = await store(relay)
        await s.createPage('Alpha')
        await s.createPage('Beta')

        const seen: Array<string | undefined> = []
        const off = s.onChange((change) => seen.push(change?.concept))
        await s.renamePage('Alpha', 'Gamma', { strategy: 'alias' })

        expect(seen).toEqual(expect.arrayContaining(['Alpha', 'Gamma', undefined]))
        expect(seen).not.toContain('Beta')
        seen.length = 0
        await s.setAliases('Beta', ['Bet'])
        // Named for the registry, then unnamed; the block written to show the alias names it again.
        expect(seen.slice(0, 2)).toEqual(['Beta', undefined])
        expect(new Set(seen)).toEqual(new Set(['Beta', undefined]))
        off()
        await s.dispose()
    })

    it('a newly created page emits one targeted index change', async () => {
        // Registry additions have an exact concept. Treating the root-doc update as an
        // unnamed change promoted page creation to a full graph rebuild, leaving existing
        // editors with stale missing-link decorations until that walk completed.
        const relay = createLoopbackRelay()
        const s = await store(relay)
        const seen: Array<string | undefined> = []
        const off = s.onChange((change) => seen.push(change?.concept))

        await s.createPage('Seedlings')
        await vi.waitFor(() => expect(seen).toContain('Seedlings'))

        expect(seen).toEqual(['Seedlings'])
        off()
        await s.dispose()
    })

    it('ignores a semantically identical registry replay', async () => {
        const relay = createLoopbackRelay()
        const keyring = createGraphKeyring('g1')
        const cache = await openGraphCache(`g1-${++cacheSeq}`)
        const graph = createGraphSync({
            graphId: 'g1',
            rootDocId: ROOT,
            keyring,
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: 100 })
        await s.scan()
        await s.createPage('Alpha')
        const [docId, entry] = [...graph.registry().entries()][0]!
        graph.registry().set(docId, {
            ...entry,
            aliases: ['First', 'Second'],
        })
        await Promise.resolve()
        const changes = vi.fn()
        const documentSetChanges = vi.fn()
        s.onChange(changes)
        s.onDocumentsChanged(documentSetChanges)

        // A catch-up can replay a different Yjs struct that resolves to the same registry
        // identity. Alias order is not index content, so this is restored state rather than
        // a rename or membership change.
        graph.registry().set(docId, {
            ...entry,
            aliases: ['Second', 'First'],
        })
        await Promise.resolve()

        expect(changes).not.toHaveBeenCalled()
        expect(documentSetChanges).not.toHaveBeenCalled()
        await s.dispose()
        cache.dispose()
    })

    it('createPage on A surfaces in B listDocuments and rejects collisions', async () => {
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const b = await store(relay, keyring)

        await a.createPage('Shared Doc')
        await expect(a.createPage('shared doc')).rejects.toThrow() // case-insensitive collision
        await vi.waitFor(
            () => expect(b.listDocuments().map((d) => d.concept)).toContain('Shared Doc'),
            { timeout: 2000 },
        )

        await a.dispose()
        await b.dispose()
    })

    it('snapshotDocument fetches a page another device created, which this one has never held', async () => {
        // B has no cache row and no engine for the page. The change naming it is the index's
        // only cue, so the snapshot catches the document up from the relay; the text that
        // arrives names the page again, and that snapshot carries it.
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const b = await store(relay, keyring)
        const named = vi.fn()
        b.onChange((change) => named(change?.concept))

        await a.createPage('Remote', '- written on A')
        await vi.waitFor(() => expect(named).toHaveBeenCalledWith('Remote'), { timeout: 2000 })
        named.mockClear()
        await b.snapshotDocument('Remote')
        await vi.waitFor(() => expect(named).toHaveBeenCalledWith('Remote'), { timeout: 2000 })
        await vi.waitFor(async () => {
            expect((await b.snapshotDocument('Remote'))?.text).toBe('- written on A')
        }, { timeout: 2000 })

        await a.dispose()
        await b.dispose()
    })

    it('keeps words typed into a document before its text arrived, beside the text, on both devices', async () => {
        // An editor on a synced document binds the shared text at once, before this device has
        // read the document's history: typing then writes into the empty text. The history, when it
        // lands, merges with it rather than replacing it, so nothing typed is lost (2026-12-08; a
        // folder graph's buffer is replaced by its file's text, which is why its editor waits).
        // Where the words land is the merge's choice between two inserts at the start: before the
        // text, or after its last character, joined onto its last line ("- the bread bin- carrot").
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const b = await store(relay, keyring)
        await a.createPage('Remote', '- the bread bin')
        await vi.waitFor(() => expect(b.listDocuments().map((entry) => entry.concept)).toContain('Remote'), { timeout: 2000 })

        const text = b.getYText('Remote')!
        expect(text.toString()).toBe('')
        text.insert(0, '- carrot\n')
        const releaseB = b.retainDocument('Remote')
        await vi.waitFor(() => {
            expect(b.open('Remote').getText()).toContain('- the bread bin')
            expect(b.open('Remote').getText()).toContain('- carrot')
        }, { timeout: 2000 })
        const releaseA = a.retainDocument('Remote')
        await vi.waitFor(() => expect(a.open('Remote').getText()).toContain('- carrot'), { timeout: 2000 })
        expect(a.open('Remote').getText()).toBe(b.open('Remote').getText())

        releaseA()
        releaseB()
        await a.dispose()
        await b.dispose()
    })

    it('a rename made on another device is reported as a rename, not a removal', async () => {
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const b = await store(relay, keyring)
        await a.createPage('Project Alpha', '- the plan')
        await vi.waitFor(() => expect(b.listDocuments().map((d) => d.concept)).toContain('Project Alpha'), { timeout: 2000 })
        const renamedOnA = vi.fn()
        const renamedOnB = vi.fn()
        const removedOnB = vi.fn()
        a.onDocumentRenamed(renamedOnA)
        b.onDocumentRenamed(renamedOnB)
        b.onDocumentRemoved(removedOnB)

        await a.renamePage('Project Alpha', 'Project Apollo', { strategy: 'rewrite' })

        await vi.waitFor(() => expect(renamedOnB).toHaveBeenCalledWith('Project Alpha', 'Project Apollo'), { timeout: 2000 })
        expect(removedOnB).not.toHaveBeenCalled()
        expect(b.renamesObserved()).toEqual([{ from: 'Project Alpha', to: 'Project Apollo' }])
        // The renaming tab follows its own rename where it makes it.
        expect(renamedOnA).not.toHaveBeenCalled()
        expect(a.renamesObserved()).toEqual([])
        await a.dispose()
        await b.dispose()
    })

    it('a rename made while this device was away is among the renames its reopen observed', async () => {
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const cacheName = `renamed-away-${++cacheSeq}`
        const session = async () => {
            const cache = await openGraphCache(cacheName)
            const graph = createGraphSync({
                graphId: 'g1',
                rootDocId: ROOT,
                keyring,
                relayUrl: 'ws://loopback/sync',
                token: fixedSyncToken('t'),
                cache,
                connect: relay.connect,
                debounceMs: 5,
            })
            return { s: createServerDocumentStore(graph, { readyTimeoutMs: 100 }), graph, cache }
        }
        const first = await session()
        await first.s.scan()
        await first.s.createPage('Project Alpha', '- the plan')
        await first.graph.flushAll()
        await first.graph.awaitAcked({ stallMs: 1000 })
        await first.s.dispose()
        first.cache.dispose()

        const other = await store(relay, keyring)
        await vi.waitFor(() => expect(other.listDocuments().map((d) => d.concept)).toContain('Project Alpha'), { timeout: 2000 })
        await other.renamePage('Project Alpha', 'Project Apollo', { strategy: 'rewrite' })
        await other.dispose()

        const second = await session()
        await second.s.scan()
        expect(second.s.renamesObserved()).toEqual([{ from: 'Project Alpha', to: 'Project Apollo' }])
        await second.s.dispose()
        second.cache.dispose()
    })

    it('text edits on A reach B via subscribe; applyChange never notifies own subscribers', async () => {
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const b = await store(relay, keyring)
        await a.createPage('Doc')
        await vi.waitFor(() => expect(b.listDocuments().length).toBe(1), { timeout: 2000 })

        // B observes the remote edit — subscribe BEFORE A edits so the handler can't miss it.
        const docB = b.open('Doc')
        const releaseB = b.retainDocument('Doc')
        const remote = vi.fn()
        docB.subscribe(remote)

        const docA = a.open('Doc')
        const releaseA = a.retainDocument('Doc')
        const ownNotifications = vi.fn()
        docA.subscribe(ownNotifications)
        docA.applyChange({ from: 0, to: 0, insert: 'hello from A' })
        expect(docA.getText()).toBe('hello from A')

        await vi.waitFor(() => expect(docB.getText()).toBe('hello from A'), { timeout: 2000 })
        expect(remote).toHaveBeenCalled()
        // Echo contract: A's own applyChange must NOT have fired A's subscriber.
        expect(ownNotifications).not.toHaveBeenCalled()

        releaseA()
        releaseB()
        await a.dispose()
        await b.dispose()
    })

    it('hands an editor a Y.Text with line feeds only, and every device gets the change (ADR 0112)', async () => {
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const b = await store(relay, keyring)
        await a.createPage('Win')
        await vi.waitFor(() => expect(b.listDocuments().length).toBe(1), { timeout: 2000 })

        // Text written verbatim with Windows line endings, as an import from a CRLF source does.
        const docA = a.open('Win')
        const releaseA = a.retainDocument('Win')
        docA.applyChange({ from: 0, to: 0, insert: '- one\r\n- two\rthree\r\n' }, 'external')
        const docB = b.open('Win')
        const releaseB = b.retainDocument('Win')
        await vi.waitFor(() => expect(docB.getText()).toBe('- one\r\n- two\rthree\r\n'), { timeout: 2000 })

        // The editor on B binds to this Y.Text: CodeMirror holds line feeds only, so it must too.
        expect(b.getYText('Win')!.toString()).toBe('- one\n- two\nthree\n')
        await vi.waitFor(() => expect(docA.getText()).toBe('- one\n- two\nthree\n'), { timeout: 2000 })

        releaseA()
        releaseB()
        await a.dispose()
        await b.dispose()
    })

    it('an untouched peer stays deleted, while a later real edit explicitly restores it', async () => {
        const keyring = createGraphKeyring('g1')
        const relay = createLoopbackRelay()
        const a = await store(relay, keyring)
        const restored: string[] = []
        const b = await store(relay, keyring)

        await a.createPage('Contested')
        await vi.waitFor(() => expect(b.listDocuments().some((doc) => doc.concept === 'Contested')).toBe(true))
        const openOnB = b.open('Contested')
        const releaseB = b.retainDocument('Contested')
        const releaseA = a.retainDocument('Contested')
        openOnB.applyChange({ from: 0, to: 0, insert: 'before delete' })
        await vi.waitFor(() => expect(a.open('Contested').getText()).toBe('before delete'))

        await a.deleteDocument('Contested')
        await vi.waitFor(() => expect(b.listDocuments().some((doc) => doc.concept === 'Contested')).toBe(false))
        expect(openOnB.getText()).toBe('')

        const off = b.onDocumentsChanged(() => {
            if (b.listDocuments().some((doc) => doc.concept === 'Contested')) restored.push('Contested')
        })
        openOnB.applyChange({ from: 0, to: 0, insert: 'written after delete' })
        await vi.waitFor(() => expect(a.listDocuments().some((doc) => doc.concept === 'Contested')).toBe(true))
        await vi.waitFor(() => expect(a.open('Contested').getText()).toContain('written after delete'))
        expect(restored).toContain('Contested')
        off()
        releaseA()
        releaseB()

        await a.dispose()
        await b.dispose()
    })

    it('createJournal registers the day as a journal, seeded, and refuses a repeat', async () => {
        const relay = createLoopbackRelay()
        const s = await store(relay)
        expect(await s.createJournal('2026-07-14', 'first light')).toBe('2026-07-14')
        expect(s.listDocuments().filter((d) => d.kind === 'journal').map((d) => d.concept)).toEqual([
            '2026-07-14',
        ])
        expect(s.open('2026-07-14').getText()).toBe('first light')
        // The Draft that loses this race adopts the existing document instead (ADR 0050).
        await expect(s.createJournal('2026-07-14')).rejects.toThrow(/already exists/)
        await expect(s.createJournal('2026-02-30')).rejects.toThrow(/not a calendar day/)
        await s.dispose()
    })

    it('createPage refuses a day, registering nothing: a day is its journal entry\'s name (ADR 0056)', async () => {
        // A page registered under a day mirrors and exports to `pages/2026-09-01.md`.
        const relay = createLoopbackRelay()
        const s = await store(relay)
        await expect(s.createPage('2026-09-01', '- x')).rejects.toThrow('“2026-09-01” is a date')
        expect(s.listDocuments()).toEqual([])
        // A date-shaped name that is no day is an ordinary page.
        expect(await s.createPage('2026-13-45')).toBe('2026-13-45')
        await s.dispose()
    })

    it('onChange fires on document CONTENT edits, not only registry changes', async () => {
        const relay = createLoopbackRelay()
        const s = await store(relay)
        await s.createPage('Doc')
        const changes = vi.fn()
        s.onChange(changes)
        changes.mockClear()
        // Editing the document body must notify onChange (feeds the index + Local Mirror).
        s.open('Doc').applyChange({ from: 0, to: 0, insert: 'new content' })
        await vi.waitFor(() => expect(changes).toHaveBeenCalled())
        await s.dispose()
    })

    it('open throws for an unknown concept', async () => {
        const relay = createLoopbackRelay()
        const s = await store(relay)
        expect(() => s.open('Nonexistent')).toThrow(DocumentNotFoundError)
        await s.dispose()
    })
})

/**
 * `readTexts` is what a publish and a Local Mirror read through, so what it says a document
 * holds goes to a website or a folder. It reads from the Local Cache without starting a live
 * engine per document, which is right for cost, but a tab is told about live edits only to
 * the documents it is showing (graph-sync subscribes the retained set), so the cache of a
 * document nobody here has open is exactly as old as the last time this device looked at it.
 * A page edited from another device - or the Headless Client - while this tab was open used
 * to be believed from that stale row and published as it was (2026-09-20: nineteen posts
 * given `publications: [g9n-blog]` over MCP stayed "public but in no publication" in the
 * Publish tab until the graph was reopened).
 */
describe('readTexts against edits this tab was not subscribed to', () => {
    const ROOT_ID = ROOT
    let sequence = 0

    /** A device: its own Local Cache, reopened under the same name to come back warm. */
    async function device(
        relay: ReturnType<typeof createLoopbackRelay>,
        cacheName: string,
        keyring: ReturnType<typeof createGraphKeyring>,
        options: { connect?: (url: string) => TransportSocket; readyTimeoutMs?: number } = {},
    ) {
        const cache = await openGraphCache(cacheName)
        const graph = createGraphSync({
            graphId: 'g1',
            rootDocId: ROOT_ID,
            keyring,
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: options.connect ?? relay.connect,
            debounceMs: 5,
        })
        const s = createServerDocumentStore(graph, { readyTimeoutMs: options.readyTimeoutMs ?? 500 })
        await s.scan()
        return {
            store: s,
            graph,
            async close() {
                await s.dispose()
                cache.dispose()
            },
        }
    }

    /** Author `Alpha` on a device and get it acknowledged by the relay, then close that session. */
    async function author(relay: ReturnType<typeof createLoopbackRelay>, cacheName: string, keyring: ReturnType<typeof createGraphKeyring>) {
        const session = await device(relay, cacheName, keyring)
        await session.store.createPage('Alpha')
        session.store.open('Alpha').applyChange({ from: 0, to: 0, insert: 'old body' })
        await session.graph.flushAll()
        await session.graph.awaitAcked({ stallMs: 1000 })
        await session.close()
    }

    /** Edit `Alpha` from a second device with nothing in its cache, and get the edit acknowledged. */
    async function editElsewhere(relay: ReturnType<typeof createLoopbackRelay>, keyring: ReturnType<typeof createGraphKeyring>, insert: string) {
        const other = await device(relay, `other-${++sequence}`, keyring)
        const doc = other.store.open('Alpha')
        const release = other.store.retainDocument('Alpha')
        await vi.waitFor(() => expect(doc.getText()).toBe('old body'), { timeout: 2000 })
        doc.applyChange({ from: 0, to: 'old body'.length, insert })
        await other.graph.flushAll()
        await other.graph.awaitAcked({ stallMs: 1000 })
        release()
        await other.close()
    }

    it('returns the edit another device made while this tab held the document only in its cache', async () => {
        const relay = createLoopbackRelay()
        const keyring = createGraphKeyring('g1')
        const cacheName = `warm-${++sequence}`
        await author(relay, cacheName, keyring)

        // Same device, warm cache, a new session: the tab. `Alpha` is never opened here, so the
        // relay does not push the other device's edit to it.
        const tab = await device(relay, cacheName, keyring)
        await editElsewhere(relay, keyring, 'new body')

        const docId = tab.store.listIdentities().find((d) => d.concept === 'Alpha')!.docId
        const texts = await tab.store.readTexts([docId])

        expect(texts.get(docId)).toEqual({ text: 'new body', settled: true })
        await tab.close()
    })

    it('asks the relay one metadata question and starts no catch-up when nothing moved', async () => {
        const relay = createLoopbackRelay()
        const keyring = createGraphKeyring('g1')
        const cacheName = `quiet-${++sequence}`
        await author(relay, cacheName, keyring)

        const tab = await device(relay, cacheName, keyring)
        const docId = tab.store.listIdentities().find((d) => d.concept === 'Alpha')!.docId
        const before = relay.requestCounts()

        const texts = await tab.store.readTexts([docId])

        const after = relay.requestCounts()
        expect(texts.get(docId)).toEqual({ text: 'old body', settled: true })
        // The watermark diff is what makes the check affordable on every publish: one bounded
        // request per 512 documents, and a document whose sequence has not moved costs nothing more.
        expect(after.watermarks - before.watermarks).toBe(1)
        expect(after.catchup - before.catchup).toBe(0)
        await tab.close()
    })

    it('reports a document it knows is behind as unsettled when the catch-up does not arrive in time', async () => {
        const relay = createLoopbackRelay()
        const keyring = createGraphKeyring('g1')
        const cacheName = `stalled-${++sequence}`
        await author(relay, cacheName, keyring)
        await editElsewhere(relay, keyring, 'new body')

        // A relay that answers watermark checks but never the catch-up: the tab can tell the
        // document is behind, and must then say so rather than hand out the stale row.
        const tab = await device(relay, cacheName, keyring, {
            connect: (url) => {
                const socket = relay.connect(url)
                const send = socket.send.bind(socket)
                socket.send = (data) => {
                    const message = JSON.parse(data) as { type: string; docId?: string }
                    // The registry's own catch-up still has to go through, or `scan` never finishes.
                    if (message.type === 'catchup' && message.docId !== ROOT_ID) return
                    send(data)
                }
                return socket
            },
        })
        const docId = tab.store.listIdentities().find((d) => d.concept === 'Alpha')!.docId

        const texts = await tab.store.readTexts([docId], { timeoutMs: 200 })

        expect(texts.get(docId)?.settled).toBe(false)
        await tab.close()
    })
})

describe('ServerDocumentStore contracts', () => {
    it('lists journals newest first, then pages by name, each in its folder', async () => {
        const s = await store(createLoopbackRelay())
        await s.createJournal('2026-06-01')
        await s.createJournal('2026-06-03')
        await s.createPage('Kitchen')
        await s.createPage('Garden')

        expect(s.listDocuments().map((entry) => `${entry.subdir}/${entry.concept}`)).toEqual([
            'journals/2026-06-03',
            'journals/2026-06-01',
            'pages/Garden',
            'pages/Kitchen',
        ])
        await s.dispose()
    })

    it('registers a journal under its day without surrounding space', async () => {
        const s = await store(createLoopbackRelay())
        await s.createJournal(' 2026-06-01 ')
        expect(s.listDocuments().map((entry) => entry.concept)).toEqual(['2026-06-01'])
        await s.dispose()
    })

    it('replaces exactly the range a change names', async () => {
        const s = await store(createLoopbackRelay())
        await s.createPage('Garden', 'abcdef')
        const doc = s.open('Garden')
        const before = doc.getText()
        const at = before.indexOf('abcdef')

        doc.applyChange({ from: at + 2, to: at + 4, insert: 'X' })

        expect(doc.getText()).toBe(`${before.slice(0, at)}abXef${before.slice(at + 6)}`)
        await s.dispose()
    })

    it('keeps an external write out of the editor’s undo history, but not an editor’s write', async () => {
        const s = await store(createLoopbackRelay())
        await s.createPage('Garden', 'water the beans')
        const ytext = s.getYText('Garden')!
        const undo = new Y.UndoManager(ytext)
        const doc = s.open('Garden')

        doc.applyChange({ from: 0, to: 0, insert: '- ' }, 'external')
        expect(undo.undoStack).toHaveLength(0)
        doc.applyChange({ from: 0, to: 0, insert: '- ' })
        expect(undo.undoStack).toHaveLength(1)
        undo.destroy()
        await s.dispose()
    })

    it('reads no snapshot for a name it does not hold, and lists properties only when the block has some', async () => {
        const s = await store(createLoopbackRelay())
        await s.createPage('Garden', 'water the beans')
        await s.createPage('Kitchen', '---\nstatus: draft\n---\nbake the bread')

        await expect(s.snapshotDocument('Nowhere')).resolves.toBeNull()
        expect(await s.snapshotDocument('Garden')).not.toHaveProperty('properties')
        expect((await s.snapshotDocument('Kitchen'))?.properties).toEqual([expect.objectContaining({ key: 'status' })])
        await s.dispose()
    })

    it('counts each document that links to a page once, unless the caller already knows the figure', async () => {
        const s = await store(createLoopbackRelay())
        await s.createPage('Garden', 'water the beans')
        await s.createPage('Kitchen', '- see [[Garden]] and [[Garden]] again')
        await s.createPage('Shed', '- the [[Garden]] tools')
        await s.createPage('Barn', '- nothing here')

        expect((await s.planRename('Garden', 'Plot')).referencingDocuments).toBe(2)
        expect((await s.planRename('Garden', 'Plot', 7)).referencingDocuments).toBe(7)
        await s.dispose()
    })

    it('treats deleting a name it does not hold, and merging fewer than two documents, as nothing to do', async () => {
        const s = await store(createLoopbackRelay())
        await s.createPage('Garden', 'water the beans')
        await expect(s.deleteDocument('Nowhere')).resolves.toBeUndefined()
        const id = s.documentIdOf('Garden')!
        await expect(s.mergeDuplicates([id], new Map())).resolves.toBe('gone')
        expect(s.listDocuments().map((entry) => entry.concept)).toEqual(['Garden'])
        await s.dispose()
    })

    it('refuses aliases for a name it does not hold', async () => {
        const s = await store(createLoopbackRelay())
        await expect(s.setAliases('Nowhere', ['Plot'])).rejects.toBeInstanceOf(DocumentNotFoundError)
        await s.dispose()
    })

    it('stops telling a listener once it unsubscribes', async () => {
        const relay = createLoopbackRelay()
        const s = await store(relay)
        await s.createPage('Garden', 'water the beans')
        await s.createPage('Kitchen', 'bake the bread')
        const changed = vi.fn()
        const removed = vi.fn()
        const renamed = vi.fn()
        const content = vi.fn()
        const off = [s.onDocumentsChanged(changed), s.onDocumentRemoved(removed), s.onDocumentRenamed(renamed), s.onChange(content)]
        for (const stop of off) stop()

        await s.createPage('Shed')
        s.open('Garden').applyChange({ from: 0, to: 0, insert: '- ' })
        await s.renamePage('Garden', 'Plot', { strategy: 'rewrite' })
        await s.deleteDocument('Kitchen')
        await new Promise((resolve) => setTimeout(resolve, 30))

        expect(changed).not.toHaveBeenCalled()
        expect(removed).not.toHaveBeenCalled()
        expect(renamed).not.toHaveBeenCalled()
        expect(content).not.toHaveBeenCalled()
        await s.dispose()
    })
})

describe('ServerDocumentStore creating documents', () => {
    it('starts a day with no text when given none', async () => {
        const s = await store(createLoopbackRelay())
        await s.createJournal('2026-07-15')
        expect(s.open('2026-07-15').getText()).toBe('')
        await s.dispose()
    })

    it('seeds the text as given when it does not start with the template', async () => {
        const s = await store(createLoopbackRelay())
        await s.createJournal('2026-07-15', '- water the beans\n', { template: '## Morning\n' })
        expect(s.open('2026-07-15').getText()).toBe('- water the beans\n')
        await s.dispose()
    })

    it('seeds the template and the text after it as one text', async () => {
        const s = await store(createLoopbackRelay())
        await s.createJournal('2026-07-15', '## Morning\n- water the beans\n', { template: '## Morning\n' })
        expect(s.open('2026-07-15').getText()).toBe('## Morning\n- water the beans\n')
        await s.dispose()
    })

    it('creates one document when two calls start the same day or page at once', async () => {
        const s = await store(createLoopbackRelay())
        const days = await Promise.allSettled([s.createJournal('2026-07-15', 'first'), s.createJournal('2026-07-15', 'second')])
        expect(days.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
        expect(String((days.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/already exists/)
        const pages = await Promise.allSettled([s.createPage('Garden', 'first'), s.createPage('Garden', 'second')])
        expect(pages.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
        expect(String((pages.find((result) => result.status === 'rejected') as PromiseRejectedResult).reason)).toMatch(/A page for "Garden" already exists/)
        expect(s.listDocuments().map((entry) => entry.concept).sort()).toEqual(['2026-07-15', 'Garden'])
        // Asked again once the first has finished, it refuses before it waits on anything.
        await expect(s.createPage('Garden')).rejects.toThrow('A page for "Garden" already exists')
        await s.dispose()
    })
})

describe('ServerDocumentStore against a relay that is slow to answer', () => {
    async function storeOver(relay: ScriptedRelay, readyTimeoutMs: number) {
        const cache = await openGraphCache(`g1-slow-${++cacheSeq}`)
        const graph = createGraphSync({
            graphId: 'g1',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g1'),
            relayUrl: 'ws://relay',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        return createServerDocumentStore(graph, { readyTimeoutMs })
    }

    it('waits the ready timeout for the connection before reading the registry from the cache alone', async () => {
        const relay = createScriptedRelay()
        const s = await storeOver(relay, 2_000)
        let scanned = false
        const scanning = s.scan().then(() => (scanned = true))
        await vi.waitFor(() => expect(relay.sockets).toHaveLength(1))
        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(scanned).toBe(false)

        relay.latest().open()
        await scanning
        // Read to the relay's last page: confirmed, and still so once the connection is gone.
        relay.latest().drop()
        expect(await s.confirmRegistry(0)).toBe(true)
        await s.dispose()
    })

    it('says it cannot tell which documents are behind when the relay does not answer in time', async () => {
        const relay = createScriptedRelay({ autoOpen: true })
        const s = await storeOver(relay, 2_000)
        await s.scan()
        await expect(s.docsBehind(['018f47a0-7b5d-7cc5-b5c1-f0fbcde20001'], 50)).resolves.toBeNull()
        // The question went to the relay, and nothing answered it.
        expect(relay.latest().sentOfType('watermarks')).toHaveLength(1)
        await expect(s.docsBehind([], 50)).resolves.toEqual([])
        await s.dispose()
    })
})

describe('Document Versions before operations (ADR 0184)', () => {
    async function versionedStore() {
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`versions-${++cacheSeq}`)
        const graph = createGraphSync({
            graphId: 'g-versions',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-versions'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        const recorded: { docId: string; reason: string; text: string; title?: string }[] = []
        // Read inside the callback, which only runs once the store exists.
        const s: ReturnType<typeof createServerDocumentStore> = createServerDocumentStore(graph, {
            readyTimeoutMs: 100,
            recordVersion: (docId, reason, snapshot) => {
                const taken = snapshot ?? s.versionSnapshot(docId)
                recorded.push({ docId, reason, text: taken?.text ?? '<none>', title: taken?.identity.title })
            },
        })
        await s.scan()
        return { s, recorded }
    }

    it('records a document as it was, with its identity, before deleting it', async () => {
        const { s, recorded } = await versionedStore()
        await s.createPage('Garden', '- water the beans')
        const docId = s.documentIdOf('Garden')!
        await s.deleteDocument('Garden')
        expect(recorded).toEqual([{ docId, reason: 'before_delete', text: '- water the beans', title: 'Garden' }])
        expect(s.versionSnapshot(docId)).toBeNull()
    })

    it('records each document a rename changes, once, before it changes', async () => {
        const { s, recorded } = await versionedStore()
        await s.createPage('Garden', '- water the beans')
        await s.createPage('Kitchen', '- see [[Garden]] for herbs')
        await s.createPage('Hallway', '- nothing linked here')
        await s.renamePage('Garden', 'Plot', { strategy: 'rewrite' })
        const reasons = new Set(recorded.map((r) => r.reason))
        expect(reasons).toEqual(new Set(['before_rename']))
        const byTitle = Object.fromEntries(recorded.map((r) => [r.title, r.text]))
        expect(byTitle).toEqual({ Garden: '- water the beans', Kitchen: '- see [[Garden]] for herbs' })
    })

    it('records both documents of a rename that merges, before the survivor gains the other’s text', async () => {
        const { s, recorded } = await versionedStore()
        await s.createPage('Garden', '- water the beans')
        await s.createPage('Plot', '- dig the bed')
        await s.renamePage('Garden', 'Plot', { strategy: 'alias' })
        expect(s.documentIdOf('Garden')).toBe(s.documentIdOf('Plot'))
        const byTitle = Object.fromEntries(recorded.map((r) => [r.title, r.text]))
        expect(byTitle).toEqual({ Garden: '- water the beans', Plot: '- dig the bed' })
    })

    it('reads no version of a document it does not know', async () => {
        const { s } = await versionedStore()
        expect(s.versionSnapshot('00000000-0000-4000-8000-0000000000aa')).toBeNull()
    })
})

describe('restoring a Document Version (ADR 0184)', () => {
    async function versionedStore() {
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(`restore-${++cacheSeq}`)
        const graph = createGraphSync({
            graphId: 'g-restore',
            rootDocId: ROOT,
            keyring: createGraphKeyring('g-restore'),
            relayUrl: 'ws://loopback/sync',
            token: fixedSyncToken('t'),
            cache,
            connect: relay.connect,
            debounceMs: 5,
        })
        const recorded: { reason: string; text: string }[] = []
        // Read inside the callback, which only runs once the store exists.
        const s: ReturnType<typeof createServerDocumentStore> = createServerDocumentStore(graph, {
            readyTimeoutMs: 100,
            recordVersion: (docId, reason, snapshot) => recorded.push({ reason, text: (snapshot ?? s.versionSnapshot(docId))?.text ?? '<none>' }),
        })
        await s.scan()
        return { s, graph, recorded }
    }

    it('sets a live document to the version’s text, making a version of what it held first', async () => {
        const { s, recorded } = await versionedStore()
        await s.createPage('Garden', '- water the beans')
        const docId = s.documentIdOf('Garden')!
        const doc = s.open('Garden')
        doc.applyChange({ from: 0, to: doc.getText().length, insert: '- dig the bed' })

        const outcome = await s.restoreVersion(docId, { text: '- water the beans', identity: { kind: 'page', title: 'Garden', aliases: [] } })
        expect(outcome).toEqual({ kind: 'restored', concept: 'Garden' })
        expect(s.open('Garden').getText()).toBe('- water the beans')
        expect(recorded).toEqual([{ reason: 'before_restore', text: '- dig the bed' }])
    })

    it('keeps a renamed document’s current name when an older version is restored', async () => {
        const { s } = await versionedStore()
        await s.createPage('Garden', '- water the beans')
        const docId = s.documentIdOf('Garden')!
        await s.renamePage('Garden', 'Plot', { strategy: 'rewrite' })
        const outcome = await s.restoreVersion(docId, { text: '- water the beans', identity: { kind: 'page', title: 'Garden', aliases: [] } })
        expect(outcome).toEqual({ kind: 'restored', concept: 'Plot' })
        expect(s.documentIdOf('Plot')).toBe(docId)
        expect(s.documentIdOf('Garden')).toBeUndefined()
    })

    /** Two devices, so a test can wait until a delete has reached the relay as a person would. */
    async function devices() {
        const { device, eventually, textOf } = await import('./sync-device-fixture')
        const relay = createLoopbackRelay()
        const keyring = createGraphKeyring(`g-restore-${++cacheSeq}`)
        return { a: await device(relay, keyring), b: await device(relay, keyring), eventually, textOf }
    }

    it('brings a deleted document back with its name, aliases and kind', async () => {
        const { a, b, eventually, textOf } = await devices()
        await a.store.createPage('Garden', '- water the beans')
        const docId = a.store.documentIdOf('Garden')!
        await a.store.deleteDocument('Garden')
        await eventually(() => expect(b.store.listIdentities().some((d) => d.docId === docId)).toBe(false))

        const outcome = await a.store.restoreVersion(docId, { text: '- water the beans', identity: { kind: 'page', title: 'Garden', aliases: ['Allotment'] } })
        expect(outcome).toEqual({ kind: 'restored', concept: 'Garden' })
        expect(a.store.documentIdOf('Garden')).toBe(docId)
        expect(a.store.documentIdOf('Allotment')).toBe(docId)
        await eventually(async () => expect(await textOf(b, 'Garden')).toContain('- water the beans'))
    })

    it('asks for a new name when the deleted document’s name has been taken, then restores under it', async () => {
        const { a, b, eventually, textOf } = await devices()
        await a.store.createPage('Garden', '- water the beans')
        const docId = a.store.documentIdOf('Garden')!
        await a.store.deleteDocument('Garden')
        await eventually(() => expect(b.store.listIdentities().some((d) => d.docId === docId)).toBe(false))
        await a.store.createPage('Garden', '- a new garden')
        const version = { text: '- water the beans', identity: { kind: 'page' as const, title: 'Garden', aliases: [] } }

        expect(await a.store.restoreVersion(docId, version)).toEqual({ kind: 'name-taken', name: 'Garden' })
        expect(await a.store.restoreVersion(docId, version, { name: 'Old Garden' })).toEqual({ kind: 'restored', concept: 'Old Garden' })
        expect(a.store.documentIdOf('Old Garden')).toBe(docId)
        await eventually(async () => {
            expect(await textOf(b, 'Garden')).toBe('- a new garden')
            expect(await textOf(b, 'Old Garden')).toContain('- water the beans')
        })
    })

    it('brings a deleted document back on every device, after another device has deleted it', async () => {
        const { device, eventually, textOf } = await import('./sync-device-fixture')
        const relay = createLoopbackRelay()
        const keyring = createGraphKeyring('g-restore-two')
        const a = await device(relay, keyring)
        const b = await device(relay, keyring)
        await a.store.createPage('Garden', '- water the beans')
        const docId = a.store.documentIdOf('Garden')!
        await eventually(async () => expect(await textOf(b, 'Garden')).toBe('- water the beans'))

        // Deleted on B; A, which had it, hears of the delete.
        await b.store.deleteDocument('Garden')
        await eventually(() => expect(a.store.documentIdOf('Garden')).toBeUndefined())

        const outcome = await a.store.restoreVersion(docId, { text: '- water the beans', identity: { kind: 'page', title: 'Garden', aliases: [] } })
        expect(outcome).toEqual({ kind: 'restored', concept: 'Garden' })
        await eventually(async () => {
            expect(b.store.documentIdOf('Garden')).toBe(docId)
            expect(await textOf(b, 'Garden')).toBe('- water the beans')
        })
    })

    it('restores a deleted journal entry as the day it was', async () => {
        const { a, b, eventually } = await devices()
        await a.store.createJournal('2026-11-01', '- picked apples')
        const docId = a.store.documentIdOf('2026-11-01')!
        await a.store.deleteDocument('2026-11-01')
        await eventually(() => expect(b.store.listIdentities().some((d) => d.docId === docId)).toBe(false))
        const outcome = await a.store.restoreVersion(docId, { text: '- picked apples', identity: { kind: 'journal', date: '2026-11-01', aliases: [] } })
        expect(outcome).toEqual({ kind: 'restored', concept: '2026-11-01' })
        expect(a.store.listDocuments().find((d) => d.concept === '2026-11-01')?.kind).toBe('journal')
    })
})
