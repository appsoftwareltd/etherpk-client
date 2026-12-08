/**
 * A Folder graph's [[Asset]]s as a flat list: the files of its `assets/` directory.
 *
 * A file there is an Asset whoever put it there: the app (which names it with a content hash), an
 * agent, or a person copying a file in by hand. A name that could not be written into a reference
 * safely is left out, since no document could point at it.
 */

import type { GraphFile } from '#lib/storage/graph-files.js'

import { assetHashFromName, isSafeAssetName } from './asset-names'
import { displayAssetName } from './asset-store'
import type { DirectoryAdapter } from './directory-adapter'

/**
 * The reference a document writes for a file of `assets/`: its name, percent-encoded. Brackets are
 * encoded too, which `encodeURIComponent` leaves alone: a markdown link's target ends at a bracket
 * that closes nothing, so `a).pdf` written as it is would be read as the file `a`.
 */
export function folderAssetRef(fileName: string): string {
    const encoded = encodeURIComponent(fileName).replace(/[()]/g, (bracket) => (bracket === '(' ? '%28' : '%29'))
    return `../assets/${encoded}`
}

/** Every file of the folder's `assets/` directory, in name order. */
export async function listFolderFiles(adapter: DirectoryAdapter): Promise<GraphFile[]> {
    const entries = await adapter.list('assets')
    return entries
        // A dot-file is the folder's own (`.gitkeep`, `.DS_Store`), never an Asset.
        .filter((entry) => !entry.name.startsWith('.') && isSafeAssetName(entry.name))
        .map((entry) => {
            const hash = assetHashFromName(entry.name)?.hash
            return {
                id: entry.name,
                ref: folderAssetRef(entry.name),
                name: displayAssetName(entry.name),
                size: entry.size,
                added: entry.lastModified,
                // The first eight digits, which is all a folder's file name carries.
                ...(hash ? { hash } : {}),
            }
        })
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}
