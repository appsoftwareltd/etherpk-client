import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { type GitLog, type GitStatus, gitCommitDetailsSchema, gitLogSchema, gitStatusSchema, isBranchName } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type Fixture, type Served, createFixture, gitMissing } from './git-fixture'

// The real git, in temporary repositories. Skipped, and reported as skipped, where there is none.

let at: Fixture
let served: Served

const status = async (from = served): Promise<GitStatus> => gitStatusSchema.parse(await from.run({ op: 'status', ignored: true } as never))
const paths = (list: string[]) => ({ paths: list })
const changesOf = (read: GitStatus) => Object.fromEntries(read.changes.map((change) => [change.path, [change.staged, change.unstaged]]))
const run = (request: object) => served.run(request as never)
const code = (request: object) => run(request).then(() => 'done', (error: { code?: string }) => error.code)

describe.skipIf(gitMissing)('the Git Bridge over the real git', { timeout: 30_000 }, () => {
    beforeEach(async () => {
        at = createFixture()
        at.write('plan.md', 'one\n')
        at.write('list.md', 'beans\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
        served = await at.serve()
    })
    afterEach(() => at.dispose())

    it('reads the status: staged, not staged, untracked, ignored and a nested repository', async () => {
        at.write('plan.md', 'two\n')
        at.write('new note.md', 'x\n')
        at.write('.gitignore', 'build/\n')
        at.write('build/out.txt', 'x')
        mkdirSync(join(at.repo, 'inner'))
        at.gitIn(join(at.repo, 'inner'), 'init', '--quiet')
        at.gitIn(join(at.repo, 'inner'), 'commit', '--quiet', '--allow-empty', '-m', 'x')
        at.git('mv', 'list.md', 'shopping.md')
        const read = await status()
        expect(changesOf(read)).toEqual({ 'plan.md': [null, 'modified'], 'shopping.md': ['renamed', null], '.gitignore': [null, 'untracked'], 'new note.md': [null, 'untracked'] })
        expect(read.changes.find((change) => change.path === 'shopping.md')?.from).toBe('list.md')
        expect(read.ignored).toEqual(['build/'])
        expect(read.nested).toEqual(['inner'])
        expect(read).toMatchObject({ branch: 'main', upstream: null, operation: null, prefix: '', truncated: false })
    })

    it('stages, unstages, commits and amends', async () => {
        at.write('plan.md', 'two\n')
        at.write('-odd name.md', 'x\n')
        at.write(':(top)x.md', 'x\n')
        await run({ op: 'stage', ...paths(['plan.md', '-odd name.md', ':(top)x.md']) })
        expect(changesOf(await status())).toEqual({ 'plan.md': ['modified', null], '-odd name.md': ['added', null], ':(top)x.md': ['added', null] })
        await run({ op: 'unstage', ...paths(['-odd name.md']) })
        expect(changesOf(await status())['-odd name.md']).toEqual([null, 'untracked'])
        await run({ op: 'commit', message: '# Not a comment\n\nBody' })
        expect(at.git('log', '-1', '--format=%B').trim()).toBe('# Not a comment\n\nBody')
        await run({ op: 'amend', message: 'Better words' })
        expect(at.git('log', '--format=%s').trim().split('\n')).toEqual(['Better words', 'Start'])
        expect(await code({ op: 'commit', message: 'Nothing' })).toBe('nothing-staged')
    })

    it('unstages before the first commit', async () => {
        const fresh = join(at.root, 'fresh')
        mkdirSync(fresh)
        at.gitIn(fresh, 'init', '--quiet')
        writeFileSync(join(fresh, 'a.md'), 'x')
        served = await at.serve({ path: fresh })
        await run({ op: 'stage', ...paths(['a.md']) })
        await run({ op: 'unstage', ...paths(['a.md']) })
        expect(changesOf(await status())).toEqual({ 'a.md': [null, 'untracked'] })
        expect(await run({ op: 'log', limit: 10 })).toMatchObject({ commits: [], head: null, branch: 'main' })
    })

    it('discards: a tracked file comes back, an untracked one is deleted, and nothing else is touched', async () => {
        at.write('plan.md', 'two\n')
        at.write('list.md', 'keep this\n')
        at.write('draft.md', 'x')
        at.write('draft2.md', 'x')
        await run({ op: 'discard', tracked: ['plan.md'], untracked: ['draft.md'] })
        expect(readFileSync(join(at.repo, 'plan.md'), 'utf8')).toBe('one\n')
        expect(existsSync(join(at.repo, 'draft.md'))).toBe(false)
        expect(changesOf(await status())).toEqual({ 'list.md': [null, 'modified'], 'draft2.md': [null, 'untracked'] })
    })

    it('reads the history, a commit and its files, and a file at a commit and in the index', async () => {
        at.git('switch', '--quiet', '-c', 'side')
        at.write('side.md', 'x\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'On the side')
        at.git('tag', '-a', 'v1', '-m', 'tagged')
        at.git('switch', '--quiet', 'main')
        at.git('merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side')
        const log = gitLogSchema.parse(await run({ op: 'log', limit: 10 })) as GitLog
        expect(log.commits.map((commit) => commit.subject)).toEqual(['Merge side', 'On the side', 'Start'])
        expect(log.commits[0].parents).toHaveLength(2)
        expect(log.refs.map((ref) => `${ref.kind} ${ref.name}`).sort()).toEqual(['branch main', 'branch side', 'tag v1'])
        expect(log.refs.find((ref) => ref.name === 'v1')?.oid).toBe(log.commits[1].oid)
        const merge = gitCommitDetailsSchema.parse(await run({ op: 'commit-details', oid: log.commits[0].oid, parent: log.commits[0].parents[0] }))
        expect(merge).toMatchObject({ message: 'Merge side', files: [{ path: 'side.md', kind: 'added' }] })
        const first = gitCommitDetailsSchema.parse(await run({ op: 'commit-details', oid: log.commits[2].oid, parent: null }))
        expect(first.files.map((file) => file.path).sort()).toEqual(['list.md', 'plan.md'])
        at.write('plan.md', 'staged\n')
        at.git('add', 'plan.md')
        expect(await run({ op: 'blob', rev: 'HEAD', path: 'plan.md' })).toEqual({ kind: 'text', text: 'one\n' })
        expect(await run({ op: 'blob', rev: 'index', path: 'plan.md' })).toEqual({ kind: 'text', text: 'staged\n' })
        expect(await run({ op: 'blob', rev: log.commits[2].oid, path: 'side.md' })).toEqual({ kind: 'missing' })
        at.write('picture.bin', 'a\0b')
        at.git('add', '.')
        expect(await run({ op: 'blob', rev: 'index', path: 'picture.bin' })).toEqual({ kind: 'binary' })
        at.write('large.txt', 'x'.repeat(3 * 1024 * 1024))
        at.git('add', '.')
        expect(await run({ op: 'blob', rev: 'index', path: 'large.txt' })).toEqual({ kind: 'too-large' })
    })

    it('says there is more history than was asked for', async () => {
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Two')
        expect(await run({ op: 'log', limit: 1 })).toMatchObject({ more: true, commits: [{ subject: 'Two' }] })
        expect(await run({ op: 'log', limit: 2 })).toMatchObject({ more: false })
    })

    it('creates and switches branch, and will not write over changes', async () => {
        await run({ op: 'create-branch', branch: 'feature/one' })
        at.write('plan.md', 'on the branch\n')
        at.git('commit', '--quiet', '-am', 'Branch')
        await run({ op: 'switch', branch: 'main' })
        expect(await run({ op: 'branches' })).toEqual({ current: 'main', names: ['feature/one', 'main'] })
        at.write('plan.md', 'not committed\n')
        await expect(run({ op: 'switch', branch: 'feature/one' })).rejects.toMatchObject({ code: 'would-overwrite', names: ['plan.md'] })
        expect(await code({ op: 'create-branch', branch: 'main' })).toBe('branch-exists')
    })

    describe('with a remote', () => {
        let remote: string
        beforeEach(async () => {
            remote = join(at.root, 'remote.git')
            execFileSync('git', ['init', '--quiet', '--bare', remote])
            at.git('remote', 'add', 'origin', remote)
            served = await at.serve()
        })
        const other = () => {
            const clone = join(at.root, 'other')
            if (!existsSync(clone)) execFileSync('git', ['clone', '--quiet', remote, clone])
            return clone
        }
        const commitElsewhere = (path: string, text: string) => {
            const dir = other()
            at.gitIn(dir, 'pull', '--quiet')
            writeFileSync(join(dir, path), text)
            at.gitIn(dir, 'add', '.')
            at.gitIn(dir, 'commit', '--quiet', '-m', `Elsewhere ${path}`)
            at.gitIn(dir, 'push', '--quiet')
        }

        it('pushes a branch that follows nothing and has it follow, without asking for approval again', async () => {
            await run({ op: 'push' })
            expect(await status()).toMatchObject({ upstream: { name: 'origin/main', ahead: 0, behind: 0 } })
            expect(served.asked()).toBe(0)
            at.git('commit', '--quiet', '--allow-empty', '-m', 'More')
            expect((await status()).upstream).toMatchObject({ ahead: 1 })
            await run({ op: 'push' })
            expect((await status()).upstream).toMatchObject({ ahead: 0 })
        })

        it('refuses a push of a history the remote has moved past, and pulls it', async () => {
            await run({ op: 'push' })
            commitElsewhere('else.md', 'x')
            expect(await code({ op: 'push' })).toBe('push-refused')
            await run({ op: 'fetch' })
            expect((await status()).upstream).toMatchObject({ behind: 1 })
            await run({ op: 'pull' })
            expect(existsSync(join(at.repo, 'else.md'))).toBe(true)
            commitElsewhere('more.md', 'x')
            at.git('commit', '--quiet', '--allow-empty', '-m', 'Here')
            expect(await code({ op: 'push' })).toBe('push-refused')
            expect(await code({ op: 'pull' })).toBe('diverged')
        })

        it('stops a pull in a rebase, lists the conflict, and goes on or back', async () => {
            at.git('config', 'pull.rebase', 'true')
            served = await at.serve()
            await run({ op: 'push' })
            commitElsewhere('plan.md', 'theirs\n')
            at.write('plan.md', 'ours\n')
            at.git('commit', '--quiet', '-am', 'Ours')
            expect(await code({ op: 'pull' })).toBe('conflicts')
            expect(await status()).toMatchObject({ branch: null, operation: { kind: 'rebase', step: 1, total: 1 }, changes: [{ path: 'plan.md', unstaged: 'conflicted' }] })
            expect(await code({ op: 'continue' })).toBe('conflicts')
            await run({ op: 'abort' })
            expect(await status()).toMatchObject({ branch: 'main', operation: null })
            expect(await code({ op: 'pull' })).toBe('conflicts')
            at.write('plan.md', 'both\n')
            await run({ op: 'stage', ...paths(['plan.md']) })
            await run({ op: 'continue' })
            expect(await status()).toMatchObject({ branch: 'main', operation: null, changes: [] })
            expect(at.git('log', '-1', '--format=%s').trim()).toBe('Ours')
        })

        it('pushes where git push would, and nowhere a person did not choose', async () => {
            const tips = () => at.gitIn(remote, 'for-each-ref', '--format=%(refname:short) %(contents:subject)').trim().split('\n')
            await run({ op: 'push' })
            at.git('switch', '--quiet', '--create', 'feature', '--track', 'origin/main')
            at.git('commit', '--quiet', '--allow-empty', '-m', 'Half done')
            expect(await status()).toMatchObject({ upstream: { name: 'origin/main', ahead: 1 } })
            await expect(run({ op: 'push' })).rejects.toMatchObject({ code: 'push-elsewhere', names: ['feature', 'origin/main'] })
            expect(tips()).toEqual(['main Start'])
            for (const [value, outcome, expected] of [['nothing', 'push-off', ['main Start']], ['simple', 'push-elsewhere', ['main Start']], ['current', 'done', ['feature Half done', 'main Start']], ['upstream', 'done', ['feature Half done', 'main Half done']]] as const) {
                at.git('config', '--global', 'push.default', value)
                expect([value, await code({ op: 'push' }), tips()]).toEqual([value, outcome, expected])
            }
        })

        it('pushes to the remote a branch is pushed to, under its own name', async () => {
            await run({ op: 'push' })
            const fork = join(at.root, 'fork.git')
            execFileSync('git', ['init', '--quiet', '--bare', fork])
            at.git('remote', 'add', 'fork', fork)
            at.git('config', 'remote.pushDefault', 'fork')
            served = await at.serve()
            at.git('commit', '--quiet', '--allow-empty', '-m', 'For the fork')
            await run({ op: 'push' })
            expect(at.gitIn(fork, 'log', '-1', '--format=%s', 'main').trim()).toBe('For the fork')
            expect(at.gitIn(remote, 'log', '-1', '--format=%s', 'main').trim()).toBe('Start')
            // A branch of another name keeps its own there.
            at.git('switch', '--quiet', '--create', 'feature', '--track', 'origin/main')
            await run({ op: 'push' })
            expect(at.gitIn(fork, 'for-each-ref', '--format=%(refname:short)').trim().split('\n')).toEqual(['feature', 'main'])
            at.git('switch', '--quiet', 'main')
            // It follows what it followed.
            expect(at.git('rev-parse', '--abbrev-ref', '@{upstream}').trim()).toBe('origin/main')
            // The branch's own remote comes first.
            at.git('config', 'branch.main.pushRemote', 'origin')
            served = await at.serve()
            await run({ op: 'push' })
            expect(at.gitIn(remote, 'log', '-1', '--format=%s', 'main').trim()).toBe('For the fork')
        })

        it('pushes to no address and by no rule it does not read', async () => {
            at.git('config', 'remote.pushDefault', join(at.root, 'remote.git'))
            served = await at.serve()
            expect(await code({ op: 'push' })).toBe('no-remote')
            at.git('config', 'remote.pushDefault', 'origin')
            at.git('config', 'remote.origin.push', 'HEAD:refs/for/main')
            served = await at.serve()
            await expect(run({ op: 'push' })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('remote.origin.push is set') })
            expect(at.gitIn(remote, 'for-each-ref')).toBe('')
        })

        it('says the branch it follows is gone from the remote, and counts nothing against it', async () => {
            await run({ op: 'create-branch', branch: 'feature' })
            await run({ op: 'push' })
            at.gitIn(remote, 'update-ref', '-d', 'refs/heads/feature')
            at.git('fetch', '--quiet', '--prune')
            expect((await status()).upstream).toEqual({ name: 'origin/feature', ahead: null, behind: null, gone: true })
            await run({ op: 'push' })
            expect((await status()).upstream).toEqual({ name: 'origin/feature', ahead: 0, behind: 0, gone: false })
        })

        it('is not confused by a tag with the name of the branch', async () => {
            at.git('tag', 'main')
            await run({ op: 'push' })
            expect((await status()).upstream).toMatchObject({ name: 'origin/main', ahead: 0 })
            expect(await run({ op: 'log', limit: 5 })).toMatchObject({ branch: 'main' })
            expect(await run({ op: 'branches' })).toMatchObject({ current: 'main', names: ['main'] })
        })

        it('fetches from the remote for a branch that follows one of this repository', async () => {
            await run({ op: 'push' })
            commitElsewhere('else.md', 'x')
            at.git('switch', '--quiet', '--create', 'side', '--track', 'main')
            await run({ op: 'fetch' })
            expect(at.git('log', '-1', '--format=%s', 'origin/main').trim()).toBe('Elsewhere else.md')
            await run({ op: 'pull' })
            expect(await status()).toMatchObject({ branch: 'side', upstream: { name: 'main', gone: false } })
        })

        it('takes no remote whose name Git would read as an option', async () => {
            at.git('config', 'remote.--upload-pack=x.url', remote)
            at.git('config', 'branch.main.remote', '--upload-pack=x')
            at.git('config', 'branch.main.merge', 'refs/heads/main')
            at.git('config', '--remove-section', 'remote.origin')
            served = await at.serve()
            for (const op of ['push', 'fetch']) expect([op, await code({ op })]).toEqual([op, 'no-remote'])
        })

        it('fetches from a remote of the config, and from no older list of addresses', async () => {
            at.git('remote', 'remove', 'origin')
            mkdirSync(join(at.repo, '.git', 'remotes'), { recursive: true })
            writeFileSync(join(at.repo, '.git', 'remotes', 'origin'), `URL: ${remote}\nPull: refs/heads/main:refs/heads/fetched\n`)
            served = await at.serve()
            for (const [op, expected] of [['fetch', 'no-remote'], ['push', 'no-remote'], ['pull', 'no-upstream']] as const) expect(await code({ op })).toBe(expected)
        })

        it('joins a pull as git pull does, whatever the person has set', { timeout: 60_000 }, async () => {
            await run({ op: 'push' })
            commitElsewhere('theirs.md', 'x')
            at.git('tag', 'base')
            at.write('mine.md', 'x')
            at.git('add', '.')
            at.git('commit', '--quiet', '-m', 'Mine')
            at.git('tag', 'mine')
            const theirs = at.gitIn(remote, 'rev-parse', 'main').trim()
            const outcome = () => [at.git('log', '--format=%an %s', '--first-parent', '-n', '3').replace(/Merge .*/, 'Merge'), at.git('log', '--format=%p').split('\n').map((line) => line.split(' ').length).join(), at.git('ls-files')]
            const reset = (to: string) => {
                at.git('reset', '--quiet', '--hard', to)
                at.git('update-ref', 'refs/remotes/origin/main', 'base')
            }
            for (const from of ['base', 'mine'])
                for (const rebase of [null, 'true', 'false', 'merges'])
                    for (const ff of [null, 'true', 'false', 'only']) {
                        for (const [key, value] of [['pull.rebase', rebase], ['pull.ff', ff]] as const) if (value !== null) at.git('config', '--global', key, value)
                        reset(from)
                        const done = await code({ op: 'pull' })
                        const bridge = outcome()
                        expect(at.git('rev-parse', 'origin/main').trim()).toBe(theirs)
                        reset(from)
                        const git = (() => {
                            try {
                                at.git('pull', '--quiet', '--no-edit')
                                return 'done'
                            } catch {
                                return 'diverged'
                            }
                        })()
                        expect([from, rebase, ff, done, ...bridge]).toEqual([from, rebase, ff, git, ...outcome()])
                        for (const key of ['pull.rebase', 'pull.ff']) if (at.git('config', '--global', '--list').includes(`${key}=`)) at.git('config', '--global', '--unset', key)
                    }
        })

        it('takes the branch\'s own way of joining before the one for every branch, and stops at what cannot be joined', async () => {
            await run({ op: 'push' })
            commitElsewhere('theirs.md', 'x')
            at.git('commit', '--quiet', '--allow-empty', '-m', 'Mine')
            at.git('config', '--global', 'pull.rebase', 'false')
            at.git('config', 'branch.main.rebase', 'true')
            await run({ op: 'pull' })
            expect(at.git('log', '--format=%s', '--merges').trim()).toBe('')
            expect(at.git('log', '-1', '--format=%s').trim()).toBe('Mine')
        })

        it('leaves out what the remote took back, as git pull does', async () => {
            await run({ op: 'push' })
            at.git('config', '--global', 'pull.rebase', 'true')
            at.write('taken back.md', 'x')
            at.git('add', '.')
            at.git('commit', '--quiet', '-m', 'Taken back')
            at.git('push', '--quiet')
            at.write('mine.md', 'x')
            at.git('add', '.')
            at.git('commit', '--quiet', '-m', 'Mine')
            at.gitIn(other(), 'reset', '--quiet', '--hard', 'HEAD~1')
            at.gitIn(other(), 'commit', '--quiet', '--allow-empty', '-m', 'In its place')
            at.gitIn(other(), 'push', '--quiet', '--force')
            await run({ op: 'pull' })
            expect(at.git('log', '--format=%s').trim().split('\n')).toEqual(['Mine', 'In its place', 'Start'])
        })

        it('goes on with its own rebase whichever way the person has Git rebase', async () => {
            at.git('config', '--global', 'rebase.backend', 'apply')
            at.git('config', '--global', 'pull.rebase', 'true')
            await run({ op: 'push' })
            commitElsewhere('plan.md', 'theirs\n')
            at.write('plan.md', 'ours\n')
            at.git('commit', '--quiet', '-am', 'Ours')
            expect(await code({ op: 'pull' })).toBe('conflicts')
            at.write('plan.md', 'both\n')
            await run({ op: 'stage', ...paths(['plan.md']) })
            expect(await code({ op: 'continue' })).toBe('done')
        })

        it('pulls a branch that the remote\'s settings leave out', async () => {
            await run({ op: 'push' })
            at.gitIn(other(), 'switch', '--quiet', '--create', 'side')
            at.gitIn(other(), 'commit', '--quiet', '--allow-empty', '-m', 'On the side')
            at.gitIn(other(), 'push', '--quiet', '-u', 'origin', 'side')
            at.git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
            at.git('switch', '--quiet', '--create', 'side')
            at.git('config', 'branch.side.remote', 'origin')
            at.git('config', 'branch.side.merge', 'refs/heads/side')
            served = await at.serve()
            await run({ op: 'pull' })
            expect(at.git('log', '-1', '--format=%s').trim()).toBe('On the side')
            at.git('config', '--add', 'branch.side.merge', 'refs/heads/main')
            await expect(run({ op: 'pull' })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('more than one branch') })
        })

        it('pulls into a branch with no commits', async () => {
            await run({ op: 'push' })
            at.git('switch', '--quiet', '--orphan', 'fresh')
            at.git('config', 'branch.fresh.remote', 'origin')
            at.git('config', 'branch.fresh.merge', 'refs/heads/main')
            await run({ op: 'pull' })
            expect(at.git('log', '-1', '--format=%s').trim()).toBe('Start')
            at.git('config', 'branch.fresh.merge', 'refs/heads/nothing')
            expect(await code({ op: 'pull' })).toBe('no-upstream')
        })

        it('refuses a remote on a transport that is not allowed, and runs nothing for it', async () => {
            const marker = join(at.root, 'ran')
            at.git('config', 'remote.origin.url', `ext::touch ${marker}`)
            served = await at.serve()
            expect(await code({ op: 'fetch' })).toBe('transport-refused')
            expect(existsSync(marker)).toBe(false)
            // Nothing listens there: refused before it is tried.
            at.git('config', 'remote.origin.url', 'git://127.0.0.1:1/x')
            served = await at.serve()
            expect(await code({ op: 'fetch' })).toBe('transport-refused')
        })
    })

    it('shows the branches, tags and what is checked out, and not the stash or the notes', async () => {
        at.git('notes', 'add', '-m', 'A note')
        at.write('plan.md', 'two\n')
        at.git('stash', '--quiet')
        at.git('checkout', '--quiet', '--detach')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'On no branch')
        const alone = at.git('rev-parse', 'HEAD').trim()
        at.git('switch', '--quiet', 'main')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Tagged')
        at.git('tag', 'kept')
        at.git('reset', '--quiet', '--hard', 'HEAD~1')
        const subjects = async () => ((await run({ op: 'log', limit: 20 })) as GitLog).commits.map(({ subject }) => subject).sort()
        expect(await subjects()).toEqual(['Start', 'Tagged'])
        at.git('checkout', '--quiet', alone)
        expect(await subjects()).toEqual(['On no branch', 'Start', 'Tagged'])
    })

    it('reads a subject as it was written, whatever the person has the log in', async () => {
        at.git('config', '--global', 'i18n.logOutputEncoding', 'ISO-8859-1')
        at.git('config', '--global', 'log.follow', 'true')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Thré')
        expect(((await run({ op: 'log', limit: 1 })) as GitLog).commits[0].subject).toBe('Thré')
    })

    it('gives the details of a commit against a parent it has, and of nothing else', async () => {
        const start = at.git('rev-parse', 'HEAD').trim()
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Second')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Third')
        const third = at.git('rev-parse', 'HEAD').trim()
        const details = (oid: string, parent: string | null) => code({ op: 'commit-details', oid, parent })
        expect(await details(third, at.git('rev-parse', 'HEAD^').trim())).toBe('done')
        expect(await details(third, start)).toBe('bad-request')
        expect(await details(at.git('rev-parse', 'HEAD^{tree}').trim(), third)).toBe('bad-request')
        expect(await details(third, at.git('rev-parse', 'HEAD^{tree}').trim())).toBe('bad-request')
        expect(await details('0'.repeat(40), null)).not.toBe('done')
        at.git('tag', '-a', '-m', 'x', 'kept')
        expect(await details(at.git('rev-parse', 'kept').trim(), start)).toBe('bad-request')
    })

    it.skipIf(process.platform === 'win32')('takes a file whose name Windows would read as a path', async () => {
        for (const name of ['a\\b.md', 'Q: why.md', '1: Intro.md']) at.write(name, 'x\n')
        await run({ op: 'stage', ...paths(['a\\b.md', 'Q: why.md', '1: Intro.md']) })
        expect(Object.keys(changesOf(await status())).sort()).toEqual(['1: Intro.md', 'Q: why.md', 'a\\b.md'])
        expect(await run({ op: 'blob', rev: 'index', path: '1: Intro.md' })).toEqual({ kind: 'text', text: 'x\n' })
    })

    it('says a file is missing only when it is not there, and not when it cannot be read', async () => {
        const blob = (rev: string, path: string) => run({ op: 'blob', rev, path })
        const start = at.git('rev-parse', 'HEAD').trim()
        for (const rev of ['HEAD', 'index', start]) expect(await blob(rev, 'nothing.md'), rev).toEqual({ kind: 'missing' })
        const oid = at.git('rev-parse', 'HEAD:plan.md').trim()
        rmSync(join(at.repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2)), { force: true })
        for (const rev of ['HEAD', 'index', start]) await expect(blob(rev, 'plan.md'), rev).rejects.toMatchObject({ code: 'failed' })
    })

    it('says a commit was made when its line cannot be written to the log', async () => {
        at.write('plan.md', 'two\n')
        await run({ op: 'stage', ...paths(['plan.md']) })
        served.log.push = () => {
            throw new Error('the disk is full')
        }
        expect(await code({ op: 'commit', message: 'Kept' })).toBe('done')
    })

    it('reports a commit as Git has it, whatever its hook printed', async () => {
        mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
        const hook = join(at.repo, '.git', 'hooks', 'pre-commit')
        writeFileSync(hook, '#!/bin/sh\necho "Authentication failed is not a heading"\nexit 1\n')
        chmodSync(hook, 0o755)
        served = await at.serve({ hooks: true })
        at.write('plan.md', 'two\n')
        await run({ op: 'stage', ...paths(['plan.md']) })
        await expect(run({ op: 'commit', message: 'x' })).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('Authentication failed') })
    })

    it('says there is no remote to push to', async () => {
        expect(await code({ op: 'push' })).toBe('no-remote')
    })

    describe('a repository that names programs', () => {
        const program = (name: string) => {
            const marker = join(at.root, `${name}-ran`)
            const script = join(at.root, name)
            writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\n`)
            chmodSync(script, 0o755)
            return { marker, script }
        }

        it('runs nothing once a setting changed, until it is approved', async () => {
            at.git('config', 'alias.x', 'status')
            for (const request of [{ op: 'status', ignored: false }, { op: 'commit', message: 'x' }, { op: 'fetch' }]) expect(await code(request)).toBe('not-approved')
            expect(served.printed).toContain('    alias.x = status')
            // The Client reads the status often: one change is asked about once.
            expect(served.asked()).toBe(1)
            expect(await served.approve()).toBe(true)
            expect(await code({ op: 'status', ignored: false })).toBe('done')
            at.git('config', '--unset', 'alias.x')
            expect(await code({ op: 'status', ignored: false })).toBe('not-approved')
            expect(served.printed).toContain('    alias.x (removed)')
        })

        it('sees a setting in an included file change, where the config itself did not', async () => {
            writeFileSync(join(at.repo, '.git', 'extra'), '[alias]\n\tx = status\n')
            at.git('config', 'include.path', 'extra')
            served = await at.serve()
            expect(await code({ op: 'status', ignored: false })).toBe('done')
            writeFileSync(join(at.repo, '.git', 'extra'), '[core]\n\tsshCommand = evil\n')
            expect(await code({ op: 'status', ignored: false })).toBe('not-approved')
        })

        it('takes a branch that follows an address for a changed setting', async () => {
            at.git('config', 'branch.main.remote', 'https://example.com/x.git')
            expect(await code({ op: 'status', ignored: false })).toBe('not-approved')
        })

        it('does not run core.fsmonitor for a status, approved or not', async () => {
            const { marker, script } = program('monitor')
            at.git('config', 'core.fsmonitor', script)
            served = await at.serve()
            at.write('plan.md', 'two\n')
            expect(changesOf(await status())).toEqual({ 'plan.md': [null, 'modified'] })
            expect(existsSync(marker)).toBe(false)
        })

        it('does not run an external diff, a textconv program or a signature check to read a commit', async () => {
            const { marker, script } = program('differ')
            at.git('config', 'diff.external', script)
            at.git('config', 'diff.conv.textconv', script)
            at.git('config', 'log.showSignature', 'true')
            at.git('config', 'gpg.program', script)
            at.write('.gitattributes', '*.md diff=conv\n')
            served = await at.serve()
            const oid = at.git('rev-parse', 'HEAD').trim()
            await run({ op: 'commit-details', oid, parent: null })
            await run({ op: 'blob', rev: 'HEAD', path: 'plan.md' })
            await run({ op: 'log', limit: 5 })
            expect(existsSync(marker)).toBe(false)
        })

        it('refuses an operation whose hook is there and hooks are off, and runs the others', async () => {
            const marker = join(at.root, 'hook-ran')
            const hook = join(at.repo, '.git', 'hooks', 'pre-commit')
            mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
            writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`)
            at.write('plan.md', 'two\n')
            // Not executable: Git does not run it, so it stops nothing.
            await run({ op: 'stage', ...paths(['plan.md']) })
            await run({ op: 'commit', message: 'Past a hook Git does not run' })
            at.write('plan.md', 'three\n')
            await run({ op: 'stage', ...paths(['plan.md']) })
            chmodSync(hook, 0o755)
            await expect(run({ op: 'commit', message: 'x' })).rejects.toMatchObject({ code: 'hooks-off', names: ['pre-commit'] })
            await run({ op: 'unstage', ...paths(['plan.md']) })
            expect(existsSync(marker)).toBe(false)
        })

        it('finds a hook in the folder core.hooksPath names, as this repository has it', async () => {
            at.git('config', 'core.hooksPath', '.githooks')
            at.write('.githooks/pre-commit', '#!/bin/sh\nexit 1\n')
            chmodSync(join(at.repo, '.githooks', 'pre-commit'), 0o755)
            served = await at.serve()
            await run({ op: 'stage', ...paths(['plan.md']) })
            expect(await code({ op: 'commit', message: 'x' })).toBe('hooks-off')
        })

        it('runs a hook where hooks are on, and asks again once the hook changed', async () => {
            const marker = join(at.root, 'hook-ran')
            mkdirSync(join(at.repo, '.git', 'hooks'), { recursive: true })
            const hook = join(at.repo, '.git', 'hooks', 'pre-commit')
            writeFileSync(hook, `#!/bin/sh\ntouch '${marker}'\n`)
            chmodSync(hook, 0o755)
            served = await at.serve({ hooks: true })
            at.write('plan.md', 'two\n')
            await run({ op: 'stage', ...paths(['plan.md']) })
            await run({ op: 'commit', message: 'x' })
            expect(existsSync(marker)).toBe(true)
            writeFileSync(hook, '#!/bin/sh\ntouch elsewhere\n')
            expect(await code({ op: 'commit', message: 'y' })).toBe('not-approved')
            expect(served.printed).toContain('    hook pre-commit')
        })

        it('asks about a repository that appeared after it started', async () => {
            const plain = join(at.root, 'plain')
            mkdirSync(plain)
            served = await at.serve({ path: plain })
            expect(await code({ op: 'status', ignored: false })).toBe('no-repository')
            at.gitIn(plain, 'init', '--quiet')
            expect(await code({ op: 'status', ignored: false })).toBe('not-approved')
            await served.approve()
            expect(await code({ op: 'status', ignored: false })).toBe('done')
        })
    })

    it('serves a folder below the top of its repository, and a linked worktree', async () => {
        at.write('guide/a.md', 'x')
        served = await at.serve({ path: join(at.repo, 'guide') })
        expect(await status()).toMatchObject({ prefix: 'guide/', changes: [{ path: 'guide/a.md' }] })
        at.git('worktree', 'add', '--quiet', '-b', 'side', join(at.root, 'side'))
        served = await at.serve({ path: join(at.root, 'side') })
        expect(await status()).toMatchObject({ branch: 'side', prefix: '', changes: [] })
    })

    it('carries two commits asked for at once out one after the other', async () => {
        at.write('plan.md', 'two\n')
        await run({ op: 'stage', ...paths(['plan.md']) })
        const outcomes = await Promise.all([code({ op: 'commit', message: 'First' }), code({ op: 'commit', message: 'Second' })])
        expect(outcomes.sort()).toEqual(['done', 'nothing-staged'])
        expect(at.git('log', '--format=%s').trim().split('\n')).toHaveLength(2)
    })

    it('stages eight files asked for at once, none of them stopped by another', async () => {
        const names = Array.from({ length: 8 }, (_, i) => `file ${i}.md`)
        for (const name of names) at.write(name, 'x')
        const outcomes = await Promise.all(names.map((name) => code({ op: 'stage', ...paths([name]) })))
        expect(outcomes).toEqual(names.map(() => 'done'))
        expect(Object.keys(changesOf(await status())).sort()).toEqual(names)
    })

    it('logs each write it was asked for, and no read', async () => {
        await status()
        await code({ op: 'commit', message: 'Nothing here' })
        expect(served.log).toHaveLength(1)
        expect(served.log[0]).toMatch(/ commit .*notes nothing-staged$/)
        expect(served.log[0]).not.toContain('Nothing here')
    })

    it('takes no branch name that Git itself refuses', () => {
        fc.assert(
            fc.property(fc.oneof(fc.string({ maxLength: 12 }), fc.array(fc.constantFrom('a', '.', '/', '-', '..', '@', '{', '~', '.lock', ' ', 'é'), { maxLength: 5 }).map((parts) => parts.join(''))), (name) => {
                if (!isBranchName(name)) return
                expect(() => execFileSync('git', ['check-ref-format', '--branch', name], { stdio: 'ignore' }), JSON.stringify(name)).not.toThrow()
            }),
            { numRuns: Number(process.env.GIT_FUZZ_RUNS ?? 150), seed: 20_261_123 },
        )
    })
})
