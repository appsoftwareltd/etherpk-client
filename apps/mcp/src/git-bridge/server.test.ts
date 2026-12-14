import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { connect as connectTcp, createServer as createTcp } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'

import { GIT_BRIDGE_MAX_MESSAGE, GIT_BRIDGE_PROTOCOL, challengeSchema, gitRequestSchema, handshakeProof, newNonce, tokenKey, welcomeSchema } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { OperationError } from './errors'
import { readFolders, serveFolders } from './folders'
import { type Pairing, createPairing } from './pairing'
import { type BridgeServer, isOwnHost, startServer } from './server'

const ORIGIN = 'https://notes.example.com'
let dir: string
let server: BridgeServer
let pairing: Pairing
let refused: string[]
let ran: unknown[]
/** What an operation waits for. */
let held: Promise<void>
let hashes: string[]

beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'git-bridge-server-'))
    writeFileSync(join(dir, 'a.md'), 'x')
    refused = []
    ran = []
    held = Promise.resolve()
    hashes = []
    pairing = createPairing({ hashes: () => hashes, add: async (hash) => void hashes.push(hash) })
    server = await startServer({
        port: 0,
        origins: new Set([ORIGIN]),
        folders: await readFolders([dir]),
        pairing,
        operations: {
            async run(_folder, asked) {
                ran.push(asked)
                await held
                if (asked.op === 'push') throw new OperationError('push-refused', 'origin moved')
                return { done: asked.op }
            },
        },
        onRefused: (why) => refused.push(why),
    })
})
afterEach(async () => {
    await server.close()
    rmSync(dir, { recursive: true, force: true })
})

/** Every listener on the port is on a loopback address. Linux says so in /proc, and elsewhere the test above does. */
function isLoopbackOnly(port: number): boolean {
    if (process.platform !== 'linux') return true
    const listening = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap((path) => readFileSync(path, 'utf8').split('\n').slice(1).map((row) => row.trim().split(/\s+/)).filter((row) => row[3] === '0A').map((row) => row[1].split(':')))
    const own = listening.filter(([, hex]) => Number.parseInt(hex, 16) === port).map(([address]) => address)
    return own.length > 0 && own.every((address) => address === '0100007F' || address === '00000000000000000000000001000000')
}

