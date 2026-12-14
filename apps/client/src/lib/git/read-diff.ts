/**
 * The two texts a diff shows, or the words in their place: which side comes from where, and what is
 * not shown (a [[Protected Document]], a file that is not text, one too large).
 */
import type { GitBlob, GitChange, GitStatus } from '@appsoftwareltd/etherpk-shared/git-bridge'

import type { DiffTarget } from './git-session.svelte'
import type { GitReadSource } from './source'

export type DiffShown = { kind: 'diff'; before: string; after: string } | { kind: 'words'; words: string }

export interface DiffReads {
    source: GitReadSource
    status: GitStatus | null
    /** The file in the folder now. */
    working(path: string): Promise<GitBlob>
    isProtected(texts: readonly (string | null)[]): Promise<boolean>
}

const MISSING: GitBlob = { kind: 'missing' }

type Sides = Promise<[GitBlob, GitBlob]>

/** A commit against the one before it. */
function commitSides(of: Extract<DiffTarget, { side: 'commit' }>, { source }: DiffReads): Sides {
    return Promise.all([of.parent === null ? MISSING : source.blob(of.parent, of.from ?? of.path), source.blob(of.oid, of.path)])
}

/** The last commit against what is staged. */
function stagedSides(path: string, change: GitChange | undefined, { source, status }: DiffReads): Sides {
    return Promise.all([status?.head ? source.blob('HEAD', change?.from ?? path) : MISSING, change?.staged === 'deleted' ? MISSING : source.blob('index', path)])
}

/** What is staged against the folder. A conflict has nothing staged, so it is the last commit's. */
function unstagedSides(path: string, change: GitChange | undefined, { source, working }: DiffReads): Sides {
    const before = change?.unstaged === 'untracked' ? MISSING : source.blob(change?.unstaged === 'conflicted' ? 'HEAD' : 'index', path)
    return Promise.all([before, change?.unstaged === 'deleted' ? MISSING : working(path)])
}

function sidesOf(of: DiffTarget, reads: DiffReads): Sides {
    if (of.side === 'commit') return commitSides(of, reads)
    const change = reads.status?.changes.find((each) => each.path === of.path)
    return of.side === 'staged' ? stagedSides(of.path, change, reads) : unstagedSides(of.path, change, reads)
}

/** A side's text: empty where the file was not, and null where it has none to show. */
const textOf = (blob: GitBlob) => (blob.kind === 'text' ? blob.text : blob.kind === 'missing' ? '' : null)

const words = (text: string): DiffShown => ({ kind: 'words', words: text })

export async function readDiff(of: DiffTarget, reads: DiffReads): Promise<DiffShown> {
    const [before, after] = await sidesOf(of, reads)
    const [left, right] = [textOf(before), textOf(after)]
    if (await reads.isProtected([left, right])) return words('This protected document changed. EtherPK does not show the text of protected documents here.')
    if ([before.kind, after.kind].includes('too-large')) return words('This file is too large to show its changes here.')
    if (left === null || right === null) return words('This file is not text, so its changes are not shown.')
    return left === right ? words('There is no difference to show.') : { kind: 'diff', before: left, after: right }
}

export function sameDiff(a: DiffShown | null, b: DiffShown): boolean {
    if (a?.kind === 'diff' && b.kind === 'diff') return a.before === b.before && a.after === b.after
    return a?.kind === 'words' && b.kind === 'words' && a.words === b.words
}
