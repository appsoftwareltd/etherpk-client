/**
 * The frame's end of the messages between an extension's frame and the Client (ADR 0236): what the
 * [[Frame Runtime]] builds `context` on. A call is posted and answered once, a function among a
 * call's arguments is kept under a number the Client runs it by, and a value the extension reads at
 * once is a copy the Client pushes at each change.
 *
 * It is given how to post and is told what arrives, so it is tested without a frame.
 */
import { FRAME_ARGS_MAX, type FrameMessage, type PageMessage, isFrameData, withCallbacks } from '../frame-protocol'

/** What EtherPK takes in a call or an answer, said when it is given something else. */
const TAKES = 'EtherPK takes text, numbers, true and false, lists, plain objects and bytes, not a Date, a Map, a Set or an object of a class'

type Callback = (...args: unknown[]) => unknown

export interface RuntimeBridge {
    /** Call a method of the API. Rejects with the Client's words when the Client refuses or the method fails. */
    call<T = unknown>(method: string, ...args: unknown[]): Promise<T>
    /**
     * Call a method that adds something, such as a Command or a listener. Returns the way to take it
     * back. A refusal is written to the console, since what adds returns at once.
     */
    add(method: string, ...args: unknown[]): () => void
    /** As `add`, for a caller that wants to hear a refusal itself: `refused` is told why, in place of the console. */
    addHeard(method: string, args: readonly unknown[], refused: (error: unknown) => void): () => void
    /** A copied value, as the Client last pushed it. */
    copy<T>(key: string): T | undefined
    /** Change a copy here, ahead of the Client's push: what the extension just wrote reads back at once. */
    setCopy(key: string, value: unknown): void
    /** Hear a copy change. Returns the unsubscribe. */
    onCopy(key: string, listener: (value: unknown) => void): () => void
}

export interface RuntimeBridgeEnd extends RuntimeBridge {
    /** Take a message from the Client. `init` is the caller's to read: this takes the rest. */
    receive(message: PageMessage): void
    /** Start the copies from what the Client handed over. */
    setCopies(copies: Record<string, unknown>): void
}

export function createRuntimeBridge(post: (message: FrameMessage) => void, report: (text: string, error: unknown) => void = (text, error) => console.error(text, error)): RuntimeBridgeEnd {
    let nextCall = 0
    let nextCallback = 0
    let nextRegistration = 0
    const calls = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
    const callbacks = new Map<number, Callback>()
    const copies = new Map<string, unknown>()
    const listeners = new Map<string, Set<(value: unknown) => void>>()

    /** Post a call, with each function among `args` kept as a callback. Answers the numbers of those callbacks. */
    function send(method: string, args: unknown[]): { answered: Promise<unknown>; kept: number[] } {
        const id = nextCall++
        const kept: number[] = []
        const data = withCallbacks(args, (callback) => {
            const number = nextCallback++
            callbacks.set(number, callback)
            kept.push(number)
            return number
        })
        // The Client drops a message holding anything else, so it is refused here, where the extension hears why.
        if (data.length > FRAME_ARGS_MAX || !isFrameData(data)) {
            for (const number of kept) callbacks.delete(number)
            return { answered: Promise.reject(new Error(`context.${method} was given something EtherPK does not take. ${TAKES}.`)), kept: [] }
        }
        const answered = new Promise<unknown>((resolve, reject) => calls.set(id, { resolve, reject }))
        try {
            post({ type: 'call', id, method, args: data })
        } catch (error) {
            calls.delete(id)
            for (const number of kept) callbacks.delete(number)
            return { answered: Promise.reject(new Error(`context.${method} was given something that cannot be sent to EtherPK: ${error instanceof Error ? error.message : String(error)}`)), kept: [] }
        }
        return { answered, kept }
    }

    function invoked(id: number, callback: number, args: unknown[]): void {
        const answer = (value: unknown) => {
            // What EtherPK does not take is answered as nothing, as a value that cannot be sent is, and said here.
            if (!isFrameData(value)) {
                report(`[extension] a function EtherPK called answered with something EtherPK does not take, so EtherPK was told it answered nothing. ${TAKES}.`, value)
                value = undefined
            }
            try {
                post({ type: 'answer', id, ok: true, value })
            } catch {
                // What the callback answered cannot be sent: the Client is told it answered nothing.
                post({ type: 'answer', id, ok: true, value: undefined })
            }
        }
        const tell = (error: unknown) => post({ type: 'answer', id, ok: false, message: error instanceof Error ? error.message : String(error) })
        // A fault of the extension's own callback is written here too, where its author looks.
        const refuse = (error: unknown) => {
            report('[extension] a function EtherPK called failed', error)
            tell(error)
        }
        const run = callbacks.get(callback)
        if (!run) return tell(new Error('That callback was taken back.'))
        try {
            Promise.resolve(run(...args)).then(answer, refuse)
        } catch (error) {
            refuse(error)
        }
    }

    return {
        call<T>(method: string, ...args: unknown[]) {
            return send(method, args).answered as Promise<T>
        },
        add(method, ...args) {
            return this.addHeard(method, args, (error) => report(`[extension] context.${method} was refused`, error))
        },
        addHeard(method, args, heard) {
            const registration = nextRegistration++
            const { answered, kept } = send(method, [registration, ...args])
            let refused = false
            answered.catch((error: unknown) => {
                refused = true
                for (const number of kept) callbacks.delete(number)
                heard(error)
            })
            let done = false
            return () => {
                if (done) return
                done = true
                for (const number of kept) callbacks.delete(number)
                // A drop that fails is of a frame the Client has already let go of: nothing is left to take back.
                if (!refused) send('registrations.drop', [registration]).answered.catch(() => {})
            }
        },
        copy<T>(key: string) {
            return copies.get(key) as T | undefined
        },
        setCopy(key, value) {
            copies.set(key, value)
            for (const listener of listeners.get(key) ?? []) listener(value)
        },
        onCopy(key, listener) {
            let set = listeners.get(key)
            if (!set) listeners.set(key, (set = new Set()))
            set.add(listener)
            return () => set.delete(listener)
        },
        receive(message) {
            if (message.type === 'answer') {
                const waiting = calls.get(message.id)
                if (!waiting) return
                calls.delete(message.id)
                if (message.ok) waiting.resolve(message.value)
                else waiting.reject(new Error(message.message))
            } else if (message.type === 'invoke') invoked(message.id, message.callback, message.args)
            else if (message.type === 'push') {
                // What this frame set itself comes back from the Client as it tells every frame: told once.
                if (JSON.stringify(copies.get(message.key)) !== JSON.stringify(message.value)) this.setCopy(message.key, message.value)
            }
        },
        setCopies(next) {
            for (const [key, value] of Object.entries(next)) copies.set(key, value)
        },
    }
}
