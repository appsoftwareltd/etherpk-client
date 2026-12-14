/**
 * The [[Command]]s an [[Asset Reference]] offers: **download** it, **delete** it, **open** it in
 * its own tab, and - for an image - **view** it larger in the [[Lightbox]] and **copy** it to the
 * clipboard.
 *
 * Commands rather than inline click handlers, for the reason the document Commands are: the
 * three surfaces that offer them — the overlay on a selected image, the trailing icon
 * cluster on a link, and the [[Context Menu]] — stay *presentation* over one registry. One implementation, one set of tests, and a
 * keybinding or a [[Command Menu]] row can reach them later without touching any of the three.
 *
 * Each takes an {@link AssetContextMenuTarget}, because these act on a target rather than on
 * whatever happens to be focused.
 *
 * The delete is the involved one; ADR 0227 is the decision it implements, in place of ADR 0054's
 * rule that a file goes only with its last reference. This module owns the *sequence* — identify,
 * count, ask, act — while what may be deleted lives in `asset-delete.ts`, what the question says in
 * `file-delete-question.ts`, and the dialog in the workspace. Nothing is deleted without an answer
 * from the dialog. Two Commands delete: one from the trash on a reference, which can also remove
 * that reference alone, and one for the file itself (a file's tab, a reader, the Library).
 */

import {
    type AssetContextMenuTarget,
    type CommandRegistry,
    type ContributionRegistry,
    type EditableAssetTarget,
    isAssetTarget,
    isEditableAssetTarget,
    registerContextMenuItem,
} from '#lib/surface/index.js'
import type { LightboxImage } from '#lib/components/lightbox/lightbox-image.js'
import { type AssetStore, displayNameForRef, isImageAssetRef, nameAsNamedForRef, type ResolvedAsset } from '#lib/storage/fs/asset-store.js'
import type { GraphAssetTools } from '#lib/storage/fs/asset-orphans.js'

import { type FileDeletePlan, type ProtectedAssetUsage, assetUsageNeedles, planFileDelete, quickNoteReferences } from '../asset-delete'
import { type FileDeleteAnswer, type FileDeleteQuestion, fileDeleteQuestion } from '../file-delete-question'
import type { FileHoldings } from '../pdf/orphan-notes'
import { removeAssetReference } from '../view/asset-remove'
import type { EditorView } from '@codemirror/view'
import { whenDocumentText } from '../draft'
import { isReaderFile } from '../reader-file'
import { editorDocument } from '../view/editor-document'
import { type Rotation, rotateAsset, undoRotation, type RotationDeps } from '../image-rotation'
import type { LinkEdit } from '../pdf/rename-links'
import type { DocumentStore } from '../types'
import { countElsewhereSpec, rotatingImageLine, startRotationSpec } from '../view/augmentations/image-rotate'
import type { RemoteGraphIndex } from '../index-worker/client'

export const ASSET_DOWNLOAD = 'asset.download'
export const ASSET_DELETE = 'asset.delete'
/** Delete the file itself, from wherever it is shown: its tab, a reader, the Library (ADR 0227). */
export const ASSET_DELETE_FILE = 'asset.delete-file'
/** Bring back a deleted file a reference names, from the reference's missing-file placeholder. */
export const ASSET_RESTORE_FILE = 'asset.restore-file'
/** Remove one reference and leave the file: a reference whose file is missing has nothing to lose. */
export const ASSET_REMOVE_REFERENCE = 'asset.remove-reference'
/**
 * Open the file where a click opens it: a PDF or an EBook in the Pane to the right of what holds
 * the link, so that stays in view, and any other file a viewer can show in a tab.
 */
export const ASSET_OPEN = 'asset.open'
/** Open a PDF or an EBook as a tab of the Pane the link is in. */
export const ASSET_OPEN_IN_TAB = 'asset.open-in-tab'
/** Open a PDF or an EBook in the Pane to the right of the one the link is in, moving it there when it is open elsewhere. */
export const ASSET_OPEN_TO_THE_RIGHT = 'asset.open-to-the-right'

/** Where a file's tab is opened: where a click opens it, as a tab of the Pane the link is in, or in the Pane to its right. */
export type AssetPlacement = 'click' | 'tab' | 'right'
export const ASSET_COPY_IMAGE = 'asset.copy-image'
export const ASSET_VIEW_IMAGE = 'asset.view-image'
/** Show a picture turned, with Rotate again, Save and Cancel (`view/augmentations/image-rotate.ts`). */
export const ASSET_ROTATE_IMAGE = 'asset.rotate-image'
/** Save a turn shown by Rotate (`../image-rotation.ts`). */
export const ASSET_SAVE_ROTATION = 'asset.save-rotation'

