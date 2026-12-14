/**
 * Running the installed `git`, the one program the [[Git Bridge]] starts (ADR 0201).
 *
 * Every command is an argv the Git Bridge built (argv.ts). Nothing goes through a shell and nothing
 * can ask a question of the terminal. No hook, external diff, textconv or fsmonitor program runs
 * because of a read. A filter the person approved with the repository's settings does: Git needs it
 * to compare a file (ADR 0202, decision 5).
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'

export interface GitContext {
    /** The program. `git` on the PATH. */
    program: string
    /** Where it runs: the top of the repository. */
    cwd: string
    /** The transports a fetch or a push may use, as `GIT_ALLOW_PROTOCOL` has them. */
    protocols: string
    /** An empty directory named as the hooks directory, or null where hooks may run. */
    noHooksDir: string | null
    /** The repository a command is for, whatever `.git` says by then. Null while it is looked for, and where hooks may run. */
    repository: { gitDir: string; commonDir: string; top: string } | null
    /** Hooks named in Git's settings, which have no directory to leave out. Each is turned off by name. */
    hooksTurnedOff: readonly string[]
    /** Settings given to the command in place of the repository's, as they were when checked (`pinnedPrograms`). */
    pinned?: ReadonlyArray<readonly [key: string, value: string]>
    /** Folders a page can write in, or can have Git write in. No program is looked for there. */
    roots: readonly string[]
    /** The commands running, so that stopping the Git Bridge stops them. */
    processes: GitProcesses
}

export interface GitCommand {
    args: readonly string[]
    stdin?: string
    timeoutMs?: number
    maxBytes?: number
    /** Its paths are patterns the Git Bridge wrote itself. A path a request named is always a path. */
    patterns?: boolean
}

export interface GitOutcome {
    code: number
    stdout: Buffer
    stderr: string
}

export class GitTimeout extends Error {}
export class GitMissing extends Error {}
export class GitFolderMissing extends Error {}
export class GitOutputTooLarge extends Error {}
/** It was ended by a signal, so it gave no answer. */
export class GitStopped extends Error {}

const READ_TIMEOUT_MS = 30_000
const MAX_BYTES = 24 * 1024 * 1024
/** How long the output of a command that has ended, or was ended, is waited for: a program it left running can hold the pipe open. */
const DRAIN_MS = 500
/** How long a command has to end tidily, its lock files removed, before it is killed. */
const STOP_MS = 3_000

/** End a command and what it started: git starts ssh, and ssh outlives it. */
function signal(child: ChildProcess, name: NodeJS.Signals): void {
    try {
        if (process.platform !== 'win32' && child.pid !== undefined) process.kill(-child.pid, name)
        else child.kill(name)
    } catch {
        // Already gone.
    }
}

export class GitProcesses {
    private readonly running = new Map<ChildProcess, Promise<void>>()
    private stopped = false

    /** Whether a command may start. */
    get open(): boolean {
        return !this.stopped
    }

    add(child: ChildProcess): void {
        const ended = new Promise<void>((resolve) => {
            child.once('exit', () => resolve())
            child.once('error', () => resolve())
        })
        this.running.set(child, ended)
        void ended.then(() => this.running.delete(child))
    }

    /** End what runs, and start nothing more. */
    async stop(): Promise<void> {
        this.stopped = true
        for (const child of this.running.keys()) signal(child, 'SIGTERM')
        const kill = setTimeout(() => {
            for (const child of this.running.keys()) signal(child, 'SIGKILL')
        }, STOP_MS)
        await Promise.all(this.running.values())
        clearTimeout(kill)
    }
}

/**
 * The options before every subcommand.
 *
 * `core.fsmonitor` names a program that even `git status` runs. `--literal-pathspecs` takes a
 * path as a path: without it `:(top)x` is a pattern. Submodules have a config of their own, which
 * the program settings check does not read, so no command goes into one. `log.follow` and the
 * log's encoding are a person's own settings, and would change the history the Client draws.
 */
export function safeOptions(noHooksDir: string | null): string[] {
    const settings = [
        'core.fsmonitor=false',
        'core.quotePath=false',
        'color.ui=false',
        'protocol.ext.allow=never',
        'submodule.recurse=false',
        'diff.ignoreSubmodules=all',
        'maintenance.auto=false',
        'gc.auto=0',
        // A fetch starts it once the objects are there, and reads it then.
        'core.alternateRefsCommand=',
        // The other backend keeps its options in files Git runs `git apply` with (rebase.ts).
        'rebase.backend=merge',
        'log.follow=false',
        'i18n.logOutputEncoding=UTF-8',
        ...(noHooksDir === null ? [] : [`core.hooksPath=${noHooksDir}`]),
    ]
    return ['--no-pager', '--literal-pathspecs', ...settings.flatMap((setting) => ['-c', setting])]
}

/**
 * Variables that point Git at another repository, index or program: the folder alone decides. Where
 * the person keeps their own settings (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`) is left as it is.
 */
const DROPPED = /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|CONFIG|CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)|EXTERNAL_DIFF|EXEC_PATH|TEMPLATE_DIR)$/

/** Where a path leads, as far as it is there. The rest is as it is written: it can be made later. */
function leadsTo(path: string): string {
    try {
        return realpathSync(path)
    } catch {
        const parent = dirname(path)
        return parent === path ? path : join(leadsTo(parent), basename(path))
    }
}

const isUnder = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep)

/**
 * The directories programs are looked for in. One that is not absolute is in whichever folder Git runs
 * in, and `npx` puts the `node_modules/.bin` of the folder it was started in first. The Client can have
 * Git put a program in either.
 */
