/**
 * A commit's bytes as Git reads them. `isomorphic-git` throws on an author line that is not of the
 * usual form, which commits brought in from other systems have. Git shows what such a line does say
 * and leaves the rest empty, and so does this.
 */
import type { GitCommit } from '@appsoftwareltd/etherpk-shared/git-bridge'

export interface ReadCommit {
    commit: GitCommit
    tree: string
    message: string
}

const text = new TextDecoder()

/** A name and a time, or the empty ones Git prints: a line with no address has neither, and a time with no zone is none. */
function identity(line: string): { name: string; time: number } {
    const named = /^([^<]*)<[^>]*>/.exec(line)
    if (named === null) return { name: '', time: 0 }
    const dated = /^\s*(\d+)\s*[+-]\d/.exec(line.slice(line.lastIndexOf('>') + 1))
    const time = Number(dated?.[1] ?? 0)
    return { name: named[1].trimEnd(), time: Number.isSafeInteger(time) ? time : 0 }
}

/** The first paragraph as one line: Git's `%s`. */
function subjectOf(message: string): string {
    const lines = message.split('\n').map((line) => line.trimEnd())
    const start = lines.findIndex((line) => line !== '')
    if (start < 0) return ''
    const end = lines.indexOf('', start)
    return lines.slice(start, end < 0 ? undefined : end).join(' ')
}

export function readCommitObject(oid: string, bytes: Uint8Array): ReadCommit {
    const whole = text.decode(bytes)
    const end = whole.indexOf('\n\n')
    // A signature's further lines begin with a space, so none is taken for a header.
    const headers = whole.slice(0, end < 0 ? undefined : end).split('\n')
    const all = (name: string) => headers.filter((line) => line.startsWith(`${name} `)).map((line) => line.slice(name.length + 1))
    const [tree] = all('tree')
    if (tree === undefined) throw new Error(`The commit ${oid} names no tree.`)
    const message = end < 0 ? '' : whole.slice(end + 2)
    const author = identity(all('author')[0] ?? '').name
    const { time } = identity(all('committer')[0] ?? '')
    return { tree, message, commit: { oid, parents: all('parent'), author, time, subject: subjectOf(message) } }
}

/** What an annotated tag's bytes name. */
export function taggedOid(bytes: Uint8Array): string | null {
    return /^object ([0-9a-f]{40})$/m.exec(text.decode(bytes))?.[1] ?? null
}
