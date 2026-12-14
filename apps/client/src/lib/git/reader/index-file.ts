/**
 * Git's index, `.git/index`: what is staged, and how each file looked when it was. Versions 2, 3
 * and 4, with the entry flags that matter here. `isomorphic-git` reads the first two and gives no
 * way to see a conflict's stages, so this is read here (reader.git.test.ts compares it with Git).
 */

export interface IndexEntry {
    path: string
    oid: string
    mode: number
    /** 0, or 1 to 3 for the sides of a conflict. */
    stage: number
    size: number
    /** When the file was last modified as Git last saw it, in whole seconds and nanoseconds. */
    mtimeSeconds: number
    mtimeNanoseconds: number
    /** Git was told to take the file as unchanged, or that it is not in the folder. */
    unwatched: boolean
    /** `git add --intent-to-add`: the path is known and no content is staged. */
    intentToAdd: boolean
}

export class IndexError extends Error {}

const SYMLINK = 0o120000
const SUBMODULE = 0o160000
export const isSubmodule = (mode: number) => mode === SUBMODULE
export const isRegular = (mode: number) => mode !== SYMLINK && mode !== SUBMODULE

const text = new TextDecoder()
const cutShort = () => new IndexError('cut short')

/** The bytes up to the next NUL. */
function upToNul(bytes: Uint8Array, at: number): number {
    const end = bytes.indexOf(0, at)
    if (end < 0) throw cutShort()
    return end
}

/** A path as versions 2 and 3 keep it: whole, padded with one to eight NULs to a multiple of eight from the entry's start. */
function wholePath(bytes: Uint8Array, start: number, at: number): { name: Uint8Array; next: number } {
    const end = upToNul(bytes, at)
    return { name: bytes.subarray(at, end), next: start + Math.ceil((end - start + 1) / 8) * 8 }
}

/** Longer than any path a folder can hold. A longer one is not read: it would be allocated first. */
const MAX_PATH_BYTES = 65_535

/** A path as version 4 keeps it: the one before it, less some bytes at its end, and then the rest. */
function shortenedPath(bytes: Uint8Array, at: number, previous: Uint8Array): { name: Uint8Array; next: number } {
    let byte = bytes[at++]
    let strip = byte & 0x7f
    // Ordinary arithmetic and not 32-bit shifts, which wrap a large count to a negative one.
    while (byte & 0x80) {
        if (strip > MAX_PATH_BYTES) throw cutShort()
        byte = bytes[at++]
        strip = (strip + 1) * 128 + (byte & 0x7f)
    }
    const end = upToNul(bytes, at)
    if (strip > previous.length) throw cutShort()
    const kept = previous.length - strip
    if (kept + end - at > MAX_PATH_BYTES) throw new IndexError('a path too long')
    const name = new Uint8Array(kept + end - at)
    name.set(previous.subarray(0, kept))
    name.set(bytes.subarray(at, end), kept)
    return { name, next: end + 1 }
}

function header(bytes: Uint8Array, view: DataView): { version: number; count: number } {
    if (bytes.length < 12 || text.decode(bytes.subarray(0, 4)) !== 'DIRC') throw new IndexError('not an index')
    const version = view.getUint32(4)
    if (version < 2 || version > 4) throw new IndexError(`index version ${version}`)
    return { version, count: view.getUint32(8) }
}

/** Git names an extension an older reader may skip with a capital, and one that changes what the entries mean without. */
const mayBeSkipped = (name: string) => name[0] >= 'A' && name[0] <= 'Z'
/** The hash of everything before it ends the file. */
const HASH_BYTES = 20

/**
 * The extensions after the entries. A split index (`link`) keeps the rest of the files elsewhere, and
 * a sparse one (`sdir`) holds folders in place of files: the entries alone would be read as files
 * that are gone.
 */
function checkExtensions(bytes: Uint8Array, view: DataView, start: number): void {
    for (let at = start; at + 8 <= bytes.length - HASH_BYTES; at += 8 + view.getUint32(at + 4)) {
        const name = text.decode(bytes.subarray(at, at + 4))
        if (!mayBeSkipped(name)) throw new IndexError(`index extension ${name}`)
    }
}

export function readIndex(bytes: Uint8Array): IndexEntry[] {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const { version, count } = header(bytes, view)
    // Each entry takes at least its fixed fields and a byte of its name.
    if (count > (bytes.length - 12) / 63) throw new IndexError('more entries than it has bytes for')
    const entries: IndexEntry[] = []
    let at = 12
    let previous: Uint8Array = new Uint8Array()
    for (let i = 0; i < count; i++) {
        const start = at
        if (start + 62 > bytes.length) throw cutShort()
        const flags = view.getUint16(start + 60)
        const extended = (flags & 0x4000) !== 0
        const more = extended ? view.getUint16(start + 62) : 0
        const from = start + (extended ? 64 : 62)
        const { name, next } = version === 4 ? shortenedPath(bytes, from, previous) : wholePath(bytes, start, from)
        at = next
        previous = name
        entries.push({
            path: text.decode(name),
            oid: [...bytes.subarray(start + 40, start + 60)].map((byte) => byte.toString(16).padStart(2, '0')).join(''),
            mode: view.getUint32(start + 24),
            stage: (flags >> 12) & 3,
            size: view.getUint32(start + 36),
            mtimeSeconds: view.getUint32(start + 8),
            mtimeNanoseconds: view.getUint32(start + 12),
            unwatched: (flags & 0x8000) !== 0 || (more & 0x4000) !== 0,
            intentToAdd: (more & 0x2000) !== 0,
        })
    }
    checkExtensions(bytes, view, at)
    return entries
}
