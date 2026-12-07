/**
 * What a PDF's and an EBook's stores share about a [[Reading Place]] (CONTEXT.md): when a stored
 * place is in force, and how one kept on the device (a folder graph's, a Plain Folder's) is
 * written, forgotten and brought back.
 *
 * A person can forget their place, and the time they did is kept beside it (`forgotAt`). A place
 * reached at or before that time is not in force: every store leaves it out of what it answers,
 * so a place written before the forget can arrive late, from another tab or from a device that was
 * offline, and still not come back. The rule a reader follows on top of this, when a link opens
 * the file somewhere else, is in `view/viewers/reading-place-visit.ts`.
 */

import type * as Y from 'yjs'

/** When a place was reached, in milliseconds. */
export interface Stamped {
    at: number
}

/** A place and when it was last forgotten, as a store answers them. `place` is in force when it is there. */
export interface KeptPlace<P extends Stamped> {
    place?: P
    forgotAt?: number
}

/** A stored forget time, or `undefined` for anything else. */
export function sanitizeForgotAt(raw: unknown): number | undefined {
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : undefined
}

/** The place when it is in force: one reached after the last forget. */
export function placeInForce<P extends Stamped>(place: P | null | undefined, forgotAt: number | undefined): P | undefined {
    if (!place) return undefined
    return forgotAt === undefined || place.at > forgotAt ? place : undefined
}

/** What a store answers for a stored place and forget time: the place only when it is in force. */
export function keptPlace<P extends Stamped>(place: P | null | undefined, forgotAt: number | undefined): KeptPlace<P> {
    const inForce = placeInForce(place, forgotAt)
    return { ...(inForce ? { place: inForce } : {}), ...(forgotAt === undefined ? {} : { forgotAt }) }
}

/** One file's place in the browser's storage. `read` reads the storage each time, because another window may have written since. */
export interface PlaceMemory<P extends Stamped> {
    read(): KeptPlace<P>
    /** `forgotAt: undefined` takes the forget time away. */
    write(change: KeptPlace<P>): void
}

export interface PlaceOnDevice<P extends Stamped> {
    /** The place in force and the last forget time, for a store to lay over its state. */
    kept(): KeptPlace<P>
    setPlace(place: P): void
    /** Forget the place as of `at`. Answers the undo, which does nothing once the place has been forgotten again. */
    forgetPlace(at: number): () => void
}

/**
 * A Reading Place kept in the browser's storage, for a store of a folder graph or a Plain Folder.
 * Windows of one browser share the storage and hear nothing of each other's writes, so a write
 * looks first: a place written by a window that had not heard of a forget is dropped, and that
 * window is told (`changed`), so that its reader starts again from where it is.
 */
export function placeOnDevice<P extends Stamped>(memory: PlaceMemory<P>, changed: () => void): PlaceOnDevice<P> {
    const fromStorage = (): KeptPlace<P> => {
        const { place, forgotAt } = memory.read()
        return keptPlace(place, forgotAt)
    }
    let held = fromStorage()

    /** Take up a forget another window made since this one last looked. Answers whether there was one. */
    function forgottenElsewhere(): boolean {
        if ((memory.read().forgotAt ?? -1) <= (held.forgotAt ?? -1)) return false
        held = fromStorage()
        changed()
        return true
    }

    return {
        kept: () => held,
        setPlace(place) {
            if (forgottenElsewhere()) return
            memory.write({ place })
            held = keptPlace(place, held.forgotAt)
        },
        forgetPlace(at) {
            const before = memory.read().forgotAt
            memory.write({ forgotAt: at })
            held = fromStorage()
            changed()
            return () => {
                if (memory.read().forgotAt !== at) return
                memory.write({ forgotAt: before })
                held = fromStorage()
                changed()
            }
        },
    }
}

/** The start of a forget's key in a private document's place map. */
const FORGET_KEY = 'forgot:'

/**
 * Forget the place in a private document's place map, as of `at`. Each forget is an entry of its
 * own beside the place, so two devices that forget while apart both count, and the undo this
 * answers takes away its own entry and no other device's.
 */
export function forgetPlaceIn(map: Y.Map<unknown>, at: number): () => void {
    const key = `${FORGET_KEY}${crypto.randomUUID()}`
    map.set(key, at)
    return () => map.delete(key)
}

/** When the place in a private document was last forgotten: the latest of its forgets, or `undefined` for never. */
export function lastForgetIn(map: Y.Map<unknown>): number | undefined {
    let last: number | undefined
    map.forEach((value, key) => {
        const at = key.startsWith(FORGET_KEY) ? sanitizeForgotAt(value) : undefined
        if (at !== undefined && (last === undefined || at > last)) last = at
    })
    return last
}
