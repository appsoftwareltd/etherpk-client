/**
 * What this device remembers about the apps of one graph (ADR 0219), by the fingerprint of an App
 * Block's text:
 *
 * - **Approved.** In a graph with other members, an app runs once the person has pressed Run for
 *   that text on this device. A changed app is another text, and asks again.
 * - **Starting.** Written just before an app starts and taken away once it has run for a moment. An
 *   app with an endless loop stops the page it is in, and the page then never takes the mark away, so
 *   the next time the document opens the app waits for Run and the person can reach its text. A mark
 *   names the page that wrote it: a page's own mark is an app it is starting now, and another page's
 *   counts once it is older than any start that went well.
 *
 * Neither is a security boundary: the App Frame is (app-frame-policy.ts). Kept in `localStorage`,
 * best effort, and for this page's life alone where the browser refuses it.
 */
export const APP_APPROVED_KEY_PREFIX = 'etherpk-app-approved:'
export const APP_STARTING_KEY_PREFIX = 'etherpk-app-starting:'

/** How many fingerprints are kept for a graph. The oldest go first. */
const APPROVED_MAX = 200
const STARTING_MAX = 50

/** How long an app must run, with the page around it still answering, before it counts as started. */
export const APP_SETTLE_MS = 3000

export type AppRunStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/**
 * How old another page's mark must be before it counts. A start that goes well takes its mark away
 * within {@link APP_SETTLE_MS}, so a younger mark is most likely an app starting in another tab now.
 */
export const APP_STALLED_AFTER_MS = 10_000

export interface AppRunMemory {
    /** Whether Run was pressed for this text on this device. */
    approved(fingerprint: string): boolean
    approve(fingerprint: string): void
    /** Whether the app was starting when a page stopped: a mark another page left and never took away. */
    stalled(fingerprint: string): boolean
    starting(fingerprint: string): void
    /** Take away this page's mark, and with `all` every page's: the person has chosen to run the app. */
    settled(fingerprint: string, all?: boolean): void
}

/** The browser's `localStorage`, or null where reading it throws (a sandboxed frame, Node). */
export function browserAppRunStorage(): AppRunStorage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage
    } catch {
        return null
    }
}

/** An app that is starting: which, in which page, and since when. */
interface Mark {
    f: string
    p: string
    t: number
}

function isMark(value: unknown): value is Mark {
    const mark = value as Partial<Mark> | null
    return typeof mark === 'object' && mark !== null && typeof mark.f === 'string' && typeof mark.p === 'string' && typeof mark.t === 'number'
}

export interface AppRunMemoryOptions {
    /** What tells this page's marks from another's. One for each load of the page. */
    pageId?: string
    now?(): number
}

const thisPage = Math.random().toString(36).slice(2, 12)

export function createAppRunMemory(graphId: string, storage: AppRunStorage | null, options: AppRunMemoryOptions = {}): AppRunMemory {
    const pageId = options.pageId ?? thisPage
    const now = options.now ?? (() => Date.now())
    // What the page keeps when the browser's storage will not: enough for this visit.
    const session = new Map<string, unknown[]>()
    const read = (key: string): unknown[] => {
        try {
            const raw = storage?.getItem(key)
            if (raw === null || raw === undefined) return session.get(key) ?? []
            const list: unknown = JSON.parse(raw)
            return Array.isArray(list) ? list : []
        } catch {
            return session.get(key) ?? []
        }
    }
    const write = (key: string, list: unknown[]): void => {
        session.set(key, list)
        try {
            if (list.length === 0) storage?.removeItem(key)
            else storage?.setItem(key, JSON.stringify(list))
        } catch {
            // Blocked or full: the session's copy stands.
        }
    }
    const approvedKey = `${APP_APPROVED_KEY_PREFIX}${graphId}`
    const startingKey = `${APP_STARTING_KEY_PREFIX}${graphId}`
    const approvedList = () => read(approvedKey).filter((item): item is string => typeof item === 'string')
    const marks = () => read(startingKey).filter(isMark)
    return {
        approved: (fingerprint) => approvedList().includes(fingerprint),
        approve: (fingerprint) => write(approvedKey, [...approvedList().filter((item) => item !== fingerprint), fingerprint].slice(-APPROVED_MAX)),
        // This page's own mark is an app it is starting now, in another pane or twice in one document.
        stalled: (fingerprint) => marks().some((mark) => mark.f === fingerprint && mark.p !== pageId && now() - mark.t >= APP_STALLED_AFTER_MS),
        starting: (fingerprint) => write(startingKey, [...marks().filter((mark) => !(mark.f === fingerprint && mark.p === pageId)), { f: fingerprint, p: pageId, t: now() }].slice(-STARTING_MAX)),
        settled: (fingerprint, all = false) => {
            const held = marks()
            const left = held.filter((mark) => mark.f !== fingerprint || (!all && mark.p !== pageId))
            if (left.length !== held.length) write(startingKey, left)
        },
    }
}

/**
 * The fingerprint of an App Block's text: the first half of its SHA-256, in hex. A hash a person
 * cannot aim at, so a changed app cannot be written to pass as one that was approved. Null where the
 * browser has no `crypto.subtle`, and an app then waits for Run each time.
 */
export async function appFingerprint(text: string): Promise<string | null> {
    const subtle = globalThis.crypto?.subtle
    if (!subtle) return null
    try {
        const digest = new Uint8Array(await subtle.digest('SHA-256', new TextEncoder().encode(text)))
        return Array.from(digest.subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('')
    } catch {
        return null
    }
}
