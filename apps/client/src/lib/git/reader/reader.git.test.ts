import { execFileSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import fc from 'fast-check'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { type GitStatus, parseLog, parseNameStatus, parseRefs, parseStatus, splitNested } from '@appsoftwareltd/etherpk-shared/git-bridge'

import type { GitReadSource } from '../source'
import { readIndex } from './index-file'
import { nodeFiles } from './node-files.test-support'
import { createReader } from './reader'

// The reader beside the real git, over the same repositories. Skipped, and reported as skipped,
// where there is no git.

const missing = (() => {
    try {
        execFileSync('git', ['--version'], { stdio: 'ignore' })
        return false
    } catch {
        return true
    }
})()

let home: string
let repo: string
let reader: GitReadSource
beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'git-reader-home-'))
    writeFileSync(join(home, 'config'), '[user]\n\tname = Sam Example\n\temail = sam@example.com\n[init]\n\tdefaultBranch = main\n')
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const env = () => ({ ...process.env, GIT_CONFIG_GLOBAL: join(home, 'config'), GIT_CONFIG_NOSYSTEM: '1', HOME: home, LC_ALL: 'C' })
const gitIn = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: env(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
const git = (...args: string[]) => gitIn(repo, ...args)
const write = (path: string, content: string) => {
    mkdirSync(dirname(join(repo, path)), { recursive: true })
    writeFileSync(join(repo, path), content)
}
/** Set a file's time apart from the index's, as a file written a while ago is. */
const settle = () => {
    for (const path of git('ls-files', '-z').split('\0').filter((each) => each !== '' && existsSync(join(repo, each)))) utimesSync(join(repo, path), 1_600_000_000, 1_600_000_000)
    try {
        git('update-index', '--refresh', '-q')
    } catch {
        // It says no when a file still differs, having refreshed the others.
    }
}

/** Git's own answer, in the shape the reader gives. Renames by content alone, as the reader sees them. */
function gitStatus(): Pick<GitStatus, 'branch' | 'head' | 'upstream' | 'changes' | 'nested'> & { ignored: string[] } {
    const parsed = parseStatus(git('status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=all', '--find-renames=100%'))
    const { changes, nested } = splitNested(parsed.changes)
    const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : 1)
    return { branch: parsed.branch, head: parsed.head, upstream: parsed.upstream, changes: changes.sort(byPath), nested, ignored: parsed.ignored.sort() }
}
async function readStatus() {
    const { branch, head, upstream, changes, nested, ignored } = await reader.status()
    return { branch, head, upstream, changes, nested, ignored: ignored.sort() }
}
const agrees = async () => expect(await readStatus()).toEqual(gitStatus())

