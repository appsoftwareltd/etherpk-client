import { describe, expect, it } from 'vitest'

import { parseLog, parseNameStatus, parseRefs, parseStatus, splitNested } from './parse'

const z = (...records: string[]) => records.map((record) => `${record}\0`).join('')
const OID = 'a'.repeat(40)

describe('parseStatus', () => {
    it('reads the branch, its upstream and how far apart they are', () => {
        const status = parseStatus(z(`# branch.oid ${OID}`, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -1'))
        expect(status).toMatchObject({ head: OID, branch: 'main', upstream: { name: 'origin/main', ahead: 2, behind: 1, gone: false }, changes: [] })
    })

    it('counts nothing against a followed branch that is gone from the remote, or before the first commit', () => {
        const upstream = (oid: string) => parseStatus(z(`# branch.oid ${oid}`, '# branch.head main', '# branch.upstream origin/main')).upstream
        expect(upstream(OID)).toEqual({ name: 'origin/main', ahead: null, behind: null, gone: true })
        expect(upstream('(initial)')).toEqual({ name: 'origin/main', ahead: null, behind: null, gone: false })
    })

    it('reads a repository with no commits, and one with a commit checked out by itself', () => {
        expect(parseStatus(z('# branch.oid (initial)', '# branch.head main'))).toMatchObject({ head: null, branch: 'main' })
        expect(parseStatus(z(`# branch.oid ${OID}`, '# branch.head (detached)'))).toMatchObject({ head: OID, branch: null })
    })

    it('reads both sides of a change, a path with spaces, and a rename with the path it came from', () => {
        const status = parseStatus(
            z(`1 MM N... 100644 100644 100644 ${OID} ${OID} a file.md`, `1 .D N... 100644 100644 000000 ${OID} ${OID} gone.md`, `2 R. N... 100644 100644 100644 ${OID} ${OID} R100 new name.md`, 'old name.md', '? draft.md', '! build/'),
        )
        expect(status.changes).toEqual([
            { path: 'a file.md', from: null, staged: 'modified', unstaged: 'modified' },
            { path: 'gone.md', from: null, staged: null, unstaged: 'deleted' },
            { path: 'new name.md', from: 'old name.md', staged: 'renamed', unstaged: null },
            { path: 'draft.md', from: null, staged: null, unstaged: 'untracked' },
        ])
        expect(status.ignored).toEqual(['build/'])
    })

    it('reads a conflict, and leaves a submodule out', () => {
        const status = parseStatus(z(`u UU N... 100644 100644 100644 100644 ${OID} ${OID} ${OID} both.md`, `1 .M SC.. 160000 160000 160000 ${OID} ${OID} library`))
        expect(status.changes).toEqual([{ path: 'both.md', from: null, staged: null, unstaged: 'conflicted' }])
    })

    it('takes an untracked repository inside this one out of the changes', () => {
        const status = parseStatus(z('? inner/', '? a.md'))
        expect(splitNested(status.changes)).toEqual({ changes: [{ path: 'a.md', from: null, staged: null, unstaged: 'untracked' }], nested: ['inner'] })
    })
})

describe('the history', () => {
    it('reads commits, a first one with no parent and a merge with two', () => {
        const [merge, first] = parseLog(`${OID}\x1f${'b'.repeat(40)} ${'c'.repeat(40)}\x1fSam\x1f1700000000\x1fMerge it\0${'b'.repeat(40)}\x1f\x1fSam\x1f1600000000\x1fStart\0`)
        expect(merge).toEqual({ oid: OID, parents: ['b'.repeat(40), 'c'.repeat(40)], author: 'Sam', time: 1_700_000_000, subject: 'Merge it' })
        expect(first.parents).toEqual([])
    })

    it('reads refs, takes an annotated tag to its commit, and leaves out a remote HEAD', () => {
        const lines = [`refs/heads/main\x1f${OID}\x1f\x1f`, `refs/remotes/origin/HEAD\x1f${OID}\x1f\x1frefs/remotes/origin/main`, `refs/remotes/origin/main\x1f${OID}\x1f\x1f`, `refs/tags/v1\x1f${'d'.repeat(40)}\x1f${OID}\x1f`]
        expect(parseRefs(lines.join('\n'))).toEqual([
            { kind: 'branch', name: 'main', oid: OID },
            { kind: 'remote', name: 'origin/main', oid: OID },
            { kind: 'tag', name: 'v1', oid: OID },
        ])
    })

    it('reads a commit\'s files', () => {
        expect(parseNameStatus('M\0a b.md\0R090\0old.md\0new.md\0A\0x.md\0D\0y.md\0C100\0x.md\0z.md\0')).toEqual([
            { path: 'a b.md', from: null, kind: 'modified' },
            { path: 'new.md', from: 'old.md', kind: 'renamed' },
            { path: 'x.md', from: null, kind: 'added' },
            { path: 'y.md', from: null, kind: 'deleted' },
            { path: 'z.md', from: null, kind: 'added' },
        ])
    })
})
