/**
 * The [[Git Bridge]]'s listener: a WebSocket on a loopback address that answers one paired Client
 * (ADR 0202, decision 3).
 *
 * Any web page can open a connection to a loopback port, and any program on the device can, so a
 * connection proves itself three times before it is asked for anything: the `Host` it used is this
 * listener's, its `Origin` is one the person allowed, and its first message proves it holds the
 * token, for the challenge this listener opened with. The token itself is never sent (see the
 * handshake in the protocol), and the welcome proves this listener holds it too.
 */
import { type IncomingMessage, type Server, createServer } from 'node:http'
import type { Duplex } from 'node:stream'

import { type WebSocket, WebSocketServer } from 'ws'

import { type Challenge, GIT_BRIDGE_MAX_MESSAGE, GIT_BRIDGE_PROTOCOL, type Refusal, type ReplyEnvelope, type ServedFolder, type Welcome, handshakeProof, helloSchema, newNonce, requestEnvelopeSchema } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { OperationError } from './errors'
import { type Folder, serveFolders } from './folders'
import { type Marks, createMarks } from './mark'
import { type Operations, toOperationError } from './operations'
import type { Pairing } from './pairing'

export interface BridgeServerOptions {
    port: number
    origins: ReadonlySet<string>
    folders: readonly Folder[]
    pairing: Pairing
    operations: Operations
    /** The marks that prove which folder a Client has open (mark.ts). */
    marks?: Marks
    /** A browser was paired, or a code was used up: the terminal says so. */
    onPaired?(): void
    onRefused?(why: string): void
    /** A folder that could not be read, so no browser is told of it. */
    onLeftOut?(folder: Folder, why: Error): void
}

const LOOPBACK = ['127.0.0.1', '::1'] as const
const NO_IPV6 = new Set(['EADDRNOTAVAIL', 'EAFNOSUPPORT'])
const HELLO_TIMEOUT_MS = 10_000
const MAX_CONNECTIONS = 32
/** Requests one connection may have waiting. */
const MAX_PENDING = 64

