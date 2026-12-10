import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createGraphKeyring } from '#lib/crypto/index.js'

import { createGraphSync, type TransportSocket } from './graph-sync'
import { openGraphCache } from './local-cache'
import { createLoopbackRelay } from './loopback-relay'
import { createServerDocumentStore } from '#lib/storage/synced/server-document-store.js'

import { addQuickNoteOverSession, addQuickNoteToJournalOverSession } from './quick-note-session'
import { fixedSyncToken } from './sync-token'

const ROOT = '018f47a0-7b5d-7cc5-b5c1-f0fbcde10000'
const note = { id: 'n1', text: 'Ring the dentist', createdAt: 1_700_000_000_000 }

let counter = 0
/** A graph id no other test has a cache under. */
const freshGraph = () => `g-share-${Math.floor(performance.now() * 1000)}-${counter++}`

/** A relay that accepts the connection attempt and never opens the socket. */
function neverOpens(): TransportSocket {
    return { send() {}, close() {}, onOpen() {}, onMessage() {}, onClose() {} }
}

/** What a second device sees of the graph: its quick notes after catching up with the relay. */
async function notesOnAnotherDevice(
    relay: ReturnType<typeof createLoopbackRelay>,
    graphId: string,
    keyring: ReturnType<typeof createGraphKeyring>,
    memberKey?: string,
) {
    const cache = await openGraphCache(`${graphId}-other`)
    const other = createGraphSync({ graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), cache, connect: relay.connect, debounceMs: 5 })
    try {
        await other.ready()
        await other.connected()
        await other.rootCaughtUp()
        return memberKey ? other.quickNotesOf(memberKey).list() : other.quickNotes().list()
    } finally {
        other.dispose()
        cache.dispose()
    }
}

describe('addQuickNoteOverSession', () => {
    it('writes the note into the root doc, gets it acknowledged, and another device reads it back', async () => {
        const relay = createLoopbackRelay()
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)
        const seen: string[] = []

        const result = await addQuickNoteOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), connect: relay.connect, debounceMs: 5 },
            note,
            { onSaved: () => seen.push('saved') },
        )

        expect(result).toEqual({ synced: true })
        // "Saved" was reported before the ack came back, not after.
        expect(seen).toEqual(['saved'])
        expect(await notesOnAnotherDevice(relay, graphId, keyring)).toEqual([note])
        // The relay only ever saw ciphertext.
        expect(relay.allEnvelopes().some((e) => e.includes('dentist'))).toBe(false)
    })

    it('writes into the sharing person’s own Quick Notes when the session names them, never the shared array (ADR 0159)', async () => {
        const relay = createLoopbackRelay()
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)

        const result = await addQuickNoteOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), connect: relay.connect, debounceMs: 5, memberKey: 'm1' },
            note,
        )

        expect(result).toEqual({ synced: true })
        expect(await notesOnAnotherDevice(relay, graphId, keyring, 'm1')).toEqual([note])
        expect(await notesOnAnotherDevice(relay, graphId, keyring)).toEqual([])
    })

    it('reports saved-but-not-synced when the relay never opens, within the connect timeout, and the note replays on the next session', async () => {
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)
        const started = performance.now()

        const result = await addQuickNoteOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://never/sync', token: fixedSyncToken('t'), connect: neverOpens, connectTimeoutMs: 100, debounceMs: 5 },
            note,
        )

        expect(result).toEqual({ synced: false })
        expect(performance.now() - started).toBeLessThan(2_000)

        // The durable outbox holds it: a later engine over the same cache, against a relay that
        // does open, ships it without being asked - what the workspace's next open does.
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(graphId)
        const later = createGraphSync({ graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), cache, connect: relay.connect, debounceMs: 5 })
        try {
            await later.ready()
            await later.connected()
            await expect(later.awaitAcked({ stallMs: 2_000 })).resolves.toEqual({ settled: true, outstanding: 0 })
        } finally {
            later.dispose()
            cache.dispose()
        }
        expect(await notesOnAnotherDevice(relay, graphId, keyring)).toEqual([note])
    })

    it('reports saved-but-not-synced when the relay stores the append but never acknowledges it', async () => {
        const relay = createLoopbackRelay({ ackAppends: false })
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)

        const result = await addQuickNoteOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), connect: relay.connect, ackStallMs: 150, debounceMs: 5 },
            note,
        )

        expect(result).toEqual({ synced: false })
    })
})

describe('addQuickNoteOverSession: cancelling the wait', () => {
    it('stops waiting for the relay when the signal aborts, keeps the note durable, and reports it unsynced', async () => {
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)
        const controller = new AbortController()
        const started = performance.now()

        const pending = addQuickNoteOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://never/sync', token: fixedSyncToken('t'), connect: neverOpens, connectTimeoutMs: 10_000, debounceMs: 5, signal: controller.signal },
            note,
            { onSaved: () => controller.abort() },
        )

        expect(await pending).toEqual({ synced: false })
        // Well inside the ten-second connect timeout: the abort ended the wait, not the clock.
        expect(performance.now() - started).toBeLessThan(2_000)

        const relay = createLoopbackRelay()
        expect(await notesOnAnotherDevice(relay, graphId, keyring)).toEqual([])
        const cache = await openGraphCache(graphId)
        const later = createGraphSync({ graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), cache, connect: relay.connect, debounceMs: 5 })
        try {
            await later.ready()
            await later.connected()
            await expect(later.awaitAcked({ stallMs: 2_000 })).resolves.toEqual({ settled: true, outstanding: 0 })
        } finally {
            later.dispose()
            cache.dispose()
        }
        expect(await notesOnAnotherDevice(relay, graphId, keyring)).toEqual([note])
    })
})

