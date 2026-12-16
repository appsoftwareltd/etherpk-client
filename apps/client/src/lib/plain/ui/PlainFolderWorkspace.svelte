<script lang="ts">
    /**
     * The workspace of a [[Plain Folder]]: the pane Layout and the editor over an ordinary folder
     * of files, with no graph behind them (ADR 0194).
     *
     * A composition of its own, not a mode of the graph workspace. Nothing a graph does on open
     * (creating its four directories, writing `AGENTS.md`, reading its settings and bookmark files)
     * is reachable from here, because none of that code is mounted. What the two share, they
     * share as the parts they are: the Layout controller and its presenters, `DocumentView` in its
     * plain profile, the toolbar, and the Commands that need only an editor or the Layout.
     */
    import { isNativeApp } from '#lib/native/bridge.js'
    import { askBeforeLeaving, guardLeaving } from '#lib/native/leave-guard.js'
    import { onMount, tick, untrack } from 'svelte'

    import { afterNavigate, beforeNavigate, goto, pushState, replaceState } from '$app/navigation'
    import { dev } from '$app/env'
    import { page } from '$app/state'
    import ConfirmDialog from '@appsoftwareltd/etherpk-shared/confirm-dialog'
    import Dialog from '@appsoftwareltd/etherpk-shared/dialog'
    import { blobOf } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import { showNotice } from '#lib/activity/notices.js'
    import { registerBlockCommands } from '#lib/document/commands/block-commands.js'
    import { registerEditorCommands } from '#lib/document/commands/editor-commands.js'
    import { registerFindCommands } from '#lib/document/commands/find-commands.js'
    import { registerLinkCommands } from '#lib/document/commands/link-commands.js'
    import { registerPasteCommands } from '#lib/document/commands/paste-commands.js'
    import { registerPrintCommands } from '#lib/document/commands/print-commands.js'
    import { mainViewInFront } from '#lib/layout/main-view.js'
    import { plainPrinting } from '#lib/workspace/print-service.js'
    import { revealDocumentLine } from '#lib/document/reveal.js'
    import { registerAugmentationRenderers } from '#lib/document/view/augmentations/renderers/register.js'
    import {
        LAYOUT_VERSION,
        type LayoutController,
        type LayoutModel,
        type LayoutRenderer,
        type SerializedLayout,
        type ViewRef,
        createEmptyModel,
        createLayoutController,
        createLocalLayoutStore,
        createViewRegistry,
        prefersMobileLayout,
        parseViewKey,
        viewKey,
        watchMobileLayout,
    } from '#lib/layout/index.js'
    import { setActiveLayoutController } from '#lib/layout/active-controller.js'
    import MobilePresenter from '#lib/layout/renderers/MobilePresenter.svelte'
    import type { MobileRenderer } from '#lib/layout/renderers/mobile-renderer.svelte.js'
    import { refreshTabIndicators } from '#lib/layout/renderers/tab-renderer.js'
    import { registerTabCommands } from '#lib/layout/tab-commands.js'
    import { tabLimitOf } from '#lib/layout/tab-limit.js'
    import { IMAGE_DISPLAY_SIZE_OFF } from '#lib/storage/fs/graph-settings.js'
    import { describeFilesystemSaveFailure } from '#lib/storage/fs/save-error-copy.js'
    import { createIdbGraphRegistry } from '#lib/storage/graph-registry-idb.js'
    import { getBookmarks, removeBookmarksOnConcepts, renameBookmarkConcept, sanitizeBookmarks, setBookmarks } from '#lib/document/bookmarks/bookmarks.js'
    import { registerBookmarkCommands } from '#lib/document/commands/bookmark-commands.js'
    import { registerSpellingCommands } from '#lib/document/commands/spelling-commands.js'
    import { browserFoldMemory, releaseActiveFoldMemory, setActiveFoldMemory } from '#lib/document/view/augmentations/fold-memory.js'
    import { followEbookRename, getEbookBookmarks, removeEbookBookmarksAt, resetEbookBookmarks, sanitizeEbookBookmarks, setEbookBookmarks } from '#lib/document/ebook/ebook-bookmarks.js'
    import { ebookDeviceMemory } from '#lib/document/ebook/ebook-device-memory.js'
    import { pdfDeviceMemory } from '#lib/document/pdf/device-memory.js'
    import { followPdfRename, getPdfBookmarks, removePdfBookmarksAt, resetPdfBookmarks, sanitizePdfBookmarks, setPdfBookmarks } from '#lib/document/pdf/pdf-bookmarks.js'
    import type { PdfGraphService } from '#lib/document/pdf/pdf-service.js'
    import { registerAssetViewers } from '#lib/document/view/viewers/register.js'
    import { attachKeybindings, createCommandRegistry, createContributionRegistry, createEventBus } from '#lib/surface/index.js'
    import { hasKeyboard } from '#lib/surface/control-help.js'
    import { createKeybindingTable, isApplePlatform } from '#lib/surface/keybindings.js'
    import ContextMenu from '#lib/surface/ui/ContextMenu.svelte'
    import KeyboardShortcutsDialog from '#lib/workspace/KeyboardShortcutsDialog.svelte'
    import PageHistoryButtons from '#lib/workspace/PageHistoryButtons.svelte'
    import WorkspaceToolbar, { type ToolbarAction } from '#lib/workspace/WorkspaceToolbar.svelte'
    import { plainHeading } from '#lib/workspace/workspace-heading.js'
    import { chosenGraphState } from '#lib/workspace/chosen-graph.js'
    import { openChosenFolder } from '#lib/workspace/open-chosen-folder.js'
    import { folderWatch } from '#lib/native/folder-watch.js'
    import { type FileHandle, type FolderHandle, browserHandleOf, singleFileOf, singleFilesTreeFor, treeAdapterFor } from '#lib/storage/folder-access.js'
    import type { SingleFileEntry } from '../launched-file.svelte'
    import type { SingleFilesAdapter } from '../single-file-adapter'
    import { attachFolderRescan, type ChangedPaths } from '#lib/storage/fs/folder-rescan.js'
    import { graphUrl } from '#lib/navigation/document-url.js'
    import { subscribeAppInstall } from '#lib/storage/app-install.js'
    import { graphAddressOf } from '#lib/navigation/graph-address.js'
    import { historyStepCommand, registerHistoryStepCommands } from '#lib/navigation/history-step-commands.js'
    import { APP_KEYBINDINGS, EDITOR_SHORTCUTS, TEXT_EDITOR_SHORTCUTS, type ShortcutBinding } from '#lib/workspace/keyboard-shortcuts.js'
    import ActivityBar from '#lib/layout/renderers/ActivityBar.svelte'
    import { registerSidebarCommands, WORKSPACE_RESET } from '#lib/layout/sidebar-commands.js'
    import { personSettings } from '#lib/person-settings/person-settings.js'
    import { createSidebars } from '#lib/workspace/sidebars.svelte.js'
    import { reopeningChord } from '#lib/workspace/sidebar-close-prompt.js'
    import SidebarClosePrompt from '#lib/workspace/SidebarClosePrompt.svelte'
    import { RESET_WORKSPACE_PROMPT } from '#lib/workspace/workspace-reset.js'
    import {
        type WorkspaceGeneration,
        clearWorkspaceServices,
        createWorkspaceHealth,
        publishWorkspaceServices,
        updateWorkspaceServices,
    } from '#lib/workspace/workspace-services.js'

    import { SWITCH_EDITOR, registerFileEditorCommands } from '../file-editor-commands'
    import { createFileEditors } from '../file-editors'
    import { fileKindOf, isEditableKind } from '../file-kind'
    import type { FolderTreeAdapter } from '../folder-tree-adapter'
    import { parsePlainUrl, plainFileUrl, plainFolderUrl } from '../plain-address'
    import { type FolderIndex, createFolderIndex } from '../folder-index'
    import { type Move, type RewritePlan, applyRewrites, describeRewrite, planRewrites, rewriteQuestion } from '../link-rewrite'
    import { lineOfFragment } from '../outline'
    import { type AssetPlacement, createPlainAssetStore } from '../plain-assets'
    import { DEFAULT_PLAIN_SETTINGS, type PlainSettings, readPlainSettings, writePastedFiles } from '../plain-settings'
    import { suggestPaths } from '../path-complete-core'
    import { type PlainConflict, type PlainFolderStore, createPlainFolderStore } from '../plain-folder-store'
    import { bookmarkGoes, type DeletedFiles, forgetDeleted, isUnder, notesGoingWith, readDeleted } from '../forget-deleted'
    import { addFavourite, movedFavourites, readFavourites, removeFavourite, sortFavourites } from '../plain-favourites'
    import { EBOOK_BOOKMARKS, LINE_BOOKMARKS, PDF_BOOKMARKS, listPersist, readList } from '../plain-lists'
    import { type PlainMedia, createPlainMedia } from '../plain-media'
    import { createPlainEbookStateHost, createPlainPdfStateHost } from '../plain-reader-state'
    import { openPlainSpelling, readDictionary } from '../plain-spelling'
    import { type PlainStateFolder, createPlainStateFolder } from '../plain-state-folder'
    import { deleteEntry, moveEntry } from '../tree-operations'
    import { baseName, directoryHolding, dirOf, joinPath, resolveLink } from '../plain-path'
    import type { LinkPlacement, PlainProfile } from '../plain-profile'
    import { type PlainSession, plainSession } from '../plain-session.svelte'
    import { createRemoteImageTrust } from '../remote-images'
    import { diffKey, gitWorkspace, openGitWorkspace } from '#lib/git/git-session.svelte.js'
    import { COMMIT_HISTORY_VIEW, GIT_KEYBINDINGS, GIT_VIEW, SHOW_COMMIT_HISTORY, SHOW_GIT, gitDiffView, isRepositoryView, registerGitViews } from '#lib/git/views.js'
    import FileTreeView from './FileTreeView.svelte'
    import OutlineView from './OutlineView.svelte'
    import GoToFileDialog from './GoToFileDialog.svelte'
    import PlainDocumentView from './PlainDocumentView.svelte'
    import PlainFileView from './PlainFileView.svelte'
    import PlainSettingsDialog from './PlainSettingsDialog.svelte'
    import PlainStartView from './PlainStartView.svelte'
    import SearchInFolderDialog from './SearchInFolderDialog.svelte'
    import UnsavedDialog from './UnsavedDialog.svelte'
    import { saveAsYouType } from '../save-as-you-type'
    import { NO_UNSAVED_COPIES, type UnsavedCopies, type UnsavedCopy, createUnsavedCopies, idbUnsavedCopyBackend } from '../unsaved-copies'
    import { UnsavedEdits } from '../unsaved-edits.svelte'

    let {
        id,
        name,
        handle,
        files: aloneFiles,
        onopenfolder,
        autosaveMs,
    }: {
        /** The folder's id in this device's registry: what its Layout is kept under. */
        id: string
        /** The folder's own name, which is also its name in its address. */
        name: string
        /** The folder. Absent when one file was opened on its own. */
        handle?: FolderHandle
        /**
         * Files opened on their own ([[Single File]]s), from the device's file manager: the system gave
         * EtherPK the files and not their folders. Each is a tab, with no address of its own, and the
         * bar above offers to open the folder of the one in front. A file added later opens as a tab.
         */
        files?: readonly SingleFileEntry[]
        /** Asked for by the bar a file opened on its own is shown under, for the file in front. */
        onopenfolder?: (file: FileHandle) => void
        /** Dev and end-to-end tests only: how long after an edit a save starts. */
        autosaveMs?: number
    } = $props()

    // A workspace serves one folder for its whole life: the route mounts a new one for another.
    // svelte-ignore state_referenced_locally
    const folderId = id
    // svelte-ignore state_referenced_locally
    const folderName = name
    // svelte-ignore state_referenced_locally
    const alone = aloneFiles !== undefined
    /** The tree of the files opened on their own, which takes more as they are opened. */
    let aloneTree: SingleFilesAdapter | null = null
    /** Each file opened on its own, by the name it has in that tree. */
    let aloneByName = $state.raw<ReadonlyMap<string, SingleFileEntry>>(new Map())
    /** What this folder's Layout, and everything else kept per workspace, is filed under. */
    const workspaceId = `plain-folder:${folderId}`

    /** The View kinds of a Plain Folder. `document` is the editor's, as in a graph, so its Commands find it. */
    const TREE_VIEW: ViewRef = { kind: 'file-tree', target: 'root' }
    const START_VIEW: ViewRef = { kind: 'plain-start', target: 'start' }
    const OUTLINE_VIEW: ViewRef = { kind: 'plain-outline', target: 'outline' }
    /** The Commands that show them. */
    const SHOW_FILES = 'plain.showFiles'
    const SHOW_OUTLINE = 'plain.showOutline'
    const SAVE = 'plain.save'
    const SAVE_ALL = 'plain.saveAll'

    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    const registry = createViewRegistry(contributions)
    registry.register({ kind: 'document', component: PlainDocumentView, title: (view) => baseName(view.target), icon: 'file-text' })
    // `asset` is the kind a graph gives a file in a tab of its own, and the kind the readers name when they open or retitle one.
    registry.register({ kind: 'asset', component: PlainFileView, title: (view) => baseName(view.target) })
    registry.register({ kind: 'file-tree', component: FileTreeView, naturalRegion: 'left-sidebar', title: () => 'File Explorer', icon: 'folder' })
    registerGitViews(registry)
    registry.register({ kind: 'plain-outline', component: OutlineView, naturalRegion: 'right-sidebar', title: () => 'Outline', icon: 'text-lines' })
    registry.register({ kind: 'plain-start', component: PlainStartView, title: () => folderName })
    /**
     * The graph's chords whose Commands this workspace has, and its own: Go to file where a graph
     * has Search. The Keyboard Shortcuts card lists exactly these, so it shows what works here.
     */
    const PLAIN_KEYBINDINGS: ShortcutBinding[] = [
        { key: 'Mod+K', command: 'plain.goToFile', label: 'Go to a file', group: 'Go to' },
        { key: 'Mod+P', command: 'plain.goToFile', label: 'Go to a file', group: 'Go to' },
        { key: 'Alt+F', command: 'plain.goToFile', label: 'Go to a file', group: 'Go to' },
        { key: 'Mod+Shift+F', command: 'plain.search', label: 'Search in the folder', group: 'Go to' },
        // A letter for each Sidebar View, as a graph's have. G is the Explorer's there.
        { key: 'Alt+G', command: SHOW_FILES, label: 'File Explorer', group: 'Sidebars' },
        ...GIT_KEYBINDINGS,
        { key: 'Alt+O', command: SHOW_OUTLINE, label: 'Outline', group: 'Sidebars' },
        // M for markdown. In a graph it is the Graph Map extension's, which a Plain Folder does not run.
        { key: 'Alt+M', command: SWITCH_EDITOR, label: 'Switch between the Markdown Editor and the Text Editor', group: 'Editor' },
        // VS Code's, as the saving is (ADR 0235). Save all is its Mac chord, since a two-key sequence is not one a table can hold.
        { key: 'Mod+S', command: SAVE, label: 'Save', group: 'File' },
        { key: 'Mod+Alt+S', command: SAVE_ALL, label: 'Save all', group: 'File' },
    ]
    const keybindings = createKeybindingTable([...PLAIN_KEYBINDINGS, ...APP_KEYBINDINGS.filter((binding) => binding.command !== 'search.open')])
    const shownBindings = $derived(keybindings.bindings.filter((binding) => commands.has(binding.command)))

    let container = $state<HTMLDivElement>()
    let controller = $state<LayoutController>()
    let mobileRenderer = $state<MobileRenderer>()
    let useMobile = $state(false)
    /**
     * The window has no buttons for Back and Forward: an installed web app, or a Native App. The
     * desktop toolbar then shows a pair of its own (PageHistoryButtons.svelte). A Plain Folder shows
     * no address beside them.
     */
    let installedDisplay = $state(false)
    $effect(() => subscribeAppInstall((install) => (installedDisplay = install.installed)))
    let ready = $state(false)
    let openError = $state<string | null>(null)
    let shortcutsOpen = $state(false)
    let conflict = $state.raw<PlainConflict | null>(null)
    let conflictError = $state<string | null>(null)
    let resolving = $state(false)
    let activePath = $state<string | null>(null)

    /** Each reached folder's name in the tree, by where it is: two files from one folder share it. */
    const reachNames = new Map<string, string>()

    /**
     * Put a file opened on its own into the tree, and answer its path there: the file alone at the top,
     * or inside the folder the desktop app reached for it (ADR 0234).
     */
    function placeAlone(tree: SingleFilesAdapter, entry: SingleFileEntry): string {
        const reach = entry.reach
        if (!reach) return tree.add(singleFileOf(entry.handle))
        const where = entry.folder?.displayPath ?? reach.folder.name
        let name = reachNames.get(where)
        if (name === undefined) {
            name = tree.addReach(reach.folder.name, treeAdapterFor(reach.folder), reach.readOnly)
            reachNames.set(where, name)
        }
        return `${name}/${reach.path}`
    }

    /** The file opened on its own that `path` is, or is in the reached folder of. */
    function aloneEntryOf(path: string | null): SingleFileEntry | null {
        if (path === null) return null
        const exact = aloneByName.get(path)
        if (exact) return exact
        const top = path.split('/')[0]
        for (const [name, entry] of aloneByName) if (entry.reach && name.split('/')[0] === top) return entry
        return null
    }

    /** The file in front, when files were opened on their own: what the bar above them is about. */
    const aloneInFront = $derived(alone ? (aloneEntryOf(activePath) ?? aloneByName.values().next().value ?? null) : null)
    /** The name of the file in front: a file opened from a link in a reached folder is named for itself. */
    const aloneFrontName = $derived.by(() => {
        // A file opened on its own is named as it is on disk, not as the tree numbers a second of one name.
        const opened = activePath === null ? undefined : aloneByName.get(activePath)
        if (opened) return opened.handle.name
        if (activePath !== null && aloneEntryOf(activePath)) return baseName(activePath)
        return aloneInFront?.handle.name ?? folderName
    })

    // A file opened while others are shown on their own joins them, as a tab of its own (ADR 0234).
    $effect(() => {
        const list = aloneFiles
        if (list) untrack(() => addOpenedFiles(list))
    })

    /** Add to the tree the files it does not have yet, and open each. The first ones are the tree's from the start. */
    function addOpenedFiles(list: readonly SingleFileEntry[]): void {
        if (!aloneTree) return
        const known = new Set([...aloneByName.values()].map((entry) => entry.handle))
        const added = list.filter((entry) => !known.has(entry.handle))
        if (added.length === 0) return
        const next = new Map(aloneByName)
        const names = added.map((entry) => {
            const name = placeAlone(aloneTree!, entry)
            next.set(name, entry)
            return name
        })
        aloneByName = next
        // The tree and Go to file list the files: read the listing again for the new ones.
        lookOver()
        if (names.length > 0) void openAloneFiles().catch((error: unknown) => console.error('[plain-folder] an opened file could not be shown', error))
    }

    /** The files opened on their own that have a tab already. */
    const aloneOpened = new Set<string>()

    /**
     * Give each file opened on its own a tab, once. Before the Layout is up nothing opens: the start
     * opens them all (`openFirstFile`). Answers the names it opened.
     */
    async function openAloneFiles(): Promise<string[]> {
        if (!controller || !store) return []
        const names = [...aloneByName.keys()].filter((name) => !aloneOpened.has(name))
        for (const name of names) {
            aloneOpened.add(name)
            await openFile(name)
        }
        return names
    }

    let listingEpoch = $state(0)
    let goToFileOpen = $state(false)
    let searchOpen = $state(false)
    let settingsOpen = $state(false)
    /** The Reset workspace confirmation is showing. */
    let resetOpen = $state(false)
    /** The folder's own settings (plain-settings.ts): the defaults until its hidden folder has been read. */
    let settings = $state.raw<PlainSettings>(DEFAULT_PLAIN_SETTINGS)
    let stateFolder: PlainStateFolder | undefined

    let favourites = $state.raw<string[]>([])

    /** Whether each edit is saved as it is made (save-as-you-type.ts), read as it is needed so a change applies at once. */
    const typing = () => saveAsYouType(personSettings())
    /** The files with unsaved edits, saving them and the question before they go (ADR 0235). */
    let unsaved = $state.raw<UnsavedEdits | null>(null)
    /** Copies of the unsaved edits, on this device. None for files opened on their own. */
    let copies: UnsavedCopies = NO_UNSAVED_COPIES
    /** The person answered the question about unsaved edits for this navigation: let it go. */
    let leavingAnswered = false

    /** Whether the file a tab shows has unsaved edits, so the tab wears a dot. */
    function tabIsUnsaved(panelId: string): boolean {
        const view = parseViewKey(panelId)
        return view.kind === 'document' && (unsaved?.has(view.target) ?? false)
    }
    $effect(() => {
        void unsaved?.paths
        refreshTabIndicators()
    })

    /** Save the file in front. */
    async function saveInFront(): Promise<void> {
        if (!unsaved || activePath === null) return
        await unsaved.save(activePath)
    }

    /** The files whose save failed, said once for the lot. */
    function sayNotSaved(paths: readonly string[]): void {
        if (paths.length === 0) return
        showNotice({ id: 'plain-not-saved', tone: 'error', text: `${paths.map(baseName).join(', ')} could not be saved, so ${paths.length === 1 ? 'it is' : 'they are'} still open with unsaved edits.` })
    }

    /** Put one copy's edits back into its file's buffer. False when the file has gone or cannot take them. */
    async function restoreCopy(folderTree: FolderTreeAdapter, folderStore: PlainFolderStore, copy: UnsavedCopy): Promise<boolean> {
        const there = await folderTree.stat(copy.path).catch(() => null)
        if (there?.kind !== 'file') return false
        folderStore.open(copy.path)
        await folderStore.whenReady(copy.path)
        return folderStore.restoreUnsaved(copy.path, copy.text, copy.base)
    }

    /** Give back the unsaved edits a copy kept from the last time the folder was open, each in its tab. */
    async function restoreCopies(): Promise<void> {
        if (!unsaved || !store || !tree || typing()) return
        const restored: string[] = []
        for (const copy of await copies.list()) {
            if (await restoreCopy(tree, store, copy)) {
                restored.push(copy.path)
                await openFile(copy.path)
            } else {
                // The file has gone, or cannot take its edits: the copy has nothing left to give back.
                copies.note(copy.path, null)
            }
        }
        if (restored.length === 0) return
        const count = restored.length === 1 ? '1 file' : `${restored.length} files`
        showNotice({
            id: 'plain-unsaved-copies',
            tone: 'info',
            text: `EtherPK kept your unsaved edits to ${count} from the last time this folder was open.`,
            actions: [{ label: 'Discard them', id: 'plain-discard-copies', run: () => { for (const path of restored) store?.revert(path) } }],
        })
    }

    /** Whether the file a tab shows is one of the folder's favourites, so the tab wears a star. */
    function tabIsFavourite(panelId: string): boolean {
        const view = parseViewKey(panelId)
        return (view.kind === 'document' || view.kind === 'asset') && favourites.includes(view.target)
    }
    // The desktop tabs are drawn outside Svelte: repaint their stars when the favourites change.
    $effect(() => {
        void favourites
        refreshTabIndicators()
    })

    async function toggleFavourite(path: string): Promise<void> {
        if (!stateFolder) throw new Error('the folder is not open')
        if (favourites.includes(path)) {
            await removeFavourite(stateFolder, path)
            favourites = favourites.filter((held) => held !== path)
        } else {
            await addFavourite(stateFolder, path)
            favourites = sortFavourites([...favourites, path])
        }
    }

    /** A favourite follows its file through a move in the tree. */
    async function moveFavourites(from: string, to: string): Promise<void> {
        const folder = stateFolder
        const moved = movedFavourites(favourites, from, to)
        if (!folder || moved.length === 0) return
        const was = new Set(moved.map((entry) => entry.was))
        favourites = sortFavourites([...favourites.filter((path) => !was.has(path)), ...moved.map((entry) => entry.now)])
        for (const entry of moved) {
            await addFavourite(folder, entry.now)
            await removeFavourite(folder, entry.was)
        }
    }

    async function setPastedFiles(placement: AssetPlacement): Promise<void> {
        if (!stateFolder) throw new Error('the folder is not open')
        await writePastedFiles(stateFolder, placement)
        settings = { ...settings, pastedFiles: placement }
    }
    /** The links a move in the tree broke, while the person is asked whether to mend them. */
    let linkRewrite = $state.raw<RewritePlan[] | null>(null)
    let linkRewriteOpen = $state(false)
    /** Every file of the folder, read in the background and again when the folder may have changed. */
    let files = $state.raw<readonly string[]>([])
    let filesTruncated = $state(false)
    let filesRead = $state(false)
    /** The directories that hold a graph of their own, from the same walk. */
    let graphFolders = $state.raw<readonly string[]>([])
    let index: FolderIndex | undefined

    let renderer: LayoutRenderer | undefined
    let tree = $state.raw<FolderTreeAdapter>()
    let store: PlainFolderStore | undefined
    let media: PlainMedia | undefined
    let generation: WorkspaceGeneration | undefined
    const layoutStore = createLocalLayoutStore()
    let saveTimer: ReturnType<typeof setTimeout> | undefined
    let disposed = false

    // The two Sidebars (ADR 0198): the File Explorer and Git in the Primary, chosen from the Activity Bar, and Outline
    // in the Secondary, each where the person's Sidebar Arrangement keeps it (ADR 0199).
    /** The buttons above the file tree, in their order: Go to file, then Search. */
    const FOLDER_BUTTONS = [
        { id: 'go-to-file', title: 'Go to file', icon: 'go-to-file', command: 'plain.goToFile' },
        { id: 'search', title: 'Search', icon: 'search', command: 'plain.search' },
    ] as const
    /** The shortcut a tooltip or a question names for a Command, or null: a phone has no keys to name. */
    const chord = (command: string | undefined) => (useMobile || !hasKeyboard() ? null : reopeningChord(keybindings.bindings, command, isApplePlatform()))
    const sidebars = createSidebars({
        settings: personSettings(),
        residents: () => [
            { kind: TREE_VIEW.kind, role: 'primary', fallback: () => TREE_VIEW, command: SHOW_FILES },
            // One file opened on its own has no folder, so no repository.
            { kind: GIT_VIEW.kind, role: 'primary', fallback: () => GIT_VIEW, command: SHOW_GIT, after: TREE_VIEW.kind, available: handle !== undefined },
            { kind: OUTLINE_VIEW.kind, role: 'secondary', fallback: () => OUTLINE_VIEW, command: SHOW_OUTLINE },
        ],
        controller: () => controller,
        renderer: () => renderer,
        name: (view) => registry.name(view),
        label: (view) => registry.label(view),
        icon: (view) => registry.icon(view),
        // The buttons above the file tree, under their names, on a phone: its top bar has neither, and
        // on a desktop they are at the toolbar's centre (ADR 0198, amended 2026-12-07).
        shortcuts: () => (useMobile ? FOLDER_BUTTONS : []),
        settingsButton: { title: 'Folder settings', command: 'plain.settings' },
        run: (command, args) => runFromButton(command, args),
        chord,
        settled: () => !disposed,
    })
    const activityBar = $derived(useMobile ? null : sidebars.bar())
    /** Run a Command of the folder's workspace from a button. */
    function runFromButton(command: string, args?: unknown): void {
        if (commands.has(command)) void commands.execute(command, args)
    }
    /** The desktop toolbar's centre: the same two buttons, where a graph has Search and Today's journal. */
    const toolbarActions = $derived<ToolbarAction[]>(FOLDER_BUTTONS.map(({ id, title, icon, command }) => ({ id, title, icon, chord: chord(command), run: () => runFromButton(command) })))

    /** The View a file opens in: the editor for text, a viewer for everything else. */
    const viewFor = (path: string): ViewRef => ({ kind: isEditableKind(fileKindOf(path)) ? 'document' : 'asset', target: path })
    const isFileView = (view: ViewRef) => view.kind === 'document' || view.kind === 'asset'

    /** Open a file in a tab, or beside the one in front. The path is taken as the folder spells it. */
    async function openFile(path: string, placement: LinkPlacement = 'tab'): Promise<void> {
        if (!controller || !store) return
        const canonical = (await store.canonicalPath(path)) ?? path
        if (disposed || !controller) return
        const view = viewFor(canonical)
        if (placement !== 'tab' && openBeside(controller, view, placement)) return
        // The start View has done its job once a file is open.
        controller.openView(view, { region: 'main' })
        if (controller.isOpen(START_VIEW)) controller.closeView(START_VIEW)
        controller.focusView(view)
    }

    /** Open `view` to the right of, or below, the tab in front. False when there is no room to, so it opens as a tab. */
    function openBeside(layout: LayoutController, view: ViewRef, placement: 'right' | 'below'): boolean {
        const source = layout.activeView()
        if (!source || !layout.canOpenBeside(source.panelId)) return false
        if (placement === 'right') layout.openViewToTheRight(view, source.panelId)
        else layout.openViewBelow(view, source.panelId)
        return true
    }

    /** Follow a markdown link from the file at `from`. */
    function openLink(from: string, href: string, placement: LinkPlacement): void {
        const target = resolveLink(from, href)
        if (target.kind === 'external') {
            window.open(href, '_blank', 'noopener,noreferrer')
            return
        }
        if (target.kind === 'outside') {
            showNotice({ id: 'plain-link', tone: 'error', text: `That link leads outside ${folderName}, so EtherPK cannot open it.` })
            return
        }
        void (async () => {
            const there = await store?.canonicalPath(target.path)
            if (there == null) {
                showNotice({ id: 'plain-link', tone: 'error', text: `No file is at ${target.path}.` })
                return
            }
            await openFile(there, placement)
            // A link to a heading lands on it, by the anchor a repository host gives the heading.
            if (target.fragment !== null && isEditableKind(fileKindOf(there))) {
                await store?.whenReady(there)
                const line = lineOfFragment(store?.open(there).getText() ?? '', target.fragment)
                if (line !== null) revealDocumentLine(there, line)
            }
        })()
    }

    /** The tabs showing files at or under `path`, with where each is. */
    function tabsUnder(path: string): Array<{ view: ViewRef; paneId: string; front: boolean }> {
        const out: Array<{ view: ViewRef; paneId: string; front: boolean }> = []
        for (const region of Object.values(controller?.serialize().model.regions ?? {})) {
            for (const pane of region.panes) {
                for (const instance of pane.views) {
                    const at = instance.view.target
                    if (isFileView(instance.view) && (at === path || at.startsWith(`${path}/`))) out.push({ view: instance.view, paneId: pane.id, front: pane.activePanelId === instance.panelId })
                }
            }
        }
        return out
    }

    /**
     * The tree moved an entry: each tab there is re-keyed to the new path, in the same Pane and in
     * front if it was. The new one opens before the old one closes, so a Pane the tab had to itself
     * is never emptied from under it. The store has already moved the open file, so its text and
     * unsaved edits are the same object under the new path.
     */
    function entryMoved(from: string, to: string): void {
        readGitSoon()
        void moveFavourites(from, to).catch((error: unknown) => console.warn('[plain-folder] a favourite could not follow its file', error))
        // A bookmarked line follows its file: the person marked the line, not the name.
        const moved = new Set(getBookmarks().map((bookmark) => bookmark.concept).filter((path) => path === from || path.startsWith(`${from}/`)))
        for (const path of moved) void renameBookmarkConcept(path, to + path.slice(from.length)).catch(() => {})
        fileEditors.moved(from, to)
        if (!controller) return
        for (const tab of tabsUnder(from)) {
            controller.openView({ kind: tab.view.kind, target: to + tab.view.target.slice(from.length) }, { activate: tab.front, paneId: tab.paneId })
            controller.closeView(tab.view)
        }
    }

    /** Every bookmark of the folder's PDFs and EBooks, which name a file by its bytes and its path. */
    const readerBookmarks = () => [...getPdfBookmarks(), ...getEbookBookmarks()]

    /**
     * Delete an entry of the folder, from the tree or from its reader's tab, and what the person
     * wrote on it (forget-deleted.ts). The bytes are read first and the items go last, so a delete
     * that fails removes nothing.
     */
    async function deleteFromFolder(path: string): Promise<void> {
        const [folderTree, folderStore, kept] = [tree, store, stateFolder]
        if (!folderTree || !folderStore || !kept) throw new Error('the folder is not open')
        // A file whose bytes cannot be read is still deleted, and what names its path still goes.
        const deleted = await readDeleted(folderTree, kept, path, readerBookmarks()).catch((): DeletedFiles => ({ path, hashes: new Map() }))
        await deleteEntry(folderTree, folderStore, path)
        entryRemoved(path)
        // The tab's reader has written what it held by the time its view is gone.
        await tick()
        try {
            await forgetOnFiles(folderTree, kept, deleted)
        } catch (error) {
            // The file is gone either way. What is left in the folder belongs to no file.
            console.warn('[plain-folder] could not remove what was written on a deleted file', error)
        }
    }

    async function forgetOnFiles(folderTree: FolderTreeAdapter, kept: PlainStateFolder, deleted: DeletedFiles): Promise<void> {
        const left = await forgetDeleted(folderTree, kept, deleted, readerBookmarks())
        // The folder may have closed meanwhile, and the lists may be the next graph's.
        if (disposed) return
        const goes = (bookmark: { hash: string; target: string }) => bookmarkGoes(bookmark, deleted, left)
        const inDeleted = (gone: string) => isUnder(gone, deleted.path)
        // All asked for before the first is waited on: each is bound to the list that is open now.
        await Promise.all([
            removePdfBookmarksAt(getPdfBookmarks().filter(goes).map((bookmark) => bookmark.id)),
            removeEbookBookmarksAt(getEbookBookmarks().filter(goes).map((bookmark) => bookmark.id)),
            removeBookmarksOnConcepts(getBookmarks().map((bookmark) => bookmark.concept).filter(inDeleted)),
        ])
        for (const favourite of favourites.filter(inDeleted)) await removeFavourite(kept, favourite)
        favourites = favourites.filter((favourite) => !inDeleted(favourite))
        for (const hash of deleted.hashes.keys()) {
            if (left.hasHash(hash)) continue
            pdfDeviceMemory().forgetPdf(workspaceId, hash)
            ebookDeviceMemory().forgetEbook(workspaceId, hash)
        }
    }

    /** The tree removed an entry: its tabs close, and an emptied main region shows the start View again. */
    function entryRemoved(path: string): void {
        readGitSoon()
        if (!controller) return
        const tabs = tabsUnder(path)
        const remaining = controller.serialize().model.regions.main.panes.flatMap((pane) => pane.views).length - tabs.length
        if (remaining <= 0) controller.openView(START_VIEW, { region: 'main' })
        for (const tab of tabs) controller.closeView(tab.view)
        // Once no tab shows the file, which would otherwise change editors as it closes.
        fileEditors.removed(path)
    }

    /**
     * Open the graph kept in a directory of this folder as the graph it is, in the graph workspace.
     * It is registered as any chosen Graph Folder is, or found if this device already has it.
     */
    async function openAsGraph(path: string): Promise<void> {
        try {
            const handle = await tree?.directoryHandle?.(path)
            if (!handle) throw new Error('this browser cannot reach that directory by itself')
            const outcome = await openChosenFolder(handle, createIdbGraphRegistry())
            if (outcome.kind === 'refused') {
                showNotice({ id: 'plain-open-graph', tone: 'error', text: outcome.message })
                return
            }
            await goto(graphUrl(graphAddressOf(outcome.graph)), { state: chosenGraphState(outcome.graph) })
        } catch (error) {
            showNotice({ id: 'plain-open-graph', tone: 'error', text: `Could not open ${baseName(path)} as a graph: ${error instanceof Error ? error.message : String(error)}` })
        }
    }

    /**
     * After a move in the tree: find the links it broke, and ask before writing them. The folder is
     * read again first, so the plan sees the files where they now are.
     */
    async function offerLinkRewrite(move: Move): Promise<void> {
        if (!tree || !index) return
        try {
            await index.refresh()
            const plans = await planRewrites(tree, index.files(), move)
            if (plans === null) {
                showNotice({ id: 'plain-links', tone: 'info', text: 'This folder has too many markdown files for EtherPK to check their links after the move.' })
                return
            }
            if (plans.length === 0) return
            linkRewrite = plans
            linkRewriteOpen = true
        } catch (error) {
            console.warn('[plain-folder] the links could not be checked after a move', error)
        }
    }

    async function applyLinkRewrite(): Promise<void> {
        const plans = linkRewrite
        linkRewrite = null
        if (!plans || !tree || !store) return
        const outcome = await applyRewrites(tree, store, plans)
        showNotice({ id: 'plain-links', tone: outcome.skipped.length === 0 ? 'info' : 'error', text: describeRewrite(plans, outcome) })
    }

    const linkRewriteMessage = $derived(rewriteQuestion(linkRewrite ?? []))

    /**
     * What a PDF's or an EBook's reader asks of the folder: where its highlights are kept, and to
     * rename or delete the file it shows, which here is a move or a removal in the tree.
     */
    function readerFileService(folderTree: FolderTreeAdapter, folderStore: PlainFolderStore, kept: PlainStateFolder): PdfGraphService {
        return {
            state: createPlainPdfStateHost({ folder: kept, folderId: workspaceId, memory: pdfDeviceMemory() }),
            backend: 'folder',
            plain: true,
            notesGoingWith: (target) => notesGoingWith(folderTree, kept, target),
            async deleteAsset(target) {
                await deleteFromFolder(target)
                lookOver()
                return { deleted: true }
            },
            async renameAsset(target, name) {
                const to = await moveEntry(folderTree, folderStore, target, joinPath(dirOf(target), name))
                entryMoved(target, to)
                lookOver()
                // The bookmarks that named the file by its old path follow it.
                await followPdfRename(target, to, baseName(to)).catch(() => {})
                await followEbookRename(target, to, baseName(to)).catch(() => {})
                if (to !== target) void offerLinkRewrite({ from: target, to })
                return { target: to, name: baseName(to) }
            },
            keptOnDevice: async () => true,
            setKeptOnDevice: async () => {},
        }
    }

    /** Which editor each text file opens in (ADR 0204): the person's, and this device's, never the folder's. */
    const fileEditors = createFileEditors({ folderId, settings: personSettings(), storage: localStorage })
    let treeTarget = $state.raw<{ path: string } | null>(null)

    const profile: PlainProfile = {
        openLink,
        resolveMedia: (from, ref) => media?.resolve(from, ref) ?? Promise.resolve(null),
        // A file of a graph kept inside the folder is that graph's to change, so it is shown, not edited,
        // and so is a file opened on its own from a Local Mirror, which the mirror writes over.
        readOnly: (path) => store?.stateOf(path)?.readOnly != null || directoryHolding(graphFolders, path) !== null || aloneEntryOf(path)?.folder?.kind === 'mirror',
        textOnly: (path) => fileEditors.editorOf(path) === 'text',
        suggestPaths: (from, query) => suggestPaths(from, files, query),
        assets: (from) => createPlainAssetStore(tree!, media!, () => from, () => settings.pastedFiles),
        remoteImages: createRemoteImageTrust(folderId, localStorage),
    }

    const session: PlainSession = {
        id: folderId,
        name: folderName,
        get tree() {
            return tree!
        },
        get store() {
            return store!
        },
        get media() {
            return media!
        },
        get activePath() {
            return activePath
        },
        get listingEpoch() {
            return listingEpoch
        },
        get graphFolders() {
            return graphFolders
        },
        editors: fileEditors,
        get switchEditorChord() {
            return chord(SWITCH_EDITOR)
        },
        showInTree(path) {
            sidebars.reveal(TREE_VIEW.kind)
            treeTarget = { path }
        },
        get treeTarget() {
            return treeTarget
        },
        openAsGraph,
        openFile,
        listingChanged: () => {
            lookOver()
            readGitSoon()
        },
        entryMoved,
        notesGoingWith: async (path) => (tree && stateFolder ? notesGoingWith(tree, stateFolder, path) : null),
        deleteEntry: deleteFromFolder,
        linksMayHaveBroken: (from, to) => void offerLinkRewrite({ from, to }),
        get favourites() {
            return favourites
        },
        toggleFavourite,
        get unsaved() {
            return unsaved
        },
    }

    /** The Layout a folder opens with the first time: the tree on the left, the start View in the middle. */
    function freshLayout(): SerializedLayout {
        const pane = (view: ViewRef) => ({ id: `pane-${viewKey(view)}`, views: [{ panelId: viewKey(view), view }], activePanelId: viewKey(view) })
        const model: LayoutModel = createEmptyModel()
        model.regions['left-sidebar'] = { panes: [pane(TREE_VIEW)], collapsed: useMobile }
        model.regions.main = { panes: [pane(START_VIEW)], collapsed: false }
        model.regions['right-sidebar'] = { panes: [pane(OUTLINE_VIEW)], collapsed: true }
        model.activePanelId = viewKey(START_VIEW)
        // Written for the Primary Sidebar on the left, and turned for a person who keeps it on the right.
        return sidebars.binding.orient({ version: LAYOUT_VERSION, model })
    }

    function scheduleSave(): void {
        clearTimeout(saveTimer)
        saveTimer = setTimeout(() => saveLayout(), 300)
    }
    function saveLayout(): void {
        clearTimeout(saveTimer)
        if (controller && !alone) void layoutStore.save(workspaceId, controller.serialize())
    }

    /** The file in front of the main region, mirrored for the tree and the address bar. */
    function noteActive(): void {
        const inFront = viewInFront()
        activePath = inFront && isFileView(inFront) ? inFront.target : null
        // The Commit history and a diff have no address of their own, so the address stays the file's.
        // Opened from a phone's drawer, they are in front before the drawer's history entry is taken
        // back, and that Back must find the address it left (overlay-history.ts).
        if (!(inFront && isRepositoryView(inFront))) addressPath = activePath
        syncAddress()
    }

    /** The View in front of the main region, if any. */
    function viewInFront(): ViewRef | undefined {
        const front = controller?.frontPanelOf('main') ?? null
        const instances = controller?.serialize().model.regions.main.panes.flatMap((pane) => pane.views) ?? []
        return front === null ? undefined : instances.find((instance) => instance.panelId === front)?.view
    }

    /** The file the address names: the one in front, or the one before a View of the repository was put in front. */
    let addressPath: string | null = null

    /** The file an address asked for and the Layout has not shown yet: the address is not rewritten meanwhile. */
    let following: string | null = null
    /**
     * The address this workspace last put in the address bar, or found there. Kept here rather than
     * read back from the bar, which a shallow push changes a moment after it is asked to: read too
     * soon, the old address made every Layout change push the same file again.
     */
    let addressed = ''

    /** Keep the address on the file in front, so a reload, Back and a copied link return to it. */
    function syncAddress(): void {
        // A file opened on its own has no address: the browser gave it once, to this page.
        if (alone) return
        if (!ready || following !== null) return
        const wanted = addressPath === null ? plainFolderUrl(folderName) : plainFileUrl(folderName, addressPath)
        if (addressed === wanted) return
        const from = parsePlainUrl(addressed)
        addressed = wanted
        // The first file opened from the bare folder address replaces it; after that each file is a step Back can undo.
        if (from?.path == null) replaceState(wanted + window.location.search, page.state)
        else pushState(wanted + window.location.search, page.state)
    }

    // A navigation in the app to another file of this folder keeps the workspace, which the route's
    // layout holds: a file opened from the device that is in this folder (ADR 0234), a link to it.
    afterNavigate(() => {
        if (ready) followAddress()
    })

    /** Whether an address is this workspace's own: a file of this folder, or the files opened on their own. */
    function staysHere(url: URL): boolean {
        if (alone) return url.pathname === window.location.pathname
        return parsePlainUrl(url.pathname)?.name === folderName
    }

    // Leaving the folder for another page of the app closes its tabs: unsaved edits are asked about
    // first (ADR 0235). A page unloading is the browser's own question (`beforeunload`).
    beforeNavigate((navigation) => {
        if (leavingAnswered || navigation.willUnload || !navigation.to || staysHere(navigation.to.url)) return
        if (!unsaved || typing() || unsaved.paths.length === 0) return
        navigation.cancel()
        const to = navigation.to.url
        void unsaved.ask(unsaved.paths).then((answer) => {
            if (answer === 'cancelled') return
            leavingAnswered = true
            void goto(to)
        })
    })

    /** Open what the address names, when it is not already in front: Back, Forward or a pasted link. */
    function followAddress(): void {
        if (alone) return
        addressed = window.location.pathname
        const path = parsePlainUrl(addressed)?.path ?? null
        if (path === null || path === activePath || path === addressPath || path === following) return
        // Until that file is in front, the Layout's own changes must not write the old file's
        // address back over the one being followed.
        following = path
        void openFile(path).finally(() => {
            if (following === path) following = null
            noteActive()
        })
    }

    async function waitForSize(element: HTMLElement): Promise<void> {
        for (let i = 0; i < 20 && (element.clientHeight === 0 || element.clientWidth === 0); i++) {
            await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
        }
    }

    /** The phone's renderer, or null when the workspace closed or turned desktop while it loaded. */
    async function phoneRenderer(): Promise<LayoutRenderer | null> {
        const { createMobileRenderer } = await import('#lib/layout/renderers/mobile-renderer.svelte.js')
        if (disposed || !useMobile) return null
        mobileRenderer = createMobileRenderer(registry, { onActiveViewChange: () => noteActive() })
        return mobileRenderer
    }

    /** The desktop's renderer, once its container has a size. Null when the workspace closed or turned phone meanwhile. */
    async function desktopRenderer(): Promise<LayoutRenderer | null> {
        const { createDockviewRenderer } = await import('#lib/layout/renderers/dockview-adapter.js')
        if (disposed || useMobile || !container) return null
        mobileRenderer = undefined
        await waitForSize(container)
        if (disposed || useMobile || !container) return null
        return createDockviewRenderer({
            container,
            registry,
            onGeometryChange: () => {
                scheduleSave()
                sidebars.binding.noteLayoutChanged()
            },
            favouriteFor: tabIsFavourite,
            unsavedFor: tabIsUnsaved,
            onActiveViewChange: (view) => {
                if (view) controller?.notePanelActivated(viewKey(view))
                noteActive()
            },
            onViewClosed: (panelId) => controller?.forgetClosedView(panelId),
            onCloseRequested: (panelId) => sidebars.closeTab(panelId, () => controller?.closePanel(panelId)),
            onViewMoved: () => controller?.noteRendererChanged(),
        })
    }

    async function mountPresenter(model?: LayoutModel): Promise<void> {
        // Files opened on their own start as they are each time: a Layout kept for them would name files
        // that were opened some other day.
        const initial = model ? { version: LAYOUT_VERSION, model } : ((alone ? null : await layoutStore.load(workspaceId)) ?? freshLayout())
        if (disposed) return
        const made = useMobile ? await phoneRenderer() : await desktopRenderer()
        if (!made) return
        renderer = made
        controller = createLayoutController({
            renderer,
            registry,
            defaultLayoutFactory: freshLayout,
            regionFor: (kind) => sidebars.binding.regionForKind(kind),
            // The person's tab limit: a tab that opens over it closes the tabs used longest ago.
            tabLimit: () => tabLimitOf(personSettings()),
            onChange: () => {
                scheduleSave()
                sidebars.binding.noteLayoutChanged()
                noteActive()
            },
        })
        // Before restore(): it mounts the Views, and they read the Layout in their own mount.
        if (generation !== undefined) updateWorkspaceServices(generation, { layout: controller })
        // The bookmark sections and the readers open a tab through the controller in front.
        setActiveLayoutController(controller)
        controller.restore(initial)
        // The tree and the Outline are the Sidebars' Views, each where the person keeps it (ADR 0199).
        sidebars.attach(controller)
    }

    /** Take the Layout down, for another presenter or a fresh Layout to be put up in its place. */
    function takeDownPresenter(): void {
        sidebars.detach()
        renderer?.destroy?.()
        controller = undefined
        renderer = undefined
        mobileRenderer = undefined
    }

    /**
     * Before a Native App's window closes: write every edit, and name the files that cannot be written.
     * When the person saves, they were asked first (`askBeforeLeaving`), and nothing is written here.
     */
    async function saveBeforeLeaving(): Promise<string | null> {
        saveLayout()
        if (!typing()) return null
        await store?.flushAll()
        const unsaved = store?.unsavedPaths() ?? []
        return unsaved.length === 0 ? null : `Your latest edits to ${unsaved.map(baseName).join(', ')} could not be saved, and closing loses those edits.`
    }

    /**
     * Reset workspace, confirmed: what a folder opens with the first time, over a fresh presenter,
     * with the person's Sidebar Arrangement back at its defaults (ADR 0199). An edit not yet saved
     * is written first. One that cannot be saved stays in the store, as when a tab closes, and the
     * store says so itself.
     */
    async function resetWorkspace(): Promise<void> {
        resetOpen = false
        // The tabs close, so their unsaved edits are asked about first.
        if (unsaved && !typing() && (await unsaved.ask(unsaved.paths)) === 'cancelled') return
        await inLayoutTurn(async () => {
            if (!controller || !tree) return
            await store?.flushAll().catch((error: unknown) => console.warn('[plain-folder] a file could not be saved before the reset', error))
            if (disposed) return
            takeDownPresenter()
            sidebars.binding.reset()
            // Replaced, not pushed: Back must not return to an address whose tab is now closed. A
            // file still being followed from the address is not wanted either.
            following = null
            if (!alone) {
                addressed = plainFolderUrl(folderName)
                replaceState(addressed + window.location.search, page.state)
            }
            await tick()
            await mountPresenter(freshLayout().model)
            if (disposed) return
            noteActive()
            await openFirstFile(tree)
            saveLayout()
            showNotice({ id: RESET_NOTICE, tone: 'info', text: 'Workspace reset' })
        }).catch((error: unknown) => {
            console.warn('[plain-folder] the workspace could not be reset', error)
            showNotice({ id: RESET_NOTICE, tone: 'error', text: `The workspace could not be reset (${error instanceof Error ? error.message : String(error)}). Reload the page to open the folder again.` })
        })
    }
    const RESET_NOTICE = 'plain-workspace-reset'

    /** Put the same Layout up again on the other presenter, when the window crosses the phone's width. */
    async function switchPresenter(mobile: boolean): Promise<void> {
        await inLayoutTurn(async () => {
            if (mobile === useMobile) return
            const snapshot = controller?.serialize().model
            takeDownPresenter()
            useMobile = mobile
            await tick()
            await mountPresenter(snapshot)
        })
    }

    /**
     * One at a time: putting a Layout up waits on an import and on the container's size, and a
     * second one started in between would leave two over one container.
     */
    let layoutTurn: Promise<void> = Promise.resolve()
    function inLayoutTurn(work: () => Promise<void>): Promise<void> {
        const turn = layoutTurn.then(() => (disposed ? undefined : work()))
        layoutTurn = turn.catch(() => {})
        return turn
    }

    /** Look the folder over now: the tree changed something in it. */
    function lookOver(): void {
        rescan(null).catch((error: unknown) => console.warn('[plain-folder] a pass over the folder failed; the next one tries again', error))
    }

    /** Compare the open files and the listing with the folder, one pass after another (folder-rescan.ts says when). */
    let lastPass: Promise<void> = Promise.resolve()
    function rescan(changed: ChangedPaths): Promise<void> {
        const pass = lastPass.then(() => compareWithFolder(changed))
        lastPass = pass.catch(() => {})
        return pass
    }

    async function compareWithFolder(changed: ChangedPaths): Promise<void> {
        if (!store || disposed) return
        try {
            await store.reconcile()
        } finally {
            // A change to files that are open, and still there, adds and removes no name. That is every
            // save of the app's own, which a watch reports too, and the whole folder is not walked for it.
            if (!onlyOpenFiles(changed, store)) {
                listingEpoch++
                void index?.refresh()
            }
        }
    }

    function onlyOpenFiles(changed: ChangedPaths, files: PlainFolderStore): boolean {
        return changed !== null && [...changed].every((path) => {
            const state = files.stateOf(path)
            return state !== null && state.loaded && !state.removedElsewhere && !state.missing
        })
    }

    async function resolveConflict(choice: 'keep-mine' | 'take-disk'): Promise<void> {
        if (!store || !conflict || resolving) return
        resolving = true
        conflictError = null
        const settling = conflict
        try {
            await store.resolveConflict(settling.path, choice)
            // The store may have shown a newer version in the meantime: only this one is settled.
            if (conflict === settling) conflict = null
        } catch (error) {
            const what = choice === 'keep-mine' ? 'save your version to the file' : 'read the version from the folder'
            conflictError = `Could not ${what}: ${error instanceof Error ? error.message : String(error)}. Try again.`
        } finally {
            resolving = false
        }
    }

    /** Read the repository again a moment after the folder changed here: saves come in runs. */
    let gitTimer: ReturnType<typeof setTimeout> | undefined
    function readGitSoon(): void {
        clearTimeout(gitTimer)
        gitTimer = setTimeout(() => void gitWorkspace.current?.session.refresh(), 400)
    }

    /** Git for the folder (ADR 0201): its session, and how the Views reach this workspace. */
    function openGit(folder: FileSystemDirectoryHandle, folderTree: FolderTreeAdapter, folderStore: PlainFolderStore): () => void {
        return openGitWorkspace({
            handle: folder,
            name: folderName,
            host: {
                id: workspaceId,
                async settle() {
                    // Git works on the files as they are on disk. Edits saved as typed are written first;
                    // edits the person has not saved are theirs to save, so Git waits for them (ADR 0235).
                    if (typing()) await folderStore.flushAll()
                    const stuck = folderStore.openPaths().find((path) => folderStore.stateOf(path)?.conflict != null)
                    if (stuck !== undefined) return `Finish the conflict in ${baseName(stuck)} first.`
                    const unsaved = folderStore.openPaths().find((path) => folderStore.stateOf(path)?.dirty === true)
                    if (unsaved === undefined) return null
                    return typing() ? `${baseName(unsaved)} could not be saved. Save it first.` : `${baseName(unsaved)} has unsaved edits. Save it first.`
                },
                changed: () => lookOver(),
            },
            labelOf: (path) => ({ title: baseName(path), detail: dirOf(path) }),
            openFile(path) {
                void openFile(path)
                return true
            },
            openHistory: () => void commands.execute(SHOW_COMMIT_HISTORY),
            openDiff: (target) => {
                controller?.openView(gitDiffView(diffKey(target)), { region: 'main' })
                if (controller?.isOpen(START_VIEW)) controller.closeView(START_VIEW)
            },
            async readWorking(path) {
                // An open file's text, unsaved edits included. Any other from the folder.
                const held = folderStore.openPaths().includes(path) ? folderStore.open(path).getText() : null
                if (held !== null) return held
                try {
                    const { bytes } = await folderTree.read(path)
                    const blob = blobOf(bytes)
                    return blob.kind === 'text' ? blob.text : null
                } catch {
                    return null
                }
            },
            isProtected: async () => false,
        })
    }

    /** The folder, or the files opened on their own, as a tree. */
    function openTree(): FolderTreeAdapter {
        if (alone) {
            aloneTree = singleFilesTreeFor([])
            aloneByName = new Map(untrack(() => aloneFiles ?? []).map((entry) => [placeAlone(aloneTree!, entry), entry]))
            return aloneTree
        }
        if (handle) return treeAdapterFor(handle)
        throw new Error('no folder was given')
    }

    /**
     * What is in front when the workspace opens with no file named by its address or kept in its
     * Layout: the files opened on their own, each a tab, or a folder's README.
     */
    async function openFirstFile(folder: FolderTreeAdapter): Promise<void> {
        if (alone) {
            // The last one opened is in front, as it is for a file opened later.
            await openAloneFiles()
            return
        }
        if (following !== null || activePath !== null) return
        if ((await folder.stat('README.md'))?.kind === 'file') await openFile('README.md')
    }

    /** Start following the folder's unsaved edits and keeping their copies. Returns a function that stops. */
    function followUnsaved(folderStore: PlainFolderStore): () => void {
        copies = alone ? NO_UNSAVED_COPIES : createUnsavedCopies(folderId, idbUnsavedCopyBackend())
        unsaved = new UnsavedEdits({ store: folderStore, copies, saveAsYouType: typing, onNotSaved: sayNotSaved })
        const stop = unsaved.attach()
        if (!dev) return stop
        // The random UI rules read what the store holds unsaved against the tabs' dots (ADR 0235).
        const hooked = window as unknown as { __etherpkPlainUnsaved?: () => { paths: string[]; asYouType: boolean } }
        const read = () => ({ paths: folderStore.unsavedPaths(), asYouType: typing() })
        hooked.__etherpkPlainUnsaved = read
        return () => {
            stop()
            if (hooked.__etherpkPlainUnsaved === read) delete hooked.__etherpkPlainUnsaved
        }
    }

    onMount(() => {
        const detach: Array<() => void> = []
        useMobile = prefersMobileLayout()
        void (async () => {
            try {
                tree = openTree()
                // The folder is read once here, so a folder that cannot be read says so before anything mounts.
                await tree.list('')
                if (disposed) return
                store = createPlainFolderStore(tree, {
                    autosaveMs,
                    saveAsYouType: typing,
                    onConflict: (raised) => {
                        conflict = raised
                        conflictError = null
                    },
                    onSaveError: (path, error) => {
                        console.warn(`[plain-folder] could not save "${path}"`, error)
                        showNotice({ id: `plain-save:${path}`, tone: 'error', text: describeFilesystemSaveFailure(error, baseName(path)) })
                    },
                })
                detach.push(followUnsaved(store))
                media = createPlainMedia(tree)
                index = createFolderIndex(tree)
                const kept = createPlainStateFolder(tree, {
                    // The one thing EtherPK adds to the folder, said once, when it is first added.
                    onFirstWrite: () =>
                        showNotice({
                            id: 'plain-state-folder',
                            tone: 'info',
                            text: `EtherPK created a hidden .etherpk folder in ${folderName}, where it keeps your highlights and bookmarks. Commit it to share them, or leave it out.`,
                        }),
                })
                // Read first, opened together below. The lists are the tab's own, one for whichever graph
                // or folder is open, so a folder left while it is being read must open none of them:
                // its clean-up has run, and the next graph's lists may be open in their place.
                const read = {
                    lines: sanitizeBookmarks(await readList(kept, LINE_BOOKMARKS)),
                    pdfs: sanitizePdfBookmarks(await readList(kept, PDF_BOOKMARKS)),
                    ebooks: sanitizeEbookBookmarks(await readList(kept, EBOOK_BOOKMARKS)),
                    words: await readDictionary(kept),
                    settings: await readPlainSettings(kept),
                    favourites: await readFavourites(kept),
                }
                if (disposed) return
                stateFolder = kept
                settings = read.settings
                favourites = read.favourites
                // The lines, pages and places bookmarked in the folder's files: the same lists a graph has.
                const lineBookmarks = setBookmarks(read.lines, listPersist(kept, LINE_BOOKMARKS))
                detach.push(() => void lineBookmarks.close())
                detach.push(openPlainSpelling(kept, workspaceId, read.words))
                // The bullets folded in the folder's files, kept on this device as a graph's are.
                const folds = browserFoldMemory(workspaceId)
                setActiveFoldMemory(folds)
                detach.push(() => {
                    releaseActiveFoldMemory(folds)
                    folds.dispose()
                })
                setPdfBookmarks(read.pdfs, listPersist(kept, PDF_BOOKMARKS))
                setEbookBookmarks(read.ebooks, listPersist(kept, EBOOK_BOOKMARKS))
                detach.push(resetPdfBookmarks, resetEbookBookmarks, registerAssetViewers(contributions))
                const readerFiles = readerFileService(tree, store, kept)
                detach.push(
                    index.onChange(() => {
                        files = index!.files()
                        graphFolders = index!.graphFolders()
                        filesTruncated = index!.truncated()
                        filesRead = true
                    }),
                )

                generation = publishWorkspaceServices({
                    graphId: workspaceId,
                    health: createWorkspaceHealth(),
                    store,
                    // No size hint on a pasted picture: `|800` in the alt text is EtherPK's own, and
                    // other tools would show it as words.
                    settings: { defaultMaxImageDisplaySize: IMAGE_DISPLAY_SIZE_OFF },
                    commands,
                    contributions,
                    keybindings,
                    events: createEventBus(workspaceId),
                    plain: profile,
                    pdf: readerFiles,
                    ebook: { state: createPlainEbookStateHost({ folder: kept, folderId: workspaceId, memory: ebookDeviceMemory() }) },
                    retitleView: (panelId, title) => renderer?.setTitle?.(panelId, title),
                })
                plainSession.set(session)
                // Git reads a folder through a browser's handle. An installed app's folder has none.
                const gitHandle = handle ? browserHandleOf(handle) : null
                if (gitHandle) {
                    const opened = store
                    detach.push(openGit(gitHandle, tree, opened))
                    // A file that was saved, reloaded or removed may have changed its state.
                    detach.push(
                        opened.onStateChanged((path) => {
                            if (opened.stateOf(path)?.dirty !== true) readGitSoon()
                        }),
                        () => clearTimeout(gitTimer),
                    )
                }

                commands.register('layout.toggleSidebar', () => {
                    sidebars.toggle('left')
                })
                commands.register('layout.toggleBacklinks', () => {
                    sidebars.toggle('right')
                })
                commands.register(SHOW_FILES, () => {
                    sidebars.reveal(TREE_VIEW.kind)
                })
                if (handle) {
                    commands.register(SHOW_GIT, () => {
                        sidebars.reveal(GIT_VIEW.kind)
                    })
                    commands.register(SHOW_COMMIT_HISTORY, () => {
                        controller?.openView(COMMIT_HISTORY_VIEW, { region: 'main' })
                        if (controller?.isOpen(START_VIEW)) controller.closeView(START_VIEW)
                    })
                }
                commands.register(SHOW_OUTLINE, () => {
                    sidebars.reveal(OUTLINE_VIEW.kind)
                })
                commands.register('help.openShortcuts', () => {
                    shortcutsOpen = true
                })
                commands.register('plain.goToFile', () => {
                    goToFileOpen = true
                })
                commands.register('plain.search', () => {
                    searchOpen = true
                })
                commands.register(WORKSPACE_RESET, () => {
                    resetOpen = true
                })
                commands.register('plain.settings', () => {
                    settingsOpen = true
                })
                commands.register(SAVE, () => {
                    void saveInFront()
                })
                commands.register(SAVE_ALL, () => {
                    void unsaved?.saveAll().then(sayNotSaved)
                })
                // The phone strip offers Search wherever this Command exists; here it finds a file.
                commands.register('search.open', () => {
                    goToFileOpen = true
                })
                detach.push(
                    registerFindCommands(commands),
                    registerEditorCommands(commands, contributions, { plain: true }),
                    registerLinkCommands(commands, contributions, { onError: (text) => showNotice({ id: 'plain-link', tone: 'error', text }) }),
                    registerPasteCommands(commands, contributions),
                    registerPrintCommands(
                        commands,
                        contributions,
                        plainPrinting({
                            store: () => store ?? null,
                            // No extension runs in a Plain Folder, and no map is drawn. A diagram is.
                            environment: async () => {
                                const { createBrowserPublishEnvironment } = await import('#lib/document/publish/host/browser-environment.js')
                                return createBrowserPublishEnvironment({ graphTheme: async () => null })
                            },
                            isMarkdown: (path) => fileEditors.editorOf(path) === 'markdown',
                            file: async (path, reference) => (await media?.resolve(path, reference))?.url ?? null,
                            remoteImages: () => profile.remoteImages.allowed(),
                            nameOf: (path) => baseName(path).replace(/\.(md|markdown)$/i, ''),
                            front: () => (controller ? (mainViewInFront(controller.serialize().model)?.view ?? null) : null),
                        }),
                    ),
                    registerBlockCommands(commands, contributions),
                    registerTabCommands(commands, contributions, { controller: () => controller, confirmClose: sidebars.confirmClose }),
                    registerSidebarCommands(commands, contributions, {
                        binding: sidebars.binding,
                        controller: () => controller,
                        name: (view) => registry.name(view),
                        icon: (view) => registry.icon(view),
                        confirmHide: sidebars.confirmHide,
                    }),
                    registerSpellingCommands(commands, contributions),
                    registerFileEditorCommands(commands, contributions, { editors: fileEditors, activePath: () => activePath }),
                    registerBookmarkCommands(commands, contributions, {
                        openDocumentAtLine: (path, line) =>
                            void openFile(path).then(() => {
                                revealDocumentLine(path, line)
                            }),
                        revealSidebar: () => {
                            sidebars.reveal(TREE_VIEW.kind)
                        },
                        onError: (text) => showNotice({ id: 'plain-bookmarks', tone: 'error', text }),
                    }),
                    registerAugmentationRenderers(contributions),
                    registerHistoryStepCommands(commands, contributions),
                    attachKeybindings(commands, keybindings.bindings),
                    watchMobileLayout((mobile) => void switchPresenter(mobile)),
                )

                await tick()
                await mountPresenter()
                if (disposed) return
                ready = true
                // After the folder is on screen: the walk never holds up opening it.
                void index.refresh()
                // The address may name a file: open it. With none, the Layout's own file stays in
                // front, and a folder opened for the first time leads with its README.
                followAddress()
                noteActive()
                await openFirstFile(tree)
                await restoreCopies()
            } catch (error) {
                console.warn('[plain-folder] the folder could not be opened', error)
                openError = error instanceof Error ? error.message : String(error)
            }
        })()

        // Back and Forward between two files of this folder change the address without a navigation.
        const onPopState = () => {
            if (ready) followAddress()
        }
        window.addEventListener('popstate', onPopState)
        const onPageHide = () => {
            saveLayout()
            // A page going may never come back: what the person has not saved is kept as copies.
            if (typing()) void store?.flushAll()
            else void unsaved?.keepCopies()
        }
        // The last event a phone reliably sends, and one a page has time to act on.
        const onHidden = () => {
            if (document.visibilityState === 'hidden') onPageHide()
        }
        document.addEventListener('visibilitychange', onHidden)
        // A write started as the page goes is dropped with it, so the browser asks first (GraphWorkspace
        // says more). A Native App's shell waits for the page instead.
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            if (isNativeApp() || (store?.unsavedPaths().length ?? 0) === 0) return
            // The browser's own "Leave site?" is the only question a tab can ask as it closes.
            if (typing()) void store?.flushAll()
            else void unsaved?.keepCopies()
            event.preventDefault()
        }
        window.addEventListener('beforeunload', onBeforeUnload)
        const stopGuarding = guardLeaving(saveBeforeLeaving)
        // A Native App's window waits while the person answers the question about unsaved edits.
        const stopAsking = askBeforeLeaving(() => {
            if (!unsaved || typing() || unsaved.paths.length === 0) return null
            return unsaved.ask(unsaved.paths).then((answer) => answer !== 'cancelled')
        })
        window.addEventListener('pagehide', onPageHide)
        const stopRescan = attachFolderRescan(rescan, { watch: folderWatch(handle) })

        return () => {
            disposed = true
            window.removeEventListener('popstate', onPopState)
            window.removeEventListener('pagehide', onPageHide)
            document.removeEventListener('visibilitychange', onHidden)
            window.removeEventListener('beforeunload', onBeforeUnload)
            stopGuarding()
            stopAsking()
            stopRescan()
            saveLayout()
            sidebars.dispose()
            // The editors go before the lists they save to: each stores where its bookmarks are as it
            // closes, and a list that has closed refuses the write.
            renderer?.destroy?.()
            for (const off of detach) off()
            fileEditors.dispose()
            if (plainSession.current === session) plainSession.set(null)
            setActiveLayoutController(null)
            if (generation !== undefined) clearWorkspaceServices(generation)
            void store?.dispose()
            media?.dispose()
        }
    })
