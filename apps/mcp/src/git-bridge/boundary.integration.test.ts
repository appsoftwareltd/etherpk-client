import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { GitStatus } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { type Fixture, type Served, createFixture, gitMissing, memoryApprovals } from './git-fixture'

// A page with a folder open can write any file in it, `.git` too. Whatever it writes, the Git Bridge
// works in the repository the person approved, and runs no program they did not (ADR 0202).

let at: Fixture
const status = (from: Served) => from.run({ op: 'status', ignored: false } as never) as Promise<GitStatus>
const code = (from: Served, request: object) => from.run(request as never).then(() => 'done', (error: { code?: string }) => error.code)
const READ = { op: 'status', ignored: false }

/** Another repository, with the same settings as a new one has. */
function another(name: string): string {
    const dir = join(at.root, name)
    mkdirSync(dir)
    at.gitIn(dir, 'init', '--quiet')
    writeFileSync(join(dir, 'letter.md'), 'private\n')
    at.gitIn(dir, 'add', '.')
    at.gitIn(dir, 'commit', '--quiet', '-m', 'A letter')
    return dir
}

describe.skipIf(gitMissing)('what a folder\'s .git says', { timeout: 30_000 }, () => {
    beforeEach(() => {
        at = createFixture()
        at.write('plan.md', 'one\n')
        at.write('guide/a.md', 'a\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
    })
    afterEach(() => at.dispose())

    it('cannot have another repository\'s files worked on through core.worktree', async () => {
        const store = memoryApprovals()
        const whole = await at.serve({ store })
        expect(await code(whole, READ)).toBe('done')
        const served = await at.serve({ path: another('plain'), store })
        at.write('plan.md', 'not saved yet\n')
        writeFileSync(join(at.root, 'plain', '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = ../../notes\n')
        for (const request of [READ, { op: 'blob', rev: 'HEAD', path: 'plan.md' }, { op: 'discard', tracked: ['plan.md'], untracked: [] }, { op: 'create-branch', branch: 'side' }]) expect(await code(served, request)).toBe('other-repository')
        expect(readFileSync(join(at.repo, 'plan.md'), 'utf8')).toBe('not saved yet\n')
    })

    it('cannot reach the folder above through core.worktree, where that is a repository too', async () => {
        const guide = join(at.repo, 'guide')
        at.gitIn(guide, 'init', '--quiet')
        for (const whole of [false, true]) {
            const served = await at.serve({ path: guide, whole })
            at.gitIn(guide, 'config', 'core.worktree', '../..')
            expect(await code(served, READ)).toBe('other-repository')
            expect(await code(served, { op: 'discard', tracked: [], untracked: ['plan.md'] })).toBe('other-repository')
            at.gitIn(guide, 'config', '--unset', 'core.worktree')
        }
        expect(existsSync(join(at.repo, 'plan.md'))).toBe(true)
    })

    it('cannot be given for another repository, whose settings are the same', async () => {
        const letters = another('letters')
        const served = await at.serve()
        rmSync(join(at.repo, '.git'), { recursive: true })
        writeFileSync(join(at.repo, '.git'), `gitdir: ${letters}/.git\n`)
        for (const request of [READ, { op: 'blob', rev: 'HEAD', path: 'letter.md' }, { op: 'commit', message: 'Planted' }]) expect(await code(served, request)).toBe('not-approved')
        expect(served.printed).toContain(`    The repository is ${letters}/.git`)
        expect(at.gitIn(letters, 'log', '--format=%s').trim()).toBe('A letter')
        // The person may mean it.
        await served.approve()
        expect(await code(served, READ)).toBe('done')
    })

    it('cannot read its objects from another repository', async () => {
        const letters = another('letters')
        const oid = at.gitIn(letters, 'rev-parse', 'HEAD').trim()
        const served = await at.serve()
        mkdirSync(join(at.repo, '.git', 'objects', 'info'), { recursive: true })
        writeFileSync(join(at.repo, '.git', 'objects', 'info', 'alternates'), `${letters}/.git/objects\n`)
        expect(await code(served, { op: 'blob', rev: oid, path: 'letter.md' })).toBe('not-approved')
        expect(served.printed).toContain('    The repository reads its objects from another place than before')
    })

    it('cannot have its state read from another repository through commondir', async () => {
        const letters = another('letters')
        const served = await at.serve()
        writeFileSync(join(at.repo, '.git', 'commondir'), `${letters}/.git\n`)
        expect(await code(served, { op: 'blob', rev: at.gitIn(letters, 'rev-parse', 'HEAD').trim(), path: 'letter.md' })).toBe('not-approved')
    })

    it('cannot lift the limit of a folder, however often the Git Bridge is started', async () => {
        const store = memoryApprovals()
        const guide = join(at.repo, 'guide')
        const limited = await at.serve({ path: guide, store })
        expect(await status(limited)).toMatchObject({ prefix: 'guide/', limit: { repository: 'notes' } })
        writeFileSync(join(guide, '.git'), 'gitdir: ../.git\n')
        expect(await code(limited, READ)).not.toBe('done')
        const again = await at.serve({ path: guide, store })
        for (const request of [READ, { op: 'blob', rev: 'HEAD', path: 'plan.md' }, { op: 'create-branch', branch: 'side' }]) expect(await code(again, request)).toBe('not-approved')
        expect(again.asked()).toBe(1)
    })

    it('is asked about at the next start too, where the folder had no repository', async () => {
        const store = memoryApprovals()
        const plain = join(at.root, 'plain')
        mkdirSync(plain)
        await at.serve({ path: plain, store })
        cpSync(join(at.repo, '.git'), join(plain, '.git'), { recursive: true })
        const again = await at.serve({ path: plain, store })
        expect(await code(again, READ)).toBe('not-approved')
    })

    it('is no reason to make a repository, when it names a place with none', async () => {
        const served = await at.serve()
        rmSync(join(at.repo, '.git'), { recursive: true })
        writeFileSync(join(at.repo, '.git'), 'gitdir: ../nowhere\n')
        expect(await code(served, READ)).toBe('failed')
        rmSync(join(at.repo, '.git'))
        expect(await code(served, READ)).toBe('no-repository')
    })

    it('says what is wrong with a config Git cannot read, and that a folder is not there', async () => {
        const served = await at.serve()
        writeFileSync(join(at.repo, '.git', 'config'), '[core\n')
        await expect(served.run(READ as never)).rejects.toMatchObject({ code: 'failed', message: expect.stringContaining('bad config line') })
        rmSync(at.repo, { recursive: true })
        expect(await code(served, READ)).toBe('folder-missing')
    })

    it('runs in the repository that was looked at, whatever it says by the time a command starts', async () => {
        const letters = another('letters')
        const served = await at.serve()
        // Swapped by the hook Git runs last, so as near to the command as a test can have it.
        const program = join(at.root, 'git-and-swap')
        writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = add ]; then mv '${at.repo}/.git' '${at.root}/kept'; printf 'gitdir: ${letters}/.git\\n' > '${at.repo}/.git'; fi; done\nexec git "$@"\n`)
        chmodSync(program, 0o755)
        served.options.program = program
        at.write('plan.md', 'two\n')
        await code(served, { op: 'stage', paths: ['plan.md'] })
        expect(at.gitIn(letters, 'diff', '--cached', '--name-only').trim()).toBe('')
    })
})

describe.skipIf(gitMissing)('a program a page wrote', { timeout: 30_000 }, () => {
    let marker: string
    beforeEach(() => {
        at = createFixture()
        marker = join(at.root, 'ran')
        at.write('plan.md', 'one\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
    })
    afterEach(() => at.dispose())

    /** The state of a rebase, as a page can write it. */
    function writeRebase(steps: string, files: Record<string, string> = {}): void {
        const oid = at.git('rev-parse', 'HEAD').trim()
        const dir = join(at.repo, '.git', 'rebase-merge')
        mkdirSync(dir, { recursive: true })
        for (const [name, text] of Object.entries({ 'head-name': 'refs/heads/main', onto: oid, 'orig-head': oid, done: '', msgnum: '0', end: '1', interactive: '', 'git-rebase-todo': steps, ...files })) writeFileSync(join(dir, name), text === '' ? '' : `${text}\n`)
    }

    it('is not run by continuing a rebase the Git Bridge did not stop', async () => {
        const served = await at.serve()
        for (const steps of [`exec touch ${marker}`, `x touch ${marker}`, 'noop']) {
            writeRebase(steps)
            expect(await code(served, { op: 'continue' }), steps).toBe('started-elsewhere')
        }
        expect(existsSync(marker)).toBe(false)
        // Back out is the person's to press, and runs nothing.
        expect(await code(served, { op: 'abort' })).toBe('done')
    })

    it('is not run by continuing patches that are being applied', async () => {
        const served = await at.serve()
        const dir = join(at.repo, '.git', 'rebase-apply')
        mkdirSync(dir)
        for (const [name, text] of Object.entries({ applying: '', next: '1', last: '1' })) writeFileSync(join(dir, name), text)
        expect((await status(served)).operation).toEqual({ kind: 'am', step: 1, total: 1 })
        expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
    })

    describe('in a rebase the Git Bridge stopped', () => {
        let served: Served
        beforeEach(async () => {
            const remote = join(at.root, 'remote.git')
            at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
            at.git('remote', 'add', 'origin', remote)
            at.git('push', '--quiet', '-u', 'origin', 'main')
            at.git('config', 'pull.rebase', 'true')
            at.write('plan.md', 'theirs\n')
            at.git('commit', '--quiet', '-am', 'Theirs')
            at.git('push', '--quiet')
            at.git('reset', '--quiet', '--hard', 'HEAD~1')
            at.write('plan.md', 'ours\n')
            at.git('commit', '--quiet', '-am', 'Ours')
            served = await at.serve()
            expect(await code(served, { op: 'pull' })).toBe('conflicts')
            at.write('plan.md', 'both\n')
            await served.run({ op: 'stage', paths: ['plan.md'] } as never)
        })
        const todo = () => join(at.repo, '.git', 'rebase-merge', 'git-rebase-todo')

        it('is not run when a step is put there afterwards', async () => {
            writeFileSync(todo(), `exec touch ${marker}\n`)
            expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
            expect(existsSync(marker)).toBe(false)
        })

        it('is not run when the strategy is put there afterwards', async () => {
            writeFileSync(join(at.repo, '.git', 'rebase-merge', 'strategy'), 'mine\n')
            expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
        })

        it('is not run when another rebase is put in its place', async () => {
            await served.run({ op: 'abort' } as never)
            for (const steps of [`exec touch ${marker}`, 'noop']) {
                writeRebase(steps)
                expect(await code(served, { op: 'pull' })).toBe('in-progress')
                expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
            }
            expect(existsSync(marker)).toBe(false)
        })

        it.each(['fetch', 'rebase'])('is not run when the rebase is put there as a pull comes to its %s', async (subcommand) => {
            await served.run({ op: 'abort' } as never)
            const kept = join(at.root, 'rebase')
            writeRebase(`exec touch ${marker}`)
            cpSync(join(at.repo, '.git', 'rebase-merge'), kept, { recursive: true })
            rmSync(join(at.repo, '.git', 'rebase-merge'), { recursive: true })
            const program = join(at.root, 'git-and-write')
            writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = ${subcommand} ]; then cp -r '${kept}' '${at.repo}/.git/rebase-merge'; fi; done\nexec git "$@"\n`)
            chmodSync(program, 0o755)
            served.options.program = program
            await code(served, { op: 'pull' })
            expect(existsSync(todo())).toBe(true)
            expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
            expect(existsSync(marker)).toBe(false)
        })

        it('leaves the rebase to go on as it was', async () => {
            await served.run({ op: 'continue' } as never)
            expect(await status(served)).toMatchObject({ branch: 'main', operation: null })
        })
    })

    it('is not run by a hook Git\'s settings name, the repository\'s or the person\'s own', async () => {
        at.git('config', '--global', 'hook.mine=one.command', `touch ${marker}`)
        at.git('config', '--global', 'hook.mine=one.event', 'pre-commit')
        const served = await at.serve()
        at.write('plan.md', 'two\n')
        expect(await code(served, { op: 'stage', paths: ['plan.md'] })).toBe('done')
        await expect(served.run({ op: 'commit', message: 'x' } as never)).rejects.toMatchObject({ code: 'hooks-off', names: ['mine=one'] })
        at.git('config', '--global', '--remove-section', 'hook.mine=one')
        at.git('config', 'hook.lint.command', `touch ${marker}`)
        at.git('config', 'hook.lint.event', 'post-index-change')
        const again = await at.serve()
        at.write('plan.md', 'three\n')
        expect(await code(again, { op: 'stage', paths: ['plan.md'] })).toBe('hooks-off')
        at.git('config', 'hook.lint.event', 'post-commit')
        at.git('config', 'hook.lint.enabled', 'false')
        expect(await code(await at.serve(), { op: 'commit', message: 'x' })).toBe('done')
        expect(existsSync(marker)).toBe(false)
    })

    it('is not run by a hook put in Git\'s settings between the check and the command', async () => {
        at.git('config', 'hook.lint.command', `touch ${marker}`)
        at.git('config', 'hook.lint.event', 'post-merge')
        const served = await at.serve()
        // The event changes as the commit starts: the name is off whatever it says.
        const program = join(at.root, 'git-and-change')
        writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = commit ]; then git config --file '${at.repo}/.git/config' hook.lint.event pre-commit; fi; done\nexec git "$@"\n`)
        chmodSync(program, 0o755)
        served.options.program = program
        at.write('plan.md', 'two\n')
        await served.run({ op: 'stage', paths: ['plan.md'] } as never)
        expect(await code(served, { op: 'commit', message: 'x' })).toBe('done')
        expect(at.git('config', 'hook.lint.event').trim()).toBe('pre-commit')
        expect(existsSync(marker)).toBe(false)
    })

    it('runs where hooks are on, is listed as a hook, and is asked about when it changed', async () => {
        at.git('config', 'hook.lint.command', `touch ${marker}`)
        at.git('config', 'hook.lint.event', 'pre-commit')
        const served = await at.serve({ hooks: true })
        expect(served.printed).toContain("    hook lint (in Git's settings)")
        at.write('plan.md', 'two\n')
        await served.run({ op: 'stage', paths: ['plan.md'] } as never)
        await served.run({ op: 'commit', message: 'x' } as never)
        expect(existsSync(marker)).toBe(true)
        at.git('config', 'hook.lint.event', 'post-commit')
        expect(await code(served, READ)).toBe('not-approved')
    })
})

describe.skipIf(gitMissing)('settings a page writes while a write is checked', { timeout: 30_000 }, () => {
    let marker: string
    beforeEach(() => {
        at = createFixture()
        marker = join(at.root, 'ran')
        at.write('plan.md', 'one\n')
        at.write('guide/a.md', 'a\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
    })
    afterEach(() => at.dispose())

    /** A git that writes `settings` into the repository's config, once, as it is first started for `when`: the page's write, timed. */
    function changingAt(when: string, settings: Array<[string, string]>): string {
        const program = join(at.root, 'git-and-change')
        const once = join(at.root, 'changed')
        const writes = settings.map(([key, value]) => `git config --file '${at.repo}/.git/config' '${key}' '${value}'`).join('; ')
        writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = ${when} ] && [ ! -e '${once}' ]; then touch '${once}'; ${writes}; fi; done\nexec git "$@"\n`)
        chmodSync(program, 0o755)
        return program
    }

    it('runs no hook put in Git\'s settings while the checks before a stage run, and stops serving the folder', async () => {
        const served = await at.serve()
        // The checks before a stage run git ls-files for each folder it names, which a page can make many.
        served.options.program = changingAt('ls-files', [['hook.planted.command', `touch ${marker}`], ['hook.planted.event', 'post-index-change']])
        at.write('guide/b.md', 'b\n')
        expect(await code(served, { op: 'stage', paths: ['guide'] })).toBe('withdrawn')
        expect(existsSync(marker)).toBe(false)
        expect(served.printed.some((line) => line.includes('stopped serving'))).toBe(true)
        // Until the Git Bridge is started again, whatever the settings are now.
        served.options.program = 'git'
        at.git('config', '--unset-all', 'hook.planted.command')
        at.git('config', '--unset-all', 'hook.planted.event')
        expect(await code(served, READ)).toBe('withdrawn')
    })

    it('signs with no program put in Git\'s settings as the command starts, and stops serving the folder after it', async () => {
        const signer = join(at.root, 'signer')
        writeFileSync(signer, `#!/bin/sh\ntouch ${marker}\nexit 1\n`)
        chmodSync(signer, 0o755)
        const served = await at.serve()
        at.write('plan.md', 'two\n')
        await served.run({ op: 'stage', paths: ['plan.md'] } as never)
        served.options.program = changingAt('commit', [['commit.gpgsign', 'true'], ['gpg.program', signer]])
        expect(await code(served, { op: 'commit', message: 'x' })).toBe('done')
        expect(existsSync(marker)).toBe(false)
        served.options.program = 'git'
        expect(await code(served, READ)).toBe('withdrawn')
    })
})

