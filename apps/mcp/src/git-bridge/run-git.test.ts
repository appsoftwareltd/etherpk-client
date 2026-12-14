import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { type GitContext, GitFolderMissing, GitMissing, GitOutputTooLarge, GitProcesses, GitStopped, GitTimeout, findGit, gitEnvironment, runGit, safeOptions } from './run-git'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'git-bridge-run-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A program in Git's place, which is told what it was started with. */
function context(script: string, more: Partial<GitContext> = {}): GitContext {
    const program = join(dir, 'program')
    writeFileSync(program, `#!/bin/sh\n${script}\n`)
    chmodSync(program, 0o755)
    return { program, cwd: dir, protocols: 'https:ssh', noHooksDir: '/empty', repository: null, hooksTurnedOff: [], roots: [], processes: new GitProcesses(), ...more }
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('the options of every command', () => {
    it('leave out what a repository could have run, or could widen', () => {
        const options = safeOptions('/empty')
        for (const setting of ['core.fsmonitor=false', 'protocol.ext.allow=never', 'submodule.recurse=false', 'diff.ignoreSubmodules=all', 'maintenance.auto=false', 'gc.auto=0', 'core.hooksPath=/empty']) {
            expect(options[options.indexOf(setting) - 1], setting).toBe('-c')
        }
        expect(options).toContain('--literal-pathspecs')
        expect(options).toContain('--no-pager')
        expect(safeOptions(null).join(' ')).not.toContain('core.hooksPath')
    })
})

describe('the environment of every command', () => {
    const none = { protocols: 'https:ssh', repository: null, hooksTurnedOff: [], roots: [], cwd: '/notes' }

    it('names no other repository, index, config or program', () => {
        const from = { PATH: '/bin', HOME: '/home/sam', GIT_CONFIG_GLOBAL: '/home/sam/own', GIT_SSH_COMMAND: 'ssh -v' }
        const pointed = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_PREFIX', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0', 'GIT_EXTERNAL_DIFF', 'GIT_EXEC_PATH', 'GIT_TEMPLATE_DIR']
        const env = gitEnvironment(none, { ...from, GIT_CONFIG_COUNT: '1', ...Object.fromEntries(pointed.map((name) => [name, 'x'])) })
        for (const name of pointed) expect(env[name], name).toBeUndefined()
        expect(env).toMatchObject({ ...from, GIT_CONFIG_COUNT: '0' })
    })

    it('asks nothing, opens no editor, speaks English and uses the allowed transports', () => {
        expect(gitEnvironment(none, { LC_ALL: 'de_DE.UTF-8', LANGUAGE: 'de', GIT_EDITOR: 'vi', GIT_ALLOW_PROTOCOL: 'ext' })).toMatchObject({
            LC_ALL: 'C.UTF-8',
            LANGUAGE: '',
            GIT_TERMINAL_PROMPT: '0',
            GIT_PAGER: 'cat',
            GIT_EDITOR: 'true',
            GIT_SEQUENCE_EDITOR: 'true',
            GIT_OPTIONAL_LOCKS: '0',
            GIT_ALLOW_PROTOCOL: 'https:ssh',
        })
    })

    it('looks for programs in whole paths alone, so never in the folder', () => {
        const at = (path: string, roots: string[] = []) => gitEnvironment({ ...none, roots }, { PATH: path }).PATH
        expect(at(['/bin', '.', '', 'node_modules/.bin', '/usr/bin'].join(delimiter))).toBe(['/bin', '/usr/bin'].join(delimiter))
        // `npx` puts these first, whether they are there yet or not.
        expect(at(['/notes/node_modules/.bin', '/a/b', '/a/b/../b/bin', '/a/bc', '/usr/bin'].join(delimiter), ['/a/b'])).toBe(['/a/bc', '/usr/bin'].join(delimiter))
        expect(gitEnvironment(none, { PATH: '.' })).not.toHaveProperty('PATH')
        mkdirSync(join(dir, 'served'))
        symlinkSync(join(dir, 'served'), join(dir, 'link'))
        expect(at([join(dir, 'link', 'bin'), join(dir, 'other')].join(delimiter), [join(dir, 'served')])).toBe(join(dir, 'other'))
        // A link in the folder can be put in another's place.
        symlinkSync('/usr/bin', join(dir, 'served', 'bin'))
        expect(at([join(dir, 'served', 'bin'), '/usr/bin'].join(delimiter), [join(dir, 'served')])).toBe('/usr/bin')
        expect(gitEnvironment(none, {}).NoDefaultCurrentDirectoryInExePath).toBe('1')
    })

    it('names the repository that was looked at, and turns the named hooks off', () => {
        expect(gitEnvironment({ ...none, repository: { gitDir: '/n/.git/worktrees/a', commonDir: '/n/.git', top: '/a' }, hooksTurnedOff: ['lint', 'a=b'] }, {})).toMatchObject({
            GIT_DIR: '/n/.git/worktrees/a',
            GIT_COMMON_DIR: '/n/.git',
            GIT_WORK_TREE: '/a',
            GIT_CONFIG_COUNT: '2',
            GIT_CONFIG_KEY_0: 'hook.lint.enabled',
            GIT_CONFIG_VALUE_0: 'false',
            GIT_CONFIG_KEY_1: 'hook.a=b.enabled',
            GIT_CONFIG_VALUE_1: 'false',
        })
    })

    it('holds the program settings it is given, after the hooks it turns off', () => {
        expect(gitEnvironment({ ...none, hooksTurnedOff: ['lint'], pinned: [['credential.helper', ''], ['gpg.program', 'gpg']] }, {})).toMatchObject({
            GIT_CONFIG_COUNT: '3',
            GIT_CONFIG_KEY_0: 'hook.lint.enabled',
            GIT_CONFIG_KEY_1: 'credential.helper',
            GIT_CONFIG_VALUE_1: '',
            GIT_CONFIG_KEY_2: 'gpg.program',
            GIT_CONFIG_VALUE_2: 'gpg',
        })
    })
})

