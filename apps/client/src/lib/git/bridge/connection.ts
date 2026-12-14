/**
 * The Client's end of the line to the [[Git Bridge]]: a WebSocket to a loopback address, opened with
 * a pairing code once and with the token it was swapped for from then on (ADR 0202). Every answer is
 * checked against the protocol's schemas before anything reads it.
 *
 * The token never leaves the page. Any program on the device can listen on the port while the Git
 * Bridge is stopped, so the Client waits for the listener's challenge, answers with a proof made
 * with the token for that challenge and this port, and believes nothing until the listener has
 * proved it holds the token too (the handshake in the protocol).
 */
import {
    GIT_BRIDGE_PROTOCOL,
    type GitBridgeError,
    type GitOp,
    type GitRequest,
    type GitResult,
    type Hello,
    type Refusal,
    type ServedFolder,
    challengeSchema,
    gitResultSchemas,
    handshakeProof,
    newNonce,
    replyEnvelopeSchema,
    tokenKey,
    welcomeSchema,
} from '@appsoftwareltd/etherpk-shared/git-bridge'

/** What is needed of a WebSocket, so a test can stand in for one. */
export interface BridgeSocket {
    send(text: string): void
    close(): void
    onopen: ((event: never) => void) | null
    onmessage: ((event: { data: unknown }) => void) | null
    onclose: ((event: never) => void) | null
    onerror: ((event: never) => void) | null
}

export type OpenSocket = (url: string) => BridgeSocket

export class GitBridgeFailure extends Error {
    constructor(readonly error: GitBridgeError) {
        super(error.detail || error.code)
    }
}

/** The line closed under a request: the Git Bridge stopped, the device slept, or EtherPK disconnected. */
export class BridgeGone extends Error {
    constructor(
        message: string,
        readonly disconnected = false,
    ) {
        super(message)
    }
}

export interface BridgeConnection {
    readonly folders: readonly ServedFolder[]
    request<R extends GitRequest>(request: R): Promise<GitResult<R['op']>>
    onClose(listener: () => void): void
    close(): void
}

export type ConnectOutcome = { kind: 'open'; connection: BridgeConnection; token: string | null } | { kind: 'unreachable' } | { kind: 'refused'; reason: Refusal }

/** How long a connection may take to answer. Chrome can ask the person about the local network meanwhile. */
const OPEN_TIMEOUT_MS = 60_000
/** Longer than the Git Bridge gives its slowest command. */
const REQUEST_TIMEOUT_MS = 330_000

const browserSocket: OpenSocket = (url) => new WebSocket(url) as unknown as BridgeSocket

const parseJson = (data: unknown): unknown => {
    if (typeof data !== 'string') return null
    try {
        return JSON.parse(data)
    } catch {
        return null
    }
}