/**
 * Whether a file's tab opens in the Pane to the right of what holds the link, rather than as a tab
 * where the Layout would place it. Asked for outright, it does and it does not. On a click, a PDF or
 * an EBook that is not open does, so the page that links to it stays in view, and one already open
 * comes to the front where it is. `asked` is a link that opens beside by its host's wish (an
 * extension's quote), whatever the file.
 */
export function placeAssetToTheRight(placement: AssetPlacement, file: { reader: boolean; open: boolean; asked: boolean }): boolean {
    if (placement !== 'click') return placement === 'right'
    return file.asked || (file.reader && !file.open)
}

/** A file that went: what an Undo needs, and what the notice names. */
export interface DeletedFile {
    assetId: string
    name: string
}

/**
 * What `asset.delete-file` takes besides the file's reference: its name as the person knows it, and,
 * from a surface that says what happened itself (the Library's outcome line), who to tell in place
 * of the workspace's notice.
 */
export interface DeleteFileArg {
    name?: string
    onDeleted?: (files: readonly DeletedFile[]) => void
}

/** The answer a restore gives: back, already there, or deleted permanently. */
export type FileRestoreOutcome = 'restored' | 'live' | 'gone'

export interface AssetCommandDeps {
    /** The active asset store, or `null` when no graph is open. */
    store: () => AssetStore | null
    /** Graph-wide asset operations: identity, readiness, and the byte delete itself. */
    tools: () => GraphAssetTools | null
    /** The derived index, which answers the usage count. */
    index: () => RemoteGraphIndex | null
    /**
     * References inside the graph's [[Protected Document]]s, which the index never holds, read
     * through the protection session (asset-delete.ts `protectedAssetUsage`). The workspace
     * always supplies it; absent, protected documents are not consulted.
     */
    protectedUsage?: (needles: readonly string[]) => Promise<ProtectedAssetUsage>
    /** The text of every [[Quick Note]] the graph holds: a note can reference a file (ADR 0186). */
    quickNoteTexts?: () => readonly string[]
    /** Hand a resolved asset to the browser as a download. */
    download: (url: string, fileName: string) => void
    /**
     * Put a resolving image on the clipboard (`view/clipboard-image.ts`). A PROMISE, not the asset:
     * the clipboard write has to begin inside the click that asked for it, and the bytes arrive
     * later than that on a synced graph.
     */
    copyImage: (asset: Promise<ResolvedAsset>) => Promise<void>
    /** Show the image in the [[Lightbox]], over whatever is open. */
    viewImage: (image: LightboxImage) => void
    /**
     * Open the asset's own tab. `line` and `concept` say where the reference is, when it was used
     * from an editor, `beside` is the panel to open it beside (`AssetContextMenuTarget.beside`), and
     * `placement` says where the person asked for it.
     */
    openAsset: (assetId: string, ref: string, line?: number, concept?: string, beside?: string, placement?: AssetPlacement) => void
    /** Whether a file can open in a Pane to the right of the one a link in `beside` is in, or of the Pane in front. Absent, it cannot. */
    canOpenBeside?: (beside?: string) => boolean
    /** Whether anything registered can show this file in a tab (surface/asset-viewer.ts). */
    canOpen: (ref: string) => boolean
    /** Whether the reference is an image this browser's clipboard can take (`asset-affordances.ts`). */
    canCopyImage: (ref: string) => boolean
    /** Apply an editor change; the workspace supplies the focused editor. */
    applyToEditor: (command: ReturnType<typeof removeAssetReference>) => boolean
    /** What the person keeps on the file that deleting it would take: their annotations, a Favourite. */
    holdings?: (assetId: string, ref: string) => Promise<FileHoldings | undefined>
    /** Ask the person, in the one delete dialog. Resolves with their answer. */
    askDelete: (question: FileDeleteQuestion) => Promise<FileDeleteAnswer>
    /** How long a deleted file can be restored, or that the delete cannot be undone, for one file. */
    keptSentence: () => Promise<string>
    /** A delete here cannot be undone: a folder graph, or a synced graph that keeps nothing. */
    permanent: () => Promise<boolean>
    /** A file was deleted: say so, with an Undo where the graph keeps deleted files. */
    deleted?: (files: readonly DeletedFile[]) => void
    /**
     * The file a trash click deleted was in no other place, so an undo in the editor that brings the
     * reference back brings the file back too (the store restores it when the reference is shown).
     */
    noteDeleted?: (assetId: string) => void
    /** Bring a deleted file back. Absent where deleted files are not kept. */
    restore?: (assetId: string) => Promise<FileRestoreOutcome>
    /** Surface a failure (the workspace's status line). */
    onError?: (message: string) => void
    /** Confirm an outcome nothing on screen shows (the same status line). */
    onNotice?: (message: string) => void
    /** The editor in use, which Rotate turns a picture in. */
    activeEditor?: () => EditorView | null
    /** The graph's documents, whose references a saved rotation moves. */
    documents?: () => DocumentStore | null
    /** Turn a picture's pixels (`view/image-rotate-canvas.ts`). */
    rotateImage?: RotationDeps['rotate']
    /** Say a rotation was saved, with a way to undo it. */
    onRotated?: (message: string, undo: () => Promise<void>) => void
}

