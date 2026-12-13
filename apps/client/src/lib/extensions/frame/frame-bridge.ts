/**
 * The Client's end of one extension frame (ADR 0236): it hands the frame what to run, answers the
 * frame's calls of the Extension API, runs the frame's callbacks, and pushes the values the
 * extension reads at once.
 *
 * A frame holds anyone's code. So every call is held to a table of methods the Client wrote, each
 * with the kinds of argument it takes and the permission it needs, and a frame that calls too often
 * is stopped. Nothing here touches the DOM: `frame-element.ts` posts and receives, and tests drive
 * this with plain objects.
 */
import type { ExtensionPermission } from '@appsoftwareltd/etherpk-extension-api'

import { type FrameInit, type FrameMessage, type PageMessage, plainFrameText, withoutCallbacks } from './frame-protocol'

/** The kind of one argument. A `?` after it lets the argument be left out. */
export type ArgKind = 'text' | 'number' | 'boolean' | 'object' | 'list' | 'callback' | 'data'
export type ArgSpec = ArgKind | `${ArgKind}?`

/** What a method may do besides answer. */
export interface MethodTools {
    /**
     * Keep the undo of what this call added. It runs when the frame takes the registration back, or
     * when the frame stops. Only a method that `adds` may keep one.
     */
    keep(undo: () => void): void
}

/** One method of the Extension API as a frame may call it. */
export interface FrameMethod {
    /** The kinds of its arguments, in order. An argument past the last is refused. */
    args: readonly ArgSpec[]
    /**
     * It adds something the frame can take back: a Command, a listener. The frame sends a number
     * before the arguments here, and names it to `registrations.drop`.
     */
    adds?: boolean
    /** The permission the release's manifest must name. */
    permission?: ExtensionPermission
    run(args: unknown[], tools: MethodTools): unknown
}

export type FrameMethods = Record<string, FrameMethod>

/** The most calls a frame may make in {@link CALL_WINDOW_MS}, callbacks still out, and registrations held. */
export const CALLS_MAX = 5000
export const CALL_WINDOW_MS = 10_000
export const INVOKES_OUT_MAX = 2000
export const REGISTRATIONS_MAX = 5000
/** How long the Client waits for a callback's answer, unless a caller says otherwise. */
export const INVOKE_TIMEOUT_MS = 30_000

export interface FrameBridgeOptions {
    /** What the extension is called in a message and a log. */
    name: string
    /** The permissions the release's manifest names. */
    permissions: readonly ExtensionPermission[]
    methods: FrameMethods
    /** Post to the frame. */
    post(message: PageMessage): void
    /** What the frame runs, read once, when the frame says it is ready. */
    init(): FrameInit | Promise<FrameInit>
    /** The extension's code ran. */
    onStarted?(): void

    /** The extension's code could not be run, the frame could not be handed its code, or the frame was stopped for what it did. */
    onFailed(message: string): void
    now?(): number
    setTimeout?(run: () => void, ms: number): unknown
    clearTimeout?(timer: unknown): void
}

export interface FrameBridge {
    /** Take a checked message from the frame. */
    receive(message: FrameMessage): void
    /** Run a callback of the frame's. Rejects when the frame fails, is too slow, or has stopped. */
    invoke(callback: number, args: readonly unknown[], options?: { timeoutMs?: number }): Promise<unknown>
    /** Tell the frame a copied value changed. Dropped before the frame has been handed its code. */
    push(key: string, value: unknown): void
    /** Whether the frame has been handed its code. A frame's page is handed code once. */
    handed(): boolean
    /**
     * Hand the code to a page that loaded again in a new window, after the Client moved the frame's
     * element: everything the old page added is taken back first. Only for whoever knows the new
     * window loaded the address the Client set (`readyKind`).
     */
    handAgain(): void
    /** Stop: every registration is taken back and every callback still out is rejected. Idempotent. */
    close(): void
}

