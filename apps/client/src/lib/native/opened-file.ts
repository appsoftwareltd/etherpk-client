/**
 * Where a file the device handed to a Native App is shown (ADR 0234): inside a folder this device
 * already has open, when the file is in one, and otherwise on its own as a [[Single File]], beside any
 * other files of the same window.
 */
import type { FileInfo, NativeBridge } from '@appsoftwareltd/etherpk-native-bridge'

import { isOpenableFileName } from '#lib/plain/dropped-entry.js'

import { nativeFileRef, type NativeFileRef } from './file-ref'
import { conceptOfGraphFile, type KeptFolder, knownPlaceOf } from './known-place'

/** What showing an opened file needs from the app. */
export interface OpenedFileParts<Plain, Graph> {
    bridge: Pick<NativeBridge, 'call'>
    /** The folders this device keeps: its folder graphs and its Plain Folders. */
    keptFolders(): Promise<{ graphs: readonly KeptFolder<Graph>[]; plain: readonly KeptFolder<Plain>[] }>
    /** Open a Plain Folder at a file. */
    openPlain(folder: Plain, path: string): Promise<void>
    /** Open a folder graph at a document, or at its start for null. */
    openGraph(graph: Graph, concept: string | null): Promise<void>
    /** Show the file on its own: added to those shown, or in their place when none is. */
    showAlone(file: NativeFileRef): Promise<void>
    say(message: string): void
}

/** Show a file the device handed over. */
export async function showOpenedFile<Plain, Graph>(info: FileInfo, parts: OpenedFileParts<Plain, Graph>): Promise<void> {
    const release = () => parts.bridge.call('files.release', { file: info.id }).catch((error: unknown) => console.warn('[native] an opened file was not released', error))
    if (!isOpenableFileName(info.name)) {
        parts.say(`EtherPK cannot show ${info.name}. It opens markdown and other text files, pictures, recordings, PDFs and EBooks.`)
        await release()
        return
    }
    const file = nativeFileRef(info)
    const known = await parts.keptFolders()
        .then((folders) => knownPlaceOf(file, folders, parts.bridge))
        .catch((error: unknown) => {
            console.warn('[native] the folders kept on this device could not be read', error)
            return null
        })
    if (known === null) return parts.showAlone(file)
    if (known.kind === 'plain') await parts.openPlain(known.folder, known.path)
    else await parts.openGraph(known.graph, conceptOfGraphFile(known.path))
    // Reached through its folder now: the shell need not keep the file on its own.
    await release()
}
