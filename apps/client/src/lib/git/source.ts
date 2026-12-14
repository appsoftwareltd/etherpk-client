/**
 * Where what is shown of a repository comes from: the [[Git Bridge]] where one serves the folder,
 * else the browser's own reader (ADR 0201). Both answer with the same shapes.
 */
import type { GitBlob, GitCommitDetails, GitLog, GitStatus } from '@appsoftwareltd/etherpk-shared/git-bridge'

export interface GitReadSource {
    status(): Promise<GitStatus>
    log(limit: number): Promise<GitLog>
    commitDetails(oid: string, parent: string | null): Promise<GitCommitDetails>
    /** A file at a commit, at `HEAD`, or in the index. */
    blob(rev: string, path: string): Promise<GitBlob>
}

/** Why the browser's reader cannot read a repository that may be there. */
export const readerRefusals = ['none', 'worktree', 'unsupported', 'too-large', 'unreadable'] as const
export type ReaderRefusal = (typeof readerRefusals)[number]

export class ReaderError extends Error {
    constructor(
        readonly reason: ReaderRefusal,
        message: string = reason,
    ) {
        super(message)
    }
}
