/**
 * The mark that proves which folder the Client has open (the `mark` request). A browser is told a
 * folder's name and what is at its top (the probe), and a second clone or a copy at the same commit
 * looks the same, so before the Client works in a folder the Git Bridge writes a value into a file
 * of its own there and the Client reads it through its handle. A copy has no such file.
 *
 * The file is in the folder's `.git` directory where it has one, where Git and a person's tools do
 * not look, and at the top of the folder otherwise. It is made new, never written through a file or
 * a link that is there, and taken away by `unmark`, or after a minute when the Client never asks.
 */
import { randomBytes } from 'node:crypto'
import { lstat, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Folder } from './folders'

export type MarkPath = '.git/etherpk-folder-check' | '.etherpk-folder-check'

export interface Marks {
    mark(folder: Folder): Promise<{ path: MarkPath; value: string }>
    unmark(folder: Folder): Promise<null>
}

const MARK_LIFETIME_MS = 60_000

/** Where a folder's mark goes: its own `.git` directory, never one a link leads to. */
async function markPathOf(folder: Folder): Promise<MarkPath> {
    const git = await lstat(join(folder.path, '.git')).catch(() => null)
    return git?.isDirectory() ? '.git/etherpk-folder-check' : '.etherpk-folder-check'
}

export function createMarks(lifetimeMs = MARK_LIFETIME_MS): Marks {
    const timers = new Map<string, NodeJS.Timeout>()
    const remove = async (folder: Folder) => {
        clearTimeout(timers.get(folder.id))
        timers.delete(folder.id)
        // Both places, so a mark is gone whatever became of `.git` meanwhile. `rm` takes a link away, not what it leads to.
        await Promise.all(['.git/etherpk-folder-check', '.etherpk-folder-check'].map((path) => rm(join(folder.path, path), { force: true })))
    }
    return {
        async mark(folder) {
            await remove(folder)
            const path = await markPathOf(folder)
            const value = randomBytes(32).toString('base64url')
            // `wx`: made new, so nothing put there in the meantime is written through.
            await writeFile(join(folder.path, path), value, { flag: 'wx', mode: 0o600 })
            timers.set(
                folder.id,
                setTimeout(() => void remove(folder).catch(() => {}), lifetimeMs).unref(),
            )
            return { path, value }
        },
        async unmark(folder) {
            await remove(folder)
            return null
        },
    }
}