describe.skipIf(process.platform === 'win32')('the installed Git', () => {
    it('is the first program of that name on the path, by its whole path', () => {
        const [first, second] = ['first', 'second'].map((name) => join(dir, name))
        for (const each of [first, second]) mkdirSync(each)
        writeFileSync(join(first, 'git'), '')
        writeFileSync(join(second, 'git'), '')
        chmodSync(join(second, 'git'), 0o755)
        mkdirSync(join(dir, 'third', 'git'), { recursive: true })
        const path = [join(dir, 'third'), first, '.', second].join(delimiter)
        expect(findGit([], path)).toBe(join(second, 'git'))
        expect(findGit([], first)).toBeNull()
        expect(findGit([], '')).toBeNull()
        // And never one in a folder the Client can have Git write in, or one that leads there.
        expect(findGit([second], path)).toBeNull()
        mkdirSync(join(dir, 'fourth'))
        symlinkSync(join(second, 'git'), join(dir, 'fourth', 'git'))
        expect(findGit([second], join(dir, 'fourth'))).toBeNull()
        expect(findGit([], join(dir, 'fourth'))).toBe(join(dir, 'fourth', 'git'))
        const before = process.cwd()
        try {
            process.chdir(second)
            expect(findGit([], ['.', ''].join(delimiter))).toBeNull()
        } finally {
            process.chdir(before)
        }
    })
})