const isBytes = (value: unknown): boolean => value instanceof ArrayBuffer || ArrayBuffer.isView(value)

/** Whether a value is of each kind. */
const OF_KIND: Record<ArgKind, (value: unknown) => boolean> = {
    data: () => true,
    text: (value) => typeof value === 'string',
    number: (value) => typeof value === 'number' && Number.isFinite(value),
    boolean: (value) => typeof value === 'boolean',
    callback: (value) => typeof value === 'function',
    list: (value) => Array.isArray(value),
    object: (value) => typeof value === 'object' && value !== null && !Array.isArray(value) && !isBytes(value),
}

/** Why `value` does not fit one entry of a method's arguments, or null when it does. */
function argProblem(entry: ArgSpec, value: unknown, position: number): string | null {
    const optional = entry.endsWith('?')
    const kind = (optional ? entry.slice(0, -1) : entry) as ArgKind
    const missing = value === undefined || value === null
    if (missing ? optional || kind === 'data' : OF_KIND[kind](value)) return null
    return `needs ${kind === 'object' ? 'an object' : `a ${kind}`} as argument ${position}`
}

/** Why `args` do not fit `spec`, or null when they do. */
export function argsProblem(spec: readonly ArgSpec[], args: readonly unknown[]): string | null {
    if (args.length > spec.length) return `takes ${spec.length === 1 ? 'one argument' : `${spec.length} arguments`}, and was given ${args.length}`
    for (const [n, entry] of spec.entries()) {
        const problem = argProblem(entry, args[n], n + 1)
        if (problem) return problem
    }
    return null
}

const isScalar = (value: unknown): boolean => value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** Whether `value` is an object written as `{...}`, not one of a class. */
function isPlainObject(value: object): boolean {
    const prototype = Object.getPrototypeOf(value) as unknown
    return prototype === Object.prototype || prototype === null
}

/** The data of `value`, with whatever cannot be sent to a frame left out: a function, an element, an object of a class. */
function dataOf(value: unknown, depth = 0): unknown {
    if (isScalar(value)) return value
    if (typeof value !== 'object' || value === null || depth > 12) return undefined
    if (Array.isArray(value)) return value.map((entry) => dataOf(entry, depth + 1))
    if (isBytes(value)) return value
    return isPlainObject(value) ? fieldsOf(value, depth) : undefined
}

/** The fields of a plain object that hold data, each as `dataOf` gives it. */
function fieldsOf(value: object, depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        const data = dataOf(entry, depth + 1)
        if (data !== undefined) out[key] = data
    }
    return out
}

/**
 * What the Client calls a callback with, as a frame can be sent it: the value itself where it can
 * be copied (text, a list, a `Set`), and otherwise its data, with what cannot be copied left out. A
 * menu's target carries functions of the Client's beside its fields, and the frame is sent the fields.
 */
function sendable(value: unknown): unknown {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value
    try {
        return structuredClone(value)
    } catch {
        return dataOf(value)
    }
}