export function programPath(path: string, roots: readonly string[]): string[] {
    const outside = (part: string) => [resolve(part), leadsTo(resolve(part))].every((each) => !roots.some((root) => isUnder(each, root)))
    return path.split(delimiter).filter((part) => isAbsolute(part) && outside(part))
}

/**
 * The installed Git, by its whole path. Windows looks for a bare name in the folder a program is
 * started in first, and that is the folder the Client can write.
 */
export function findGit(roots: readonly string[], path: string = process.env.PATH ?? ''): string | null {
    const name = process.platform === 'win32' ? 'git.exe' : 'git'
    const found = programPath(path, roots).map((part) => join(part, name))
    return found.find((each) => isProgram(each) && !roots.some((root) => isUnder(leadsTo(each), root))) ?? null
}

function isProgram(path: string): boolean {
    try {
        accessSync(path, constants.X_OK)
        return statSync(path).isFile()
    } catch {
        return false
    }
}

export function gitEnvironment(context: Pick<GitContext, 'protocols' | 'repository' | 'hooksTurnedOff' | 'pinned' | 'roots' | 'cwd'>, from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {}
    for (const [name, value] of Object.entries(from)) {
        if (DROPPED.test(name)) continue
        if (!/^path$/i.test(name) || value === undefined) env[name] = value
        else {
            const parts = programPath(value, [...context.roots, context.cwd])
            // An empty one means the folder Git runs in.
            if (parts.length > 0) env[name] = parts.join(delimiter)
        }
    }
    Object.assign(env, {
        // Git's messages are read to say what went wrong, so they are the English ones.
        LC_ALL: 'C.UTF-8',
        LANGUAGE: '',
        GIT_TERMINAL_PROMPT: '0',
        GIT_PAGER: 'cat',
        GIT_EDITOR: 'true',
        GIT_SEQUENCE_EDITOR: 'true',
        GIT_OPTIONAL_LOCKS: '0',
        // Windows: and a program Git starts by name is not looked for there either.
        NoDefaultCurrentDirectoryInExePath: '1',
        GIT_ALLOW_PROTOCOL: context.protocols,
    })
    // As variables and not as `-c` options: a hook's name may hold an equals sign, and a value anything.
    const given: Array<readonly [string, string]> = [...context.hooksTurnedOff.map((name) => [`hook.${name}.enabled`, 'false'] as const), ...(context.pinned ?? [])]
    env.GIT_CONFIG_COUNT = String(given.length)
    given.forEach(([key, value], at) => {
        env[`GIT_CONFIG_KEY_${at}`] = key
        env[`GIT_CONFIG_VALUE_${at}`] = value
    })
    if (context.repository) Object.assign(env, { GIT_DIR: context.repository.gitDir, GIT_COMMON_DIR: context.repository.commonDir, GIT_WORK_TREE: context.repository.top })
    return env
}

export function runGit(context: GitContext, command: GitCommand): Promise<GitOutcome> {
    if (!context.processes.open) return Promise.reject(new GitStopped('the Git Bridge is stopping'))
    return new Promise((resolve, reject) => {
        const name = `git ${command.args[0]}`
        const child = spawn(context.program, [...safeOptions(context.noHooksDir), ...(command.patterns ? ['--no-literal-pathspecs'] : []), ...command.args], {
            cwd: context.cwd,
            env: gitEnvironment(context),
            shell: false,
            windowsHide: true,
            // A session of its own has no terminal, so ssh cannot wait there for a passphrase, and
            // a timeout ends the whole group.
            detached: process.platform !== 'win32',
            stdio: ['pipe', 'pipe', 'pipe'],
        })
        context.processes.add(child)
        const chunks: Buffer[] = []
        let size = 0
        let stderr = ''
        let failure: Error | null = null
        let ended: number | null | undefined
        let draining: NodeJS.Timeout | undefined

        const settle = () => {
            clearTimeout(timer)
            clearTimeout(draining)
            child.stdout.destroy()
            child.stderr.destroy()
            if (failure) reject(failure)
            // Ended by a signal, it answered nothing: "no" would be a guess.
            else if (typeof ended !== 'number') reject(new GitStopped(`${name} was stopped`))
            else resolve({ code: ended, stdout: Buffer.concat(chunks), stderr })
        }
        const drain = () => {
            draining ??= setTimeout(settle, DRAIN_MS)
        }
        const end = (error: Error) => {
            failure ??= error
            signal(child, 'SIGKILL')
            drain()
        }
        const timer = setTimeout(() => end(new GitTimeout(`${name} took too long`)), command.timeoutMs ?? READ_TIMEOUT_MS)
        child.stdout.on('data', (chunk: Buffer) => {
            size += chunk.length
            if (size > (command.maxBytes ?? MAX_BYTES)) end(new GitOutputTooLarge(`${name} wrote too much`))
            else chunks.push(chunk)
        })
        child.stderr.on('data', (chunk: Buffer) => {
            if (stderr.length < 64_000) stderr += chunk.toString('utf8')
        })
        child.on('error', (error: NodeJS.ErrnoException) => {
            clearTimeout(timer)
            clearTimeout(draining)
            if (error.code !== 'ENOENT') return reject(error)
            // Node says ENOENT of a directory that is gone as well as of a program.
            reject(existsSync(context.cwd) ? new GitMissing('git was not found') : new GitFolderMissing(`${context.cwd} is not there`))
        })
        child.on('exit', (code) => {
            ended = code
            clearTimeout(timer)
            drain()
        })
        child.on('close', settle)
        // A command that does not read its input closes it, which is not a failure of ours.
        child.stdin.on('error', () => {})
        child.stdin.end(command.stdin ?? '')
    })
}
