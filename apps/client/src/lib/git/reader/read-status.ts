/**
 * The status of a repository, read in the browser: the last commit's tree, the index and the folder
 * compared as `git status` compares them, without running Git.
 *
 * modified.ts says whether a tracked file differs from the index.
 */
import type { GitChange, GitChangeKind } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { ReaderError } from '../source'
import { type IgnoreRules, createIgnoreRules } from './ignore-rules'
import { type IndexEntry, isRegular, isSubmodule } from './index-file'
import { createComparer } from './modified'
import { type RepoEntry, type RepoFiles, isPermissionLost } from './repo-files'

/** How many entries of the folder one status looks at. */
const MAX_ENTRIES = 200_000
/** Files read at once: a directory handle answers each from the browser's own process. */
const AT_ONCE = 32

export interface HeadFile {
    oid: string
    mode: number
}

export interface WorkingTree {
    changes: GitChange[]
    ignored: string[]
    nested: string[]
    /** A folder could not be listed, so what changed in it is not known. */
    partial: boolean
}

type Staged = { kind: GitChangeKind; from: string | null }

/** The files of the last commit the index no longer has, by their content, so a rename can find where it came from. */
function removedFiles(head: ReadonlyMap<string, HeadFile>, index: ReadonlyMap<string, IndexEntry>, conflicted: ReadonlySet<string>): Map<string, string[]> {
    const gone = new Map<string, string[]>()
    for (const [path, file] of head) if (!index.has(path) && !conflicted.has(path)) gone.set(file.oid, [...(gone.get(file.oid) ?? []), path])
    return gone
}

/** What was staged of one file, or null: it is as the last commit has it. */
function stagedChange(entry: IndexEntry, before: HeadFile | undefined, gone: Map<string, string[]>): Staged | null {
    if (before !== undefined) return before.oid === entry.oid && before.mode === entry.mode ? null : { kind: 'modified', from: null }
    const from = gone.get(entry.oid)?.shift() ?? null
    return { kind: from === null ? 'added' : 'renamed', from }
}

/** What was staged: the index against the last commit. A rename is seen when the content is the same. */
export function stagedChanges(head: ReadonlyMap<string, HeadFile>, index: ReadonlyMap<string, IndexEntry>, conflicted: ReadonlySet<string>): Map<string, Staged> {
    const out = new Map<string, Staged>()
    const gone = removedFiles(head, index, conflicted)
    for (const paths of gone.values()) for (const path of paths) out.set(path, { kind: 'deleted', from: null })
    for (const [path, entry] of index) {
        const staged = entry.intentToAdd ? null : stagedChange(entry, head.get(path), gone)
        if (staged === null) continue
        out.set(path, staged)
        // A rename takes the place of the removal it came from.
        if (staged.from !== null) out.delete(staged.from)
    }
    return out
}

/** Run `work` over `items`, a few at a time. */
async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
    let next = 0
    await Promise.all(
        Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
            while (next < items.length) await work(items[next++])
        }),
    )
}

interface Walk {
    present: Set<string>
    untracked: string[]
    ignored: string[]
    nested: string[]
    /** Folders that could not be listed. */
    unlisted: Set<string>
}

/** Every folder above a tracked file: one Git follows into, ignored or not. */
function trackedFolders(paths: Iterable<string>): Set<string> {
    const out = new Set<string>()
    for (const path of paths) for (let at = path.lastIndexOf('/'); at > 0 && !out.has(path.slice(0, at)); at = path.lastIndexOf('/', at - 1)) out.add(path.slice(0, at))
    return out
}

/** For a read that failed: nothing, so the others go on. With the permission gone every read fails, and that is the answer. */
const unlessPermissionLost = (error: unknown): null => {
    if (isPermissionLost(error)) throw error
    return null
}

const joined = (folder: string, name: string) => (folder === '' ? name : `${folder}/${name}`)

/** Whether a folder's `.git` is a repository, as Git tells: a directory with its three parts, or a file that names one. */
async function isRepository(files: RepoFiles, folder: string, entry: RepoEntry): Promise<boolean> {
    const at = joined(folder, entry.name)
    if (entry.kind === 'file') return new TextDecoder().decode((await files.read(at)) ?? new Uint8Array()).startsWith('gitdir: ')
    const parts = await Promise.all(['HEAD', 'objects', 'refs'].map((name) => files.kind(`${at}/${name}`)))
    return parts.join() === 'file,directory,directory'
}