/** The `Host` values that name this listener. Any other is a page that resolved its own name to this device. */
export function isOwnHost(host: string | undefined, port: number): boolean {
    return host !== undefined && [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(host.toLowerCase())
}

export interface BridgeServer {
    port: number
    close(): Promise<void>
}

export async function startServer(options: BridgeServerOptions): Promise<BridgeServer> {
    const marks = options.marks ?? createMarks()
    const sockets = new WebSocketServer({ noServer: true, maxPayload: GIT_BRIDGE_MAX_MESSAGE, perMessageDeflate: false })
    const servers: Server[] = []
    let port = options.port

    function refuse(socket: Duplex, why: string): void {
        options.onRefused?.(why)
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    }

    function onUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
        socket.on('error', () => {})
        const origin = request.headers.origin
        if (!isOwnHost(request.headers.host, port)) return refuse(socket, 'a connection under another host name')
        if (origin === undefined || !options.origins.has(origin)) return refuse(socket, `a connection from ${origin ?? 'a program that named no origin'}`)
        if (sockets.clients.size >= MAX_CONNECTIONS) return refuse(socket, 'too many connections')
        sockets.handleUpgrade(request, socket, head, (client) => accept(client))
    }

    function accept(client: WebSocket): void {
        const send = (message: Challenge | Welcome | ReplyEnvelope) => {
            if (client.readyState === client.OPEN) client.send(JSON.stringify(message))
        }
        client.on('error', () => client.terminate())
        const waiting = setTimeout(() => client.terminate(), HELLO_TIMEOUT_MS)
        client.once('close', () => clearTimeout(waiting))
        // A new nonce for each connection, so a hello heard on one opens no other.
        const challenge = newNonce()
        send({ type: 'challenge', protocol: GIT_BRIDGE_PROTOCOL, nonce: challenge })
        client.once('message', (data, binary) => {
            clearTimeout(waiting)
            void (async () => {
                const greeting = binary ? null : await greet(data.toString(), challenge)
                if (greeting === null) return client.close(1008)
                send(greeting.welcome)
                if (greeting.key === null) return client.close(1008)
                serve(client, greeting.key, send)
            })().catch((error: Error) => {
                options.onRefused?.(`a connection that could not be answered: ${error.message}`)
                client.terminate()
            })
        })
    }

    /** The answer to a first message, with the key of the token that holds the connection open. */
    async function greet(text: string, challenge: string): Promise<{ welcome: Welcome; key: string | null } | null> {
        const refuse = (reason: Refusal) => ({ welcome: { type: 'refused' as const, reason }, key: null })
        const parsed = helloSchema.safeParse(parseJson(text))
        if (!parsed.success) return null
        const hello = parsed.data
        if (hello.protocol !== GIT_BRIDGE_PROTOCOL) return refuse('protocol')
        if (hello.type === 'hello') {
            const key = await options.pairing.provedBy(hello.proof, port, challenge, hello.nonce)
            if (key === null) return refuse('token')
            const proof = await handshakeProof(key, 'bridge', port, challenge, hello.nonce)
            return { welcome: { type: 'welcome', folders: await folders(), proof }, key }
        }
        const outcome = await options.pairing.tryCode(hello.code)
        if (outcome.kind !== 'paired') return refuse(outcome.kind === 'wrong' ? 'code' : 'code-expired')
        options.onPaired?.()
        return { welcome: { type: 'paired', token: outcome.token, folders: await folders() }, key: outcome.key }
    }

    const folders = (): Promise<ServedFolder[]> => serveFolders(options.folders, (folder, why) => options.onLeftOut?.(folder, why))

    function serve(client: WebSocket, key: string, send: (message: ReplyEnvelope) => void): void {
        let pending = 0
        client.on('message', (data, binary) => {
            const parsed = binary ? null : requestEnvelopeSchema.safeParse(parseJson(data.toString()))
            // Not a request this version knows. Without an id there is nothing to answer.
            if (!parsed?.success) {
                const id = (parseJson(data.toString()) as { id?: unknown } | null)?.id
                if (typeof id === 'number') send({ id, ok: false, error: new OperationError('bad-request').toWire() })
                return
            }
            const { id, request } = parsed.data
            if (pending >= MAX_PENDING) return send({ id, ok: false, error: new OperationError('busy').toWire() })
            pending++
            void (async () => {
                try {
                    // `unpair` ends a connection that is open too.
                    if (!options.pairing.holds(key)) return client.close(1008)
                    const folder = options.folders.find((each) => each.id === request.folder)
                    if (!folder) throw new OperationError('unknown-folder')
                    const result = request.op === 'mark' ? await marks.mark(folder) : request.op === 'unmark' ? await marks.unmark(folder) : await options.operations.run(folder, request)
                    send({ id, ok: true, result })
                } catch (error) {
                    send({ id, ok: false, error: toOperationError(error).toWire() })
                } finally {
                    pending--
                }
            })()
        })
    }

    for (const host of LOOPBACK) {
        const server = createServer((_request, response) => {
            // Nothing is served over HTTP, and no header says what this is.
            response.writeHead(404).end()
        })
        server.on('upgrade', onUpgrade)
        try {
            await new Promise<void>((resolve, reject) => {
                server.once('error', reject)
                server.listen(port, host, () => resolve())
            })
        } catch (error) {
            // A device with no IPv6 has only the first. Another program on the port is not that.
            if (host === '::1' && NO_IPV6.has((error as NodeJS.ErrnoException).code ?? '')) continue
            for (const each of servers) each.close()
            throw error
        }
        port = (server.address() as { port: number }).port
        servers.push(server)
    }

    return {
        port,
        async close() {
            for (const client of sockets.clients) client.terminate()
            await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
        },
    }
}

function parseJson(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}
