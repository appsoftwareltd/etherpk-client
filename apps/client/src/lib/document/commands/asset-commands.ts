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
 * The delete is the involved one; ADR 0054 is the decision it implements. This module owns the
 * *sequence* — identify, count, prove, ask, act — while the rule about what is allowed lives in
 * `asset-delete.ts` and the dialog lives in the workspace. Nothing destructive happens without
 * an answer from the dialog.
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
import { type AssetStore, displayNameForRef, isImageAssetRef, type ResolvedAsset } from '#lib/storage/fs/asset-store.js'
import type { GraphAssetTools } from '#lib/storage/fs/asset-orphans.js'

import { type AssetDeletePlan, type ProtectedAssetUsage, assetUsageNeedles, planAssetDelete, quickNoteReferences } from '../asset-delete'
import { removeAssetReference } from '../view/asset-remove'
import type { EditorView } from '@codemirror/view'
import { whenDocumentText } from '../draft'
import { editorDocument } from '../view/editor-document'
import { type Rotation, rotateAsset, undoRotation, type RotationDeps } from '../image-rotation'
import type { LinkEdit } from '../pdf/rename-links'
import type { DocumentStore } from '../types'
import { countElsewhereSpec, rotatingImageLine, startRotationSpec } from '../view/augmentations/image-rotate'
import type { RemoteGraphIndex } from '../index-worker/client'

export const ASSET_DOWNLOAD = 'asset.download'
export const ASSET_DELETE = 'asset.delete'
export const ASSET_OPEN = 'asset.open'
export const ASSET_COPY_IMAGE = 'asset.copy-image'
export const ASSET_VIEW_IMAGE = 'asset.view-image'
/** Show a picture turned, with Rotate again, Save and Cancel (`view/augmentations/image-rotate.ts`). */
export const ASSET_ROTATE_IMAGE = 'asset.rotate-image'
/** Save a turn shown by Rotate (`../image-rotation.ts`). */
export const ASSET_SAVE_ROTATION = 'asset.save-rotation'

/** What the delete dialog was asked about, and what it may offer. */
export interface AssetDeletePrompt {
    /** What to call the asset in the dialog — the resolved name, else the reference. */
    name: string
    plan: AssetDeletePlan
    /** Deleting the file takes what the person wrote on it, which the dialog says. */
    takesNotes?: boolean
}

/** What the user chose. `delete` is only ever offered when the plan allows it. */
export type AssetDeleteChoice = 'delete' | 'unlink' | 'cancel'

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
     * from an editor, and `beside` is the panel to open it beside (`AssetContextMenuTarget.beside`).
     */
    openAsset: (assetId: string, ref: string, line?: number, concept?: string, beside?: string) => void
    /** Whether anything registered can show this file in a tab (surface/asset-viewer.ts). */
    canOpen: (ref: string) => boolean
    /** Whether the reference is an image this browser's clipboard can take (`asset-affordances.ts`). */
    canCopyImage: (ref: string) => boolean
    /** Apply an editor change; the workspace supplies the focused editor. */
    applyToEditor: (command: ReturnType<typeof removeAssetReference>) => boolean
    /** Whether deleting the asset would delete annotations the person has on it. */
    holdsNotes?: (assetId: string, ref: string) => Promise<boolean>
    /** Ask the user. Resolves with their choice. */
    promptDelete: (prompt: AssetDeletePrompt) => Promise<AssetDeleteChoice>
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

    async function open(target: AssetContextMenuTarget): Promise<void> {
        const assetId = deps.tools()?.identify(target.ref)
        if (!assetId) return
        deps.openAsset(assetViewTarget(assetId, target.ref), target.ref, target.line, target.concept, target.beside)
    }

    /** What the prompt adds when the file goes and takes annotations with it. Not known counts as none. */
    async function notesTaken(deletesFile: boolean, assetId: string, ref: string): Promise<Pick<AssetDeletePrompt, 'takesNotes'>> {
        if (!deletesFile || !deps.holdsNotes) return {}
        return (await deps.holdsNotes(assetId, ref).catch(() => false)) ? { takesNotes: true } : {}
    }

    async function remove(target: EditableAssetTarget): Promise<void> {
        const tools = deps.tools()
        const assetId = tools?.identify(target.ref)
        if (!tools || !assetId) return

        const index = deps.index()
        const needles = assetUsageNeedles(assetId)
        const protectedUsage = deps.protectedUsage
        const plan = await planAssetDelete({
            // A building index has no answer, and silence must not read as "nothing references
            // it" — `planAssetDelete` treats null as a refusal to destroy bytes.
            usage: async () => (!index || index.isBuilding() ? null : index.assetUsage(needles)),
            ...(protectedUsage ? { protectedUsage: () => protectedUsage(needles) } : {}),
            readiness: () => tools.readyToDeleteBytes(),
            quickNoteReferences: () => quickNoteReferences(deps.quickNoteTexts?.() ?? [], needles),
        })

        // The name is only for the prompt. A file that cannot be fetched just now, or that arrived
        // damaged, must still be removable, so a failed lookup falls back to the reference.
        const name = (await deps.store()?.resolve(target.ref).catch(() => null))?.name ?? target.ref
        const choice = await deps.promptDelete({ name, plan, ...(await notesTaken(plan.deleteBytes, assetId, target.ref)) })
        if (choice === 'cancel') return

        // The reference goes first, and only if it actually went do the bytes follow: an editor
        // that has moved on (the document closed, the line edited away) must not leave a
        // dangling reference behind a destroyed asset.
        if (!deps.applyToEditor(removeAssetReference(target))) return
        if (choice === 'delete' && plan.deleteBytes) await tools.remove([assetId])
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
            when: (target) => isAssetTarget(target) && isImageAssetRef(target.ref),
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_COPY_IMAGE,
            label: 'Copy image',
            command: ASSET_COPY_IMAGE,
            icon: 'copy',
            // Ahead of download: the lighter of the two ways to take a picture out of a note.
            order: 5,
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
            when: isAssetTarget,
        }),
        registerContextMenuItem(contributions, {
            id: ASSET_OPEN,
            label: 'Open in a new tab',
            command: ASSET_OPEN,
            icon: 'open-external',
            order: 20,
            // Only where something can actually show it — see the asset-viewer registry.
            when: (target) => isAssetTarget(target) && deps.canOpen(target.ref),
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
