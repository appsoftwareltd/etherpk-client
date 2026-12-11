/**
 * The files the device handed to EtherPK to show on their own, as [[Single File]]s: from the file
 * manager (the manifest's `file_handlers`, or a Native App's launch), or dropped on the Graphs page.
 * Kept from the moment they arrive until `/open-file` takes them, and while it shows them. Files
 * opened together are its tabs (ADR 0234).
 *
 * A reload has nothing to hand over: the browser and the shell give a file once.
 */

import type { FileFolder } from '@appsoftwareltd/etherpk-native-bridge'

import type { FileHandle, FolderHandle } from '../native/folder-ref'

/**
 * The folder a desktop app reached for a file opened on its own (`files.reach`, ADR 0234): granted for
 * this window, to show the pictures beside the file and open the files it links to.
 */
export interface SingleFileReach {
    folder: FolderHandle
    /** The file's path inside the folder. */
    path: string
    /** A Local Mirror's: nothing is written. */
    readOnly: boolean
}

/** A file shown on its own, and the folder it would be opened in, where the shell says (`files.folder`). */
export interface SingleFileEntry {
    handle: FileHandle
    folder: FileFolder | null
    /** Its folder, reached at once by the desktop app. Absent where only the file was handed over. */
    reach?: SingleFileReach | null
}

let launched = $state.raw<readonly SingleFileEntry[]>([])

export const launchedFiles = {
    /** The files shown on their own, oldest first. Reactive. */
    get current(): readonly SingleFileEntry[] {
        return launched
    },
    /** Show these files, in place of any shown before. */
    set(files: readonly SingleFileEntry[]): void {
        launched = [...files]
    },
    /** Show one more beside those already shown. */
    add(file: SingleFileEntry): void {
        launched = [...launched, file]
    },
    /** Stop showing one: its folder was opened, or its tab closed. */
    remove(file: FileHandle): void {
        launched = launched.filter((one) => one.handle !== file)
    },
}
