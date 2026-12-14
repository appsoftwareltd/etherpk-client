import { afterEach, describe, expect, it, vi } from 'vitest'

import { GIT_BRIDGE_PROTOCOL, handshakeProof, tokenKey } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { GitBridgeFailure, BridgeGone, type BridgeConnection, type BridgeSocket, connectBridge } from './connection'
import { createBridgeMemory } from './bridge-memory'

function fakeSocket() {
    const sent: unknown[] = []
    let closed = false
    const socket: BridgeSocket = {
        send: (text) => void sent.push(JSON.parse(text)),
        close: () => {
            closed = true
        },
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
    }
    const urls: string[] = []
    return {
        sent,
        urls,
        isClosed: () => closed,
        open: (url: string) => (urls.push(url), socket),
        opened: () => socket.onopen?.(undefined as never),
        say: (message: unknown) => socket.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) }),
        drop: () => socket.onclose?.(undefined as never),
        fail: () => socket.onerror?.(undefined as never),
    }
}
const folder = { id: 'f', name: 'notes', hooks: false, probe: { names: 'x', files: {} }, parent: null, number: 1 }
const CHALLENGE = 'c'.repeat(43)

/** The listener opens with its challenge, and the Client answers once its proof is made. */
async function challenged(at: ReturnType<typeof fakeSocket>, nonce = CHALLENGE): Promise<void> {
    at.opened()
    at.say({ type: 'challenge', protocol: GIT_BRIDGE_PROTOCOL, nonce })
    await vi.waitFor(() => expect(at.sent).toHaveLength(1))
}
/** The welcome of a Git Bridge that holds `token`, for what the Client sent. */
async function welcomeFor(at: ReturnType<typeof fakeSocket>, token: string, port = 47_180, challenge = CHALLENGE) {
    const { nonce } = at.sent[0] as { nonce: string }
    return { type: 'welcome', folders: [folder], proof: await handshakeProof(await tokenKey(token), 'bridge', port, challenge, nonce) }
}

async function opened(): Promise<{ at: ReturnType<typeof fakeSocket>; connection: BridgeConnection }> {
    const at = fakeSocket()
    const outcome = connectBridge(47_180, { token: 't' }, at.open)
    await challenged(at)
    at.say(await welcomeFor(at, 't'))
    const done = await outcome
    if (done.kind !== 'open') throw new Error(done.kind)
    return { at, connection: done.connection }
}
afterEach(() => vi.useRealTimers())

describe('connecting', () => {
    it('reaches a loopback address by its port, and never sends the token: it proves it for the challenge and the port', async () => {
        const { at } = await opened()
        expect(at.urls).toEqual(['ws://127.0.0.1:47180'])
        const hello = at.sent[0] as { nonce: string; proof: string }
        expect(hello).toMatchObject({ type: 'hello', protocol: GIT_BRIDGE_PROTOCOL })
        expect(hello.proof).toBe(await handshakeProof(await tokenKey('t'), 'client', 47_180, CHALLENGE, hello.nonce))
        expect(JSON.stringify(at.sent)).not.toContain('"t"')
    })

    it('says nothing to a listener that does not open with a challenge', async () => {
        const at = fakeSocket()
        const outcome = connectBridge(47_180, { token: 't' }, at.open)
        at.opened()
        at.say({ type: 'welcome', folders: [folder], proof: '0'.repeat(64) })
        expect(await outcome).toEqual({ kind: 'unreachable' })
        expect(at.sent).toEqual([])
        expect(at.isClosed()).toBe(true)
    })

    it('believes no listener that cannot prove it holds the token, and makes a new nonce each time', async () => {
        const forged = fakeSocket()
        const outcome = connectBridge(47_180, { token: 't' }, forged.open)
        await challenged(forged)
        // A program on another port, passing on a proof the Git Bridge made there.
        forged.say(await welcomeFor(forged, 't', 47_181))
        expect(await outcome).toEqual({ kind: 'unreachable' })
        expect(forged.isClosed()).toBe(true)

        const again = fakeSocket()
        void connectBridge(47_180, { token: 't' }, again.open)
        await challenged(again)
        expect((again.sent[0] as { nonce: string }).nonce).not.toBe((forged.sent[0] as { nonce: string }).nonce)
    })

    it('pairs with a code and gives the token back', async () => {
        const at = fakeSocket()
        const outcome = connectBridge(1, { code: 'ABCD-EFGH' }, at.open)
        await challenged(at)
        expect(at.sent).toEqual([{ type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: 'ABCD-EFGH' }])
        at.say({ type: 'paired', token: 'fresh', folders: [] })
        expect(await outcome).toMatchObject({ kind: 'open', token: 'fresh' })
    })

    it('says why it could not', async () => {
        const refused = fakeSocket()
        const first = connectBridge(1, { code: 'x' }, refused.open)
        await challenged(refused)
        refused.say({ type: 'refused', reason: 'code-expired' })
        expect(await first).toEqual({ kind: 'refused', reason: 'code-expired' })
        expect(refused.isClosed()).toBe(true)

        for (const end of ['fail', 'drop'] as const) {
            const at = fakeSocket()
            const outcome = connectBridge(1, { token: 't' }, at.open)
            at[end]()
            expect(await outcome).toEqual({ kind: 'unreachable' })
        }
        const odd = fakeSocket()
        const other = connectBridge(1, { token: 't' }, odd.open)
        await challenged(odd)
        odd.say('not a Git Bridge')
        expect(await other).toEqual({ kind: 'unreachable' })
        expect(await connectBridge(1, { token: 't' }, () => { throw new DOMException('no', 'SecurityError') })).toEqual({ kind: 'unreachable' })
    })

    it('gives up on a line that never answers', async () => {
        vi.useFakeTimers()
        const at = fakeSocket()
        const outcome = connectBridge(1, { token: 't' }, at.open, 50)
        await vi.advanceTimersByTimeAsync(60)
        expect(await outcome).toEqual({ kind: 'unreachable' })
    })
})