describe.skipIf(missing)('the browser\'s reader beside the real git', { timeout: 60_000 }, () => {
    beforeEach(() => {
        repo = mkdtempSync(join(tmpdir(), 'git-reader-'))
        git('init', '--quiet')
        reader = createReader(nodeFiles(repo))
    })
    afterEach(() => rmSync(repo, { recursive: true, force: true }))

    it('agrees on a repository with no commits', async () => {
        write('a.md', 'x')
        write('b.md', 'x')
        git('add', 'a.md')
        await agrees()
        expect(await reader.log(10)).toMatchObject({ commits: [], head: null, branch: 'main', more: false })
    })

    it('agrees on staged, unstaged, deleted, renamed and untracked files', async () => {
        for (const name of ['keep.md', 'edit.md', 'stage.md', 'both.md', 'gone.md', 'removed.md', 'old name.md', 'ü/é.md']) write(name, `${name}\n`)
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        settle()
        write('edit.md', 'changed\n')
        write('stage.md', 'changed\n')
        git('add', 'stage.md')
        write('both.md', 'one\n')
        git('add', 'both.md')
        write('both.md', 'two\n')
        rmSync(join(repo, 'gone.md'))
        git('rm', '--quiet', 'removed.md')
        git('mv', 'old name.md', 'new name.md')
        write('deep/er/new.md', 'x')
        await agrees()
        expect((await reader.status()).changes).toHaveLength(7)
    })

    it('agrees on a file touched but not changed, one changed to the same length in the same moment, and a mode', async () => {
        write('touched.md', 'same\n')
        write('racy.md', 'one\n')
        // One time for the file, the index and the second write: nothing but the content tells them apart.
        const moment = new Date(1_700_000_000_000)
        utimesSync(join(repo, 'racy.md'), moment, moment)
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        write('racy.md', 'two\n')
        utimesSync(join(repo, 'racy.md'), moment, moment)
        utimesSync(join(repo, '.git/index'), moment, moment)
        await agrees()
        expect((await reader.status()).changes.map((change) => change.path)).toEqual(['racy.md'])
        utimesSync(join(repo, 'touched.md'), 1_500_000_000, 1_500_000_000)
        await agrees()
        chmodSync(join(repo, 'touched.md'), 0o755)
        git('add', 'touched.md')
        await agrees()
    })

    it('agrees on a path to be added later, and on files Git was told not to look at', async () => {
        for (const name of ['assumed.md', 'skipped.md']) write(name, 'x\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        write('later.md', 'x\n')
        git('add', '--intent-to-add', 'later.md')
        git('update-index', '--assume-unchanged', 'assumed.md')
        git('update-index', '--skip-worktree', 'skipped.md')
        write('assumed.md', 'changed\n')
        rmSync(join(repo, 'skipped.md'))
        await agrees()
        expect((await reader.status()).changes).toEqual([{ path: 'later.md', from: null, staged: null, unstaged: 'added' }])
    })

    it('agrees on ignored files: nested rules, a rule undone, a tracked file in an ignored folder', async () => {
        write('build/kept.md', 'x')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        write('.gitignore', 'build/\n*.log\n!keep.log\n/only-here\n')
        write('build/out.js', 'x')
        write('a.log', 'x')
        write('keep.log', 'x')
        write('sub/.gitignore', '!b.log\nsecret\n')
        write('sub/b.log', 'x')
        write('sub/c.log', 'x')
        write('sub/secret', 'x')
        write('secret', 'x')
        write('only-here', 'x')
        write('sub/only-here', 'x')
        write('node_modules/a/b.js', 'x')
        writeFileSync(join(repo, '.git/info/exclude'), 'node_modules\n')
        await agrees()
    })

    it('agrees on a nested repository, and leaves a link alone', async () => {
        write('a.md', 'x')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        mkdirSync(join(repo, 'inner'))
        gitIn(join(repo, 'inner'), 'init', '--quiet')
        writeFileSync(join(repo, 'inner/x.md'), 'x')
        gitIn(join(repo, 'inner'), 'add', '.')
        gitIn(join(repo, 'inner'), 'commit', '--quiet', '-m', 'x')
        await agrees()
        symlinkSync('a.md', join(repo, 'link.md'))
        git('add', 'link.md')
        git('commit', '--quiet', '-m', 'Link')
        expect((await reader.status()).changes).toEqual([])
    })

    it('agrees on a conflict, and says a merge and a rebase are in progress', async () => {
        write('a.md', 'base\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Base')
        git('switch', '--quiet', '-c', 'side')
        write('a.md', 'side\n')
        git('commit', '--quiet', '-am', 'Side')
        git('switch', '--quiet', 'main')
        write('a.md', 'main\n')
        git('commit', '--quiet', '-am', 'Main')
        expect(() => git('merge', 'side')).toThrow()
        await agrees()
        expect(await reader.status()).toMatchObject({ operation: { kind: 'merge' }, changes: [{ path: 'a.md', unstaged: 'conflicted' }] })
        git('merge', '--abort')
        expect(() => git('rebase', 'side')).toThrow()
        await agrees()
        expect(await reader.status()).toMatchObject({ operation: { kind: 'rebase', step: 1, total: 1 }, branch: null })
    })

    it('agrees on how far a branch and its upstream are apart', async () => {
        const remote = `${repo}-remote.git`
        try {
            execFileSync('git', ['init', '--quiet', '--bare', remote], { env: env() })
            git('commit', '--quiet', '--allow-empty', '-m', 'Base')
            git('remote', 'add', 'origin', remote)
            git('push', '--quiet', '-u', 'origin', 'main')
            await agrees()
            for (const name of ['One', 'Two', 'Three']) git('commit', '--quiet', '--allow-empty', '-m', name)
            git('push', '--quiet')
            git('reset', '--quiet', '--hard', 'HEAD~2')
            git('commit', '--quiet', '--allow-empty', '-m', 'Mine')
            await agrees()
            expect((await reader.status()).upstream).toEqual({ name: 'origin/main', ahead: 1, behind: 2, gone: false })
            expect((await reader.log(20)).refs.map((ref) => `${ref.kind} ${ref.name}`)).toEqual(['branch main', 'remote origin/main'])
        } finally {
            rmSync(remote, { recursive: true, force: true })
        }
    })

    it('reads a packed repository, packed refs and an annotated tag', async () => {
        for (let i = 0; i < 12; i++) {
            write(`notes/${i}.md`, `${'line\n'.repeat(50)}${i}\n`)
            git('add', '.')
            git('commit', '--quiet', '-m', `Commit ${i}`)
        }
        git('tag', '-a', 'v1', '-m', 'tagged', 'HEAD~3')
        git('gc', '--quiet', '--aggressive')
        git('pack-refs', '--all')
        settle()
        write('notes/3.md', 'changed\n')
        await agrees()
        const log = await reader.log(100)
        expect(log.commits.map((commit) => commit.oid)).toEqual(git('log', '--format=%H').trim().split('\n'))
        expect(log.refs.find((ref) => ref.name === 'v1')?.oid).toBe(git('rev-parse', 'HEAD~3').trim())
        expect(await reader.blob('HEAD', 'notes/3.md')).toEqual({ kind: 'text', text: git('show', 'HEAD:notes/3.md') })
    })

    it('reads a file in the index, at HEAD and at a commit, and says what it is not', async () => {
        write('a.md', 'one\n')
        write('b.bin', 'a\0b')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        const first = git('rev-parse', 'HEAD').trim()
        write('a.md', 'two\n')
        git('add', '.')
        expect(await reader.blob('index', 'a.md')).toEqual({ kind: 'text', text: 'two\n' })
        expect(await reader.blob('HEAD', 'a.md')).toEqual({ kind: 'text', text: 'one\n' })
        expect(await reader.blob(first, 'a.md')).toEqual({ kind: 'text', text: 'one\n' })
        expect(await reader.blob('HEAD', 'b.bin')).toEqual({ kind: 'binary' })
        expect(await reader.blob('HEAD', 'none.md')).toEqual({ kind: 'missing' })
        expect(await reader.blob('index', 'none.md')).toEqual({ kind: 'missing' })
    })

    it('says which commit changed which files, as Git does', async () => {
        write('a.md', 'a\n')
        write('b.md', 'b is here\n')
        write('deep/c.md', 'c\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start\n\nWith a body')
        write('a.md', 'changed\n')
        git('mv', 'b.md', 'moved.md')
        git('rm', '--quiet', 'deep/c.md')
        write('new.md', 'new file\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Change')
        const [second, first] = git('log', '--format=%H').trim().split('\n')
        const expected = parseNameStatus(git('diff-tree', '-r', '-z', '--name-status', '--find-renames=100%', first, second)).sort((x, y) => (x.path < y.path ? -1 : 1))
        expect(await reader.commitDetails(second, first)).toEqual({ oid: second, message: 'Change', files: expected, outside: 0 })
        const start = await reader.commitDetails(first, null)
        expect(start.message).toBe('Start\n\nWith a body')
        expect(start.files.map((file) => file.path)).toEqual(['a.md', 'b.md', 'deep/c.md'])
    })

    it('reads the index as Git lists it, in each version and with each flag', () => {
        for (let i = 0; i < 30; i++) write(`folder${i % 3}/file ${'x'.repeat(i)}.md`, `${i}`)
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        write('later.md', 'x')
        git('add', '--intent-to-add', 'later.md')
        git('update-index', '--assume-unchanged', 'folder0/file .md')
        git('update-index', '--skip-worktree', 'folder1/file x.md')
        for (const version of ['2', '3', '4']) {
            git('update-index', '--index-version', version)
            const entries = readIndex(new Uint8Array(readFileSync(join(repo, '.git/index'))))
            const listed = git('ls-files', '--stage', '-z').split('\0').filter((line) => line !== '')
            expect(entries.map((entry) => `${entry.mode.toString(8)} ${entry.oid} ${entry.stage}\t${entry.path}`), `version ${version}`).toEqual(listed)
            expect(entries.filter((entry) => entry.unwatched).map((entry) => entry.path)).toEqual(['folder0/file .md', 'folder1/file x.md'])
            expect(entries.filter((entry) => entry.intentToAdd).map((entry) => entry.path)).toEqual(['later.md'])
        }
    })

    it('refuses what it cannot read, with the reason', async () => {
        rmSync(join(repo, '.git'), { recursive: true })
        await expect(reader.status()).rejects.toMatchObject({ reason: 'none' })
        writeFileSync(join(repo, '.git'), 'gitdir: /elsewhere\n')
        await expect(reader.status()).rejects.toMatchObject({ reason: 'worktree' })
        rmSync(join(repo, '.git'))
        git('init', '--quiet', '--object-format=sha256')
        await expect(reader.status()).rejects.toMatchObject({ reason: 'unsupported' })
        rmSync(join(repo, '.git'), { recursive: true })
        git('init', '--quiet')
        writeFileSync(join(repo, '.git/index'), 'not an index')
        await expect(reader.status()).rejects.toMatchObject({ reason: 'unsupported' })
        writeFileSync(join(repo, '.git/config'), '[broken')
        rmSync(join(repo, '.git/index'))
        write('a.md', 'x')
        // A config that says nothing is not a reason to stop.
        expect((await reader.status()).changes).toHaveLength(1)
    })

    it('refuses a split index and a sparse index, which hold the files in a form it does not read', async () => {
        for (const name of ['a.md', 'b/x.md', 'c/y.md']) write(name, name)
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        git('update-index', '--split-index')
        write('a.md', 'changed')
        git('add', 'a.md')
        await expect(reader.status()).rejects.toMatchObject({ reason: 'unsupported', message: expect.stringContaining('link') })
        git('update-index', '--no-split-index')
        await agrees()
        git('commit', '--quiet', '-am', 'Change')
        git('sparse-checkout', 'set', '--cone', '--sparse-index', 'b')
        await expect(reader.status()).rejects.toMatchObject({ reason: 'unsupported', message: expect.stringContaining('sdir') })
    })

    it('matches ignore files by case as core.ignorecase says, and by case where it says nothing', async () => {
        write('.gitignore', 'Build/\nTODO.md\n')
        writeFileSync(join(repo, '.git/info/exclude'), 'Notes.log\n')
        for (const name of ['build/x.md', 'todo.md', 'notes.log']) write(name, 'x')
        await agrees()
        expect((await reader.status()).changes.map((change) => change.path)).toEqual(['.gitignore', 'build/x.md', 'notes.log', 'todo.md'])
        for (const value of ['true', 'false']) {
            git('config', 'core.ignorecase', value)
            await agrees()
        }
        // The last of them is the one that says.
        appendFileSync(join(repo, '.git/config'), '[core]\n\tignoreCase = yes\n')
        await agrees()
        expect((await reader.status()).changes.map((change) => change.path)).toEqual(['.gitignore'])
    })

    it('agrees on an upstream that is gone, one the remote\'s settings keep elsewhere or not at all, and a branch of this repository', async () => {
        const remote = `${repo}-remote.git`
        try {
            execFileSync('git', ['init', '--quiet', '--bare', remote], { env: env() })
            git('commit', '--quiet', '--allow-empty', '-m', 'Base')
            git('remote', 'add', 'origin', remote)
            git('push', '--quiet', '-u', 'origin', 'main')
            git('push', '--quiet', 'origin', 'main:side')
            git('switch', '--quiet', '-c', 'side', '--track', 'origin/side')
            git('commit', '--quiet', '--allow-empty', '-m', 'Mine')
            await agrees()
            expect((await reader.status()).upstream).toEqual({ name: 'origin/side', ahead: 1, behind: 0, gone: false })
            git('push', '--quiet', 'origin', '--delete', 'side')
            await agrees()
            expect((await reader.status()).upstream).toEqual({ name: 'origin/side', ahead: null, behind: null, gone: true })
            // A clone of one branch keeps no other.
            git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
            await agrees()
            expect((await reader.status()).upstream).toBeNull()
            git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/kept/*')
            git('fetch', '--quiet')
            git('switch', '--quiet', 'main')
            await agrees()
            expect((await reader.status()).upstream).toMatchObject({ name: 'kept/main', ahead: 0 })
            git('switch', '--quiet', 'side')
            git('branch', '--quiet', '--set-upstream-to', 'main')
            await agrees()
            expect((await reader.status()).upstream).toEqual({ name: 'main', ahead: 1, behind: 0, gone: false })
            git('branch', '--quiet', '-D', 'main')
            await agrees()
            expect((await reader.status()).upstream).toMatchObject({ name: 'main', gone: true })
            git('config', 'branch.side.remote', 'https://example.com/notes.git')
            await agrees()
        } finally {
            rmSync(remote, { recursive: true, force: true })
        }
    })

    it('agrees on an upstream of a branch with no commits', async () => {
        git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
        git('config', 'branch.main.remote', 'origin')
        git('config', 'branch.main.merge', 'refs/heads/main')
        await agrees()
        git('hash-object', '-w', '-t', 'tree', '/dev/null')
        git('update-ref', 'refs/remotes/origin/main', git('commit-tree', EMPTY_TREE, '-m', 'Theirs').trim())
        await agrees()
        expect((await reader.status()).upstream).toEqual({ name: 'origin/main', ahead: null, behind: null, gone: false })
    })

    it('counts a branch and its upstream apart in any order of dates', async () => {
        const commit = (parents: string[], time: number) => execFileSync('git', ['commit-tree', EMPTY_TREE, ...parents.flatMap((each) => ['-p', each]), '-m', `at ${time}`], { cwd: repo, encoding: 'utf8', env: { ...env(), GIT_AUTHOR_DATE: `${time} +0000`, GIT_COMMITTER_DATE: `${time} +0000` } }).trim()
        git('hash-object', '-w', '-t', 'tree', '/dev/null')
        git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
        git('config', 'branch.main.remote', 'origin')
        git('config', 'branch.main.merge', 'refs/heads/main')
        const history = fc.array(fc.record({ time: fc.integer({ min: 1_600_000_000, max: 1_600_000_012 }), gaps: fc.array(fc.integer({ min: 1, max: 4 }), { maxLength: 2 }) }), { minLength: 2, maxLength: 14 })
        await fc.assert(
            fc.asyncProperty(history, fc.nat(), fc.nat(), async (made, ours, theirs) => {
                const oids: string[] = []
                for (const { time, gaps } of made) oids.push(commit([...new Set(gaps.map((gap) => oids.at(-gap)).filter((each) => each !== undefined))], time))
                const [a, b] = [oids[ours % oids.length], oids[theirs % oids.length]]
                git('update-ref', 'refs/heads/main', a)
                git('update-ref', 'refs/remotes/origin/main', b)
                const only = (one: string, other: string) => {
                    const others = new Set(git('rev-list', other).trim().split('\n'))
                    return git('rev-list', one).trim().split('\n').filter((oid) => !others.has(oid)).length
                }
                expect((await createReader(nodeFiles(repo)).status()).upstream).toEqual({ name: 'origin/main', ahead: only(a, b), behind: only(b, a), gone: false })
            }),
            { numRuns: Number(process.env.GIT_READER_FUZZ_RUNS ?? 25), seed: 20_261_125, endOnFailure: true },
        )
    })

    it('says modified of a file too large to read, of one whose size alone shows it, and of one it cannot read', async () => {
        for (const name of ['large.md', 'grown.md', 'shut.md', 'same.md']) write(name, 'some text of a length\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        settle()
        write('grown.md', 'some text of a length\r\n')
        for (const name of ['large.md', 'shut.md', 'same.md']) utimesSync(join(repo, name), 1_500_000_000, 1_500_000_000)
        const read: string[] = []
        const under = nodeFiles(repo)
        reader = createReader({
            ...under,
            stat: async (path) => (path === 'large.md' ? { size: 200 * 1024 * 1024, mtimeMs: 5 } : under.stat(path)),
            read: async (path) => {
                read.push(path)
                if (path === 'shut.md') throw new DOMException('shut', 'NotReadableError')
                return under.read(path)
            },
        })
        const status = await reader.status()
        expect(status.changes.map((change) => `${change.path} ${change.unstaged}`)).toEqual(['grown.md modified', 'large.md modified', 'shut.md modified'])
        expect(read.filter((path) => path.endsWith('.md'))).toEqual(expect.arrayContaining(['shut.md', 'same.md']))
        expect(read).not.toContain('grown.md')
        expect(read).not.toContain('large.md')
        expect(status.truncated).toBe(false)
    })

    it('leaves out a folder that cannot be listed, and says the changes are not all there', async () => {
        for (const name of ['a.md', 'shut/b.md', 'open/c.md']) write(name, 'x\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        write('open/new.md', 'x')
        const under = nodeFiles(repo)
        const failing = (at: string, name: string) =>
            createReader({
                ...under,
                list: async (path) => {
                    if (path === at) throw new DOMException('no', name)
                    return under.list(path)
                },
            }).status()
        expect(await failing('shut', 'NotReadableError')).toMatchObject({ changes: [{ path: 'open/new.md', unstaged: 'untracked' }], truncated: true })
        // With the permission gone, or the folder itself not listed, nothing is known of any file.
        await expect(failing('shut', 'NotAllowedError')).rejects.toMatchObject({ reason: 'unreadable' })
        await expect(failing('', 'NotReadableError')).rejects.toMatchObject({ reason: 'unreadable' })
    })

    it('reads the rest when an ignore file cannot be read, which then has no rules', async () => {
        write('.gitignore', '*.log\n')
        write('a.log', 'x')
        const under = nodeFiles(repo)
        const status = await createReader({
            ...under,
            read: async (path) => {
                if (path === '.gitignore') throw new DOMException('shut', 'NotReadableError')
                return under.read(path)
            },
        }).status()
        expect(status.changes.map((change) => change.path)).toEqual(['.gitignore', 'a.log'])
    })

    it('shows an index kept to be read again as Git does: a size of 0 says nothing', async () => {
        write('a.md', 'one\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        git('update-index', '--cacheinfo', `100644,${git('rev-parse', 'HEAD:a.md').trim()},a.md`)
        expect(readIndex(new Uint8Array(readFileSync(join(repo, '.git/index'))))[0].size).toBe(0)
        await agrees()
        expect((await reader.status()).changes).toEqual([])
    })

    it('reads a file kept with CRLF and staged with LF as unchanged, and one whose size moved as modified, as Git does', async () => {
        git('config', 'core.autocrlf', 'true')
        write('lf.md', 'one\ntwo\n')
        write('crlf.md', 'one\r\ntwo\r\n')
        write('edited.md', 'one\r\ntwo\r\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        settle()
        write('crlf.md', 'one\r\ntwo\r\n')
        write('edited.md', 'one\r\nten\r\n')
        write('lf.md', 'one\r\ntwo\r\n')
        await agrees()
        expect((await reader.status()).changes.map((change) => change.path)).toEqual(['edited.md', 'lf.md'])
    })

    it('stops the history at the edge of a shallow clone, and says so when a commit is missing anywhere else', async () => {
        for (let i = 0; i < 5; i++) git('commit', '--quiet', '--allow-empty', '-m', `Commit ${i}`)
        const full = createReader(nodeFiles(repo))
        expect((await full.log(10)).commits).toHaveLength(5)
        const clone = `${repo}-clone`
        try {
            execFileSync('git', ['clone', '--quiet', '--depth', '2', `file://${repo}`, clone], { env: env(), stdio: 'ignore' })
            const shallow = createReader(nodeFiles(clone))
            const theirs = parseLog(gitIn(clone, 'log', '--date-order', '-z', '--format=%H%x1f%P%x1f%an%x1f%ct%x1f%s'))
            expect((await shallow.log(10)).commits).toEqual(theirs)
            expect(theirs.at(-1)!.parents).toEqual([])
            expect(await shallow.log(10)).toMatchObject({ more: false })
            expect((await shallow.commitDetails(theirs.at(-1)!.oid, null)).message).toBe('Commit 3')
            // The rest of the history arrives with the same reader open, as objects of their own.
            const packs = readdirSync(join(clone, '.git/objects/pack'))
            gitIn(clone, '-c', 'fetch.unpackLimit=100', 'fetch', '--quiet', '--unshallow')
            expect(readdirSync(join(clone, '.git/objects/pack'))).toEqual(packs)
            expect((await shallow.log(10)).commits).toHaveLength(5)
        } finally {
            rmSync(clone, { recursive: true, force: true })
        }
        const gone = git('rev-parse', 'HEAD~2').trim()
        rmSync(join(repo, '.git/objects', gone.slice(0, 2), gone.slice(2)))
        reader = createReader(nodeFiles(repo))
        await expect(reader.log(10)).rejects.toMatchObject({ reason: 'unreadable' })
        await expect(reader.commitDetails(git('rev-parse', 'HEAD~1').trim(), gone)).rejects.toMatchObject({ reason: 'unreadable' })
        // The status reads no history but for the counts, which are then not known.
        git('update-ref', 'refs/remotes/origin/main', 'HEAD~1')
        git('commit', '--quiet', '--allow-empty', '-m', 'Mine')
        git('update-ref', 'refs/remotes/origin/main', git('commit-tree', 'HEAD^{tree}', '-m', 'Elsewhere').trim())
        git('config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*')
        git('config', 'branch.main.remote', 'origin')
        git('config', 'branch.main.merge', 'refs/heads/main')
        expect((await reader.status()).upstream).toEqual({ name: 'origin/main', ahead: null, behind: null, gone: false })
    })

    it('shows commits whose author line is not of the usual form as Git shows them', async () => {
        write('a.md', 'x\n')
        git('add', '.')
        const tree = git('write-tree').trim()
        const lines = [
            'author Sam Example <sam@example.com> 1600000000 +0000',
            'author <sam@example.com> 1600000000 +0000',
            'author Sam Example <sam@example.com> 1600000000',
            'author Sam Example <sam@example.com>',
            'author Sam Example',
            'author Sam <a> <sam@example.com> 1600000000 +0000',
            'author Sam  Example  <sam> example.com> 1600000000 +0000',
        ]
        let parent = ''
        for (const [at, line] of lines.entries()) {
            const body = `tree ${tree}\n${parent}${line}\n${line.replace('author', 'committer')}\n\n  Subject ${at}  \nof two lines\r\n\nA body\n`
            parent = `parent ${execFileSync('git', ['hash-object', '--literally', '-w', '-t', 'commit', '--stdin'], { cwd: repo, encoding: 'utf8', env: env(), input: body }).trim()}\n`
        }
        const head = parent.slice(7).trim()
        writeFileSync(join(repo, '.git/refs/heads/main'), `${head}\n`)
        const theirs = parseLog(git('log', '--date-order', '-z', '--format=%H%x1f%P%x1f%an%x1f%ct%x1f%s'))
        const byOid = (commits: typeof theirs) => [...commits].sort((x, y) => (x.oid < y.oid ? -1 : 1))
        expect(theirs).toHaveLength(lines.length)
        expect(byOid((await reader.log(20)).commits)).toEqual(byOid(theirs))
        expect(await reader.commitDetails(head, null)).toMatchObject({ files: [{ path: 'a.md', kind: 'added' }] })
        expect(await reader.blob('HEAD', 'a.md')).toEqual({ kind: 'text', text: 'x\n' })
        await agrees()
    })

    it('agrees on a tracked swap file, and looks past one that is not tracked', async () => {
        write('kept.crswap', 'x\n')
        write('folder.crswap/a.md', 'x\n')
        write('a.md', 'x\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        await agrees()
        write('kept.crswap', 'changed\n')
        await agrees()
        write('a.md.crswap', 'x')
        expect((await reader.status()).changes.map((change) => change.path)).toEqual(['kept.crswap'])
    })

    it('agrees on submodules: none is a change, whatever was staged of it, and none is a nested repository', async () => {
        const commitIn = (dir: string) => {
            mkdirSync(join(repo, dir), { recursive: true })
            if (!existsSync(join(repo, dir, '.git'))) gitIn(join(repo, dir), 'init', '--quiet')
            gitIn(join(repo, dir), 'commit', '--quiet', '--allow-empty', '-m', 'x')
        }
        for (const name of ['was-file', 'a.md']) write(name, `${name}\n`)
        for (const dir of ['moved-on', 'removed', 'was-module', 'left']) commitIn(dir)
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        commitIn('moved-on')
        git('add', 'moved-on')
        commitIn('left')
        commitIn('new')
        git('add', 'new')
        git('rm', '--quiet', '--cached', 'removed')
        rmSync(join(repo, 'removed'), { recursive: true })
        git('rm', '--quiet', '--cached', 'was-module')
        rmSync(join(repo, 'was-module'), { recursive: true })
        write('was-module', 'x\n')
        git('add', 'was-module')
        git('rm', '--quiet', '--cached', 'was-file')
        rmSync(join(repo, 'was-file'))
        commitIn('was-file')
        git('add', 'was-file')
        await agrees()
        expect(await reader.status()).toMatchObject({ changes: [], nested: [] })
    })

    it('agrees on a .git that is not a repository', async () => {
        write('empty/a.md', 'x')
        mkdirSync(join(repo, 'empty/.git'))
        write('half/a.md', 'x')
        write('half/.git/HEAD', 'ref: refs/heads/main\n')
        write('words/a.md', 'x')
        write('words/.git', 'some words\n')
        write('module/a.md', 'x')
        gitIn(repo, 'init', '--quiet', '--bare', join(repo, 'real.git'))
        write('module/.git', 'gitdir: ../real.git\n')
        git('config', 'core.excludesFile', '/dev/null')
        appendFileSync(join(repo, '.gitignore'), 'real.git/\n')
        await agrees()
        expect((await reader.status()).nested).toEqual(['module'])
    })

    it('lists every remote branch, with its remote configured or not, and no symbolic ref', async () => {
        git('commit', '--quiet', '--allow-empty', '-m', 'Main')
        const commit = (name: string) => git('commit-tree', 'HEAD^{tree}', '-m', name).trim()
        git('update-ref', 'refs/remotes/old/side', commit('Only there'))
        git('update-ref', 'refs/remotes/old/deep/er', commit('Deeper'))
        git('symbolic-ref', 'refs/remotes/old/HEAD', 'refs/remotes/old/side')
        git('symbolic-ref', 'refs/heads/alias', 'refs/heads/main')
        git('tag', '-a', 'v1', '-m', 'tagged', commit('Tagged'))
        git('tag', 'words', git('rev-parse', 'HEAD^{tree}').trim())
        git('update-ref', 'refs/stash', commit('Stashed'))
        writeFileSync(join(repo, '.git/refs/heads/main.lock'), `${git('rev-parse', 'HEAD').trim()}\n`)
        for (const pack of [false, true]) {
            rmSync(join(repo, '.git/refs/heads/main.lock'), { force: true })
            if (pack) git('pack-refs', '--all')
            writeFileSync(join(repo, '.git/refs/heads/main.lock'), `${git('rev-parse', 'HEAD').trim()}\n`)
            const log = await reader.log(20)
            const theirs = parseRefs(git('for-each-ref', '--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(symref)', 'refs/heads', 'refs/remotes', 'refs/tags'))
            const listed = (refs: typeof theirs) => refs.map((ref) => `${ref.kind} ${ref.name} ${ref.oid}`).sort()
            // A tag of a tree is no commit to show.
            expect(listed(log.refs)).toEqual(listed(theirs.filter((ref) => ref.name !== 'words')))
            const commits = git('log', '--branches', '--remotes', '--tags', '--format=%H', 'HEAD', '--').trim().split('\n')
            expect(log.commits.map((each) => each.oid).sort()).toEqual(commits.sort())
        }
    })

    it('says a file it does not hold is not here, and is not a file that was never there', async () => {
        write('a.md', 'one\n')
        write('deep/b.md', 'two\n')
        write('later.md', 'x')
        git('add', 'a.md', 'deep')
        git('commit', '--quiet', '-m', 'Start')
        git('add', '--intent-to-add', 'later.md')
        const head = git('rev-parse', 'HEAD').trim()
        expect(await reader.blob(head, 'deep/b.md')).toEqual({ kind: 'text', text: 'two\n' })
        expect(await reader.blob(head, 'deep')).toEqual({ kind: 'missing' })
        expect(await reader.blob(head, 'deep/none.md')).toEqual({ kind: 'missing' })
        expect(await reader.blob(head, 'a.md/none.md')).toEqual({ kind: 'missing' })
        // Nothing is staged of a file to be added later.
        expect(await reader.blob('index', 'later.md')).toEqual({ kind: 'text', text: '' })
        for (const name of ['a.md', 'deep/b.md']) {
            const oid = git('rev-parse', `HEAD:${name}`).trim()
            rmSync(join(repo, '.git/objects', oid.slice(0, 2), oid.slice(2)))
        }
        for (const [rev, path] of [[head, 'a.md'], ['HEAD', 'deep/b.md'], ['index', 'a.md']]) await expect(reader.blob(rev, path)).rejects.toMatchObject({ reason: 'unreadable', message: expect.stringContaining('does not have') })
        await expect(reader.blob('0'.repeat(39) + '1', 'a.md')).rejects.toMatchObject({ reason: 'unreadable' })
    })

    it('lets go of the packs it holds when they change', async () => {
        const reads: string[] = []
        const under = nodeFiles(repo)
        reader = createReader({
            ...under,
            read: (path) => {
                if (path.endsWith('.pack')) reads.push(path)
                return under.read(path)
            },
        })
        write('a.md', 'one\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        git('repack', '--quiet', '-d')
        await reader.blob('HEAD', 'a.md')
        await reader.blob('HEAD', 'a.md')
        expect(reads).toHaveLength(1)
        write('a.md', 'two\n')
        git('commit', '--quiet', '-am', 'Change')
        git('repack', '--quiet', '-d')
        await reader.blob(git('rev-parse', 'HEAD~1').trim(), 'a.md')
        expect(reads.filter((path) => path === reads[0])).toHaveLength(2)
    })

    it('says which operation stopped: a rebase by patches, and patches applied from mail', async () => {
        write('a.md', 'base\n')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Base')
        git('switch', '--quiet', '-c', 'side')
        write('a.md', 'side\n')
        git('commit', '--quiet', '-am', 'Side')
        git('switch', '--quiet', 'main')
        write('a.md', 'main\n')
        git('commit', '--quiet', '-am', 'Main')
        expect(() => git('rebase', '--apply', 'side')).toThrow()
        expect((await reader.status()).operation).toEqual({ kind: 'rebase', step: 1, total: 1 })
        git('rebase', '--abort')
        expect((await reader.status()).operation).toBeNull()
        const patch = join(home, 'side.patch')
        writeFileSync(patch, git('format-patch', '--stdout', '-1', 'side'))
        expect(() => git('am', patch)).toThrow()
        expect((await reader.status()).operation).toEqual({ kind: 'am', step: 1, total: 1 })
        git('am', '--abort')
        for (const op of ['cherry-pick', 'revert']) {
            if (op === 'revert') write('a.md', 'later\n')
            if (op === 'revert') git('commit', '--quiet', '-am', 'Later')
            expect(() => git(op, op === 'revert' ? 'HEAD~1' : 'side')).toThrow()
            expect((await reader.status()).operation).toEqual({ kind: op, step: null, total: null })
            git(op, '--abort')
        }
    })

    it('refuses refs kept in a reftable', async () => {
        rmSync(join(repo, '.git'), { recursive: true })
        git('init', '--quiet', '--ref-format=reftable')
        await expect(reader.status()).rejects.toMatchObject({ reason: 'unsupported' })
    })

    it('refuses a repository larger than it can hold: its packs, its index, its folder', async () => {
        write('a.md', 'x')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        const under = nodeFiles(repo)
        const packs = (size: number) => createReader({ ...under, list: async (path) => (path === '.git/objects/pack' ? [{ name: 'x.pack', kind: 'file' }, { name: 'y.pack', kind: 'file' }] : under.list(path)), stat: async (path) => (path.endsWith('.pack') ? { size, mtimeMs: 1 } : under.stat(path)) })
        await expect(packs(256 * 1024 * 1024 + 1).status()).rejects.toMatchObject({ reason: 'too-large' })
        await expect(packs(256 * 1024 * 1024).status()).resolves.toMatchObject({ changes: [] })
        const folder = (count: number) => createReader({ ...under, list: async (path) => (path === '' ? [...(await under.list(''))!, ...Array.from({ length: count }, (_, at) => ({ name: `${at}.md`, kind: 'file' as const }))] : under.list(path)) })
        await expect(folder(200_001).status()).rejects.toMatchObject({ reason: 'too-large' })
        // Not all of the changes fit an answer, and it says so.
        const many = await folder(5_001).status()
        expect(many).toMatchObject({ truncated: true })
        expect(many.changes).toHaveLength(5_000)
        expect(await folder(5_000).status()).toMatchObject({ truncated: false })
        const oid = git('rev-parse', 'HEAD:a.md').trim()
        const index = (count: number) => execFileSync('git', ['update-index', '--index-info'], { cwd: repo, env: env(), input: Array.from({ length: count }, (_, at) => `100644 ${oid}\tf${at}\n`).join('') })
        index(100_001)
        await expect(createReader(under).status()).rejects.toMatchObject({ reason: 'too-large' })
    })

    it('writes nothing while it reads', async () => {
        write('a.md', 'x')
        git('add', '.')
        git('commit', '--quiet', '-m', 'Start')
        write('a.md', 'y')
        const listing = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? listing(join(dir, entry.name)) : [`${join(dir, entry.name)} ${statSync(join(dir, entry.name)).mtimeMs}`]))
        const before = listing(repo)
        await reader.status()
        await reader.log(10)
        await reader.commitDetails(git('rev-parse', 'HEAD').trim(), null)
        await reader.blob('index', 'a.md')
        expect(listing(repo)).toEqual(before)
    })

    it('agrees with Git after any run of edits, stages, commits and moves', async () => {
        const name = fc.constantFrom('a.md', 'b.md', 'c d.md', 'sub/a.md', 'sub/deep/x.md', 'out/y.md', 'note.log')
        const step = fc.oneof(
            fc.record({ do: fc.constant('write' as const), name, text: fc.constantFrom('one\n', 'two\n', 'one\r\n', '', 'longer text here\n') }),
            fc.record({ do: fc.constant('remove' as const), name }),
            fc.record({ do: fc.constant('move' as const), name, to: name }),
            fc.record({ do: fc.constant('stage' as const), name }),
            fc.record({ do: fc.constant('unstage' as const), name }),
            fc.constant({ do: 'stage-all' as const }),
            fc.constant({ do: 'commit' as const }),
            fc.constant({ do: 'settle' as const }),
            fc.record({ do: fc.constant('ignore' as const), rule: fc.constantFrom('out/', '*.log', '/sub/deep', '!note.log', 'a.md') }),
        )
        const quiet = (...args: string[]) => {
            try {
                git(...args)
            } catch {
                // Nothing to stage, nothing to commit: the step does nothing.
            }
        }
        await fc.assert(
            fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 14 }), async (steps) => {
                rmSync(repo, { recursive: true, force: true })
                mkdirSync(repo)
                git('init', '--quiet')
                reader = createReader(nodeFiles(repo))
                for (const each of steps) {
                    if (each.do === 'write') write(each.name, each.text)
                    else if (each.do === 'remove') rmSync(join(repo, each.name), { force: true })
                    else if (each.do === 'move') {
                        if (existsSync(join(repo, each.name))) {
                            mkdirSync(dirname(join(repo, each.to)), { recursive: true })
                            renameSync(join(repo, each.name), join(repo, each.to))
                        }
                    } else if (each.do === 'stage') quiet('add', '-A', '--', each.name)
                    else if (each.do === 'unstage') quiet('reset', '--quiet', '--', each.name)
                    else if (each.do === 'stage-all') quiet('add', '-A')
                    else if (each.do === 'commit') quiet('commit', '--quiet', '-m', 'x')
                    else if (each.do === 'settle') settle()
                    else appendFileSync(join(repo, '.gitignore'), `${each.rule}\n`)
                }
                const [ours, theirs] = [await readStatus(), gitStatus()]
                // Two new files with one content can each be the rename of a removed one: Git picks
                // by name, and either answer says the same thing.
                const simple = (status: typeof ours) => ({ ...status, changes: status.changes.flatMap((change) => (change.staged === 'renamed' ? [`${change.path} new ${change.unstaged}`, `${change.from} gone`] : change.staged === 'added' ? [`${change.path} new ${change.unstaged}`] : change.staged === 'deleted' ? [`${change.path} gone ${change.unstaged ?? ''}`.trim()] : [`${change.path} ${change.staged} ${change.unstaged}`])).sort() })
                expect(simple(ours)).toEqual(simple(theirs))
            }),
            { numRuns: Number(process.env.GIT_READER_FUZZ_RUNS ?? 25), seed: 20_261_123, endOnFailure: true },
        )
    })

    it('puts commits in the order Git does, whatever their shape', async () => {
        for (let i = 0; i < 5; i++) {
            git('commit', '--quiet', '--allow-empty', '-m', `main ${i}`)
            git('switch', '--quiet', '-c', `side-${i}`)
            git('commit', '--quiet', '--allow-empty', '-m', `side ${i}`)
            git('switch', '--quiet', 'main')
            if (i % 2 === 1) git('merge', '--quiet', '--no-ff', '-m', `merge ${i}`, `side-${i}`)
        }
        const log = await reader.log(100)
        const theirs = parseLog(git('log', '--all', '--date-order', '-z', '--format=%H%x1f%P%x1f%an%x1f%ct%x1f%s'))
        expect(log.commits.map((commit) => commit.oid).sort()).toEqual(theirs.map((commit) => commit.oid).sort())
        const row = new Map(log.commits.map((commit, at) => [commit.oid, at]))
        for (const commit of log.commits) for (const parent of commit.parents) expect(row.get(parent)!).toBeGreaterThan(row.get(commit.oid)!)
        expect(await reader.log(3)).toMatchObject({ more: true })
        expect(log.more).toBe(false)
    })
})
