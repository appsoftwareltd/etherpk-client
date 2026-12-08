/**
 * Opening one of the graph's files from outside the [[Library]], as [[Search]] does: in a tab of
 * its own when a viewer can show it, and otherwise in the Library's Files tab with the file in
 * front, where it can be previewed as words and downloaded.
 */
import { canOpenAsset } from '#lib/document/asset-affordances.js'
import { ASSET_OPEN } from '#lib/document/commands/asset-commands.js'
import { tryGetActiveCommandRegistry } from '#lib/surface/index.js'

import { requestLibraryFile } from './library-file-request.js'
import { type LibraryLayout, openLibrary } from './library-open.js'

export interface OpenGraphFileDeps {
    /** Whether a viewer can show the file in a tab. */
    canOpen?: (ref: string) => boolean
    /** Open the file in its tab. */
    open?: (ref: string) => void
}

export function openGraphFile(layout: LibraryLayout, ref: string, deps: OpenGraphFileDeps = {}): void {
    const canOpen = deps.canOpen ?? canOpenAsset
    const open = deps.open ?? ((wanted: string) => void tryGetActiveCommandRegistry()?.execute(ASSET_OPEN, { kind: 'asset', ref: wanted }))
    if (canOpen(ref)) {
        open(ref)
        return
    }
    requestLibraryFile(ref)
    openLibrary(layout, 'files')
}