export function createFrameBridge(options: FrameBridgeOptions): FrameBridge {
    const now = options.now ?? (() => Date.now())
    const later = options.setTimeout ?? ((run: () => void, ms: number) => setTimeout(run, ms))
    const cancel = options.clearTimeout ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>))
    const permissions = new Set(options.permissions)

    let handed = false
    let closed = false
    /**
     * Which page of the frame the Client is talking to, counted up each time it is handed its code
     * again. A page numbers its calls and callbacks from 0, so an answer to the old page's call, or a
     * callback the old page gave, must never reach the new page under the same number.
     */
    let generation = 0
    /** When each recent call arrived, oldest first. */
    let recent: number[] = []
    /** The undo of each registration, by the number the frame gave it. */
    const registrations = new Map<number, () => void>()
    /** Each callback still out, by the number its answer will carry. */
    const out = new Map<number, { resolve(value: unknown): void; reject(error: Error): void; timer: unknown }>()
    let nextInvoke = 0

    const post = (message: PageMessage): boolean => {
        try {
            options.post(message)
            return true
        } catch {
            // A value that cannot be copied to a frame, such as a function or an element.
            return false
        }
    }

    function fail(message: string): void {
        if (closed) return
        close()
        options.onFailed(message)
    }

    function close(): void {
        if (closed) return
        closed = true
        release()
    }

    /** Take back everything the frame's page added, and fail what the Client is waiting on from it. */
    function release(): void {
        for (const undo of [...registrations.values()].reverse()) {
            try {
                undo()
            } catch (error) {
                console.error(`[extensions] ${options.name}: taking back a registration failed`, error)
            }
        }
        registrations.clear()
        for (const waiting of out.values()) {
            cancel(waiting.timer)
            waiting.reject(new Error(`${options.name} stopped before it answered.`))
        }
        out.clear()
    }

    function invoke(callback: number, args: readonly unknown[], invokeOptions: { timeoutMs?: number } = {}, from = generation): Promise<unknown> {
        if (closed || from !== generation) return Promise.reject(new Error(`${options.name} has stopped.`))
        if (out.size >= INVOKES_OUT_MAX) return Promise.reject(new Error(`${options.name} has too many callbacks unanswered.`))
        const id = nextInvoke++
        return new Promise((resolve, reject) => {
            const timer = later(() => {
                if (!out.delete(id)) return
                reject(new Error(`${options.name} did not answer in time.`))
            }, invokeOptions.timeoutMs ?? INVOKE_TIMEOUT_MS)
            out.set(id, { resolve, reject, timer })
            if (!post({ type: 'invoke', id, callback, args: [...args] })) {
                out.delete(id)
                cancel(timer)
                reject(new Error(`${options.name} could not be sent what the callback is called with.`))
            }
        })
    }

    const answer = (id: number, value: unknown, from = generation) => {
        if (closed || from !== generation) return
        // A value the frame cannot be sent answers as nothing, never as a failure of the call itself.
        if (!post({ type: 'answer', id, ok: true, value })) post({ type: 'answer', id, ok: true, value: undefined })
    }
    const refuse = (id: number, error: unknown, from = generation) => {
        if (closed || from !== generation) return
        post({ type: 'answer', id, ok: false, message: plainFrameText(error instanceof Error ? error.message : String(error)) })
    }

    /** Count a call, and say whether the frame has now made more than it may. */
    function tooMany(): boolean {
        const at = now()
        recent = recent.filter((time) => at - time < CALL_WINDOW_MS)
        recent.push(at)
        return recent.length > CALLS_MAX
    }

    /** Take back one registration the frame names by its number. */
    function drop(id: number, token: unknown): void {
        const undo = typeof token === 'number' ? registrations.get(token) : undefined
        if (typeof token === 'number') registrations.delete(token)
        try {
            undo?.()
        } catch (error) {
            return refuse(id, error)
        }
        answer(id, undefined)
    }

    /** The method a frame named, where the API has it and the manifest's permissions allow it. */
    function methodNamed(name: string): FrameMethod | Error {
        const method = Object.hasOwn(options.methods, name) ? options.methods[name] : undefined
        if (!method) return new Error(`context.${name} is not part of the Extension API an extension in frames can use.`)
        if (method.permission && !permissions.has(method.permission)) {
            return new Error(`context.${name} needs the permission "${method.permission}", which the manifest of ${options.name} does not name.`)
        }
        return method
    }

    /** The number a registration goes by, which a frame sends first, and the arguments after it. */
    function registrationOf(name: string, raw: unknown[]): { token: number; args: unknown[] } | Error {
        const first = raw[0]
        if (typeof first !== 'number' || !Number.isSafeInteger(first) || first < 0) return new Error(`context.${name} was called without the number its registration goes by.`)
        if (registrations.has(first)) return new Error(`context.${name} was called with a registration number already in use.`)
        if (registrations.size >= REGISTRATIONS_MAX) return new Error(`${options.name} holds too many registrations.`)
        return { token: first, args: raw.slice(1) }
    }

    /** What a method is given to keep the undo of what it adds, under `token`. */
    function toolsFor(name: string, token: number | undefined): MethodTools {
        let kept = false
        return {
            keep(undo) {
                if (token === undefined) throw new Error(`context.${name} adds nothing a frame can take back.`)
                if (kept) throw new Error(`context.${name} kept two undos for one registration.`)
                kept = true
                // Closed while the method ran: what it added goes at once.
                if (closed) undo()
                else registrations.set(token, undo)
            },
        }
    }

    function called(id: number, name: string, raw: unknown[]): void {
        if (tooMany()) return fail(`${options.name} called EtherPK too often and was stopped.`)
        if (name === 'registrations.drop') return drop(id, raw[0])
        const method = methodNamed(name)
        if (method instanceof Error) return refuse(id, method)
        const registration = method.adds ? registrationOf(name, raw) : undefined
        if (registration instanceof Error) return refuse(id, registration)

        const from = generation
        const decoded = withoutCallbacks(registration?.args ?? raw, (callback) => (...callbackArgs: unknown[]) => invoke(callback, callbackArgs.map(sendable), {}, from))
        const problem = argsProblem(method.args, decoded)
        if (problem) return refuse(id, new Error(`context.${name} ${problem}.`))
        run(id, () => method.run(decoded, toolsFor(name, registration?.token)))
    }

    /** Run a method and answer the frame with what it returns, at once or when its promise settles, or with why it failed. */
    function run(id: number, method: () => unknown): void {
        const from = generation
        let result: unknown
        try {
            result = method()
        } catch (error) {
            return refuse(id, error)
        }
        if (result instanceof Promise) result.then((value) => answer(id, value, from), (error: unknown) => refuse(id, error, from))
        else answer(id, result)
    }

    /** Hand the frame its code, once: a second "ready" is a frame that went somewhere and came back, or the extension's own. */
    function hand(): void {
        if (handed) return
        handed = true
        const from = generation
        Promise.resolve()
            .then(() => options.init())
            .then(
                (init) => {
                    if (closed || from !== generation) return
                    if (!post({ type: 'init', init })) fail(`${options.name} could not be handed its code.`)
                },
                (error: unknown) => {
                    if (from === generation) fail(error instanceof Error ? error.message : String(error))
                },
            )
    }

    /**
     * The frame's page loaded again in a new window (`readyKind` in frame-element.ts): everything the
     * old page added is taken back, and the new page is handed the code as the first was.
     */
    function handAgain(): void {
        if (closed || !handed) return
        release()
        generation++
        handed = false
        hand()
    }

    /** The frame's answer to a callback the Client ran. */
    function answered(message: Extract<FrameMessage, { type: 'answer' }>): void {
        const waiting = out.get(message.id)
        if (!waiting) return
        out.delete(message.id)
        cancel(waiting.timer)
        if (message.ok) waiting.resolve(message.value)
        else waiting.reject(new Error(message.message))
    }

    return {
        receive(message) {
            if (closed) return
            if (message.type === 'ready') return hand()
            // Nothing else is heard from a frame that has not been handed its code.
            if (!handed) return
            if (message.type === 'started') options.onStarted?.()
            else if (message.type === 'failed') fail(message.message)
            else if (message.type === 'call') called(message.id, message.method, message.args)
            else if (message.type === 'answer') answered(message)
            // A key passed on is the frame element's to take (`frame-element.ts`): nothing of the API.
        },
        invoke,
        push(key, value) {
            if (!closed && handed) post({ type: 'push', key, value })
        },
        handed: () => handed,
        handAgain,
        close,
    }
}