/** What a second device reads of one journal entry, after catching up with the relay. */
async function entryOnAnotherDevice(relay: ReturnType<typeof createLoopbackRelay>, graphId: string, keyring: ReturnType<typeof createGraphKeyring>, day: string) {
    const cache = await openGraphCache(`${graphId}-reader-${counter++}`)
    const other = createGraphSync({ graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), cache, connect: relay.connect, debounceMs: 5 })
    const store = createServerDocumentStore(other, { readyTimeoutMs: 2_000 })
    try {
        await store.scan()
        await store.confirmRegistry(2_000)
        if (!store.documentIdOf(day)) return null
        await store.holdCurrent(day)
        return store.open(day).getText()
    } finally {
        await store.dispose()
        cache.dispose()
    }
}

/** Another device starts the day's entry holding `text`, and the relay acknowledges it. */
async function entryWrittenElsewhere(relay: ReturnType<typeof createLoopbackRelay>, graphId: string, keyring: ReturnType<typeof createGraphKeyring>, day: string, text: string) {
    const cache = await openGraphCache(`${graphId}-writer-${counter++}`)
    const other = createGraphSync({ graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), cache, connect: relay.connect, debounceMs: 5 })
    const store = createServerDocumentStore(other, { readyTimeoutMs: 2_000 })
    try {
        await store.scan()
        await store.confirmRegistry(2_000)
        await store.createJournal(day, text)
        await other.flushAll()
        await other.awaitAcked({ stallMs: 2_000 })
    } finally {
        await store.dispose()
        cache.dispose()
    }
}

/** The relay, with every catch-up of a document other than the root left unanswered. */
function relayWithoutDocumentCatchUp(relay: ReturnType<typeof createLoopbackRelay>) {
    return (url: string): TransportSocket => {
        const socket = relay.connect(url)
        return {
            send(data) {
                const message = JSON.parse(data) as { type?: string; docId?: string }
                if (message.type === 'catchup' && message.docId !== ROOT) return
                socket.send(data)
            },
            close: () => socket.close(),
            onOpen: (cb) => socket.onOpen(cb),
            onMessage: (cb) => socket.onMessage(cb),
            onClose: (cb) => socket.onClose(cb),
        }
    }
}

describe('addQuickNoteToJournalOverSession (ADR 0230)', () => {
    const dayOf = () => '2026-12-10'

    it('writes the note into the journal of its day, under its concept, and leaves nothing held', async () => {
        const relay = createLoopbackRelay()
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)
        const result = await addQuickNoteToJournalOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), connect: relay.connect, debounceMs: 5, memberKey: 'm1', device: 'device-a', dayOf },
            { ...note, under: 'Garden' },
        )
        expect(result).toMatchObject({ synced: true, placed: { id: 'n1', document: '2026-12-10', line: 1, concept: 'Garden' } })
        expect(await entryOnAnotherDevice(relay, graphId, keyring, '2026-12-10')).toBe('- [[Garden]]\n  - Ring the dentist\n')
        expect(await notesOnAnotherDevice(relay, graphId, keyring, 'm1')).toEqual([])
    })

    it('leaves the note held, carrying this device, when the relay never opens', async () => {
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)
        const result = await addQuickNoteToJournalOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://never/sync', token: fixedSyncToken('t'), connect: neverOpens, connectTimeoutMs: 100, debounceMs: 5, memberKey: 'm1', device: 'device-a', dayOf },
            note,
        )
        expect(result).toEqual({ synced: false, placed: null })
        const relay = createLoopbackRelay()
        const cache = await openGraphCache(graphId)
        const later = createGraphSync({ graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), cache, connect: relay.connect, debounceMs: 5 })
        try {
            await later.ready()
            await later.connected()
            await later.awaitAcked({ stallMs: 2_000 })
        } finally {
            later.dispose()
            cache.dispose()
        }
        expect(await notesOnAnotherDevice(relay, graphId, keyring, 'm1')).toEqual([{ ...note, device: 'device-a' }])
    })

    it('leaves the note held, and writes nothing, when the entry of its day cannot be caught up in time', async () => {
        const relay = createLoopbackRelay()
        const graphId = freshGraph()
        const keyring = createGraphKeyring(graphId)
        await entryWrittenElsewhere(relay, graphId, keyring, '2026-12-10', '- water the beans\n')
        const result = await addQuickNoteToJournalOverSession(
            { graphId, rootDocId: ROOT, keyring, relayUrl: 'ws://loopback/sync', token: fixedSyncToken('t'), connect: relayWithoutDocumentCatchUp(relay), debounceMs: 5, memberKey: 'm1', device: 'device-a', dayOf, readyTimeoutMs: 200 },
            note,
        )
        expect(result.placed).toBeNull()
        expect(await entryOnAnotherDevice(relay, graphId, keyring, '2026-12-10')).toBe('- water the beans\n')
        expect(await notesOnAnotherDevice(relay, graphId, keyring, 'm1')).toEqual([{ ...note, device: 'device-a' }])
    }, 20_000)
})
