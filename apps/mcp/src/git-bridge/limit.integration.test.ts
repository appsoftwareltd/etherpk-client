import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { type GitLog, type GitRequest, type GitStatus, gitCommitDetailsSchema, gitLogSchema, gitRequestSchema, gitStatusSchema } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type Fixture, type Served, createFixture, gitMissing } from './git-fixture'

// A folder below the top of its repository (ADR 0241), over the real git. Skipped where there is none.

let at: Fixture
let served: Served

const run = (request: object) => served.run(request as never)
const code = (request: object) => run(request).then(() => 'done', (error: { code?: string }) => error.code)
const status = async (): Promise<GitStatus> => gitStatusSchema.parse(await run({ op: 'status', ignored: true }))
const log = async (): Promise<GitLog> => gitLogSchema.parse(await run({ op: 'log', limit: 50 }))
const details = async (oid: string, parent: string | null) => gitCommitDetailsSchema.parse(await run({ op: 'commit-details', oid, parent }))
const changesOf = (read: GitStatus) => Object.fromEntries(read.changes.map((change) => [change.path, [change.staged, change.unstaged]]))
const oidOf = (rev = 'HEAD') => at.git('rev-parse', rev).trim()
const commitAll = (message: string) => {
    at.git('add', '--all')
    at.git('commit', '--quiet', '-m', message)
    return oidOf()
}
const serveGuide = async (options: { hooks?: boolean; whole?: boolean } = {}) => (served = await at.serve({ path: join(at.repo, 'guide'), ...options }))

