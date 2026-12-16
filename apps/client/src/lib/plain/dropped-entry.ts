/**
 * What was dropped onto the app from the device's file manager: a folder, to open as the Graphs
 * page's folder buttons do, or a file EtherPK can show, to show on its own.
 *
 * A drop carries handles only in browsers with the File System Access API
 * (`getAsFileSystemHandle`). Elsewhere a drop carries copies of files, which could not be saved
 * back, so nothing is taken from it. A Native App's pages leave a drop to its shell (the Graphs page's
 * `openDropped`), so nothing here runs there.
 */

import { fileKindOf } from './file-kind'

type HandleItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }

/** True while something from the file manager is being dragged over the page. */
export function carriesFiles(transfer: DataTransfer | null): boolean {
    return [...(transfer?.types ?? [])].includes('Files')
}

/**
 * The first folder dropped, else the first file, else null. The handles are asked for before the
 * first `await`: a drop's items are emptied once its handler returns.
 */
export async function droppedHandle(transfer: DataTransfer | null): Promise<FileSystemHandle | null> {
    const asked = [...(transfer?.items ?? [])]
        .filter((item) => item.kind === 'file')
        .map((item) => (item as HandleItem).getAsFileSystemHandle?.() ?? Promise.resolve(null))
    const handles = (await Promise.all(asked.map((one) => one.catch(() => null)))).filter((handle): handle is FileSystemHandle => handle !== null)
    return handles.find((handle) => handle.kind === 'directory') ?? handles[0] ?? null
}

/**
 * A file EtherPK shows on its own, by its name: markdown, other text, or a picture, a recording, a
 * PDF or an EBook, which have viewers of their own (ADR 0234). A program, an archive or an office
 * document is not.
 */
export function isOpenableFileName(name: string): boolean {
    return name !== '' && fileKindOf(name) !== 'binary'
}

/** Why a drop is not opened, in words for the person, or null for a folder or a markdown file. */
export function dropRefusal(dropped: FileSystemHandle | null): string | null {
    if (dropped === null) return 'This browser does not hand over what was dropped. Use New / Open Folder Graph or Open Plain Folder instead.'
    if (dropped.kind === 'directory' || isOpenableFileName(dropped.name)) return null
    return `EtherPK opens a folder, or a file it can show, dropped here. ${dropped.name} is neither.`
}
