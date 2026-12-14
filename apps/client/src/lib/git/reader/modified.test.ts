import { describe, expect, it } from 'vitest'

import type { IndexEntry } from './index-file'
import { MAX_COMPARED_BYTES, createByteGate, createComparer } from './modified'
import type { RepoFiles, RepoStat } from './repo-files'

const turn = () => new Promise<void>((resolve) => setTimeout(resolve))

describe('the bytes held at once', () => {
    it('stay within the limit, in the order asked for, and one larger than the limit is held alone', async () => {
        const holding = createByteGate(10)
        const running = new Map<string, () => void>()
        const ask = (name: string, bytes: number) => holding(bytes, () => new Promise<string>((done) => running.set(name, () => (running.delete(name), done(name)))))
        const asked = [ask('a', 6), ask('b', 4), ask('large', 50), ask('c', 1)]
        await turn()
        expect([...running.keys()]).toEqual(['a', 'b'])
        running.get('a')!()
        await turn()
        expect([...running.keys()]).toEqual(['b'])
        running.get('b')!()
        await turn()
        expect([...running.keys()]).toEqual(['large'])
        running.get('large')!()
        await turn()
        expect([...running.keys()]).toEqual(['c'])
        running.get('c')!()
        expect(await Promise.all(asked)).toEqual(['a', 'b', 'large', 'c'])
    })

    it('are let go when the work fails', async () => {
        const holding = createByteGate(10)
        await expect(holding(10, async () => Promise.reject(new Error('shut')))).rejects.toThrow('shut')
        expect(await holding(10, async () => 'read')).toBe('read')
    })
})

describe('whether a file is modified', () => {
    const entry: IndexEntry = { path: 'a.md', oid: 'x', mode: 0o100644, stage: 0, size: 5, mtimeSeconds: 10, mtimeNanoseconds: 999_999, unwatched: false, intentToAdd: false }
    function compared(stat: RepoStat | Error, extra: Partial<IndexEntry> = {}, indexTimeMs = 20_000) {
        const reads: string[] = []
        const files: RepoFiles = {
            list: async () => null,
            kind: async () => 'file',
            stat: async () => {
                if (stat instanceof Error) throw stat
                return stat
            },
            async read(path) {
                reads.push(path)
                return new TextEncoder().encode('words')
            },
        }
        return { answer: createComparer(files, indexTimeMs)({ ...entry, ...extra }), reads }
    }

    it('is not asked of a file as the index has it, unless it changed as the index was written', async () => {
        const same = compared({ size: 5, mtimeMs: 10_000 })
        expect(await same.answer).toBe(false)
        expect(same.reads).toEqual([])
        const racy = compared({ size: 5, mtimeMs: 10_000 }, {}, 10_000)
        expect(await racy.answer).toBe(true)
        expect(racy.reads).toEqual(['a.md'])
        // The index keeps a size in 32 bits.
        expect(await compared({ size: 2 ** 32 + 5, mtimeMs: 10_000 }).answer).toBe(false)
    })

    it('is so, unread, of a file over the cap whose time moved', async () => {
        const large = compared({ size: MAX_COMPARED_BYTES + 1, mtimeMs: 11_000 }, { size: MAX_COMPARED_BYTES + 1 })
        expect(await large.answer).toBe(true)
        expect(large.reads).toEqual([])
        const within = compared({ size: MAX_COMPARED_BYTES, mtimeMs: 11_000 }, { size: MAX_COMPARED_BYTES })
        await within.answer
        expect(within.reads).toEqual(['a.md'])
    })

    it('is so of a file that cannot be asked, and not known with the permission gone', async () => {
        expect(await compared(new DOMException('shut', 'NotReadableError')).answer).toBe(true)
        await expect(compared(new DOMException('no', 'NotAllowedError')).answer).rejects.toThrow('no')
    })
})
