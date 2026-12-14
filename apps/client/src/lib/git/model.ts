/**
 * What the Views ask of a repository's status, as pure functions: one state for each changed file,
 * a folder's state from what is in it, what Git ignores, and the File Explorer's filters.
 *
 * Nothing here knows whether the status came from the Git Bridge or the browser's own reader, or
 * whether the folder is a Plain Folder or a Folder Graph.
 */
import type { GitChange, GitChangeKind, GitLog, GitStatus, ServedFolder } from '@appsoftwareltd/etherpk-shared/git-bridge'

/** Strongest first: a folder shows the strongest of what is in it. */
export const STATE_ORDER: readonly GitChangeKind[] = ['conflicted', 'deleted', 'modified', 'renamed', 'added', 'untracked']

export const STATE_LETTERS: Record<GitChangeKind, string> = { modified: 'M', untracked: 'U', added: 'A', deleted: 'D', renamed: 'R', conflicted: '!' }

export const STATE_NAMES: Record<GitChangeKind, string> = { modified: 'Modified', untracked: 'Untracked', added: 'Added', deleted: 'Deleted', renamed: 'Renamed', conflicted: 'Conflicted' }

/** The text colour of each state (ADR 0203). */
export const STATE_COLOURS: Record<GitChangeKind, string> = {
    modified: 'var(--gk-text-warning)',
    renamed: 'var(--gk-text-warning)',
    untracked: 'var(--gk-text-success)',
    added: 'var(--gk-text-success)',
    deleted: 'var(--gk-text-danger)',
    conflicted: 'var(--gk-text-danger)',
}

export const strongest = (a: GitChangeKind, b: GitChangeKind): GitChangeKind => (STATE_ORDER.indexOf(a) <= STATE_ORDER.indexOf(b) ? a : b)

/**
 * The one state a file's row shows. What is in the folder now decides, except that a file which is
 * new or renamed since the last commit stays so when it is edited again.
 */
export function stateOf(change: GitChange): GitChangeKind {
    if (change.unstaged === 'modified' && (change.staged === 'added' || change.staged === 'renamed')) return change.staged
    return change.unstaged ?? change.staged ?? 'modified'
}

/** A repository path as the opened folder has it, or null when it is outside the folder. */
export function inFolder(prefix: string, path: string): string | null {
    return path.startsWith(prefix) ? path.slice(prefix.length) : null
}

/**
 * How a changed file is listed. A workspace names a file by the folder's own path. With the whole of a
 * repository the folder is inside, its files are listed among the others, so where each is says which.
 */
export function labelIn(status: Pick<GitStatus, 'prefix' | 'limit'> | null, path: string, labelOf: (path: string) => { title: string; detail: string }): { title: string; detail: string } {
    const prefix = status?.prefix ?? ''
    const own = inFolder(prefix, path)
    if (own === null) return { title: nameOf(path), detail: parentOf(path) }
    const label = labelOf(own)
    return prefix === '' || status?.limit ? label : { ...label, detail: `${prefix}${label.detail}`.replace(/\/$/, '') }
}

export interface GitMarks {
    /** Each changed file's state, by its path in the folder. */
    files: ReadonlyMap<string, GitChangeKind>
    /** Each folder with a change in it, with the strongest of them. */
    folders: ReadonlyMap<string, GitChangeKind>
    /** The folders that are repositories of their own. */
    nested: ReadonlySet<string>
    isIgnored(path: string): boolean
}

export const NO_MARKS: GitMarks = { files: new Map(), folders: new Map(), nested: new Set(), isIgnored: () => false }

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

/** Every folder above `path`, innermost first, less the top. */
export function foldersAbove(path: string): string[] {
    const out: string[] = []
    for (let at = parentOf(path); at !== ''; at = parentOf(at)) out.push(at)
    return out
}

export function marksOf(status: GitStatus): GitMarks {
    const files = new Map<string, GitChangeKind>()
    const folders = new Map<string, GitChangeKind>()
    for (const change of status.changes) {
        const path = inFolder(status.prefix, change.path)
        if (path === null) continue
        const state = stateOf(change)
        files.set(path, state)
        for (const folder of foldersAbove(path)) {
            const held = folders.get(folder)
            folders.set(folder, held === undefined ? state : strongest(held, state))
        }
    }
    const ignored = new Set<string>()
    for (const path of status.ignored) {
        const mine = inFolder(status.prefix, path)
        if (mine !== null) ignored.add(mine.replace(/\/$/, ''))
    }
    const nested = new Set(status.nested.map((path) => inFolder(status.prefix, path)).filter((path): path is string => path !== null))
    // An empty path is the folder itself, which a repository above it can ignore.
    return { files, folders, nested, isIgnored: (path) => ignored.has('') || ignored.has(path) || foldersAbove(path).some((folder) => ignored.has(folder)) }
}

