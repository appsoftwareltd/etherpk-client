/**
 * What EtherPK knows of a Git repository: the one shape the [[Git Bridge]] and the Client's own
 * reader both answer with, so a View never asks which of the two it is showing (ADR 0201).
 *
 * Paths are the repository's: forward slashes, from its top, no leading slash. The folder a person
 * opened may sit below that top, and `GitStatus.prefix` says where.
 */
import { z } from 'zod'

/** What happened to a path on one side: between the last commit and the index, or the index and the folder. */
export const gitChangeKinds = ['modified', 'added', 'deleted', 'renamed', 'untracked', 'conflicted'] as const
export type GitChangeKind = (typeof gitChangeKinds)[number]

/** One side of a path's change. `untracked` is only ever a working tree's. */
const side = z.enum(gitChangeKinds).nullable()

export const gitChangeSchema = z.object({
    path: z.string(),
    /** The path it was renamed from. */
    from: z.string().nullable(),
    /** Staged: the index against the last commit. */
    staged: side,
    /** Not staged: the folder against the index. */
    unstaged: side,
})
export type GitChange = z.infer<typeof gitChangeSchema>

/** Something Git stopped part way, which waits for the person. `am` is `git am`, applying patches. */
export const gitOperationSchema = z.object({
    kind: z.enum(['merge', 'rebase', 'cherry-pick', 'revert', 'am']),
    /** Where a rebase is: step 2 of 5. */
    step: z.number().int().nullable(),
    total: z.number().int().nullable(),
})
export type GitOperation = z.infer<typeof gitOperationSchema>

export const gitStatusSchema = z.object({
    /** The branch checked out, or null when a commit is checked out by itself. */
    branch: z.string().nullable(),
    /** The commit checked out, or null before the first one. */
    head: z.string().nullable(),
    /**
     * The branch this one follows, and how far apart they are. Null with none. The counts are null
     * when they are not known, which is so where the followed branch is `gone` from the remote.
     */
    upstream: z.object({ name: z.string(), ahead: z.number().int().nullable(), behind: z.number().int().nullable(), gone: z.boolean() }).nullable(),
    changes: z.array(gitChangeSchema),
    /** Paths Git ignores. A directory ends with `/` and stands for everything in it. */
    ignored: z.array(z.string()),
    /** Directories that are repositories of their own, inside this one. */
    nested: z.array(z.string()),
    operation: gitOperationSchema.nullable(),
    /** The opened folder's path inside the repository: empty at its top, else ending with `/`. */
    prefix: z.string(),
    /** Set when EtherPK has only the folder's part of the repository it is inside (ADR 0241). */
    limit: z
        .object({
            /** The name of the repository's own folder. */
            repository: z.string(),
            /** How many commits a push would send, and how many of those changed files outside the folder. Null where that is not known. */
            toPush: z.number().int().nullable(),
            outsideToPush: z.number().int().nullable(),
        })
        .nullable(),
    /** True when there were more changes than the answer holds. */
    truncated: z.boolean(),
})
export type GitStatus = z.infer<typeof gitStatusSchema>

export const gitRefSchema = z.object({ name: z.string(), kind: z.enum(['branch', 'remote', 'tag']), oid: z.string() })
export type GitRef = z.infer<typeof gitRefSchema>

export const gitCommitSchema = z.object({
    oid: z.string(),
    parents: z.array(z.string()),
    author: z.string(),
    /** When it was committed, in seconds since the epoch. */
    time: z.number().int(),
    subject: z.string(),
})
export type GitCommit = z.infer<typeof gitCommitSchema>

export const gitLogSchema = z.object({
    /** No parent before any of its children, newest first otherwise. */
    commits: z.array(gitCommitSchema),
    refs: z.array(gitRefSchema),
    head: z.string().nullable(),
    branch: z.string().nullable(),
    /** True when there are commits beyond these. */
    more: z.boolean(),
})
export type GitLog = z.infer<typeof gitLogSchema>

export const gitCommitFileSchema = z.object({ path: z.string(), from: z.string().nullable(), kind: z.enum(['modified', 'added', 'deleted', 'renamed']) })
export type GitCommitFile = z.infer<typeof gitCommitFileSchema>

export const gitCommitDetailsSchema = z.object({
    oid: z.string(),
    message: z.string(),
    files: z.array(gitCommitFileSchema),
    /** How many files it changed outside a limited folder. They are not named. */
    outside: z.number().int(),
})
export type GitCommitDetails = z.infer<typeof gitCommitDetailsSchema>

/** A file's content at a commit or in the index. */
export const gitBlobSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('text'), text: z.string() }),
    z.object({ kind: z.literal('binary') }),
    z.object({ kind: z.literal('too-large') }),
    z.object({ kind: z.literal('missing') }),
])
export type GitBlob = z.infer<typeof gitBlobSchema>

/** A file over this is not shown as a diff. */
export const GIT_BLOB_LIMIT = 2 * 1024 * 1024

/** How many changed paths one status holds. */
export const GIT_CHANGES_LIMIT = 5_000

/** Bytes as a diff shows them: text, or the reason there is none. A NUL says binary, as it does to Git. */
export function blobOf(bytes: Uint8Array): GitBlob {
    if (bytes.length > GIT_BLOB_LIMIT) return { kind: 'too-large' }
    if (bytes.subarray(0, 8_000).includes(0)) return { kind: 'binary' }
    try {
        return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    } catch {
        return { kind: 'binary' }
    }
}
