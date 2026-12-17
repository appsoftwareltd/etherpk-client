/**
 * What the [[Library]]'s rename dialog (`LibraryFileRenameDialog.svelte`) makes of the name typed.
 *
 * The dialog offers a file's name without its extension: the extension says what the file is, and
 * a rename does not change that. This is the reading of the field, kept apart from the dialog so
 * it can be tested without a browser.
 */
import { splitNameExt } from '#lib/storage/fs/asset-store.js'

/** What a typed name asks for: nothing to act on, nothing to change, or the file's new name in full. */
export type FileRenameAnswer = { kind: 'empty' } | { kind: 'unchanged' } | { kind: 'rename'; name: string }

/**
 * Read `typed`, the name without its extension, for a file shown as `label`. The spaces around it
 * are left out, and the file's own extension is put back, so a dot typed in the name stays part of
 * the name.
 */
export function fileRenameAnswer(label: string, typed: string): FileRenameAnswer {
    const { stem, ext } = splitNameExt(label)
    const name = typed.trim()
    if (name === '') return { kind: 'empty' }
    if (name === stem) return { kind: 'unchanged' }
    return { kind: 'rename', name: ext ? `${name}.${ext}` : name }
}

/** The line under the name field: what the rename does to the documents that link to the file. */
export const FILE_RENAME_HINTS = {
    linked: 'The links to this file in your documents are updated.',
    unlinked: 'No document links to this file.',
} as const

/**
 * The line for a file `used` documents link to. `null` is "not known yet", while the graph is
 * still being read: a rename updates whatever links there are, so the line says that, and never
 * that there are none.
 */
export function fileRenameHint(used: number | null): string {
    return used === 0 ? FILE_RENAME_HINTS.unlinked : FILE_RENAME_HINTS.linked
}