/** An entry of a listing, as the file tree keeps one. */
interface Entry {
    name: string
    kind: 'file' | 'directory'
}

/**
 * The changed files and the folders that hold them, as listings the file tree draws. A deleted file
 * is in it although the folder no longer holds it: the change is what is listed.
 */
export function changedListings(marks: GitMarks): Map<string, Entry[]> {
    const listings = new Map<string, Map<string, Entry>>([['', new Map()]])
    const put = (dir: string, entry: Entry) => {
        const held = listings.get(dir) ?? new Map<string, Entry>()
        held.set(entry.name, held.get(entry.name)?.kind === 'directory' ? held.get(entry.name)! : entry)
        listings.set(dir, held)
    }
    const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)
    for (const path of marks.files.keys()) {
        put(parentOf(path), { name: name(path), kind: 'file' })
        for (const folder of foldersAbove(path)) put(parentOf(folder), { name: name(folder), kind: 'directory' })
    }
    return new Map([...listings].map(([dir, entries]) => [dir, [...entries.values()]]))
}

/** The Git View's two lists. A path changed on both sides is in both. */
export function sections(status: GitStatus): { staged: GitChange[]; changes: GitChange[] } {
    const byPath = (a: GitChange, b: GitChange) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
    return {
        staged: status.changes.filter((change) => change.staged !== null).sort(byPath),
        changes: status.changes.filter((change) => change.unstaged !== null).sort(byPath),
    }
}

/** A name that is not text, as both sources write it: there is no path to send back to Git. */
const UNREADABLE_NAME = '\uFFFD'
export const isNamable = (change: Pick<GitChange, 'path' | 'from'>) => !change.path.includes(UNREADABLE_NAME) && !change.from?.includes(UNREADABLE_NAME)

/** Whether Stage all takes it. A conflict is resolved and staged by itself. */
export const inStageAll = (change: GitChange) => isNamable(change) && change.unstaged !== 'conflicted'

/** The paths a stage of these changes names. A rename the index does not have yet is both of its paths. */
export function pathsToStage(changes: readonly GitChange[]): string[] {
    return bothPaths(changes, (change) => change.unstaged === 'renamed')
}

/** The paths an unstage names: a rename in the index is both of its paths. */
export function pathsToUnstage(changes: readonly GitChange[]): string[] {
    return bothPaths(changes, (change) => change.staged === 'renamed')
}

function bothPaths(changes: readonly GitChange[], renamed: (change: GitChange) => boolean): string[] {
    return [...new Set(changes.flatMap((change) => (change.from !== null && renamed(change) ? [change.path, change.from] : [change.path])))]
}

/** A whole conflict, as Git writes one into a file. */
const CONFLICT = /^<{7}( |\r?$)[^]*^={7}\r?$[^]*^>{7}( |\r?$)/m
export const hasConflictMarkers = (text: string) => CONFLICT.test(text)

/**
 * Whether a change can be discarded. A conflict is resolved, or the operation is aborted. A file the
 * index has a name for and no content of (`git add -N`) has nothing to be put back to.
 */
export function canDiscard(change: GitChange): boolean {
    return isNamable(change) && (change.unstaged === 'modified' || change.unstaged === 'deleted' || change.unstaged === 'untracked')
}

/** What a discard of these changes does to each. */
export function discardOf(changes: readonly GitChange[]): { tracked: string[]; untracked: string[] } {
    const going = changes.filter(canDiscard)
    return {
        tracked: going.filter((change) => change.unstaged !== 'untracked').map((change) => change.path),
        untracked: going.filter((change) => change.unstaged === 'untracked').map((change) => change.path),
    }
}

const known = (count: number | null, what: string) => (count !== null && count > 0 ? [`${count} ${what}`] : [])

/** How far the branch is from the one it follows. Null with nothing to say. */
export function apartWords(status: Pick<GitStatus, 'upstream' | 'limit'>): string | null {
    const { upstream } = status
    if (!upstream) return null
    const { name, ahead, behind } = upstream
    if (upstream.gone) return `This branch follows ${name}, which is not on the remote any more.`
    if (ahead === 0 && behind === 0) return `Up to date with ${name}`
    // What a limited folder would push is said in full by toPushWords.
    const push = toPushWords(status) === null ? known(ahead, 'to push') : []
    const parts = [...push, ...known(behind, 'to pull')]
    if (parts.length > 0) return `${parts.join(', ')} (${name})`
    return ahead === null || behind === null ? `Follows ${name}` : null
}

/** How many commits a push would send, as far as is known. */
const toPushCount = (count: number | null) => (count === null ? 'The number of commits to push is not known.' : count === 1 ? '1 commit to push.' : `${count} commits to push.`)

/** How many of them changed files outside a limited folder. */
function outsideCount(outside: number, all: number | null): string {
    const which = all === 1 ? 'The commit' : outside === all ? 'All of the commits' : `${outside} of the commits`
    return `${which} changed files outside this folder.`
}

