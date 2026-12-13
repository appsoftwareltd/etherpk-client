/**
 * What an extension's frame and the Client's page say to each other (ADR 0236).
 *
 * An extension from the Extension Directory runs in frames that have no origin: an [[Extension Frame]]
 * for its `activate`, and a [[Surface Frame]] for each thing it draws. A frame holds anyone's code, so
 * everything it says is read here before the Client acts on it, as stored data is: its shape, the
 * size of each part and the kinds of value it carries. What the page says to a frame is the Client's
 * own, and the [[Frame Runtime]] takes it as it is.
 *
 * - A frame **calls** a method of the Extension API by name and is **answered** once.
 * - A function among a call's arguments crosses as a **callback**: a number the frame keeps the
 *   function under. The page **invokes** it by that number and is answered once.
 * - A value the extension reads at once, such as a setting, is a **copy** the page **pushes** to the
 *   frame at each change.
 *
 * Framework-free, and shared with the Frame Runtime, which is bundled from this module.
 */

/** The mark every message carries, so other messages on the page are passed over. */
export const FRAME_MESSAGE_MARK = 1

/**
 * The origin a message from an extension's frame arrives with. A document with no origin is written
 * "null", and a frame's page has none because its own response sandboxes it.
 */
export const FRAME_ORIGIN = 'null'

/** Whether a message that arrived with `origin` is a frame's. One with an origin came without its sandbox. */
export function fromFrame(origin: string): boolean {
    return origin === FRAME_ORIGIN
}

/** The longest method name, the most arguments of a call, and the longest text of a failure. */
export const FRAME_METHOD_MAX = 80
export const FRAME_ARGS_MAX = 8
export const FRAME_FAILURE_MAX = 500
/** How deep a value may nest, and how many values one message may hold: a frame cannot make the page walk for long. */
export const FRAME_DEPTH_MAX = 24
export const FRAME_VALUES_MAX = 200_000

/** A method of the API as a frame names it: `commands.register`, `documents.read`. */
const METHOD = /^[a-z][A-Za-z]*(?:\.[a-z][A-Za-z]*){0,3}$/

/** What a frame says. */
export type FrameMessage =
    /** The Frame Runtime has loaded and waits to be told what to run. */
    | { type: 'ready' }
    /** The extension's code ran: `activate` returned, or the surface was mounted. */
    | { type: 'started' }
    /** The extension's code could not be run. The text is the extension's own, shown as text. */
    | { type: 'failed'; message: string }
    /** A call of the API, to be answered under `id`. */
    | { type: 'call'; id: number; method: string; args: unknown[] }
    /** The answer to an `invoke` of the page's. */
    | { type: 'answer'; id: number; ok: true; value: unknown }
    | { type: 'answer'; id: number; ok: false; message: string }
    /**
     * A key chord pressed in the frame that the extension did not use, passed on so the Client's own
     * chords work with the keyboard in a frame. The page takes it only from the frame that has the
     * keyboard (`frame-element.ts`).
     */
    | { type: 'key'; key: string; code: string; alt: boolean; ctrl: boolean; meta: boolean; shift: boolean }

/** What the page says to a frame. */
export type PageMessage =
    /** What to run, once: the frame's part, the extension's code and what it reads at once. */
    | { type: 'init'; init: FrameInit }
    | { type: 'answer'; id: number; ok: true; value: unknown }
    | { type: 'answer'; id: number; ok: false; message: string }
    /** Run the callback kept under `callback`, and answer under `id`. */
    | { type: 'invoke'; id: number; callback: number; args: unknown[] }
    /** A copied value changed. */
    | { type: 'push'; key: string; value: unknown }

/** Which part of an extension a frame runs. */
export type FrameRole =
    /** `activate`: Commands, hooks and whatever else runs with nothing on screen. */
    | { kind: 'extension' }
    /** One View of a declared kind. */
    | { kind: 'view'; viewKind: string; target: string }
    /** One widget over a fenced block whose info word is `info`. */
    | { kind: 'fence'; info: string }
    /** One Journal Panel, under a Journal Entry. */
    | { kind: 'journal-panel'; id: string }
    /** One section of the extension's own in Settings. */
    | { kind: 'settings'; id: string }
    /** The content of one window the Client draws over the page, by the name it was registered under. */
    | { kind: 'window'; name: string }
    /** The content of one panel the Client places beneath a line of a document, by the name it was registered under. */
    | { kind: 'inline-panel'; name: string }

/** What the page hands a frame as it starts. Everything in it is data. */
export interface FrameInit {
    role: FrameRole
    /** The extension's manifest id, name and version, and the View kinds its manifest declares. */
    extension: { id: string; displayName: string; version: string; viewKinds: string[] }
    graphId: string
    clientVersion: string
    dev: boolean
    /** The text of the extension's main module, which the runtime runs from a `blob:` address. */
    code: string
    /** The text of each stylesheet a Surface Frame draws with: the Client's controls, then the extension's own. */
    styles: string[]
    /** The values the extension reads at once, by key (`frame-copies.ts`). */
    copies: Record<string, unknown>
}

/** A callback as it crosses: the number the frame keeps the function under. */
export interface FrameCallback {
    $callback: number
}

export function isFrameCallback(value: unknown): value is FrameCallback {
    if (typeof value !== 'object' || value === null) return false
    const keys = Object.keys(value)
    return keys.length === 1 && keys[0] === '$callback' && isCount((value as FrameCallback).$callback)
}

/**
 * Whether a key a frame passes on is a chord: one held with Alt, Control or the Command key, or
 * Escape or a function key by itself. A letter typed in a frame is the frame's own and is never
 * passed on, so nothing typed in an extension reaches the page as text.
 */