async function walkFolder(files: RepoFiles, rules: IgnoreRules, tracked: ReadonlyMap<string, number>): Promise<Walk> {
    const walk: Walk = { present: new Set(), untracked: [], ignored: [], nested: [], unlisted: new Set() }
    const followed = trackedFolders(tracked.keys())
    let seen = 0

    function noteFile(path: string, left: boolean): void {
        if (tracked.has(path)) walk.present.add(path)
        else if (left) walk.ignored.push(path)
        else walk.untracked.push(path)
    }

    /** Whether to go into a folder: one left out is noted, unless Git has a file in it. A submodule is neither. */
    function follows(path: string, left: boolean): boolean {
        if (isSubmodule(tracked.get(path) ?? 0)) return false
        if (!left || followed.has(path)) return true
        walk.ignored.push(`${path}/`)
        return false
    }

    /** Git's own directory is not the person's. A browser's swap file comes and goes while it writes, unless Git has it. */
    const isOverlooked = (path: string, name: string) => name === '.git' || (name.endsWith('.crswap') && !tracked.has(path) && !followed.has(path))

    async function isNested(folder: string, entries: readonly RepoEntry[]): Promise<boolean> {
        const own = folder === '' || followed.has(folder) ? undefined : entries.find((entry) => entry.name === '.git')
        return own !== undefined && isRepository(files, folder, own)
    }

    async function readRules(folder: string, entries: readonly RepoEntry[]): Promise<void> {
        if (!entries.some((entry) => entry.name === '.gitignore' && entry.kind === 'file')) return
        // One that cannot be read has no rules, as with Git.
        const text = await files.read(joined(folder, '.gitignore')).catch(unlessPermissionLost)
        if (text !== null) rules.add(folder, new TextDecoder().decode(text))
    }

    /** A folder's entries. One that cannot be listed is left out and noted, as Git leaves it out with a warning. */
    async function entriesOf(folder: string): Promise<RepoEntry[] | null> {
        // Nothing is known of a repository whose top cannot be listed.
        if (folder === '') return files.list(folder)
        return files.list(folder).catch((error: unknown) => {
            walk.unlisted.add(folder)
            return unlessPermissionLost(error)
        })
    }

    async function visit(folder: string, isIgnored: boolean): Promise<void> {
        const entries = await entriesOf(folder)
        if (entries === null) return
        seen += entries.length
        if (seen > MAX_ENTRIES) throw new ReaderError('too-large')
        if (await isNested(folder, entries)) {
            walk.nested.push(folder)
            return
        }
        await readRules(folder, entries)
        const below: Array<[string, boolean]> = []
        for (const entry of entries) {
            const path = joined(folder, entry.name)
            if (isOverlooked(path, entry.name)) continue
            const left = isIgnored || rules.ignores(path, entry.kind === 'directory')
            if (entry.kind === 'file') noteFile(path, left)
            else if (follows(path, left)) below.push([path, left])
        }
        await inParallel(below, ([path, left]) => visit(path, left))
    }

    await visit('', false)
    return walk
}

/** Whether a path is in one of the folders. */
function isUnder(path: string, folders: ReadonlySet<string>): boolean {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) if (folders.has(path.slice(0, at))) return true
    return false
}

/** The entries less each path that is a submodule on one of the sides: what is staged of one is not shown, as the Git Bridge shows none. */
function withoutSubmodules<T>(entries: ReadonlyMap<string, T>, ...sides: ReadonlyArray<ReadonlyMap<string, { mode: number }>>): Map<string, T> {
    return new Map([...entries].filter(([path]) => sides.every((side) => !isSubmodule(side.get(path)?.mode ?? 0))))
}

export interface WorkingTreeOptions {
    /** `.git/info/exclude`. */
    exclude: string | null
    /** `core.ignorecase`. */
    ignorecase: boolean
    indexTimeMs: number
}

export async function readWorkingTree(files: RepoFiles, head: ReadonlyMap<string, HeadFile>, entries: readonly IndexEntry[], options: WorkingTreeOptions): Promise<WorkingTree> {
    const conflicted = new Set(entries.filter((entry) => entry.stage > 0).map((entry) => entry.path))
    const everything = new Map(entries.filter((entry) => entry.stage === 0).map((entry) => [entry.path, entry]))
    const tracked = new Map(entries.map((entry) => [entry.path, entry.mode]))
    const walk = await walkFolder(files, createIgnoreRules(options.exclude, options.ignorecase), tracked)
    const index = withoutSubmodules(everything, everything, head)
    const staged = stagedChanges(withoutSubmodules(head, everything, head), index, conflicted)
    const unstaged = new Map<string, GitChangeKind>()
    for (const path of conflicted) unstaged.set(path, 'conflicted')
    for (const path of walk.untracked) unstaged.set(path, 'untracked')

    // A browser lists no symbolic link, so one is left alone.
    const isModified = createComparer(files, options.indexTimeMs)
    const compared = [...index.values()].filter((entry) => isRegular(entry.mode) && !entry.unwatched && !isUnder(entry.path, walk.unlisted))
    await inParallel(compared, async (entry) => {
        if (!walk.present.has(entry.path)) unstaged.set(entry.path, 'deleted')
        else if (entry.intentToAdd) unstaged.set(entry.path, 'added')
        else if (await isModified(entry)) unstaged.set(entry.path, 'modified')
    })

    const paths = [...new Set([...staged.keys(), ...unstaged.keys()])].sort()
    return {
        changes: paths.map((path) => ({ path, from: staged.get(path)?.from ?? null, staged: staged.get(path)?.kind ?? null, unstaged: unstaged.get(path) ?? null })),
        ignored: walk.ignored,
        nested: walk.nested.sort(),
        partial: walk.unlisted.size > 0,
    }
}
