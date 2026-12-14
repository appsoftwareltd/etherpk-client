/**
 * The folder as the reader sees it. It has no way to write, so no path through the reader or the
 * library under it can change a repository (repo-files.test.ts).
 */
import { ReaderError } from '../source'

export interface RepoEntry {
    name: string
    kind: 'file' | 'directory'
}

export interface RepoStat {
    size: number
    /** Last modified, in milliseconds since the epoch. */
    mtimeMs: number
}

export interface RepoFiles {
    /** A file's bytes, or null when no file is there. */
    read(path: string): Promise<Uint8Array | null>
    stat(path: string): Promise<RepoStat | null>
    /** What is at a path, or null. */
    kind(path: string): Promise<'file' | 'directory' | null>
    /** A directory's entries, or null when no directory is there. Symbolic links are not among them. */
    list(path: string): Promise<RepoEntry[] | null>
}

/** The person's permission for the folder is gone, so nothing in it can be read. */
export const isPermissionLost = (error: unknown) => (error as { name?: string } | null)?.name === 'NotAllowedError'

const isAbsent = (error: unknown) => ['NotFoundError', 'TypeMismatchError'].includes((error as { name?: string } | null)?.name ?? '')

/**
 * The files under a directory handle. A directory's handle is kept once found, since a path deep in
 * a repository costs a lookup for each part. One that is gone is looked for again from its parent.
 */
export function handleFiles(root: FileSystemDirectoryHandle): RepoFiles {
    const directories = new Map<string, FileSystemDirectoryHandle>([['', root]])
    const split = (path: string): [string, string] => {
        const at = path.lastIndexOf('/')
        return at < 0 ? ['', path] : [path.slice(0, at), path.slice(at + 1)]
    }

    async function directory(path: string): Promise<FileSystemDirectoryHandle | null> {
        const held = directories.get(path)
        if (held) return held
        const [parent, name] = split(path)
        const above = await directory(parent)
        if (!above) return null
        try {
            const found = await above.getDirectoryHandle(name)
            directories.set(path, found)
            return found
        } catch (error) {
            if (!isAbsent(error)) throw error
            return null
        }
    }

    /** Work in a directory. What is absent answers undefined. */
    async function attempt<T>(dir: FileSystemDirectoryHandle, work: (dir: FileSystemDirectoryHandle) => Promise<T>): Promise<{ result: T } | undefined> {
        try {
            return { result: await work(dir) }
        } catch (error) {
            if (!isAbsent(error)) throw error
            return undefined
        }
    }

    const forget = (path: string) => {
        for (const key of [...directories.keys()]) if (key !== '' && (key === path || path.startsWith(`${key}/`))) directories.delete(key)
    }

    /** Work in a directory, and once more from the top: the handle kept for it may be of one that is gone. */
    async function within<T>(path: string, work: (dir: FileSystemDirectoryHandle) => Promise<T>): Promise<T | null> {
        const dir = await directory(path)
        const done = dir ? await attempt(dir, work) : undefined
        if (done) return done.result
        forget(path)
        const again = path === '' ? null : await directory(path)
        // The same handle would only say the same.
        if (!again || again === dir) return null
        return (await attempt(again, work))?.result ?? null
    }

    const file = (path: string): Promise<File | null> => {
        const [parent, name] = split(path)
        return within(parent, async (dir) => (await dir.getFileHandle(name)).getFile())
    }

    return {
        async read(path) {
            const at = await file(path)
            return at === null ? null : new Uint8Array(await at.arrayBuffer())
        },
        async stat(path) {
            const at = await file(path)
            return at === null ? null : { size: at.size, mtimeMs: at.lastModified }
        },
        async kind(path) {
            if (path === '') return 'directory'
            if ((await file(path)) !== null) return 'file'
            // Asked of its parent each time: a handle kept for a directory says nothing of whether it is still there.
            const [parent, name] = split(path)
            return (await within(parent, (dir) => dir.getDirectoryHandle(name))) === null ? null : 'directory'
        },
        list: (path) =>
            within(path, async (dir) => {
                const out: RepoEntry[] = []
                for await (const [name, handle] of dir.entries()) out.push({ name, kind: handle.kind })
                return out
            }),
    }
}

/** The most a loose object may inflate to. Larger ones are left to the Git Bridge. */
export const MAX_LOOSE_OBJECT_BYTES = 64 * 1024 * 1024

const LOOSE_OBJECT = /^\.git\/objects\/[0-9a-f]{2}\/[0-9a-f]{38}$/

/**
 * Inflate a loose object as far as the limit, and refuse it past that. The library inflates a loose
 * object whole before it looks at its size or its hash, so a small file from a hostile repository
 * could otherwise take gigabytes, on every read of the status.
 */
async function checkLooseObject(bytes: Uint8Array): Promise<void> {
    const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
    let size = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) return
            size += value.length
            if (size > MAX_LOOSE_OBJECT_BYTES) throw new ReaderError('too-large')
        }
    } catch (error) {
        if (error instanceof ReaderError) throw error
        // Not deflated as Git deflates: the library says so in its own words.
    } finally {
        void reader.cancel().catch(() => {})
    }
}

/**
 * The same files as `isomorphic-git` asks for them. It reads `.git` alone, and every call that would
 * write is refused.
 */
export function libraryFiles(files: RepoFiles) {
    const clean = (path: string) => path.split('/').filter((part) => part !== '' && part !== '.').join('/')
    const absent = (path: string) => Object.assign(new Error(`Nothing is at ${path}`), { code: 'ENOENT' })
    const refuse = async (): Promise<never> => {
        throw new Error('The browser reads a repository and never writes one.')
    }
    async function stat(path: string) {
        const at = clean(path)
        const kind = await files.kind(at)
        if (kind === null) throw absent(path)
        const info = kind === 'file' ? await files.stat(at) : null
        const ms = info?.mtimeMs ?? 0
        return {
            type: kind === 'file' ? 'file' : 'dir', mode: kind === 'file' ? 0o100644 : 0o40000, size: info?.size ?? 0, ino: 0, uid: 0, gid: 0, dev: 0, mtimeMs: ms, ctimeMs: ms,
            isFile: () => kind === 'file', isDirectory: () => kind === 'directory', isSymbolicLink: () => false,
        }
    }
    return {
        promises: {
            async readFile(path: string, options?: string | { encoding?: string }) {
                const at = clean(path)
                const bytes = await files.read(at)
                if (bytes === null) throw absent(path)
                if (LOOSE_OBJECT.test(at)) await checkLooseObject(bytes)
                const encoding = typeof options === 'string' ? options : options?.encoding
                return encoding === 'utf8' ? new TextDecoder().decode(bytes) : bytes
            },
            async readdir(path: string) {
                const entries = await files.list(clean(path))
                if (entries === null) throw absent(path)
                return entries.map((entry) => entry.name)
            },
            stat,
            lstat: stat,
            readlink: refuse,
            writeFile: refuse,
            unlink: refuse,
            mkdir: refuse,
            rmdir: refuse,
            symlink: refuse,
            chmod: refuse,
            rm: refuse,
        },
    }
}
