/**
 * What an [[Asset Reference]] lets you do, and how a surface asks for it done: **view** it larger
 * in the [[Lightbox]] and **copy** it to the clipboard when it is an image, **download** it, **open** it in a tab where a viewer is
 * registered, and **delete** it.
 *
 * Three surfaces show this set — the trailing icon cluster on a link and the overlay on a
 * selected image (both in the editor's augmentations), and the references [[View]], which renders
 * lines out of other documents with no CodeMirror anywhere near it. The list and the dispatch live
 * here, above all three, so what one offers cannot drift from what another does. The [[Context
 * Menu]] rows come off the same [[Command]]s (`commands/asset-commands.ts`), which is what keeps
 * the touch route equivalent to the buttons rather than a second implementation of them.
 *
 * Nothing here decides anything: every entry names a Command, and the Command decides.
 *
 * No DOM, no CodeMirror — a surface builds its own buttons from this.
 */

import { displayNameForRef, isImageAssetRef } from '#lib/storage/fs/asset-store.js'
import { type AssetContextMenuTarget, canViewAsset, tryGetActiveCommandRegistry, tryGetActiveContributionRegistry } from '#lib/surface/index.js'

import { ASSET_COPY_IMAGE, ASSET_DELETE, ASSET_DOWNLOAD, ASSET_OPEN, ASSET_ROTATE_IMAGE, ASSET_VIEW_IMAGE } from './commands/asset-commands'
import { canRotateImageRef } from './image-rotation'
import { isReaderFile } from './reader-file'
import type { InlineAction } from './inline-action'
// A browser-capability probe, not DOM: the one thing this module asks of the platform.
import { canCopyImages } from './view/clipboard-image'

/** One entry in the cluster: the shared inline-action shape (`inline-action.ts`), under the asset's name. */
export type AssetAction = InlineAction

/**
 * What opening a PDF or an EBook is called on the controls that open it as a click does: beside what
 * holds the link where the Layout has room for a Pane there, and as a tab where it has not. The
 * link's menu names the two places.
 */
export const OPEN_READER_FILE = 'Open'

/** The files a person reads, so a click opens them. Any other file a viewer can show still downloads on a click. */
const READS_IN_A_TAB = new Set(['.pdf', '.epub'])

/**
 * What a plain click on a link to a file runs, on every surface that draws one: a PDF or an EBook reads in
 * its tab when a viewer can show it, and any other file downloads. With `canOpen` false (an editor inside
 * a dialog, whose tab would open behind it) every file downloads.
 */
export function assetClickCommand(ref: string, canOpen = true): typeof ASSET_OPEN | typeof ASSET_DOWNLOAD {
    return canOpen && READS_IN_A_TAB.has(assetExtension(ref) ?? '') && canOpenAsset(ref) ? ASSET_OPEN : ASSET_DOWNLOAD
}

/**
 * The extension a file link shows beside its label, with its period (`.pdf`). A link reads as its
 * label off the caret's line, which leaves nothing else to say what kind of file it is.
 */
export function assetExtension(ref: string): string | null {
    const match = /[^./]\.([a-z0-9]{1,10})$/i.exec(displayNameForRef(ref.split(/[?#]/)[0]))
    return match ? `.${match[1].toLowerCase()}` : null
}

/**
 * What the extension pill does when clicked, as words for its name, or null for a picture's pill,
 * which only says what the file is. Otherwise it does what the link beside it does.
 */
export function assetExtensionAction(ref: string, canOpen = true): string | null {
    if (isImageAssetRef(ref)) return null
    return assetClickCommand(ref, canOpen) === ASSET_OPEN ? OPEN_READER_FILE : 'Download'
}

/** Whether anything registered can show this file in a tab (surface/asset-viewer.ts). */
export function canOpenAsset(ref: string): boolean {
    const contributions = tryGetActiveContributionRegistry()
    return contributions ? canViewAsset(contributions, ref) : false
}

/**
 * Whether the reference is a picture this browser can put on the clipboard: an [[Asset
 * Reference]] whose extension names an image format, in a browser whose clipboard takes an image
 * at all - a button that can only ever fail is worse than none. Stricter than the embed's
 * `isImageTarget`, which is generous about a missing extension because a hosted picture often has
 * none; here a missing extension means an unknown type, and nothing to promise a PNG from.
 */
export function canCopyImageAsset(ref: string): boolean {
    return isImageAssetRef(ref) && canCopyImages()
}

export interface AssetActionOptions {
    /** False when the bytes are gone: download is dropped, delete stays. */
    canDownload?: boolean
    /**
     * False on a surface that only *shows* the reference — the Backlinks View quotes another
     * document's line, and the delete edits the active editor, so it would cut the wrong place.
     * The Command refuses such a target anyway (`isEditableAssetTarget`); this keeps a button the
     * user cannot act on off the screen in the first place.
     */
    canDelete?: boolean
    /**
     * True on a rendered picture in an editor that can change it: Rotate turns the picture where it
     * is drawn, so a link or a read-only editor offers none.
     */
    canRotate?: boolean
    /**
     * False in an editor inside a dialog (Editor Content Rules → Editors inside a dialog): Open in a new
     * tab shows the file in a tab of the workspace, behind the dialog. Absent reads as true.
     */
    canOpen?: boolean
}

/**
 * The actions, in order. Copy leads, only on an image, then Rotate, only on a rendered picture that
 * can be turned; View larger, also only on an image, sits
 * just before open, the other way of seeing it bigger; open is absent when nothing can show the
 * type; copy, download and View larger are all absent when there are no bytes to show or hand
 * over — an asset
 * whose bytes have gone still offers delete, because clearing a dead reference is exactly what a
 * user wants from one.
 */
/** Copy, on an image the clipboard takes, then Rotate, on a rendered picture that can be turned. */
function pictureActions(ref: string, options: AssetActionOptions): AssetAction[] {
    const actions: AssetAction[] = []
    if (canCopyImageAsset(ref)) actions.push({ command: ASSET_COPY_IMAGE, icon: 'copy', label: 'Copy image', confirm: { icon: 'check', label: 'Copied' } })
    if (options.canRotate === true && canRotateImageRef(ref)) actions.push({ command: ASSET_ROTATE_IMAGE, icon: 'rotate-cw', label: 'Rotate' })
    return actions
}

export function assetActions(ref: string, options: AssetActionOptions = {}): AssetAction[] {
    const hasBytes = options.canDownload !== false
    return [
        ...(hasBytes ? pictureActions(ref, options) : []),
        ...(hasBytes ? [{ command: ASSET_DOWNLOAD, icon: 'download', label: 'Download' }] : []),
        ...(hasBytes && isImageAssetRef(ref) ? [{ command: ASSET_VIEW_IMAGE, icon: 'view-larger', label: 'View larger' }] : []),
        ...(options.canOpen !== false && canOpenAsset(ref) ? [{ command: ASSET_OPEN, icon: 'open-external', label: isReaderFile(ref) ? OPEN_READER_FILE : 'Open in a new tab' }] : []),
        ...(options.canDelete === false ? [] : [{ command: ASSET_DELETE, icon: 'trash', label: 'Delete' }]),
    ]
}

/**
 * Run one of them. Resolves `true` when the Command reports that it did its work (see the guard in
 * `asset-commands.ts`), which is what lets a surface show the action's `confirm`. A registry that
 * has not registered the Command is a no-op, never a throw.
 */
export async function runAssetCommand(command: string, target: AssetContextMenuTarget): Promise<boolean> {
    const commands = tryGetActiveCommandRegistry()
    if (!commands?.has(command)) return false
    return (await commands.execute(command, target)) === true
}
