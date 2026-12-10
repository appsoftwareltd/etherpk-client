import { describe, expect, it } from 'vitest'

import type { GraphKeyring } from '#lib/crypto/index.js'
import type { GraphRecord } from '#lib/storage/graph-registry.js'
import type { QuickNoteJournalSessionDeps } from '#lib/sync/quick-note-session.js'
import type { SyncedGraphConnection } from '#lib/sync/synced-graph-access.js'

import { landShareDirectly, routeShare, shareNamesFor, type DirectShareRoute, type ShareLandingDeps } from './share-landing'

const note = { id: 'n1', text: 'Ring the dentist', createdAt: 1_700_000_000_000 }
const keyring: GraphKeyring = { graphId: 'g1', epochs: [{ epochId: 1, key: new Uint8Array(32) }] }
const connection = {
    api: {} as SyncedGraphConnection['api'],
    origin: 'https://sync.example.com',
    serverBaseUrl: 'https://sync.example.com',
    relayUrl: 'wss://sync.example.com/sync',
    token: async () => 't',
} satisfies SyncedGraphConnection

const synced: GraphRecord = { id: 'g1', name: 'Synced', backend: 'server', createdAt: 1, handle: { rootDocId: 'root-1' } }
const folder: GraphRecord = { id: 'f1', name: 'Folder', backend: 'filesystem', createdAt: 1, handle: {} }
const direct: DirectShareRoute = { kind: 'direct', graphId: 'g1', rootDocId: 'root-1', keyring, connection }
/** A synced record that names the account it belongs to, as every record from the Graphs page does. */
const scoped: GraphRecord = { ...synced, serverScope: { serverOrigin: 'https://sync.example.com', principalId: 'member-1' } }

/** Where a session wrote the note. */
const placed = { id: 'n1', document: '2026-12-10', line: 0, fingerprint: null, concept: null }

function deps(overrides: Partial<ShareLandingDeps> = {}): ShareLandingDeps & { sessions: QuickNoteJournalSessionDeps[]; keyringReads: number } {
    const sessions: QuickNoteJournalSessionDeps[] = []
    const d = {
        sessions,
        keyringReads: 0,
        connection: () => connection,
        keyring: async () => {
            d.keyringReads += 1
            return keyring
        },
        session: async (sessionDeps: QuickNoteJournalSessionDeps) => {
            sessions.push(sessionDeps)
            return { synced: true, placed }
        },
        ...overrides,
    }
    return d
}

describe('routeShare: how a share to this graph would land, worked out before Add', () => {
    it('hands a folder graph to the workspace without reading any keys: its notes file has one writer, the open folder', async () => {
        const d = deps()
        expect(await routeShare(folder, d)).toEqual({ kind: 'handoff', reason: 'folder' })
        expect(d.keyringReads).toBe(0)
    })

    it('hands over when the device has no sync connection', async () => {
        expect(await routeShare(synced, deps({ connection: () => null }))).toEqual({ kind: 'handoff', reason: 'no-sync' })
    })

    it('hands over when the vault is locked here or holds no keyring for the graph, so the workspace can prompt', async () => {
        expect(await routeShare(synced, deps({ keyring: async () => null }))).toEqual({ kind: 'handoff', reason: 'locked' })
    })

    it('names a direct write with everything the session needs: the root doc, the keyring and the connection', async () => {
        expect(await routeShare(synced, deps())).toEqual(direct)
    })

    it('names the person the record belongs to, whose own Quick Notes the share joins (ADR 0159)', async () => {
        expect(await routeShare(scoped, deps())).toEqual({ ...direct, memberKey: 'member-1' })
    })

    it('hands over naming the failure when the keys cannot be read', async () => {
        const failing = deps({
            keyring: async () => {
                throw new Error('envelope authentication failed')
            },
        })
        expect(await routeShare(synced, failing)).toEqual({ kind: 'handoff', reason: 'failed', error: 'envelope authentication failed' })
    })

    it('never rejects: a connection that cannot be read from storage is a hand-off naming the failure', async () => {
        const unreadable = deps({
            connection: () => {
                throw new Error('storage is disabled')
            },
        })
        expect(await routeShare(synced, unreadable)).toEqual({ kind: 'handoff', reason: 'failed', error: 'storage is disabled' })
    })

    it('refuses a synced record whose handle carries no root doc id, rather than opening nothing', async () => {
        const broken: GraphRecord = { ...synced, handle: {} }
        expect(await routeShare(broken, deps())).toEqual({ kind: 'handoff', reason: 'failed', error: 'The graph record names no root document.' })
    })
})