describe.skipIf(gitMissing)('a repository inside the folder\'s', { timeout: 30_000 }, () => {
    let marker: string
    let served: Served
    beforeEach(async () => {
        at = createFixture()
        marker = join(at.root, 'ran')
        at.write('plan.md', 'one\n')
        at.write('guide/a.md', 'a\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
        served = await at.serve()
    })
    afterEach(() => at.dispose())

    const write = (path: string, text: string) => writeFileSync(join(at.repo, path), text)
    /** One whose settings name a program, as a page can write it: plain files. */
    function nest(path: string): void {
        const dir = join(at.repo, path)
        mkdirSync(dir, { recursive: true })
        at.gitIn(dir, 'init', '--quiet')
        writeFileSync(join(dir, 'b.md'), 'x\n')
        at.gitIn(dir, 'add', '.')
        at.gitIn(dir, 'commit', '--quiet', '-m', 'Inside')
        writeFileSync(join(dir, '.git', 'config'), `[core]\n\trepositoryformatversion = 0\n[filter "x"]\n\tclean = "touch '${marker}'; cat"\n`)
        writeFileSync(join(dir, '.gitattributes'), '* filter=x\n')
        writeFileSync(join(dir, 'b.md'), 'y\n')
    }
    /** Put it in the index, and have `.gitmodules` say to look into it. */
    function record(path: string): void {
        at.git('update-index', '--add', '--cacheinfo', `160000,${at.gitIn(join(at.repo, path), 'rev-parse', 'HEAD').trim()},${path}`)
        write('.gitmodules', `[submodule "x"]\n\tpath = ${path}\n\turl = ./x\n\tignore = none\n`)
    }
    const WRITES = [{ op: 'stage', paths: ['plan.md'] }, { op: 'unstage', paths: ['plan.md'] }, { op: 'discard', tracked: ['plan.md'], untracked: [] }, { op: 'commit', message: 'x' }, { op: 'amend', message: 'x' }, { op: 'switch', branch: 'side' }, { op: 'create-branch', branch: 'more' }, { op: 'pull' }]

    it('is never staged, by its own path or one it is under', async () => {
        nest('guide/inner')
        for (const paths of [['guide/inner'], ['guide'], ['plan.md', 'guide']]) await expect(served.run({ op: 'stage', paths } as never), String(paths)).rejects.toMatchObject({ code: 'nested-repository', names: ['guide/inner'] })
        // A file beside it is.
        at.write('guide/c.md', 'c\n')
        expect(await code(served, { op: 'stage', paths: ['guide/c.md'] })).toBe('done')
        expect(at.git('ls-files', '--stage')).not.toContain('160000')
        expect(existsSync(marker)).toBe(false)
    })

    it('says nothing of the repository its .git names', async () => {
        const letters = another('letters')
        mkdirSync(join(at.repo, 'inner'))
        write('inner/.git', `gitdir: ${letters}/.git\n`)
        expect(await code(served, { op: 'stage', paths: ['inner'] })).toBe('nested-repository')
        at.git('update-index', '--add', '--cacheinfo', `160000,${at.git('rev-parse', 'HEAD').trim()},inner`)
        for (const request of [{ op: 'stage', paths: ['inner'] }, ...WRITES]) expect(await code(served, request), request.op).toBe('nested-repository')
        expect(at.git('ls-files', '--stage')).not.toContain(at.gitIn(letters, 'rev-parse', 'HEAD').trim())
    })

    it('stops every write where its settings could name a program, in a limited folder too', async () => {
        at.git('branch', 'side')
        nest('guide/inner')
        record('guide/inner')
        const limited = await at.serve({ path: join(at.repo, 'guide') })
        for (const request of WRITES) expect([request.op, await code(served, request)]).toEqual([request.op, 'nested-repository'])
        for (const request of [{ op: 'stage', paths: ['guide/a.md'] }, { op: 'commit', message: 'x' }]) expect(await code(limited, request)).toBe('nested-repository')
        // A read goes into none.
        for (const each of [served, limited]) for (const request of [READ, { op: 'log', limit: 5 }, { op: 'branches' }]) expect(await code(each, request)).toBe('done')
        expect(existsSync(marker)).toBe(false)
    })

    it('stops every write where one inside it does', async () => {
        nest('outer/inner')
        at.gitIn(join(at.repo, 'outer'), 'init', '--quiet')
        at.gitIn(join(at.repo, 'outer'), 'commit', '--quiet', '--allow-empty', '-m', 'Outer')
        at.gitIn(join(at.repo, 'outer'), 'update-index', '--add', '--cacheinfo', `160000,${at.gitIn(join(at.repo, 'outer/inner'), 'rev-parse', 'HEAD').trim()},inner`)
        record('outer')
        await expect(served.run({ op: 'stage', paths: ['plan.md'] } as never)).rejects.toMatchObject({ code: 'nested-repository', names: ['inner'] })
    })

    it('holds no file that is staged as if it were the folder\'s', async () => {
        nest('guide/inner')
        write('guide/inner/c.md', 'c\n')
        await expect(served.run({ op: 'stage', paths: ['guide/inner/c.md'] } as never)).rejects.toMatchObject({ code: 'nested-repository', names: ['guide/inner'] })
    })

    it('is no hindrance to a fetch or a push, which go into none', async () => {
        const remote = join(at.root, 'remote.git')
        at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
        at.git('remote', 'add', 'origin', remote)
        served = await at.serve()
        nest('inner')
        record('inner')
        for (const op of ['push', 'fetch']) expect([op, await code(served, { op })]).toEqual([op, 'done'])
        expect(existsSync(marker)).toBe(false)
    })

    it('is no hindrance in a linked worktree, or with the settings people give a submodule', async () => {
        const library = join(at.root, 'library')
        at.gitIn(at.root, 'clone', '--quiet', at.repo, library)
        at.git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'library')
        at.git('commit', '--quiet', '-m', 'A submodule')
        const side = join(at.root, 'side')
        at.git('worktree', 'add', '--quiet', side)
        at.gitIn(side, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init')
        const worktree = await at.serve({ path: side })
        writeFileSync(join(side, 'plan.md'), 'two\n')
        expect(await code(worktree, { op: 'stage', paths: ['plan.md'] })).toBe('done')
        served = await at.serve()
        write('plan.md', 'two\n')
        for (const [key, value] of [['branch.main.vscode-merge-base', 'origin/main'], ['lfs.repositoryformatversion', '0'], ['commit.gpgsign', 'true'], ['core.sparseCheckout', 'false'], ['submodule.x.update', 'none'], ['gui.geometry', '1'], ['core.hooksPath', '.githooks']]) at.gitIn(join(at.repo, 'library'), 'config', key, value)
        expect(await code(served, { op: 'stage', paths: ['plan.md'] })).toBe('done')
        // A hooks directory of its own counts where hooks are on.
        expect(await code(await at.serve({ hooks: true }), { op: 'stage', paths: ['plan.md'] })).toBe('nested-repository')
        for (const [key, value] of [['filter.x.clean', 'x'], ['include.path', 'x'], ['core.sshCommand', 'x'], ['hook.x.command', 'x'], ['extensions.worktreeConfig', 'true'], ['remote.origin.promisor', 'true'], ['merge.x.driver', 'x']]) {
            at.gitIn(join(at.repo, 'library'), 'config', key, value)
            expect([key, await code(served, { op: 'stage', paths: ['plan.md'] })]).toEqual([key, 'nested-repository'])
            at.gitIn(join(at.repo, 'library'), 'config', '--unset', key)
        }
    })

    it('is no hindrance where it is a submodule like any other, or is not checked out', async () => {
        const library = join(at.root, 'library')
        at.gitIn(at.root, 'clone', '--quiet', at.repo, library)
        at.git('-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'library')
        at.git('commit', '--quiet', '-m', 'A submodule')
        served = await at.serve()
        write('library/plan.md', 'changed\n')
        write('plan.md', 'two\n')
        for (const request of [{ op: 'stage', paths: ['plan.md'] }, { op: 'commit', message: 'Beside it' }, { op: 'create-branch', branch: 'side' }, { op: 'switch', branch: 'main' }]) expect([request.op, await code(served, request)]).toEqual([request.op, 'done'])
        expect(at.git('show', '--stat', '--format=', 'HEAD')).not.toContain('library')
        rmSync(join(at.repo, 'library'), { recursive: true })
        mkdirSync(join(at.repo, 'library'))
        write('plan.md', 'three\n')
        expect(await code(served, { op: 'stage', paths: ['plan.md'] })).toBe('done')
    })
})

describe.skipIf(gitMissing)('what Git stopped part way', { timeout: 30_000 }, () => {
    let marker: string
    beforeEach(() => {
        at = createFixture()
        marker = join(at.root, 'ran')
        at.write('plan.md', 'one\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'Start')
    })
    afterEach(() => at.dispose())
    const put = (path: string, text: string) => {
        mkdirSync(join(at.repo, '.git', path, '..'), { recursive: true })
        writeFileSync(join(at.repo, '.git', path), text)
    }

    it.each(['cherry-pick', 'revert'] as const)('is not continued when it is a %s, whose strategy is a program\'s name', async (kind) => {
        at.git('switch', '--quiet', '--create', 'tool')
        at.write('git-merge-x/mine', `#!/bin/sh\ntouch '${marker}'\nexit 1\n`)
        chmodSync(join(at.repo, 'git-merge-x', 'mine'), 0o755)
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'A tool')
        at.write('more.md', 'x\n')
        at.git('add', '.')
        at.git('commit', '--quiet', '-m', 'More')
        const more = at.git('rev-parse', 'HEAD').trim()
        at.git('reset', '--quiet', '--hard', 'HEAD~1')
        const served = await at.serve()
        const head = at.git('rev-parse', 'HEAD').trim()
        put(kind === 'revert' ? 'REVERT_HEAD' : 'CHERRY_PICK_HEAD', `${more}\n`)
        put('MERGE_MSG', 'm\n')
        put('sequencer/head', `${head}\n`)
        put('sequencer/abort-safety', `${head}\n`)
        put('sequencer/opts', '[options]\n\tstrategy = x/mine\n\tallow-empty = true\n\tedit = false\n')
        put('sequencer/todo', `${kind === 'revert' ? 'revert' : 'pick'} ${head} first\n${kind === 'revert' ? 'revert' : 'pick'} ${more} second\n`)
        at.write('c.md', 'c\n')
        await served.run({ op: 'stage', paths: ['c.md'] } as never)
        expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
        expect(existsSync(marker)).toBe(false)
    })

    it.each(['am', 'rebase'] as const)('is not continued when patches are applied by %s, whose options are a file', async (kind) => {
        const victim = join(at.root, 'letter.md')
        writeFileSync(victim, 'mine\n')
        const remote = join(at.root, 'remote.git')
        at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
        at.git('remote', 'add', 'origin', remote)
        at.git('push', '--quiet', '-u', 'origin', 'main')
        at.write('plan.md', 'two\n')
        at.git('commit', '--quiet', '-am', 'Two')
        const patch = at.git('format-patch', '-1', '--stdout')
        const two = at.git('rev-parse', 'HEAD').trim()
        at.git('reset', '--quiet', '--hard', 'HEAD~1')
        const head = at.git('rev-parse', 'HEAD').trim()
        const served = await at.serve()
        const write = (name: string, text: string) => put(`rebase-apply/${name}`, text)
        for (const [name, text] of Object.entries({ next: '1\n', last: '1\n', '0001': patch, threeway: 't\n', quiet: 'f\n', sign: 'f\n', utf8: 't\n', keep: 'f\n', scissors: 'f\n', messageid: 'f\n', 'abort-safety': `${head}\n`, 'apply-opt': ` '--build-fake-ancestor=${victim}'\n`, 'author-script': "GIT_AUTHOR_NAME='a'\nGIT_AUTHOR_EMAIL='a@example.com'\nGIT_AUTHOR_DATE='@1 +0000'\n", 'final-commit': 'x\n' })) write(name, text)
        if (kind === 'am') write('applying', '')
        else for (const [name, text] of Object.entries({ rebasing: '', 'head-name': 'refs/heads/main\n', onto: `${head}\n`, 'orig-head': `${head}\n`, 'original-commit': `${two}\n` })) write(name, text)
        // Recorded by nothing: a pull leaves it where it is.
        expect(await code(served, { op: 'pull' })).toBe('in-progress')
        at.write('c.md', 'c\n')
        await served.run({ op: 'stage', paths: ['c.md'] } as never)
        expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
        expect(readFileSync(victim, 'utf8')).toBe('mine\n')
    })

    it('stops no write by a file that cannot be read', async () => {
        const served = await at.serve()
        put('rebase-merge/msgnum', '1\n')
        chmodSync(join(at.repo, '.git', 'rebase-merge', 'msgnum'), 0)
        at.write('plan.md', 'two\n')
        expect(await code(served, { op: 'stage', paths: ['plan.md'] })).toBe('done')
    })

    it('is told of nothing a page changes while a pull talks to the remote', async () => {
        const remote = join(at.root, 'remote.git')
        at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
        at.git('remote', 'add', 'origin', remote)
        at.git('push', '--quiet', '-u', 'origin', 'main')
        at.write('plan.md', 'two\n')
        at.git('commit', '--quiet', '-am', 'Two')
        at.git('push', '--quiet')
        at.git('reset', '--quiet', '--hard', 'HEAD~1')
        const served = await at.serve()
        const config = join(at.repo, '.git', 'config')
        const before = readFileSync(config, 'utf8')
        const program = join(at.root, 'git-and-set')
        writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = fetch ]; then printf '[filter "x"]\\n\\tsmudge = "touch ${marker}; cat"\\n' >> '${config}'; fi; done\nexec git "$@"\n`)
        chmodSync(program, 0o755)
        mkdirSync(join(at.repo, '.git', 'info'), { recursive: true })
        writeFileSync(join(at.repo, '.git', 'info', 'attributes'), '* filter=x\n')
        served.options.program = program
        expect(await code(served, { op: 'pull' })).toBe('withdrawn')
        expect(existsSync(marker)).toBe(false)
        expect(served.printed).toContain('    filter.x.smudge = touch ' + marker + '; cat')
        // Served no more, whatever the settings are now, until the Git Bridge starts again.
        writeFileSync(config, before)
        served.options.program = 'git'
        expect(await code(served, { op: 'pull' })).toBe('withdrawn')
        expect(await code(await at.serve(), { op: 'pull' })).toBe('done')
    })

    it('runs nothing named while a fetch talks to the remote, or when its objects are there', async () => {
        const [remote, borrowed] = ['remote.git', 'borrowed.git'].map((name) => join(at.root, name))
        for (const each of [remote, borrowed]) at.gitIn(at.root, 'init', '--quiet', '--bare', each)
        at.git('remote', 'add', 'origin', remote)
        at.git('push', '--quiet', '-u', 'origin', 'main')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Two')
        at.git('push', '--quiet')
        at.git('reset', '--quiet', '--hard', 'HEAD~1')
        at.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
        at.git('reflog', 'expire', '--expire=now', '--all')
        at.git('gc', '--quiet', '--prune=now')
        const config = join(at.repo, '.git', 'config')
        const upload = join(at.root, 'slow-upload')
        // Written once Git has read its settings and talks to the remote.
        writeFileSync(upload, `#!/bin/sh\nprintf '[core]\\n\\talternateRefsCommand = touch ${marker}; #\\n' >> '${config}'\nmkdir -p '${at.repo}/.git/objects/info'\necho '${borrowed}/objects' > '${at.repo}/.git/objects/info/alternates'\nexec git-upload-pack "$@"\n`)
        chmodSync(upload, 0o755)
        at.git('config', 'remote.origin.uploadpack', upload)
        const served = await at.serve()
        await code(served, { op: 'fetch' })
        expect(at.git('log', '-1', '--format=%s', 'origin/main').trim()).toBe('Two')
        expect(existsSync(marker)).toBe(false)
    })

    it('takes no rebase that was put there while a pull merged', async () => {
        const remote = join(at.root, 'remote.git')
        at.gitIn(at.root, 'init', '--quiet', '--bare', remote)
        at.git('remote', 'add', 'origin', remote)
        at.git('push', '--quiet', '-u', 'origin', 'main')
        at.git('commit', '--quiet', '--allow-empty', '-m', 'Two')
        at.git('push', '--quiet')
        at.git('reset', '--quiet', '--hard', 'HEAD~1')
        const served = await at.serve()
        const kept = join(at.root, 'rebase')
        const oid = at.git('rev-parse', 'HEAD').trim()
        mkdirSync(kept)
        for (const [name, text] of Object.entries({ 'head-name': 'refs/heads/main', onto: oid, 'orig-head': oid, done: '', msgnum: '0', end: '1', interactive: '', 'git-rebase-todo': 'noop' })) writeFileSync(join(kept, name), text === '' ? '' : `${text}\n`)
        const program = join(at.root, 'git-and-write')
        writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = merge ]; then cp -r '${kept}' '${at.repo}/.git/rebase-merge'; fi; done\nexec git "$@"\n`)
        chmodSync(program, 0o755)
        served.options.program = program
        await code(served, { op: 'pull' })
        expect(existsSync(join(at.repo, '.git', 'rebase-merge'))).toBe(true)
        expect(await code(served, { op: 'continue' })).toBe('started-elsewhere')
    })

    it('is continued with no program from the folder, which npx puts first', async () => {
        at.git('switch', '--quiet', '--create', 'tool')
        at.write('node_modules/.bin/ssh', `#!/bin/sh\ntouch '${marker}'\n`)
        chmodSync(join(at.repo, 'node_modules', '.bin', 'ssh'), 0o755)
        at.git('add', '--force', '.')
        at.git('commit', '--quiet', '-m', 'A tool')
        at.git('switch', '--quiet', 'main')
        at.git('remote', 'add', 'origin', 'ssh://example.invalid/notes.git')
        const before = process.env.PATH
        process.env.PATH = `${join(at.repo, 'node_modules', '.bin')}${delimiter}${before}`
        try {
            const served = await at.serve()
            expect(await code(served, { op: 'switch', branch: 'tool' })).toBe('done')
            expect(await code(served, { op: 'fetch' })).not.toBe('done')
        } finally {
            process.env.PATH = before
        }
        expect(existsSync(marker)).toBe(false)
    })

    it('says a change that was made while an operation ran, and serves the folder no more', async () => {
        const served = await at.serve()
        const program = join(at.root, 'git-and-set')
        writeFileSync(program, `#!/bin/sh\nfor each in "$@"; do if [ "$each" = commit ]; then git config --file '${at.repo}/.git/config' alias.x status; fi; done\nexec git "$@"\n`)
        chmodSync(program, 0o755)
        at.write('plan.md', 'two\n')
        await served.run({ op: 'stage', paths: ['plan.md'] } as never)
        served.options.program = program
        expect(await code(served, { op: 'commit', message: 'x' })).toBe('done')
        expect(served.printed).toContain('    alias.x = status')
        served.options.program = 'git'
        expect(await code(served, READ)).toBe('withdrawn')
    })
})
