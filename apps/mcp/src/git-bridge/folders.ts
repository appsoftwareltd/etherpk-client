/**
 * The folders the person named when they started the [[Git Bridge]]: the only ones it serves
 * (ADR 0202, decision 2). The Client reaches one by its id and is told its name and its probe,
 * never its path.
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

import { type FolderProbe, type ServedFolder, probeFolder, sameProbe } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { homePath } from '../home-path'
import { OperationError } from './errors'
import { type GitContext, type GitProcesses, runGit } from './run-git'

export interface Folder {
    id: string
    name: string
    /** The folder's real path. */
    path: string
    /** The paths the person typed for it, made whole. A part of one can be a symbolic link. */
    typed: string[]
    /** Where the terminal lists it, from 1. */
    number: number
    /** Whether the person turned hooks on for it. */
    hooks: boolean
    /** Whether the person gave it the whole of the repository it is inside (ADR 0241). */
    wholeRepository: boolean
}

/**
 * The repository a folder is in, as it was found from the folder. Its top alone does not say which
 * repository it is: the same files can be given another `.git`.
 */
export interface Repository {
    top: string
    /** The folder's path inside it: empty at its top, else ending with `/`. */
    prefix: string
    /** Where this working tree's state is, and where the repository's is: the same place but in a linked worktree. */
    gitDir: string
    commonDir: string
}

export interface GitOptions {
    program: string
    protocols: string
    noHooksDir: string
    roots: readonly string[]
    processes: GitProcesses
}

/**
 * Read the folders named on the command line. Throws with the sentence the terminal shows. `home`
 * is where a path that starts with `~` is read from: the home folder of whoever runs this.
 */
export async function readFolders(paths: readonly string[], options: { hooks?: readonly string[]; whole?: readonly string[]; home?: string } = {}): Promise<Folder[]> {
    const typed = new Map<string, Set<string>>()
    const real = async (asTyped: string) => {
        const path = homePath(asTyped, options.home)
        const info = await stat(path).catch(() => null)
        if (!info?.isDirectory()) throw new Error(`${path} is not a folder on this device.`)
        const found = await realpath(path)
        typed.set(found, (typed.get(found) ?? new Set()).add(resolve(path)))
        return found
    }
    const withHooks = new Set(await Promise.all((options.hooks ?? []).map(real)))
    const whole = new Set(await Promise.all((options.whole ?? []).map(real)))
    const all = new Set([...(await Promise.all(paths.map(real))), ...withHooks, ...whole])
    return [...all].map((path, at) => ({
        id: createHash('sha256').update(path).digest('hex').slice(0, 16),
        name: basename(path),
        path,
        typed: [...typed.get(path)!],
        number: at + 1,
        hooks: withHooks.has(path),
        wholeRepository: whole.has(path),
    }))
}

/**
 * The folders, the paths typed for them and the repositories around them. Found without Git, because
 * it is what says which Git is run.
 */
export function rootsOf(folders: readonly Folder[]): string[] {
    const around = (path: string): string[] => {
        const parent = dirname(path)
        return [...(existsSync(join(path, '.git')) ? [path] : []), ...(parent === path ? [] : around(parent))]
    }
    return [...new Set(folders.flatMap((folder) => [folder.path, ...folder.typed, ...around(folder.path)]))]
}

/** What a command of the folder runs with. Without a repository it runs in the folder, to look for one. */
export function contextOf(folder: Folder, repository: Repository | null, options: GitOptions, hooksTurnedOff: readonly string[] = [], pinned: ReadonlyArray<readonly [string, string]> = []): GitContext {
    return {
        program: options.program,
        protocols: options.protocols,
        processes: options.processes,
        roots: options.roots,
        cwd: repository?.top ?? folder.path,
        noHooksDir: folder.hooks ? null : options.noHooksDir,
        // A hook inherits what names the repository, and one that runs git in another folder must not
        // be sent back here. Hooks on is already the run of the folder's programs.
        repository: folder.hooks ? null : repository,
        hooksTurnedOff: folder.hooks ? [] : hooksTurnedOff,
        pinned,
    }
}