describe.skipIf(gitMissing)('a folder below the top of its repository', { timeout: 30_000 }, () => {
    beforeEach(async () => {
        at = createFixture()
        at.write('plan.md', 'one\n')
        at.write('guide/a.md', 'a\n')
        at.write('guidebook/b.md', 'b\n')
        commitAll('Start')
        await serveGuide()
    })
    afterEach(() => at.dispose())

    describe('what it reads', () => {
        it('lists the changes in the folder and no others, and says what it is limited to', async () => {
            at.write('plan.md', 'two\n')
            at.write('guide/a.md', 'two\n')
            at.write('guide/new.md', 'x')
            at.write('guidebook/c.md', 'x')
            at.write('outside.md', 'x')
            at.write('.gitignore', 'out/\n')
            at.write('out/x', 'x')
            at.write('guide/out/x', 'x')
            const read = await status()
            expect(changesOf(read)).toEqual({ 'guide/a.md': [null, 'modified'], 'guide/new.md': [null, 'untracked'] })
            expect(read.ignored).toEqual(['guide/out/'])
            expect(read).toMatchObject({ prefix: 'guide/', branch: 'main', limit: { repository: 'notes', toPush: 0, outsideToPush: 0 } })
        })

        it('is not limited at the top of the repository, or with the whole repository', async () => {
            at.write('plan.md', 'two\n')
            served = await at.serve()
            expect(await status()).toMatchObject({ limit: null, prefix: '' })
            await serveGuide({ whole: true })
            const read = await status()
            expect(read).toMatchObject({ limit: null, prefix: 'guide/' })
            expect(changesOf(read)).toEqual({ 'plan.md': [null, 'modified'] })
        })

        it('marks the whole folder ignored when the repository ignores it', async () => {
            at.write('.gitignore', 'build/\n')
            at.write('build/notes/a.md', 'x')
            served = await at.serve({ path: join(at.repo, 'build', 'notes') })
            expect((await status()).ignored).toEqual(['build/notes/'])
            expect(changesOf(await status())).toEqual({})
        })

        it('shows a file moved across the folder\'s edge as added or deleted', async () => {
            at.git('mv', 'plan.md', 'guide/plan.md')
            at.git('mv', 'guide/a.md', 'a.md')
            expect(await status()).toMatchObject({ changes: [{ path: 'guide/a.md', staged: 'deleted', from: null }, { path: 'guide/plan.md', staged: 'added', from: null }] })
            commitAll('Move')
            const [move] = (await log()).commits
            expect(await details(move.oid, move.parents[0])).toMatchObject({ files: [{ path: 'guide/a.md', kind: 'deleted', from: null }, { path: 'guide/plan.md', kind: 'added', from: null }], outside: 2 })
        })

        it('reads the history of the folder, on every branch, with the parents it shows', async () => {
            const start = oidOf()
            at.write('plan.md', 'two\n')
            commitAll('Outside')
            at.git('switch', '--quiet', '-c', 'side', start)
            at.write('guide/side.md', 'x')
            const side = commitAll('In the guide, on the side')
            at.git('switch', '--quiet', 'main')
            at.write('guide/a.md', 'two\n')
            at.write('plan.md', 'three\n')
            const both = commitAll('In both')
            at.git('merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side')
            const merge = oidOf()
            at.write('plan.md', 'four\n')
            commitAll('Outside again')
            const read = await log()
            expect(read.commits.map((commit) => commit.subject)).toEqual(expect.arrayContaining(['Merge side', 'In both', 'In the guide, on the side', 'Start']))
            expect(read.commits).toHaveLength(4)
            expect(Object.fromEntries(read.commits.map((commit) => [commit.oid, commit.parents]))).toEqual({ [merge]: [both, side], [both]: [start], [side]: [start], [start]: [] })
            // The current branch is on the newest commit shown, although its last commit is not in the folder.
            expect(read).toMatchObject({ head: merge, branch: 'main', more: false })
            expect(read.refs.find((ref) => ref.name === 'main')?.oid).toBe(merge)
            expect(read.refs.find((ref) => ref.name === 'side')?.oid).toBe(side)
            expect(await details(both, start)).toMatchObject({ files: [{ path: 'guide/a.md', kind: 'modified' }], outside: 1, message: 'In both' })
            expect(await details(start, null)).toMatchObject({ files: [{ path: 'guide/a.md', kind: 'added' }], outside: 2 })
            expect(await details(merge, both)).toMatchObject({ files: [{ path: 'guide/side.md', kind: 'added' }], outside: 0 })
        })

        it('leaves a merge that joins nothing of the folder\'s out of the history, the current branch on the commit it came to', async () => {
            at.git('switch', '--quiet', '-c', 'side')
            at.write('guide/side.md', 'x')
            const side = commitAll('In the guide, on the side')
            at.git('switch', '--quiet', 'main')
            at.write('plan.md', 'two\n')
            commitAll('Outside')
            at.git('merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side')
            const read = await log()
            expect(read.commits.map((commit) => commit.subject)).toEqual(['In the guide, on the side', 'Start'])
            expect(read.head).toBe(side)
        })

        it('reads a merge of two lines that made the same change, and counts what a merge brought from outside', async () => {
            at.git('switch', '--quiet', '-c', 'side')
            at.write('guide/a.md', 'two\n')
            at.write('plan.md', 'two\n')
            commitAll('On the side')
            at.git('switch', '--quiet', 'main')
            at.write('guide/a.md', 'two\n')
            commitAll('The same here')
            at.git('merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side')
            const merge = (await log()).commits.find((commit) => commit.subject === 'Merge side')!
            expect(merge.parents).toHaveLength(2)
            expect(await details(merge.oid, merge.parents[0])).toMatchObject({ message: 'Merge side', files: [], outside: 1 })
        })

        it('has no history where no commit touched the folder', async () => {
            at.write('fresh/a.md', 'x')
            served = await at.serve({ path: join(at.repo, 'fresh') })
            expect(await log()).toMatchObject({ commits: [], head: null })
        })

        it('refuses the details of a commit that did not touch the folder', async () => {
            at.write('plan.md', 'two\n')
            const oid = commitAll('Outside')
            expect(await code({ op: 'commit-details', oid, parent: oidOf('HEAD^') })).toBe('limited')
        })

        it('reads a file in the folder, and none outside it', async () => {
            expect(await run({ op: 'blob', rev: 'HEAD', path: 'guide/a.md' })).toEqual({ kind: 'text', text: 'a\n' })
            expect(await run({ op: 'blob', rev: 'index', path: 'guide/a.md' })).toEqual({ kind: 'text', text: 'a\n' })
            expect(await run({ op: 'blob', rev: oidOf(), path: 'guide/a.md' })).toEqual({ kind: 'text', text: 'a\n' })
            for (const path of ['plan.md', 'guidebook/b.md', 'guide', 'Guide/a.md']) for (const rev of ['HEAD', 'index', oidOf()]) expect(await code({ op: 'blob', rev, path }), path).toBe('limited')
        })

        it('reads no file through the id of a folder of the repository', async () => {
            at.write('other/guide/a.md', 'secret\n')
            commitAll('Another guide')
            expect(await run({ op: 'blob', rev: oidOf('HEAD:other'), path: 'guide/a.md' })).toEqual({ kind: 'missing' })
        })
    })

    describe('what it writes', () => {
        it('stages, unstages and discards in the folder, and refuses a path outside it', async () => {
            at.write('plan.md', 'two\n')
            at.write('guide/a.md', 'two\n')
            at.write('guide/new.md', 'x')
            at.write('draft.md', 'x')
            for (const path of ['plan.md', 'draft.md', 'guidebook/b.md', 'guide']) {
                for (const op of ['stage', 'unstage']) expect(await code({ op, paths: ['guide/a.md', path] }), `${op} ${path}`).toBe('limited')
                expect(await code({ op: 'discard', tracked: [path], untracked: [] }), path).toBe('limited')
                expect(await code({ op: 'discard', tracked: [], untracked: [path] }), path).toBe('limited')
            }
            expect(at.git('diff', '--cached', '--name-only')).toBe('')
            expect(readFileSync(join(at.repo, 'plan.md'), 'utf8')).toBe('two\n')
            expect(existsSync(join(at.repo, 'draft.md'))).toBe(true)
            await run({ op: 'stage', paths: ['guide/a.md', 'guide/new.md'] })
            await run({ op: 'unstage', paths: ['guide/new.md'] })
            await run({ op: 'discard', tracked: [], untracked: ['guide/new.md'] })
            expect(changesOf(await status())).toEqual({ 'guide/a.md': ['modified', null] })
            await run({ op: 'commit', message: 'In the guide' })
            expect(at.git('show', '--format=', '--name-only').trim()).toBe('guide/a.md')
        })

        it('reaches nothing through a symbolic link in the folder', async () => {
            at.write('plan.md', 'two\n')
            at.write('other/draft.md', 'x')
            symlinkSync('..', join(at.repo, 'guide', 'link'))
            for (const request of [{ op: 'stage', paths: ['guide/link/plan.md'] }, { op: 'discard', tracked: ['guide/link/plan.md'], untracked: [] }, { op: 'discard', tracked: [], untracked: ['guide/link/other/draft.md'] }]) await code(request)
            expect(at.git('diff', '--cached', '--name-only')).toBe('')
            expect(readFileSync(join(at.repo, 'plan.md'), 'utf8')).toBe('two\n')
            expect(existsSync(join(at.repo, 'other', 'draft.md'))).toBe(true)
        })

        it('refuses a commit while files outside are staged, and says how many', async () => {
            at.write('plan.md', 'two\n')
            at.write('new.md', 'x')
            at.write('guide/a.md', 'two\n')
            at.git('add', '--all')
            await expect(run({ op: 'commit', message: 'x' })).rejects.toMatchObject({ code: 'staged-outside', count: 2 })
            await expect(run({ op: 'amend', message: 'x' })).rejects.toMatchObject({ code: 'staged-outside', count: 2 })
            at.git('restore', '--staged', 'plan.md', 'new.md')
            await run({ op: 'commit', message: 'x' })
            expect(at.git('show', '--format=', '--name-only').trim()).toBe('guide/a.md')
        })

        it('counts a moved file as both of its paths, and a submodule\'s new version', async () => {
            at.git('mv', 'plan.md', 'moved.md')
            await expect(run({ op: 'commit', message: 'x' })).rejects.toMatchObject({ code: 'staged-outside', count: 2 })
            at.git('reset', '--quiet', '--hard')
            at.git('update-index', '--add', '--cacheinfo', `160000,${oidOf()},module`)
            at.write('guide/a.md', 'two\n')
            at.git('add', 'guide/a.md')
            await expect(run({ op: 'commit', message: 'x' })).rejects.toMatchObject({ code: 'staged-outside', count: 1 })
        })

        it('checks what is staged before the first commit too', async () => {
            const fresh = join(at.root, 'fresh')
            mkdirSync(join(fresh, 'guide'), { recursive: true })
            at.gitIn(fresh, 'init', '--quiet')
            writeFileSync(join(fresh, 'plan.md'), 'x')
            writeFileSync(join(fresh, 'guide', 'a.md'), 'x')
            at.gitIn(fresh, 'add', '--all')
            served = await at.serve({ path: join(fresh, 'guide') })
            await expect(run({ op: 'commit', message: 'x' })).rejects.toMatchObject({ code: 'staged-outside', count: 1 })
            expect(await code({ op: 'amend', message: 'x' })).not.toBe('done')
            at.gitIn(fresh, 'rm', '--cached', '--quiet', 'plan.md')
            await run({ op: 'commit', message: 'x' })
            expect(await status()).toMatchObject({ limit: { toPush: 0, outsideToPush: 0 }, changes: [] })
        })

        it('amends a commit that stayed in the folder, and refuses one that did not', async () => {
            expect(await code({ op: 'amend', message: 'x' })).toBe('amend-outside')
            at.write('guide/a.md', 'two\n')
            commitAll('In the guide')
            await run({ op: 'amend', message: 'Better words' })
            expect(at.git('log', '-1', '--format=%s').trim()).toBe('Better words')
        })

        it('refuses what acts on the whole repository, and changes nothing', async () => {
            at.git('branch', 'side')
            for (const request of [{ op: 'switch', branch: 'side' }, { op: 'create-branch', branch: 'new' }, { op: 'pull' }, { op: 'continue' }, { op: 'abort' }]) expect(await code(request), request.op).toBe('limited')
            expect(at.git('branch', '--format=%(refname:short)').trim().split('\n')).toEqual(['main', 'side'])
            expect(at.git('symbolic-ref', '--short', 'HEAD').trim()).toBe('main')
        })

        it('shows a merge that stopped, stages in it, and leaves finishing it', async () => {
            at.git('switch', '--quiet', '-c', 'side')
            at.write('guide/a.md', 'theirs\n')
            at.write('plan.md', 'theirs\n')
            commitAll('Theirs')
            at.git('switch', '--quiet', 'main')
            at.write('guide/a.md', 'ours\n')
            at.write('plan.md', 'ours\n')
            commitAll('Ours')
            expect(() => at.git('merge', 'side')).toThrow()
            expect(await status()).toMatchObject({ operation: { kind: 'merge' }, changes: [{ path: 'guide/a.md', unstaged: 'conflicted' }] })
            at.write('guide/a.md', 'both\n')
            await run({ op: 'stage', paths: ['guide/a.md'] })
            for (const request of [{ op: 'commit', message: 'x' }, { op: 'amend', message: null }]) expect(await code(request)).toBe('operation-limited')
            for (const op of ['continue', 'abort']) expect(await code({ op })).toBe('limited')
            expect(await status()).toMatchObject({ operation: { kind: 'merge' }, changes: [{ path: 'guide/a.md', staged: 'modified', unstaged: null }] })
        })

        it('does it all with the whole repository', async () => {
            await serveGuide({ whole: true })
            at.write('plan.md', 'two\n')
            expect(await run({ op: 'blob', rev: 'HEAD', path: 'plan.md' })).toEqual({ kind: 'text', text: 'one\n' })
            await run({ op: 'stage', paths: ['plan.md'] })
            await run({ op: 'amend', message: 'Both' })
            await run({ op: 'create-branch', branch: 'new' })
            await run({ op: 'switch', branch: 'main' })
            expect(at.git('log', '-1', '--format=%s').trim()).toBe('Both')
        })

        it('runs a hook with hooks on, which can act outside the folder', async () => {
            mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
            const hook = join(at.repo, '.git', 'hooks', 'pre-commit')
            writeFileSync(hook, '#!/bin/sh\necho hook > plan.md\n')
            chmodSync(hook, 0o755)
            at.write('guide/a.md', 'two\n')
            await serveGuide()
            await run({ op: 'stage', paths: ['guide/a.md'] })
            expect(await code({ op: 'commit', message: 'x' })).toBe('hooks-off')
            await serveGuide({ hooks: true })
            await run({ op: 'commit', message: 'x' })
            expect(readFileSync(join(at.repo, 'plan.md'), 'utf8')).toBe('hook\n')
        })
    })

    describe('with a remote', () => {
        beforeEach(async () => {
            const remote = join(at.root, 'remote.git')
            execFileSync('git', ['init', '--quiet', '--bare', remote])
            at.git('remote', 'add', 'origin', remote)
            await serveGuide()
        })

        it('counts the commits to push, and those that changed files outside', async () => {
            // Nothing is on the remote yet, so all of it is to push.
            expect((await status()).limit).toEqual({ repository: 'notes', toPush: 1, outsideToPush: 1 })
            await run({ op: 'push' })
            expect((await status()).limit).toEqual({ repository: 'notes', toPush: 0, outsideToPush: 0 })
            at.write('guide/a.md', 'two\n')
            commitAll('In the guide')
            at.write('plan.md', 'two\n')
            commitAll('Outside')
            at.write('guide/a.md', 'three\n')
            at.write('plan.md', 'three\n')
            commitAll('In both')
            at.write('guide/a.md', 'four\n')
            commitAll('In the guide again')
            expect((await status()).limit).toEqual({ repository: 'notes', toPush: 4, outsideToPush: 2 })
            await run({ op: 'fetch' })
            await run({ op: 'push' })
            expect(await status()).toMatchObject({ upstream: { ahead: 0 }, limit: { toPush: 0, outsideToPush: 0 } })
            // A branch that follows nothing is pushed whole, less what the remote has already.
            at.git('switch', '--quiet', '-c', 'side')
            at.write('guide/a.md', 'five\n')
            commitAll('On the side')
            expect(await status()).toMatchObject({ upstream: null, limit: { toPush: 1, outsideToPush: 0 } })
        })
    })

    it('gives the details of no commit that is not the folder\'s, whatever parent it is given', async () => {
        const start = at.git('rev-parse', 'HEAD').trim()
        at.write('guide/a.md', 'changed\n')
        commitAll('In the folder')
        const inside = at.git('rev-parse', 'HEAD').trim()
        at.write('secret name.md', 'x\n')
        commitAll('Outside it')
        const outside = at.git('rev-parse', 'HEAD').trim()
        served = await at.serve({ path: join(at.repo, 'guide') })
        const details = (oid: string, parent: string | null) => code({ op: 'commit-details', oid, parent })
        expect(await details(inside, start)).toBe('done')
        for (const parent of [inside, start, null]) expect(await details(outside, parent)).toBe('limited')
        expect(await details(start, outside)).toBe('bad-request')
        expect(await details(at.git('rev-parse', 'HEAD^{tree}').trim(), start)).toBe('bad-request')
    })

    it('tells the message of a merge only when the folder\'s history holds it', async () => {
        const main = at.git('branch', '--show-current').trim()
        at.git('switch', '--quiet', '--create', 'side')
        at.write('outside.md', 'x\n')
        commitAll('Outside')
        at.git('switch', '--quiet', main)
        at.write('other.md', 'x\n')
        commitAll('Outside too')
        at.git('merge', '--quiet', '--no-ff', '-m', 'A merge of other things', 'side')
        const merge = at.git('rev-parse', 'HEAD').trim()
        expect(await code({ op: 'commit-details', oid: merge, parent: null })).toBe('limited')
    })

    it('has the same history when the person has Git follow a file through its renames', async () => {
        at.write('outside.md', 'x\n')
        commitAll('Outside')
        at.git('mv', 'guide/a.md', 'guide/b.md')
        commitAll('Rename')
        const read = async () => ((await run({ op: 'log', limit: 20 })) as GitLog).commits
        const before = await read()
        at.git('config', '--global', 'log.follow', 'true')
        expect(await read()).toEqual(before)
    })

    it('counts a commit outside that a later one took back', async () => {
        const remote = join(at.root, 'back.git')
        at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
        at.git('remote', 'add', 'origin', remote)
        const main = at.git('branch', '--show-current').trim()
        at.git('push', '--quiet', '-u', 'origin', main)
        at.git('switch', '--quiet', '--create', 'side')
        at.write('outside.md', 'x\n')
        commitAll('Outside')
        at.git('rm', '--quiet', 'outside.md')
        commitAll('Taken back')
        at.git('switch', '--quiet', main)
        at.write('guide/a.md', 'here\n')
        commitAll('Here')
        at.git('merge', '--quiet', '--no-ff', '--no-edit', 'side')
        served = await at.serve({ path: join(at.repo, 'guide') })
        expect((await status()).limit).toMatchObject({ toPush: 4, outsideToPush: 2 })
    })

    it('counts what a push sends when the branch it follows is gone from the remote', async () => {
        const remote = join(at.root, 'gone.git')
        at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
        at.git('remote', 'add', 'origin', remote)
        at.git('push', '--quiet', '-u', 'origin', 'HEAD')
        at.git('switch', '--quiet', '--create', 'side')
        at.git('push', '--quiet', '-u', 'origin', 'side')
        at.write('outside.md', 'x\n')
        commitAll('Outside')
        at.gitIn(remote, 'update-ref', '-d', 'refs/heads/side')
        at.git('fetch', '--quiet', '--prune')
        served = await at.serve({ path: join(at.repo, 'guide') })
        expect(await status()).toMatchObject({ upstream: { gone: true, ahead: null }, limit: { toPush: 1, outsideToPush: 1 } })
    })

    it('takes no folder for limited that it cannot say the limits of', async () => {
        for (const name of ['a\nb', 'a/\nb']) {
            const odd = join(at.repo, name)
            mkdirSync(odd, { recursive: true })
            served = await at.serve({ path: odd, approve: false })
            expect(await code({ op: 'status', ignored: false }), name).toBe('failed')
        }
    })

    it('leaves everything outside the folder as it was, whatever it is asked', async () => {
        const paths = ['guide/a.md', 'guide/new.md', 'guide/sub/x.md', 'plan.md', 'draft.md', 'guidebook/b.md', 'guide', 'guide/link/plan.md', 'guide/../plan.md', 'other/guide/a.md']
        const somePaths = fc.array(fc.constantFrom(...paths), { minLength: 1, maxLength: 3 })
        const request = fc.oneof(
            fc.record({ op: fc.constantFrom('stage', 'unstage'), paths: somePaths }),
            fc.record({ op: fc.constant('discard'), tracked: fc.array(fc.constantFrom(...paths), { maxLength: 2 }), untracked: fc.array(fc.constantFrom(...paths), { maxLength: 2 }) }),
            fc.record({ op: fc.constant('commit'), message: fc.constant('A commit') }),
            fc.record({ op: fc.constant('amend'), message: fc.constantFrom(null, 'Amended') }),
            fc.record({ op: fc.constantFrom('switch', 'create-branch'), branch: fc.constantFrom('side', 'new') }),
            fc.record({ op: fc.constantFrom('pull', 'fetch', 'continue', 'abort') }),
        )
        /** An edit of the person's own, in the folder or out of it, between requests. */
        const edit = fc.record({ edit: fc.constantFrom('guide/a.md', 'guide/new.md', 'guide/sub/x.md', 'plan.md', 'draft.md'), text: fc.constantFrom('x\n', 'y\n'), add: fc.boolean() })
        const outside = (path: string) => path !== '' && !path.startsWith('guide/')
        const lines = (text: string) => text.split('\n')
        /** The text and the index of everything outside, and what every commit since the start changed there. */
        const snapshot = (start: string) => ({
            index: lines(at.git('ls-files', '--stage')).filter((line) => outside(line.split('\t')[1] ?? '')),
            files: ['plan.md', 'draft.md', 'guidebook/b.md', 'other/guide/a.md'].map((path) => (existsSync(join(at.repo, path)) ? readFileSync(join(at.repo, path), 'utf8') : null)),
            committed: lines(at.git('log', '--all', '--format=', '--name-only', '--no-renames', `${start}..`)).filter(outside),
            branches: at.git('branch', '--format=%(refname)'),
        })
        await fc.assert(
            fc.asyncProperty(fc.array(fc.oneof({ weight: 3, arbitrary: request }, { weight: 1, arbitrary: edit }), { minLength: 1, maxLength: 8 }), async (steps) => {
                at.dispose()
                at = createFixture()
                at.write('plan.md', 'one\n')
                at.write('guide/a.md', 'a\n')
                at.write('guidebook/b.md', 'b\n')
                at.write('other/guide/a.md', 'x\n')
                const start = commitAll('Start')
                at.git('branch', 'side')
                at.write('guide/a.md', 'in the guide\n')
                commitAll('In the guide')
                at.write('plan.md', 'changed\n')
                at.write('draft.md', 'new\n')
                symlinkSync('..', join(at.repo, 'guide', 'link'))
                await serveGuide()
                let before = snapshot(start)
                for (const step of steps) {
                    if ('edit' in step) {
                        at.write(step.edit, step.text)
                        if (step.add) at.git('add', '--', step.edit)
                        before = { ...before, ...snapshot(start) }
                        continue
                    }
                    if (!gitRequestSchema.safeParse({ ...step, folder: 'f' }).success) continue
                    await code(step as Omit<GitRequest, 'folder'>)
                    expect(snapshot(start), JSON.stringify(step)).toEqual(before)
                }
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 25), seed: 20_261_125 },
        )
    }, 300_000)
})
