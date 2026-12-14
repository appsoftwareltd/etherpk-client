import { describe, expect, it } from 'vitest'

import type { GitBlob, GitChange, GitStatus } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type DiffReads, readDiff, sameDiff } from './read-diff'
import type { GitReadSource } from './source'

const text = (value: string): GitBlob => ({ kind: 'text', text: value })

function reads(change: Partial<GitChange> | null, blobs: Record<string, GitBlob>, extra: Partial<DiffReads> = {}): DiffReads & { asked: string[] } {
    const asked: string[] = []
    const status: GitStatus = { branch: 'main', head: 'h', upstream: null, changes: change ? [{ path: 'a.md', from: null, staged: null, unstaged: null, ...change }] : [], ignored: [], nested: [], operation: null, prefix: '', limit: null, truncated: false }
    return {
        asked,
        status,
        source: {
            async blob(rev: string, path: string) {
                asked.push(`${rev}:${path}`)
                return blobs[`${rev}:${path}`] ?? { kind: 'missing' }
            },
        } as unknown as GitReadSource,
        async working(path) {
            asked.push(`working:${path}`)
            return blobs[`working:${path}`] ?? { kind: 'missing' }
        },
        isProtected: async () => false,
        ...extra,
    }
}

describe('what a diff shows', () => {
    it('is the index against the folder for a change not staged', async () => {
        const at = reads({ unstaged: 'modified' }, { 'index:a.md': text('one'), 'working:a.md': text('two') })
        expect(await readDiff({ side: 'unstaged', path: 'a.md' }, at)).toEqual({ kind: 'diff', before: 'one', after: 'two' })
    })

    it('is nothing against the file for one Git does not have, and the file against nothing for one that is gone', async () => {
        expect(await readDiff({ side: 'unstaged', path: 'a.md' }, reads({ unstaged: 'untracked' }, { 'index:a.md': text('not asked'), 'working:a.md': text('new') }))).toEqual({ kind: 'diff', before: '', after: 'new' })
        expect(await readDiff({ side: 'unstaged', path: 'a.md' }, reads({ unstaged: 'deleted' }, { 'index:a.md': text('was'), 'working:a.md': text('not asked') }))).toEqual({ kind: 'diff', before: 'was', after: '' })
    })

    it('is the last commit against the folder for a conflict, which has nothing staged', async () => {
        const at = reads({ unstaged: 'conflicted' }, { 'HEAD:a.md': text('ours'), 'working:a.md': text('<<<<<<<') })
        expect(await readDiff({ side: 'unstaged', path: 'a.md' }, at)).toEqual({ kind: 'diff', before: 'ours', after: '<<<<<<<' })
    })

    it('is the last commit against the index for a staged change, from the path a rename came from', async () => {
        const at = reads({ staged: 'renamed', from: 'old.md' }, { 'HEAD:old.md': text('one'), 'index:a.md': text('one more') })
        expect(await readDiff({ side: 'staged', path: 'a.md' }, at)).toEqual({ kind: 'diff', before: 'one', after: 'one more' })
        const removed = reads({ staged: 'deleted' }, { 'HEAD:a.md': text('was') })
        expect(await readDiff({ side: 'staged', path: 'a.md' }, removed)).toEqual({ kind: 'diff', before: 'was', after: '' })
    })

    it('is a commit against the one before it, and against nothing for the first', async () => {
        const at = reads(null, { 'p:old.md': text('one'), 'c:a.md': text('two') })
        expect(await readDiff({ side: 'commit', path: 'a.md', from: 'old.md', oid: 'c', parent: 'p' }, at)).toEqual({ kind: 'diff', before: 'one', after: 'two' })
        const first = reads(null, { 'c:a.md': text('two') })
        expect(await readDiff({ side: 'commit', path: 'a.md', from: null, oid: 'c', parent: null }, first)).toEqual({ kind: 'diff', before: '', after: 'two' })
        expect(first.asked).toEqual(['c:a.md'])
    })

    it('is words for what is not shown, a protected document before anything else', async () => {
        const of = { side: 'staged', path: 'a.md' } as const
        const shown = async (after: GitBlob, extra: Partial<DiffReads> = {}) => readDiff(of, reads({ staged: 'modified' }, { 'HEAD:a.md': text('one'), 'index:a.md': after }, extra))
        expect(await shown({ kind: 'binary' })).toEqual({ kind: 'words', words: 'This file is not text, so its changes are not shown.' })
        expect(await shown({ kind: 'too-large' })).toEqual({ kind: 'words', words: 'This file is too large to show its changes here.' })
        expect(await shown(text('one'))).toEqual({ kind: 'words', words: 'There is no difference to show.' })
        expect(await shown(text('secret'), { isProtected: async (texts) => texts.includes('secret') })).toEqual({ kind: 'words', words: 'This protected document changed. EtherPK does not show the text of protected documents here.' })
    })

    it('is not shown when a side, or whether it is protected, could not be read', async () => {
        const refused = async () => Promise.reject(new Error('not here'))
        const of = { side: 'staged', path: 'a.md' } as const
        // An empty side would draw the other as a whole new file.
        await expect(readDiff(of, reads({ staged: 'modified' }, {}, { source: { blob: refused } as unknown as GitReadSource }))).rejects.toThrow('not here')
        await expect(readDiff(of, reads({ staged: 'modified' }, { 'HEAD:a.md': text('one'), 'index:a.md': text('two') }, { isProtected: refused }))).rejects.toThrow('not here')
    })

    it('is drawn again only when it changed', () => {
        const diff = { kind: 'diff', before: 'a', after: 'b' } as const
        expect(sameDiff(diff, { ...diff })).toBe(true)
        expect(sameDiff(diff, { ...diff, after: 'c' })).toBe(false)
        expect(sameDiff(null, diff)).toBe(false)
        expect(sameDiff({ kind: 'words', words: 'x' }, { kind: 'words', words: 'x' })).toBe(true)
        expect(sameDiff({ kind: 'words', words: 'x' }, diff)).toBe(false)
    })
})