// The stand-in for Git is a shell script.
describe.skipIf(process.platform === 'win32')('a command', () => {
    it('is given its arguments whole, its input and no shell', async () => {
        const answer = await runGit(context('for each in "$@"; do echo "[$each]"; done; cat'), { args: ['add', 'a b', '$(touch x)', '-y'], stdin: 'in' })
        expect(answer.stdout.toString()).toMatch(/\[add\]\n\[a b\]\n\[\$\(touch x\)\]\n\[-y\]\nin$/)
    })

    it('answers with its code and what it wrote', async () => {
        const answer = await runGit(context('echo out; echo err >&2; exit 3'), { args: ['x'] })
        expect([answer.code, answer.stdout.toString(), answer.stderr]).toEqual([3, 'out\n', 'err\n'])
    })

    it('is ended when it takes too long, and what it started with it', async () => {
        const marker = join(dir, 'went-on')
        const started = Date.now()
        await expect(runGit(context(`(sleep 2; touch '${marker}') & sleep 30`), { args: ['fetch'], timeoutMs: 200 })).rejects.toBeInstanceOf(GitTimeout)
        expect(Date.now() - started).toBeLessThan(1_800)
        await wait(2_200)
        expect(existsSync(marker)).toBe(false)
    })

    it('is not waited for when it ended and a program it left holds its output', async () => {
        const started = Date.now()
        const answer = await runGit(context('echo done; setsid sleep 8 & exit 0'), { args: ['push'], timeoutMs: 5_000 })
        expect([answer.code, answer.stdout.toString()]).toEqual([0, 'done\n'])
        expect(Date.now() - started).toBeLessThan(3_000)
    })

    it('is not waited for past its time, when what it started cannot be ended', async () => {
        const started = Date.now()
        await expect(runGit(context('setsid sleep 8 & sleep 8'), { args: ['push'], timeoutMs: 200 })).rejects.toBeInstanceOf(GitTimeout)
        expect(Date.now() - started).toBeLessThan(3_000)
    })

    it('is ended when it writes too much', async () => {
        await expect(runGit(context('yes x'), { args: ['cat-file'], maxBytes: 1_000 })).rejects.toBeInstanceOf(GitOutputTooLarge)
        expect((await runGit(context('printf 1234'), { args: ['cat-file'], maxBytes: 4 })).stdout.toString()).toBe('1234')
    })

    it('has given no answer when a signal ended it', async () => {
        await expect(runGit(context('kill -TERM $$'), { args: ['rev-parse'] })).rejects.toBeInstanceOf(GitStopped)
    })

    it('says whether the program or the folder is not there', async () => {
        await expect(runGit({ ...context(''), program: join(dir, 'nothing') }, { args: ['x'] })).rejects.toBeInstanceOf(GitMissing)
        await expect(runGit({ ...context(''), cwd: join(dir, 'nowhere') }, { args: ['x'] })).rejects.toBeInstanceOf(GitFolderMissing)
    })

    it('has no terminal to ask on', async () => {
        const answer = await runGit(context('ps -o tty= -p $$ | tr -d " "; ps -o sid= -p $$ | tr -d " "; echo $$'), { args: ['x'] })
        const [tty, session, pid] = answer.stdout.toString().split('\n')
        expect(tty).toBe('?')
        expect(session).toBe(pid)
    })

    it('ends with the Git Bridge, and none starts after', async () => {
        const marker = join(dir, 'went-on')
        const at = context(`(sleep 1; touch '${marker}') & wait`)
        const running = runGit(at, { args: ['push'] })
        const failed = expect(running).rejects.toBeInstanceOf(GitStopped)
        await wait(200)
        await at.processes.stop()
        await failed
        await expect(runGit(at, { args: ['status'] })).rejects.toBeInstanceOf(GitStopped)
        await wait(1_200)
        expect(existsSync(marker)).toBe(false)
    })

    it('is killed when it will not end', async () => {
        const at = context(`trap '' TERM; while :; do sleep 0.1; done`)
        const failed = expect(runGit(at, { args: ['push'] })).rejects.toBeInstanceOf(GitStopped)
        await wait(200)
        await at.processes.stop()
        await failed
    }, 10_000)
})