/**
 * What the asset [[View]] is keyed on: the Asset's identity, carrying an extension.
 *
 * Identity alone would do for keeping one Asset to one tab, but on a [[Server Backend]] that
 * identity is a bare uuid — which names no file type, so the tab could not pick a viewer until
 * the bytes had been fetched and decrypted. Appending the reference's extension keeps the
 * identity (the same bytes always arrive with the same extension) and lets the right viewer
 * mount immediately. A [[Filesystem Backend]] identity is a file name and already carries one.
 */
export function assetViewTarget(assetId: string, ref: string): string {
    if (assetId.includes('.')) return assetId
    const file = ref.split(/[?#]/)[0].split('/').pop() ?? ''
    const dot = file.lastIndexOf('.')
    return dot > 0 ? `${assetId}.${file.slice(dot + 1).toLowerCase()}` : assetId
}

function targetOf(arg: unknown): AssetContextMenuTarget | null {
    const target = arg as AssetContextMenuTarget | undefined
    return target && isAssetTarget(target) ? target : null
}

/**
 * The same, for the one Command that edits the reference rather than reading it. A target with
 * no position came from a surface that only shows the reference (the Backlinks View), where the
 * line to cut is in another document than the one the edit would reach — so the delete declines
 * rather than acting on the wrong place. The Context Menu row is absent there for the same
 * reason; this is the guard behind it.
 */
function editableTargetOf(arg: unknown): EditableAssetTarget | null {
    const target = arg as AssetContextMenuTarget | undefined
    return target && isEditableAssetTarget(target) ? target : null
}

export function registerAssetCommands(
    commands: CommandRegistry,
    contributions: ContributionRegistry,
    deps: AssetCommandDeps,
): () => void {
    const disposers: (() => void)[] = []

    /**
     * Run the work and report: `true` when it completed, `false` when it threw (the message goes to
     * the status line). The result is what a surface keys its own confirmation on - an action with
     * no visible effect shows a tick only for a copy that actually landed.
     */
    const guard = async (work: Promise<void>): Promise<boolean> => {
        try {
            await work
            return true
        } catch (err) {
            deps.onError?.((err as Error).message)
            return false
        }
    }

    /** The asset behind a target, or a rejection saying it has gone - the one message every route shares. */
    async function resolveOrExplain(target: AssetContextMenuTarget): Promise<ResolvedAsset> {
        const resolved = await deps.store()?.resolve(target.ref)
        // A missing asset has nothing to hand over. Say so rather than acting on an empty file.
        if (!resolved) throw new Error('That file is no longer in this graph.')
        return resolved
    }

    async function download(target: AssetContextMenuTarget): Promise<void> {
        const resolved = await resolveOrExplain(target)
        deps.download(resolved.url, resolved.name)
    }

    async function copyImage(target: AssetContextMenuTarget): Promise<void> {
        // No `await` before the hand-over: the clipboard is only writable inside the click's user
        // activation, and the asset is resolved (fetched, decrypted) after that has passed. The
        // dependency starts the write now and feeds it the bytes when they come.
        await deps.copyImage(resolveOrExplain(target))
        // A copy changes nothing on screen, so it is the one action that has to say it happened.
        deps.onNotice?.('Image copied.')
    }

    /**
     * The image is read when the Lightbox shows it, not before: the dialog opens at once and says it
     * is loading, rather than the click seeming to do nothing while a synced graph fetches and
     * decrypts the bytes. A missing asset rejects with the same words as download, and the Lightbox
     * shows it as an image that could not be loaded.
     */
    function viewImage(target: AssetContextMenuTarget): Promise<void> {
        deps.viewImage({ name: displayNameForRef(target.ref), load: async () => (await resolveOrExplain(target)).url })
        return Promise.resolve()
    }

    async function open(target: AssetContextMenuTarget, placement: AssetPlacement = 'click'): Promise<void> {
        const assetId = deps.tools()?.identify(target.ref)
        if (!assetId) return
        deps.openAsset(assetViewTarget(assetId, target.ref), target.ref, target.line, target.concept, target.beside, placement)
    }

    /** What the person keeps on the file, for the question. Not known counts as nothing. */
    async function holdingsOf(assetId: string, ref: string): Promise<FileHoldings | undefined> {
        return deps.holdings ? deps.holdings(assetId, ref).catch(() => undefined) : undefined
    }

    /** Where the file is used and whether it may go (`planFileDelete`), asking the index, the protected documents and the Quick Notes. */
    async function planFor(tools: GraphAssetTools, assetId: string, ownReferences: 0 | 1) {
        const index = deps.index()
        const needles = assetUsageNeedles(assetId)
        const protectedUsage = deps.protectedUsage
        return planFileDelete({
            // A building index has no answer. For a delete that cannot be undone that is a refusal;
            // otherwise the question says where the file is used is not known.
            usage: async () => (!index || index.isBuilding() ? null : index.assetUsage(needles)),
            ...(protectedUsage ? { protectedUsage: () => protectedUsage(needles) } : {}),
            readiness: () => tools.readyToDeleteBytes(),
            ownReferences,
            quickNoteReferences: () => quickNoteReferences(deps.quickNoteTexts?.() ?? [], needles),
            permanent: await deps.permanent(),
        })
    }

    /** The one question about deleting a file, with what the person keeps on it where the delete can go ahead. */
    async function questionFor(assetId: string, ref: string, name: string, plan: FileDeletePlan, fromDocument?: string) {
        return fileDeleteQuestion({
            name,
            plan,
            keptSentence: await deps.keptSentence(),
            ...(plan.allowed ? { holdings: await holdingsOf(assetId, ref) } : {}),
            ...(fromDocument === undefined ? {} : { fromDocument }),
        })
    }

    /**
     * The file's name, for the question. A file that cannot be fetched just now, or that arrived
     * damaged, must still be removable, so a failed lookup falls back to the reference's name.
     */
    async function nameOf(ref: string): Promise<string> {
        const resolved = await deps.store()?.resolve(ref).catch(() => null)
        return resolved?.name ?? nameAsNamedForRef(ref)
    }

    /** The trash on a reference: remove that reference, or delete the file it names, which may be linked elsewhere. */
    async function remove(target: EditableAssetTarget): Promise<void> {
        const tools = deps.tools()
        const assetId = tools?.identify(target.ref)
        if (!tools || !assetId) return

        const plan = await planFor(tools, assetId, 1)
        const name = await nameOf(target.ref)
        const answer = await deps.askDelete(await questionFor(assetId, target.ref, name, plan, target.concept ?? ''))
        if (answer.action === 'cancel') return

        // The reference goes first, and only if it actually went does the file follow: an editor
        // that has moved on (the document closed, the line edited away) must not leave a
        // reference behind a file it did not mean to delete.
        if (!deps.applyToEditor(removeAssetReference(target))) return
        if (answer.action === 'delete' && plan.allowed) await deleteAfterTrash(tools, assetId, name, plan)
    }

    /**
     * The file goes after its reference did. Used nowhere else, an undo in the editor brings the
     * reference and the file back together. Used elsewhere, those references would restore it the
     * moment they were shown, so the notice's Undo is the way back instead.
     */
    async function deleteAfterTrash(tools: GraphAssetTools, assetId: string, name: string, plan: FileDeletePlan): Promise<void> {
        await tools.remove([assetId])
        if (!plan.linked && plan.usageKnown) deps.noteDeleted?.(assetId)
        else deps.deleted?.([{ assetId, name }])
    }

    /** Delete the file itself: from its tab, a reader or the Library. Every reference stays, and shows it as missing. */
    async function deleteFile(target: AssetContextMenuTarget & DeleteFileArg): Promise<void> {
        const tools = deps.tools()
        const assetId = tools?.identify(target.ref)
        if (!tools || !assetId) return
        const plan = await planFor(tools, assetId, 0)
        const name = target.name || nameAsNamedForRef(target.ref)
        const answer = await deps.askDelete(await questionFor(assetId, target.ref, name, plan))
        if (answer.action !== 'delete' || !plan.allowed) return
        await tools.remove([assetId])
        ;(target.onDeleted ?? deps.deleted)?.([{ assetId, name }])
    }

    /** Bring back the deleted file a reference names. */
    async function restoreFile(target: AssetContextMenuTarget): Promise<void> {
        const assetId = deps.tools()?.identify(target.ref)
        if (!assetId || !deps.restore) throw new Error('This graph cannot restore files.')
        const outcome = await deps.restore(assetId)
        if (outcome === 'gone') throw new Error(`${nameAsNamedForRef(target.ref)} has been deleted permanently, so it cannot be restored.`)
    }

    /** The documents the index has holding a reference to the Asset, or null while it is building. */
    async function documentsUsing(assetId: string): Promise<readonly string[] | null> {
        const index = deps.index()
        if (!index || index.isBuilding()) return null
        return (await index.assetUsage(assetUsageNeedles(assetId))).documents.map((document) => document.concept)
    }

    /** Rotate on a picture: shown turned in the editor, with the count of other documents a Save would change. */
    async function startRotation(target: EditableAssetTarget): Promise<void> {
        const view = deps.activeEditor?.()
        if (!view) return
        view.dispatch(startRotationSpec(view.state, target.line))
        const assetId = deps.tools()?.identify(target.ref)
        const using = assetId ? await documentsUsing(assetId) : null
        if (using === null || rotatingImageLine(view.state) === null) return
        view.dispatch(countElsewhereSpec(using.filter((concept) => concept !== target.concept).length))
    }

    /**
     * The edits a rotation works out, applied to a document: through its editor when it is the one in
     * use, so Ctrl+Z there undoes them, and through the store elsewhere.
     */
    async function rewrite(concept: string, edits: (text: string) => LinkEdit[]): Promise<void> {
        const view = deps.activeEditor?.()
        if (view && view.state.facet(editorDocument)?.concept === concept) {
            const changes = edits(view.state.doc.toString())
            if (changes.length > 0) view.dispatch({ changes, userEvent: 'input.rotate' })
            return
        }
        const store = deps.documents?.()
        if (!store) throw new Error('The graph closed before the rotation was saved.')
        const document = store.open(concept)
        const text = await whenDocumentText(store, document, concept)
        for (const { from, to, insert } of edits(text)) document.applyChange({ from, to, insert }, 'external')
    }

    /** Save a turn shown by Rotate: the turned picture as a new file, and the references moved to it. */
    async function saveRotation(target: EditableAssetTarget, turns: number): Promise<void> {
        const store = deps.store()
        const tools = deps.tools()
        const rotate = deps.rotateImage
        if (!store || !tools || !rotate || !target.concept) throw new Error('This picture cannot be rotated here.')
        const rotationDeps: RotationDeps = {
            identify: (ref) => tools.identify(ref),
            readBytes: (ref) => store.readBytes(ref),
            rotate,
            save: (file) => store.save(file),
            documentsUsing,
            rewrite,
        }
        const rotation: Rotation | null = await rotateAsset(rotationDeps, { ref: target.ref, turns, concept: target.concept })
        if (!rotation) return
        const count = rotation.documents.length
        deps.onRotated?.(count === 1 ? 'Picture rotated.' : `Picture rotated in ${count} documents.`, () => undoRotation(rotationDeps, rotation))
    }

    disposers.push(
        commands.register(ASSET_ROTATE_IMAGE, (arg) => {
            const target = editableTargetOf(arg)
            return target ? guard(startRotation(target)) : undefined
        }),
        commands.register(ASSET_SAVE_ROTATION, (arg) => {
            const target = editableTargetOf(arg)
            const turns = (arg as { turns?: unknown } | undefined)?.turns
            return target && typeof turns === 'number' ? guard(saveRotation(target, turns)) : undefined
        }),
        commands.register(ASSET_DOWNLOAD, (arg) => {
            const target = targetOf(arg)
            return target ? guard(download(target)) : undefined
        }),
        commands.register(ASSET_OPEN, (arg) => {
            const target = targetOf(arg)
            return target ? guard(open(target)) : undefined
        }),
        commands.register(ASSET_OPEN_IN_TAB, (arg) => {
            const target = targetOf(arg)
            return target ? guard(open(target, 'tab')) : undefined
        }),
        commands.register(ASSET_OPEN_TO_THE_RIGHT, (arg) => {
            const target = targetOf(arg)
            return target ? guard(open(target, 'right')) : undefined
        }),
        commands.register(ASSET_VIEW_IMAGE, (arg) => {
            const target = targetOf(arg)
            return target && isImageAssetRef(target.ref) ? guard(viewImage(target)) : undefined
        }),
        commands.register(ASSET_COPY_IMAGE, (arg) => {
            const target = targetOf(arg)
            return target ? guard(copyImage(target)) : undefined
        }),
        commands.register(ASSET_DELETE, (arg) => {
            const target = editableTargetOf(arg)
            return target ? guard(remove(target)) : undefined
        }),
        commands.register(ASSET_DELETE_FILE, (arg) => {
            const target = targetOf(arg)
            const { name, onDeleted } = (arg ?? {}) as { name?: unknown; onDeleted?: unknown }
            return target
                ? guard(
                      deleteFile({
                          ...target,
                          ...(typeof name === 'string' ? { name } : {}),
                          ...(typeof onDeleted === 'function' ? { onDeleted: onDeleted as DeleteFileArg['onDeleted'] } : {}),
                      }),
                  )
                : undefined
        }),
        commands.register(ASSET_RESTORE_FILE, (arg) => {
            const target = targetOf(arg)
            return target ? guard(restoreFile(target)) : undefined
        }),
        commands.register(ASSET_REMOVE_REFERENCE, (arg) => {
            const target = editableTargetOf(arg)
            return target ? Promise.resolve(deps.applyToEditor(removeAssetReference(target))) : undefined
        }),
    )

    disposers.push(
        registerContextMenuItem(contributions, {
            id: ASSET_VIEW_IMAGE,
            label: 'View larger',
            command: ASSET_VIEW_IMAGE,
            icon: 'view-larger',
            // Just before Open in a new tab, the other way of seeing a picture bigger, so the two
            // ways of looking at it sit together, in the same order as the button clusters.
            order: 15,
            // The Lightbox opens over a dialog too.
            inDialog: true,
            when: (target) => isAssetTarget(target) && isImageAssetRef(target.ref),
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_COPY_IMAGE,
            label: 'Copy image',
            command: ASSET_COPY_IMAGE,
            icon: 'copy',
            // Ahead of download: the lighter of the two ways to take a picture out of a note.
            order: 5,
            inDialog: true,
            // Only for a picture, and only where the clipboard takes one - the same rule the
            // button clusters apply, so the menu offers exactly what they do.
            when: (target) => isAssetTarget(target) && deps.canCopyImage(target.ref),
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_DOWNLOAD,
            label: 'Download',
            command: ASSET_DOWNLOAD,
            icon: 'download',
            order: 10,
            inDialog: true,
            when: isAssetTarget,
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_OPEN_TO_THE_RIGHT,
            label: 'Open in pane to the right',
            command: ASSET_OPEN_TO_THE_RIGHT,
            icon: 'pane-right',
            // A PDF or an EBook, which a click opens there too: named in the menu beside the other
            // place it can open. Not offered where no Pane can be beside another (the phone).
            order: 19,
            when: (target) => isAssetTarget(target) && isReaderFile(target.ref) && deps.canOpen(target.ref) && (deps.canOpenBeside?.(target.beside) ?? false),
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_OPEN_IN_TAB,
            label: 'Open in a new tab',
            command: ASSET_OPEN_IN_TAB,
            icon: 'open-external',
            order: 20,
            when: (target) => isAssetTarget(target) && isReaderFile(target.ref) && deps.canOpen(target.ref),
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_OPEN,
            label: 'Open in a new tab',
            command: ASSET_OPEN,
            icon: 'open-external',
            order: 20,
            // Only where something can actually show it — see the asset-viewer registry. A PDF and an
            // EBook have the pair above in its place.
            when: (target) => isAssetTarget(target) && !isReaderFile(target.ref) && deps.canOpen(target.ref),
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_DELETE,
            label: 'Delete…',
            command: ASSET_DELETE,
            icon: 'trash',
            order: 30,
            // Grouped away from the constructive rows, as the document delete is: a destructive
            // row flush against an ordinary one is a mis-click from something permanent.
            separatorBefore: true,
            danger: true,
            // Only where the reference can be edited: a surface that merely shows one (the
            // Backlinks View, quoting another document) has no line for the cut to land on.
            when: isEditableAssetTarget,
        }),
    )

    return () => {
        for (const dispose of disposers) dispose()
    }
}
