/**
 * Opens the [[Library]]'s rename dialog (`LibraryFileRenameDialog.svelte`) on the page's body.
 *
 * On the body and not inside the Files tab, because a View is drawn in a layer of its own, under
 * the notices a phone shows across the top of the screen: a dialog mounted inside the View was
 * drawn under those notices, where one could cover its name field. On the body it is in the layers
 * every other dialog of the workspace is in (`layers.css`).
 *
 * One at a time: opening another closes the first. The Files tab closes an open one as it goes.
 */
import { mount, unmount } from 'svelte'

import LibraryFileRenameDialog from './LibraryFileRenameDialog.svelte'

export interface FileRename {
    /** The file's name as the Library shows it, with its extension. */
    label: string
    /** How many documents (Quick notes counted as one) link to the file, or null while that is not known. */
    used: number | null
    /** Rename to `name` (with its extension). Rejects with words to show when it cannot. */
    onrename: (name: string) => Promise<void>
}

/** Closes the dialog open now, or null when none is. */
let closeOpen: (() => void) | null = null

/** Ask for a file's new name. Resolves once the dialog has closed, renamed or not. */
export function openFileRename(rename: FileRename): Promise<void> {
    closeOpen?.()
    return new Promise((resolve) => {
        const host = document.createElement('div')
        document.body.appendChild(host)
        const close = () => {
            if (closeOpen !== close) return
            closeOpen = null
            void unmount(instance)
            host.remove()
            resolve()
        }
        const instance = mount(LibraryFileRenameDialog, { target: host, props: { ...rename, onclose: close } })
        closeOpen = close
    })
}

/** Close the rename dialog if one is open: the tab it renames a file of is going. */
export function closeFileRename(): void {
    closeOpen?.()
}