/** The same, when it is not known. */
function outsideUnknown(all: number | null): string {
    if (all === null) return 'The commits can include changes to files outside this folder.'
    return `${all === 1 ? 'Whether the commit' : 'How many of the commits'} changed files outside this folder is not known.`
}

/** Before a push from a limited folder that would send commits of other files, or could. Null when it would not. */
export function toPushWords(status: Pick<GitStatus, 'limit'>): string | null {
    if (!status.limit) return null
    const { toPush, outsideToPush } = status.limit
    if (toPush === 0 || outsideToPush === 0) return null
    return `${toPushCount(toPush)} ${outsideToPush === null ? outsideUnknown(toPush) : outsideCount(outsideToPush, toPush)}`
}

/** What an amend is asked about first, or null: a commit the remote has, or can have. */
export function amendQuestion(status: Pick<GitStatus, 'upstream'>): { title: string; message: string; confirm: string } | null {
    const { upstream } = status
    if (!upstream || upstream.gone || (upstream.ahead !== null && upstream.ahead > 0)) return null
    const sure = upstream.ahead === 0
    return {
        title: sure ? 'Amend a commit that was pushed?' : 'Amend the last commit?',
        message: `The last commit ${sure ? 'is already' : 'can already be'} in ${upstream.name}. After ${sure ? 'the commit' : 'a pushed commit'} is amended, your branch and ${upstream.name} differ, and a push is refused until you pull.`,
        confirm: 'Amend',
    }
}

/** How one of the Git Bridge's folders is named: where it is too when another is of the same name, and its number when that is not enough. */
export function servedLabel(folder: ServedFolder, among: readonly ServedFolder[]): string {
    if (folder.parent === null) return folder.name
    const twin = among.some((each) => each.id !== folder.id && each.parent === folder.parent && each.name === folder.name)
    return `${folder.parent}/${folder.name}${twin ? `, number ${folder.number} in the terminal` : ''}`
}

/** Under the files of a commit, the ones a limited folder does not show. Null with none. */
export function moreOutside(count: number): string | null {
    if (count === 0) return null
    return count === 1 ? '1 more file outside this folder' : `${count} more files outside this folder`
}

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const files = (count: number) => (count === 1 ? '1 file' : `${count} files`)

interface Question {
    title: string
    message: string
    confirm: string
    destructive: boolean
}

/** The file's name, or how many there are. */
const subjectOf = (changes: readonly GitChange[]) => (changes.length === 1 ? nameOf(changes[0].path) : files(changes.length))

/** What a discard does to files of one kind, beside files of the other kinds. */
const PUT_BACK = (count: number) => (count === 1 ? '1 deleted file is put back.' : `${count} deleted files are put back.`)
const DELETED = (count: number) => (count === 1 ? '1 file that has never been committed is deleted.' : `${count} files that have never been committed are deleted.`)
const EDITS_LOST = (which: string) => `Edits to ${which} are lost and cannot be restored.`
const theFiles = (count: number) => (count === 1 ? 'the file' : 'the files')

/** The question before a discard, with what is lost. */
export function discardQuestion(changes: readonly GitChange[]): Question {
    const going = changes.filter(canDiscard)
    const of = (kind: GitChangeKind) => going.filter((change) => change.unstaged === kind)
    const [edited, deleted, untracked] = [of('modified'), of('deleted'), of('untracked')]
    if (untracked.length === going.length) {
        return { title: `Delete ${subjectOf(going)}?`, message: `The ${going.length === 1 ? 'file was' : 'files were'} never committed and cannot be restored.`, confirm: 'Delete', destructive: true }
    }
    if (deleted.length === going.length) {
        return { title: `Restore ${subjectOf(going)}?`, message: `The deleted ${going.length === 1 ? 'file is' : 'files are'} put back.`, confirm: 'Restore', destructive: false }
    }
    const lost = deleted.length === 0 ? theFiles(edited.length) : files(edited.length)
    const message = [edited.length && EDITS_LOST(lost), deleted.length && PUT_BACK(deleted.length), untracked.length && DELETED(untracked.length)].filter(Boolean).join(' ')
    return { title: `Discard changes to ${subjectOf([...edited, ...deleted])}?`, message, confirm: 'Discard changes', destructive: true }
}

/** Where a deleted file's change is: not staged, or staged. */
export function deletedSide(status: GitStatus | null, path: string): 'staged' | 'unstaged' {
    return status?.changes.some((change) => change.path === path && change.unstaged === 'deleted') ? 'unstaged' : 'staged'
}

/** Whether two reads of the history, however long each is, are of the same branches, tags and commit checked out. */
export function sameRefs(a: GitLog, b: GitLog): boolean {
    const of = (log: GitLog) => JSON.stringify([log.head, log.branch, log.refs.map((ref) => `${ref.kind} ${ref.name} ${ref.oid}`).sort()])
    return of(a) === of(b)
}