</script>

<svelte:head><title>{alone ? aloneFrontName : activePath === null ? folderName : `${baseName(activePath)} - ${folderName}`}</title></svelte:head>

<ContextMenu />

{#if openError}
    <div class="notice" role="alert" data-testid="plain-folder-error">
        <p>Could not open the folder “{folderName}”: {openError}</p>
        <a class="gk-button" href="/dashboard">Back to Dashboard</a>
    </div>
{:else if !ready}
    <div class="notice" role="status" data-testid="plain-folder-loading">
        <p>Opening {folderName}…</p>
    </div>
{/if}

<!-- Back and Forward, handed to the toolbar only where the window has no buttons for them: the
     toolbar draws a rule before whatever it is handed, so it is handed nothing in a browser tab. -->
{#snippet toolbarHistory()}
    <PageHistoryButtons {keybindings} onstep={(step) => void commands.execute(historyStepCommand(step))} />
{/snippet}

<div class={['workspace', { hidden: !ready && !container }]} data-testid="plain-folder-workspace" data-folder={folderName}>
    {#if aloneInFront}
        {@const entry = aloneInFront}
        {@const place = entry.folder}
        <!-- The file in front, opened on its own: what is missing without its folder, and the way to get it. -->
        <div class="alone" role="note" data-testid="plain-file-alone">
            {#if place?.kind === 'mirror'}
                <p data-testid="plain-file-in-mirror">
                    {aloneFrontName} is in a Local Mirror of {place.graphName ? `the graph ${place.graphName}` : 'a synced graph'}. EtherPK writes over the files in a mirror, so this file is read-only. To change it, edit the graph.
                </p>
            {:else}
                <!-- Where the desktop app reached the folder, the pictures and links already work (ADR 0234). -->
                <p>
                    {aloneFrontName} is open in single file mode.{entry.reach
                        ? ''
                        : place?.kind === 'graph'
                          ? ` Its links, backlinks and pictures need the graph ${place.name}.`
                          : ' Any pictures, links to other files, bookmarks and the file tree need access to the folder it is in.'}
                </p>
                <button
                    type="button"
                    class="gk-button gk-button--small"
                    data-testid="plain-open-its-folder"
                    data-tooltip={place?.displayPath ?? undefined}
                    aria-description={place?.displayPath ?? undefined}
                    onclick={() => onopenfolder?.(entry.handle)}>{place?.kind === 'graph' ? `Open graph ${place.name}` : place ? `Open folder ${place.name}` : 'Open folder'}</button
                >
            {/if}
        </div>
    {/if}
    {#if !useMobile}
        <WorkspaceToolbar
            ontoggleleft={() => void commands.execute('layout.toggleSidebar')}
            ontoggleright={() => void commands.execute('layout.toggleBacklinks')}
            leftLabel={sidebars.toggleLabel('left')}
            rightLabel={sidebars.toggleLabel('right')}
            heading={plainHeading(alone ? aloneFrontName : folderName, alone)}
            actions={toolbarActions}
            history={installedDisplay ? toolbarHistory : undefined}
        />
        <div class={['layout-row', { 'primary-right': activityBar?.side === 'right' }]}>
            {#if activityBar}
                <ActivityBar
                    items={activityBar.items}
                    shortcuts={activityBar.shortcuts}
                    settings={activityBar.settings}
                    onshortcut={sidebars.runShortcut}
                    showingPanelId={activityBar.showingPanelId}
                    side={activityBar.side}
                    onselect={sidebars.choose}
                    onreorder={sidebars.reorder}
                    onstep={sidebars.step}
                    menuTarget={sidebars.menuTarget}
                />
            {/if}
            <div bind:this={container} data-testid="workspace-layout" class="layout"></div>
        </div>
    {:else}
        <div class="layout" data-testid="workspace-mobile">
            {#if controller && mobileRenderer}
                <MobilePresenter {controller} renderer={mobileRenderer} favouriteFor={tabIsFavourite} unsavedFor={tabIsUnsaved} onsave={() => void saveInFront()} {sidebars} />
            {/if}
        </div>
    {/if}
</div>

{#if goToFileOpen}
    <GoToFileDialog {files} truncated={filesTruncated} reading={!filesRead} onopen={(path, placement) => void openFile(path, placement)} onclose={() => (goToFileOpen = false)} />
{/if}

{#if searchOpen && tree}
    <SearchInFolderDialog
        {tree}
        {files}
        onopen={(path, line) =>
            void openFile(path).then(() => {
                revealDocumentLine(path, line)
            })}
        onclose={() => (searchOpen = false)}
    />
{/if}

<ConfirmDialog
    bind:open={linkRewriteOpen}
    title="Update links?"
    message={linkRewriteMessage}
    confirmLabel="Update links"
    cancelLabel="Leave them"
    onconfirm={() => void applyLinkRewrite()}
    oncancel={() => (linkRewrite = null)}
/>

{#if settingsOpen}
    <PlainSettingsDialog
        {folderName}
        pastedFiles={settings.pastedFiles}
        onpastedfiles={setPastedFiles}
        onresetworkspace={() => {
            settingsOpen = false
            void resetWorkspace()
        }}
        onclose={() => (settingsOpen = false)}
    />
{/if}

<SidebarClosePrompt {sidebars} />

{#if unsaved}
    <UnsavedDialog {unsaved} />
{/if}

{#if resetOpen}
    <ConfirmDialog open={true} {...RESET_WORKSPACE_PROMPT} onconfirm={() => void resetWorkspace()} oncancel={() => (resetOpen = false)} />
{/if}

{#if shortcutsOpen}
    <KeyboardShortcutsDialog bindings={shownBindings} editorShortcuts={[...EDITOR_SHORTCUTS, TEXT_EDITOR_SHORTCUTS]} onclose={() => (shortcutsOpen = false)} />
{/if}

<!-- Only a choice settles which version is kept, so the prompt cannot be dismissed. -->
{#if conflict}
    <Dialog open title="External change" testId="plain-conflict" closeOnBackdrop={false} onclose={() => {}}>
        {#snippet body()}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">
                “{conflict?.path}” changed in the folder while you have unsaved edits. Keep your version, or take the version from the folder?
            </p>
            {#if conflictError}
                <p class="text-sm text-red-600 dark:text-red-400" role="alert" data-testid="conflict-error">{conflictError}</p>
            {/if}
        {/snippet}
        {#snippet footer()}
            <button type="button" data-testid="conflict-keep-mine" class="gk-button" aria-disabled={resolving} onclick={() => resolveConflict('keep-mine')}>Keep mine</button>
            <button type="button" data-testid="conflict-take-disk" class="gk-button" aria-disabled={resolving} onclick={() => resolveConflict('take-disk')}>Take the folder’s</button>
        {/snippet}
    </Dialog>
{/if}

<style>
    .workspace {
        position: fixed;
        inset: var(--workspace-top, 3.5rem) 0 0 0;
        display: flex;
        flex-direction: column;
        background: var(--gk-surface-1);
    }
    .workspace.hidden {
        visibility: hidden;
    }
    /* `clip`, not `hidden`: the shell is a viewport, never a scroller (see GraphWorkspace.svelte). */
    .layout {
        position: relative;
        overflow: clip;
        flex: 1;
        min-height: 0;
        min-width: 0;
    }
    /* The Activity Bar and the Layout, side by side, the bar on the Primary Sidebar's side (ADR 0198). */
    .layout-row {
        display: flex;
        flex: 1;
        min-height: 0;
    }
    .layout-row.primary-right {
        flex-direction: row-reverse;
    }
    .alone {
        display: flex;
        flex: none;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem 0.75rem;
        padding: 0.5rem 0.75rem;
        border-bottom: 1px solid var(--gk-border);
        background: var(--gk-surface-2);
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
    }
    .alone p {
        flex: 1 1 18rem;
        margin: 0;
    }
    .notice {
        position: fixed;
        inset: var(--workspace-top, 3.5rem) 0 0 0;
        z-index: 1;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.75rem;
        padding: 1rem 1.25rem;
        background: var(--gk-surface-0);
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
    }
    .notice p {
        margin: 0;
    }
</style>