interface Line {
    socket: WebSocket
    /** The nonce the Git Bridge opened with. */
    challenge: string
    next(): Promise<Record<string, unknown> | 'closed'>
    send(message: unknown): void
}
async function connect(headers: Record<string, string> = {}, origin: string | null = ORIGIN): Promise<Line | 'refused'> {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}`, { headers, ...(origin === null ? {} : { origin }) })
    const waiting: Array<Record<string, unknown> | 'closed'> = []
    const wake: Array<() => void> = []
    const put = (value: Record<string, unknown> | 'closed') => {
        waiting.push(value)
        wake.shift()?.()
    }
    socket.on('message', (data) => put(JSON.parse(data.toString())))
    socket.on('close', () => put('closed'))
    const opened = await new Promise<boolean>((resolve) => {
        socket.once('open', () => resolve(true))
        socket.once('error', () => resolve(false))
    })
    if (!opened) return 'refused'
    const next = async () => {
        if (waiting.length === 0) await new Promise<void>((resolve) => wake.push(resolve))
        return waiting.shift()!
    }
    const challenge = challengeSchema.parse(await next())
    return { socket, challenge: challenge.nonce, send: (message) => socket.send(typeof message === 'string' ? message : JSON.stringify(message)), next }
}
/** The hello of a Client that holds `token`, for this line's challenge. */
async function hello(at: Line, token: string, nonce = newNonce()) {
    return { type: 'hello', protocol: GIT_BRIDGE_PROTOCOL, nonce, proof: await handshakeProof(await tokenKey(token), 'client', server.port, at.challenge, nonce) }
}
const line = async () => (await connect()) as Line
async function paired(): Promise<{ at: Line; token: string; folder: string }> {
    const at = await line()
    at.send({ type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: pairing.start() })
    const welcome = welcomeSchema.parse(await at.next())
    if (welcome.type !== 'paired') throw new Error(welcome.type)
    return { at, token: welcome.token, folder: welcome.folders[0].id }
}

describe('who may connect', () => {
    it('takes a connection from an allowed origin under its own host name, and no other', async () => {
        expect(await connect()).not.toBe('refused')
        expect(await connect({}, 'https://evil.example')).toBe('refused')
        expect(await connect({}, `${ORIGIN}.evil.example`)).toBe('refused')
        expect(await connect({}, 'null')).toBe('refused')
        expect(await connect({}, null)).toBe('refused')
        // A page whose own name resolves to this device (DNS rebinding).
        expect(await connect({ host: `notes.example.com:${server.port}` })).toBe('refused')
        expect(refused).toHaveLength(5)
    })

    it('knows its own host names by port', () => {
        for (const host of ['127.0.0.1:80', 'localhost:80', '[::1]:80', 'LOCALHOST:80']) expect(isOwnHost(host, 80), host).toBe(true)
        for (const host of [undefined, '', 'localhost', 'localhost:81', 'localhost.evil:80', 'example.com:80', '127.0.0.1:80@evil']) expect(isOwnHost(host, 80), String(host)).toBe(false)
    })

    it('serves nothing over HTTP and says nothing of itself', async () => {
        const answer = await new Promise<{ status: number; headers: object; body: string }>((resolve, reject) => {
            request({ host: '127.0.0.1', port: server.port, path: '/', headers: { origin: ORIGIN } }, (response) => {
                let body = ''
                response.on('data', (chunk) => (body += chunk))
                response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }))
            })
                .on('error', reject)
                .end()
        })
        expect(answer).toMatchObject({ status: 404, body: '' })
        expect(Object.keys(answer.headers)).not.toContain('access-control-allow-origin')
    })
})

describe('the first message', () => {
    it('pairs with the code and gives a token whose proof opens the next connection', async () => {
        const { token, folder } = await paired()
        const again = await line()
        const nonce = newNonce()
        again.send(await hello(again, token, nonce))
        const welcome = await again.next()
        expect(welcome).toMatchObject({ type: 'welcome', folders: [{ id: folder, hooks: false }] })
        // And the Git Bridge proves it holds the token too, for this port and these nonces.
        expect((welcome as { proof: string }).proof).toBe(await handshakeProof(await tokenKey(token), 'bridge', server.port, again.challenge, nonce))
    })

    it('opens every connection with a new challenge, so a hello heard on one opens no other', async () => {
        const { token } = await paired()
        const first = await line()
        const heard = await hello(first, token)
        const second = await line()
        expect(second.challenge).not.toBe(first.challenge)
        second.send(heard)
        expect(await second.next()).toEqual({ type: 'refused', reason: 'token' })
    })

    it('refuses a wrong token, a wrong code, no code and another protocol, and closes', async () => {
        await paired()
        for (const [made, reason] of [
            [(at: Line) => hello(at, 'not-the-token'), 'token'],
            [async () => ({ type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: 'ABCDEFGH' }), 'code-expired'],
            [async (at: Line) => ({ ...(await hello(at, 'x')), protocol: 99 }), 'protocol'],
        ] as const) {
            const at = await line()
            at.send(await made(at))
            expect(await at.next()).toEqual({ type: 'refused', reason })
            expect(await at.next()).toBe('closed')
        }
        pairing.start()
        const at = await line()
        at.send({ type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: 'ZZZZZZZZ' })
        expect(await at.next()).toEqual({ type: 'refused', reason: 'code' })
    })

    it('closes on anything else, and runs nothing before it', async () => {
        // The hello of protocol 1, which sent the token itself, among them.
        for (const message of ['', 'not json', '{}', { id: 1, request: { op: 'status', folder: 'x', ignored: false } }, '[]', 'null', { type: 'hello', protocol: GIT_BRIDGE_PROTOCOL, token: 'x' }]) {
            const at = await line()
            at.send(message)
            expect(await at.next()).toBe('closed')
        }
        expect(ran).toEqual([])
    })

    it('tells the folder\'s name and probe, and never its path', async () => {
        const at = await line()
        at.send({ type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: pairing.start() })
        const welcome = JSON.stringify(await at.next())
        expect(welcome).not.toContain(dir)
        expect(welcome).toContain('"a.md"')
    })
})

describe('a request', () => {
    it('is answered by its id, a failure with its code', async () => {
        const { at, folder } = await paired()
        at.send({ id: 7, request: { op: 'fetch', folder } })
        expect(await at.next()).toEqual({ id: 7, ok: true, result: { done: 'fetch' } })
        at.send({ id: 8, request: { op: 'push', folder } })
        expect(await at.next()).toEqual({ id: 8, ok: false, error: { code: 'push-refused', detail: 'origin moved', names: [], count: null } })
    })

    it('for a folder that was not named, or of a shape it does not know, runs nothing', async () => {
        const { at, folder } = await paired()
        at.send({ id: 1, request: { op: 'fetch', folder: 'another' } })
        expect(await at.next()).toMatchObject({ id: 1, ok: false, error: { code: 'unknown-folder' } })
        for (const bad of [{ op: 'exec', folder, args: ['x'] }, { op: 'stage', folder, paths: ['../x'] }, { op: 'stage', folder, paths: ['.git/config'] }, { op: 'switch', folder, branch: '--orphan' }, { op: 'blob', folder, rev: '--x', path: 'a' }]) {
            expect(gitRequestSchema.safeParse(bad).success).toBe(false)
            at.send({ id: 2, request: bad })
            expect(await at.next()).toMatchObject({ id: 2, ok: false, error: { code: 'bad-request' } })
        }
        expect(ran).toEqual([])
    })
})

describe('the mark of a folder', () => {
    it('is written into the folder a paired connection names, and taken away, with no operation run', async () => {
        const { at, folder } = await paired()
        at.send({ id: 1, request: { op: 'mark', folder } })
        const marked = (await at.next()) as { ok: boolean; result: { path: string; value: string } }
        expect(marked).toMatchObject({ id: 1, ok: true, result: { path: '.etherpk-folder-check' } })
        expect(readFileSync(join(dir, marked.result.path), 'utf8')).toBe(marked.result.value)
        at.send({ id: 2, request: { op: 'unmark', folder } })
        expect(await at.next()).toEqual({ id: 2, ok: true, result: null })
        expect(existsSync(join(dir, marked.result.path))).toBe(false)
        expect(ran).toEqual([])
    })
})

describe('what a connection may ask of the Git Bridge', () => {
    it('listens on this device alone', async () => {
        const { networkInterfaces } = await import('node:os')
        const others = Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((each) => !each.internal && each.family === 'IPv4')
        for (const { address } of others) {
            const reached = await new Promise<boolean>((resolve) => {
                const socket = connectTcp({ host: address, port: server.port }, () => (socket.destroy(), resolve(true)))
                socket.once('error', () => resolve(false))
            })
            expect(reached, address).toBe(false)
        }
        // A device with no network but its own says nothing here.
        expect(isLoopbackOnly(server.port)).toBe(true)
    })

    it('listens on both of this device\'s addresses, or not at all', async () => {
        // A browser may reach localhost by either, so the other must not be somebody else's.
        const other = createTcp()
        const free = await new Promise<boolean>((resolve) => other.once('error', () => resolve(false)).listen(0, '::1', () => resolve(true)))
        if (!free) return
        const { port } = other.address() as { port: number }
        await expect(startServer({ port, origins: new Set(), folders: [], pairing, operations: { run: async () => null } })).rejects.toMatchObject({ code: 'EADDRINUSE' })
        // And it lets go of the one it had.
        const again = createTcp()
        await new Promise<void>((resolve, reject) => again.once('error', reject).listen(port, '127.0.0.1', () => resolve()))
        again.close()
        other.close()
    })

    it('is ended by unpair, when it is open too', async () => {
        const { at, folder } = await paired()
        hashes.length = 0
        at.send({ id: 1, request: { op: 'fetch', folder } })
        expect(await at.next()).toBe('closed')
        expect(ran).toEqual([])
    })

    it('is 64 requests at once and no more', async () => {
        const { at, folder } = await paired()
        let release = () => {}
        held = new Promise((resolve) => (release = resolve))
        for (let id = 0; id < 66; id++) at.send({ id, request: { op: 'fetch', folder } })
        expect([await at.next(), await at.next()]).toMatchObject([{ id: 64, error: { code: 'busy' } }, { id: 65, error: { code: 'busy' } }])
        release()
        expect(await at.next()).toMatchObject({ id: 0, ok: true })
    })

    it('is one message of 32 MB and no more', async () => {
        const { at } = await paired()
        at.send(' '.repeat(GIT_BRIDGE_MAX_MESSAGE + 1))
        expect(await at.next()).toBe('closed')
    })

    it('is a first message within ten seconds', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        try {
            const at = await line()
            await vi.advanceTimersByTimeAsync(9_900)
            expect(at.socket.readyState).toBe(WebSocket.OPEN)
            await vi.advanceTimersByTimeAsync(200)
            expect(await at.next()).toBe('closed')
        } finally {
            vi.useRealTimers()
        }
    })

    it('is one of 32 at a time', async () => {
        const open = await Promise.all(Array.from({ length: 32 }, () => connect()))
        expect(open).not.toContain('refused')
        expect(await connect()).toBe('refused')
        expect(refused).toEqual(['too many connections'])
    })
})

describe('the folders a browser is told of', () => {
    it('leave out one that cannot be read, and the code is not lost for it', async () => {
        const gone = mkdtempSync(join(tmpdir(), 'git-bridge-server-'))
        const folders = await readFolders([gone, dir])
        await server.close()
        rmSync(gone, { recursive: true })
        const left: string[] = []
        server = await startServer({ port: 0, origins: new Set([ORIGIN]), folders, pairing, operations: { run: async () => null }, onLeftOut: (folder) => left.push(folder.path) })
        const at = await line()
        at.send({ type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: pairing.start() })
        expect(await at.next()).toMatchObject({ type: 'paired', folders: [{ id: folders[1].id, number: 2, parent: null }] })
        expect(left).toEqual([folders[0].path])
    })

    it('say which folder each of two that look the same is in, and nothing more of their paths', async () => {
        const both = ['here', 'there'].map((name) => join(dir, name, 'notes'))
        for (const each of both) {
            mkdirSync(each, { recursive: true })
            writeFileSync(join(each, 'plan.md'), 'one')
        }
        const told = await serveFolders(await readFolders([...both, dir]), () => {})
        expect(told.map(({ name, parent, number }) => [name, parent, number])).toEqual([['notes', 'here', 1], ['notes', 'there', 2], [told[2].name, null, 3]])
        expect(JSON.stringify(told)).not.toContain(dir)
    })
})