describe('landShareDirectly: the direct write over a resolved route', () => {
    it('writes over a session built from the route, and reports how far it got', async () => {
        const d = deps()
        const saved: string[] = []
        const landing = await landShareDirectly(direct, note, d, { onSaved: () => saved.push('saved'), device: 'device-a' })
        expect(landing).toEqual({ kind: 'added', synced: true, placed })
        // The note is written into the journal by the device that wrote it (ADR 0230).
        expect(d.sessions[0].device).toBe('device-a')
        expect(d.sessions).toHaveLength(1)
        expect(d.sessions[0]).toMatchObject({ graphId: 'g1', rootDocId: 'root-1', keyring, relayUrl: 'wss://sync.example.com/sync' })
        expect(typeof d.sessions[0].token).toBe('function')
        // The keys were read when the route was worked out, not again at Add.
        expect(d.keyringReads).toBe(0)
    })

    it('hands the session the person’s member key, and none when the route has none, so the note joins the shared array', async () => {
        const d = deps()
        await landShareDirectly({ ...direct, memberKey: 'member-1' }, note, d)
        await landShareDirectly(direct, note, d)
        expect(d.sessions[0].memberKey).toBe('member-1')
        expect(d.sessions[1].memberKey).toBeUndefined()
    })

    it("hands the caller's abort signal to the session, so Open graph can end the sync wait", async () => {
        const d = deps()
        const controller = new AbortController()
        await landShareDirectly(direct, note, d, { signal: controller.signal })
        expect(d.sessions[0].signal).toBe(controller.signal)
    })

    it('carries a saved-but-not-synced outcome through unchanged', async () => {
        expect(await landShareDirectly(direct, note, deps({ session: async () => ({ synced: false, placed: null }) }))).toEqual({ kind: 'added', synced: false, placed: null })
    })

    it('hands over on any failure before the note is saved, naming the failure', async () => {
        const failing = deps({
            session: async () => {
                throw new Error('relay refused')
            },
        })
        expect(await landShareDirectly(direct, note, failing)).toEqual({ kind: 'handoff', reason: 'failed', error: 'relay refused' })
    })

    it('never hands over once the note is saved: a failure after that point is a sync problem, not a lost share', async () => {
        const savedThenFailed = deps({
            session: async (_deps, _note, hooks) => {
                hooks?.onSaved?.()
                throw new Error('ack timed out')
            },
        })
        expect(await landShareDirectly(direct, note, savedThenFailed)).toEqual({ kind: 'added', synced: false, placed: null })
    })
})

describe('shareNamesFor: the names the page may show before anything is pressed', () => {
    const names = { concepts: [], fileUnder: ['Shopping'] }
    const reads: unknown[][] = []
    const namesDeps = (unlocked: boolean) => ({
        unlocked: () => unlocked,
        read: async (...args: unknown[]) => {
            reads.push(args)
            return names
        },
    })

    it("reads a synced graph's names from this device when its vault is unlocked here, for the record's member", async () => {
        reads.length = 0
        expect(await shareNamesFor(scoped, namesDeps(true))).toBe(names)
        expect(reads).toEqual([['g1', 'root-1', 'member-1']])
    })

    it('shows none for a graph locked here, a folder graph, or a record with no server', async () => {
        reads.length = 0
        expect(await shareNamesFor(scoped, namesDeps(false))).toEqual({ concepts: [], fileUnder: [] })
        expect(await shareNamesFor(folder, namesDeps(true))).toEqual({ concepts: [], fileUnder: [] })
        expect(await shareNamesFor(synced, namesDeps(true))).toEqual({ concepts: [], fileUnder: [] })
        expect(reads).toEqual([])
    })

    it('shows none when the copy on this device will not read', async () => {
        const failing = { unlocked: () => true, read: async () => Promise.reject(new Error('storage is unavailable')) }
        expect(await shareNamesFor(scoped, failing)).toEqual({ concepts: [], fileUnder: [] })
    })
})
