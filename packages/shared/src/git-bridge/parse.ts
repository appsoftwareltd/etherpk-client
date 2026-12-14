/**
 * Reading what `git` prints for the Client: the machine formats (`--porcelain=v2 -z`, a fixed log
 * format, `--name-status -z`), never the ones meant for people. Pure, so each is tested against
 * text and against the real program.
 */
import { GIT_CHANGES_LIMIT, type GitChange, type GitChangeKind, type GitCommit, type GitCommitFile, type GitRef, type GitStatus } from './model'

const KINDS: Record<string, GitChangeKind> = { M: 'modified', T: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'added' }
const kindOf = (letter: string): GitChangeKind | null => KINDS[letter] ?? null

/** The text after the first `count` space-separated fields: a path keeps its own spaces. */
function afterFields(record: string, count: number): string {
    let at = 0
    for (let i = 0; i < count; i++) at = record.indexOf(' ', at) + 1
    return record.slice(at)
}

type Parsed = Pick<GitStatus, 'branch' | 'head' | 'upstream' | 'changes' | 'ignored' | 'truncated'>

function branchLine(out: Parsed, record: string): void {
    const [, name, ...rest] = record.split(' ')
    const value = rest.join(' ')
    if (name === 'branch.oid') out.head = value === '(initial)' ? null : value
    else if (name === 'branch.head') out.branch = value === '(detached)' ? null : value
    // Before the first commit there is nothing to count from, which says nothing of the remote.
    else if (name === 'branch.upstream') out.upstream = { name: value, ahead: null, behind: null, gone: out.head !== null }
    // Git counts against a branch it has. With no count, the branch this one follows is gone from the remote.
    else if (name === 'branch.ab' && out.upstream) {
        const match = /^\+(\d+) -(\d+)$/.exec(value)
        out.upstream = { ...out.upstream, gone: false, ...(match ? { ahead: Number(match[1]), behind: Number(match[2]) } : {}) }
    }
}

/** Whether a change's fields say it is a submodule, which v1 leaves alone. */
const isSubmodule = (record: string) => record.split(' ')[2]?.startsWith('S') === true

function changed(record: string, fields: number, from: string | null): GitChange | null {
    if (isSubmodule(record)) return null
    const staged = kindOf(record[2])
    const unstaged = kindOf(record[3])
    return { path: afterFields(record, fields), from, staged, unstaged }
}

/** `git status --porcelain=v2 --branch -z`. */
export function parseStatus(text: string): Parsed {
    const out: Parsed = { branch: null, head: null, upstream: null, changes: [], ignored: [], truncated: false }
    const records = text.split('\0')
    const push = (change: GitChange | null) => {
        if (change === null) return
        if (out.changes.length < GIT_CHANGES_LIMIT) out.changes.push(change)
        else out.truncated = true
    }
    for (let i = 0; i < records.length; i++) {
        const record = records[i]
        switch (record[0]) {
            case '#':
                branchLine(out, record)
                break
            case '1':
                push(changed(record, 8, null))
                break
            case '2':
                // A rename's old path is the next record.
                push(changed(record, 9, records[++i] ?? null))
                break
            case 'u':
                push({ path: afterFields(record, 10), from: null, staged: null, unstaged: 'conflicted' })
                break
            case '?':
                push({ path: record.slice(2), from: null, staged: null, unstaged: 'untracked' })
                break
            case '!':
                out.ignored.push(record.slice(2))
                break
        }
    }
    return out
}

/**
 * An untracked path ending in `/` is a repository of its own inside this one: Git lists every other
 * untracked directory's files. It is marked in the tree and is not a change here.
 */
export function splitNested(changes: readonly GitChange[]): { changes: GitChange[]; nested: string[] } {
    const isNested = (change: GitChange) => change.unstaged === 'untracked' && change.path.endsWith('/')
    return { changes: changes.filter((change) => !isNested(change)), nested: changes.filter(isNested).map((change) => change.path.slice(0, -1)) }
}

/** The log in the fixed format argv.ts asks for. */
export function parseLog(text: string): GitCommit[] {
    const commits: GitCommit[] = []
    for (const record of text.split('\0')) {
        const fields = record.split('\x1f')
        if (fields.length < 5) continue
        const [oid, parents, author, time, ...subject] = fields
        commits.push({ oid: oid.trim(), parents: parents === '' ? [] : parents.split(' '), author, time: Number(time) || 0, subject: subject.join(' ') })
    }
    return commits
}

/** `for-each-ref`. An annotated tag names its commit, and a remote's HEAD, which repeats a branch, is left out. */
export function parseRefs(text: string): GitRef[] {
    const refs: GitRef[] = []
    for (const line of text.split('\n')) {
        const [name, oid, peeled, symref] = line.split('\x1f')
        if (!name || !oid || symref) continue
        if (name.startsWith('refs/heads/')) refs.push({ kind: 'branch', name: name.slice(11), oid })
        else if (name.startsWith('refs/remotes/')) refs.push({ kind: 'remote', name: name.slice(13), oid })
        else if (name.startsWith('refs/tags/')) refs.push({ kind: 'tag', name: name.slice(10), oid: peeled || oid })
    }
    return refs
}

/** `diff-tree --name-status -z`: a letter, then one path, or two for a rename or a copy. */
export function parseNameStatus(text: string): GitCommitFile[] {
    const files: GitCommitFile[] = []
    const fields = text.split('\0')
    for (let i = 0; i < fields.length - 1; ) {
        const letter = fields[i++][0]
        if (letter === 'R' || letter === 'C') {
            const from = fields[i++]
            const path = fields[i++]
            files.push(letter === 'R' ? { path, from, kind: 'renamed' } : { path, from: null, kind: 'added' })
            continue
        }
        const path = fields[i++]
        const kind = kindOf(letter)
        if (kind === 'modified' || kind === 'added' || kind === 'deleted') files.push({ path, from: null, kind })
    }
    return files
}