export function connectBridge(port: number, by: { token: string } | { code: string }, open: OpenSocket = browserSocket, timeoutMs = OPEN_TIMEOUT_MS): Promise<ConnectOutcome> {
    return new Promise((resolve) => {
        let socket: BridgeSocket
        try {
            // The address is fixed here: a page, a setting or a message names only the port.
            socket = open(`ws://127.0.0.1:${port}`)
        } catch {
            return resolve({ kind: 'unreachable' })
        }
        const timer = setTimeout(() => settle({ kind: 'unreachable' }), timeoutMs)
        let settled = false
        function settle(outcome: Exclude<ConnectOutcome, { kind: 'open' }>): void {
            if (settled) return
            settled = true
            clearTimeout(timer)
            socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
            socket.close()
            resolve(outcome)
        }
        /** What the Client said after the challenge, to check the welcome against. */
        let said: { challenge: string; nonce: string } | null = null

        async function answer(challenge: string): Promise<void> {
            const nonce = newNonce()
            const hello: Hello = 'token' in by ? { type: 'hello', protocol: GIT_BRIDGE_PROTOCOL, nonce, proof: await handshakeProof(await tokenKey(by.token), 'client', port, challenge, nonce) } : { type: 'pair', protocol: GIT_BRIDGE_PROTOCOL, code: by.code }
            if (settled) return
            said = { challenge, nonce }
            socket.send(JSON.stringify(hello))
        }

        async function welcomed(data: unknown): Promise<void> {
            const welcome = welcomeSchema.safeParse(parseJson(data))
            if (!welcome.success || said === null) return settle({ kind: 'unreachable' })
            if (welcome.data.type === 'refused') return settle({ kind: 'refused', reason: welcome.data.reason })
            if (welcome.data.type === 'welcome' && 'token' in by) {
                const expected = await handshakeProof(await tokenKey(by.token), 'bridge', port, said.challenge, said.nonce)
                if (welcome.data.proof !== expected) {
                    console.warn(`[git] the program listening on port ${port} could not prove it is the Git Bridge this browser was paired with`)
                    return settle({ kind: 'unreachable' })
                }
            }
            if (settled) return
            settled = true
            clearTimeout(timer)
            const token = welcome.data.type === 'paired' ? welcome.data.token : null
            // The connection takes the socket's handlers from here.
            resolve({ kind: 'open', connection: createConnection(socket, welcome.data.folders), token })
        }

        socket.onerror = () => settle({ kind: 'unreachable' })
        socket.onclose = () => settle({ kind: 'unreachable' })
        // The listener speaks first. Until it has, nothing is sent.
        socket.onmessage = (event) => {
            const challenge = challengeSchema.safeParse(parseJson(event.data))
            if (!challenge.success || challenge.data.protocol !== GIT_BRIDGE_PROTOCOL) return settle({ kind: 'unreachable' })
            socket.onmessage = (next) => {
                socket.onmessage = null
                void welcomed(next.data)
            }
            void answer(challenge.data.nonce).catch(() => settle({ kind: 'unreachable' }))
        }
    })
}

function createConnection(socket: BridgeSocket, folders: readonly ServedFolder[]): BridgeConnection {
    interface Waiting {
        op: GitOp
        resolve(result: unknown): void
        reject(error: Error): void
        timer: ReturnType<typeof setTimeout>
    }
    const waiting = new Map<number, Waiting>()
    const listeners: Array<() => void> = []
    let next = 1
    let closed = false

    const take = (id: number) => {
        const held = waiting.get(id)
        if (held) clearTimeout(held.timer)
        waiting.delete(id)
        return held
    }

    function end(disconnected: boolean): void {
        if (closed) return
        closed = true
        socket.onmessage = socket.onclose = socket.onerror = socket.onopen = null
        socket.close()
        for (const id of [...waiting.keys()]) take(id)?.reject(new BridgeGone('The line closed.', disconnected))
        for (const listener of listeners) listener()
    }

    socket.onopen = null
    socket.onclose = () => end(false)
    socket.onerror = () => end(false)
    socket.onmessage = (event) => {
        const reply = replyEnvelopeSchema.safeParse(parseJson(event.data))
        if (!reply.success) return
        const held = take(reply.data.id)
        if (!held) return
        if (!reply.data.ok) return held.reject(new GitBridgeFailure(reply.data.error))
        const schema = gitResultSchemas[held.op as keyof typeof gitResultSchemas]
        if (schema === undefined) return held.resolve(null)
        const result = schema.safeParse(reply.data.result)
        if (result.success) held.resolve(result.data)
        else held.reject(new GitBridgeFailure({ code: 'failed', detail: 'The Git Bridge answered in a way EtherPK does not know. Update the Git Bridge.', names: [], count: null }))
    }

    return {
        folders,
        request(request) {
            if (closed) return Promise.reject(new BridgeGone('The line is closed.'))
            return new Promise((resolve, reject) => {
                const id = next++
                const timer = setTimeout(() => {
                    take(id)
                    reject(new GitBridgeFailure({ code: 'timeout', detail: '', names: [], count: null }))
                }, REQUEST_TIMEOUT_MS)
                waiting.set(id, { op: request.op, resolve: resolve as (result: unknown) => void, reject, timer })
                socket.send(JSON.stringify({ id, request }))
            })
        },
        onClose(listener) {
            if (closed) listener()
            else listeners.push(listener)
        },
        close: () => end(true),
    }
}
