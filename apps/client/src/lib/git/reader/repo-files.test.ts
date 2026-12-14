import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import type { RepoFiles } from './repo-files'
import { MAX_LOOSE_OBJECT_BYTES, handleFiles, libraryFiles } from './repo-files'

const files: RepoFiles = {
    read: async (path) => (path === '.git/HEAD' ? new TextEncoder().encode('ref: refs/heads/main\n') : null),
    stat: async () => ({ size: 1, mtimeMs: 5 }),
    kind: async (path) => (path === '.git/HEAD' ? 'file' : path === '.git' ? 'directory' : null),
    list: async (path) => (path === '.git' ? [{ name: 'HEAD', kind: 'file' }] : null),
}

describe('the files the library is given', () => {
    it('cannot be written: every call that would write is refused', async () => {
        const { promises } = libraryFiles(files)
        const reads = new Set(['readFile', 'readdir', 'stat', 'lstat'])
        const others = Object.keys(promises).filter((name) => !reads.has(name)) as Array<keyof typeof promises>
        expect(others.sort()).toEqual(['chmod', 'mkdir', 'readlink', 'rm', 'rmdir', 'symlink', 'unlink', 'writeFile'])
        for (const name of others) await expect((promises[name] as () => Promise<unknown>)()).rejects.toThrow('never writes')
    })

    it('have no method of their own that writes', () => {
        expect(Object.keys(files).sort()).toEqual(['kind', 'list', 'read', 'stat'])
    })

    it('refuse a loose object that inflates past its limit, before the library inflates it whole', async () => {
        const loose = `.git/objects/ab/${'c'.repeat(38)}`
        const small = deflateSync(Buffer.concat([Buffer.from('blob 5\0'), Buffer.from('beans')]))
        const bomb = deflateSync(Buffer.concat([Buffer.from(`commit 1\0`), Buffer.alloc(MAX_LOOSE_OBJECT_BYTES + 1)]), { level: 9 })
        const of = (bytes: Uint8Array): RepoFiles => ({ ...files, read: async (path) => (path === loose ? bytes : null) })
        expect(await libraryFiles(of(small)).promises.readFile(`/${loose}`)).toEqual(small)
        await expect(libraryFiles(of(bomb)).promises.readFile(`/${loose}`)).rejects.toMatchObject({ reason: 'too-large' })
    })

    it('answer a missing path as the library expects', async () => {
        const { promises } = libraryFiles(files)
        await expect(promises.readFile('/.git/none')).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(promises.stat('/.git/none')).rejects.toMatchObject({ code: 'ENOENT' })
        expect(await promises.readFile('/.git/HEAD', 'utf8')).toContain('refs/heads/main')
        expect(await promises.readdir('/.git')).toEqual(['HEAD'])
    })
})

interface Dir {
    children: Map<string, Dir | string>
    /** A handle to a directory that was removed answers as if nothing were in it. */
    live: boolean
    lookups: number
}
const made = (children: Record<string, Dir | string>): Dir => ({ children: new Map(Object.entries(children)), live: true, lookups: 0 })
const gone = () => new DOMException('gone', 'NotFoundError')
const otherKind = () => new DOMException('another kind', 'TypeMismatchError')

function handle(dir: Dir): FileSystemDirectoryHandle {
    function child(name: string): Dir | string {
        dir.lookups++
        const found = dir.live ? dir.children.get(name) : undefined
        if (found === undefined) throw gone()
        return found
    }
    return {
        kind: 'directory',
        async getDirectoryHandle(name: string) {
            const found = child(name)
            if (typeof found === 'string') throw otherKind()
            return handle(found)
        },
        async getFileHandle(name: string) {
            const found = child(name)
            if (typeof found !== 'string') throw otherKind()
            return { getFile: async () => ({ size: found.length, lastModified: 1, arrayBuffer: async () => new TextEncoder().encode(found).buffer }) }
        },
        async *entries() {
            if (!dir.live) throw gone()
            for (const [name, each] of dir.children) yield [name, { kind: typeof each === 'string' ? 'file' : 'directory' }]
        },
    } as unknown as FileSystemDirectoryHandle
}

describe('files under a directory handle', () => {
    it('finds a folder again that was removed and created since', async () => {
        const old = made({ 'a.md': 'old' })
        const root = made({ sub: old })
        const files = handleFiles(handle(root))
        expect(await files.stat('sub/a.md')).toEqual({ size: 3, mtimeMs: 1 })
        old.live = false
        root.children.set('sub', made({ 'a.md': 'newer' }))
        expect(await files.stat('sub/a.md')).toEqual({ size: 5, mtimeMs: 1 })
        root.children.delete('sub')
        expect(await files.read('none/a.md')).toBeNull()
        expect(await files.kind('a.md')).toBeNull()
    })

    it('says a folder is gone when it is, whatever was read in it before', async () => {
        const inside = made({ msgnum: '1' })
        const root = made({ '.git': made({ 'rebase-merge': inside }) })
        const files = handleFiles(handle(root))
        expect(await files.read('.git/rebase-merge/msgnum')).not.toBeNull()
        expect(await files.list('.git/rebase-merge')).toEqual([{ name: 'msgnum', kind: 'file' }])
        expect(await files.kind('.git/rebase-merge')).toBe('directory')
        inside.live = false
        ;(root.children.get('.git') as Dir).children.delete('rebase-merge')
        for (let again = 0; again < 2; again++) expect(await files.kind('.git/rebase-merge')).toBeNull()
        expect(await files.list('.git/rebase-merge')).toBeNull()
        expect(await files.stat('.git/rebase-merge/msgnum')).toBeNull()
        // A file in the folder's place is a file.
        ;(root.children.get('.git') as Dir).children.set('rebase-merge', 'words')
        expect(await files.kind('.git/rebase-merge')).toBe('file')
        expect(await files.list('.git/rebase-merge')).toBeNull()
        expect(await files.kind('')).toBe('directory')
    })

    it('finds a file deep in folders that were all replaced', async () => {
        const deep = made({ 'x.md': 'old' })
        const sub = made({ deep })
        const root = made({ sub })
        const files = handleFiles(handle(root))
        expect(await files.kind('sub/deep/x.md')).toBe('file')
        deep.live = false
        sub.live = false
        root.children.set('sub', made({ deep: made({ 'x.md': 'newer', inner: made({}) }) }))
        expect(await files.stat('sub/deep/x.md')).toEqual({ size: 5, mtimeMs: 1 })
        expect(await files.kind('sub/deep/inner')).toBe('directory')
        expect(await files.list('sub/deep')).toHaveLength(2)
    })

    it('looks a folder up once for all the files in it', async () => {
        const sub = made({ 'a.md': 'x', 'b.md': 'x' })
        const root = made({ sub })
        const files = handleFiles(handle(root))
        for (const name of ['a.md', 'b.md', 'a.md']) await files.stat(`sub/${name}`)
        expect(root.lookups).toBe(1)
    })

    it('passes on any other fault, such as a permission that is gone', async () => {
        const files = handleFiles({
            async getFileHandle() {
                throw new DOMException('no', 'NotAllowedError')
            },
        } as unknown as FileSystemDirectoryHandle)
        await expect(files.read('a.md')).rejects.toMatchObject({ name: 'NotAllowedError' })
        await expect(files.kind('a.md')).rejects.toMatchObject({ name: 'NotAllowedError' })
    })
})