describe('a request', () => {
    it('is settled by the answer with its id, in whatever order they come', async () => {
        const { at, connection } = await opened()
        const first = connection.request({ op: 'branches', folder: 'f' })
        const second = connection.request({ op: 'fetch', folder: 'f' })
        at.say({ id: 2, ok: true, result: { ignored: true } })
        at.say({ id: 1, ok: true, result: { current: 'main', names: ['main'] } })
        expect(await second).toBeNull()
        expect(await first).toEqual({ current: 'main', names: ['main'] })
    })

    it('fails with the Git Bridge\'s reason, or when the answer is not of the shape it should be', async () => {
        const { at, connection } = await opened()
        const refused = connection.request({ op: 'push', folder: 'f' })
        at.say({ id: 1, ok: false, error: { code: 'push-refused', detail: 'x', names: [], count: null } })
        await expect(refused).rejects.toMatchObject({ error: { code: 'push-refused' } })
        const odd = connection.request({ op: 'status', folder: 'f', ignored: true })
        at.say({ id: 2, ok: true, result: { branch: 7 } })
        await expect(odd).rejects.toBeInstanceOf(GitBridgeFailure)
        // Noise and answers nobody waits for change nothing.
        at.say('noise')
        at.say({ id: 99, ok: true, result: null })
    })

    it('fails when the line closes under it, and after', async () => {
        const { at, connection } = await opened()
        const closed = vi.fn()
        connection.onClose(closed)
        const waiting = connection.request({ op: 'pull', folder: 'f' })
        at.drop()
        await expect(waiting).rejects.toBeInstanceOf(BridgeGone)
        await expect(waiting).rejects.toMatchObject({ disconnected: false })
        await expect(connection.request({ op: 'pull', folder: 'f' })).rejects.toBeInstanceOf(BridgeGone)
        expect(closed).toHaveBeenCalledTimes(1)
    })

    it('says whether it was closed at this end', async () => {
        const { connection } = await opened()
        const waiting = connection.request({ op: 'pull', folder: 'f' })
        connection.close()
        await expect(waiting).rejects.toMatchObject({ disconnected: true })
    })
})

describe('what the browser keeps', () => {
    it('is the token, the port and the folder chosen, and nothing of it after it is forgotten', () => {
        const store = new Map<string, string>()
        const memory = createBridgeMemory({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) })
        expect([memory.token(), memory.port()]).toEqual([null, 47_180])
        memory.keep('t', 5_000)
        memory.choose('here', 'there')
        expect([memory.token(), memory.port(), memory.chosen('here')]).toEqual(['t', 5_000, 'there'])
        memory.forget()
        expect([memory.token(), memory.chosen('here')]).toEqual([null, null])
        store.set('etherpk-git-bridge', '{"port": 1, "token": 4}')
        expect([memory.token(), memory.port()]).toEqual([null, 47_180])
        store.set('etherpk-git-bridge', 'broken')
        expect(memory.token()).toBeNull()
    })

    it('is which folders are inside a repository too, after the token is forgotten', () => {
        const store = new Map<string, string>()
        const memory = createBridgeMemory({ getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) })
        memory.setInside('here', true)
        memory.setInside('there', true)
        memory.setInside('there', false)
        memory.forget()
        expect([memory.inside('here'), memory.inside('there')]).toEqual([true, false])
        store.set('etherpk-git-bridge', '{"inside": {"here": true}}')
        expect(memory.inside('here')).toBe(false)
    })

    it('survives a browser that keeps nothing', () => {
        const memory = createBridgeMemory({ getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } })
        memory.keep('t', 5_000)
        expect(memory.token()).toBeNull()
        expect(createBridgeMemory(undefined).port()).toBe(47_180)
    })
})
