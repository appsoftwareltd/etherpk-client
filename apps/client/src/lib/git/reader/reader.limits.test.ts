import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'

import { createReader } from './reader'
import type { RepoFiles } from './repo-files'
import { MAX_LOOSE_OBJECT_BYTES } from './repo-files'

/** A repository in memory, with sizes a test can make up. */
function memoryFiles(files: Map<string, Uint8Array>, sizes: Record<string, number> = {}): RepoFiles {
    const dirs = new Set<string>([''])
    for (const path of files.keys()) {
        const parts = path.split('/')
        for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
    }
    const under = (path: string, key: string) => key !== path && key.startsWith(path === '' ? '' : `${path}/`) && !key.slice(path === '' ? 0 : path.length + 1).includes('/')
    return {
        read: async (path) => files.get(path) ?? null,
        stat: async (path) => (files.has(path) ? { size: sizes[path] ?? files.get(path)!.length, mtimeMs: 1 } : null),
        kind: async (path) => (files.has(path) ? 'file' : dirs.has(path) ? 'directory' : null),
        list: async (path) => (dirs.has(path) ? [...new Set([...files.keys(), ...dirs].filter((key) => under(path, key)))].map((key) => ({ name: key.slice(path === '' ? 0 : path.length + 1), kind: files.has(key) ? ('file' as const) : ('directory' as const) })) : null),
    }
}

const text = new TextEncoder()
const OID = `ab${'c'.repeat(38)}`
const base = (): Map<string, Uint8Array> =>
    new Map([
        ['.git/HEAD', text.encode('ref: refs/heads/main\n')],
        ['.git/config', text.encode('[core]\n')],
        ['.git/refs/heads/main', text.encode(`${OID}\n`)],
    ])

describe('a hostile repository read in the browser', () => {
    it('is refused as too large when a small loose object inflates past the limit', async () => {
        const files = base()
        files.set(`.git/objects/ab/${'c'.repeat(38)}`, deflateSync(Buffer.concat([Buffer.from('commit 1\0'), Buffer.alloc(MAX_LOOSE_OBJECT_BYTES + 1)]), { level: 9 }))
        await expect(createReader(memoryFiles(files)).status()).rejects.toMatchObject({ reason: 'too-large' })
    })

    it('is refused as too large when its index is larger than any the browser should read, before it is read', async () => {
        const files = base()
        files.set('.git/index', text.encode('DIRC'))
        let read = false
        const held = memoryFiles(files, { '.git/index': 300 * 1024 * 1024 })
        const watched: RepoFiles = { ...held, read: async (path) => ((read ||= path === '.git/index'), held.read(path)) }
        await expect(createReader(watched).status()).rejects.toMatchObject({ reason: 'too-large' })
        expect(read).toBe(false)
    })
})
