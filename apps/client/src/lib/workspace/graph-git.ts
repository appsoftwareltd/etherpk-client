/**
 * Git for a folder graph (ADR 0201): the session, its Commands and chords, and how the Git Views
 * reach the graph's workspace. A changed document is listed by its name, with its path beside it.
 */
import { blobOf } from '@appsoftwareltd/etherpk-shared/git-bridge'

import { documentProtection } from '#lib/document/protection/cipher-fence.js'
import { type DiffTarget, diffKey, gitWorkspace, openGitWorkspace } from '#lib/git/git-session.svelte.js'
import { COMMIT_HISTORY_VIEW, GIT_KEYBINDINGS, SHOW_COMMIT_HISTORY, SHOW_GIT, gitDiffView } from '#lib/git/views.js'
import type { ViewRef } from '#lib/layout/index.js'
import type { FilesystemDocumentStore } from '#lib/storage/fs/filesystem-store.js'
import { type FolderHandle, browserHandleOf, isFolderOnDisk } from '#lib/storage/index.js'
import type { CommandRegistry } from '#lib/surface/index.js'

import type { ShortcutBinding } from './keyboard-shortcuts'

export interface GraphGitOptions {
    root: FileSystemDirectoryHandle
    folder: FilesystemDocumentStore
    graphId: string
    name: string
    commands: CommandRegistry
    keybindings: { add(binding: ShortcutBinding): () => void }
    /** The document whose save is in conflict, or null. */
    conflict(): { target: string } | null
    openDocument(concept: string): void
    openView(view: ViewRef): void
    showGit(): void
}

/**
 * The folder, where it may be in a repository: one on disk, or any that holds a `.git`. A graph kept
 * in the browser's own storage can hold no repository the person made, and Git reads an installed
 * app's folder through no handle.
 */
export async function repositoryFolder(folder: FolderHandle): Promise<FileSystemDirectoryHandle | undefined> {
    const root = browserHandleOf(folder)
    if (root === null) return undefined
    if (await isFolderOnDisk(root)) return root
    return root.getDirectoryHandle('.git').then(
        () => root,
        () => undefined,
    )
}

/** A file of the folder, or null where none is there. Any other fault is thrown. */
async function readFile(root: FileSystemDirectoryHandle, path: string): Promise<Uint8Array | null> {
    try {
        let at = root
        const parts = path.split('/')
        for (const part of parts.slice(0, -1)) at = await at.getDirectoryHandle(part)
        const file = await (await at.getFileHandle(parts[parts.length - 1])).getFile()
        return new Uint8Array(await file.arrayBuffer())
    } catch (error) {
        if (['NotFoundError', 'TypeMismatchError'].includes((error as { name?: string } | null)?.name ?? '')) return null
        throw error
    }
}

/** A file of the folder as text, or null: not there, not text, or not one that can be read. */
async function readText(root: FileSystemDirectoryHandle, path: string): Promise<string | null> {
    const bytes = await readFile(root, path).catch(() => null)
    const blob = bytes === null ? null : blobOf(bytes)
    return blob?.kind === 'text' ? blob.text : null
}

/** How long after a save the repository is read again: saves come in runs. */
const REFRESH_MS = 400

export function openGraphGit(options: GraphGitOptions): () => void {
    const { root, folder, commands } = options
    commands.register(SHOW_GIT, () => options.showGit())
    commands.register(SHOW_COMMIT_HISTORY, () => options.openView(COMMIT_HISTORY_VIEW))
    const chords = GIT_KEYBINDINGS.map((binding) => options.keybindings.add(binding))

    /** The document a path of the folder holds, or undefined for anything else in it. */
    const documentAt = (path: string) => folder.listDocuments().find((entry) => `${entry.subdir}/${entry.fileName}` === path)
    const inConflict = () => {
        const conflict = options.conflict()
        return conflict === null ? null : `Finish the conflict in ${conflict.target} first.`
    }

    const close = openGitWorkspace({
        handle: root,
        name: options.name || options.graphId,
        host: {
            id: options.graphId,
            async settle() {
                if (inConflict() !== null) return inConflict()
                try {
                    await folder.flushAll()
                } catch (error) {
                    return error instanceof Error ? error.message : String(error)
                }
                // Saving is what finds one.
                return inConflict()
            },
            changed: () => void folder.reconcile().catch((error: unknown) => console.warn('[git] the folder could not be read again', error)),
        },
        labelOf(path) {
            const entry = documentAt(path)
            if (entry) return { title: entry.concept, detail: path }
            const at = path.lastIndexOf('/')
            return { title: path.slice(at + 1), detail: path.slice(0, Math.max(0, at)) }
        },
        openFile(path) {
            const entry = documentAt(path)
            if (entry) options.openDocument(entry.concept)
            return entry !== undefined
        },
        openHistory: () => void commands.execute(SHOW_COMMIT_HISTORY),
        openDiff: (target: DiffTarget) => options.openView(gitDiffView(diffKey(target))),
        // The file as it is kept: a Protected Document's is ciphertext, whatever is unlocked.
        readWorking: (path) => readText(root, path),
        async isProtected(path, texts) {
            // Read whole, however large, and a fault is thrown: a document that could not be asked is not shown.
            const bytes = documentAt(path) ? await readFile(root, path) : null
            const now = bytes === null ? null : new TextDecoder().decode(bytes)
            return [...texts, now].some((text) => text !== null && documentProtection(text).kind === 'document')
        },
    })

    let timer: ReturnType<typeof setTimeout> | undefined
    const stopWatching = folder.onChange(() => {
        clearTimeout(timer)
        timer = setTimeout(() => void gitWorkspace.current?.session.refresh(), REFRESH_MS)
    })
    return () => {
        clearTimeout(timer)
        stopWatching()
        for (const off of chords) off()
        close()
    }
}