export function isChord(key: { key: string; alt: boolean; ctrl: boolean; meta: boolean }): boolean {
    return key.alt || key.ctrl || key.meta || key.key === 'Escape' || /^F\d{1,2}$/.test(key.key)
}

/** A whole number a frame may name a call or a callback by. */
function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Text with its control characters taken out and cut to length, so a frame's words cannot break a line of the page. */
export function plainFrameText(text: string, max = FRAME_FAILURE_MAX): string {
    let plain = ''
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        plain += code < 0x20 || code === 0x7f ? ' ' : char
        if (plain.length >= max) break
    }
    return plain.trim().slice(0, max)
}

/**
 * Whether `value` is data a frame may send: text, numbers, booleans, null, lists, plain objects,
 * bytes, and nothing else, within the limits on depth and count. A structured clone can carry
 * objects with a prototype of their own, such as a `Map` or a `Date`, which the Client's code
 * would then read as something it is not.
 */
export function isFrameData(value: unknown): boolean {
    let count = 0
    const walk = (item: unknown, depth: number): boolean => {
        if (++count > FRAME_VALUES_MAX || depth > FRAME_DEPTH_MAX) return false
        if (item === null || item === undefined || SCALARS.has(typeof item)) return true
        if (typeof item !== 'object') return false
        if (isBinary(item)) return true
        if (Array.isArray(item)) return item.every((entry) => walk(entry, depth + 1))
        return isPlain(item) && Object.values(item as Record<string, unknown>).every((entry) => walk(entry, depth + 1))
    }
    return walk(value, 0)
}

const SCALARS: ReadonlySet<string> = new Set(['string', 'boolean', 'number'])

/** Bytes, in any of the forms a structured clone carries them. */
const isBinary = (item: object): boolean => item instanceof ArrayBuffer || ArrayBuffer.isView(item) || (typeof Blob !== 'undefined' && item instanceof Blob)

/** An object written as `{...}`, not one of a class. */
function isPlain(item: object): boolean {
    const prototype = Object.getPrototypeOf(item) as unknown
    return prototype === Object.prototype || prototype === null
}

type Fields = Record<string, unknown>

const READERS: Record<string, (message: Fields) => FrameMessage | null> = {
    ready: () => ({ type: 'ready' }),
    started: () => ({ type: 'started' }),
    failed: (message) => (typeof message.message === 'string' ? { type: 'failed', message: plainFrameText(message.message) } : null),
    call(message) {
        const { id, method, args } = message
        if (!isCount(id) || typeof method !== 'string' || method.length > FRAME_METHOD_MAX || !METHOD.test(method)) return null
        if (!Array.isArray(args) || args.length > FRAME_ARGS_MAX || !isFrameData(args)) return null
        return { type: 'call', id, method, args }
    },
    key(message) {
        const { key, code } = message
        if (typeof key !== 'string' || key.length === 0 || key.length > 32 || typeof code !== 'string' || code.length > 32) return null
        return { type: 'key', key, code, alt: message.alt === true, ctrl: message.ctrl === true, meta: message.meta === true, shift: message.shift === true }
    },
    answer(message) {
        const { id, ok } = message
        if (!isCount(id)) return null
        if (ok === true) return isFrameData(message.value) ? { type: 'answer', id, ok: true, value: message.value } : null
        if (ok === false && typeof message.message === 'string') return { type: 'answer', id, ok: false, message: plainFrameText(message.message) }
        return null
    },
}

/** A message from an extension's frame, checked, or null for anything else. */
export function readFrameMessage(raw: unknown): FrameMessage | null {
    if (typeof raw !== 'object' || raw === null) return null
    const message = raw as Fields
    if (message.etherpkFrame !== FRAME_MESSAGE_MARK) return null
    const read = typeof message.type === 'string' && Object.hasOwn(READERS, message.type) ? READERS[message.type] : null
    try {
        return read ? read(message) : null
    } catch {
        // A getter or a proxy that throws while it is read: not data.
        return null
    }
}

/** A message with the mark on it, as either side posts it. */
export function marked<T extends FrameMessage | PageMessage>(message: T): T & { etherpkFrame: typeof FRAME_MESSAGE_MARK } {
    return { etherpkFrame: FRAME_MESSAGE_MARK, ...message }
}

/**
 * `args` with each function replaced by a callback, kept through `keep`, which answers its number.
 * What a frame does before it posts a call. Only plain objects and lists are walked.
 */
export function withCallbacks(args: readonly unknown[], keep: (callback: (...args: unknown[]) => unknown) => number): unknown[] {
    const walk = (value: unknown, depth: number): unknown => {
        if (typeof value === 'function') return { $callback: keep(value as (...args: unknown[]) => unknown) } satisfies FrameCallback
        if (typeof value !== 'object' || value === null || depth > FRAME_DEPTH_MAX) return value
        if (Array.isArray(value)) return value.map((entry) => walk(entry, depth + 1))
        const prototype = Object.getPrototypeOf(value) as unknown
        if (prototype !== Object.prototype && prototype !== null) return value
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry, depth + 1)]))
    }
    return args.map((value) => walk(value, 0))
}

/**
 * Checked `args` with each callback replaced by what `invoke` makes of its number: a function that
 * runs the frame's own. What the page does before it hands a call to the API.
 */
export function withoutCallbacks(args: readonly unknown[], invoke: (callback: number) => (...args: unknown[]) => Promise<unknown>): unknown[] {
    const walk = (value: unknown): unknown => {
        if (typeof value !== 'object' || value === null) return value
        if (isFrameCallback(value)) return invoke(value.$callback)
        if (Array.isArray(value)) return value.map(walk)
        if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) || (typeof Blob !== 'undefined' && value instanceof Blob)) return value
        return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, walk(entry)]))
    }
    return args.map(walk)
}
