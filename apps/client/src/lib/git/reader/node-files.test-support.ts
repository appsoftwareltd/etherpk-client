/** A folder on disk as the reader sees one, for tests. As a browser's handle, it lists no symbolic link. */
import { readFile, readdir, stat, lstat } from 'node:fs/promises'
import { join } from 'node:path'

import type { RepoEntry, RepoFiles } from './repo-files'

const absent = (error: unknown) => ['ENOENT', 'ENOTDIR', 'EISDIR'].includes((error as { code?: string }).code ?? '')
const orNull = async <T>(work: Promise<T>): Promise<T | null> => {
    try {
        return await work
    } catch (error) {
        if (absent(error)) return null
        throw error
    }
}

export function nodeFiles(root: string): RepoFiles {
    const kind = async (path: string) => {
        const info = await orNull(lstat(join(root, path)))
        return info === null || info.isSymbolicLink() ? null : info.isDirectory() ? ('directory' as const) : ('file' as const)
    }
    return {
        kind,
        read: async (path) => ((await kind(path)) === 'file' ? orNull(readFile(join(root, path)).then((buffer) => new Uint8Array(buffer))) : null),
        async stat(path) {
            if ((await kind(path)) !== 'file') return null
            const info = await orNull(stat(join(root, path)))
            return info === null ? null : { size: info.size, mtimeMs: Math.floor(info.mtimeMs) }
        },
        async list(path) {
            const entries = await orNull(readdir(join(root, path), { withFileTypes: true }))
            return entries === null ? null : entries.filter((entry) => entry.isDirectory() || entry.isFile()).map((entry): RepoEntry => ({ name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file' }))
        },
    }
}
