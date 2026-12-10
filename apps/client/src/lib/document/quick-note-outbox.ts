/**
 * What one device keeps for moving its [[Held Quick Note]]s into the journal (ADR 0230,
 * `quick-note-drain.ts`): its own id, what it has done with each note it moves into the journal, and
 * the lock that lets one drain of a graph run at a time on it.
 *
 * A device is one browser profile on one origin: the workspace and the Quick Note page of the same
 * browser share its `localStorage`, so a note added on the page is moved by the workspace of the
 * same browser. Storage that throws or is missing (a private window that refuses it) gives a device
 * that lasts the page: its notes are moved while it is open, and stay held after, where the pending
 * list shows them.
 */

import type { PlacedLog, PlacedState } from './quick-note-drain'

const DEVICE_KEY = 'etherpk:device-id'
const PLACED_PREFIX = 'etherpk:quick-notes-placed:'

/** The storage the device's records go in: `localStorage` in the browser, a stand-in in a test. */
export type OutboxStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function browserStorage(): OutboxStorage | undefined {
    try {
        return typeof localStorage === 'undefined' ? undefined : localStorage
    } catch {
        return undefined
    }
}

function newId(): string {
    const c = globalThis.crypto
    if (c?.randomUUID) return c.randomUUID()
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** For a page whose storage refuses: one id for as long as the page lives. */
let pageDevice: string | null = null

/** This device's id, made on first use and kept. */
export function thisDevice(storage: OutboxStorage | undefined = browserStorage()): string {
    try {
        const kept = storage?.getItem(DEVICE_KEY)
        if (kept) return kept
        const made = newId()
        storage?.setItem(DEVICE_KEY, made)
        if (storage?.getItem(DEVICE_KEY) === made) return made
    } catch {
        // Refused: the page's own id below.
    }
    pageDevice ??= newId()
    return pageDevice
}

/**
 * How long a record outlives its note's removal from the held list: long enough for every tab of the
 * browser to hear the removal, which a tab offline all that time may not have.
 */
export const PLACED_RECORD_KEPT_MS = 7 * 24 * 60 * 60 * 1000

/** One note's record: its state, and when it was last set. */
interface PlacedRecord {
    state: PlacedState
    at: number
}

function placedRecords(raw: string | null | undefined): Record<string, PlacedRecord> {
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Record<string, PlacedRecord> = {}
    for (const [id, record] of Object.entries(parsed)) {
        const { state, at } = (record ?? {}) as Partial<PlacedRecord>
        if ((state === 'writing' || state === 'written') && typeof at === 'number' && Number.isFinite(at)) out[id] = { state, at }
    }
    return out
}

/**
 * What this device has done with each held note of one graph it is moving (`PlacedLog`): written at
 * once (`localStorage` is synchronous), so a tab closed straight after still has it, and read by
 * every tab of the browser.
 */
export function placedLog(graphId: string, storage: OutboxStorage | undefined = browserStorage(), now: () => number = Date.now): PlacedLog {
    const key = PLACED_PREFIX + graphId
    let memory: Record<string, PlacedRecord> = {}
    const read = (): Record<string, PlacedRecord> => {
        if (!storage) return memory
        try {
            return placedRecords(storage.getItem(key))
        } catch {
            return memory
        }
    }
    const write = (records: Record<string, PlacedRecord>) => {
        memory = records
        try {
            if (Object.keys(records).length === 0) storage?.removeItem(key)
            else storage?.setItem(key, JSON.stringify(records))
        } catch {
            // Kept in memory for this page: a drain on it still knows what it wrote.
        }
    }
    return {
        state: (id) => read()[id]?.state ?? null,
        set(id, state) {
            write({ ...read(), [id]: { state, at: now() } })
        },
        forget(held) {
            const keep = new Set(held)
            const records = read()
            const before = now() - PLACED_RECORD_KEPT_MS
            const left = Object.fromEntries(Object.entries(records).filter(([id, record]) => keep.has(id) || record.at > before))
            if (Object.keys(left).length !== Object.keys(records).length) write(left)
        },
    }
}

/** The part of the Web Locks API the drain uses. */
export interface LockManagerLike {
    request<T>(name: string, callback: () => Promise<T>): Promise<T>
}

/** Locks held in this page alone, for a browser without the Web Locks API: one drain at a time in the page. */
const pageChains = new Map<string, Promise<unknown>>()
function pageLock<T>(name: string, work: () => Promise<T>): Promise<T> {
    const run = (pageChains.get(name) ?? Promise.resolve()).then(work, work)
    pageChains.set(
        name,
        run.catch(() => {}),
    )
    return run
}

/**
 * Run `work` while no other drain of `graphId` runs in any tab of this browser. The browser lets go
 * of a lock when the tab that holds it closes, so a closed tab never leaves the graph locked.
 */
export function drainLock(graphId: string, locks: LockManagerLike | undefined = browserLocks()) {
    const name = `etherpk:quick-note-drain:${graphId}`
    return <T>(work: () => Promise<T>): Promise<T> => (locks ? locks.request(name, work) : pageLock(name, work))
}

function browserLocks(): LockManagerLike | undefined {
    const locks = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { locks?: LockManager }).locks
    if (!locks) return undefined
    return { request: (name, callback) => locks.request(name, callback) }
}
