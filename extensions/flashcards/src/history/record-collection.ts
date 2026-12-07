/**
 * One collection of [[Personal Records]], as the Review History reads and writes it: a Yjs `Y.Map`
 * in a private Y.Doc of its own, which syncs to the person's other devices. Values are plain JSON.
 *
 * What the protocol relies on, which is how a Y.Map behaves:
 * - Two devices that set one key at the same moment end with one of the two values on both, chosen
 *   by the Y.Docs' client ids, not by which was later.
 * - `remove` deletes only the value this replica holds for the key. A value another device set at
 *   the same moment is a different value, and survives the remove.
 * - Replicas that have each other's updates hold the same values, whatever order the updates came in.
 */
export interface RecordCollection {
    get(key: string): unknown
    keys(): string[]
    set(key: string, value: unknown): void
    remove(key: string): void
    /** Runs `change` so that its writes reach other devices as one update. */
    transact(change: () => void): void
}

/** The characters a key may hold. */
const KEY = /^[A-Za-z0-9._:-]+$/

/** Whether `text` is made only of the characters a Personal Records key allows. */
export function isRecordKeyText(text: string): boolean {
    return KEY.test(text)
}
