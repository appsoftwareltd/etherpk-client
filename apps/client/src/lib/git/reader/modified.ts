/**
 * Whether a tracked file differs from what is staged of it. Git takes a file whose size and time are
 * the ones the index holds as unchanged. Any other is read and hashed, but for the ones whose size
 * alone answers, and the ones too large to read.
 */
import type { IndexEntry } from './index-file'
import { type RepoFiles, type RepoStat, isPermissionLost } from './repo-files'

/** A file over this whose size or time moved is taken as modified and is not read. */
export const MAX_COMPARED_BYTES = 100 * 1024 * 1024
/** How many bytes of files are held at once. One file larger than this is held alone. */
const HELD_BYTES = 64 * 1024 * 1024
/** An empty file's content, as Git names it. */
const EMPTY_BLOB = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'

export async function blobOid(bytes: Uint8Array): Promise<string> {
    const header = new TextEncoder().encode(`blob ${bytes.length}\0`)
    const whole = new Uint8Array(header.length + bytes.length)
    whole.set(header)
    whole.set(bytes, header.length)
    return [...new Uint8Array(await crypto.subtle.digest('SHA-1', whole))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The bytes with each CRLF as LF, or null when there is none: what `core.autocrlf` stages. */
function withoutCarriageReturns(bytes: Uint8Array): Uint8Array | null {
    if (!bytes.includes(13)) return null
    const out = new Uint8Array(bytes.length)
    let length = 0
    for (let i = 0; i < bytes.length; i++) if (bytes[i] !== 13 || bytes[i + 1] !== 10) out[length++] = bytes[i]
    return out.subarray(0, length)
}

/** Lets work start while what is held stays within `limit` bytes, in the order it was asked for. */
export function createByteGate(limit: number) {
    let held = 0
    const waiting: Array<{ bytes: number; start(): void }> = []
    function letIn(): void {
        while (waiting.length > 0 && (held === 0 || held + waiting[0].bytes <= limit)) {
            const first = waiting.shift()!
            held += first.bytes
            first.start()
        }
    }
    return async function holding<T>(bytes: number, work: () => Promise<T>): Promise<T> {
        await new Promise<void>((start) => {
            waiting.push({ bytes, start })
            letIn()
        })
        try {
            return await work()
        } finally {
            held -= bytes
            letIn()
        }
    }
}

/** The file as Git last saw it, by its size and its time. A size is kept in 32 bits. */
function looksUnchanged(stat: RepoStat, entry: IndexEntry, indexTimeMs: number): boolean {
    const heldMs = entry.mtimeSeconds * 1000 + Math.floor(entry.mtimeNanoseconds / 1e6)
    // A browser gives whole milliseconds. A file touched in the same moment the index was written
    // could have changed since without its time moving, so it is read, as Git reads it.
    return stat.mtimeMs === heldMs && heldMs < indexTimeMs && stat.size >>> 0 === entry.size
}

/**
 * Whether the size alone says the file is modified: Git's own rule. Git puts a size of 0 in the index
 * for a file it has to read again, and that says nothing unless the file was empty.
 */
function sizeSaysModified(stat: RepoStat, entry: IndexEntry): boolean {
    if (stat.size > MAX_COMPARED_BYTES) return true
    if (entry.size === 0) return entry.oid === EMPTY_BLOB && stat.size > 0
    return stat.size !== entry.size
}

async function contentDiffers(files: RepoFiles, entry: IndexEntry): Promise<boolean> {
    const bytes = await files.read(entry.path)
    if (bytes === null) return true
    if ((await blobOid(bytes)) === entry.oid) return false
    const unix = withoutCarriageReturns(bytes)
    return unix === null || (await blobOid(unix)) !== entry.oid
}

/** A question for one status: the files it reads share one limit on the bytes held. */
export function createComparer(files: RepoFiles, indexTimeMs: number): (entry: IndexEntry) => Promise<boolean> {
    const holding = createByteGate(HELD_BYTES)
    return async (entry) => {
        try {
            const stat = await files.stat(entry.path)
            if (stat === null) return true
            if (looksUnchanged(stat, entry, indexTimeMs)) return false
            if (sizeSaysModified(stat, entry)) return true
            return await holding(stat.size, () => contentDiffers(files, entry))
        } catch (error) {
            // A file that cannot be read is modified, as it is to Git. With the folder's permission
            // gone, none can be read and nothing is known.
            if (isPermissionLost(error)) throw error
            return true
        }
    }
}
