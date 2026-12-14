/**
 * Repositories inside the one the [[Git Bridge]] works in.
 *
 * Git goes into one to ask whether it changed, whatever it is told of submodules: `git add` always
 * does, and `.gitmodules` has the last word for the others. There it uses that repository's own
 * settings, which the approval does not cover, and a page can write a repository of its own in the
 * folder. So before a write each must be one whose settings can run nothing, kept where a submodule
 * or a repository of the folder is kept.
 */
import { lstat } from 'node:fs/promises'
import { join, sep } from 'node:path'

import { OperationError } from './errors'
import { type Repository, discover, isSameDirectory } from './folders'
import { ownSettings, readSettings } from './guard'
import { type GitContext, runGit } from './run-git'

/** An index of 200,000 long paths is about this long. */
const INDEX_BYTES = 128 * 1024 * 1024
/** Deeper than anyone keeps one repository in another. */
const MAX_DEPTH = 8

/** Settings a submodule commonly has. `git status`, which is all Git runs there, takes no program from one, and no other file of settings. */
const HARMLESS = [
    /^core\.(repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol|safecrlf|worktree|abbrev|sparsecheckout|sparsecheckoutcone|untrackedcache|splitindex|quotepath|longpaths|preloadindex)$/,
    /^extensions\.(objectformat|refstorage)$/,
    /^remote\..+\.(url|pushurl|fetch|tagopt|prune)$/,
    /^branch\./,
    /^submodule\./,
    /^user\./,
    /^(pull|push|fetch)\.(rebase|ff|default|prune|autosetupremote)$/,
    /^(commit|tag)\.gpgsign$/,
    /^merge\.(conflictstyle|ff)$/,
    /^lfs\.repositoryformatversion$/,
    /^(maintenance|gui|gitk|color|gc|pack|index)\./,
]

async function gitlinks(context: GitContext): Promise<string[]> {
    const { code, stdout, stderr } = await runGit(context, { args: ['ls-files', '--stage', '-z'], maxBytes: INDEX_BYTES })
    if (code !== 0) throw new OperationError('failed', stderr.trim())
    const found: string[] = []
    for (const record of stdout.toString('utf8').split('\0')) if (record.startsWith('160000 ')) found.push(record.slice(record.indexOf('\t') + 1))
    return found
}

const kindOf = (path: string): Promise<'directory' | 'other' | null> =>
    lstat(path).then(
        (info) => (info.isDirectory() ? 'directory' : 'other'),
        () => null,
    )

/** Where the state of a repository inside this one is: its own `.git`, or the place submodules are kept in. */
const isKeptHere = (nested: Repository, top: string, outer: Repository): boolean => nested.gitDir === join(top, '.git') || [outer.commonDir, outer.gitDir].some((dir) => nested.gitDir.startsWith(join(dir, 'modules') + sep))

async function checkOne(context: GitContext, outer: Repository, path: string, depth: number): Promise<void> {
    const top = join(outer.top, path)
    // Not checked out: there is nothing for Git to go into.
    if ((await kindOf(join(top, '.git'))) === null) return
    const refuse = () => new OperationError('nested-repository', '', [path])
    if (depth > MAX_DEPTH) throw refuse()
    const inside: GitContext = { ...context, cwd: top, repository: null }
    const nested = await discover(inside).catch(() => null)
    if (nested === null || !(await isSameDirectory(nested.top, top)) || nested.gitDir !== nested.commonDir || !isKeptHere(nested, top, outer)) throw refuse()
    const settings = ownSettings(await readSettings(inside))
    // Hooks are looked for in the empty directory there too, where they are off.
    const harmless = ({ key }: { key: string }) => HARMLESS.some((pattern) => pattern.test(key)) || (key === 'core.hookspath' && context.noHooksDir !== null)
    if (!settings.every(harmless)) throw refuse()
    for (const each of await gitlinks(inside)) await checkOne(inside, nested, each, depth + 1)
}

/** Refuses when Git could be sent into a repository whose settings were not looked at. */
export async function checkNested(context: GitContext, repository: Repository): Promise<void> {
    for (const path of await gitlinks(context)) await checkOne(context, repository, path, 1)
}

/**
 * Refuses a path that would put another repository in the index: staged, it is there as the commit
 * it is at, which says what another repository holds. The Client lists files, and names a directory
 * only where a file was.
 */
export async function checkStaged(context: GitContext, repository: Repository, paths: readonly string[]): Promise<void> {
    const looked = new Map<string, boolean>()
    const isNested = async (dir: string): Promise<boolean> => {
        if (!looked.has(dir)) looked.set(dir, (await kindOf(join(repository.top, dir, '.git'))) !== null)
        return looked.get(dir)!
    }
    for (const path of paths) {
        const parts = path.split('/')
        // Git says nothing of a file it finds in another repository, and stages nothing.
        for (let depth = 1; depth < parts.length; depth++) {
            const dir = parts.slice(0, depth).join('/')
            if (await isNested(dir)) throw new OperationError('nested-repository', '', [dir])
        }
        if ((await kindOf(join(repository.top, path))) !== 'directory') continue
        const { code, stdout, stderr } = await runGit(context, { args: ['ls-files', '--others', '--exclude-standard', '-z', '--', path] })
        if (code !== 0) throw new OperationError('failed', stderr.trim())
        // Git lists a repository as a directory, and everything else as files.
        const inside = stdout.toString('utf8').split('\0').find((name) => name.endsWith('/'))
        if (inside !== undefined || (await isNested(path))) throw new OperationError('nested-repository', '', [inside?.slice(0, -1) ?? path])
    }
}