const WHERE = ['--show-toplevel', '--show-prefix', '--absolute-git-dir', '--git-common-dir']

/** What Git says of a directory, or null where it finds no repository there or above it. */
export async function discover(context: GitContext): Promise<Repository | null> {
    const { code, stdout, stderr } = await runGit(context, { args: ['rev-parse', ...WHERE] })
    // A `.git` that names a place with nothing in it is refused with the first words too, and is no
    // reason to make a repository there.
    if (code !== 0 && /not a git repository \(or any/i.test(stderr)) return null
    if (code !== 0) throw new OperationError('failed', stderr.trim())
    const [top, prefix, gitDir, commonDir, ...rest] = stdout.toString('utf8').split(/\r?\n/)
    // A name with a line break in it cannot be told from the next line, and a limit read wrong is no limit.
    if (!top || !gitDir || !commonDir || (prefix !== '' && !prefix.endsWith('/')) || rest.length !== 1 || rest[0] !== '') {
        throw new OperationError('failed', 'The path of this repository holds a line break, which the Git Bridge does not read.')
    }
    return { top, prefix, gitDir, commonDir: resolve(context.cwd, commonDir) }
}

export async function isSameDirectory(a: string, b: string): Promise<boolean> {
    const [one, other] = await Promise.all([a, b].map((path) => stat(path, { bigint: true }).catch(() => null)))
    return one !== null && other !== null && one.ino === other.ino && one.dev === other.dev
}

/**
 * The repository the folder is in, or null. Asked each time: a person can run `git init` while the
 * Git Bridge runs.
 *
 * `core.worktree` says where a repository's files are, and the folder's own `.git` can hold one. So
 * the files it names must be the folder's, and the place they start must lead back to the same `.git`.
 */
export async function repositoryOf(folder: Folder, options: GitOptions): Promise<Repository | null> {
    const context = contextOf(folder, null, options)
    const found = await discover(context)
    if (found === null) return null
    if (!(await isSameDirectory(join(found.top, found.prefix), folder.path))) throw new OperationError('other-repository')
    if (found.prefix !== '') {
        const fromTop = await discover({ ...context, cwd: found.top })
        if (fromTop?.gitDir !== found.gitDir) throw new OperationError('other-repository')
    }
    return found
}

/** What a browser can see of a folder. Symbolic links are left out: a browser's directory handle does not list them. */
async function probeOf(folder: Folder): Promise<FolderProbe> {
    return probeFolder({
        async entries() {
            const out: Array<{ name: string; kind: 'file' | 'directory'; size: number }> = []
            for (const entry of await readdir(folder.path, { withFileTypes: true })) {
                if (entry.isDirectory()) out.push({ name: entry.name, kind: 'directory', size: 0 })
                else if (entry.isFile()) out.push({ name: entry.name, kind: 'file', size: (await stat(join(folder.path, entry.name)).catch(() => ({ size: Infinity }))).size })
            }
            return out
        },
        read: (name) => readFile(join(folder.path, name)),
    })
}

/**
 * What the Client is told of the folders. A folder that cannot be read is left out, so that it does
 * not cost a person the others, and `onLeftOut` says so in the terminal.
 */
export async function serveFolders(folders: readonly Folder[], onLeftOut: (folder: Folder, why: Error) => void): Promise<ServedFolder[]> {
    const probes = await Promise.all(folders.map((folder) => probeOf(folder).catch((error: Error) => (onLeftOut(folder, error), null))))
    const readable = folders.flatMap((folder, at) => (probes[at] === null ? [] : [{ folder, probe: probes[at] }]))
    return readable.map(({ folder, probe }) => ({
        id: folder.id,
        name: folder.name,
        hooks: folder.hooks,
        number: folder.number,
        probe,
        // A folder is told from its twin by the folder it is in, and nothing more of its path is sent.
        parent: readable.some((other) => other.folder !== folder && sameProbe(other.probe, probe)) ? basename(dirname(folder.path)) : null,
    }))
}
