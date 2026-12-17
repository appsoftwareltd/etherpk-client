<script lang="ts">
    /**
     * The knowledge-graph workspace: the mount of the real Layout over a real
     * backend. It builds a FilesystemDocumentStore for the graph, registers the
     * real document Views, opens today's journal, and wires external-change
     * reconciliation + the dirty-buffer conflict prompt. Mounted by the
     * `(workspace)` route group's +layout (keyed by graph id there), so both
     * `/graph/[where]/[name]` and `/graph/[where]/[name]/d/[...concept]` share one instance and
     * Visit URL rewrites never remount it (ADR 0023).
     *
     * The graph is opened once; the presenter is chosen by viewport. Below the
     * LAYOUT_BREAKPOINT the single-active-View mobile presenter renders; at/above
     * it, dockview. Crossing the breakpoint live swaps presenters over the same
     * shared Layout state (serialize → rebuild → restore). The swap is data-safe
     * (the backend owns document text); it does reset per-editor undo/cursor/scroll
     * — a known, accepted limitation.
     */
    import { ANOTHER_TAB, EXPORT_ELSEWHERE, OPEN_HERE, THIS_PLACE, THIS_PLACE_START } from "#lib/native/place.js";
    import { type Component, onMount, tick, untrack } from "svelte";

    import { dev } from "$app/env";
    import { afterNavigate, goto } from "$app/navigation";
    import { queueHistoryWrite } from "#lib/navigation/history-writes.js";
    import { visitReplacesFront } from "#lib/navigation/overlay-history.js";
    import { droppingOverlayEntry, goBackSettled } from "#lib/navigation/overlay-history.svelte.js";
    import { page } from "$app/state";
    import * as env from "$app/env/public";
    import { currentReturnPath } from "#lib/auth/sign-in-links.js";
    import { hasNativeFeature, isNativeApp } from "#lib/native/bridge.js";
    import { isNativeFolder, nativeFolderPath, showNativeFile } from "#lib/native/folder-ref.js";
    import { folderWatch } from "#lib/native/folder-watch.js";
    import { guardLeaving } from "#lib/native/leave-guard.js";
    import { openingAddress, webClientAddress } from "#lib/native/web-address.js";
    import { downloadUrl, saveFailureReason } from "#lib/native/save-file.js";
    import {
        capturePosition,
        clearPendingRestores,
        createFormerNames,
        createHistoryEngine,
        createReadingPositions,
        createVisitSnapshots,
        focusEditor,
        focusEditorIfEmpty,
        formerNameMessage,
        graphUrl,
        restorePosition,
        type FormerNameStore,
        type HistoryEngine,
        type ReadingPositionStore,
        withSearch,
    } from "#lib/navigation/index.js";
    import { type GraphAddress, graphAddressOf, sameGraphAddress } from "#lib/navigation/graph-address.js";
    import {
        LAYOUT_VERSION,
        type LayoutController,
        type LayoutModel,
        type LayoutRenderer,
        type LayoutStore,
        type ViewProps,
        type ViewRef,
        createLayoutController,
        createLocalLayoutStore,
        createViewFavourites,
        createViewRegistry,
        defaultLayout,
        prefersMobileLayout,
        parseViewKey,
        sameView,
        viewKey,
        watchMobileLayout,
    } from "#lib/layout/index.js";
    import MobilePresenter from "#lib/layout/renderers/MobilePresenter.svelte";
    import { tabLimitOf } from "#lib/layout/tab-limit.js";
    import {
        refreshTabIndicators,
        type TabMark,
    } from "#lib/layout/renderers/tab-renderer.js";
    // Type only: the adapter itself is `import()`ed in the browser (see mountPresenter).
    import type { DockviewRenderer } from "#lib/layout/renderers/dockview-adapter.js";
    import { PROTECTED_DOCUMENTS_VIEW, RETIRED_QUICK_NOTES_VIEW, TASKS_VIEW } from "#lib/layout/serialization.js";
    import { inDefaultOrder, type Resident } from "./residents";
    import { createSidebars } from "./sidebars.svelte";
    import { createSubscriber } from "svelte/reactivity";
    import ActivityBar, { type ActivityShortcut } from "#lib/layout/renderers/ActivityBar.svelte";
    import { hasKeyboard } from "#lib/surface/control-help.js";
    import { GRAPH_SIDEBAR_BUTTON_KIND, graphSidebarButtons } from "#lib/surface/graph-sidebar-buttons.js";
    import type { SidebarResident } from "#lib/layout/sidebar-arrangement-binding.js";
    import { registerSidebarCommands, WORKSPACE_RESET } from "#lib/layout/sidebar-commands.js";
    import { staleJournalDrafts } from "./open-on-today";
    import { reopeningChord } from "./sidebar-close-prompt";
    import SidebarClosePrompt from "./SidebarClosePrompt.svelte";
    import { forgetWorkspaceCompanions, RESET_WORKSPACE_PROMPT } from "./workspace-reset";

    import type { MobileRenderer } from "#lib/layout/renderers/mobile-renderer.svelte.js";
    import {
        BacklinksView,
        DocumentView,
        IndexTransportOpenError,
        type IndexTransport,
        type RemoteGraphIndex,
        createRemoteGraphIndex,
        createSharedIndexTransport,
        getActiveDocument,
        getActiveEditorView,
        refreshEditorContext,
        inlineTransport,
        INDEX_NOT_PERSISTED_MESSAGE,
        INDEX_POOL_HELD_MESSAGE,
        acknowledgeIndexNotice,
        indexNoticeAcknowledged,
        clearAugmentationRenderCaches,
        registerAppBlock,
        registerAugmentationRenderers,
        registerEditorCommands,
        registerLinkCommands,
        setActiveDocument,
    } from "#lib/document/index.js";
    import { todayISO } from "#lib/document/calendar/month-grid-core.js";
    import { conceptView, canonicalConceptName, openConcept, openConceptAtDocumentLine, openConceptAtLine, openConceptBeside, openViewInPaneOf } from "#lib/document/open-concept.js";
    import { isOpenDraft } from "#lib/document/open-drafts.js";
    import LibraryView from "#lib/library/LibraryView.svelte";
    import { LIBRARY_OPEN, withLibraryButton } from "#lib/library/library-button.js";
    import { registerAssetTabRows, registerLibraryFileRows } from "#lib/library/library-file-actions.js";
    import { openGraphFile } from "#lib/library/open-graph-file.js";
    import { type LibraryFiles, createLibraryFiles } from "#lib/library/library-files.js";
    import { openLibrary } from "#lib/library/library-open.js";
    import { listFolderFiles } from "#lib/storage/fs/folder-files.js";
    import type { GraphFile } from "#lib/storage/graph-files.js";
    import { referencedAssetNames } from "#lib/storage/synced/mirror-assets.js";
    import { type ListedFileRow, listServerFiles } from "#lib/storage/synced/server-files.js";
    import type { Thumbnails } from "#lib/library/thumbnails.js";
    import { backfillAssetDedupTokens } from "#lib/storage/synced/asset-dedup-backfill.js";
    import type { ServerThumbnailDeps } from "#lib/storage/synced/server-thumbnails.js";
    import { assetIdFromRef } from "#lib/storage/synced/server-asset-store.js";
    import { drawThumbnailOnSave, graphThumbnails } from "#lib/library/thumbnail-service.js";
    import { type FileNameRow, createFileNameSearch } from "#lib/library/search-files.js";
    import { type LibraryStorage, libraryStorageOf } from "#lib/library/library-storage.js";
    import { ALL_DOCUMENTS_KIND, LIBRARY_KIND, LIBRARY_NAME, libraryTabFromAddress, libraryViewOfRoute } from "#lib/library/library-view.js";
    import GraphSidebarView from "#lib/document/view/GraphSidebarView.svelte";
    import RenameDocumentDialog from "#lib/document/view/RenameDocumentDialog.svelte";
    import LinkRenameDialog from "#lib/document/view/LinkRenameDialog.svelte";
    import { type LinkRenameChoice, type LinkRenameRow, previewPlans, runInOrder, type RunStatus, scopeRenamesInTypedName, usesScopeBeyondPage } from "#lib/document/view/link-renames.js";
    import SearchModal from "#lib/document/view/SearchModal.svelte";
    import TasksView from "#lib/document/view/TasksView.svelte";
    import { menuTargetTask, registerAgentInstructionCommands } from "#lib/document/commands/agent-instruction-commands.js";
    import { registerTaskStatusCommands } from "#lib/document/commands/task-status-commands.js";
    import type { AgentReach } from "#lib/document/agent-instruction.js";
    import { parseTaskReference, resolveTaskReference, type TaskReference } from "#lib/document/task-reference.js";
    import ProtectedDocumentsView from "#lib/document/view/ProtectedDocumentsView.svelte";
    import QuickNoteDialog from "#lib/document/view/QuickNoteDialog.svelte";
    import {
        createTaskFilterStore,
        type TaskFilterStore,
    } from "#lib/document/task-filter-store.js";
    import {
        createBacklinksPreferencesStore,
        type BacklinksPreferencesStore,
    } from "#lib/document/backlinks-preferences.js";
    import {
        createSearchController,
        type SearchController,
    } from "#lib/document/search.js";
    import { registerDocumentCommands } from "#lib/document/commands/document-commands.js";
    import { registerBacklinksCommands } from "#lib/document/commands/backlinks-commands.js";
    import { registerJournalCommands } from "#lib/document/commands/journal-commands.js";
    import { registerTemplateCommands } from "#lib/document/commands/template-commands.js";
    import { templateBodyOf } from "#lib/document/templates/template-page.js";
    import { getActiveGraphSettings } from "#lib/document/active-graph-settings.js";
    import { journalTemplateAfterRename } from "#lib/document/templates/journal-template.js";
    import {
        copyFailureMessage,
        writeClipboardText,
    } from "#lib/document/commands/clipboard-text.js";
    import { QUICK_NOTES_OPEN } from "#lib/document/commands/quick-notes-commands.js";
    import {
        addQuickNote,
        discardQuickNotes,
        getQuickNotes,
        type QuickNote,
        setQuickNoteDiscardHandler,
        adoptQuickNotes,
        removeQuickNotes,
        resetQuickNotes,
        setQuickNotes,
    } from "#lib/document/quick-notes.js";
    import { createQuickNoteDelivery, type QuickNoteDeliverer } from "#lib/document/quick-note-delivery.js";
    import { drainLock, placedLog, thisDevice } from "#lib/document/quick-note-outbox.js";
    import { journalTemplateText, type PlacedQuickNote } from "#lib/document/quick-note-place.js";
    import { findBlock } from "#lib/document/block-link.js";
    import { sameConcept as sameConceptAs } from "#lib/document/concept-rules.js";
    import { NOTE_AT_PARAM, noteAtFrom } from "#lib/navigation/launch-shortcuts.js";
    import { draftConceptNowExists } from "#lib/document/draft-presence.js";
    import { noteInProgress } from "#lib/document/note-in-progress.js";
    import { deleteFilesOfDiscardedNotes } from "#lib/document/quick-note-file-cleanup.js";
    import { type PendingShare, peekPendingShare, shareNoteTextWithFiles, takePendingShare } from "#lib/document/share-target.js";
    import { storeNoteFiles } from "#lib/document/quick-note-file-store.js";
    import { forgetSharedFiles, readSharedFiles } from "#lib/share/shared-files.js";
    import { defaultMaxImageDisplaySize } from "#lib/document/view/asset-upload.js";
    import {
        registerSpellingCommands,
        SPELLING_OPEN_SETTINGS,
    } from "#lib/document/commands/spelling-commands.js";
    import { setActiveSpellService } from "#lib/document/spelling/active-spell-service.js";
    import { forgetImageFootprintsIn, redrawAssetPictures } from "#lib/document/view/augmentations/image-embed.js";
    import {
        browserImageFootprints,
        releaseActiveImageFootprints,
        setActiveImageFootprints,
    } from "#lib/document/view/augmentations/image-footprints.js";
    import {
        browserFoldMemory,
        releaseActiveFoldMemory,
        setActiveFoldMemory,
    } from "#lib/document/view/augmentations/fold-memory.js";
    import {
        adoptGraphDictionary,
        setGraphDictionary,
        subscribeGraphDictionary,
        unionDictionary,
    } from "#lib/document/spelling/graph-dictionary.js";
    import {
        dictionaryBaseUrl,
        getBrowserSpellService,
    } from "#lib/document/spelling/spell-service-host.js";
    import { bindSpellingNotices } from "#lib/document/spelling/spelling-notices.js";
    import { dictionaryHostLabel } from "#lib/document/spelling/ui/spelling-tab.js";
    import { isSpellCheckEnabled, subscribeSpellCheck } from "#lib/document/spell-check-preference.js";
    import { readDictionary, writeDictionary } from "#lib/storage/fs/dictionary-file.js";
    import {
        quickNotesFilePersist,
        readQuickNotes,
    } from "#lib/storage/fs/quick-notes-file.js";
    import {
        deleteGraphTheme,
        readGraphThemes,
        writeGraphTheme,
    } from "#lib/storage/fs/theme-files.js";
    import {
        adoptGraphThemes,
        getGraphTheme,
        getGraphThemes,
        resetGraphThemes,
        saveGraphTheme,
        removeGraphTheme,
        setGraphThemes,
        subscribeGraphThemes,
    } from "#lib/document/publish/theme/theme-store.js";
    import ThemeView, { THEME_TITLE_PREFIX } from "#lib/document/view/ThemeView.svelte";
    import { BACKLINKS_TITLE_PREFIX } from "#lib/document/view/BacklinksView.svelte";
    import PublishDocumentDialog from "#lib/document/ui/PublishDocumentDialog.svelte";
    import { bundledThemeList } from "@appsoftwareltd/etherpk-themes";
    import {
        copyThemeForGraph,
        createPublicationPage,
        freeThemeId,
        runPublish,
        setDocumentPublishing,
        summarisePublishing,
        updatePublicationPage,
        registryAliases,
        type FrontmatterStore,
        type NewPublicationInput,
    } from "#lib/workspace/publish-service.js";
    import {
        copyExclusionsGraphOf,
        readAddFrontmatterKeys,
        readCopyExclusions,
        readLastPublication,
        readSettingsTab,
        writeAddFrontmatterKeys,
        writeCopyExclusions,
        writeLastPublication,
        writeSettingsTab,
        type CopyExclusions,
        type SettingsTab,
    } from "#lib/workspace/device-memory.js";
    import { protectedIdentities } from "#lib/workspace/protected-copy.js";
    import { agentsSettingsUrl, SETTINGS_PARAM, settingsTabFromUrl, withSettingsTab, withoutSettingsTab } from "#lib/workspace/settings-url.js";
    import { WORKSPACE_LAUNCH_PARAM, withoutParams, workspaceLaunchFrom } from "#lib/navigation/launch-shortcuts.js";
    import { claimInstallOfferHere } from "#lib/install/install-notices.js";
    import { registerInstallCommands } from "#lib/install/install-commands.js";
    import { installPlatform as installRoute, installState, startInstall } from "#lib/install/install-state.svelte.js";
    import { canInstall } from "#lib/storage/install-platform.js";
    import { folderPublishReader, readPublishSource } from "#lib/document/publish/source.js";
    import { readMembership } from "#lib/document/publish/publication.js";
    import { createThemeLoader } from "#lib/document/publish/theme/sources.js";
    import { createBrowserPublishEnvironment } from "#lib/document/publish/host/browser-environment.js";
    import { MAP_PICTURE_KIND, type MapPictureRenderer } from "#lib/document/publish/map-picture-renderer.js";
    import { MAP_FENCE_INFO } from "#lib/document/map-text.js";
    import { releaseFolder } from "#lib/storage/release-folder.js";
    import { siteFolderFor } from "#lib/document/publish/host/site-folder-for.js";
    import { writeSite } from "#lib/document/publish/host/site-writer.js";
    import { downloadZip, zipSite } from "#lib/document/publish/host/zip.js";
    import { publishToRepository } from "#lib/document/publish/host/github-site-folder.js";
    import { createBranch } from "#lib/document/publish/host/github-repository.js";
    import { seededFiles } from "#lib/document/publish/seeded.js";
    import type { Publication, PublishSource } from "#lib/document/publish/types.js";
    import type { PublishAttempt, PublishTabProps, PublishTarget, PublishOutcome, RepositoryCheckState } from "#lib/sync/ui/publish-tab.js";
    import {
        forgetPublicationDestination,
        isRepositoryRecord,
        publicationDestinationKey,
        readPublicationDestination,
        writePublicationDestination,
        type PublicationRepositoryRecord,
    } from "#lib/storage/publication-destination-idb.js";
    import { checkWithToken, gitHubApiFor, gitHubTokenControls, personFacing, requireReady } from "#lib/workspace/publish-repository.js";
    import { containsCipherFence } from "#lib/document/protection/fence-info.js";
    import { registerProtectionCommands } from "#lib/document/commands/protection-commands.js";
    import { registerFrontmatterCommands } from "#lib/document/commands/frontmatter-commands.js";
    import AddFrontmatterDialog from "#lib/document/ui/AddFrontmatterDialog.svelte";
    import {
        canAddFrontmatter,
        planAddFrontmatter,
        type AddableKey,
        type AddFrontmatterChoice,
    } from "#lib/document/frontmatter/add-frontmatter.js";
    import { addFrontmatterThroughEditor, addFrontmatterThroughStore, readForAddFrontmatter } from "#lib/workspace/add-frontmatter-service.js";
    import { frontmatterLineOffset } from "#lib/document/reveal.js";
    import { canCreateDocuments, createEmptyDocument } from "#lib/document/draft.js";
    import { ProtectionSession } from "#lib/document/protection/protection-session.svelte.js";
    import { DocumentNotFoundError } from "#lib/document/types.js";
    import {
        createProtectedDocumentStore,
        type ProtectedDocumentStore,
    } from "#lib/document/protection/protected-store.js";
    import {
        filesystemProtectionStore,
        inMemoryProtectionStore,
        localProtectionStore,
        vaultProtectionStore,
        type ProtectionRecordStore,
    } from "#lib/document/protection/protection-store.js";
    import {
        documentBody,
        type DocumentProtectionKind,
        documentProtection,
        frontmatterPrefix,
        protectChange,
        unprotectDocumentText,
    } from "#lib/document/protection/cipher-fence.js";
    import { type ActiveDocumentKind, attentionStep, protectedViews } from "#lib/document/protection/protected-in-view.js";
    import { REPLACED_EDITS_ACTION, replacedTextMessage } from "#lib/document/protection/replaced-edits-copy.js";
    import { keepReplacedText, type ReplacedTextKeeper } from "#lib/document/protection/replaced-text.js";
    import type { ReplacedText } from "#lib/document/protection/protected-document.js";
    import { protectionTick } from "#lib/document/view/augmentations/protected-fence.js";
    import { isJournalConcept } from "#lib/document/journal-concept.js";
    import {
        bumpProtectionGeneration,
        setActiveProtectionStatus,
        type ProtectionStatus,
    } from "#lib/document/protection/active-protection.js";
    import { protectedDocumentPanels } from "#lib/document/protection/lock-now.js";
    import {
        readLockSettings,
        writeLockSettings,
    } from "#lib/document/protection/protection-settings.js";
    import {
        boundPasskey,
        enrolPasskey,
        passkeysAvailable,
        unbindPasskey,
        unlockWithPasskey,
    } from "#lib/document/protection/passkey-protection.js";
    import SetProtectionPassphraseDialog from "#lib/document/protection/ui/SetProtectionPassphraseDialog.svelte";
    import UnlockProtectionDialog from "#lib/document/protection/ui/UnlockProtectionDialog.svelte";
    import { registerTabCommands } from "#lib/layout/tab-commands.js";
    import { type AssetPlacement, type DeletedFile, placeAssetToTheRight, registerAssetCommands } from "#lib/document/commands/asset-commands.js";
    import type { FileDeleteAnswer, FileDeleteQuestion } from "#lib/document/file-delete-question.js";
    import FileDeleteDialog from "#lib/document/ui/FileDeleteDialog.svelte";
    import { deleteOutcomeSentence, keptDaysOf } from "#lib/sync/version-history/kept-copy.js";
    import { trackingDeletedAssets } from "#lib/sync/version-history/deleted-assets.js";
    import type { ProtectedAssetUsage } from "#lib/document/asset-delete.js";
    import {
        filesystemStoredTexts,
        protectedUsageReader,
        serverStoredTexts,
        unreadProtectedTexts,
        unreadProtectedUsage,
    } from "#lib/workspace/protected-asset-usage.js";
    import {
        filesystemFormattingSource,
        serverFormattingSource,
    } from "#lib/workspace/formatting-sources.js";
    import { FormattingScanSession } from "#lib/document/formatting/ui/formatting-session.svelte.js";
    import { DuplicateNamesSession } from "#lib/sync/ui/duplicate-names-session.svelte.js";
    import DuplicateNamesDialog from "#lib/sync/ui/DuplicateNamesDialog.svelte";
    import { offersDuplicateReview } from "#lib/sync/ui/duplicate-names-copy.js";
    import { revealLine, revealTop } from "#lib/document/reveal.js";
    import { protectedTextReader } from "#lib/document/protection/protected-text-reader.js";
    import { registerAssetViewers } from "#lib/document/view/viewers/register.js";
    import { canCopyImageAsset, canOpenAsset } from "#lib/document/asset-affordances.js";
    import { copyImageToClipboard } from "#lib/document/view/clipboard-image.js";
    import AssetView from "#lib/document/view/AssetView.svelte";
    import VersionHistoryView from "#lib/document/view/VersionHistoryView.svelte";
    import {
        addFavourite,
        adoptFavourites,
        forgetDocumentFavourites,
        getFavourites,
        isFavourite,
        resetFavourites,
        setFavourites,
        renameFavourite,
        subscribeFavourites,
    } from "#lib/document/favourites.js";
    import { browserWelcomeClaims, seedWelcomePage } from "#lib/welcome/welcome-page.js";
    import { welcomeFirstLayout } from "#lib/welcome/welcome-layout.js";
    import {
        getBookmarks,
        removeBookmarks,
        removeBookmarksOnConcepts,
        renameBookmarkConcept,
        setBookmarks,
        subscribeBookmarks,
        type BookmarksSession,
    } from "#lib/document/bookmarks/bookmarks.js";
    import { BOOKMARK_NOTICE_ID, reason as sentenceOf } from "#lib/document/bookmarks/remove-with-undo.js";
    import { BOOKMARK_STATUS_NOTICE_ID, resetBookmarkStatus } from "#lib/document/bookmarks/status.js";
    import { registerBookmarkCommands } from "#lib/document/commands/bookmark-commands.js";
    import { registerPasteCommands } from "#lib/document/commands/paste-commands.js";
    import { registerBlockCommands } from "#lib/document/commands/block-commands.js";
    import { bookmarksFileBinding } from "#lib/storage/fs/bookmarks-file.js";
    import { cfiFromReference, requestEbookPlace } from "#lib/document/ebook/ebook-links.js";
    import { followEbookRename, getEbookBookmarks, removeEbookBookmarksAt, resetEbookBookmarks } from "#lib/document/ebook/ebook-bookmarks.js";
    import type { EbookGraphService } from "#lib/document/ebook/ebook-state.js";
    import { createFolderEbookService, createSyncedEbookService, mirroredEbookBookmarks, openFolderEbookBookmarks, openSyncedEbookBookmarks } from "#lib/workspace/ebook-graph-service.js";
    import { ebookHashFromStateFile } from "#lib/document/ebook/file-ebook-state.js";
    import { readOwnEbookStateFiles } from "#lib/document/ebook/synced-ebook-files.js";
    import { pageFromReference, requestPdfPage, notePdfOpenedFrom } from "#lib/document/pdf/page-requests.js";
    import { pdfHashFromStateFile } from "#lib/document/pdf/file-pdf-state.js";
    import { followPdfRename, getPdfBookmarks, removePdfBookmarksAt, resetPdfBookmarks } from "#lib/document/pdf/pdf-bookmarks.js";
    import type { FileHoldings, OrphanNotesInput } from "#lib/document/pdf/orphan-notes.js";
    import { pdfFavouriteTarget, removePdfFavourite, renamePdfFavourite } from "#lib/document/pdf/pdf-favourites.js";
    import { readOwnPdfStateFiles } from "#lib/document/pdf/synced-pdf-files.js";
    import type { PdfGraphService } from "#lib/document/pdf/pdf-service.js";
    import { mainViewInFront } from "#lib/layout/main-view.js";
    import { registerPrintCommands } from "#lib/document/commands/print-commands.js";
    import { graphPrinting } from "#lib/workspace/print-service.js";
    import { isReaderFile } from "#lib/document/reader-file.js";
    import { forgetFolderState, forgetSyncedState, forgettingAssetTools } from "#lib/workspace/asset-forgetting.js";
    import {
        createFolderPdfService,
        createSyncedPdfService,
        mirroredPdfBookmarks,
        openFolderPdfBookmarks,
        openSyncedPdfBookmarks,
        type PdfServiceContext,
    } from "#lib/workspace/pdf-graph-service.js";
    import {
        createProtectedBookmarkSweeper,
        fencedPages,
        folderDocumentTexts,
        PROTECTED_BOOKMARKS_NOTICE_ID,
    } from "#lib/workspace/protected-bookmarks.js";
    import { createRecents, type RecentsStore } from "#lib/navigation/recents.js";
    import {
        mergeCount,
        type RenameLinkStrategy,
        type RenamePlan,
        type RenameResult,
    } from "#lib/storage/rename.js";
    import ContextMenu from "#lib/surface/ui/ContextMenu.svelte";
    import {
        type CommandRegistry,
        type ContextMenuTarget,
        type EventBus,
        attachKeybindings,
        closeContextMenu,
        createContributionRegistry,
        createEventBus,
    } from "#lib/surface/index.js";
    import { iconSvg, registerIcons } from "#lib/surface/icons.js";
    import { personSettings } from "#lib/person-settings/person-settings.js";
    import { createKeybindingTable, isApplePlatform } from "#lib/surface/keybindings.js";
    import { builtInCatalogue } from "#lib/extensions/built-ins.js";
    import { reservedIds, withInstalled } from "#lib/extensions/catalogue.js";
    import { closeViewsOfLeftOut } from "#lib/extensions/left-out-views.js";
    import { EXTENSION_ADDRESS_KIND } from "#lib/extensions/addresses.js";
    import ExtensionAddressView from "#lib/extensions/ExtensionAddressView.svelte";
    import ExtensionView from "#lib/extensions/ExtensionView.svelte";
    import { createDialogs } from "#lib/extensions/dialogs.js";
    import { createExtensionDirectory } from "#lib/extensions/directory.js";
    import { releaseStoreOrigin } from "#lib/extensions/release-store.js";
    import { forgetAppRelease } from "#lib/extensions/app-release-files.js";
    import { releaseBase } from "#lib/extensions/directory-format.js";
    import { createExtensionHost } from "#lib/extensions/host.js";
    import { browserSignIn } from "#lib/extensions/sign-in.js";
    import { createInstalledExtensions } from "#lib/extensions/installed.js";
    import { createInstalledSync } from "#lib/extensions/installed-sync.js";
    import { lookupInteractiveFence, registerInteractiveFence } from "#lib/document/view/augmentations/interactive-fence-contract.js";
    import { insertBlock } from "#lib/document/view/block-insert.js";
    import { blockAtEditorCaret } from "#lib/document/view/caret-block-at.js";
    import { sameConcept } from "#lib/document/concept-rules.js";
    import { writeInPlaceOrJournal } from "#lib/document/journal-placement.js";
    import { journalWriter } from "#lib/document/pdf/journal-write.js";
    import { taskEditorDialog } from "#lib/task-editor/open-task-editor.js";
    import { registerTaskEditorCommands } from "#lib/task-editor/task-editor-commands.js";
    import { setTaskEditorHost } from "#lib/task-editor/task-editor-host.js";
    import FenceView from "#lib/document/view/FenceView.svelte";
    import BlockView from "#lib/document/view/BlockView.svelte";
    import MindMapTab from "#lib/document/mind-map/MindMapTab.svelte";
    import MindMapsView from "#lib/document/mind-map/MindMapsView.svelte";
    import { MIND_MAPS_BUTTON, MIND_MAPS_KIND, MIND_MAPS_NAME, MIND_MAPS_VIEW, mindMapsViewOfRoute } from "#lib/document/mind-map/mind-maps-view.js";
    import { MIND_MAP_KIND, registerMindMapCommands } from "#lib/document/mind-map/mind-map-commands.js";
    import { MAP_FENCE } from "#lib/document/mind-map/map-block.js";
    import { rememberCarried } from "#lib/document/mind-map/map-carried.js";
    import { releaseMapMemoryGraph, setMapMemoryGraph } from "#lib/document/mind-map/map-device-memory.js";
    import { mindMapBlockFence } from "#lib/document/mind-map/map-block-card.js";
    import { isMindMapPage, watchMindMapPages } from "#lib/document/mind-map/mind-map-pages.js";
    import { BLOCK_VIEW_KIND, BLOCK_VIEW_TITLE_PREFIX, blockSeen, blockViewAt, blockViewDocument, liveBlockView, openBlockView, parseBlockViewTarget } from "#lib/document/block-view.js";
    import { copyBlockLink } from "#lib/document/block-link-copy.js";
    import { registerBlockViewCommands } from "#lib/document/commands/block-view-commands.js";
    import { parseBlockLink } from "#lib/document/block-link.js";
    import { type FenceRef, fenceViewTarget, parseFenceViewTarget, setFenceHosting } from "#lib/document/view/fence-hosting.js";
    import { closeFenceWindow, openFenceWindow } from "#lib/document/view/fence-window.js";
    import { createDocumentsReader } from "#lib/agent-read/documents-reader.js";
    import { filesystemReadSource, serverReadSource } from "#lib/agent-read/read-sources.js";
    import { tryGetActiveAssetStore } from "#lib/document/active-asset-store.js";
    import { createExtensionAssets } from "#lib/extensions/extension-assets.js";
    import { closeLightbox, openLightbox } from "#lib/components/lightbox/lightbox.js";
    import { closeExtensionWindow, openExtensionWindow } from "#lib/extensions/extension-window.js";
    import { graphRecords } from "#lib/extensions/graph-records.js";
    import { currentPersonalRecords, extensionPersonalRecords, folderPersonalRecords, refusingPersonalRecords, syncedPersonalRecords } from "#lib/extensions/personal-records.js";
    import { readOwnPersonalRecordsFiles } from "#lib/extensions/personal-records-files.js";
    import { extensionQuotes } from "#lib/extensions/quotes.svelte.js";
    import { extensionNameFilters } from "#lib/extensions/name-filters.svelte.js";
    import { extensionEmbeddedEditors } from "#lib/extensions/embedded-editors.svelte.js";
    import { openExtensionPanel } from "#lib/extensions/inline-panel.js";
    import type { GraphServices } from "#lib/extensions/services.js";
    import { createExtensionSwitches } from "#lib/extensions/switches.js";
    import { setExtensionAddresses } from "#lib/navigation/extension-addresses.js";
    import { getAppliedResolvedTheme, THEME_CHANGE_EVENT } from "@appsoftwareltd/etherpk-shared/theme";
    import { describeFilesystemSaveFailure } from "#lib/storage/fs/save-error-copy.js";
    import {
        type AssetStore,
        type DocumentConflict,
        type FilesystemDocumentStore,
        attachReconciliation,
        createAssetStore,
        createFilesystemDocumentStore,
        createIdbGraphRegistry,
        createIdbGraphStoragePort,
        type FolderHandle,
        canPickFolder,
        directoryAdapterFor,
        isFolderLost,
        isFolderOnDisk,
        pickFolder,
        ensureAgentInstructions,
        registerSyncedGraphOnDevice,
        maxContentWidthOf,
        readGraphSettings,
        sanitizeGraphSettings,
        withCachedToolbarColor,
        writeGraphSettings,
        type GraphSettings,
        ensurePermission,
        forgetMirrorFolder,
        getOpfsRoot,
        hasPermission,
        tryEnsurePermission,
        isPickerCancel,
        readMirrorFolder,
        setLastGraphId,
        STORAGE_RECOVERY_FOOTNOTE_OPEN_GRAPH,
        STORAGE_RECOVERY_INSTALL_LINE,
        STORAGE_RECOVERY_HEADLINE,
        STORAGE_RECOVERY_INTRO,
        acknowledgeStorageRecoveries,
        storageRecoveryItems,
        subscribeStorageRecoveries,
        type StorageRecovery,
        writeMirrorFolder,
    } from "#lib/storage/index.js";
    import {
        type GraphAssetTools,
        filesystemAssetTools,
    } from "#lib/storage/fs/asset-orphans.js";
    import { displayAssetName } from "#lib/storage/fs/asset-store.js";
    import { opfsGraphFolderName } from "#lib/storage/fs/opfs-graph-folder.js";
    import {
        listCompleteServerAssetIds,
        listServerAssets,
        type ListedAsset,
        serverAssetTools,
    } from "#lib/storage/synced/asset-orphans.js";
    import {
        createServerDocumentStore,
        type ServerDocumentStore,
    } from "#lib/storage/synced/server-document-store.js";
    import { createServerAssetStore, type ServerAssetStore } from "#lib/storage/synced/server-asset-store.js";
    import { openGraphVersions, type GraphVersions } from "#lib/sync/version-history/graph-versions.js";
    import type { VersionHistory } from "#lib/sync/version-history/version-history.js";
    import { VersionApiUnavailableError } from "#lib/sync/version-history/version-api.js";
    import { indexedDbVersionOutbox } from "#lib/sync/version-history/version-outbox.js";
    import { activeFile, noteFileInFront } from "#lib/document/file-in-front.js";
    import { openAssetCopies } from "#lib/storage/synced/asset-copies.js";
    import {
        MIRROR_PHASE_LABELS,
        createLocalMirror,
        type LocalMirror,
        type MirrorProgress,
        type MirrorStatus,
    } from "#lib/storage/synced/local-mirror.js";
    import {
        createMirrorSource,
        type MirrorSourceDeps,
    } from "#lib/storage/synced/mirror-source.js";
    import {
        checkMirrorTakeover,
        type MirrorTakeover,
    } from "#lib/storage/synced/mirror-takeover.js";
    import {
        findMirrorMarker,
        removeMirrorMarker,
    } from "#lib/storage/synced/mirror-marker.js";
    import {
        createMirrorStopGate,
        listenForMirrorStop,
        mirrorStoppedNotice,
        signalMirrorStop,
    } from "#lib/storage/synced/mirror-stop.js";
    import { treeAdapterFor } from "#lib/storage/folder-access.js";
    import {
        readKnownGraphFolders,
        readOnlyFolder,
    } from "#lib/storage/folder-ownership.js";
    import {
        findPublishFolderOverlap,
        publishFolderOverlapMessage,
    } from "#lib/document/publish/host/publish-folder-check.js";
    import {
        runGraphExport,
        type ExportReport,
    } from "#lib/storage/synced/export/graph-export.js";
    import {
        createSaveFileSink,
        createScratchFileSink,
        pickExportFile,
        saveFilePickerAvailable,
        type DeliverableSink,
    } from "#lib/storage/synced/export/export-sink.js";
    import {
        EXPORT_SCRATCH_SWEEP_INTERVAL_MS,
        exportLockName,
        leftoverExportFor,
        opfsScratchStore,
        scratchFileName,
        sweepExportScratch,
        type ScratchFile,
    } from "#lib/storage/synced/export/export-scratch.js";
    import { EXCLUSION_NOT_KEPT, withExcludedProtected, type ExportTabProps } from "#lib/sync/ui/mirror-tab.js";
    import { describeDeviceStorage } from "#lib/storage/storage-persistence.js";
    import { formatBytes } from "@appsoftwareltd/etherpk-shared";
    import {
        claimLockWhenFree,
        crossTabLocksAvailable,
        tryClaimLock,
    } from "#lib/cross-tab-lock.js";
    import { isRunning, runActivity } from "#lib/activity/store.js";
    import { dismissNotice, retractNotice, showNotice } from "#lib/activity/notices.js";
    import { rotateImageBytes } from "#lib/document/view/image-rotate-canvas.js";
    import type { ActivityOutcome } from "#lib/activity/store.js";
    import type { ActivityProgress } from "#lib/activity/types.js";
    import { mirrorIndicatorView } from "./mirror-indicator";
    import { calloutToShow, graphStatus, type GraphStatusActions } from "./graph-status";
    import { headerGraphStatus } from "./graph-status-host.svelte.js";
    import GraphStatusDialog from "./GraphStatusDialog.svelte";
    import { createIndexingIndicator } from "./indexing-indicator";
    import { toolbarAccentStyle } from "./toolbar-accent";
    import { contentWidthStyle } from "./content-width";

    /** One tab per graph owns the mirror folder; the rest queue behind this. */
    const MIRROR_LOCK_PREFIX = "etherpk-mirror-folder:";
    /**
     * Below this, a full pass is over before a toast would finish appearing, and showing one
     * would put a notice on screen for work nobody was waiting on.
     */
    const MIRROR_TOAST_MIN_ITEMS = 25;
    /** The mirror's phases, in the order a pass runs them - the Activity's declared steps. */
    const MIRROR_ACTIVITY_PHASES: readonly MirrorProgress["phase"][] = [
        "scanning",
        "reading",
        "writing",
        "assets",
    ];
    import { runFirstRecoveryCodeRitual } from "#lib/sync/recovery-code-ritual.js";
    import UnlockDialog from "#lib/sync/ui/UnlockDialog.svelte";
    import GraphSettingsDialog from "#lib/sync/ui/GraphSettingsDialog.svelte";
    import InviteDialog from "#lib/sync/ui/InviteDialog.svelte";
    import { isDemoGraph } from "#lib/demo/demo-graph.js";
    import { GIT_VIEW, registerGitViews, SHOW_GIT } from "#lib/git/views.js";
    import { openGraphGit, repositoryFolder } from "./graph-git.js";
    import { chosenGraphState } from "#lib/workspace/chosen-graph.js";
    import { LOST_PUBLISH_FOLDER } from "#lib/workspace/lost-folder-copy.js";
    import { rechooseGraphFolder, type RechosenFolder } from "#lib/workspace/rechoose-folder.js";
    import { entryIsAnotherGraphs as namesAnotherGraph } from "#lib/workspace/graph-address-gate.js";
    import { setOpenFolderGraph } from "#lib/workspace/open-folder-graph.svelte.js";
    import { createWorkspaceUsage } from "#lib/telemetry/workspace-usage.js";
    import { usageStatistics } from "#lib/telemetry/usage-statistics-device.js";
    import { registerShareCommands } from "#lib/sync/share-commands.js";
    import { readShareAccess, vaultKeyForInvite, type ShareAccess } from "#lib/sync/share-access.js";
    import { graphIsShared } from "#lib/sync/graph-shared.js";
    import { memberKeysIn } from "#lib/sync/graph-sync.js";
    import { headlessClientPackage, type AgentsTabProps } from "#lib/sync/ui/agents-tab.js";
    import { RELEASE_VERSION } from "#lib/release.js";
    import ConfirmDialog from "@appsoftwareltd/etherpk-shared/confirm-dialog";
    import Dialog from "@appsoftwareltd/etherpk-shared/dialog";
    import WorkspaceOpenState from "./WorkspaceOpenState.svelte";
    import WorkspaceToolbar, { type ToolbarAction } from "./WorkspaceToolbar.svelte";
    import { graphHeading } from "./workspace-heading";

    /** What the Explorer is called: on its icon in the Activity Bar and in the row that titles it. */
    const EXPLORER_NAME = "Explorer";
    import KeyboardShortcutsDialog from "./KeyboardShortcutsDialog.svelte";
    import PageAddressDialog from "./PageAddressDialog.svelte";
    import PageAddressField from "./PageAddressField.svelte";
    import PageHistoryButtons from "./PageHistoryButtons.svelte";
    import { registerPageAddressCommands } from "#lib/navigation/page-address-commands.js";
    import { historyStepCommand, registerHistoryStepCommands } from "#lib/navigation/history-step-commands.js";
    import { pageLink } from "#lib/navigation/page-address.js";
    import { currentAddressPath } from "#lib/navigation/current-address.js";
    import { copyPageAddress, sayLinkCopied } from "#lib/navigation/page-link-copy.js";
    import { addressPlace } from "#lib/native/web-address.js";
    import { subscribeAppInstall } from "#lib/storage/app-install.js";
    import { APP_KEYBINDINGS, type ShortcutBinding } from "./keyboard-shortcuts";
    import {
        createDocumentMutationController,
        deleteDocumentMessage,
        deleteRefusedAsIncludeMessage,
        renameDocumentSummary,
    } from "./document-mutations";
    import {
        createFrontmatterController,
        type DocumentIdentity,
    } from "./frontmatter-controller";
    import { withFrontmatterIdentity } from "#lib/document/frontmatter/identity.js";
    import { referencedInBody } from "#lib/document/index-db.js";
    import { proposeFrontmatter } from "#lib/document/frontmatter/proposal.js";
    import { frontmatterSpan } from "#lib/storage/fs/frontmatter-span.js";
    import { conceptKey, fileStem } from "#lib/storage/fs/identity.js";
    import type { Subdir } from "#lib/storage/fs/directory-adapter.js";
    import {
        joinGraphPath,
        folderPathOrAskOnce,
        readGraphFolderPath,
        writeGraphFolderPath,
    } from "#lib/storage/fs/folder-path.js";
    import GraphFolderPathDialog from "#lib/storage/ui/GraphFolderPathDialog.svelte";
    import { isScopedBy, rewriteWikilinkScope } from "#lib/document/wikilink/rename.js";
    import { asksSomething, createLinkRenameController, type ProposedRename } from "./link-rename-controller";
    import { createReplaceRenames, type ReplaceOutcome, type ReplaceQuestion, type ReplaceRequest } from "./replace-renames";
    import { requestFind } from "#lib/document/find/find-events.js";
    import { registerFindCommands } from "#lib/document/commands/find-commands.js";
    import { EditorView } from "@codemirror/view";
    import {
        createGraphSync,
        openGraphCache,
        browserTransport,
        createSyncApiFor,
        createGraphNamePublisher,
        describeSyncFailure,
        fallingBackToVaultCopy,
        isServerUnreachable,
        openGraphKeys,
        listSyncConnections,
        managedSyncOrigin,
        primarySyncConnection,
        resolveSyncedGraphConnection,
        syncServerName,
        setSyncAccount,
        syncApiFor,
        syncConnectionFor,
        getVaultWrapKey,
        requireVaultWrapKey,
        requireVaultWrapKeyOrStored,
        vaultProtectionAccess,
        setVaultWrapKey,
        VaultLockedError,
        DevicePasscodeLockedError,
        devicePasscode,
        type ResolvedSyncConnection,
        fixedSyncToken,
        presenceIdentity,
        SYNC_CONNECTIONS_STORAGE_KEY,
        collectKeyHandouts,
        type GraphCache,
        type GraphSync,
        type HandoutOutcome,
        type SyncAccessLoss,
        type SyncActivity,
        type SyncApi,
        type SyncTokenSource,
        type WriteRefusal,
        readSyncAccount,
    } from "#lib/sync/index.js";
    import { checkAccountIdentity } from "#lib/sync/ui/identity-check.js";
    import DevicePasscodeDialog from "#lib/sync/ui/DevicePasscodeDialog.svelte";
    import {
        devicePasscodeNoticeShown,
        markDevicePasscodeNoticeShown,
    } from "#lib/sync/device-passcode-notice.js";
    import { describeRotation, rotateGraphKeyOnce, rotationDue } from "#lib/sync/ui/key-rotation.js";
    import {
        AccountEnded,
        onAccountSignal,
        type AccountEndReason,
    } from "#lib/sync/account-signal.js";
    import {
        describeAccessLoss,
        workspaceAccessLoss,
        type WorkspaceAccessLoss,
    } from "#lib/sync/access-loss.js";
    import {
        discardUnlessUnsent,
        readUnsentChanges,
        saveUnsentChangesFile,
        staleCopyUnsentChanges,
        type UnsentDocument,
    } from "#lib/sync/unsent-changes.js";
    import {
        createIndicatorSettle,
        describeKeyWait,
        describeSyncActivity,
        syncRetryOffered,
        type SyncIndicator,
        type SyncStatusAction,
    } from "#lib/sync/sync-indicator.js";
    import { describeWriteRefusal, type WriteRefusalCopy } from "#lib/sync/write-refusal.js";
    import { storeRules } from "#lib/native/store-rules.js";
    import {
        BOOKMARKS_NEED_MEMBER_KEY,
        clearDepartedMemberLists,
        createPersonalLists,
        ownerRoleFromListing,
        refusingBookmarksPersist,
        type PersonalLists,
    } from "#lib/sync/member-lists.js";
    import { settingsKeepingSharedFavourites } from "#lib/sync/personal-favourites.js";
    import type { GraphMember } from "#lib/sync/sync-api.js";
    import { syncPlanNotice, type SyncPlanNotice } from "@appsoftwareltd/etherpk-shared";
    import {
        createGraphKeyring,
        fromBase64Url,
        type GraphKeyring,
        keyringReader,
        type KeyringSource,
        type ProtectionRecord,
    } from "#lib/crypto/index.js";
    import { describeFolderOpenFailure } from "./folder-open-copy";
    import {
        diagnoseMissingGraph,
        type MissingGraphDeps,
        type MissingGraphDiagnosis,
    } from "./graph-availability";
    import { forgetGraphOnDevice } from "./graph-device-memory";
    import {
        GraphSessionCancelledError,
        createGraphSession,
        type GraphOpenAttempt,
    } from "./graph-session";
    import {
        clearWorkspaceServices,
        createWorkspaceHealth,
        currentWorkspaceServices,
        publishWorkspaceServices,
        updateWorkspaceServices,
        type WorkspaceGeneration,
        workspaceService,
        type ProtectionControls,
    } from "./workspace-services";
    import {
        clearGraphAccent,
        graphAccentFor,
        setGraphAccent,
    } from "./graph-accent.svelte";
    import { graphExportStem } from "./export-stem";

    /** Dev/e2e Server Backend gate (Phase 3): injected relay + raw graph key. */
    interface ServerGate {
        relay: string;
        token: string;
        gkey: string;
        root: string;
        /** Optional asset-API base URL - lets e2e drive the real encrypted-asset flow. */
        http?: string;
        /** Dev/e2e only: the idle wait before a Document Version (ADR 0184). */
        versionIdleMs?: number;
    }

    let {
        graphId: routeGraphId,
        graphAddress: routeGraphAddress,
        graphsAtAddress,
        opfs,
        autosaveMs,
        indexingIconMs,
        server,
    }: {
        graphId: string;
        /** The [[Graph Address]] the route was opened at (ADR 0192): every address this workspace writes begins with it. */
        graphAddress: GraphAddress;
        /**
         * The ids of the graphs the address names: this one, and for two folders with one name the
         * other (ADR 0192). A history entry that carries the other's id is not this workspace's.
         */
        graphsAtAddress: readonly string[];
        /** Dev only: open over a private-storage folder made for the id, without the registry. */
        opfs: boolean;
        autosaveMs?: number;
        /** Dev and e2e only: the indexing icon's show delay, 0 to show it at once. */
        indexingIconMs?: number;
        server?: ServerGate;
    } = $props();

    // A workspace serves one graph for its whole life, because the route mounts a new one for
    // another graph (`{#key data.graphId}` in the (workspace) layout). So the id is read once,
    // here. The prop is a live read of the route's data, and after a move to another graph
    // through the header's Graphs menu it names the next graph while this workspace is still
    // closing. Svelte returns a prop's old value only until teardown's first `await`, and the
    // closing layout save runs after one, so a save that read the prop would file this graph's
    // tabs under the next graph.
    // svelte-ignore state_referenced_locally
    const graphId = routeGraphId;
    // svelte-ignore state_referenced_locally
    const graphAddress = routeGraphAddress;

    let session: ReturnType<typeof createGraphSession>;
    const health = createWorkspaceHealth();
    let openAttempt: GraphOpenAttempt | undefined;
    let workspaceGeneration: WorkspaceGeneration | undefined;

    type Phase =
        | "loading"
        | "needs-permission"
        | "needs-unlock"
        | "ready"
        | "missing"
        | "error"
        | "access-lost";
    let phase = $state<Phase>("loading");
    /** The folder the open stopped at for want of permission, for Grant access to ask about. */
    let folderAwaitingGrant: FolderHandle | null = null;
    /** That folder is one a Native App can no longer reach, so it has to be chosen again. */
    let folderLost = $state(false);
    /** The folder this graph is kept in, once it is open. Null for a synced graph. */
    let openFolder = $state.raw<FolderHandle | null>(null);
    /** Grant access has asked, and the browser has not answered yet. */
    let granting = $state(false);
    /** Why Grant access did not get the folder, in user copy. */
    let grantError = $state<string | null>(null);
    /**
     * This open is reading a folder rather than syncing, so a failure is not a sync server's. False
     * until the registry has said which kind of graph this is.
     */
    let openingFolder = false;
    /**
     * How the needs-unlock phase asks: for this device's passcode when the keys or the access token
     * this graph needs are sealed by it (ADR 0129), else for the account's Recovery Code or approval.
     */
    let unlockWith = $state<"passcode" | "account">("account");
    /**
     * A Device Passcode offered here: from the notice on the first synced graph opened without one,
     * or again once keys are unlocked after a forgotten passcode.
     */
    let passcodeOffer = $state<null | { intro?: string; dismissLabel: string }>(null);
    /** The passcode was forgotten here: once the keys are unlocked again, offer a new one. */
    let offerPasscodeAfterUnlock = false;
    /**
     * Why this synced graph stopped syncing for good, once it has: the membership ended, the
     * account signed out or disconnected (here or in another tab), or the Sync Server refused this
     * device's credential. The workspace is replaced by a notice saying so; nothing more can be
     * typed into a graph that can no longer be saved.
     */
    let accessLoss = $state<WorkspaceAccessLoss | null>(null);
    /** The page to come back to after signing in or connecting from a notice: this one. */
    const returnPath = $derived(currentReturnPath(page.url));
    const accessLostNotice = $derived(accessLoss ? describeAccessLoss(accessLoss, returnPath) : null);
    let downloadingUnsent = $state(false);
    let unsentDownloadError = $state<string | null>(null);
    /**
     * A [[Share Target]] share is waiting for THIS graph (ADR 0087): read as the open starts,
     * so an open that stalls or fails can say the text is safe and where to take it. Cleared
     * the moment the note lands.
     */
    let shareWaiting = $state(false);
    /** The share was added while the open was still running; the loading notice says so. */
    let shareLanded = $state(false);
    /** A share landed before the Layout was up: the Quick Note dialog shows it once it is, as Settings does. */
    let shareOpensQuickNotes = false;
    /** The [[Quick Note Dialog]] is open (ADR 0230). */
    let quickNoteOpen = $state(false);
    /** The dialog puts the caret in its box as it opens: not when a share opened it. */
    let quickNoteFocusBox = $state(true);
    /** The open graph has members besides this person, who can read its journal. */
    let quickNotesShared = $state(false);
    /** This browser's device id, which a held Quick Note carries (`quick-note-outbox.ts`). */
    const quickNoteDevice = thisDevice();
    /** Set with the `missing` phase: which of the registry-miss cases this is. */
    let missing = $state<MissingGraphDiagnosis | null>(null);
    let settingUp = $state(false);
    let setupError = $state<string | null>(null);
    /**
     * The unsent changes in the copy a lost membership left (`missing.kind === 'no-longer-member'`),
     * once removing that copy found some: the person sees them, and downloads them or confirms.
     */
    let heldCopyUnsent = $state<{ unsent: UnsentDocument[]; downloaded: boolean } | null>(null);
    let removingHeldCopy = $state(false);
    let removeHeldCopyError = $state<string | null>(null);
    /**
     * A save to the Local Cache failed. Persistent, unlike `message`: until it is retried or
     * the page reloads, every further keystroke is at risk, and a transient toast is how a
     * stream of such failures once read as one brief flash (2026-09-01).
     */
    let saveFailure = $state<string | null>(null);
    let retryingSave = $state(false);
    /**
     * Whether the failure notice may offer "Reload the page": safe on the Server path, whose
     * outbox is durable, but a reload on the Filesystem path discards the buffer the failed
     * write still holds, so that path sets it false and offers Retry alone.
     */
    let saveFailureReloadable = $state(true);
    /**
     * Filesystem Backend documents whose last write failed. Retry flushes exactly
     * these; a write that fails again re-adds its document through onSaveError, so the set is
     * the outcome signal. Read only inside handlers, so it needs no reactivity.
     */
    const fsSaveFailures = new Set<string>();

    // What the open is doing right now. `loading` used to render NOTHING, so opening a large
    // graph was a blank screen for several seconds with no sign of progress.
    type LoadingStep = "opening" | "loading" | "indexing";
    let loadingStep = $state<LoadingStep>("opening");
    let indexed = $state<{ done: number; total: number } | null>(null);
    /**
     * The toolbar's indexing icon (desktop), shown while the search index takes in a change a
     * person may be waiting on, such as the whole index being replaced after a rename.
     */
    let indexingIconShown = $state(false);
    // Read once: a dev and e2e knob, fixed for the workspace's life like the graph id.
    // svelte-ignore state_referenced_locally
    const indexingIndicator = createIndexingIndicator((shown) => (indexingIconShown = shown), {
        showAfterMs: dev ? indexingIconMs : undefined,
    });

    let indexTransport: IndexTransport | undefined;
    /**
     * [[Search]] is app-global chrome with GRAPH-SCOPED delivery (ADR 0014): the controller is
     * created per graph, over that graph's index, and torn down with it. There is no
     * cross-graph search - one [[Derived Index]] per graph, one set of keys per graph.
     */
    let searchController = $state<SearchController | null>(null);
    let showIndexNotice = $state(false);
    /** Null until an index exists; then whether it survives a reload (shown in settings). */
    let indexPersisted = $state<boolean | null>(null);
    /** Why the current transport is temporary, when the worker can identify the cause. */
    let indexPersistenceBlocked = $state<"held" | "unsupported" | undefined>();
    /** The notice text: the held-elsewhere variant is actionable, so it wins when known. */
    let indexNoticeMessage = $state(INDEX_NOT_PERSISTED_MESSAGE);
    function noteIndexNotPersisted(blocked?: "held" | "unsupported") {
        indexNoticeMessage =
            blocked === "held"
                ? INDEX_POOL_HELD_MESSAGE
                : INDEX_NOT_PERSISTED_MESSAGE;
        // The held variant is actionable and transient, so it is not silenced by the
        // once-per-device acknowledgement of the capability notice.
        if (blocked === "held" || !indexNoticeAcknowledged())
            showIndexNotice = true;
    }
    function applyIndexPersistence(status: {
        persisted: boolean;
        blocked?: "held" | "unsupported";
    }) {
        indexPersisted = status.persisted;
        indexPersistenceBlocked = status.blocked;
        if (status.persisted) {
            // A held pool is temporary. Once ownership moves to this worker, remove the
            // warning without requiring a reload or another user dismissal.
            showIndexNotice = false;
            indexNoticeMessage = INDEX_NOT_PERSISTED_MESSAGE;
            return;
        }
        noteIndexNotPersisted(status.blocked);
    }

    /**
     * Discard and re-derive the [[Derived Index]] on request (Graph Settings → Storage, and the
     * `index.rebuild` Command). `indexed` is cleared first: it still holds the initial build's
     * final count, which would otherwise read as a rebuild already at "N of N" until the worker's
     * first progress message replaced it.
     */
    async function rebuildIndex(): Promise<void> {
        if (!graphIndex) throw new Error("No graph is open.");
        indexed = null;
        await graphIndex.rebuild();
        // A rebuild is the cure for whatever the background refresh had reported (a corrupt
        // file, most likely); leaving that notice standing after the cure would read as failure.
        health.clear("index-refresh-failed");
    }
    /**
     * The workspace's one-line status. In the `error` phase it explains why the graph would
     * not open; once ready it reports what a completed action did — the rename summary
     * (ADR 0038 §5: a cascade or a merge is never silent), the delete, a resurrection
     * (ADR 0039 §4), a settings-save failure. Once the graph is open these go through
     * `notify` to the app's notice rail (`#lib/activity/notices.js`), beside the Activity
     * Toasts; `message` itself is what the open-state notice shows when the open fails.
     */
    let message = $state("");
    /** The workspace's one status line in the rail: a new notice replaces the last. */
    const STATUS_NOTICE = "workspace-status";
    /** The once-per-device offer of a Device Passcode (ADR 0129). */
    const DEVICE_PASSCODE_NOTICE = "device-passcode-offer";
    /**
     * Set when this tab has restored the graph's registry record or passkey wrap from the
     * device's safety copy (storage/safety-copy.ts), which is what the registry lookup in
     * `resolveRoot` and the passkey check at open do on their own when the browser has dropped
     * IndexedDB. Persistent until dismissed, like the save failure: the documents are about to
     * download again and the person should know it was the browser, not the sync server.
     */
    let storageRecovery = $state.raw<readonly StorageRecovery[]>([]);
    /** The banner's bullets; a passkey names this graph, the only one whose name is known here. */
    const storageRecoveryLines = $derived(
        storageRecoveryItems(storageRecovery, (id) => (id === graphId ? graphDisplayName || undefined : undefined)),
    );

    /**
     * Show the status, replacing whatever was showing. A "Could not …" stays until closed;
     * anything else goes by itself after the rail's shared delay. An extension's notice may carry
     * one button (`context.notify(text, { action })`), such as the Task Editor's Undo. A notice
     * that begins with a name a person chose passes its `tone`, so a page called "Could not
     * sleep" does not read as an error.
     */
    function notify(text: string, action?: { label: string; run: () => void | Promise<void> }, tone?: "info" | "error") {
        showNotice({
            id: STATUS_NOTICE,
            text,
            tone: tone ?? (text.startsWith("Could not") ? "error" : "info"),
            ...(action ? { actions: [{ label: action.label, run: action.run, id: "workspace-notice-action" }] } : {}),
        });
    }
    /** What a tab that followed a rename made outside this tab says happened. */
    function renamedElsewhereMessage(from: string, to: string): string {
        const where = isServerStore ? "elsewhere" : "outside EtherPK";
        return `"${from}" was renamed to "${to}" ${where} - it now answers to that name.`;
    }

    /**
     * Follow the renames a synced store saw before anything listened: those made while this
     * device was away arrive as `scan()` catches the root up, before the layout exists, so the
     * layout restored its tabs under their old names. Each open one is re-keyed in place.
     */
    function followRenamesObserved(): void {
        if (!isServerStore) return;
        for (const { from, to } of (store as ServerDocumentStore).renamesObserved()) {
            const shown =
                controller?.isOpen({ kind: "document", target: from }) ?? false;
            void documentMutations.followRename(from, to);
            if (shown) notify(renamedElsewhereMessage(from, to));
        }
    }

    /** Take a status down early, if it is still the one showing. */
    function retract(text: string) {
        retractNotice(STATUS_NOTICE, text);
    }

    /** Recompute the sync status from the session's activity; passing states wait (sync-indicator.ts). */
    function refreshSyncIndicator(): void {
        if (!syncActivity) {
            syncIndicator = null;
            dismissedCallout = null;
            return;
        }
        syncIndicatorSettle ??= createIndicatorSettle(showSyncIndicator);
        syncIndicatorSettle.update(
            // The flag is read now rather than kept from the last online event: a page started with
            // no network can miss the event when the network returns, and would say Offline for good.
            describeSyncActivity(syncActivity, navigator.onLine, refusalCopy?.reason, describeKeyWait(keyWaitOutcome)),
        );
    }

    /** Follow a new graph session's activity: the sync status, and the reason when writes are refused. */
    function watchSyncActivity(sg: GraphSync): void {
        syncActivity = sg.activity();
        refusalCopy = null;
        refreshSyncIndicator();
        sg.onActivity((activity) => {
            if (sg !== serverGraph) return;
            const before = syncActivity?.refusal ?? null;
            const wasOpen = syncActivity?.connection === "open";
            syncActivity = activity;
            if (activity.connection === "open" && !wasOpen) connectionBack();
            if (activity.refusal && (!before || before.quotaCode !== activity.refusal.quotaCode)) {
                void explainRefusal(sg, activity.refusal);
            } else if (!activity.refusal && before) {
                writesAcceptedAgain();
            }
            refreshSyncIndicator();
        });
    }

    /** The relay is reached again: the mirror catches up, and notes held while offline go into the journal (ADR 0230). */
    function connectionBack(): void {
        resumeMirrorAfterOutage();
        void drainQuickNotes();
    }

    /**
     * Word a write refusal for this person. Said at once with what is known (a managed or a
     * self-hosted server), then refined once the account says whether this person owns the graph
     * and what their plan is: an owner can restart Sync+ or fix a payment, a Player can only wait
     * for the owner.
     */
    async function explainRefusal(sg: GraphSync, refusal: WriteRefusal): Promise<void> {
        const managed = serverAtOpen?.managed ?? false;
        refusalCopy = describeWriteRefusal({ refusal, owner: null, plan: null, managed, store: storeRules() });
        const api = serverApi;
        if (!api) return;
        const [account, graphs] = await Promise.all([
            api.me().catch(() => null),
            api.listGraphs().catch(() => null),
        ]);
        if (sg !== serverGraph || syncActivity?.refusal?.quotaCode !== refusal.quotaCode) return;
        const plan: SyncPlanNotice = account ? syncPlanNotice(account) : null;
        const record = graphs?.find((graph) => graph.id === graphId);
        refusalCopy = describeWriteRefusal({
            refusal,
            owner: record ? record.role === "owner" : null,
            plan,
            managed,
            store: storeRules(),
        });
        refreshSyncIndicator();
    }

    /** Try again now: send what the server refused, and connect if it turned this tab away. */
    function retrySyncNow(): void {
        serverGraph?.retryRefused();
        serverGraph?.reconnectNow();
    }

    /** The server accepted a write after refusing: say so once. */
    function writesAcceptedAgain(): void {
        refusalCopy = null;
        showNotice({
            id: WRITES_RESUMED_NOTICE,
            tone: "info",
            text: "The sync server is accepting changes again. What was kept on this device is syncing now.",
        });
    }

    /** The Billing page on EtherPK, when this Client is configured for Managed Sync. */
    const billingUrl = $derived((page.data.corporateBillingUrl as string | null | undefined) ?? null);

    /** What the sync status's panel and the refusal card offer; the same list in both places. */
    const syncStatusActions = $derived.by((): SyncStatusAction[] => {
        const actions: SyncStatusAction[] = [];
        if (!syncActivity) return actions;
        if (syncActivity.refusal && refusalCopy?.billing && billingUrl) {
            actions.push({ id: "sync-state-billing", label: refusalCopy.billing.label, href: billingUrl });
        }
        // A refused write, or a tab the server had no connection left for: the person has just
        // restarted a plan or closed another tab, and should not wait out the retry schedule.
        if (syncRetryOffered(syncActivity)) {
            actions.push({ id: "sync-state-retry", label: "Try again now", run: retrySyncNow });
        }
        // The new key arrived signed with the owner's new keys: they are compared on the Dashboard.
        if (syncActivity.waitingForKey !== null && keyWaitOutcome?.kind === "owner-key-changed") {
            actions.push({ id: "sync-state-verify-owner", label: "Compare fingerprints", run: () => void queueHistoryWrite(() => goto("/dashboard")) });
        }
        const unsent = syncIndicator?.unsent ?? 0;
        if (unsent > 0 && syncIndicator?.state !== "sending" && syncIndicator?.state !== "synced") {
            actions.push({
                id: "sync-state-download",
                label: downloadingUnsent ? "Preparing download…" : "Download unsent changes",
                disabled: downloadingUnsent,
                run: () => void downloadUnsentFromStatus(),
            });
        }
        return actions;
    });

    /** The access-lost download, from the sync status: a failure is reported in the rail, not in a notice the workspace hides. */
    async function downloadUnsentFromStatus(): Promise<void> {
        await downloadUnsentChanges();
        if (unsentDownloadError) notify(`Could not download the unsent changes. ${unsentDownloadError}`);
    }

    /**
     * The workspace's STANDING notices - a save that failed, the search index held or
     * unstorable, records restored from the safety copy - live in the same rail as the status
     * line and the Activity Toasts (ADR 0035), each keyed so a change re-posts it in place.
     * Effects, because each is a projection of workspace state that changes from several
     * places (a failed write, a retry, a worker status, a subscription), and the notice store
     * is outside Svelte's reactivity. Every card stays until closed; closing one is the
     * acknowledgement, and the effect only re-posts once the state behind it changes again.
     */
    const SAVE_FAILURE_NOTICE = "workspace-save-failure";
    /** The Sync Server accepts writes again after refusing them. */
    const WRITES_RESUMED_NOTICE = "workspace-writes-resumed";
    const INDEX_NOTICE = "index-not-persisted";
    const STORAGE_RECOVERY_NOTICE = "workspace-storage-recovered";
    /** The notice naming a folder graph's `etherpk/bookmarks.json` that could not be read (ADR 0159). */
    const bookmarksFileNoticeId = (id: string) => `bookmarks-file:${id}`;
    $effect(() => {
        if (phase !== "ready" || !saveFailure) {
            dismissNotice(SAVE_FAILURE_NOTICE);
            return;
        }
        showNotice({
            id: SAVE_FAILURE_NOTICE,
            tone: "error",
            text: saveFailure,
            actions: [
                {
                    id: "workspace-save-retry",
                    label: retryingSave ? "Retrying…" : "Retry saving",
                    primary: true,
                    disabled: retryingSave,
                    run: retrySave,
                },
                ...(saveFailureReloadable
                    ? [
                          {
                              id: "workspace-save-reload",
                              label: "Reload the page",
                              run: () => location.reload(),
                          },
                      ]
                    : []),
            ],
            ondismiss: () => (saveFailure = null),
        });
    });
    $effect(() => {
        if (phase !== "ready" || !showIndexNotice) {
            dismissNotice(INDEX_NOTICE);
            return;
        }
        // Read here, not in `ondismiss`: the close must record the variant that was showing.
        const held = indexPersistenceBlocked === "held";
        showNotice({
            id: INDEX_NOTICE,
            tone: "info",
            dismissal: "manual",
            text: indexNoticeMessage,
            ondismiss: () => {
                // A held pool is a transient ownership state, not a permanent browser
                // capability. Dismissing it must not silence a later genuine capability
                // warning on this device.
                if (!held) acknowledgeIndexNotice();
                showIndexNotice = false;
            },
        });
    });
    $effect(() => {
        if (phase !== "ready" || storageRecoveryLines.length === 0) {
            dismissNotice(STORAGE_RECOVERY_NOTICE);
            return;
        }
        // Installing is what makes the browser less likely to clear the data again, so the
        // notice offers it, under the once-only rules every install offer follows.
        const offerInstall = untrack(() => claimInstallOfferHere("storage-cleared"));
        showNotice({
            id: STORAGE_RECOVERY_NOTICE,
            tone: "info",
            dismissal: "manual",
            title: STORAGE_RECOVERY_HEADLINE,
            text: STORAGE_RECOVERY_INTRO,
            items: [...storageRecoveryLines],
            footnote: offerInstall
                ? `${STORAGE_RECOVERY_FOOTNOTE_OPEN_GRAPH} ${STORAGE_RECOVERY_INSTALL_LINE}`
                : STORAGE_RECOVERY_FOOTNOTE_OPEN_GRAPH,
            actions: offerInstall
                ? [{ label: "Install EtherPK", run: () => void startInstall(), primary: true, id: "storage-recovery-install" }]
                : undefined,
            ondismiss: acknowledgeStorageRecoveries,
        });
    });
    /**
     * Run `work` with a status shown only if it takes longer than a beat - a check that
     * finishes at once must not flash a banner - and taken down the moment it finishes.
     */
    async function withProgressNotice<T>(text: string, work: () => Promise<T>): Promise<T> {
        const timer = setTimeout(() => notify(text), 250);
        try {
            return await work();
        } finally {
            clearTimeout(timer);
            retract(text);
        }
    }
    /**
     * The answer to a folder chosen for the mirror that needs the user first: what mirroring
     * there would delete and replace, or why it is refused. `handle` is carried for a
     * confirmation, so confirming starts the mirror on exactly the folder that was checked.
     */
    let mirrorTakeover = $state<
        | ((MirrorTakeover & { kind: "confirm" }) & {
              handle: FolderHandle;
              folder: string;
          })
        | (MirrorTakeover & { kind: "refuse" })
        | null
    >(null);

    let container = $state<HTMLDivElement>();
    let controller = $state<LayoutController>();
    let mobileRenderer = $state<MobileRenderer>();
    let useMobile = $state(false);
    let renderer: LayoutRenderer | undefined;
    // Either backend — ServerDocumentStore is structurally a superset of the FS store
    // (same seam methods, plus getYText). The shared openGraph tail consumes only the
    // common surface, so downstream (index, bus, layout) is backend-agnostic.
    let store: FilesystemDocumentStore | ServerDocumentStore | undefined;
    /**
     * The protection projection over `store` (ADR 0059). Published as the workspace's document
     * store so every editor surface sees a Protected Document's plaintext while unlocked; the
     * **raw** `store` is what goes to the index, which must only ever see ciphertext.
     */
    let protectedStore: ProtectedDocumentStore | undefined;
    let protection = $state<ProtectionSession | undefined>(undefined);
    /**
     * Set-passphrase dialog state. `then` is the action that triggered it, resumed once a key
     * exists — without it the first Protect on an unprotected graph only sets the passphrase and
     * protects nothing, which reads as the command being broken. `concept` is what the dialog
     * says the action applies to, or null when it was a block rather than a whole document.
     */
    let settingProtectionPassphrase = $state<{
        concept: string | null;
        then: (() => void) | null;
    } | null>(null);
    let unlockingProtection = $state<{
        hasPasskey: boolean;
        then: (() => void) | null;
    } | null>(null);
    /** A concept Protect was asked of before it had a document - a [[Draft]] nothing has been typed into - waiting on the create-and-protect dialog. */
    let protectingDraft = $state<string | null>(null);
    /**
     * A protect asked of a document that is public or a publication's include: never both, so
     * the dialog says what protecting withdraws and asks first (the tab has one mark slot for
     * the padlock and the globe because of exactly this rule).
     */
    let protectingPublic = $state<{ concept: string; isPublic: boolean; uses: string[] } | null>(null);
    let protectionPasskeyBound = $state(false);
    let serverGraph: ReturnType<typeof createGraphSync> | undefined;
    /** The synced graph's Local Cache and root document, for the unsent-changes count and download. */
    let serverCache: GraphCache | undefined;
    let serverRootDocId: string | undefined;
    /**
     * The person's own Favourites, Quick Notes and Bookmarks on the open synced graph (ADR 0159),
     * built once per open. It also holds whether the Sync Server said this person owns the graph.
     */
    let personalLists: PersonalLists | undefined;
    /** Who holds a private document for a PDF, asked when the PDF is deleted. */
    let currentMembers: (() => Promise<GraphMember[]>) | undefined;
    /** Whether this person owns the open synced graph, as the server says; read for the Quick Note Dialog. */
    let currentOwnerRole: Promise<boolean | null> | undefined;
    /** This person's member key in the open synced graph. */
    let currentMemberKey: string | undefined;
    /**
     * This open's own [[Bookmark]] list (ADR 0159), closed through this handle when the graph
     * closes: a close never ends the list of a graph opened after it.
     */
    let bookmarkList: BookmarksSession | undefined;
    /**
     * The origin of the Sync Server this graph lives on, from its registry record (ADR 0111): the
     * connection it syncs over, whose vault holds its key, and whose sign-out ends its sync. Null
     * for a folder graph and on the dev gate's graphs.
     */
    let graphServerOrigin = $state<string | null>(null);
    /**
     * The connection to that server when this graph opened, as stored. Another tab forgetting it or
     * replacing its access token means this tab's connection is gone; null on the dev gate's graphs,
     * which have no device connection to lose.
     */
    let connectionAtOpen: ResolvedSyncConnection | null = null;
    let serverAtOpen: { managed: boolean; server: string } | null = null;
    /** The account API behind a registry graph, to word a write refusal; null under the dev gate. */
    let serverApi: SyncApi | null = null;
    /**
     * What sharing this graph needs, once the Sync Server has said this person is its Owner
     * (share-access.ts). Null for a graph in a folder, for a Player, under the dev gate and until
     * the answer arrives: Share is then left out of Settings, the tab menu and the Command Menu.
     */
    let shareAccess = $state.raw<ShareAccess | null>(null);
    /** The invite dialog, open over the workspace with the key it seals and pins with. */
    let shareDialog = $state.raw<{ api: SyncApi; heldKey: Uint8Array; access: ShareAccess } | null>(null);
    /** A Share already on its way to the dialog, so a second press does not open a second one. */
    let shareStarting = false;
    /**
     * The synced graph's sync state for the Sidebar's sync status: the session's activity and why
     * the server refuses writes, worded for this person. The browser's online flag is read when
     * the status is worked out (refreshSyncIndicator).
     * `syncActivity` is null for a folder graph, which shows no status.
     */
    let syncActivity = $state.raw<SyncActivity | null>(null);
    let refusalCopy = $state.raw<WriteRefusalCopy | null>(null);
    let syncIndicator = $state.raw<SyncIndicator | null>(null);
    /** The status notice the person closed, by the sync state it was about; null when none is closed. */
    let dismissedCallout = $state<string | null>(null);
    /** The status dialog, opened from the status dot. */
    let statusDialogOpen = $state(false);
    let syncIndicatorSettle: ReturnType<typeof createIndicatorSettle> | null = null;
    /**
     * What became of this account's copy of the graph's newest key when it was last collected,
     * when it was not taken in (ADR 0127): why the sync status says it is waiting for the key.
     */
    let keyWaitOutcome = $state.raw<HandoutOutcome | null>(null);
    let isServerStore = $state(false);
    // Orphaned-asset scan/cleanup for the Graph Settings dialog, built per backend at open.
    let assetTools = $state<GraphAssetTools | null>(null);
    /**
     * The Formatting Scan's session (ADR 0109), built per backend at open. Its results last while
     * this graph is open, across closing and reopening Settings, and go with the graph.
     */
    let formattingScan = $state<FormattingScanSession | null>(null);
    /**
     * The [[Duplicate Name]] review (ADR 0157), on a Server-backed graph only: the list the
     * Maintenance section shows, and whether the dialog at open has been answered.
     */
    let duplicateNames = $state<DuplicateNamesSession | null>(null);
    /**
     * How many names belonged to more than one document when the registry was first confirmed
     * this open, which is when the dialog decides. A pair that appears later in the session is
     * listed in Maintenance, never announced by a dialog over the person's work.
     */
    let duplicateNamesAtOpen = $state(0);
    let duplicateRegistryConfirmed = $state(false);
    const offerDuplicateReview = $derived(
        phase === "ready" &&
            duplicateNames !== null &&
            offersDuplicateReview({
                registryConfirmed: duplicateRegistryConfirmed,
                names: duplicateNamesAtOpen,
                dismissed: duplicateNames.noticeDismissed,
                otherDialogOpen: passcodeOffer !== null,
            }),
    );
    /** Enumerates the graph's assets for the [[Local Mirror]]; server graphs with storage only. */
    let listMirrorAssetIds: (() => Promise<string[]>) | null = null;
    // Storage Footprint fetch (ADR 0033) - real server path only; null elsewhere.
    let fetchGraphStorage:
        | (() => Promise<{ docBytes: number; assetBytes: number; versionBytes?: number; deletedAssetBytes?: number }>)
        | null = null;
    // Filesystem backend: the adapter + current settings back the settings dialog's save.
    let fsAdapter: ReturnType<typeof directoryAdapterFor> | undefined;
    let currentFsSettings: GraphSettings = {};
    /**
     * The graph's toolbar colour (Graph Settings, ADR 0071), or empty for the theme's own
     * surface. Read from the graph-accent singleton rather than off the settings object: the
     * other settings are consumed by the editor through a service accessor, but this one paints
     * the shell, so the shell must re-render when it changes - on save here, or from a peer -
     * and the application header's Graphs menu, outside this root, paints the open graph's row
     * with it (graph-accent.svelte.ts). Applied as a CSS custom property on the workspace root,
     * which both presenters' top bars read as their background: the desktop toolbar and the
     * mobile strip, neither of which knows about Graph Settings. The buttons on either bar paint
     * their own theme surface over it, and what has none takes the ink beside it (toolbar-accent.ts).
     */
    const toolbarStyle = $derived(toolbarAccentStyle(graphAccentFor(graphId)));
    /**
     * Graph Settings → Document width: the widest a document tab's text runs before its pane
     * centres it, or null to fill the pane. On the workspace root as a CSS custom property, which
     * every DocumentView beneath reads (content-width.ts), so a save or a peer's change resizes
     * every open tab at once. Set wherever the settings are adopted, beside the toolbar colour.
     */
    let contentWidth = $state<number | null>(maxContentWidthOf({}));
    const workspaceStyle = $derived(toolbarStyle + contentWidthStyle(contentWidth));
    /**
     * The graph folder's leaf name (its directory handle's), the one part of its path the
     * browser knows. Set only for a folder on disk: undefined on a Server graph and on a graph
     * in browser-private storage (an OPFS dev-gate graph, the demo graph), which has no path a
     * tool outside the browser could use, so "Copy full file path" is not offered there.
     */
    let fsFolderName = $state<string | undefined>(undefined);
    /**
     * "Copy full file path" asked on a device that has not been told where the graph folder is
     * (folder-path.ts): the concept whose path is wanted once the folder path is entered.
     */
    let folderPathPrompt = $state<{ skippable: boolean; answered(path: string | null): void } | null>(null);
    let mirror: LocalMirror | undefined;
    /** What the running mirror reports, shown on Settings → Mirror; null when there is none. */
    let mirrorStatus = $state<MirrorStatus | null>(null);
    /** The folder a running mirror writes to, so a permission it lost can be asked for again. */
    let mirrorHandleInUse: FolderHandle | undefined;
    /** A folder this device remembers and cannot write to yet: not granted in this session, or lost. */
    let mirrorNeedsPermission = $state<{
        handle: FolderHandle;
        folder: string;
        /** A Native App can no longer reach it, so it has to be chosen again. */
        lost: boolean;
    } | null>(null);
    /**
     * Cross-tab ownership of this graph's folder (ADR 0042's mechanism, a different job). Two
     * tabs of one graph would otherwise both mirror it: the same bytes written twice, every
     * missing attachment downloaded twice, and two sweeps racing over one folder. The lock also
     * hands the folder over by itself when the owning tab closes.
     */
    let releaseMirrorLock: (() => void) | undefined;
    let cancelMirrorClaim: (() => void) | undefined;
    /** True while another tab of this browser holds the folder. */
    let mirrorHeldElsewhere = $state(false);
    /** Stops run one at a time, and a start waits for the stop under way (mirror-stop.ts). */
    const mirrorStops = createMirrorStopGate();
    /**
     * Whether this graph's mirror and its export exclude Protected Documents (ADR 0216): kept on
     * this device for the graph, and followed from another tab of this browser through the
     * `storage` event, since the tab that holds the mirror may not be the one that ticks the box.
     */
    let copyExclusions = $state.raw<CopyExclusions>(readCopyExclusions(graphId));
    // ── Export (ADR 0092): the tab's other half ──────────────────────────────────────────
    /** What the archive would hold, counted from the server's asset list when the tab opens. */
    let exportEstimate = $state<ExportTabProps["estimate"]>(null);
    let exportRunning = $state(false);
    /**
     * An archive that finished with something left out, held by its sink - the picker's swap
     * file, or the scratch file not yet offered - until Keep or Discard (ADR 0092, decision 6).
     */
    let pendingExport = $state.raw<{
        report: ExportReport;
        sink: DeliverableSink;
        fileName: string;
        release: () => void;
    } | null>(null);
    /** This graph's scratch file left from an earlier export and not in use, for the tab to name. */
    let exportLeftover = $state.raw<ScratchFile | null>(null);
    /** The server's asset list with sizes, for the export's estimate; null off the real server path. */
    let listExportAssets: (() => Promise<ListedAsset[]>) | null = null;
    /** Every file the open graph holds, named, for the Library (storage/graph-files.ts). */
    let listGraphFiles: (() => Promise<GraphFile[]>) | null = null;
    /** The graph's files by name, for Search (search-files.ts). Made at the first search of an open graph. */
    let fileNameSearch: ((words: string) => Promise<FileNameRow[]>) | null = null;
    /** A synced graph's Sync Server, as the thumbnails reach it (ADR 0226). Null on a folder graph. */
    let thumbnailServer: ServerThumbnailDeps | null = null;
    /**
     * The graph's protection record store, and the record as last read (ADR 0093): what the
     * mirror and the export write as `etherpk/protection.json`. `null` is "the graph has none",
     * `undefined` is "not known right now", which the mirror leaves alone rather than deleting.
     */
    let protectionRecordStore: ProtectionRecordStore | undefined;
    let protectionRecord: ProtectionRecord | null | undefined;
    const protectionRecordListeners = new Set<() => void>();
    /** The Activity reporting a long full pass, and how to finish it (ADR 0035). */
    let mirrorActivity:
        | {
              report: (progress: ActivityProgress) => void;
              finish: (outcome?: ActivityOutcome) => void;
          }
        | undefined;
    // Graph Name + shared settings (root-doc meta map, ADR 0031) — server graphs only.
    let graphDisplayName = $state("");
    /**
     * What the desktop toolbar says is open, after its left toggle: the graph's name, and the kind
     * its two icons draw (workspace-heading.ts). A graph in the browser's own storage is the Demo
     * Graph, or one a developer opened.
     */
    const toolbarHeading = $derived(
        graphHeading(isServerStore ? "synced" : fsFolderName !== undefined ? "folder" : isDemoGraph(graphId) ? "demo" : "browser", graphDisplayName, graphId),
    );
    /** This is a folder graph with a registry record: the header then offers Import to Sync+. */
    let folderGraphRegistered = $state(false);
    // Told to the app header, which cannot see the workspace. Not for the Demo Graph, a throwaway.
    $effect(() => {
        if (!folderGraphRegistered || isDemoGraph(graphId)) return;
        return setOpenFolderGraph({ id: graphId, name: graphDisplayName });
    });
    let graphSettingsDialog = $state<{
        name: string;
        settings: GraphSettings;
        storage: { docBytes: number; assetBytes: number; versionBytes?: number; deletedAssetBytes?: number } | null;
        /**
         * The tab the entry names, kept in step by the effect on settingsTab while the modal
         * is open. Carried here rather than read straight off settingsTab in the template,
         * because on the way out (Back) that is null for a flush before the modal unmounts,
         * and a prop of "general" then would swap the tab's content for nothing.
         */
        tab: SettingsTab;
        /** A publication whose last report the Publish tab opens on (a finished publish's toast). */
        publishReport?: string;
        /** The Agents sub-tab this open of Settings starts on. */
        agentsSubTab?: string;
    } | null>(null);
    /**
     * The tab the current history entry names for [[Settings]], or null while it is closed
     * (ADR 0023, 2026-09-20). Read off the entry's state rather than the URL: SvelteKit's shallow
     * pushState/replaceState never update `page.url`, so the address is written for reload,
     * deep links and people, and the state is what the modal follows. A real navigation
     * carrying `?settings=` gets its state from the URL once, in adoptSettingsFromUrl.
     */
    const settingsTab = $derived(page.state.etherpkSettings?.tab ?? null);
    /** A toast's "show report" carried from openGraphSettings to the open that follows the history write. */
    let pendingPublishReport: string | undefined;
    /** The Agents sub-tab the next Settings to open starts on, as for the report above. */
    let pendingAgentsSubTab: string | undefined;
    /** Which showGraphSettings run is current, so an older one cannot land after Back closed the modal. */
    let settingsShowToken = 0;
    /** The Keyboard Shortcuts card; a reference, so nothing to carry in but "open". */
    let shortcutsDialogOpen = $state(false);
    /**
     * The window has no address bar of its own: an installed web app, or a Native App. The desktop
     * toolbar then shows Back and Forward (PageHistoryButtons.svelte) and the page's address
     * (PageAddressField.svelte); a browser tab has its own.
     */
    let installedDisplay = $state(false);
    $effect(() => subscribeAppInstall((install) => (installedDisplay = install.installed)));
    const addressInToolbar = $derived(installedDisplay && !useMobile);
    /** Go to address… where the toolbar does not show the address: a phone, a browser tab. */
    let addressDialogOpen = $state(false);
    let addressField = $state<ReturnType<typeof PageAddressField>>();
    /** The Reset workspace confirmation is showing. */
    let resetDialogOpen = $state(false);
    let detachMeta: (() => void) | undefined;
    let metaSeedTimer: ReturnType<typeof setTimeout> | undefined;
    let assetStore: AssetStore | undefined;
    /** The synced graph's asset store, which also sends what it queued with no network (ADR 0143). */
    let serverAssetStore: ServerAssetStore | undefined;
    /**
     * The open synced graph's [[Version History]] (ADR 0184): the recorder the store calls before a
     * delete, a rename or a merge, and the history the views read. Undefined until the graph's HTTP
     * API is known, and on a Folder graph: a store write before then makes no version.
     */
    let graphVersions = $state.raw<GraphVersions | undefined>(undefined);
    /** Whether this account owns the open synced graph, once the Sync Server has said. */
    let graphOwner = $state(false);
    let graphIndex: RemoteGraphIndex | undefined;
    /** Temporary foreground claim bridging graph open to the real DocumentView retain. */
    let releasePreloadedDocument: (() => void) | undefined;
    let preloadedDocumentReady: Promise<void> | undefined;
    let layoutStore: LayoutStore | undefined;
    let bus: EventBus | undefined;
    let detachDocsBridge: (() => void) | undefined;
    let detachDocRemoved: (() => void) | undefined;
    let detachDocRenamed: (() => void) | undefined;
    let detachThemeEvents: (() => void) | undefined;
    let detachActiveForProtection: (() => void) | undefined;
    let detachActiveForBacklinks: (() => void) | undefined;
    let commandRegistry: CommandRegistry | undefined;
    // What this workspace reports to usage statistics (ADR 0187). The Built-in Extensions' ids
    // are reported as they are; another extension's are not.
    const workspaceUsage = createWorkspaceUsage(
        usageStatistics(),
        new Set(builtInCatalogue.extensions.map((entry) => entry.id)),
    );
    let detachKeybindings: (() => void) | undefined;
    let detachEditorCommands: (() => void) | undefined;
    let detachLinkCommands: (() => void) | undefined;
    let detachDocumentCommands: (() => void) | undefined;
    /** Copy agent instruction, and a task's status and priority rows: the Commands a task's menus run. */
    let detachTaskCommands: (() => void) | undefined;
    let detachBookmarkCommands: (() => void) | undefined;
    let detachPasteCommands: (() => void) | undefined;
    let detachSpellingCommands: (() => void) | undefined;
    let detachBacklinksCommands: (() => void) | undefined;
    let detachJournalCommands: (() => void) | undefined;
    let detachInstallCommands: (() => void) | undefined;
    /** Takes the Share rows and Command away; does nothing until they are registered. */
    let detachShareCommands: () => void = () => {};
    let detachTemplateCommands: (() => void) | undefined;
    let detachProtectionCommands: (() => void) | undefined;
    let detachFrontmatterCommands: (() => void) | undefined;
    let detachAssetCommands: (() => void) | undefined;
    let detachTabCommands: (() => void) | undefined;
    let detachAssetViewers: (() => void) | undefined;
    /**
     * The open delete dialog (ADR 0227) and the promise waiting on it. One at a time: a second
     * question answers the first as cancelled, so nothing waits on a dialog that is gone.
     */
    let askingDelete = $state.raw<{
        question: FileDeleteQuestion;
        answer: (answer: FileDeleteAnswer) => void;
    } | null>(null);

    /** Ask about a delete in the one delete dialog, wherever it started: the Commands, the Library. */
    function askFileDelete(question: FileDeleteQuestion): Promise<FileDeleteAnswer> {
        askingDelete?.answer({ action: "cancel", include: false });
        return new Promise<FileDeleteAnswer>((resolve) => {
            const asked = {
                question,
                answer: (answer: FileDeleteAnswer) => {
                    if (askingDelete === asked) askingDelete = null;
                    resolve(answer);
                },
            };
            askingDelete = asked;
        });
    }
    let detachRenderers: (() => void) | undefined;
    /** Per-device Recents for this graph (ADR 0036 §3); null until the graph opens. */
    let recents: RecentsStore | null = null;

    const documentMutations = createDocumentMutationController({
        store: () => store,
        index: () => graphIndex,
        layout: () => controller,
        recents: () => recents,
        // A name nothing answers to after a rename is kept on this device, so Back onto a history
        // entry under it reaches the renamed page (former-names.ts). Before the graph opens there
        // is nothing to keep, and nothing is recorded.
        formerNames: () => formerNames?.begin() ?? (() => {}),
        renameFavourite,
        renameBookmarks: renameBookmarkConcept,
        // A delete takes the document's favourites and the bookmarks into it along (ADR 0036 §4,
        // amended 2026-11-03); Views about its concept stay.
        forgetFavourites: forgetDocumentFavourites,
        forgetBookmarks: removeBookmarksOnConcepts,
        // The name has moved, or the document has gone, when a list's write is refused (a folder
        // graph's file that cannot be written): the rest of the mutation goes ahead, and this says
        // which list still holds the old name. The rename wording covers a page renamed and a
        // concept moved by its link alike.
        listUpdateFailed: (list, error, mutation) => {
            showNotice({
                id: `${mutation}-${list}`,
                tone: "error",
                text: `${mutation === "delete" ? `Your ${list} still include the deleted page.` : `Your ${list} were not updated to the new name.`} ${sentenceOf(error)}`.trim(),
            });
        },
        // On a synced graph a rename made here also moves the concept in every Member's own
        // lists (ADR 0159), and leaves the debounce at once, as other background root-doc writes do.
        // The change is already in the root doc, and a save that fails is reported by the sync
        // engine, so a refused flush is only logged.
        renameInMemberLists: (moves) => {
            if (!isServerStore || !serverGraph) return;
            if (serverGraph.renameConceptInMemberLists(moves).length > 0) {
                serverGraph.flushAll().catch((error: unknown) => console.warn("[rename] could not send the renamed lists", error));
            }
        },
        // A delete made here takes the document out of every Member's own lists on a synced graph
        // too, as a rename moves it in them, and leaves the debounce at once for the same reason.
        forgetInMemberLists: (names) => {
            if (!isServerStore || !serverGraph) return;
            if (serverGraph.forgetDocumentInMemberLists(names).length > 0) {
                serverGraph.flushAll().catch((error: unknown) => console.warn("[delete] could not send the updated lists", error));
            }
        },
        // A kind registered as being about a concept (a board, a Map View) follows a rename.
        followsConcept: (kind) => registry.get(kind)?.conceptTarget === true,
        // Extensions hear each concept a rename moved before their Views follow it (ADR 0121).
        // The Journal Template follows a rename of the page it names (ADR 0145), scoped pages
        // a rename carried along included, since each is told here.
        conceptRenamed: (from, to) => {
            bus?.emit("concept:renamed", { from, to });
            followJournalTemplateRename(from, to);
        },
    });

    /**
     * A protected page keeps no bookmarks (ADR 0159), wherever it was protected: here, in another
     * tab or on another device. Swept when the index changes (it flags pages that hold a cipher
     * fence), when protection changes, and when the bookmarks change. A flagged page is read and
     * judged by the editor's own rule before anything goes, and what it read as is forgotten when
     * the store says the page changed. On a synced graph every Member's bookmarks on it go. The
     * decision is in protected-bookmarks.ts.
     */
    const protectedBookmarks = createProtectedBookmarkSweeper({
        fencedPages: () => fencedPages(graphIndex?.allConcepts() ?? []),
        readTexts: storedTextsForBookmarkSweep,
        bookmarks: getBookmarks,
        remove: removeBookmarks,
        everyMember: () => {
            const sg = isServerStore ? serverGraph : undefined;
            if (!sg) return null;
            return {
                concepts: () => sg.bookmarkedConcepts(),
                removeOn: (conceptKeys) => {
                    // Out of the append debounce at once, as other background root-doc writes are.
                    if (sg.removeBookmarksOn(conceptKeys).length === 0) return;
                    sg.flushAll().catch((error: unknown) => console.warn("[bookmarks] could not send the removal", error));
                },
            };
        },
        notify: (text) => showNotice({ id: PROTECTED_BOOKMARKS_NOTICE_ID, tone: "info", text }),
        onError: (error) => console.warn("[bookmarks] could not remove the bookmarks of a protected page", error),
    });

    /**
     * Stored text for the protected-page sweep, read without opening anything. On a synced graph
     * it is the relay-checked batch read. On a folder graph it is an open document's buffer, which
     * holds a protect before the autosave writes it, else its file. Unread (null) keeps the bookmarks.
     */
    function storedTextsForBookmarkSweep(pages: readonly string[]): Promise<ReadonlyMap<string, string | null>> {
        const current = store;
        if (current && isServerStore) return serverStoredTexts(current as ServerDocumentStore)(pages);
        if (current) return folderDocumentTexts(current as FilesystemDocumentStore)(pages);
        return Promise.resolve(new Map(pages.map((page) => [page, null])));
    }

    // ── Protection (ADR 0057-0059) ──────────────────────────────────────────────────────────
    // The workspace owns the dialogs and the store writes; the commands only decide when to
    // offer an action, and the session owns the key and the lock lifecycle.

    /**
     * Shown when the graph's protection record could not be read in time — on a Server Backend
     * that is a vault fetch, and the answer decides whether this graph has a key at all. Acting
     * without it would offer to set a passphrase for a graph that already has one.
     */
    const PROTECTION_UNREACHABLE =
        "Could not check this graph’s protection. Check your connection and try again.";

    /**
     * A failed read keeps "try again"; a record that is there but unusable (damaged, or written
     * by a newer build) names itself and says what to do instead.
     */
    function protectionProblemMessage(): string {
        const problem = protection?.recordProblem;
        if (problem?.kind === "invalid") return `Could not check this graph’s protection: ${problem.message}.`;
        return PROTECTION_UNREACHABLE;
    }

    /**
     * Tell the editors that what they should draw for a protected fence has changed — a lock
     * transition, or a decryption landing. Neither is a document change, so nothing would redraw
     * on its own.
     *
     * Bumps the shared generation as well as dispatching, because the dispatch only reaches the
     * ACTIVE view: a second document pane would otherwise keep showing a locked card after the
     * graph was unlocked. The generation is what every other mounted editor watches.
     */
    function notifyProtectionChanged(): void {
        bumpProtectionGeneration();
        repaintTabPadlocks();
        // Graph-wide, for the surfaces that cannot watch the generation: the sidebar's lock
        // control, and a collab-bound editor that has to remount to show a projection.
        bus?.emit("protection:changed", {});
        // The Protected Documents View's icon is an open padlock while unlocked.
        sidebars.redraw();
        protectedBookmarks.schedule();
        const view = getActiveEditorView();
        if (view) view.dispatch({ effects: protectionTick.of() });
        // A lock transition is not a selection or doc change, so the Command Bar's mirror of
        // `bodyWritable` would otherwise keep the buttons live after the key had gone.
        refreshEditorContext(view);
    }

    /**
     * A document's protection changed. Two things must happen and only one of them is a redraw.
     *
     * The View must **remount**, not repaint: whether a document is collab-bound is decided once,
     * at mount, from whether the store hands over a `Y.Text` — and protection is exactly what
     * decides that (a Protected Document is withheld one, so it binds to the projection instead).
     * A document protected while its tab was already open would otherwise stay bound to the CRDT,
     * and unlocking it would update a buffer nothing was listening to.
     */
    function announceProtectionChanged(concept: string | null): void {
        notifyProtectionChanged();
        if (concept)
            bus?.emit("document:protection-changed", { documentId: concept });
    }

    /**
     * A [[Lock Now]]: the user's deliberate lock, as distinct from the app locking on its own.
     *
     * The three places the user can press it - the Sidebar control, a document's padlock and the
     * Command - all come through here, and nothing else does: the session's own `lockNow()` is
     * also what `pagehide` and a graph switch call, and those must never reach the Layout.
     *
     * Lock FIRST, then close. The lock's commit-before-discard is what guarantees nothing typed
     * is lost, and closing a locked tab is an already-supported path; closing first would run
     * every View's leave-tidy under a key that is about to go. Which tabs go is the padlock's own
     * predicate, so what closes is what the user can see will close.
     */
    function lockNow(): void {
        protection?.lockNow();
        if (!controller || !readLockSettings().closeOnLockNow) return;
        const ids = protectedDocumentPanels(
            controller.serialize().model,
            (target) => protectionKindOf(target) === "document",
        );
        for (const id of ids) controller.closePanel(id);
        // A Kanban Board's Task Detail is no tab, so it closes itself when it shows one.
        bus?.emit("protection:locked-now", {});
    }

    /**
     * A Protected Document's plaintext for the asset safety checks: the orphan scan and the
     * in-document delete search document text for an asset, and a protected document's text is
     * ciphertext. Read through the session at call time, so a scan run after unlocking reads
     * what one run before could not; null while locked or when the key is another member's.
     */
    async function readProtectedText(text: string): Promise<string | null> {
        const session = protection;
        return session ? protectedTextReader(session.service)(text) : null;
    }

    /**
     * Bring every pending edit to stored text before a check that reads it: an open protected
     * document's projection encrypts on a debounce (up to a minute while typing), and a
     * Filesystem Backend writes each buffer on an autosave debounce, so an image pasted moments
     * ago is otherwise in no stored text and would read as unused.
     */
    async function settlePendingWrites(): Promise<void> {
        await protectedStore?.commitAll();
        await (
            store as { flushAll?: () => Promise<void> } | undefined
        )?.flushAll?.();
    }

    /**
     * References to an asset inside this graph's Protected Documents, which the Derived Index
     * never holds (protected-asset-usage.ts). Stored text is read without opening anything: the
     * relay-checked batch read on a synced graph, the files on a folder graph.
     */
    /** An Asset has gone, however it was deleted: what this person kept about it in the open graph goes too. */
    function assetGone(targets: readonly string[], hash: string | null): void {
        // The lists are the tab's own, and may be the next graph's by the time the file is gone.
        if (session.isDisposed()) return;
        const goes = (bookmark: { hash: string; target: string }) => bookmark.hash === hash || targets.includes(bookmark.target);
        void removePdfBookmarksAt(getPdfBookmarks().filter(goes).map((bookmark) => bookmark.id)).catch(() => {});
        void removeEbookBookmarksAt(getEbookBookmarks().filter(goes).map((bookmark) => bookmark.id)).catch(() => {});
        for (const target of targets) {
            void removePdfFavourite(target).catch(() => {});
            recents?.forgetPdf(target);
        }
        // Closing the tab in front opens another, whose address closes Settings, and the orphan scan
        // reports there. Its tabs close with Settings.
        if (graphSettingsDialog) assetTabsToClose.push(...targets);
        else closeAssetTabs(targets);
    }

    /** The tabs of files deleted from Settings, closed when Settings closes. */
    const assetTabsToClose: string[] = [];
    function closeAssetTabs(targets: readonly string[]): void {
        for (const target of targets) controller?.closeView({ kind: "asset", target });
    }
    $effect(() => {
        // Both are read each time: the address leaves Settings a moment after the modal goes.
        const addressed = settingsTab !== null;
        const showing = graphSettingsDialog !== null;
        if (addressed || showing) return;
        // After the address has gone back to the entry under Settings, which may be a tab to close.
        void writeOwnHistory(() => closeAssetTabs(assetTabsToClose.splice(0)));
    });

    /** Delete the private state kept under a file's hash: a PDF's or an EBook's, whichever there is. */
    async function forgetAssetState(hash: string): Promise<void> {
        if (fsAdapter) return forgetFolderState(fsAdapter, graphId)(hash);
        const graph = serverGraph;
        if (!graph) return;
        const members = (await currentMembers?.().catch(() => [])) ?? [];
        await forgetSyncedState(hash, {
            members: [personalLists?.memberKey ?? null, ...members.map((member) => member.userId)],
            pdf: { index: (member) => graph.pdfStateIndex(member), state: () => createPdfService()?.state },
            ebook: { index: (member) => graph.ebookStateIndex(member), state: () => createEbookService()?.state },
        });
    }

    /** The open graph's asset tools, with what was kept about a deleted file forgotten (asset-forgetting.ts). */
    function forgettingTools(): GraphAssetTools | null {
        if (!assetTools) return null;
        // A synced graph that keeps deleted files keeps their private state with them (ADR 0184).
        const needsHashes = async () => !serverGraph || !(await keepsDeletedFiles());
        return forgettingAssetTools(assetTools, {
            synced: serverGraph !== undefined,
            known: (id) => assetHashes.get(id),
            needsHashes,
            forgetState: forgetAssetState,
            gone: assetGone,
        });
    }

    /** The hashes of files a delete has been asked about, null for a file no reader opens (asset-forgetting.ts). */
    const assetHashes = new Map<string, string | null>();

    /**
     * What a person keeps on a file that deleting it takes: their annotations on a PDF or an EBook,
     * and a Favourite. Asked before the delete's question, which says so. A synced graph that keeps
     * deleted files keeps the annotations with the file (ADR 0184), so they are not said to go.
     */
    async function assetHoldings(assetId: string, ref: string): Promise<FileHoldings | undefined> {
        const notes = await orphanNotesInput();
        const favourite = notes.favourites.has(assetId);
        if (!isReaderFile(ref)) {
            assetHashes.set(assetId, null);
            return favourite ? { annotated: false, favourite } : undefined;
        }
        const [hash, kept] = await Promise.all([readerFileHash(assetId), serverGraph ? keepsDeletedFiles() : false]);
        const annotated = hash !== null && !kept && notes.annotatedHashes.includes(hash);
        return annotated || favourite ? { annotated, favourite } : undefined;
    }

    /** A reader's file's hash, which its annotations are kept under, remembered for the delete. Read for each question: a file can be replaced on disk between two. */
    async function readerFileHash(assetId: string): Promise<string | null> {
        const hash = (await assetTools?.hashesOf?.([assetId]))?.get(assetId) ?? null;
        if (hash === null) assetHashes.delete(assetId);
        else assetHashes.set(assetId, hash);
        return hash;
    }

    /** How long a deleted file can be restored here, or that a delete cannot be undone, for one file or several. */
    async function keptSentence(many = false): Promise<string> {
        refreshKeptDays();
        return deleteOutcomeSentence(await keptDaysOf(graphVersions?.history), many);
    }

    /** A delete here cannot be undone: a folder graph, or a synced graph that keeps nothing. */
    async function deletesPermanently(): Promise<boolean> {
        if (!serverGraph) return true;
        return !(await keepsDeletedFiles());
    }

    /**
     * Say that files were deleted, with an Undo where the graph keeps them: the Undo restores each
     * from the Sync Server, as the Library's Deleted tab would.
     */
    function announceDeleted(files: readonly DeletedFile[]): void {
        const id = "files-deleted";
        const text = files.length === 1 ? `Deleted ${files[0].name}.` : `Deleted ${files.length} files.`;
        if (!graphVersions || !serverGraph) {
            showNotice({ id, tone: "info", text });
            return;
        }
        showNotice({
            id,
            tone: "info",
            text,
            actions: [{ id: "files-deleted-undo", label: "Undo", run: () => undoDelete(id, files) }],
        });
    }

    /** The notice's Undo: each file back from the Sync Server, and a notice for any that could not come back. */
    async function undoDelete(id: string, files: readonly DeletedFile[]): Promise<void> {
        dismissNotice(id);
        const outcomes = await Promise.all(files.map((file) => restoreDeletedFile(file.assetId).catch(() => "gone" as const)));
        const failed = outcomes.filter((outcome) => outcome === "gone").length;
        if (failed === 0) return;
        const text = failed === files.length ? "The delete could not be undone. Restore the files from the Library's Deleted tab." : `${failed} of the files could not be restored. Restore them from the Library's Deleted tab.`;
        showNotice({ id, tone: "error", text });
    }

    /** Bring a deleted file back from the Sync Server, and let the references on screen show it again. */
    async function restoreDeletedFile(assetId: string): Promise<"restored" | "live" | "gone"> {
        const versions = versionHistoryService();
        return versions ? versions.restoreAsset(assetId) : "gone";
    }

    /** The PDF tab's side of the open graph, for whichever backend it is on. */
    function createPdfService(): PdfGraphService | undefined {
        const context: PdfServiceContext = {
            graphId,
            permanent: deletesPermanently,
            tools: () => assetTools,
            usage: async (needles) => (!graphIndex || graphIndex.isBuilding() ? null : graphIndex.assetUsage(needles)),
            protectedUsage: unreadProtectedUsage(protectedConcepts),
            quickNoteTexts: allQuickNoteTexts,
            assetGone: (target, hash) => assetGone([target], hash),
            assetRenamed: (from, to, name) => {
                void renamePdfFavourite(from, to, name).catch(() => {});
                void followPdfRename(from, to, name).catch(() => {});
                void followEbookRename(from, to, name).catch(() => {});
                recents?.renamePdf(from, to, name);
                if (from === to) return;
                // The tab is keyed by the Asset's identity, which on a folder graph is the file's name.
                // Only a file that is open in a tab has one to re-key: a rename from the Library opens none.
                if (!controller?.isOpen({ kind: "asset", target: from })) return;
                controller.openView({ kind: "asset", target: to });
                controller.closeView({ kind: "asset", target: from });
            },
        };
        if (fsAdapter) {
            return createFolderPdfService({
                ...context,
                adapter: fsAdapter,
                assets: () => assetStore ?? null,
                store: () => store ?? null,
            });
        }
        const graph = serverGraph;
        if (!graph) return undefined;
        const memberKey = personalLists?.memberKey ?? null;
        const members = currentMembers;
        return createSyncedPdfService({
            ...context,
            graph,
            memberKey,
            memberKeys: async () => ((await members?.()) ?? []).map((member) => member.userId),
            keepsDeletedFiles,
            assets: () => (assetStore as ServerAssetStore | undefined) ?? null,
            store: () => store ?? null,
        });
    }

    /** The EBook tab's side of the open graph, for whichever backend it is on. */
    function createEbookService(): EbookGraphService | undefined {
        if (fsAdapter) return createFolderEbookService({ adapter: fsAdapter, graphId });
        const graph = serverGraph;
        if (!graph) return undefined;
        const members = currentMembers;
        return createSyncedEbookService({
            graph,
            memberKey: personalLists?.memberKey ?? null,
            memberKeys: async () => ((await members?.()) ?? []).map((member) => member.userId),
            keepsDeletedFiles,
        });
    }

    /**
     * Whether this synced graph keeps a deleted file for a while (ADR 0184), so a PDF's or EBook's
     * private state stays with it. Unknown counts as yes: a leftover private document costs a little
     * storage, where state removed too early is a person's annotations lost.
     */
    async function keepsDeletedFiles(): Promise<boolean> {
        const versions = graphVersions;
        if (!versions) return false;
        return versions.history.policy().then((policy) => policy.retentionDays > 0, () => true);
    }

    /**
     * The text of every [[Quick Note]] the open graph holds. A note can reference a file (ADR
     * 0186), so whatever counts a file's references reads these beside the index. On a synced
     * graph that is every member's notes, read for matching and shown to nobody.
     */
    function allQuickNoteTexts(): string[] {
        return serverGraph ? serverGraph.allQuickNoteTexts() : getQuickNotes().map((note) => note.text);
    }

    /**
     * A discarded Quick Note's files go with it when nothing else references them
     * (quick-note-file-cleanup.ts). Set beside `setQuickNotes`, and cleared by `resetQuickNotes`.
     */
    function deleteDiscardedNoteFiles(notes: readonly QuickNote[]): void {
        void deleteFilesOfDiscardedNotes(
            notes.map((note) => note.text),
            {
                tools: forgettingTools(),
                usage: async (needles) => (!graphIndex || graphIndex.isBuilding() ? null : graphIndex.assetUsage(needles)),
                protectedUsage: protectedUsageOf,
                noteTexts: allQuickNoteTexts,
            },
        ).catch((error: unknown) => {
            // The note is gone either way. A file left behind is found by the orphan scan.
            console.warn("[quick-notes] could not delete a discarded note's file", error);
        });
    }

    /**
     * The Library's side of the open graph: its files, where each is used, and a delete that keeps
     * every file something references (library-files.ts). Undefined where the graph has no asset storage.
     */
    function createLibraryFilesService(): LibraryFiles | undefined {
        const list = listGraphFiles;
        if (!list) return undefined;
        return createLibraryFiles({
            list,
            identify: (ref) => assetTools?.identify(ref) ?? null,
            references: async () => (!graphIndex || graphIndex.isBuilding() ? null : graphIndex.assetReferences()),
            mentions: async (needles) => (!graphIndex || graphIndex.isBuilding() ? null : graphIndex.assetUsage(needles)),
            // Never read: a question a person asks about files counts every Protected Document as not checked.
            protectedTexts: unreadProtectedTexts(protectedConcepts),
            namesIn: referencedAssetNames,
            quickNoteTexts: allQuickNoteTexts,
            // No tools to ask: the bytes stay, as they do offline.
            readiness: async () => (await assetTools?.readyToDeleteBytes()) ?? { ready: false, reason: "offline" },
            // The tools a delete from Settings uses: what was kept about a file goes with it, and the mirror follows.
            remove: async (ids) => (await mirrorAwareAssetTools()?.remove(ids)) ?? 0,
            // A PDF or an EBook can be read through a Favourite, or have notes on it, which go with it.
            holdings: async (files) => {
                const held = new Map<string, FileHoldings>();
                for (const file of files) {
                    const holds = await assetHoldings(file.id, file.ref).catch(() => undefined);
                    if (holds) held.set(file.id, holds);
                }
                return held;
            },
            permanent: deletesPermanently,
        });
    }

    /** The open graph's thumbnails (thumbnail-service.ts). Undefined where the graph has no files to list. */
    function createThumbnailsService(): Thumbnails | undefined {
        if (!listGraphFiles) return undefined;
        const backend = isServerStore ? "sync" : "folder";
        return graphThumbnails({ graphKey: `${backend}:${graphId}`, assets: () => tryGetActiveAssetStore(), server: thumbnailServer ?? undefined });
    }

    /** The reader of the graph's storage figures, on a synced graph that can be asked for them. */
    function libraryStorageService(): (() => Promise<LibraryStorage | null>) | undefined {
        return fetchGraphStorage ? readLibraryStorage : undefined;
    }

    /**
     * A synced graph's files, listed from its Sync Server. Each listing also carries the
     * TEMPORARY dedup token backfill (ADR 0053): an asset from before dedup tokens gets one, so its
     * next upload is reused. It rode on the orphan scan, which the Library's listing replaced. Best
     * effort: it counts its own failures and never fails the listing.
     */
    function syncedFileListing(server: ServerThumbnailDeps): () => Promise<GraphFile[]> {
        const backfill = (rows: readonly ListedFileRow[]) =>
            void backfillAssetDedupTokens({ graphId: server.graphId, baseUrl: server.baseUrl, syncToken: server.syncToken, keyring: keyringReader(server.keyring)() }, rows).catch((error: unknown) =>
                console.warn("[assets] the dedup tokens could not be backfilled", error),
            );
        return () => listServerFiles({ ...server, onListed: backfill });
    }

    /** The graph's files whose names match, for Search. Made at the first search: the listing it reads is set late in a graph's opening. */
    function searchFileNames(words: string): Promise<FileNameRow[]> {
        if (!fileNameSearch && listGraphFiles) fileNameSearch = createFileNameSearch(listGraphFiles);
        return fileNameSearch ? fileNameSearch(words) : Promise.resolve([]);
    }

    /**
     * What the open graph takes on the Sync Server, for the Library (library-storage.ts): the
     * graph's own figure for every member, and the owner's allowance for the owner alone.
     */
    async function readLibraryStorage(): Promise<LibraryStorage | null> {
        const figures = await fetchGraphStorage?.();
        if (!figures) return null;
        const api = serverApi;
        const [account, graphs] = api ? await Promise.all([api.me().catch(() => null), api.listGraphs().catch(() => null)]) : [null, null];
        return libraryStorageOf(figures, account, graphs?.find((graph) => graph.id === graphId)?.role === "owner");
    }

    /** The open graph's concepts, among them its Protected Documents. */
    function protectedConcepts() {
        return graphIndex?.allConcepts() ?? [];
    }

    /** How the open graph's Protected Documents are read for an automatic delete, a discarded Quick Note's files (protected-asset-usage.ts). */
    async function protectedUsageOf(needles: readonly string[]): Promise<ProtectedAssetUsage> {
        const current = store;
        const readStored =
            current && isServerStore
                ? serverStoredTexts(current as ServerDocumentStore)
                : current && fsAdapter
                  ? filesystemStoredTexts(current, fsAdapter)
                  : null;
        // No store to read from: every flagged document is unread, so the bytes stay.
        const unreadable = async (concepts: readonly string[]) =>
            new Map<string, string | null>(concepts.map((c) => [c, null]));
        return protectedUsageReader({
            concepts: () => graphIndex?.allConcepts() ?? [],
            readStored: readStored ?? unreadable,
            readProtected: readProtectedText,
            settle: settlePendingWrites,
        })(needles);
    }

    /**
     * The padlock's predicate, made to hold for a tab whose editor is NOT mounted.
     *
     * `protectionKindFor` answers only for documents an editor currently holds open — right for
     * the tab renderer, which repaints constantly and must not `open()` anything. But the mobile
     * presenter mounts one View at a time, so every protected tab but the active one has no
     * wrapper in that cache, answered undefined, and survived a Lock Now (reported 2026-09-14).
     *
     * The fallback is the [[Derived Index]]'s flag (`ConceptCandidate.protected`), the same
     * answer the Favourites padlock wears: synchronous, and held for every document on both
     * backends. Reading the stored text instead was tried and does not work for the case that
     * matters — a tab restored from the Layout and never activated since the reload has no text
     * loaded yet, because `open()` only STARTS the read, so `getText()` is empty and reads as
     * unprotected. The flag trails a protect by one ingest; a document protected seconds ago is
     * still the active one, and the cache answers for that.
     */
    function protectionKindOf(target: string): DocumentProtectionKind {
        const cached = protectedStore?.protectionKindFor(target);
        if (cached !== undefined) return cached;
        const key = conceptKey(target);
        const flagged = graphIndex?.allConcepts().some((c) => c.key === key && c.protected);
        return flagged ? "document" : "none";
    }

    /**
     * A View became the main region's active one: the signal [[Recents]] and the active-document
     * accessor both ride, whichever presenter reported it. The dockview renderer hands over the
     * View; the mobile one hands over a panel id, and until this was shared the mobile path only
     * ran the focus policy, so a phone never recorded a Recent (reported 2026-09-14).
     */
    function noteMainViewActivated(view: ViewRef): void {
        noteFileInFront(view.kind === "asset" ? view.target : null);
        if (view.kind === "asset") recents?.touchKnownPdf(view.target);
        touchBlockViewDocument(view);
        if (view.kind !== "document") return;
        setActiveDocument(view.target);
        // Becoming the main region's active View is exactly what makes a document Recent — the
        // same signal Navigation History rides.
        recents?.touch(view.target);
    }

    /**
     * A Block View is a visit to its document (ADR 0209): the document is Recent, and the active
     * document stays the one the person last had open whole.
     */
    function touchBlockViewDocument(view: ViewRef): void {
        const document = blockViewDocument(view);
        if (document) recents?.touch(document);
    }

    /**
     * The View behind a mobile activation. Asked of the controller, whose model already names it
     * (a copy's panel id is synthetic, so parsing it would name the wrong document); parsed only
     * while the controller does not exist yet — the eager activation during first restore.
     */
    function viewForActivatedPanel(panelId: string): ViewRef {
        const active = controller?.activeView();
        return active?.panelId === panelId ? active.view : parseViewKey(panelId);
    }

    /** What is known of the graph's protection record, for the Protected Documents View. */
    function protectionRecordState(session: ProtectionSession): ReturnType<ProtectionControls["record"]> {
        const problem = session.recordProblem;
        if (problem) return { state: "problem", message: problem.message };
        if (!session.service.isRecordKnown) return { state: "reading" };
        return { state: session.isConfigured ? "set-up" : "none" };
    }

    /** What the protected-fence augmentation reads to decide what each fence should show. */
    function buildProtectionStatus(
        session: ProtectionSession,
    ): ProtectionStatus {
        return {
            reasonAt: (docText, from) =>
                session.service
                    .describeFences(docText)
                    .find((d) => d.fence.from === from)?.reason ?? "locked",
            isReadable: () => session.isReadable,
            requestUnlock: () => void openUnlockProtection(null),
            lockNow,
        };
    }

    /**
     * Bumped whenever a tab mark could have changed — a lock transition, a document opening, or
     * the index learning which documents a publication includes.
     *
     * The desktop tabs are imperative DOM and repaint through `refreshTabIndicators`; the mobile
     * strip is a Svelte snippet and needs a reactive dependency instead. One counter drives both.
     */
    let padlockTick = $state(0);

    /** Redraw every tab mark, on both presenters. */
    function repaintTabPadlocks(): void {
        padlockTick++;
        // Locking is not a dockview event, so the padlocks would otherwise keep saying unlocked
        // after the key had gone.
        refreshTabIndicators();
    }

    /**
     * The publications whose page names a document under `includes:` (ADR 0082), from the
     * [[Derived Index]]'s candidate flag - synchronous, and answered for every document on both
     * backends without opening one. Empty for anything the index does not know yet.
     */
    function includeUsesOf(target: string): string[] {
        return graphIndex?.candidate(target)?.includeOf ?? [];
    }

    /**
     * The mark on one panel's tab: the padlock of a [[Protected Document]], else the globe of a
     * document a publication includes, else nothing. Protection wins the one slot, but the two
     * do not meet in practice: a protected document is never published, and protecting a public
     * one withdraws it first ({@link startProtect}).
     */
    function tabMarkFor(panelId: string): TabMark | null {
        const protection = protectionStateForPanel(panelId);
        if (protection) return { state: protection, title: protection === "locked" ? "Protected — locked" : "Protected — unlocked" };
        const view = parseViewKey(panelId);
        if (view.kind !== "document") return null;
        const uses = includeUsesOf(view.target);
        if (uses.length === 0) return null;
        return { state: "include", title: `Used in a publication: ${uses.join(", ")}. Its text is on the website.` };
    }

    /**
     * Whether what a panel shows is one of the person's [[Favourite]]s, so its tab wears a star: a
     * document by its concept, and a View whose kind can be a favourite (a Kanban Board, a Map
     * View, a PDF in its own tab) as that View (ADR 0169). Beside the mark, not in its slot: a
     * favourite can be protected or published too.
     */
    function tabIsFavourite(panelId: string): boolean {
        // Read first, so the phone's list follows a favourite added or removed.
        void padlockTick;
        const view = parseViewKey(panelId);
        if (view.kind === "document") return isFavourite(view.target);
        const favourite = viewFavourites.favouriteOf(view);
        return favourite !== null && isFavourite(favourite);
    }
    // A favourite added or removed, here or on another device, changes which tabs wear the star.
    onMount(() => subscribeFavourites(() => repaintTabPadlocks()));

    /**
     * The padlock state for one panel's tab: closed when a [[Protected Document]] is locked, open
     * when it is readable, and nothing at all for anything else.
     *
     * A page is protected whole or not at all (ADR 0060), and the padlock says which.
     *
     * Answered **only from documents already open**. A tab renderer runs for every panel on every
     * repaint, and `store.open()` is not a free read on a Server Backend — it retains a sync engine
     * and materialises the document. Opening one here to decide whether to draw a padlock is the
     * same mistake that once made warm tabs re-derive the whole graph. A panel whose document has
     * not opened yet simply has no padlock until {@link repaintTabPadlocks} next runs.
     */
    function protectionStateForPanel(panelId: string): "locked" | "unlocked" | null {
        // Read first, and unconditionally: this is what makes the MOBILE padlock reactive, and it
        // has to be a dependency even on the paths that bail out early — otherwise a tab that was
        // unprotected when it rendered would never learn that it since became protected.
        void padlockTick;
        const view = parseViewKey(panelId);
        if (view.kind !== "document") return null;
        if (protectedStore?.protectionKindFor(view.target) !== "document")
            return null;
        // Masked reads as locked here: the padlock answers "is anything readable on screen".
        return protection?.isReadable ? "unlocked" : "locked";
    }

    /**
     * Whether a concept has a document yet. A [[Draft]] - the New page row in Search, a
     * wikilink to a [[Pageless Concept]] - opens an editor over nothing, and the store first
     * hears of it at the first keystroke. Asked through `open`, which is what a protect does
     * next anyway, rather than through the index, which can lag a page just created.
     */
    function documentExists(concept: string): boolean {
        if (!store) return false;
        try {
            store.open(concept);
            return true;
        } catch (error) {
            if (error instanceof DocumentNotFoundError) return false;
            throw error;
        }
    }

    /** Whether a concept's stored document holds any protected content. */
    function isConceptProtected(concept: string): boolean {
        if (!store) return false;
        try {
            // The target IS the concept name (open-concept.ts), and the RAW store is read here
            // deliberately: the projection would hand back plaintext, which never holds a fence.
            return (
                documentProtection(store.open(concept).getText()).kind !==
                "none"
            );
        } catch {
            return false;
        }
    }

    /**
     * Write a document's pending save now. A protect or unprotect is reported as done the moment
     * the buffer changes, and a Filesystem Backend would otherwise leave the file in its previous
     * state until the autosave timer fired — plaintext on disk under a document the UI shows as
     * protected. A Server Backend writes to the durable outbox at once and has nothing to flush.
     */
    async function flushProtectionWrite(concept: string): Promise<void> {
        await (
            store as
                | { flushDocument?: (target: string) => Promise<void> }
                | undefined
        )?.flushDocument?.(concept);
    }

    /**
     * Wait for the record read that is off the graph-open critical path, so `isConfigured` can be
     * trusted - acting sooner read a configured graph as unconfigured. When that read failed (the
     * vault was locked, the server unreachable) read it once more now: the message the user was
     * shown says "try again", and the button they just pressed is the retry. False means stop -
     * the user has been told why.
     */
    async function protectionRecordReady(): Promise<boolean> {
        if (!protection) return false;
        if (!(await protection.ready())) {
            notify(PROTECTION_UNREACHABLE);
            return false;
        }
        if (protection.isUnreadable && !(await protection.refresh())) {
            notify(protectionProblemMessage());
            return false;
        }
        return true;
    }

    /** Open the unlock dialog, optionally resuming an action once the key is in memory. */
    async function openUnlockProtection(
        then: (() => void) | null,
    ): Promise<void> {
        if (!protection || !(await protectionRecordReady())) return;
        if (!protection.isConfigured) return;
        protectionPasskeyBound =
            (await boundPasskey(graphId, protection.fingerprint)) !== null;
        unlockingProtection = { hasPasskey: protectionPasskeyBound, then };
    }

    /**
     * Protect a document. A graph with no Protection Key gets the set-passphrase dialog first -
     * that is the one moment the "there is no recovery" warning is shown, so it is never skipped.
     *
     * `create` is the person's answer to the create-and-protect dialog for a [[Draft]]: the
     * document is created only once the protect itself runs, after the passphrase, so a person
     * who backs out of the passphrase is not left with an empty page they did not want.
     */
    async function startProtect(concept: string, options: { withdrawn?: boolean; create?: boolean } = {}): Promise<void> {
        // A page is created the moment something is typed into it (ADR 0050); until then there
        // is no document to encrypt. Asked in a dialog, and before the passphrase is asked for,
        // because creating the page is a decision of its own: the dialog says that one is made.
        const exists = documentExists(concept);
        if (!exists && !options.create) {
            protectingDraft = concept;
            return;
        }
        // A page not created yet is neither public nor an include, so it has nothing to withdraw.
        if (exists && !options.withdrawn && (await askToWithdraw(concept))) return;
        await withProtectionKey(concept, exists ? () => protectDocument(concept) : () => createAndProtect(concept));
    }

    /**
     * A protected document is never published (ADR 0082's consent rule cuts the other way too): a
     * public one, or one a publication names as a snippet, is withdrawn first, and only with the
     * user's say-so - a padlock that silently took a page off a website would be found by the
     * site's readers, not by its author. True when the dialog asking for that is open.
     */
    async function askToWithdraw(concept: string): Promise<boolean> {
        if (!store) return false;
        await store.whenReady?.(concept);
        const membership = readMembership(store.open(concept).getText());
        const uses = includeUsesOf(concept);
        if (!membership.isPublic && uses.length === 0) return false;
        protectingPublic = { concept, isPublic: membership.isPublic, uses };
        return true;
    }

    /** Run a protect once the key is in memory: set the passphrase first, or unlock, as the graph needs. */
    async function withProtectionKey(concept: string, run: () => Promise<void>): Promise<void> {
        if (!protection || !(await protectionRecordReady())) return;
        if (!protection.isConfigured) {
            settingProtectionPassphrase = {
                concept,
                then: () => void run(),
            };
            return;
        }
        if (!protection.isUnlocked) {
            await openUnlockProtection(() => void run());
            return;
        }
        await run();
    }

    /**
     * Create a [[Draft]]'s document, empty, then protect it. A page typed into meanwhile is taken
     * as it is, so nothing typed is overwritten.
     */
    async function createAndProtect(concept: string): Promise<void> {
        if (!store) return;
        try {
            if (!canCreateDocuments(store)) throw new Error("this graph cannot create a page here.");
            await createEmptyDocument(store, concept);
        } catch (e) {
            notify(`Could not create ${concept}: ${(e as Error).message}`);
            return;
        }
        await protectDocument(concept);
    }

    /** What the withdraw-and-protect dialog says: which of the two facts hold, and what is undone. */
    function protectingPublicMessage(pending: { concept: string; isPublic: boolean; uses: string[] }): string {
        const facts: string[] = [];
        if (pending.isPublic) facts.push("is public");
        if (pending.uses.length > 0) facts.push(`fills an include of ${pending.uses.length === 1 ? "the publication" : "the publications"} ${pending.uses.join(", ")}`);
        return `“${pending.concept}” ${facts.join(" and ")}. A protected document is never published, so protecting it takes it off every site at the next publish: its public and publications keys are removed${pending.uses.length > 0 ? ", and the include it fills goes empty until another page is named" : ""}.`;
    }

    async function protectDocument(concept: string): Promise<void> {
        if (!store || !protection) return;
        maybeShown();
        try {
            const doc = store.open(concept);
            const current = doc.getText();
            if (documentProtection(current).kind !== "none") return;
            const body = documentBody(current);
            const armoured = await protection.service.encrypt(body);
            // Through the projection when the document is open in an editor: the fence goes to
            // the store and the body the user is looking at is projected over it in one
            // synchronous step, so the editor never receives the fence. Writing the raw store
            // first and re-projecting afterwards flashed the locked card - the file flush, the
            // cache compaction and a decrypt later - over a page whose plaintext was on screen
            // the whole time; there is no protection in that flicker, the stored bytes are
            // ciphertext either way. A document nobody has open gets the raw write.
            if (!protectedStore?.protect(concept, armoured, body)) {
                // The body alone: the frontmatter stays as it is, unwritten.
                doc.applyChange(protectChange(current, armoured), "external");
            }
            // Remount NOW, before any await: on a Server Backend the editor is bound to the
            // CRDT and has just been handed the fence by it; the remount onto the projection
            // has to replace that before the browser paints, which it does while this stays in
            // one task. Persistence follows - it changes nothing on screen.
            announceProtectionChanged(concept);
            // Its pictures' references, kept with the size each was drawn at while the document was
            // not protected, must not stay in localStorage either. After the remount above, so the
            // editor now showing it records no more.
            forgetImageFootprintsIn(body);
            await flushProtectionWrite(concept);
            // The plaintext just replaced must not stay readable at rest in the Local Cache row
            // (a Server Backend; the Filesystem file was simply overwritten).
            await (
                store as { compactDocument?: (target: string) => Promise<void> }
            ).compactDocument?.(concept);
            await announceProtected(concept);
        } catch (e) {
            notify(`Could not protect ${concept}: ${(e as Error).message}`);
        }
    }

    /**
     * Say a document is protected, once its earlier versions are gone (ADR 0184): they hold its text
     * under the Graph Key alone, which every member can read. A removal that fails is said too.
     */
    async function announceProtected(concept: string): Promise<void> {
        const versions = graphVersions;
        const docId = versions ? (store as ServerDocumentStore).documentIdOf(concept) : undefined;
        let failure: unknown = null;
        if (docId && versions) await versions.history.documentProtected(docId).catch((error: unknown) => (failure = error));
        if (failure === null) {
            notify(`${concept} is protected. It is no longer searchable.`);
            return;
        }
        console.warn("[versions] could not remove the earlier versions of a document just protected", failure);
        // Only a Sync Server that could not be reached is a matter of being offline.
        notify(
            failure instanceof VersionApiUnavailableError
                ? `${concept} is protected. Its earlier versions could not be removed just now: remove them from its version history once you are back online.`
                : `${concept} is protected. Its earlier versions could not be removed: remove them from its version history.`,
        );
    }

    /** Remove protection: decrypt back to ordinary readable markdown. Needs the key. */
    /**
     * A masked graph comes back when the user is demonstrably in front of it: opening or acting
     * on a protected document while the page is visible and focused. Never otherwise - a
     * document opened by a background preload while the tab is hidden must stay masked.
     */
    function maybeShown(): void {
        if (!protection?.isConfigured || protection.status !== "masked") return;
        if (document.visibilityState === "visible" && document.hasFocus())
            protection.shown();
    }

    /** Envelopes that lost and this graph session has already said so about (`tellOfReplacedText`). */
    const crossedChangesSaid = new Set<string>();

    /**
     * Another device's write replaced text in a Protected Document (ADR 0246): the text typed
     * last is the one kept (ADR 0028), and a protected body cannot be merged. Where the graph has
     * Version History, what was replaced is kept as a version (`keepReplacedText`), so it can be
     * read and restored from there, and the person is told either way.
     *
     * Answers whether everything was kept, on which the document's fence drops the envelopes.
     */
    async function tellOfReplacedText(concept: string, replaced: ReplacedText): Promise<boolean> {
        const kept = await keepReplacedText(replaced, replacedTextKeeper(concept)).catch((error: unknown) => {
            console.warn("[protection] could not keep the replaced text as a version", error);
            return false;
        });
        // Envelopes that could not be kept stay in the fence and are read again at every open:
        // say so once.
        const said = replaced.unsaved === null && replaced.envelopes.every((envelope) => crossedChangesSaid.has(envelope));
        for (const envelope of replaced.envelopes) crossedChangesSaid.add(envelope);
        if (said) return kept;
        const openHistory = { label: REPLACED_EDITS_ACTION, run: () => void controller?.openView({ kind: "version-history", target: concept }) };
        notify(replacedTextMessage(concept, isServerStore ? "server" : "filesystem", replaced, kept), kept ? openHistory : undefined);
        return kept;
    }

    /** What keeps replaced text of `concept` as versions, or null on a graph with no Version History. */
    function replacedTextKeeper(concept: string): ReplacedTextKeeper | null {
        const versions = graphVersions;
        const docId = versions?.history.documentIdOf(concept);
        if (!versions || !docId || !isServerStore) return null;
        const snapshot = (store as ServerDocumentStore).versionSnapshot(docId);
        const session = protection;
        if (!snapshot || !session) return null;
        return {
            frontmatter: frontmatterPrefix(snapshot.text),
            seal: (body) => session.service.encrypt(body),
            record: async (text) =>
                (await versions.recorder.record(docId, "idle", { snapshot: { text, identity: snapshot.identity } })) === "queued",
        };
    }

    /**
     * The last active document masking could tell the kind of (`attentionStep`). A View that is
     * not a document, and a document whose text has not arrived, leave it as it was.
     */
    let activeDocumentKind: ActiveDocumentKind = "unknown";

    /**
     * Moving between documents (ADR 0058, ADR 0246). The graph stays shown while any Protected
     * Document is on screen, whichever Pane the caret is in, and is masked once none is and the
     * person is in an ordinary document. Both halves only count KNOWN documents: the active
     * document changes as a View mounts, before its store document is open, and masking on that
     * hid the very document being opened with nothing to bring it back.
     */
    function followAttention(): void {
        if (!protection?.isConfigured) return;
        const step = attentionStep({ protectedOnScreen: protectedViews.any, active: activeDocumentKind });
        if (step === "show") {
            // A Protected Document is on screen again, whether or not the window is attended
            // yet: what moving away masked is no longer left, so the window may show it.
            maskedByMoving = false;
            maybeShown();
        } else if (step === "mask" && protection.status !== "locked") {
            maskedByMoving = true;
            protection.navigatedAway();
        }
    }

    /**
     * Moving between documents masked the graph, and no Protected Document has been on screen
     * since. The window coming back does not show a graph masked that way (`mayShow`): the
     * person left their Protected Documents, the grace period is running, and leaving the window
     * and returning is no reason to stop it. Cleared by a lock, and by a Protected Document
     * coming back on screen. `spec/protection-lock` checks the rule (LeavingStartsTheGrace,
     * ReadingIsNotMasked).
     */
    let maskedByMoving = false;

    async function startUnprotect(concept: string): Promise<void> {
        if (!store || !protection) return;
        // The user is here and acting: a masked graph comes back before the read below, or
        // locks if its grace has run out, in which case the prompt is the right answer.
        maybeShown();
        if (!protection.isUnlocked) {
            await openUnlockProtection(() => void startUnprotect(concept));
            return;
        }
        try {
            const doc = store.open(concept);
            const current = doc.getText();
            const plaintext = await protection.service.readDocument(current);
            const next = unprotectDocumentText(current, plaintext);
            // A version of it as it was, protected (ADR 0184).
            graphVersions?.history.recordBefore(concept, "before_unprotect");
            doc.applyChange(
                { from: 0, to: current.length, insert: next },
                "external",
            );
            await flushProtectionWrite(concept);
            // Drop the projection, or its next save re-encrypts the old body over the plaintext
            // just written and the page is silently protected again — with no tab padlock, since
            // that reads the stored text. Seen in test.
            await protectedStore?.reproject(concept);
            announceProtectionChanged(concept);
            notify(
                `${concept} is no longer protected. It will be searchable again shortly.`,
            );
        } catch (e) {
            notify(
                `Could not remove protection from ${concept}: ${(e as Error).message}`,
            );
        }
    }

    /** Bind a passkey on this device to the graph's Protection Key. Needs the key in memory. */
    async function bindProtectionPasskey(): Promise<void> {
        const key = protection?.service.heldKey();
        if (!key) throw new Error("unlock this graph before binding a passkey");
        await enrolPasskey(graphId, key);
        protectionPasskeyBound = true;
    }

    /** Forget this device's passkey for the graph. Needs no key: only the device's wrap goes. */
    async function unbindProtectionPasskey(): Promise<void> {
        await unbindPasskey(graphId);
        protectionPasskeyBound = false;
    }

    /** Rename dialog state — the dialog itself is a presentation surface over the store. */
    let renaming = $state<{
        concept: string;
        /** What renaming the page to `candidate` would do. */
        plan: RenamePlan | null;
        /** No document yet - a [[Draft]] - so the dialog offers no alias arm (ADR 0064). */
        pageless: boolean;
        busy: boolean;
        error: string | null;
        /** A name typed into the document's frontmatter (ADR 0061); the dialog opens on it. */
        initialName?: string;
        /** Settles the frontmatter proposal that opened the dialog: the new concept, or null. */
        resolve?: (result: string | null) => void;
        /** The latest name typed, whose plan and scope rows are being worked out. */
        candidate: string;
        /** The name the plan and the scope rows shown are for: what Rename would act on. */
        rowsFor: string;
        /**
         * The scopes that name renames which other documents use, one row each (ADR 0065, amended
         * 2026-10-04): renamed everywhere when ticked, after the page itself.
         */
        scopeRows: LinkRenameRow[];
        /** How the page's own rename went, once a run has started. */
        pageStatus: RunStatus;
        /** The page's name once its own rename has run: what a title edit's proposal settles with. */
        renamedTo: string | null;
        /** What the run has renamed so far, for the notice when the dialog closes. */
        results: RenameResult[];
    } | null>(null);

    /** Delete confirmation state. */
    let deleting = $state<{
        concept: string;
        references: number | null;
        busy: boolean;
    } | null>(null);
    /**
     * How long this synced graph keeps a deleted document or file (ADR 0184), for the delete
     * confirmations: undefined on a Folder graph, `unknown` until the Sync Server has said.
     */
    let graphKeptDays = $state<number | "unknown" | undefined>(undefined);

    /** Read the period again as a delete is confirmed: the Owner's plan may have changed it. */
    function refreshKeptDays(): void {
        const versions = graphVersions;
        if (!versions) {
            graphKeptDays = undefined;
            return;
        }
        if (graphKeptDays === undefined) graphKeptDays = "unknown";
        void versions.history.policy().then(
            (policy) => {
                if (graphVersions === versions) graphKeptDays = policy.retentionDays;
            },
            () => {},
        );
    }
    /** A delete refused because a publication includes the document: which publications, for the dialog. */
    let deletingIncluded = $state<{ concept: string; publications: string[] } | null>(null);

    /**
     * An edit brought back a document that had gone (ADR 0039 §4). Said out loud: a document
     * silently reappearing explains nothing to whoever deleted it, and they would just delete
     * it again.
     */
    function noteResurrection(concept: string) {
        notify(`"${concept}" had been deleted - your edit restored it.`);
    }

    /** Open the rename dialog. The plan is recomputed as the typed name changes. */
    function startRename(concept: string) {
        // A rename that is running is never replaced: its rows are mid-way through the graph.
        if (renaming?.busy) return;
        // A proposal's dialog already open is replaced, and its question answered "no", so the
        // controller waiting on it moves on; otherwise that document's proposals queue forever.
        renaming?.resolve?.(null);
        dismissLinkRenames();
        renaming = {
            concept,
            plan: null,
            pageless: !documentExists(concept),
            busy: false,
            error: null,
            candidate: concept,
            rowsFor: concept,
            scopeRows: [],
            pageStatus: "waiting",
            renamedTo: null,
            results: [],
        };
        void refreshRenamePlan(concept, concept);
    }

    /**
     * The rename dialog as a question: opened on a name the user typed into the document's
     * frontmatter (ADR 0061), resolving to the new concept, or null when cancelled - at which
     * point the controller puts the old name back into the block.
     */
    async function promptRename(concept: string, initialName: string): Promise<string | null> {
        // Cancel puts the registry's name back into the block, so a name the store refuses
        // outright (a Protected Document's, which nothing may merge into, ADR 0062) never opens
        // the dialog: the refusal is said, and null hands the block back to the controller.
        const [plan, scopeRows] = await Promise.all([planFor(concept, initialName), scopeRowsFor(concept, initialName)]);
        if (plan?.refusal) {
            notify(`Could not rename: ${plan.refusal}`);
            return null;
        }
        // A rename that is running is never replaced; this proposal is answered "no" instead.
        if (renaming?.busy) return null;
        return new Promise((resolve) => {
            // A dialog already open (Rename… chosen by hand, or an earlier proposal) is replaced;
            // its question is answered "no" so the controller waiting on it moves on.
            renaming?.resolve?.(null);
            dismissLinkRenames();
            // A frontmatter proposal only ever comes from a document, so never pageless.
            renaming = {
                concept,
                plan,
                pageless: false,
                busy: false,
                error: null,
                initialName,
                resolve,
                candidate: initialName,
                rowsFor: initialName,
                scopeRows,
                pageStatus: "waiting",
                renamedTo: null,
                results: [],
            };
        });
    }

    /**
     * Cancel, or Close after a run that stopped part-way: what ran stays, said in one notice, and a
     * title edit's proposal settles with the page's name as it is now (null when it never moved, so
     * the old name goes back into the block).
     */
    function dismissRename() {
        const current = renaming;
        if (!current || current.busy) return;
        renaming = null;
        current.resolve?.(current.renamedTo);
        if (current.results.length > 0) notify(current.results.map(renameDocumentSummary).join(" "));
    }

    // ── Frontmatter as a proposal (ADR 0061) ──────────────────────────────────────────────────
    // The editor says when an episode in the block ended; the controller works out what the
    // block proposes against the registry and runs it, one dialog at a time; the stores apply.

    /** The registry as a lookup by concept key, rebuilt lazily after any registry change. */
    let identityIndex: Map<string, DocumentIdentity> | null = null;

    function identityOf(target: string): DocumentIdentity | null {
        if (!store) return null;
        if (!identityIndex) {
            identityIndex = new Map();
            for (const entry of store.listDocuments()) {
                identityIndex.set(entry.key, {
                    kind: entry.kind,
                    concept: entry.concept,
                    aliases: entry.aliases,
                    ...(isServerStore
                        ? {}
                        : { fileStem: fileStem(entry.fileName) }),
                });
            }
        }
        return identityIndex.get(conceptKey(target)) ?? null;
    }

    /**
     * The concept of the document that answers to `name`, by its title or one of its aliases, or
     * null when none does. A page's own title outranks another page's alias, as everywhere else.
     */
    function documentNamed(name: string): string | null {
        const titled = identityOf(name);
        if (titled) return titled.concept;
        const key = conceptKey(name);
        const holder = store?.listDocuments().find((entry) => entry.aliases.some((alias) => conceptKey(alias) === key));
        return holder?.concept ?? null;
    }

    /** The document as its editors hold it - the projection for a Protected Document. */
    function editorDocumentFor(target: string) {
        try {
            return (protectedStore ?? store)?.open(target) ?? null;
        } catch {
            return null;
        }
    }

    const frontmatterController = createFrontmatterController({
        backend: () => (isServerStore ? "server" : "filesystem"),
        textOf: (target) => editorDocumentFor(target)?.getText() ?? null,
        identityOf,
        applyAliases: async (target, aliases) => {
            try {
                await store?.setAliases(target, aliases);
            } catch (error) {
                // The block keeps what the person typed, and the mark offers to apply it again, so
                // nothing is lost: say why it did not apply.
                notify(
                    `Could not change the aliases of "${target}". ${error instanceof Error ? error.message : String(error)}`,
                );
            }
        },
        // Through the document every editor is showing, as an external change, so each of them
        // sees it; only the block is replaced, the body being verbatim in the rewritten text.
        writeBack: (target, patch) => {
            const doc = editorDocumentFor(target);
            if (!doc) return;
            const text = doc.getText();
            const next = withFrontmatterIdentity(text, patch);
            if (next === text) return;
            const before = frontmatterSpan(text)?.end ?? 0;
            const after = frontmatterSpan(next)?.end ?? 0;
            doc.applyChange(
                { from: 0, to: before, insert: next.slice(0, after) },
                "external",
            );
        },
        promptRename,
    });

    // ── An edited wikilink as a proposal (ADR 0065) ──────────────────────────────────────────
    // The editor says a link in a document named X and now names Y; the rename is proposed
    // only while X still exists elsewhere - a page with that exact name, a page whose NAME
    // is scoped by it ("Fishing for [[X]]" - the index holds body links only, so this is asked
    // of the registry), another instance in this document's live text (the index lags the
    // keystrokes that just happened), or an instance in any other document per the index. A
    // link written through an ALIAS proposes nothing: renaming an alias is not what the rename
    // dialog does.
    // The index answers from a worker, and may be busy ingesting the very edit that raised the
    // question, so the answer can take a moment: a status says what is being waited for, and
    // the dialog then opens at once, its impact figures filling in after (the wait is not
    // blocking, and nothing the user does in the meantime is lost).
    /** Whether `after` is another name of the page `before` names: it still reaches that page. */
    function namesSameDocument(before: string, after: string): boolean {
        const page = documentNamed(before);
        return page !== null && conceptKey(page) === conceptKey(documentNamed(after) ?? "");
    }

    /**
     * Whether `name` is used beyond `here`, the document being edited (ADR 0065): a page that
     * answers to it, by its title or one of its aliases; a page whose NAME or one of whose aliases
     * holds it as a scope (the index holds body links only, so this is asked of the registry); a
     * link in `here`'s live text (the index lags the keystrokes that just happened); or a link in
     * any other document, per the index. An index or a document that cannot say counts as a use: a
     * question the user can answer beats a rename never offered.
     *
     * For a scope of a page being renamed (`ownName`, ADR 0065, amended 2026-10-04) the page's own
     * rename already carries some of these: its name, the pages and aliases it scopes, and every
     * link to them, which hold the scope only as part of the page's name. Only a use beyond those
     * counts, so a document the index names is read to see whether it has one.
     */
    async function nameUsedBeyond(
        name: string,
        here: string,
        options: {
            ownName: boolean;
            backlinks: (name: string) => Promise<readonly { sourceConcept: string }[] | null>;
            /**
             * `here`'s text to read in place of the editor's: a replace asks before it writes
             * (ADR 0153), so the text that counts is the one the replace will leave.
             */
            hereText?: string;
        },
    ): Promise<boolean> {
        if (identityOf(name) || documentExists(name)) return true;
        const entries = store?.listDocuments() ?? [];
        const carried = (concept: string) => options.ownName && (conceptKey(concept) === conceptKey(here) || isScopedBy(concept, here));
        if (entries.some((entry) => !carried(entry.concept) && isScopedBy(entry.concept, name))) return true;
        if (entries.some((entry) => entry.aliases.some((alias) => !carried(alias) && isScopedBy(alias, name)))) return true;
        const usesIn = (text: string) =>
            options.ownName ? usesScopeBeyondPage(text, name, here) : rewriteWikilinkScope(text, name, name).count > 0;
        if (usesIn(options.hereText ?? editorDocumentFor(here)?.getText() ?? "")) return true;
        const groups = await options.backlinks(name);
        if (groups === null) return true;
        for (const group of groups) {
            if (conceptKey(group.sourceConcept) === conceptKey(here)) continue;
            if (!options.ownName) return true;
            const snapshot = await store?.snapshotDocument(group.sourceConcept).catch(() => null);
            if (!snapshot || usesIn(snapshot.text)) return true;
        }
        return false;
    }

    /**
     * The scope rows a name typed for `page` shows (ADR 0065, amended 2026-10-04): each scope the
     * name renames, read as an edited link reads, that something besides this page's own name
     * uses. A scope only this page's name holds has no row: renaming it would rename only this page.
     */
    async function scopeRowsFor(page: string, typed: string): Promise<LinkRenameRow[]> {
        const rows: LinkRenameRow[] = [];
        for (const edit of scopeRenamesInTypedName(page, typed)) {
            if (!asksSomething(edit, namesSameDocument)) continue;
            const used = await nameUsedBeyond(edit.before, page, { ownName: true, backlinks: documentMutations.previewBacklinks });
            if (!used) continue;
            const after = edit.after.trim();
            rows.push({
                before: edit.before,
                after,
                plan: await planFor(edit.before, after),
                pageless: !documentExists(edit.before),
                status: "waiting",
                error: null,
            });
        }
        return rows;
    }

    const linkRenameController = createLinkRenameController({
        sameDocument: namesSameDocument,
        // A name a page answers to, its title or one of its aliases, exists while the page does:
        // editing a link that says it proposes renaming that name (ADR 0065, amended 2026-10-04,
        // for an alias). The index is waited for, since the answer decides what is asked.
        existsElsewhere: (target, before) =>
            withProgressNotice(`Checking whether "${before}" is used elsewhere…`, () =>
                nameUsedBeyond(before, target, { ownName: false, backlinks: documentMutations.backlinksCaughtUp }),
            ),
        promptRenames: (target, renames) => promptLinkRenames(target, renames),
        conceptMoved: (before, after) =>
            documentMutations.followConceptMove(before, after),
    });

    /**
     * A replace from the find box that changes the name in a wikilink asks first (ADR 0153), with
     * the rows an edited link proposes, worked out against the text the replace will leave.
     */
    const replaceRenames = createReplaceRenames({
        sameDocument: namesSameDocument,
        usedBeyond: (target, name, textAfter) =>
            nameUsedBeyond(name, target, { ownName: false, backlinks: documentMutations.backlinksCaughtUp, hereText: textAfter }),
        conceptMoved: (before, after) => documentMutations.followConceptMove(before, after),
        ask: (target, renames, question) => askReplaceRenames(target, renames, question),
        runRenames: () => runReplaceRenames(),
    });

    /** The replace being asked about, so the dialog can be closed when the box is done with it. */
    let replaceAsked: ReplaceRequest | null = null;
    /** The dialog a replace's question opened, by id: its renames run there and nowhere else. */
    let replaceDialogId = 0;
    /**
     * Settles when no replace is being asked about. An edited link's question waits for it, as it
     * waits for a run (`linkRenameRun`): taking the dialog over would cancel the replace's question
     * without a word, or after Confirm lose its renames.
     */
    let replaceQuestion: Promise<void> = Promise.resolve();

    async function replaceWithRenames(request: ReplaceRequest): Promise<ReplaceOutcome> {
        let settle = () => {};
        replaceQuestion = new Promise((resolve) => (settle = resolve));
        replaceAsked = request;
        try {
            return await replaceRenames.replace(request);
        } finally {
            // A replace the editor refused after the dialog, or one left with nothing to ask after
            // Confirm, leaves the dialog open with nothing to run.
            if (linkRenaming?.replace?.request === request) linkRenaming = null;
            if (replaceAsked === request) replaceAsked = null;
            settle();
        }
    }

    /** Wait until no rename run and no replace's question is in progress. */
    async function linkDialogsSettled(): Promise<void> {
        for (;;) {
            const run = linkRenameRun;
            const question = replaceQuestion;
            await Promise.all([run, question]);
            if (run === linkRenameRun && question === replaceQuestion) return;
        }
    }

    /** Open the rename dialog for a replace and wait for its answer. Shown again, it replaces itself. */
    async function askReplaceRenames(target: string, renames: readonly ProposedRename[], question: ReplaceQuestion): Promise<"confirm" | "outside" | "cancel"> {
        await linkRenameRun;
        const request = replaceAsked;
        if (!request) return "cancel";
        return new Promise((answer) => {
            renaming?.resolve?.(null);
            renaming = null;
            if (linkRenaming) linkRenaming.busy = false;
            dismissLinkRenames();
            const id = ++linkRenamePrompts;
            replaceDialogId = id;
            linkRenaming = {
                id,
                target,
                rows: renames.map((rename) => ({
                    before: rename.before,
                    after: rename.after,
                    plan: null,
                    pageless: !documentExists(rename.before),
                    status: "waiting",
                    error: null,
                })),
                busy: false,
                results: [],
                // Closed before it is answered: Cancel. The text was never changed.
                resolve: () => answer("cancel"),
                replace: { ...question, request, answered: false, answer, choices: null },
            };
            renames.forEach((rename, index) => {
                void planFor(rename.before, rename.after, target).then((plan) => {
                    if (linkRenaming?.id === id) linkRenaming.rows[index].plan = plan;
                });
            });
        });
    }

    /**
     * **Find in document** on a tab's menu (ADR 0153): the tab to the front, then find opened in
     * its own editor, which a request reaches from that editor as Mod+F's does.
     */
    async function findInDocumentTab(concept: string) {
        controller?.openView(conceptView(concept));
        // A frame, so the menu has closed and handed focus back before the box takes it.
        await tick();
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const host = [...document.querySelectorAll<HTMLElement>("[data-find-host]")].find(
            (element) => element.dataset.docTarget === concept && element.offsetParent !== null,
        );
        // The tab's own editor comes first: a Journal Roll's days sit inside its scroller.
        const editorDom = host?.querySelector<HTMLElement>(".document-view__editor .cm-editor");
        const view = editorDom ? EditorView.findFromDOM(editorDom) : null;
        if (view) requestFind(view.dom, "open", view);
    }

    /** The box chose **Replace outside wikilinks only**: nothing is renamed. */
    function replaceOutsideLinks() {
        const current = linkRenaming;
        if (!current?.replace || current.busy) return;
        const { answer } = current.replace;
        linkRenaming = null;
        answer("outside");
    }

    /** The text is replaced: run the ticked renames in the open dialog. Resolves when it closes. */
    function runReplaceRenames(): Promise<void> {
        const current = linkRenaming;
        const choices = current?.replace?.choices;
        if (!current || current.id !== replaceDialogId || !choices) return Promise.resolve();
        return new Promise((resolve) => {
            current.resolve = resolve;
            current.busy = false;
            void confirmLinkRenames(choices);
        });
    }

    /**
     * The renames one link edit proposes, asked together (ADR 0065, amended 2026-10-03). The
     * dialog keeps each row's tick and strategy; this keeps the rows, their plans and how the run
     * went, and runs them.
     */
    let linkRenaming = $state<{
        /** Each prompt mounts a fresh dialog, whose ticks start from the rows it opens with. */
        id: number;
        /** The document whose edited link proposed these renames. */
        target: string;
        rows: LinkRenameRow[];
        busy: boolean;
        /** What the run has renamed so far, for the notice when the dialog closes. */
        results: RenameResult[];
        /** Settles the controller's question once the dialog is done with. */
        resolve: () => void;
        /**
         * Asked by a replace from the find box, before any text changed (ADR 0153): the size of
         * the replace, why the question is asked again, and the box's answer. The first Confirm
         * answers it, and the renames run once the box has written the text.
         */
        replace?: {
            replaced: number;
            notice: string | null;
            request: ReplaceRequest;
            answered: boolean;
            answer: (answer: "confirm" | "outside" | "cancel") => void;
            choices: LinkRenameChoice[] | null;
        };
    } | null>(null);
    let linkRenamePrompts = 0;
    /** Settles when no run of the dialog is in progress. */
    let linkRenameRun: Promise<void> = Promise.resolve();

    /**
     * Ask about the renames an edit proposes. The dialog opens at once and each row's plan fills
     * in as the index answers: the wait is the index's, and the user has already been told
     * about it. Resolves when the dialog closes, whatever was renamed. A run in progress is never
     * replaced: another document's proposal waits for it to finish.
     */
    async function promptLinkRenames(target: string, renames: readonly ProposedRename[]): Promise<void> {
        await linkDialogsSettled();
        return new Promise((resolve) => {
            // A dialog already open is replaced, and its question answered, as promptRename does.
            renaming?.resolve?.(null);
            renaming = null;
            dismissLinkRenames();
            const id = ++linkRenamePrompts;
            linkRenaming = {
                id,
                target,
                rows: renames.map((rename) => ({
                    before: rename.before,
                    after: rename.after,
                    plan: null,
                    pageless: !documentExists(rename.before),
                    status: "waiting",
                    error: null,
                })),
                busy: false,
                results: [],
                resolve,
            };
            renames.forEach((rename, index) => {
                void planFor(rename.before, rename.after, target).then((plan) => {
                    if (linkRenaming?.id === id) linkRenaming.rows[index].plan = plan;
                });
            });
        });
    }

    /**
     * Close the dialog: what ran stays, said in one notice, and the controller moves on. A
     * running dialog refuses, as the dialog shell refuses dismissal while busy.
     */
    function dismissLinkRenames() {
        const current = linkRenaming;
        if (!current || current.busy) return;
        linkRenaming = null;
        if (current.results.length > 0) notify(current.results.map(renameDocumentSummary).join(" "));
        current.resolve();
    }

    /**
     * Run the ticked renames outermost first (the rows' order), stopping at the first failure
     * with the dialog open and each row marked. A Retry runs again from the failed row.
     */
    async function confirmLinkRenames(choices: LinkRenameChoice[]) {
        const current = linkRenaming;
        if (!current || current.busy) return;
        // A replace's question: the text is not replaced yet. The box plans again and writes it,
        // then runs these choices through `runReplaceRenames` (ADR 0153).
        if (current.replace && !current.replace.answered) {
            current.replace.answered = true;
            current.replace.choices = choices;
            current.busy = true;
            current.resolve = () => {};
            current.replace.answer("confirm");
            return;
        }
        current.busy = true;
        let settle = () => {};
        linkRenameRun = new Promise((resolve) => (settle = resolve));
        // What the dialog showed for each row when Rename was pressed.
        const shown = previewPlans(current.rows.map((row, index) => ({ plan: row.plan, ticked: choices[index]?.ticked ?? false })));
        try {
            const completed = await runInOrder(
                current.rows.map((row, index) => ({ ticked: choices[index]?.ticked ?? false, status: row.status })),
                async (index) => {
                    const row = current.rows[index];
                    // Planned afresh: an earlier rename in this run may have moved names this one
                    // would have cascaded into, or taken a name it now lands on. The store re-plans
                    // and refuses on its own; this plan says what to re-key, and whether it merges.
                    const plan = await documentMutations.planRename(row.before, row.after);
                    if (plan?.refusal) throw new Error(plan.refusal);
                    // Never a merge the dialog did not show: an earlier rename can create the very
                    // name this one lands on. The row shows it now, and Retry is the consent.
                    const before = shown[index];
                    if (plan && mergeCount(plan) > (before ? mergeCount(before) : 0)) {
                        row.plan = plan;
                        shown[index] = plan;
                        throw new Error(
                            `Renaming "${row.before}" now merges documents, after the renames above it. The merge is shown below; choose Retry to go ahead.`,
                        );
                    }
                    current.results.push(
                        await documentMutations.rename(row.before, plan, row.after, choices[index].strategy),
                    );
                },
                (index, status, error) => {
                    current.rows[index].status = status;
                    current.rows[index].error = error;
                },
            );
            current.busy = false;
            if (completed && linkRenaming === current) dismissLinkRenames();
        } finally {
            current.busy = false;
            settle();
        }
    }

    /**
     * Recompute the impact for a candidate name (ADR 0038 §1): how many scoped concepts come
     * with it, how many merge, how many documents reference it. Preview and effect come from
     * the same plan, so they cannot drift.
     */
    async function refreshRenamePlan(concept: string, candidate: string) {
        const current = renaming;
        if (!current || current.concept !== concept || current.busy) return;
        current.candidate = candidate;
        const [plan, scopeRows] = await Promise.all([planFor(concept, candidate), scopeRowsFor(concept, candidate)]);
        // A newer name was typed meanwhile, a run began, or the dialog went: this answer is stale.
        if (renaming !== current || current.candidate !== candidate || current.busy) return;
        current.plan = plan;
        current.scopeRows = scopeRows;
        current.rowsFor = candidate;
    }

    /** The plan for a candidate name, or null when it could not be computed. */
    async function planFor(
        concept: string,
        candidate: string,
        editingTarget?: string,
    ): Promise<RenamePlan | null> {
        try {
            const plan = await documentMutations.planRename(concept, candidate);
            if (!plan || !editingTarget) return plan;
            // The index lags the edit that proposed this rename: while it still lists the
            // editing document under the old name, and that document's live text no longer
            // says it, the count is one too many (ADR 0065). Only a BODY listing is lag: a
            // document scoped by the concept is listed for its title (ADR 0083), which the
            // count never included, so that row is not the one too many.
            const text = editorDocumentFor(editingTarget)?.getText() ?? "";
            if (rewriteWikilinkScope(text, concept, concept).count > 0) return plan;
            const groups = (await documentMutations.previewBacklinks(concept)) ?? [];
            const stale = groups.some(
                (group) =>
                    referencedInBody(group, concept) &&
                    conceptKey(group.sourceConcept) === conceptKey(editingTarget),
            );
            return stale
                ? { ...plan, referencingDocuments: Math.max(0, plan.referencingDocuments - 1) }
                : plan;
        } catch {
            // A failed plan must not block the dialog; it just shows no impact figures.
            return null;
        }
    }

    /** Open the delete confirmation, reporting what points at the document (ADR 0039 §3). */
    async function startDelete(concept: string) {
        // A document a publication names under `includes:` is refused, not confirmed: the site
        // would lose its footer or scripts and the publication page would name a page that is
        // gone. The include reference has to go first, and the dialog says where it is.
        const uses = includeUsesOf(concept);
        if (uses.length > 0) {
            deletingIncluded = { concept, publications: uses };
            return;
        }
        // Straight from the index - no need to plan a rename just to count links. The index
        // answers from a worker now, so the count arrives a beat after the dialog.
        deleting = { concept, references: 0, busy: false };
        refreshKeptDays();
        const references =
            (await documentMutations.referenceCount(concept)) ?? 0;
        if (deleting?.concept === concept)
            deleting = { ...deleting, references };
    }

    async function confirmDelete() {
        const current = deleting;
        if (!current || !store) return;
        deleting = { ...current, busy: true };
        try {
            await documentMutations.delete(current.concept);
            deleting = null;
            notify(`Deleted "${current.concept}".`);
        } catch (err) {
            deleting = null;
            notify(`Could not delete: ${(err as Error).message}`);
        }
    }

    /**
     * Run a page's rename (ADR 0065, amended 2026-10-04): the page itself first, to the name typed,
     * then each ticked scope everywhere, outermost first, each planned afresh as it runs. "Rename
     * just this page" ticks no scope. A failure stops the run with the dialog open and each row
     * marked; Retry runs on from the failed row, and Close keeps what is done.
     */
    async function confirmRename(next: string, strategy: RenameLinkStrategy, scopes: LinkRenameChoice[]) {
        const current = renaming;
        if (!current || !store || current.busy) return;
        // Rename pressed before the rows followed the name typed: work them out now, and when the
        // name renames a scope, show its row rather than run without asking. A run only ever does
        // what the dialog showed.
        if (current.rowsFor !== next && current.pageStatus === "waiting") {
            await refreshRenamePlan(current.concept, next);
            if (renaming !== current || current.rowsFor !== next) return;
            if (current.scopeRows.length > 0 || current.plan?.refusal) return;
        }
        current.busy = true;
        current.error = null;
        const ticked = [true, ...current.scopeRows.map((_, index) => scopes[index]?.ticked ?? false)];
        // What the dialog showed for each row when Rename was pressed.
        const shown = previewPlans([current.plan, ...current.scopeRows.map((row) => row.plan)].map((plan, index) => ({ plan, ticked: ticked[index] })));
        try {
            const completed = await runInOrder(
                [current.pageStatus, ...current.scopeRows.map((row) => row.status)].map((status, index) => ({ ticked: ticked[index], status })),
                async (index) => {
                    if (index === 0) {
                        const result = await documentMutations.rename(current.concept, current.plan, next, strategy);
                        current.results.push(result);
                        current.renamedTo = result.concept;
                        return;
                    }
                    const row = current.scopeRows[index - 1];
                    // Planned afresh: the page's own rename has just moved names this one would
                    // have cascaded into. The store re-plans and refuses on its own; this plan says
                    // what to re-key, and whether it merges.
                    const plan = await documentMutations.planRename(row.before, row.after);
                    if (plan?.refusal) throw new Error(plan.refusal);
                    // Never a merge the dialog did not show; the row shows it now, and Retry is the consent.
                    const before = shown[index];
                    if (plan && mergeCount(plan) > (before ? mergeCount(before) : 0)) {
                        row.plan = plan;
                        shown[index] = plan;
                        throw new Error(
                            `Renaming "${row.before}" now merges documents, after the rename above it. The merge is shown below; choose Retry to go ahead.`,
                        );
                    }
                    current.results.push(await documentMutations.rename(row.before, plan, row.after, scopes[index - 1].strategy));
                },
                (index, status, error) => {
                    if (index === 0) {
                        current.pageStatus = status;
                        current.error = error;
                    } else {
                        current.scopeRows[index - 1].status = status;
                        current.scopeRows[index - 1].error = error;
                    }
                },
            );
            current.busy = false;
            if (completed && renaming === current) dismissRename();
        } finally {
            current.busy = false;
        }
    }

    // Today's [[Journal Concept]] is `todayISO()` at the moment of use, never a mount-time
    // constant: a workspace left open overnight must reach the new day (the Alt+J command and
    // the sidebar's button both read the clock when invoked). Computed, never created —
    // reaching a day writes nothing until something is typed into it (ADR 0056).
    let detachReconcile: (() => void) | undefined;
    /** The folder of a graph that may be in a Git repository, or undefined. */
    let gitFolder = $state.raw<FileSystemDirectoryHandle>();
    let stopWatch: (() => void) | undefined;
    let conflict = $state<DocumentConflict | null>(null);
    /** The conflict's choice is being written or read, so a second press cannot run it again. */
    let resolvingConflict = $state(false);
    /** Why the last choice did not go through; the conflict stays open to choose again. */
    let conflictError = $state<string | null>(null);
    let navEngine: HistoryEngine | undefined;
    let readingPositions: ReadingPositionStore | undefined;
    /** This graph's [[Former Name]]s on this device: names left by renames that updated the links. */
    let formerNames: FormerNameStore | undefined;
    let taskFilter: TaskFilterStore | undefined;
    let backlinksPreferences: BacklinksPreferencesStore | undefined;
    // True while a presenter (re)build is assembling the layout, so transitional
    // focus events are not recorded as Visits (mirrors suppressSave).
    let suppressNav = true;
    // The deep-link + seed step runs on the FIRST mount only; a presenter swap
    // carries live state and keeps its current Visit.
    let seeded = false;
    // Settings asked for before that seed, opened just after it (openGraphSettings).
    let settingsAskedBeforeSeed: {
        tab?: SettingsTab;
        options: { publishReport?: string; agentsSubTab?: string };
    } | null = null;

    // Debounced layout persistence. Fed by the controller's onChange (open/close/
    // focus/collapse) and the dockview renderer's onGeometryChange (drag/resize),
    // so every user layout change is saved per graph. Suppressed during restore /
    // the presenter swap so transitional events don't overwrite good state.
    // `saveTimer` is set only while a save is waiting, so a flush after the save
    // has run writes nothing. A tab that closes with nothing unsaved must not put
    // its older Layout back over a newer one that another tab of this graph saved.
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    let suppressSave = false;

    function saveLayout() {
        if (controller && layoutStore)
            void layoutStore.save(graphId, controller.serialize());
    }

    function scheduleSave() {
        if (suppressSave) return;
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = undefined;
            saveLayout();
        }, 300);
    }

    // A browser-level unload (tab close, reload, address-bar navigation) never
    // runs Svelte teardown, so a debounced layout save / Reading Position write
    // pending at that moment would be silently lost. pagehide is the last
    // reliable moment to flush both.
    function flushPersistence() {
        if (saveTimer) {
            clearTimeout(saveTimer);
            saveTimer = undefined;
            saveLayout();
        }
        readingPositions?.flush();
        taskFilter?.flush();
        backlinksPreferences?.flush();
        // Edits still waiting for an idle version are kept now (ADR 0184): the text is read here,
        // and the sealed version waits in the outbox until the graph next opens if need be.
        graphVersions?.recorder.settle();
        writePendingEdits();
    }

    /**
     * Leaving the page (another tab or app, or a phone's home screen) keeps the edits still
     * waiting for an idle version, and writes those still waiting to be saved. `visibilitychange`
     * comes before `pagehide` and is the last event a phone reliably sends, so both start while the
     * page can still finish them.
     */
    function keepEditsWhenHidden() {
        if (document.visibilityState !== "hidden") return;
        graphVersions?.recorder.settle();
        writePendingEdits();
    }

    /**
     * A page that is going gets no time to finish a write: one started on `pagehide` is dropped with
     * the page (`tests-client/folder-graph-close.test.ts`). So while an edit is not in the folder yet,
     * or a save of it failed, the browser asks before it closes or leaves the page, and staying saves
     * the edit. The wait is the autosave's, so a person who pauses before closing is not asked.
     * A Native App's shell waits for the page instead (`saveBeforeLeaving`).
     */
    function askBeforeLosingEdits(event: BeforeUnloadEvent) {
        if (isNativeApp() || !editsNotInFolder()) return;
        writePendingEdits();
        event.preventDefault();
    }

    /** Whether a folder graph has edits its folder does not hold. */
    function editsNotInFolder(): boolean {
        const folder = store as Partial<FilesystemDocumentStore> | undefined;
        if (!folder?.unsavedTargets) return false;
        return folder.unsavedTargets().length > 0 || (protectedStore?.hasPendingWrites ?? false);
    }

    /** Before a Native App's window closes: write every edit, and name this graph when one cannot be written. */
    async function saveBeforeLeaving(): Promise<string | null> {
        flushPersistence();
        try {
            await settlePendingWrites();
            return null;
        } catch (err) {
            console.warn("[workspace] edits are unsaved as the window closes", err);
            return `Some of your latest edits in ${graphDisplayName || "this graph"} could not be saved, and closing loses those edits.`;
        }
    }

    /**
     * Start writing every edit that is waiting for its autosave. A write that fails is reported
     * where every failed save is, so nothing is said here.
     */
    function writePendingEdits() {
        void settlePendingWrites().catch((err) => console.warn("[workspace] pending edits were not all written", err));
    }

    /**
     * The five residents (CONTEXT.md → Sidebar) as the Commands reach them. Backlinks is keyed by
     * the document it opened on, so its fallback is today, the seed the default Layout uses; the
     * others are singletons.
     */
    const RESIDENTS: Record<"graph" | "backlinks" | "tasks" | "protectedDocuments", Resident & { command: string }> = {
        graph: { kind: "document-tree", fallback: () => ({ kind: "document-tree", target: "root" }), command: "graph.open" },
        backlinks: { kind: "backlinks", fallback: () => ({ kind: "backlinks", target: todayISO() }), command: "backlinks.open" },
        tasks: { kind: TASKS_VIEW.kind, fallback: () => TASKS_VIEW, command: "tasks.open" },
        protectedDocuments: { kind: PROTECTED_DOCUMENTS_VIEW.kind, fallback: () => PROTECTED_DOCUMENTS_VIEW, command: "protection.open" },
    };

    /**
     * Reset workspace, confirmed: the Layout a brand-new graph opens with, over a fresh
     * presenter, with the person's Sidebar Arrangement back at its defaults (ADR 0199), plus the per-device state that hangs off the old arrangement
     * (workspace-reset.ts). The same teardown-and-remount the desktop/phone switch uses, so
     * every open editor is torn down the way it is there - nothing typed is lost, because
     * editors write through to the store as they go. The URL goes back to the graph root
     * (replaced, not pushed: Back must not return to an address whose tab is now closed), and
     * the fresh Layout's own today-journal becomes the active document as on a first open.
     */
    async function resetWorkspace() {
        resetDialogOpen = false;
        const attempt = openAttempt;
        if (!attempt || phase !== "ready") return;
        try {
            await session.transitionPresenter(async () => {
                attempt.checkpoint();
                forgetWorkspaceCompanions(graphId);
                readingPositions = createReadingPositions(graphId);
                taskFilter = createTaskFilterStore(graphId);
                backlinksPreferences = createBacklinksPreferencesStore(graphId);
                if (workspaceGeneration !== undefined) {
                    updateWorkspaceServices(workspaceGeneration, {
                        readingPositions,
                        taskFilter,
                        backlinksPreferences,
                    });
                }
                sidebars.detach();
                renderer?.destroy?.();
                controller = undefined;
                renderer = undefined;
                mobileRenderer = undefined;
                // After the old Layout is let go and before the fresh one is made, so the fresh
                // one is written, and turned, for the arrangement it will show.
                sidebars.binding.reset();
                void writeOwnHistory(() =>
                    goto(`${graphUrl(graphAddress)}${withoutSettingsTab(page.url.search)}`, {
                        shallow: true,
                        replace: true,
                        state: chosenGraphState({ id: graphId }),
                    }),
                );
                await attempt.wait(tick());
                await mountPresenter(attempt, freshLayout().model);
                notify("Workspace reset");
            });
        } catch (error) {
            if (!(error instanceof GraphSessionCancelledError)) throw error;
        }
    }

    /**
     * Share this graph: open the invite dialog the Dashboard opens, over the workspace. The
     * invite is sealed and pinned with the vault key, opened here with the key this device holds
     * for the graph's server. Without that key (Encryption Keys locked since the graph opened)
     * the notice says where to unlock them, and nothing is sent.
     */
    async function shareGraph() {
        const api = serverApi;
        const access = shareAccess;
        const origin = graphServerOrigin;
        if (!api || !access || !origin || shareStarting || shareDialog) return;
        const wrapKey = getVaultWrapKey(origin);
        if (!wrapKey) {
            notify("Could not start the invite: your Encryption Keys are locked on this device. Unlock them on the Dashboard, then share again.");
            return;
        }
        const sharedGraphId = graphId;
        shareStarting = true;
        try {
            const heldKey = await vaultKeyForInvite(api, wrapKey, sharedGraphId);
            // The graph was closed, or another opened, while the keys were read.
            if (graphId !== sharedGraphId || shareAccess !== access) return;
            shareDialog = { api, heldKey, access };
        } catch (error) {
            notify(describeSyncFailure(error, "start the invite"));
        } finally {
            shareStarting = false;
        }
    }

    /**
     * The Layout a graph opens with on THIS presenter, for a first open and for Reset workspace
     * alike. A desktop shows both Sidebars from the start; a phone shows one drawer at a time and
     * the left one first, so its right Sidebar starts collapsed. The demo on a phone starts with
     * both closed: its journal entry is the tour, and the drawer would cover it.
     */
    function freshLayout() {
        // Written for the Primary Sidebar on the left, and turned for a person who keeps it on the right.
        return sidebars.binding.orient(
            defaultLayout({
                journalTarget: todayISO(),
                rightSidebarCollapsed: useMobile,
                leftSidebarCollapsed: useMobile && isDemoGraph(graphId),
            }),
        );
    }

    /** Git for a folder graph (ADR 0201), once its store and its Commands are up. */
    function openGit(root: FileSystemDirectoryHandle | undefined, folder: FilesystemDocumentStore): () => void {
        if (!root) return () => {};
        return openGraphGit({
            root,
            folder,
            graphId,
            name: graphDisplayName,
            commands: commandRegistry!,
            keybindings: keybindingTable,
            conflict: () => conflict,
            openDocument: (concept) => openConcept(concept),
            openView: (view) => controller?.openView(view),
            showGit: () => sidebars.reveal(GIT_VIEW.kind),
        });
    }

    /** The toolbar's toggles run the same Commands as the chords, so a closed resident comes back from either. */
    function toggleSidebar(side: "left" | "right") {
        void commandRegistry?.execute(
            side === "left" ? "layout.toggleSidebar" : "layout.toggleBacklinks",
        );
    }

    // One generic Contribution registry hosts both the View kind (via the ViewRegistry
    // facade) and the Command Menu's menu-item kind (ADR 0017) — genuinely one registry,
    // two kinds. Set active in openGraph so editor augmentations can reach it.
    const contributions = createContributionRegistry();
    const registry = createViewRegistry(contributions);
    registry.register({ kind: "document", component: DocumentView });
    // The kind stays `document-tree` even though the View is now the Explorer: the kind
    // is the key in every persisted Layout, and renaming it would strand the left sidebar of
    // every graph anyone has already opened.
    registry.register({
        kind: "document-tree",
        component: GraphSidebarView,
        naturalRegion: "left-sidebar",
        // The View's name alone. The graph's name is on the workspace toolbar, with the icon
        // that says it is a graph, so the Explorer has an icon of its own: a compass.
        title: () => EXPLORER_NAME,
        name: () => EXPLORER_NAME,
        icon: "compass",
    });
    // The Library lives in the MAIN region, not the sidebar: at real scale (2838 documents
    // on the graph this was built against) a list of everything a graph holds needs the room.
    // Its target is the tab in front, so each tab has an address (library-view.ts).
    registry.register({
        kind: LIBRARY_KIND,
        component: LibraryView,
        naturalRegion: "main",
        title: () => LIBRARY_NAME,
        icon: "library",
    });
    // The kind the Library had. A Layout saved before the Library still names it, so it shows
    // the Library's Documents tab until that tab is left (MAINTENANCE.md).
    registry.register({
        kind: ALL_DOCUMENTS_KIND,
        component: LibraryView,
        naturalRegion: "main",
        title: () => LIBRARY_NAME,
        icon: "library",
    });
    // A document's [[Version History]] (ADR 0184), addressed by the document's name like its tab.
    registry.register({
        kind: "version-history",
        component: VersionHistoryView,
        naturalRegion: "main",
        title: (view) => `History: ${view.target}`,
        // A rename re-keys it, as it does the document's own tab.
        conceptTarget: true,
    });
    // An [[Asset]] in its own tab. The target is the asset's identity, so one Asset is one
    // tab; the title strips the id segment and the View retitles once the real name resolves.
    registry.register({
        kind: "asset",
        component: AssetView,
        naturalRegion: "main",
        title: (view) => displayAssetName(view.target),
    });
    // A [[Theme]] kept in the graph, in the Theme editor (ADR 0082). The target is the theme
    // id; the View retitles to the theme's name once it has read it.
    registry.register({
        kind: "theme",
        component: ThemeView,
        naturalRegion: "main",
        title: (view) => `${THEME_TITLE_PREFIX}${getGraphTheme(view.target)?.name ?? view.target}`,
        titlePrefix: THEME_TITLE_PREFIX,
    });
    registry.register({
        kind: "backlinks",
        component: BacklinksView,
        naturalRegion: "right-sidebar",
        // Fallback title before any document is active (and on presenters without
        // dynamic retitling). The View retitles its own tab to "Backlinks: <document>"
        // through `retitleView`, because what it shows is not always the active document:
        // pinned, it stays on the pinned one, and only the View knows that.
        title: () => "Backlinks",
        titlePrefix: BACKLINKS_TITLE_PREFIX,
        icon: "backlinks",
    });
    // The Tasks View joins the right Sidebar as a SECOND tab beside Backlinks
    // rather than replacing it: a Pane holds many Views as tabs, and "replace" would be a
    // special case the Layout model does not have. One singleton View whose Name Filter is
    // mutable state — not one View per concept — so the toolbar button always has a single
    // thing to open, and changing the filter never means closing a tab.
    registry.register({
        kind: "tasks",
        component: TasksView,
        naturalRegion: "right-sidebar",
        title: () => "Tasks",
        // The editor's task checkbox: what the Activity Bar draws for Tasks (ADR 0198).
        icon: "task",
    });
    // The [[Protected Documents View]], after Tasks. The padlock and the name say which state
    // the graph is in, since the View itself is out of sight while another shows.
    registry.register({
        kind: PROTECTED_DOCUMENTS_VIEW.kind,
        component: ProtectedDocumentsView,
        naturalRegion: "left-sidebar",
        title: () => "Protected documents",
        label: () => (protection?.isUnlocked ? "Protected documents (unlocked)" : "Protected documents"),
        icon: () => (protection?.isUnlocked ? "lock-open" : "lock"),
    });

    registerGitViews(registry);

    // The chords the window listens with: the app's own, and those extensions add as they start.
    const keybindingTable = createKeybindingTable<ShortcutBinding>(APP_KEYBINDINGS);

    // The Built-in Extensions (ADR 0121). The host is made here, with the registry, so every View
    // kind an extension declares is registered before any Layout is restored: a tab for one always
    // has its title and icon, and shows that it is loading, or why it cannot draw, until its
    // extension supplies the View. The extensions themselves start as each graph opens.
    // The releases this device runs of the person's Extension Directory extensions (ADR 0123) join
    // the built-ins, each served from its release's address on this origin. A newer release
    // fetched while the Client last ran takes its place now, before anything starts.
    const installedExtensions = createInstalledExtensions();
    installedExtensions.promoteStaged(Date.now());
    const extensionCatalogue = withInstalled(
        builtInCatalogue,
        installedExtensions.list().map((release) => ({ ...release, base: releaseBase(release.id, release.integrity) })),
        RELEASE_VERSION,
    );
    if (extensionCatalogue.broken.length > builtInCatalogue.broken.length) console.error("[extensions] some installed extensions cannot run here", extensionCatalogue.broken);
    /** The Client's dialogs: an extension's, and the Task Editor's frame and Date Picker. */
    const clientDialogs = createDialogs();
    const extensionHost = createExtensionHost({
        catalogue: extensionCatalogue,
        switches: createExtensionSwitches(),
        client: {
            clientVersion: RELEASE_VERSION,
            dev,
            isDark: () => getAppliedResolvedTheme() === "dark",
            iconSvg,
            storage: typeof localStorage === "undefined" ? undefined : localStorage,
            settings: personSettings(),
            dialogs: clientDialogs,
            signIn: browserSignIn(),
        },
    });
    registerIcons(extensionHost.icons());
    // A fence's widget in a tab of its own (FenceView.svelte): the target names the fence by its
    // document, info word and own id. Titled by what the fence holds
    // (its registration's `title`) and its document.
    registry.register({
        kind: "fence",
        component: FenceView,
        naturalRegion: "main",
        title: (view) => {
            const fence = parseFenceViewTarget(view.target);
            if (!fence) return "Fence";
            return `${lookupInteractiveFence(fence.info)?.title ?? fence.info}: ${fence.document}`;
        },
    });
    // A [[Block View]] (ADR 0209): one Block and everything nested under it, in a tab of its own.
    // Titled by the Block's words, which the View sets once it has found the Block; until then by
    // the words it showed last on this device, or its document's name.
    registry.register({
        kind: BLOCK_VIEW_KIND,
        component: BlockView,
        naturalRegion: "main",
        title: (view) => {
            const seen = blockSeen(view.target);
            const document = seen?.document ?? parseBlockViewTarget(view.target)?.document ?? "";
            return `${BLOCK_VIEW_TITLE_PREFIX}${seen?.title || document}`;
        },
        titlePrefix: BLOCK_VIEW_TITLE_PREFIX,
    });
    // The [[Mind Maps View]]: the graph's Mind Maps, to open one or make one. In the MAIN region, as the Library is.
    registry.register({
        kind: MIND_MAPS_KIND,
        component: MindMapsView,
        naturalRegion: "main",
        title: () => MIND_MAPS_NAME,
        icon: "mindmap",
        soleTarget: MIND_MAPS_VIEW.target,
    });
    // A [[Mind Map]] (ADR 0238): a page's outline drawn as a map.
    registry.register({
        kind: MIND_MAP_KIND,
        component: MindMapTab,
        naturalRegion: "main",
        title: (view) => view.target,
        icon: "mindmap",
        conceptTarget: true,
        favourite: true,
    });
    setExtensionAddresses(extensionHost.addresses);
    function registerExtensionViews(views: ReturnType<typeof extensionHost.views>) {
        for (const declared of views) {
            registry.register({
                kind: declared.declaration.kind,
                // Its own props (`slot`, `host`) arrive through `props`, which every presenter mounts it with.
                component: ExtensionView as unknown as Component<ViewProps>,
                naturalRegion: declared.declaration.region,
                title: declared.title,
                ...(declared.titlePrefix === undefined ? {} : { titlePrefix: declared.titlePrefix }),
                ...(declared.icon === undefined ? {} : { icon: declared.icon }),
                conceptTarget: declared.conceptTarget,
                ...(declared.declaration.target === undefined ? {} : { soleTarget: declared.declaration.target }),
                favourite: declared.declaration.favourite === true,
                props: { slot: declared.slot, host: extensionHost },
            });
        }
    }
    /**
     * Views as Favourites (ADR 0169): the kinds the manifests mark, titled as their tabs are, and
     * whether each one's extension is on, off, or no longer on this device (removed from it, or
     * never installed here). The extension behind a kind is the one that declared it.
     */
    const viewFavourites = createViewFavourites({
        registry,
        availability(kind) {
            // A core kind, always here (ADR 0238).
            if (kind === MIND_MAP_KIND) return { state: "on" };
            const declared = extensionHost.views().find((view) => view.declaration.kind === kind);
            if (!declared || !extensionHost.catalogue.extensions.some((entry) => entry.id === declared.extensionId)) {
                return { state: "missing" };
            }
            return extensionHost.isOn(declared.extensionId) ? { state: "on" } : { state: "off", name: declared.slot.displayName };
        },
        subscribe: (listener) => extensionHost.subscribe(listener),
    });
    /**
     * Give the open tabs of extension View kinds the title their manifest gives them. A restored
     * Layout brings back the title each tab was saved with, which must not outlast the manifest's: a
     * tab saved under an old title, or under its target before its kind was known, read "review" for
     * the Flashcard Review (2026-12-09).
     */
    function retitleExtensionTabs(views: ReturnType<typeof extensionHost.views>): void {
        const retitle = renderer?.retitleFromRegistry;
        if (!retitle) return;
        for (const declared of views) retitle(declared.declaration.kind);
    }
    registerExtensionViews(extensionHost.views());
    // An extension installed from the Extension Directory while the Client runs declares its View
    // kinds and icons then, and they are registered as the first ones were.
    extensionHost.onDeclared((views, icons) => {
        registerIcons(icons);
        registerExtensionViews(views);
        // A tab of one of these kinds already open was drawn under its target: it takes its title now.
        retitleExtensionTabs(views);
    });
    const extensionDirectory = createExtensionDirectory({
        host: extensionHost,
        installed: installedExtensions,
        settings: personSettings(),
        clientVersion: RELEASE_VERSION,
        storage: typeof localStorage === "undefined" ? undefined : localStorage,
        // Where the list and releases come from: this server in a browser, the deployment's Release Store
        // in a Native App, or none (ADR 0243). An app keeps its releases on the device to run offline.
        releaseStore: releaseStoreOrigin(),
        nativeApp: isNativeApp(),
        forgetRelease: isNativeApp() ? forgetAppRelease : undefined,
    });
    // The person's Extension Directory extensions, kept in step on this device: installed as they
    // arrive from the account, removed when the person removes them elsewhere or the account ends
    // here, and updated to the newest release this Client can run (installed-sync.ts). Started as
    // the workspace mounts.
    const installedSync = createInstalledSync({
        directory: extensionDirectory,
        installed: installedExtensions,
        settings: personSettings(),
        clientVersion: RELEASE_VERSION,
        // With the ids of the built-ins this app leaves out, which no release may take either.
        builtIns: reservedIds(builtInCatalogue),
        // A release kept here that this Client refused as it started, as one that runs in the page.
        runs: (id) => extensionHost.catalogue.extensions.some((entry) => entry.id === id),
        notify: (text) => notify(text),
    });
    onMount(() => installedSync.start());
    // A page under /x/ whose extension is not installed here (ADR 0123): which extension it belongs
    // to, and Install where the directory lists it. Once the extension runs, the page takes its tab.
    registry.register({
        kind: EXTENSION_ADDRESS_KIND,
        component: ExtensionAddressView as unknown as Component<ViewProps>,
        naturalRegion: "main",
        title: (view) => `Not installed: ${view.target.split("/")[0]}`,
        props: {
            host: extensionHost,
            directory: extensionDirectory,
            onresolved: (from: ViewRef, to: ViewRef) => {
                controller?.openView(to);
                controller?.closeView(from);
            },
        },
    });
    /**
     * Every Sidebar View of a graph, in the order and the Sidebar a person who has arranged nothing
     * finds them (ADR 0198): the Explorer, Tasks and the extensions' own in the Primary
     * Sidebar (Agent Chat the last of them), Backlinks and the extensions' own in the Secondary. A View of an extension that is
     * off, and a desktop's only View in the Phone Layout, cannot be shown here and keeps its place
     * in the person's [[Sidebar Arrangement]].
     */
    function sidebarResidents(): SidebarResident[] {
        const declared = (sidebar: "primary" | "secondary"): SidebarResident[] =>
            extensionHost
                .residents()
                .filter((resident) => resident.sidebar === sidebar)
                .map((resident) => ({
                    kind: resident.kind,
                    role: sidebar,
                    fallback: () => resident.fallback,
                    command: resident.command,
                    available: extensionHost.isOn(resident.extensionId) && !(resident.desktopOnly && useMobile),
                }));
        return [
            { ...RESIDENTS.graph, role: "primary" },
            { ...RESIDENTS.tasks, role: "primary" },
            { ...RESIDENTS.protectedDocuments, role: "primary", after: RESIDENTS.tasks.kind },
            // Flashcards, the Graph View, then Agent Chat, whatever order the catalogue has them in.
            ...inDefaultOrder(declared("primary")),
            // Last of the Views, under the ones extensions add (Graph View among them): a graph's
            // notes come before its repository. This is where it joins an arrangement that does
            // not list it yet; one a person has arranged keeps the place they gave it.
            { kind: GIT_VIEW.kind, role: "primary", fallback: () => GIT_VIEW, command: SHOW_GIT, available: gitFolder !== undefined },
            { ...RESIDENTS.backlinks, role: "secondary" },
            ...declared("secondary"),
        ];
    }
    // The two Sidebars: the person's arrangement, kept in step with the Layout, and what the
    // Activity Bar draws (ADR 0198, ADR 0199).
    const watchKeys = createSubscriber((update) => keybindingTable.subscribe(update));
    /** The shortcut a tooltip or a question names for a Command, or null: a phone has no keys to name. */
    function chord(command: string | undefined): string | null {
        watchKeys();
        return useMobile || !hasKeyboard() ? null : reopeningChord(keybindingTable.bindings, command, isApplePlatform());
    }
    /** Run a Command of the workspace from a button; one gone with its extension does nothing. */
    function runFromButton(command: string, args?: unknown): void {
        if (commandRegistry?.has(command)) void commandRegistry.execute(command, args);
    }
    /**
     * The Activity Bar's shortcuts: Quick note, then those extensions add, with Mind maps and the
     * Library among them, read again as one is added or taken back. The Explorer has Search and
     * Today alone, so the bar and the Command Menu are the ways in to these (ADR 0198, amended
     * 2026-12-16). Search and Today are not shortcuts: on a desktop they are at the toolbar's
     * centre, and on a phone on the top bar (amended 2026-12-07).
     */
    const watchShortcuts = createSubscriber((update) => contributions.subscribe(GRAPH_SIDEBAR_BUTTON_KIND, update));
    function activityShortcuts(): Omit<ActivityShortcut, "chord">[] {
        watchShortcuts();
        // Quick note first: the workspace's own button, which opens its dialog (ADR 0230).
        return [
            { id: "quick-note", title: "Quick note", icon: "quick-notes", command: QUICK_NOTES_OPEN },
            ...withLibraryButton(graphSidebarButtons(contributions), [MIND_MAPS_BUTTON]).map(({ id, title, icon, command, args }) => ({ id, title, icon: icon ?? "default", command, args })),
        ];
    }
    /**
     * The desktop toolbar's centre: Search, and Today's journal, where the graph opens. In one place
     * on every page, whichever View the Primary Sidebar shows or whether it is collapsed.
     */
    const toolbarActions = $derived<ToolbarAction[]>([
        { id: "search", title: "Search", icon: "search", chord: chord("search.open"), run: () => runFromButton("search.open") },
        { id: "today", title: "Today's journal", icon: "todays-journal", chord: chord("document.openTodayJournal"), run: () => runFromButton("document.openTodayJournal") },
    ]);
    const sidebars = createSidebars({
        settings: personSettings(),
        residents: sidebarResidents,
        controller: () => controller,
        renderer: () => renderer,
        name: (view) => registry.name(view),
        label: (view) => registry.label(view),
        icon: (view) => registry.icon(view),
        shortcuts: () => activityShortcuts(),
        settingsButton: { title: "Settings", command: "graph.settings.open" },
        run: (command, args) => {
            if (commandRegistry?.has(command)) void commandRegistry.execute(command, args);
        },
        chord,
        settled: () => !suppressSave,
    });
    // An extension switched on or off adds or takes away its Sidebar View.
    onMount(() => {
        const stop = extensionHost.subscribe(() => sidebars.binding.apply());
        return () => {
            stop();
            sidebars.dispose();
        };
    });
    const activityBar = $derived(useMobile ? null : sidebars.bar());

    // Browser Back/Forward over shallow entries: the popped entry's Visit arrives
    // via page.state. (Our own pushUrl also lands here; apply() is id-idempotent.) Not when a closed
    // overlay takes its own entry away: the entry under it names the page as it was under the
    // overlay, and the page may have moved on, its Visit still to be written (overlay-history.ts).
    $effect(() => {
        const visit = page.state.etherpkVisit;
        if (visit && !entryIsAnotherGraphs() && phase === "ready" && !suppressNav && !droppingOverlayEntry()) navEngine?.apply(visit);
    });

    /**
     * Whether the history entry belongs to another graph at this address: the other of two folder
     * graphs kept in folders with one name (ADR 0192). Back onto such an entry rebuilds the
     * workspace as that graph (GraphAddressGate.svelte), and until this one is torn down it must
     * not open the entry's page as though it were its own.
     */
    function entryIsAnotherGraphs(): boolean {
        return namesAnotherGraph(page.state.etherpkGraph, graphId, graphsAtAddress);
    }

    // Settings follows the history entry the same way (ADR 0023, 2026-09-20): a tab named in
    // its state opens the modal there, its absence closes it, so the cog, Back, Forward, a
    // pasted link and a reload are one path. Gated on ready, so a deep link's tab waits for the
    // Layout to be restored. A tab change while open is the dialog's own doing (it moved the
    // entry through onchangetab), so an open modal is left to follow the prop.
    $effect(() => {
        const tab = settingsTab;
        if (phase !== "ready") return;
        untrack(() => {
            if (tab === null) {
                graphSettingsDialog = null;
                return;
            }
            // Open already: the entry moved (the dialog's own tab pick, the Publish chord, a
            // popstate onto an entry naming another tab), and the modal follows it.
            if (graphSettingsDialog) graphSettingsDialog.tab = tab;
            else void showGraphSettings();
        });
    });

    // Real navigations INTO this mounted workspace carrying a Document URL:
    // a pasted link while the graph is open, or post-reload Back/Forward
    // (shallow state does not survive a reload — degraded to Reading Position
    // by design). Same-graph only: cross-graph navigation remounts via the
    // {#key} in the route layout.
    /**
     * A Back/Forward, or a `goto` that is not one of the workspace's own shallow entries. Those are
     * handled by the $effects on page.state, and since SvelteKit 3 they run the navigation hooks too.
     */
    function arrivesFromElsewhere(navigation: { type: string; shallow?: boolean }): boolean {
        if (entryIsAnotherGraphs()) return false;
        return navigation.type === "popstate" || (navigation.type === "goto" && !navigation.shallow);
    }

    /**
     * A Block's address (ADR 0209) pasted over the address of the page in front differs from it in
     * its fragment alone, and a browser takes that as a change of fragment rather than a navigation.
     * It names a Visit all the same.
     */
    function visitBlockFromFragment(): void {
        if (phase !== "ready" || entryIsAnotherGraphs() || !parseBlockLink(location.href)) return;
        const view = viewFromParams();
        if (view) navEngine?.visitFromUrl(view);
    }
    onMount(() => {
        window.addEventListener("hashchange", visitBlockFromFragment);
        return () => window.removeEventListener("hashchange", visitBlockFromFragment);
    });

    afterNavigate((navigation) => {
        if (!arrivesFromElsewhere(navigation)) return;
        // A shallow pop carries its Visit (or its Settings tab) in page.state — the $effects
        // above own that path; running visitFromUrl too would double-apply (redundant
        // openView + a Reading-Position restore racing the snapshot restore).
        if (page.state.etherpkVisit || page.state.etherpkSettings) return;
        if (phase !== "ready") return;
        // Any addressable kind: a Document URL, an [[Asset]]'s own tab URL, a [[Theme]]'s.
        const view = viewFromParams();
        if (view) navEngine?.visitFromUrl(view);
        const reference = view?.kind === "document" ? parseTaskReference(page.url.href) : null;
        if (reference) void revealReferencedTask(reference);
        adoptSettingsFromUrl();
    });

    /**
     * A [[Task Reference]]'s address (ADR 0114): its document is open, and the task is found by the
     * reference's position and words and shown, at its line now. When it cannot be found the
     * document stays where it opened, and a notice says why rather than showing another task.
     */
    async function revealReferencedTask(reference: TaskReference): Promise<void> {
        const documents = store;
        const index = graphIndex;
        if (!documents || !index) return;
        const found = await resolveTaskReference(reference, {
            // The address chose this graph already.
            graph: graphAddress,
            resolveDocument: (name) => canonicalConceptName(name),
            async readBody(document) {
                try {
                    await documents.whenReady?.(document);
                    const text = documents.open(document).getText();
                    // A protected document's tasks are never the subject of a reference.
                    if (documentProtection(text).kind === "document") return null;
                    const span = frontmatterSpan(text);
                    return span ? text.slice(span.end) : text;
                } catch {
                    // Renamed or deleted since: the graph is searched instead.
                    return null;
                }
            },
            async allTasks() {
                // The rest of the graph is the index's to answer, once it has been built.
                if (index.isBuilding()) {
                    await new Promise<void>((resolve) => {
                        const off = index.onUpdated(() => {
                            if (index.isBuilding()) return;
                            off();
                            resolve();
                        });
                    });
                }
                return index.taskLabels();
            },
        });
        if (found.ok) {
            openConceptAtLine(found.document, found.line);
            return;
        }
        notify(
            found.code === "task_ambiguous"
                ? `Could not tell which task the address names: ${found.candidates.length} tasks have its words.`
                : `Could not find the task the address names in "${reference.document}": its words were edited, or it was deleted.`,
        );
    }

    /**
     * What the missing-graph diagnosis needs: every Sync Connection this device holds, the primary
     * one (Managed Sync, else the first added) first. Confirming an account records it for its
     * server, as the account menu does, so the registry's visibility filter and the diagnosis agree
     * on who is signed in where.
     */
    function missingGraphDeps(): MissingGraphDeps {
        const primary = primarySyncConnection()?.origin;
        const connections = listSyncConnections().sort(
            (a, b) => Number(b.origin === primary) - Number(a.origin === primary),
        );
        return {
            allRecords: () => createIdbGraphStoragePort().getAll(),
            connections: connections.map((connection) => {
                const api = syncApiFor(connection);
                return {
                    managed: connection.kind === "managed",
                    serverOrigin: connection.origin,
                    currentAccount: async () => {
                        const scope = { serverOrigin: connection.origin, principalId: (await api.me()).principal.id };
                        setSyncAccount(scope);
                        return scope;
                    },
                    listServerGraphs: async () => (await api.graphsOverview()).graphs,
                };
            }),
            managedServerOrigin: managedSyncOrigin(env),
        };
    }

    /**
     * Before a backend is chosen: when the registry hides this graph's record, find out why. A
     * browser's record of its own account's graph stays hidden until that account is confirmed,
     * which straight after a sign-in can land after this open starts, and an old membership
     * answer hides it too; both are put right here and the open carries on. Any other finding is
     * returned for the missing-graph notice, so the server is asked once.
     */
    async function revealHiddenRecord(
        attempt: GraphOpenAttempt,
    ): Promise<MissingGraphDiagnosis | null> {
        // The dev gates open without the registry.
        if (dev && (server || opfs)) return null;
        const registry = createIdbGraphRegistry();
        if (await attempt.wait(registry.getGraph(graphId))) return null;
        const diagnosis = await attempt.wait(
            diagnoseMissingGraph(graphId, missingGraphDeps()),
        );
        if (diagnosis.kind !== "ready") return diagnosis;
        await attempt.wait(
            registry.reconcileServerMemberships(diagnosis.scope, diagnosis.memberships),
        );
        return null;
    }

    /** The graph's directory root: a picked FSA handle, or (dev test) an OPFS subdir. */
    async function resolveRoot(
        attempt: GraphOpenAttempt,
        known: MissingGraphDiagnosis | null,
    ): Promise<FolderHandle | null> {
        if (dev && opfs) {
            const opfsRoot = await attempt.wait(getOpfsRoot());
            return attempt.wait(
                opfsRoot.getDirectoryHandle(opfsGraphFolderName(graphId), {
                    create: true,
                }),
            );
        }
        const record = await attempt.wait(
            createIdbGraphRegistry().getGraph(graphId),
        );
        if (!record) {
            // Several situations reach here (graph-availability.ts): no record, a record under
            // another account, a membership the server has withdrawn, no sign-in or no
            // connection. Work out which, so the notice says so and offers the repair that
            // fits instead of a flat "not in this browser".
            const diagnosis =
                known ??
                (await attempt.wait(
                    diagnoseMissingGraph(graphId, missingGraphDeps()),
                ));
            if (diagnosis.kind === "other-account") {
                // Principal ids are for whoever is debugging, not for the notice.
                console.warn(
                    "[workspace] graph registered under another sync account on this browser",
                    {
                        graphId,
                        ...diagnosis,
                    },
                );
            }
            missing = diagnosis;
            heldCopyUnsent = null;
            removeHeldCopyError = null;
            phase = "missing";
            return null;
        }
        // A page load or a restored tab has no user gesture, so the browser refuses to ask and the
        // Grant access screen supplies one. An open that follows a click in the app can often still
        // ask from here, which saves that person a second click.
        const handle = record.handle as FolderHandle;
        folderLost = await attempt.wait(isFolderLost(handle));
        if (folderLost || !(await attempt.wait(tryEnsurePermission(handle)))) {
            folderAwaitingGrant = handle;
            phase = "needs-permission";
            return null;
        }
        return handle;
    }

    async function waitForSize(el: HTMLElement, attempt: GraphOpenAttempt) {
        for (
            let i = 0;
            i < 20 && (el.clientHeight === 0 || el.clientWidth === 0);
            i++
        ) {
            await attempt.wait(
                new Promise((r) => requestAnimationFrame(() => r(null))),
            );
        }
    }

    /** Open the graph: store, index, reconciliation. Runs once. */
    /** Build a Server Backend store over the E2EE sync engine (dev/e2e gate, Phase 3). */
    interface ResolvedServerParams {
        relay: string;
        /** Asked per request/reconnect: a workspace stays open far longer than a token lives. */
        token: SyncTokenSource;
        /** The graph's keyring, or a getter for it where it can move to a new epoch (ADR 0127). */
        keyring: KeyringSource;
        /**
         * Collect this account's copy of the graph's newest keyring, after which `keyring` returns
         * it. Absent under the dev gate, which has no vault to collect into.
         */
        refreshKeyring?: () => Promise<void>;
        root: string;
        /** HTTP base URL for asset presign calls; under the dev gate only when `http` is passed. */
        httpBaseUrl?: string;
        /**
         * Feeds the Sync Server's name envelope (ADR 0031, amended 2026-09-17) so a
         * device that never opened this graph can label it. Absent under the dev gate, which
         * has no account API to publish through.
         */
        publishName?: (name: string) => void;
        /**
         * The person's key for their own lists in the root doc (ADR 0159): the Member's Sync
         * Principal id, from the graph record's `serverScope.principalId`, the one source of it.
         * Absent when the record has none.
         */
        memberKey?: string;
        /**
         * Whether this person owns the graph, as the Sync Server says (ADR 0159): true, false, or
         * null while it cannot be read (offline). Asked once per open and in the background, so it
         * never holds the open up. A change of role while the graph is open shows on the next
         * open. Absent when there is no server to ask.
         */
        ownerRole?: Promise<boolean | null>;
        /** The graph's roster, owner-only on the Sync Server. Absent under the dev gate. */
        listMembers?: () => Promise<GraphMember[]>;
    }

    /** Dev/e2e gate: relay/token/graph-key are injected in the URL (no real auth). */
    function paramsFromGate(gate: ServerGate): ResolvedServerParams {
        void createGraphKeyring; // keep the keyring shape in sync with the canonical constructor
        return {
            relay: gate.relay,
            // The gate has no API to mint from - the token is whatever e2e injected.
            token: fixedSyncToken(gate.token),
            keyring: {
                graphId,
                epochs: [{ epochId: 1, key: fromBase64Url(gate.gkey) }],
            },
            root: gate.root,
            httpBaseUrl: gate.http || undefined,
            // The gate has no account, so one fixed member key stands in for one: a graph opened
            // through it keeps its Favourites, Quick Notes and Bookmarks in per-person lists in the
            // root doc (ADR 0159), as an account's synced graph does.
            memberKey: "dev-gate",
            // The gate's one person stands in for the Owner, so e2e sees the shared Quick Notes.
            ownerRole: Promise.resolve(true),
        };
    }

    /**
     * Real path (ADR 0026): a Server-backed graph in the registry. The connection to the graph's
     * own server (ADR 0111) mints a short-lived sync token and unlocks the Graph Keyring from that
     * server's vault; the root doc id is stored on the graph record. `getWrapKey` prompts the user
     * only when the vault must be unlocked (device-approval / Recovery Code — Phase 4 UI).
     */
    async function paramsFromRegistry(
        record: { rootDocId: string },
        scope: { serverOrigin: string; principalId?: string },
        attempt: GraphOpenAttempt,
    ): Promise<ResolvedServerParams> {
        const { serverOrigin } = scope;
        graphServerOrigin = serverOrigin;
        const connection = resolveSyncedGraphConnection(graphId, serverOrigin);
        if (!connection)
            throw new Error(
                `This device is not connected to ${syncServerName(serverOrigin)}, the Sync Server that stores this graph. Connect to it in Sync settings.`,
            );
        const stored = syncConnectionFor(serverOrigin);
        connectionAtOpen = stored;
        serverAtOpen = {
            managed: stored?.kind === "managed",
            server: connection.serverBaseUrl,
        };
        const { api, token } = connection;
        serverApi = api;
        // A graph opened in a new tab while another holds this device's passcode is handed the
        // key by that tab (ADR 0129), and asks for the passcode only when no open tab answers.
        if (devicePasscode.state() === "locked")
            await attempt.wait(devicePasscode.unlockWithoutAsking());
        // The keyring out of the server's vault, or out of this device's copy of it when the
        // server cannot be reached, so the graph opens from its Local Cache offline too.
        const result = await attempt.wait(
            // A device with no keys unlocks with the Recovery Code the server stores, where the
            // person chose that (ADR 0237), and is asked for a code or an approval otherwise.
            openGraphKeys(api, graphId, serverOrigin, async () =>
                requireVaultWrapKeyOrStored(api, serverOrigin),
            ),
        );
        // Cache the wrap key for the session (fresh account, or a first successful unlock).
        setVaultWrapKey(serverOrigin, result.deviceKey);
        // The own-key check (ADR 0126), once per page load and in the background: it gives keys
        // from before signing keys their signing key, and never holds the graph back. A fresh
        // account publishes its identity in the commit below.
        if (!result.recoveryCodeJustGenerated)
            void checkAccountIdentity(
                api,
                result.deviceKey,
                serverOrigin,
                readSyncAccount(serverOrigin)?.principalId,
            );
        // Opening a registry graph on an account with no keys creates them here (the usual place
        // is the create-graph flow on /dashboard). The person is given the code, or the choice to
        // have the Sync Server store it, before anything is written (ADR 0029, ADR 0237), through
        // the prompt the app shell hosts. The graph opens once the keys are written.
        if (result.recoveryCodeJustGenerated) {
            await attempt.wait(
                runFirstRecoveryCodeRitual(api, serverOrigin, result.recoveryCodeJustGenerated, result.commit),
            );
        } else {
            await attempt.wait(result.commit());
        }
        // The keyring this session seals and opens with (ADR 0127). It moves on when the graph
        // moves to a new epoch and this account's copy of the new key has been collected.
        const openedGraphId = graphId;
        let keyring: GraphKeyring = result.keyring;
        keyWaitOutcome = null;
        // Never throws: graph sync reports what a refresh throws as a failed save, and a key that
        // did not arrive is not one. The session says it is waiting, and asks again on its own.
        const refreshKeyring = async () => {
            const heldKey = getVaultWrapKey(serverOrigin);
            if (!heldKey) return;
            let collected: Awaited<ReturnType<typeof collectKeyHandouts>>;
            try {
                collected = await collectKeyHandouts(api, heldKey, {
                    graphId: openedGraphId,
                });
            } catch (error) {
                console.warn("[sync] could not collect the graph's new key", error);
                return;
            }
            const held = collected.vault.keyrings.find(
                (k) => k.graphId === openedGraphId,
            );
            if (held) keyring = held;
            if (!attempt.isCurrent()) return;
            // A copy refused here is why the session waits: the sync status says so.
            keyWaitOutcome =
                collected.outcomes.find(
                    (o) => o.graphId === openedGraphId && o.kind !== "added",
                ) ?? null;
            refreshSyncIndicator();
        };
        if (!result.recoveryCodeJustGenerated)
            void rotateIfDue(api, serverOrigin, openedGraphId, result.deviceKey, attempt);
        offerDevicePasscodeOnce();
        const ownerRole = ownerRoleFromListing(api.listGraphs(), openedGraphId);
        // Share is offered once the server says this person is the Owner, on a plan that takes
        // new Players. In the background, as the role is: nothing waits on it.
        void readShareAccess(api, ownerRole).then((access) => {
            if (attempt.isCurrent() && graphId === openedGraphId) shareAccess = access;
        });
        return {
            relay: connection.relayUrl,
            token,
            keyring: () => keyring,
            refreshKeyring,
            root: record.rootDocId,
            httpBaseUrl: connection.serverBaseUrl,
            // The same key share-landing and run-import use, so a note or an import lands in the
            // list this workspace shows.
            memberKey: scope.principalId || undefined,
            // The graph's listing carries this person's role. Read once per open, in the
            // background: an offline open must not wait on it. A failure reads as "not known".
            ownerRole,
            listMembers: () => api.graphMembers(openedGraphId),
            publishName: createGraphNamePublisher({
                api,
                keyring: () => keyring,
                graphId,
            }).publish,
        };
    }

    /**
     * An owner opening a graph that is due a new Graph Key epoch (a member left, was removed or
     * reset their account) starts it, in the background (ADR 0127). The Dashboard does the same
     * for every owned graph; whichever runs first does it, and the other finds nothing due.
     */
    async function rotateIfDue(
        api: SyncApi,
        origin: string,
        openedGraphId: string,
        heldKey: Uint8Array,
        attempt: GraphOpenAttempt,
    ): Promise<void> {
        try {
            if (!(await rotationDue(api, openedGraphId))) return;
            const result = await rotateGraphKeyOnce(api, heldKey, origin, openedGraphId);
            if (!attempt.isCurrent()) return;
            const told = describeRotation(result, graphDisplayName || "This graph");
            if (told)
                showNotice({
                    id: `graph-key-rotation:${openedGraphId}`,
                    tone: told.tone,
                    text: told.text,
                });
        } catch (error) {
            // Still due: the Dashboard, or the next open, tries again.
            console.warn("[sync] could not change the graph's key", error);
        }
    }

    /**
     * The Settings → Agents tab. A synced graph (ADR 0072): its id and the Sync Server the device
     * is connected to, for the Headless Client's login and serve commands - the same origin the
     * account menu's "Access tokens" link uses; null when the device has no sync configuration
     * (the dev gate's server graphs), since there is no server for an agent to sign in to. A folder
     * graph (ADR 0070): where its folder and AGENTS.md are.
     */
    /** A synced graph's own name, as its export names it, or null when it has none. */
    function syncedGraphName(): string | null {
        return serverGraph?.getMeta().name || graphDisplayName || null;
    }

    function agentsTabProps(): AgentsTabProps | null {
        // The EtherPK-hosted Client runs the latest release, which is also npm's latest, and a
        // pin there could name a release npm has not published yet. A self-hosted Client names
        // its own release, so its agents keep matching the Sync Server released with it.
        const headlessClient = headlessClientPackage(managedSyncOrigin(env) ? null : RELEASE_VERSION);
        if (isServerStore) {
            // A registry graph names its own server. The dev gate's graphs have no record, so they
            // take the primary connection, as they took the device's one connection before.
            const connection = graphServerOrigin
                ? syncConnectionFor(graphServerOrigin)
                : primarySyncConnection();
            if (!connection) return null;
            return {
                kind: "synced",
                graphId,
                graphName: syncedGraphName(),
                serverBaseUrl: connection.serverBaseUrl,
                headlessClient,
                // The managed sign-in makes the code. A custom server's access token may not
                // (ADR 0132), so its tab points at the server's Access tokens page instead.
                createSetupCode: connection.kind === "managed" ? () => syncApiFor(connection).createAgentSetupCode() : null,
                // The same rule: a token may not list or revoke tokens, so a custom server's own page does.
                agentTokens:
                    connection.kind === "managed"
                        ? {
                              list: () => syncApiFor(connection).listAccessTokens(),
                              revoke: (id) => syncApiFor(connection).revokeAccessToken(id),
                          }
                        : null,
            };
        }
        if (fsFolderName === undefined) return { kind: "browser" };
        return {
            kind: "folder",
            folderName: fsFolderName,
            folderPath: readGraphFolderPath(graphId) || null,
            headlessClient,
        };
    }

    /**
     * The Favourites the person sees on a synced graph (ADR 0159): which list that is, the
     * first-open copy of the shared list and following it afterwards are all in
     * `sync/personal-favourites.ts`. Here they are connected to the Sidebar's list.
     */
    function wirePersonalFavourites(
        sg: GraphSync,
        lists: PersonalLists,
        attempt: GraphOpenAttempt,
    ): void {
        const favourites = lists.favourites;
        setFavourites(favourites.list(), favourites.persist);
        attempt.own(favourites.observe(() => adoptFavourites(favourites.list())));
        // Disposing the session also ends the catch-up wait, which must not count as caught up.
        attempt.own(favourites.follow(() => attempt.isCurrent() && serverGraph === sg));
    }

    /**
     * The Owner's Client deletes the lists of Members who left the graph (ADR 0159 decision 5),
     * in the background once the graph is open: never on the open path, and only once the Sync
     * Server has confirmed the role and listed the members (member-lists.ts says when it skips).
     * The dev gate has no roster to read, so it never runs there.
     */
    function clearDepartedMembersInBackground(
        sg: GraphSync,
        params: ResolvedServerParams,
        attempt: GraphOpenAttempt,
    ): void {
        const { ownerRole, listMembers } = params;
        const ownKey = personalLists?.memberKey;
        if (!ownerRole || !listMembers || !ownKey) return;
        const stillOpen = () => attempt.isCurrent() && serverGraph === sg;
        void ownerRole
            .then(async (owner) => {
                if (owner !== true || !stillOpen()) return;
                const cleared = await clearDepartedMemberLists({ graph: sg, listMembers, ownKey, stillOpen });
                if (cleared?.length) console.debug("[sync] removed the lists of members who left", cleared);
            })
            .catch((error: unknown) => {
                // Tried again on the next open; nothing waits on it.
                console.warn("[sync] could not remove the lists of members who left", error);
            });
    }

    /**
     * Graph Name + shared Graph Settings live in the root doc's `meta` map (ADR 0031).
     * The local registry record is only a CACHE of the synced name — it lets the keyless
     * /dashboard picker label the graph — refreshed here on open and on every remote change.
     * A graph from before names synced has no meta name yet; seed it from the cached name
     * once the root doc has caught up (or after a short grace when offline), so a fresh
     * device never clobbers a real name with its stale copy.
     */
    async function wireGraphMeta(attempt: GraphOpenAttempt): Promise<void> {
        const sg = serverGraph!;
        const registryStore = createIdbGraphRegistry();
        let record = await attempt.wait(registryStore.getGraph(graphId));
        graphDisplayName = record?.name ?? "";
        const apply = () => {
            const meta = sg.getMeta();
            const settings = sanitizeGraphSettings(meta.settings ?? {});
            if (workspaceGeneration !== undefined) {
                updateWorkspaceServices(workspaceGeneration, { settings });
            }
            setGraphAccent(graphId, settings.toolbarColor);
            contentWidth = maxContentWidthOf(settings);
            if (meta.name) graphDisplayName = meta.name;
            if (record) {
                // The record caches the name and the toolbar colour for surfaces that list
                // graphs without opening them (the picker, the header's Graphs menu): one
                // write for both, and none when neither moved.
                let next = record;
                if (meta.name && next.name !== meta.name) next = { ...next, name: meta.name };
                next = withCachedToolbarColor(next, settings.toolbarColor) ?? next;
                if (next !== record) {
                    record = next;
                    void registryStore.insertGraph(next);
                }
            }
        };
        apply();
        wirePersonalFavourites(sg, personalLists!, attempt);
        // Quick Notes were wired at cache-ready in openGraph, ahead of scan(), so a waiting
        // share could land before the relay wait; see there.
        // Themes: the root doc's own Y.Map of themes (ADR 0082), one file per entry, adopted
        // whole on any change so the Theme editor sees a peer's edit.
        const themesApi = sg.themes();
        setGraphThemes(themesApi.list(), {
            put: async (theme) => themesApi.put(theme),
            putFile: async (id, path, text) => themesApi.putFile(id, path, text),
            removeFile: async (id, path) => themesApi.removeFile(id, path),
            remove: async (id) => themesApi.remove(id),
        });
        attempt.own(themesApi.observe(() => adoptGraphThemes(themesApi.list())));
        detachMeta = sg.onMetaChange(apply);
        // The name cached when this open began: `record` itself moves on as meta changes land,
        // and a seed only happens while meta still has no name, so the snapshot is the right one.
        const cachedName = record?.name;
        if (!cachedName) return;
        // Seed only after the root doc's first catchup has applied (or a grace period,
        // offline) — never sooner: our own journal-bootstrap write fires doc updates
        // before catchup, and seeding then races the server's real name (LWW could keep
        // the stale placeholder for everyone).
        let seeded = false;
        const trySeed = () => {
            if (seeded || !attempt.isCurrent()) return;
            seeded = true;
            if (metaSeedTimer) clearTimeout(metaSeedTimer);
            if (!sg.getMeta().name) {
                sg.setMetaName(cachedName);
                void sg.flushAll(); // don't leave the seed in the debounce window
            }
        };
        void sg.rootCaughtUp().then(trySeed);
        metaSeedTimer = setTimeout(trySeed, 3000);
    }

    async function buildServerStore(
        params: ResolvedServerParams,
        attempt: GraphOpenAttempt,
    ): Promise<ServerDocumentStore> {
        const cache = await attempt.wait(openGraphCache(graphId));
        attempt.own(() => cache.dispose());
        serverCache = cache;
        serverRootDocId = params.root;
        serverGraph = createGraphSync({
            graphId,
            rootDocId: params.root,
            keyring: params.keyring,
            refreshKeyring: params.refreshKeyring,
            relayUrl: params.relay,
            token: params.token,
            cache,
            connect: browserTransport,
            publishName: params.publishName,
            // A document that reads as protected - after this device protected it, or after the
            // protect arrived from another - has its cache row collected, so the body it was
            // protected to hide does not stay in the unencrypted row on any device.
            collectRowWhen: (doc) =>
                documentProtection(doc.getText("content").toString()).kind ===
                "document",
            onError: (error) => {
                // The raw error goes to the console for whoever is debugging. The notice gets
                // the mapped sentence (sync-error-copy.ts): a browser DOMException verbatim
                // named neither the cause nor the next step, and read as a server fault.
                console.warn("[sync] could not persist pending changes", error);
                const copy = describeSyncFailure(
                    error,
                    "save your latest changes",
                );
                health.report({ code: "sync-degraded", message: copy });
                saveFailure = copy;
                saveFailureReloadable = true;
            },
            // Colour + name for this device's caret in every collaborator's editor.
            presence: presenceIdentity(),
            onAccessLost: (loss) => void accessEnded(loss),
        });
        watchSyncActivity(serverGraph);
        // One per open: the Quick Notes, Favourites, Bookmarks and the Local Mirror all read it.
        personalLists = createPersonalLists(serverGraph, params.memberKey);
        currentMembers = params.listMembers;
        currentOwnerRole = params.ownerRole;
        currentMemberKey = params.memberKey;
        return createServerDocumentStore(serverGraph, {
            onResurrected: noteResurrection,
            recordVersion: (docId, reason, snapshot) =>
                void graphVersions?.recorder.record(docId, reason, { snapshot }).catch((error: unknown) =>
                    console.warn("[versions] could not make a version", error),
                ),
        });
    }

    /**
     * Version History for the synced graph being opened (ADR 0184): versions before deletes,
     * renames and merges, idle versions after edits, and the history the views read. Published with
     * the other services, which replace them wholesale.
     */
    function openVersionHistory(
        params: ResolvedServerParams,
        assets: ServerAssetStore,
        serverStore: ServerDocumentStore,
        attempt: GraphOpenAttempt,
    ): void {
        const idleMs = dev ? server?.versionIdleMs : undefined;
        const versions = openGraphVersions({
            graphId,
            graph: serverGraph!,
            keyring: params.keyring,
            baseUrl: params.httpBaseUrl!,
            syncToken: params.token,
            outbox: indexedDbVersionOutbox(),
            store: serverStore,
            idleMs,
            assetName: (assetId) => assets.currentName(assetId),
            onRefused: (error) => console.warn("[versions] the Sync Server refused a version", error.code, error.quotaCode),
            onExpired: (expired) => console.warn(`[versions] dropped ${expired.length} versions that waited more than a day to be sent`),
        });
        graphVersions = versions;
        attempt.own(() => {
            versions.dispose();
            if (graphVersions === versions) graphVersions = undefined;
        });
        // Which files are deleted, before a reference shows one from this device's copy (ADR 0227).
        assets.waitForDeleted(trackingDeletedAssets(versions.history, assets).deleted());
        // Only the Owner removes all of a graph's history, so Graph Settings offers it to them alone.
        graphOwner = false;
        void params.ownerRole?.then((owner) => {
            if (attempt.isCurrent()) graphOwner = owner === true;
        });
    }

    /**
     * The open graph's Version History for the workspace services: none on a Folder graph. Wrapped so
     * the asset store hears of every file deleted and brought back (deleted-assets.ts, ADR 0227).
     */
    function versionHistoryService(): VersionHistory | undefined {
        const history = graphVersions?.history;
        if (!history) return undefined;
        if (!serverAssetStore) return history;
        const store = serverAssetStore;
        return trackingDeletedAssets(history, {
            replaceDeleted: (ids) => store.replaceDeleted(ids),
            // A file back from the Library or an Undo shows again in every open document.
            markRestored: (id) => {
                store.markRestored(id);
                redrawAssetPictures([id]);
            },
        });
    }

    /** Is this a Server-backed graph? The dev gate, or a registry record with backend 'server'. */
    async function resolveServerParams(
        attempt: GraphOpenAttempt,
    ): Promise<ResolvedServerParams | null> {
        // Nothing from a graph opened before this one in the same workspace carries over.
        graphServerOrigin = null;
        connectionAtOpen = null;
        personalLists = undefined;
        shareAccess = null;
        shareDialog = null;
        if (dev && server) return paramsFromGate(server);
        const record = await attempt.wait(
            createIdbGraphRegistry().getGraph(graphId),
        );
        if (record?.backend === "server") {
            // Every Server record carries its account scope (graph-registry.ts), and the registry
            // shows none without one, so the origin is always there.
            return paramsFromRegistry(
                record.handle as { rootDocId: string },
                record.serverScope!,
                attempt,
            );
        }
        return null;
    }

    async function openGraph(attempt: GraphOpenAttempt): Promise<boolean> {
        // Phase timings, logged once per open: when "opening is slow" is reported, this
        // one line says WHICH phase — resolving params/vault, the store scan, or the index.
        const openStarted = performance.now();
        const hidden = await revealHiddenRecord(attempt);
        const useServer = await resolveServerParams(attempt);
        openingFolder = !useServer;
        if (dev && page.url.searchParams.get("openDelay") === "store") {
            await attempt.wait(
                new Promise((resolve) => setTimeout(resolve, 2_000)),
            );
        }
        const delayIndexOpen =
            dev && page.url.searchParams.get("openDelay") === "index";

        // Opening the shared worker is graph-only work. Start it as soon as a store object
        // exists, before the Server store scans its cache, so a saturated browser can deliver
        // both results in the same scheduling window. `prepare()` never reads the source;
        // refresh below remains the boundary that may catch up or derive documents.
        const indexProgress = (progress: {
            phase: "loading" | "indexing";
            done: number;
            total: number;
        }) => {
            if (!attempt.isCurrent()) return;
            loadingStep = progress.phase;
            indexed = { done: progress.done, total: progress.total };
        };
        const indexOptions = {
            graphId,
            onProgress: indexProgress,
            onBackgroundError: (error: Error) => {
                if (!attempt.isCurrent()) return;
                health.report({
                    code: "index-refresh-failed",
                    message: `The stored search index could not be verified: ${error.message}`,
                });
            },
        };
        let ownedGraphIndex: RemoteGraphIndex | undefined;
        let currentGraphIndex: RemoteGraphIndex | undefined;
        let detachIndexPersistence = () => {};
        let detachIndexBusy = () => {};
        let detachMindMapPages = () => {};
        let detachSearchRefresh = () => {};
        let ownsIndexCleanup = false;
        const useGraphIndex = (next: RemoteGraphIndex) => {
            detachIndexPersistence();
            ownedGraphIndex = next;
            currentGraphIndex = next;
            graphIndex = next;
            detachIndexPersistence = next.onPersistenceChanged((status) => {
                if (!attempt.isCurrent() || graphIndex !== next) return;
                applyIndexPersistence(status);
            });
            // The toolbar's indexing icon follows whichever index is current: the inline
            // fallback replaces the worker's mid-open, and its own work is what to show.
            // Which pages are Mind Maps, for a wikilink to open one as a map (ADR 0238).
            detachMindMapPages();
            detachMindMapPages = watchMindMapPages(next);
            detachIndexBusy();
            detachIndexBusy = next.onBusyChanged((busy) => {
                if (!attempt.isCurrent() || graphIndex !== next) return;
                indexingIndicator.busy(busy);
            });
            indexingIndicator.busy(next.isBusy());
            // Re-run an OPEN Search when the index changes underneath it — a document edited
            // in another tab, a sync arriving, or the initial build finishing. Results ranked
            // only on keystroke go stale against a graph that moved, and a search that silently
            // misses something is this feature's one unacceptable failure. A no-op while the
            // modal is closed.
            detachSearchRefresh();
            const detachRefresh = next.onUpdated(() => {
                searchController?.refresh();
                // The index may have learned that a document is protected.
                protectedBookmarks.schedule();
                // The globe on an included document's tab reads the index's candidate flag,
                // which this update may have changed; a publication page's Save is one such.
                repaintTabPadlocks();
            });
            detachSearchRefresh = () => {
                detachRefresh();
                detachSearchRefresh = () => {};
            };
        };
        const startGraphIndex = (
            source: FilesystemDocumentStore | ServerDocumentStore,
        ): RemoteGraphIndex => {
            if (currentGraphIndex) return currentGraphIndex;
            indexTransport = createSharedIndexTransport(graphId);
            const next = createRemoteGraphIndex(
                source,
                indexTransport,
                indexOptions,
            );
            useGraphIndex(next);
            searchController?.dispose();
            searchController = createSearchController({
                concepts: () => graphIndex?.allConcepts() ?? [],
                searchText: (query, offset, limit, filters) =>
                    graphIndex
                        ? graphIndex.searchText(query, offset, limit, filters)
                        : Promise.resolve({ groups: [], hasMore: false }),
                searchTextCount: (query, filters) =>
                    graphIndex
                        ? graphIndex.searchTextCount(query, filters)
                        : Promise.resolve({ total: 0, capped: false }),
                // Property Filters (ADR 0107): the keys, values and matching documents are the
                // index's answers, like text.
                propertyKeys: () => graphIndex?.propertyKeys() ?? Promise.resolve([]),
                propertyValues: (key) => graphIndex?.propertyValues(key) ?? Promise.resolve([]),
                propertyMatch: (filters) => graphIndex?.propertyMatch(filters) ?? Promise.resolve([]),
                // The graph's files, after the documents.
                fileNames: searchFileNames,
                // Refuse text results rather than showing partial ones: a user cannot tell
                // "not found" from "not indexed yet", and a wrong "no" is this feature's one
                // unacceptable failure.
                building: () =>
                    graphIndex?.isBuilding()
                        ? (indexed ?? { done: 0, total: 0 })
                        : null,
            });
            if (!ownsIndexCleanup) {
                ownsIndexCleanup = true;
                attempt.own(() => {
                    detachIndexPersistence();
                    detachIndexBusy();
                    detachMindMapPages();
                    indexingIndicator.busy(false);
                    detachSearchRefresh();
                    ownedGraphIndex?.dispose();
                    // Search is scoped to this graph's index, so it goes with it (ADR 0014).
                    searchController?.dispose();
                    searchController = null;
                });
            }
            return next;
        };
        if (!useServer) {
            const root = await resolveRoot(attempt, hidden);
            if (!root) return false; // phase already set (missing / needs-permission)
            openFolder = root;
            const adapter = directoryAdapterFor(root);
            // Git, for a graph kept in a folder on this device (ADR 0201).
            gitFolder = await attempt.wait(repositoryFolder(root));
            attempt.own(() => (gitFolder = undefined));
            const s = createFilesystemDocumentStore(adapter, {
                autosaveMs: dev ? autosaveMs : undefined,
                onConflict: (c) => {
                    conflict = c;
                    conflictError = null;
                },
                onResurrected: noteResurrection,
                // A failed write lands in the same notice a failed server save uses, with a
                // Retry that flushes the documents that failed.
                onSaveError: (concept, error) => {
                    console.warn(`[fs] could not save "${concept}"`, error);
                    fsSaveFailures.add(concept);
                    const copy = describeFilesystemSaveFailure(error, concept);
                    health.report({ code: "sync-degraded", message: copy });
                    saveFailure = copy;
                    saveFailureReloadable = false;
                },
            });
            attempt.own(() => s.dispose());
            // Quick Notes: etherpk/quick-notes.json, beside settings.json (ADR 0078). One
            // browser owns the folder, so the whole list is rewritten on every change. Read
            // before the folder scan so a waiting share lands on one file read (ADR 0087,
            // amended), not after every document has been listed.
            const fsQuickNotes = await attempt.wait(readQuickNotes(adapter));
            setQuickNotes(fsQuickNotes, quickNotesFilePersist(adapter, fsQuickNotes));
            setQuickNoteDiscardHandler(deleteDiscardedNoteFiles);
            // [[Bookmark]]s: etherpk/bookmarks.json (ADR 0159). A folder belongs to one browser, so
            // its list is the person's list, written whole from the list each change produces. A
            // file that is there but cannot be read opens with no bookmarks and refuses every
            // write, so nothing replaces it while the person can still fix it. The notice says so.
            const bookmarksFile = await attempt.wait(bookmarksFileBinding(adapter));
            bookmarkList = setBookmarks(bookmarksFile.bookmarks, bookmarksFile.persist);
            if (bookmarksFile.problem) {
                showNotice({
                    id: bookmarksFileNoticeId(graphId),
                    tone: "error",
                    text: bookmarksFile.problem,
                });
            }
            // [[PDF Bookmark]]s: etherpk/pdf-bookmarks.json, the person's list as above.
            await attempt.wait(openFolderPdfBookmarks(adapter, (text) => showNotice({ id: `pdf-bookmarks-file:${graphId}`, tone: "error", text })));
            // EBook bookmarks: etherpk/ebook-bookmarks.json, the person's list as above.
            await attempt.wait(openFolderEbookBookmarks(adapter, (text) => showNotice({ id: `ebook-bookmarks-file:${graphId}`, tone: "error", text })));
            // The Graph Dictionary: etherpk/dictionary.txt, beside quick-notes.json (ADR 0095),
            // rewritten whole on every change. Unlike quick-notes.json an agent may add to it
            // (the folder's AGENTS.md says so), so each write merges what is on disk first
            // rather than overwriting a word added while the graph was open.
            let fsDictionary = await attempt.wait(readDictionary(adapter));
            const writeMerged = async (next: string[]) => {
                fsDictionary = next;
                await writeDictionary(adapter, fsDictionary);
                adoptGraphDictionary(fsDictionary);
            };
            setGraphDictionary(fsDictionary, {
                add: async (word) =>
                    writeMerged(unionDictionary(await readDictionary(adapter), [...fsDictionary, word])),
                remove: async (words) => {
                    const gone = new Set(words);
                    const merged = unionDictionary(await readDictionary(adapter), fsDictionary);
                    await writeMerged(merged.filter((w) => !gone.has(w)));
                },
            });
            await landPendingShare();
            await attempt.wait(s.scan());
            store = s;
            // The folder's AGENTS.md and CLAUDE.md: created on first open, their managed sections refreshed on every later
            // one. Off the critical path and never fatal - a graph whose root cannot be written to
            // is still a graph - so a failure is logged, not surfaced, and the open carries on.
            void ensureAgentInstructions(adapter).catch((error: unknown) => {
                console.warn("[fs] could not update AGENTS.md / CLAUDE.md", error);
            });
            // The Asset store shares the graph's directory adapter (uploads land in assets/).
            assetStore = createAssetStore(adapter);
            attempt.own(() => assetStore?.dispose());
            // A share that carries files waited for this store.
            await landPendingShare();
            // Graph Settings (etherpk/settings.json) — a snapshot read once.
            currentFsSettings = await attempt.wait(readGraphSettings(adapter));
            setGraphAccent(graphId, currentFsSettings.toolbarColor);
            contentWidth = maxContentWidthOf(currentFsSettings);
            // Favourites ride Graph Settings on this backend too, so they land in the
            // committed, exported `etherpk/` folder like the rest of the graph's content.
            setFavourites(currentFsSettings.favourites ?? [], async (next) => {
                currentFsSettings = {
                    ...currentFsSettings,
                    favourites: [...next],
                };
                await writeGraphSettings(adapter, currentFsSettings);
                if (workspaceGeneration !== undefined) {
                    updateWorkspaceServices(workspaceGeneration, {
                        settings: currentFsSettings,
                    });
                }
            });
            // Quick Notes were wired before the folder scan above, so a waiting share could
            // land on one file read; see there.
            // Themes: etherpk/theme-<id>.jsonc, one file per theme (ADR 0082).
            let fsThemes = await attempt.wait(readGraphThemes(adapter));
            const fsThemeById = (id: string) => fsThemes.find((theme) => theme.id === id);
            setGraphThemes(fsThemes, {
                put: async (theme) => {
                    fsThemes = [...fsThemes.filter((existing) => existing.id !== theme.id), theme];
                    await writeGraphTheme(adapter, theme);
                },
                putFile: async (id, path, text) => {
                    const existing = fsThemeById(id);
                    const next = { ...(existing ?? { id, name: id, files: {} }), files: { ...(existing?.files ?? {}), [path]: text }, updatedAt: new Date().toISOString() };
                    fsThemes = [...fsThemes.filter((theme) => theme.id !== id), next];
                    await writeGraphTheme(adapter, next);
                },
                removeFile: async (id, path) => {
                    const existing = fsThemeById(id);
                    if (!existing) return;
                    const files = { ...existing.files };
                    delete files[path];
                    const next = { ...existing, files, updatedAt: new Date().toISOString() };
                    fsThemes = [...fsThemes.filter((theme) => theme.id !== id), next];
                    await writeGraphTheme(adapter, next);
                },
                remove: async (id) => {
                    fsThemes = fsThemes.filter((theme) => theme.id !== id);
                    await deleteGraphTheme(adapter, id);
                },
            });
            // The settings dialog's name field shows the registry display name (local-only).
            // Dev-gate OPFS graphs have no registry record - the id stands in so the
            // dialog's name validation never blocks a settings save.
            fsAdapter = adapter;
            fsFolderName = (await attempt.wait(isFolderOnDisk(root))) ? root.name : undefined;
            await attempt.wait(rememberFolderPath(root));
            const fsRegistry = createIdbGraphRegistry();
            const fsRecord = await attempt.wait(fsRegistry.getGraph(graphId));
            graphDisplayName = fsRecord?.name ?? graphId;
            // Import to Sync+ copies a graph the registry holds: the Dashboard finds it there.
            folderGraphRegistered = fsRecord !== undefined;
            // The record caches the toolbar colour for the header's Graphs menu, which lists
            // graphs that are not open and so cannot read their settings.json.
            const recoloured = fsRecord && withCachedToolbarColor(fsRecord, currentFsSettings.toolbarColor);
            if (recoloured) void fsRegistry.insertGraph(recoloured);
            assetTools = filesystemAssetTools(adapter, {
                readProtected: readProtectedText,
                settle: settlePendingWrites,
            });
            listGraphFiles = () => listFolderFiles(adapter);
        } else {
            const s = await buildServerStore(useServer, attempt);
            attempt.own(() => s.dispose());
            // Fire-and-overlap is deliberate. The prepared promise owns an immediate
            // rejection observer; refresh consumes the same result and surfaces any error.
            // The dev delay intentionally leaves the worker unopened so tests can prove
            // that source changes arriving before open remain queued and are not lost.
            const earlyIndex = startGraphIndex(s);
            if (!delayIndexOpen) void earlyIndex.prepare();
            // Quick Notes are wired the moment the root doc is hydrated from the cache - the
            // root doc's own Y.Array, not a settings field (ADR 0078) - so a waiting share lands
            // here, before the relay wait in scan() and the index (ADR 0087, amended). A peer's
            // add or remove arrives as an array change and is adopted whole; the View sorts.
            const sg = serverGraph!;
            await attempt.wait(sg.ready());
            // They are the person's own (ADR 0159). The Owner's also include the shared array's,
            // which has no author: those appear once the Sync Server confirms the role. Until then
            // (offline, say) they are not shown, but they are not lost: they stay in the array and
            // appear on an open that can read the role. The role arriving tells the Quick Notes'
            // listeners, this one and the Local Mirror's, so both show the shared notes then.
            // Without a member key they are the shared array, as before per-person lists: the
            // graph registry hides a synced graph with no account scope, so only a graph opened
            // another way reaches that, and a quick note there must still be kept somewhere.
            const lists = personalLists!;
            const quickNotesApi = lists.quickNotes;
            setQuickNotes(quickNotesApi.list(), {
                add: async (note) => quickNotesApi.add(note),
                remove: async (ids) => quickNotesApi.remove(ids),
            });
            setQuickNoteDiscardHandler(deleteDiscardedNoteFiles);
            attempt.own(
                quickNotesApi.observe(() => adoptQuickNotes(quickNotesApi.list())),
            );
            void useServer.ownerRole?.then((owner) => {
                if (owner !== true || !attempt.isCurrent() || serverGraph !== sg) return;
                lists.setOwner(true);
            });
            // [[Bookmark]]s: the person's own `bookmarks:<member>` map in the root doc (ADR 0159),
            // merged field by field. Another of their devices' change is adopted as it arrives.
            // Without a member key there is no list of theirs to write to, and a bookmark kept
            // only in this tab's memory would be gone on the next open, so every write is refused
            // with the reason instead.
            const bookmarksApi = lists.bookmarks;
            if (bookmarksApi) {
                const ownList = setBookmarks(bookmarksApi.list(), async (change) => bookmarksApi.apply(change));
                bookmarkList = ownList;
                // Through this graph's list only: the observer outlives the close by the wait for
                // the last bookmark writes, and a change it hears then must not replace the list of
                // the graph opened next.
                attempt.own(bookmarksApi.observe(() => ownList.adopt(bookmarksApi.list())));
            } else {
                bookmarkList = setBookmarks([], refusingBookmarksPersist(BOOKMARKS_NEED_MEMBER_KEY));
            }
            // [[PDF Bookmark]]s: the person's own map in the root doc.
            attempt.own(openSyncedPdfBookmarks(lists.pdfBookmarks, BOOKMARKS_NEED_MEMBER_KEY));
            attempt.own(openSyncedEbookBookmarks(lists.ebookBookmarks, BOOKMARKS_NEED_MEMBER_KEY));
            // The Graph Dictionary: the root doc's own Y.Map (ADR 0095), a peer's word adopted
            // as it arrives.
            const dictionaryApi = sg.spellingDictionary();
            setGraphDictionary(dictionaryApi.list(), {
                add: async (word) => dictionaryApi.add(word),
                remove: async (words) => dictionaryApi.remove(words),
            });
            attempt.own(
                dictionaryApi.observe(() => adoptGraphDictionary(dictionaryApi.list())),
            );
            await landPendingShare();
            await attempt.wait(s.scan());
            store = s;
            isServerStore = true;
            // Dev/e2e-only introspection hook for the multiplayer spec (like /dev/editor's hooks).
            if (dev)
                (
                    window as unknown as { __etherpkServerStore?: unknown }
                ).__etherpkServerStore = s;
            // Encrypted assets over S3 (ADR 0027) — the real path always has an HTTP base URL;
            // the dev gate only when e2e passes `http`. Uploads encrypt client-side and travel
            // to S3 via presigned URLs.
            if (useServer.httpBaseUrl) {
                const serverAssets = createServerAssetStore({
                    graphId,
                    keyring: useServer.keyring,
                    baseUrl: useServer.httpBaseUrl,
                    syncToken: useServer.token,
                    // Files viewed are kept, and files added with no network wait, on this device (ADR 0143).
                    copies: openAssetCopies(),
                });
                assetStore = serverAssets;
                serverAssetStore = serverAssets;
                // A share that carries files waited for this store.
                await landPendingShare();
                attempt.own(() => {
                    serverAssets.dispose();
                    if (serverAssetStore === serverAssets) serverAssetStore = undefined;
                });
                void sendQueuedUploads();
                // Orphan scan/cleanup: the blind server only enumerates ids; this
                // key-holding client diffs them against every synced document.
                const orphanDeps = {
                    graph: serverGraph!,
                    graphId,
                    baseUrl: useServer.httpBaseUrl,
                    syncToken: useServer.token,
                    // Names each orphan from its encrypted metadata, and (TEMPORARY, ADR 0053)
                    // lets the scan token legacy assets for reuse.
                    keyring: useServer.keyring,
                    readProtected: readProtectedText,
                    settle: settlePendingWrites,
                    // An undo that brings a deleted file's reference back brings the file back (ADR 0184).
                };
                assetTools = serverAssetTools(orphanDeps);
                listMirrorAssetIds = () =>
                    listCompleteServerAssetIds(orphanDeps);
                listExportAssets = () => listServerAssets(orphanDeps);
                thumbnailServer = { graphId, baseUrl: orphanDeps.baseUrl, syncToken: orphanDeps.syncToken, keyring: useServer.keyring };
                listGraphFiles = syncedFileListing(thumbnailServer);
                // The device that adds a file draws its thumbnail, from the bytes in hand.
                drawThumbnailOnSave(serverAssets, () => workspaceService("thumbnails"), assetIdFromRef);
                // An export's scratch file is swept when a graph opens, when an export starts
                // and on a timer while the graph is open (ADR 0092, decision 5).
                if (scratchAvailable()) {
                    void sweepExportScratch({ store: opfsScratchStore() }).catch(
                        () => {},
                    );
                    const sweepTimer = setInterval(
                        () =>
                            void sweepExportScratch({
                                store: opfsScratchStore(),
                            }).catch(() => {}),
                        EXPORT_SCRATCH_SWEEP_INTERVAL_MS,
                    );
                    session.own(() => clearInterval(sweepTimer));
                }
                openVersionHistory(useServer, serverAssets, s as ServerDocumentStore, attempt);
                const storageUrl = `${useServer.httpBaseUrl.replace(/\/$/, "")}/api/v1/sync/graphs/${graphId}/storage`;
                fetchGraphStorage = async () => {
                    const res = await fetch(storageUrl, {
                        headers: { "x-sync-token": await useServer.token() },
                    });
                    if (!res.ok)
                        throw new Error(`storage fetch failed: ${res.status}`);
                    return (await res.json()) as {
                        docBytes: number;
                        assetBytes: number;
                        versionBytes?: number;
                        deletedAssetBytes?: number;
                    };
                };
            }
            await wireGraphMeta(attempt);
            clearDepartedMembersInBackground(sg, useServer, attempt);
            // A mirror this device set up earlier picks itself up here. Detached on purpose: the
            // first pass reads the folder, and the workspace must not wait on a disk for it.
            void resumeMirror().catch((error: Error) => {
                health.report({
                    code: "mirror-resume-failed",
                    message: `The mirror folder for this graph could not be reopened: ${error.message}`,
                });
            });
            // Stop mirroring pressed in another tab of this browser, which cannot stop this tab's
            // mirror itself (mirror-stop.ts).
            attempt.own(
                listenForMirrorStop(graphId, () => {
                    // A tab waiting for permission holds the lock too, with no mirror running.
                    if (mirror || mirrorNeedsPermission) {
                        void mirrorStops.stop(() => stopMirrorNow("another tab"));
                    }
                }),
            );
        }
        const s = store!;
        currentGraphIndex ??= startGraphIndex(s);
        // A page whose stored text changed may now read differently to the protected-page sweep:
        // it forgets what it read for that page (for every page when the graph's names moved).
        attempt.own(s.onChange((change) => protectedBookmarks.forget(change?.concept)));
        const storeReadyAt = performance.now();
        formattingScan = new FormattingScanSession({
            source: isServerStore
                ? serverFormattingSource(s as ServerDocumentStore)
                : filesystemFormattingSource(s as FilesystemDocumentStore),
            graphName: () => graphDisplayName || "this graph",
            review: () => openGraphSettings("maintenance"),
        });
        if (isServerStore) {
            const serverStore = s as ServerDocumentStore;
            duplicateNames = new DuplicateNamesSession(serverStore);
            // Detached: the open does not wait on the relay for this. Offline the registry
            // cannot be confirmed, and nothing is said (ADR 0157).
            void serverStore.confirmRegistry().then((confirmed) => {
                if (!confirmed || !attempt.isCurrent() || !duplicateNames) return;
                duplicateNames.refresh();
                duplicateNamesAtOpen = duplicateNames.names.length;
                duplicateRegistryConfirmed = true;
            });
        }

        // The graph-scoped Event bus (extension surface, Phase 1). Created here so
        // it is active before the Views mount in restore(); torn down on leave. The
        // composition root is the only place that knows both the store and the bus,
        // so it bridges the store's document-set signal onto `documents:changed`
        // (the store stays a leaf, unaware of the surface).
        bus = createEventBus(graphId);
        detachDocsBridge = s.onDocumentsChanged(() => {
            identityIndex = null;
            bus?.emit("documents:changed", {});
        });
        // A switch of theme, for extensions that draw outside CSS, on a canvas (ADR 0121).
        const announceTheme = () => bus?.emit("theme:changed", { dark: getAppliedResolvedTheme() === "dark" });
        window.addEventListener(THEME_CHANGE_EVENT, announceTheme);
        detachThemeEvents = () => window.removeEventListener(THEME_CHANGE_EVENT, announceTheme);
        // A rename that already happened: a `title` edited outside the app on a Filesystem
        // Backend (ADR 0061), or a synced document renamed on another device or by an agent. The
        // store has re-keyed the document, and everything keyed by its old name follows. Renames
        // that reached a synced store before this listener did are followed once the layout
        // exists (`followRenamesObserved`).
        detachDocRenamed = (
            s as {
                onDocumentRenamed?: (
                    l: (from: string, to: string) => void,
                ) => () => void;
            }
        ).onDocumentRenamed?.((from, to) => {
            identityIndex = null;
            const shown =
                controller?.isOpen({ kind: "document", target: from }) ?? false;
            void documentMutations.followRename(from, to);
            if (shown) notify(renamedElsewhereMessage(from, to));
        });
        // A document that has gone must not leave its tab behind over a phantom buffer.
        // `onDocumentRemoved` has existed on both stores from the start with NO consumer -
        // delete is simply the first thing that makes it reachable from inside the app.
        // Moving from a protected document to another masks (ADR 0058); coming back to a
        // protected one shows it again, on the same terms as the window coming back. Only
        // KNOWN documents count either way: the active document changes as a View mounts,
        // before its store document is open, and masking on that would hide the very
        // document the user is opening with nothing to bring it back.
        // What Show Backlinks asked the Backlinks View to show while it follows the editor
        // stands only while the editor stays put. The store is told of every move here rather
        // than by the View, which a phone's closed drawer has unmounted. Read lazily: Reset
        // workspace replaces the store.
        detachActiveForBacklinks = bus.on(
            "document:active-changed",
            ({ documentId }) => backlinksPreferences?.activeDocumentChanged(documentId),
        );
        activeDocumentKind = "unknown";
        maskedByMoving = false;
        const detachActive = bus.on(
            "document:active-changed",
            ({ documentId }) => {
                const kind =
                    documentId === null
                        ? undefined
                        : protectedStore?.protectionKindFor(documentId);
                if (kind === undefined) return;
                activeDocumentKind = kind === "document" ? "protected" : "unprotected";
                followAttention();
            },
        );
        // A protected document coming to the front of its Pane, or the last one leaving.
        const detachViews = protectedViews.listen(() => followAttention());
        detachActiveForProtection = () => {
            detachActive();
            detachViews();
        };
        detachDocRemoved = s.onDocumentRemoved((target) => {
            // Extensions hear it first: a Kanban Board's Task Detail over the document closes
            // on the same terms, judged by the board, which knows whether it is being typed in.
            bus?.emit("document:deleted", { documentId: target });
            // The document the user is IN stays put. A removal that arrives from elsewhere is
            // a proposal, not a fact: ADR 0039 §4 gives their next keystroke the last word,
            // and a View that has already been closed can no longer be typed in — which made
            // resurrection unreachable in practice until this exception existed. Every other
            // open-but-untouched document closes, as the ADR says. A delete the user made
            // themselves is closed explicitly by `confirmDelete`.
            if (getActiveDocument() === target) return;
            controller?.closeView({ kind: "document", target });
            // Its map goes with it: a map of a page that is gone has nothing to draw, and a key pressed there would write the page back.
            controller?.closeView({ kind: MIND_MAP_KIND, target });
        });

        // Recents: per-device, per-graph (ADR 0036 §3). Opened before the Views mount so the
        // Sidebar's subscription finds a real store rather than the no-op stand-in.
        recents = createRecents(graphId);

        // Finish opening the derived SQLite index before the Views mount because the editor's
        // missing-link styling and the Backlinks View read it on mount. The index lives
        // in an owning dedicated worker and persists to OPFS (ADRs 0041 and 0042): a reopened graph
        // usually attaches to what is already built instead of re-deriving every document.
        // Progress only appears when there IS a build to report.
        // Give the deep-linked document the same foreground head start on cold and warm
        // opens. The index source is subscribed first so an early relay update cannot be
        // missed, then this temporary retain bridges the gap until DocumentView mounts and
        // takes its own reference. Without it, warm reconciliation could enqueue the chosen
        // document as background work before the presenter even existed.
        const initialTarget = isServerStore ? page.params.concept : undefined;
        if (initialTarget) {
            const release = (s as ServerDocumentStore).retainDocument(
                initialTarget,
            );
            let released = false;
            releasePreloadedDocument = () => {
                if (released) return;
                released = true;
                release();
            };
            attempt.own(releasePreloadedDocument);
            // DocumentView owns any user-facing readiness error once it mounts. Handling this
            // eager promise prevents a rejection from escaping during the index wait.
            preloadedDocumentReady = (s as ServerDocumentStore)
                .whenReady(initialTarget)
                .catch(() => {});
        }
        if (delayIndexOpen) {
            await attempt.wait(
                new Promise((resolve) => setTimeout(resolve, 2_000)),
            );
        }
        try {
            await attempt.wait(currentGraphIndex.refresh());
        } catch (error) {
            // Only transport OPEN failures justify changing host. A source stream, rebuild
            // or lock failure would fail identically inline; retrying it there merely walks
            // the graph twice, loses the real persistence reason and mislabels the problem.
            if (!(error instanceof IndexTransportOpenError)) throw error;
            // Fail closed (ADR 0041): a worker that cannot start — a blocked script, a
            // broken service worker, an exotic CSP — degrades to the inline index on this
            // thread. Slower, never unopenable. (Found live: a SW that wrapped every fetch
            // in respondWith() killed the worker's wasm load and hung the open here.)
            console.warn(
                "[index] shared transport open failed; using inline fallback:",
                error,
            );
            currentGraphIndex.dispose();
            indexTransport = inlineTransport();
            currentGraphIndex = createRemoteGraphIndex(
                s,
                indexTransport,
                indexOptions,
            );
            useGraphIndex(currentGraphIndex);
            await attempt.wait(currentGraphIndex.refresh());
            health.report({
                code: "index-fallback",
                message:
                    error instanceof Error
                        ? error.message
                        : "The persistent index worker was unavailable.",
            });
        }
        // Dev/e2e-only introspection hook (like __etherpkServerStore): the two-tab sharing
        // spec asserts persistence and cross-tab snapshot flow through it.
        if (dev)
            (
                window as unknown as { __etherpkGraphIndex?: unknown }
            ).__etherpkGraphIndex = graphIndex;
        // Dev/e2e-only: run a Command by id. The protection specs need to lock deterministically,
        // and reaching Lock now through the Command Menu would mean typing `/` into the editor —
        // which, on an unlocked Protected Document, lands in the projected plaintext and is
        // committed, so the spec would corrupt the very secret it is asserting on.
        if (dev) {
            (
                window as unknown as { __etherpkCommands?: unknown }
            ).__etherpkCommands = {
                execute: (id: string, arg?: unknown) =>
                    commandRegistry?.execute(id, arg),
            };
            // Dev/e2e-only: open a View through the Layout controller. The tab-management specs
            // need a second main-region Pane, and the only user path to one on desktop is a
            // dockview tab drag - an HTML5 drag-and-drop a spec cannot drive reliably.
            (
                window as unknown as { __etherpkLayout?: unknown }
            ).__etherpkLayout = {
                openView: (
                    ...args: Parameters<
                        NonNullable<typeof controller>["openView"]
                    >
                ) => controller?.openView(...args),
                // The phone spec closes a resident this way: the drawer strip deliberately has no
                // close cross on one, so the only route to a closed resident on a phone is a
                // desktop that closed it earlier.
                closeView: (
                    ...args: Parameters<
                        NonNullable<typeof controller>["closeView"]
                    >
                ) => controller?.closeView(...args),
                // A tab drag, as dockview performs one: the same `moveGroupOrPanel` path and the
                // same events, so the specs can drive drags within and between Panes.
                movePanel: (
                    panelId: string,
                    index: number,
                    besidePanelId?: string,
                ) => {
                    const api = (renderer as DockviewRenderer | undefined)?.api;
                    const group = besidePanelId
                        ? api?.getPanel(besidePanelId)?.api.group
                        : undefined;
                    api?.getPanel(panelId)?.api.moveTo({ group, index });
                },
            };
        }
        // With cross-tab sharing (ADR 0042) a second tab attaches to the owner's persisted
        // index, so this banner is reserved for environments that truly cannot persist —
        // no OPFS/SyncAccessHandle, no Web Locks, some private modes. Say so once per device.
        applyIndexPersistence({
            persisted: currentGraphIndex.isPersisted(),
            blocked: currentGraphIndex.persistenceBlocked(),
        });
        console.debug(
            `[open] store ${Math.round(storeReadyAt - openStarted)}ms, index ${Math.round(performance.now() - storeReadyAt)}ms, persisted=${indexPersisted}, backend=${isServerStore ? "server" : "fs"}`,
        );

        // The Command registry + app-level keybindings (extension surface, step 4).
        // The registry's genuine first indirect consumer; editor block-ops stay
        // CM-native. Handlers read `controller` lazily — it is created in mountPresenter.
        // Usage statistics (ADR 0187): the graph that opened, and every Command run. Extensions
        // register through `workspaceUsage.extensionCommands`, so theirs are told apart.
        commandRegistry = workspaceUsage.commands;
        workspaceUsage.graphOpened({
            graphId,
            synced: isServerStore,
            folder: fsFolderName !== undefined,
            pages: currentGraphIndex.allConcepts().length,
            openMs: performance.now() - openStarted,
        });
        // Each Sidebar toggle brings its resident back first if it has been closed (residents.ts):
        // a chord that expanded an empty Sidebar was the only way to lose a View for good.
        commandRegistry.register("layout.toggleSidebar", () => {
            sidebars.toggle("left");
        });
        commandRegistry.register("layout.toggleBacklinks", () => {
            sidebars.toggle("right");
        });
        // The reveal commands (Alt+G / Alt+B): the resident in front of an expanded Sidebar.
        commandRegistry.register("graph.open", () => {
            sidebars.reveal(RESIDENTS.graph.kind);
        });
        commandRegistry.register("backlinks.open", () => {
            sidebars.reveal(RESIDENTS.backlinks.kind);
        });
        // Reset workspace: the Command opens the confirmation; `resetWorkspace` does the work.
        commandRegistry.register(WORKSPACE_RESET, () => {
            resetDialogOpen = true;
        });
        // Today is read at the press, never cached: a tab left open overnight reaches the new day.
        commandRegistry.register("document.openTodayJournal", () =>
            openJournalDay(todayISO()),
        );
        // A day on the Journal Calendar. Its argument is the day, `YYYY-MM-DD`.
        commandRegistry.register("document.openJournalDay", (day?: unknown) => {
            if (typeof day === "string" && isJournalConcept(day))
                openJournalDay(day);
        });
        // The Library, on the tab named or on the one it shows. One Library to a graph: an
        // open one comes to the front (library-open.ts).
        commandRegistry.register(LIBRARY_OPEN, (tab?: unknown) => {
            if (controller) openLibrary(controller, libraryTabFromAddress(typeof tab === "string" ? tab : undefined) ?? undefined);
        });
        commandRegistry.register("search.open", (argument?: unknown) =>
            // An optional query to open with; without one Search restores its last.
            searchController?.open(
                typeof argument === "string" ? argument : "",
            ),
        );
        // Find and Replace in the document in front (ADR 0153), shared with a Plain Folder's
        // workspace. The Commands live as long as this registry does, so nothing detaches them.
        registerFindCommands(commandRegistry);
        // Tasks is a resident of the right Sidebar, so this never creates it: openView, given
        // an identity that is already open, FOCUSES that tab. It does not expand a collapsed
        // region, though — placeInstance only adds and focuses — so a focused tab in a
        // collapsed Sidebar would still be invisible. Expanding after is what makes "open
        // Tasks" mean the user can see them. (The resident itself is ensured post-restore.)
        commandRegistry.register("tasks.open", () => {
            sidebars.reveal(RESIDENTS.tasks.kind);
        });
        // The Quick Note dialog (ADR 0230): Alt+N, type, Enter puts a thought in today's journal
        // from anywhere without a pointer. The dialog puts the caret in its box as it opens.
        commandRegistry.register(QUICK_NOTES_OPEN, () => openQuickNote());
        // The Protected Documents View. It shows the View and unlocks nothing: a shortcut pressed by
        // mistake must not raise a passphrase prompt.
        commandRegistry.register(RESIDENTS.protectedDocuments.command, () => {
            sidebars.reveal(RESIDENTS.protectedDocuments.kind);
        });
        // The Settings modal: the Activity Bar's Settings button runs it, on a desktop and in the
        // phone's drawer, through the registry, so the bar learns nothing about the workspace's dialogs.
        commandRegistry.register(
            "graph.settings.open",
            () => openGraphSettings(),
        );
        // The publishing pair (ADR 0082): Alt+P for the settings, Alt+Shift+P to publish again.
        commandRegistry.register("publish.settings", () => openGraphSettings("publish"));
        // The Agents tab: where an Agent Chat asks for a Model Connection when there is none (ADR 0147).
        // An extension with a section on the Agents tab names itself, to open on its own sub-tab.
        commandRegistry.register("agents.settings", (arg) => {
            const extension = (arg as { extension?: unknown } | undefined)?.extension;
            openGraphSettings("agents", typeof extension === "string" ? { agentsSubTab: extension } : {});
        });
        // Spell Check (ADR 0095): its Spelling tab, then the spelling menu's rows, the phone's
        // Fix spelling button and the `/` row.
        commandRegistry.register(SPELLING_OPEN_SETTINGS, () => openGraphSettings("spelling"));
        detachSpellingCommands = registerSpellingCommands(commandRegistry, contributions);
        // The backlinks beneath every document (ADR 0135): the collapse rows and Go to backlinks.
        detachBacklinksCommands = registerBacklinksCommands(commandRegistry, contributions, {
            preferences: () => backlinksPreferences,
            notify,
        });
        // The Journal Roll beneath a journal tab (ADR 0136): Show older entry.
        detachJournalCommands = registerJournalCommands(commandRegistry, contributions);
        // Install EtherPK: a permanent Install entry for the keyboard, beside the others.
        detachInstallCommands = registerInstallCommands(commandRegistry, contributions, {
            install: () => void startInstall(),
            installable: () => {
                const install = installState();
                return !install.installed && !install.installedOnDevice && canInstall(installRoute);
            },
        });
        // Share this graph: the invite dialog, for the Owner of a synced graph. The rows read
        // `shareAccess` as each menu opens, since the server's answer arrives after the open.
        detachShareCommands = registerShareCommands(commandRegistry, contributions, {
            share: () => void shareGraph(),
            shareable: () => shareAccess !== null,
        });
        // `/Template` (ADR 0144): the list is the index's answer, and a picked Template is read
        // through the store's snapshot, which never opens an editor for it.
        detachTemplateCommands = registerTemplateCommands(commandRegistry, contributions, {
            templates: () => graphIndex?.templates() ?? Promise.resolve([]),
            readTemplate: async (concept) => templateBodyOf(await store?.snapshotDocument(concept).catch(() => null)),
            journalTemplate: () => getActiveGraphSettings().journalTemplate ?? null,
        });
        commandRegistry.register("publish.run", () => void publishAgain());
        // Registered so a keybinding or a menu row can reach it later; today it is offered from
        // Graph Settings → Storage, beside the orphaned-asset scan it belongs with.
        commandRegistry.register("index.rebuild", () => void rebuildIndex());
        // The Keyboard Shortcuts card: the Activity Bar's menu and its own chord both come here.
        commandRegistry.register("help.openShortcuts", () => {
            shortcutsDialogOpen = true;
        });
        // The Command Menu's editor Commands (date insertion + table edits) and their
        // menu-item descriptors — the Contribution registry's second kind (ADR 0017).
        detachEditorCommands = registerEditorCommands(
            commandRegistry,
            contributions,
        );
        // The [[File Link]] Command (copy the path) and its `/` menu row; a refused clipboard
        // write is told through the workspace notice, path included.
        detachLinkCommands = registerLinkCommands(
            commandRegistry,
            contributions,
            { onError: (text) => notify(text) },
        );
        // Favourites + rename, and their Context Menu rows — the registry's fourth kind.
        detachDocumentCommands = registerDocumentCommands(
            commandRegistry,
            contributions,
            {
                promptRename: (concept) => startRename(concept),
                promptDelete: (concept) => startDelete(concept),
                promptPublish: (concept) => void startPublishDocument(concept),
                // A Draft has no document for the dialog to read or write.
                canPublish: (concept) => documentExists(concept),
                // A document's Version History in its own tab (ADR 0184); synced graphs only.
                hasVersionHistory: () => graphVersions !== undefined,
                openVersionHistory: (concept) => {
                    if (!graphVersions || !controller) return false;
                    controller.openView({ kind: "version-history", target: concept });
                    return true;
                },
                viewFavourites,
                // Show Backlinks: tell the store what to show (the pin is left as it is, ADR
                // 0088), then reveal the View. The store first, so a View the reveal mounts (a
                // phone's drawer) reads it at mount; one already mounted hears it.
                showBacklinks: (concept) => {
                    backlinksPreferences?.show(concept, getActiveDocument());
                    sidebars.reveal(RESIDENTS.backlinks.kind);
                },
                // Show Tasks, the same way: the Name Filter set in the store first, under the
                // name the concept resolves to (a wikilink may name an alias), then the View
                // revealed.
                showTasks: (concept) => {
                    taskFilter?.show(canonicalConceptName(concept));
                    sidebars.reveal(RESIDENTS.tasks.kind);
                },
                findIn: (concept) => void findInDocumentTab(concept),
                // Open in pane to the right, and below (ADR 0155). The page opens in the background,
                // so the document being read keeps the keyboard. A link to the page it sits in moves
                // the active tab itself, which changes no active View, so the focus policy that
                // follows an activation is run here too: it acts only on the active View, which is
                // that page, or the page a phone opened as a click does, and never on one opened
                // beside.
                openBeside: (concept, sourcePanelId, side, line) => {
                    const panelId = openConceptBeside(concept, sourcePanelId, side, line);
                    if (panelId) focusActivatedDocument(panelId);
                },
                canOpenBeside: (sourcePanelId) =>
                    controller?.canOpenBeside(sourcePanelId) ?? false,
                // A link through an alias favourites the page it opens (ADR 0158).
                canonicalName: (concept) => canonicalConceptName(concept),
                onError: (text) => notify(text),
                onCopied: (text) => notify(text),
                hasFilePath,
                hasFile,
                copyFilePath: (concept) => void copyDocumentFilePath(concept),
                showFile: showFileInFileManager,
            },
        );
        // Print or save as PDF… (ADR 0207), through the projection the editors read.
        const detachPrintCommands = registerPrintCommands(
            commandRegistry,
            contributions,
            graphPrinting({
                store: () => protectedStore ?? store ?? null,
                isProtected: (concept) => protectionKindOf(concept) !== "none",
                drawing: () => {
                    const { renderMermaid, renderMap } = publishEnvironment();
                    return { renderMermaid, renderMap };
                },
                asset: async (reference) => (await assetStore?.resolve(reference))?.url ?? null,
                front: () => (controller ? (mainViewInFront(controller.serialize().model)?.view ?? null) : null),
                fence: lookupInteractiveFence,
                block: (target) => liveBlockView(target)?.printable() ?? null,
                // A Flashcard's marker written as an alias of Flashcard is left out of a print too.
                canonicalName: canonicalConceptName,
            }),
        );
        const detachDocumentRows = detachDocumentCommands;
        detachDocumentCommands = () => {
            detachDocumentRows?.();
            detachPrintCommands();
        };
        // The index is read through `graphIndex` at call time because the open can swap it for an
        // inline one (see `useGraphIndex`).
        const indexClosed = () => Promise.reject(new Error("The graph's index is not open."));
        // Both are set by now; held as constants so the extensions' contexts keep them.
        const extensionCommands = workspaceUsage.extensionCommands;
        const extensionEvents = bus;
        // The Built-in Extensions (ADR 0121) start in this graph, each with a context scoped to it.
        // A compiled-in one starts before the presenter mounts, so a restored Layout finds its Views
        // supplied and its Commands registered; a loaded one starts when its bundle arrives, its
        // tabs saying they are loading until then.
        const personalRecordsBackend = currentPersonalRecords(() => {
            if (fsAdapter) {
                const adapter = fsAdapter;
                return { key: "folder", make: () => folderPersonalRecords({ adapter, graphId }) };
            }
            const graph = serverGraph;
            const memberKey = personalLists?.memberKey ?? null;
            if (graph) return { key: `synced:${memberKey ?? ""}`, make: () => syncedPersonalRecords({ graph, memberKey }) };
            return { key: "none", make: () => refusingPersonalRecords("This graph cannot keep your own records.") };
        });
        /** The store edits go through, the protection projection's: refused when no graph is open. */
        const storeForWrites = () => {
            const open = workspaceService("store");
            if (!open) throw new Error("No graph is open to write to.");
            return open;
        };
        const extensionGraph: GraphServices = {
            graphId,
            commands: extensionCommands,
            contributions,
            events: extensionEvents,
            index: {
                allConcepts: () => graphIndex?.allConcepts() ?? [],
                linkGraph: () => (graphIndex ? graphIndex.linkGraph() : indexClosed()),
                onUpdated: (listener) => graphIndex?.onUpdated(listener) ?? (() => {}),
            },
            layout: {
                openView(view, options = {}) {
                    if (options.inPaneOf !== undefined) void openViewInPaneOf(view, options.inPaneOf);
                    else if (options.beside !== undefined && controller) controller.openViewToTheRight(view, options.beside);
                    else controller?.openView(view);
                },
                reveal(kind) {
                    if (extensionHost.residents().some((candidate) => candidate.kind === kind)) sidebars.reveal(kind);
                },
                closeView: (view) => controller?.closeView(view),
                openDocument(concept, options = {}) {
                    const target = canonicalConceptName(concept);
                    if (options.beside !== undefined && controller) {
                        controller.openViewToTheRight(conceptView(target), options.beside);
                        if (options.line !== undefined) revealLine(target, options.line);
                    } else if (options.line !== undefined) {
                        openConceptAtLine(target, options.line, options.inPaneOf);
                    } else {
                        openConcept(target, options.inPaneOf);
                    }
                },
                activeDocument: () => getActiveDocument(),
                activeFile,
                isDesktop: () => !useMobile,
                isDraft: (concept) => isOpenDraft(canonicalConceptName(concept)),
                openWindow: (options) => openExtensionWindow(options),
            },
            concepts: { key: conceptKey, canonicalName: canonicalConceptName },
            keybindings: keybindingTable,
            notify: (text, options) => notify(text, options?.action),
            // The task a menu was raised on, for an extension's row offered on every task.
            menuTask: (target) => (target && typeof target === "object" && "kind" in target ? menuTargetTask(target as ContextMenuTarget) : null),
            // A Protected Document, locked or not: its text reaches no extension's menu rows or embedded editors.
            isProtected: (concept) => protectionKindOf(concept) !== "none",
            // What an Agent Chat reads for a language model (ADR 0147): the store's own copy, never
            // the protected projection the editors are given, so an unlocked Protected Document's
            // plaintext cannot reach an extension, and every protected name left out.
            documents: createDocumentsReader({
                source: isServerStore ? serverReadSource(s as ServerDocumentStore) : filesystemReadSource(s as FilesystemDocumentStore),
                index: () => graphIndex ?? null,
                today: () => todayISO(),
            }),
            records: (extensionId) => graphRecords(graphId, extensionId),
            // [[Personal Records]] (ADR 0176's scheme): a private document per collection on a synced
            // graph, a file under `etherpk/` in a folder, nowhere for a synced graph with no account.
            personalRecords: (extensionId) => extensionPersonalRecords(personalRecordsBackend, extensionId),
            quotes: extensionQuotes(),
            // The index is read through `graphIndex` at call time, as `index` above is.
            embeddedEditors: extensionEmbeddedEditors(),
            nameFilters: extensionNameFilters(
                { isDesktop: () => !useMobile },
                { allConcepts: () => graphIndex?.allConcepts() ?? [], onUpdated: (listener) => graphIndex?.onUpdated(listener) ?? (() => {}) },
            ),
            assets: createExtensionAssets({ store: () => tryGetActiveAssetStore(), view: openLightbox }),
            editor: {
                insertBlock(text, options) {
                    const view = getActiveEditorView();
                    return view ? insertBlock(view, text, options) : false;
                },
                openPanel: (options) => openExtensionPanel(getActiveEditorView(), options),
                // Never a Protected Document's Block: its words would reach an extension.
                blockAtCaret() {
                    const view = getActiveEditorView();
                    return view ? blockAtEditorCaret(view, { inProtected: false }) : null;
                },
                replaceBlock: (place, lines) =>
                    writeInPlaceOrJournal(storeForWrites(), place, lines, { day: todayISO(), concept: place.document, sameConcept: sameConcept(place.document) }),
            },
            journal: {
                async add(text, concept) {
                    const writer = journalWriter(() => storeForWrites(), () => todayISO());
                    await writer.write(text, concept);
                    return writer.day() ?? todayISO();
                },
            },
        };
        // The Task Editor (ADR 0229) draws with the same parts an extension's dialogs do.
        setTaskEditorHost({
            frame: (options) => clientDialogs.frame(options),
            pickDate: (options) => clientDialogs.pickDate(options),
            editors: extensionGraph.embeddedEditors,
            assets: extensionGraph.assets,
            isDraft: extensionGraph.layout.isDraft,
            concepts: extensionGraph.concepts,
            notify: (text, options) => notify(text, options?.action),
            isProtected: (concept) => protectionKindOf(concept) !== "none",
        });
        // Where a fence's widget can be drawn outside its document: a tab, or over the window.
        const openFenceTab = (fence: FenceRef) => controller?.openView({ kind: "fence", target: fenceViewTarget(fence) });
        setFenceHosting({
            openTab: openFenceTab,
            openWindow(fence) {
                const registered = lookupInteractiveFence(fence.info);
                // The projection the editors and the fence tab read, so an unlocked Protected
                // Document is seen as one and its plaintext is never given to an extension.
                const shown = protectedStore ?? store;
                if (registered && shown) openFenceWindow({ ref: fence, fence: registered, store: shown, openTab: () => openFenceTab(fence) });
            },
        });
        void extensionHost.start(extensionGraph);
        // Copy agent instruction (ADR 0114, ADR 0178): the task on the caret's line, or a card's, or
        // a board's lane, on the clipboard with how an agent reaches this graph, to hand to it.
        // Said, since a clipboard shows nothing of its own.
        const detachAgentInstructions = registerAgentInstructionCommands(commandRegistry, contributions, {
            graph: () => graphAddress,
            reach: agentReach,
            writeClipboard: (text) => navigator.clipboard.writeText(text),
            notify: (text) => notify(text),
        });
        // A task's status and priority from its menu, on its editor line and a Tasks View row, as
        // a Kanban card's menu sets them. The published store, the one the Tasks View ticks through.
        const detachTaskStatuses = registerTaskStatusCommands(commandRegistry, contributions, {
            store: () => workspaceService("store") ?? null,
        });
        // Open in task editor, the Tasks View's Create a Task and `/Create a Task` (ADR 0229).
        const detachTaskEditor = registerTaskEditorCommands(commandRegistry, contributions, taskEditorDialog);
        detachTaskCommands = () => {
            detachAgentInstructions();
            detachTaskStatuses();
            detachTaskEditor();
            taskEditorDialog.close();
            setTaskEditorHost(null);
        };
        // [[Bookmark]]s (ADR 0159): Ctrl+Alt+K, the line Context Menu, the Sidebar rows.
        // Paste on the line menu, which replaces the browser's on a right-click in text.
        // With them, the block menu raised on a bullet's dot: fold, copy, paste beside, move and delete a Block.
        const detachLinePaste = registerPasteCommands(commandRegistry, contributions);
        // A Block View (ADR 0209): Open in tab and Copy link to block on the block menu, and the rows
        // on a Block View's own tab.
        const detachBlockMenu = registerBlockCommands(commandRegistry, contributions, {
            blockViews: { open: (link, panelId) => void openBlockView(link, panelId), copyLink: copyBlockLink },
        });
        const detachBlockViewRows = registerBlockViewCommands(commandRegistry, contributions, {
            openDocument: (document, line, panelId, side) => {
                if (!side) return openConceptAtLine(document, line, panelId);
                const opened = openConceptBeside(document, panelId, side, line);
                if (opened) focusActivatedDocument(opened);
            },
            canOpenBeside: (panelId) => controller?.canOpenBeside(panelId) ?? false,
            front: (panelId) => controller?.frontView(panelId),
            copyLink: copyBlockLink,
            openBlock: (link, panelId) => void openBlockView(link, panelId),
        });
        const detachMindMapRows = registerMindMapCommands(commandRegistry, contributions, {
            open: (concept, panelId) => void openViewInPaneOf({ kind: MIND_MAP_KIND, target: canonicalConceptName(concept) }, panelId),
            openDocument: (concept, panelId) => void openViewInPaneOf({ kind: "document", target: concept }, panelId),
            openList: () => void controller?.openView(MIND_MAPS_VIEW),
            isProtected: (concept) => isConceptProtected(concept),
        });
        // A document shows its Mind Map Block as a card, never its records (map-block-card.ts).
        const detachMapBlockCard = registerInteractiveFence(contributions, MAP_FENCE, mindMapBlockFence({ open: (concept) => void openViewInPaneOf({ kind: MIND_MAP_KIND, target: canonicalConceptName(concept) }) }));
        detachPasteCommands = () => {
            detachLinePaste();
            detachBlockMenu();
            detachBlockViewRows();
            detachMindMapRows();
            detachMapBlockCard();
        };
        detachBookmarkCommands = registerBookmarkCommands(commandRegistry, contributions, {
            openDocumentAtLine: (concept, line) => openConceptAtDocumentLine(concept, line),
            revealSidebar: () => {
                sidebars.reveal(RESIDENTS.graph.kind);
            },
            onError: (text) => notify(text),
        });
        // The [[Asset Reference]] Commands and their Context Menu rows (ADR 0054), plus
        // the viewers that decide what "open in a new tab" is offered for (ADR 0055).
        const detachViewers = registerAssetViewers(contributions);
        // A file's row in the Library raises the same menu, with the rows that act on the file itself.
        const detachLibraryRows = registerLibraryFileRows(commandRegistry, contributions);
        // A file's tab: Show in Library, and Delete…, which asks the Library's question (ADR 0227).
        const commands = commandRegistry;
        const detachFileTabRows = registerAssetTabRows(commands, contributions, {
            execute: (command, arg) => commands.execute(command, arg),
            showInLibrary: (ref) => {
                if (controller) openGraphFile(controller, ref, { canOpen: () => false });
            },
        });
        detachAssetViewers = () => {
            detachViewers();
            detachLibraryRows();
            detachFileTabRows();
        };
        detachAssetCommands = registerAssetCommands(
            commandRegistry,
            contributions,
            {
                store: () => assetStore ?? null,
                // The tools a delete from the Library uses: what was kept about a file goes with it, and the mirror follows.
                tools: mirrorAwareAssetTools,
                holdings: assetHoldings,
                keptSentence: () => keptSentence(),
                permanent: deletesPermanently,
                deleted: announceDeleted,
                noteDeleted: (assetId) => serverAssetStore?.noteDeleted(assetId),
                restore: (assetId) => restoreDeletedFile(assetId),
                index: () => graphIndex ?? null,
                // A person's delete reads no Protected Document: each counts as not checked.
                protectedUsage: unreadProtectedUsage(protectedConcepts),
                quickNoteTexts: allQuickNoteTexts,
                download: downloadUrl,
                copyImage: copyImageToClipboard,
                canOpenBeside: (beside) => {
                    const source = beside ?? controller?.frontPanelOf("main") ?? undefined;
                    return source !== undefined && (controller?.canOpenBeside(source) ?? false);
                },
                openAsset: (assetId, ref, line, concept, beside, placement = "click") => {
                    // A link to a page of a PDF. The tab is keyed by the Asset alone.
                    const linkedPage = pageFromReference(ref);
                    if (linkedPage !== null) requestPdfPage(assetId, linkedPage);
                    // A link to a place in an EBook, likewise.
                    const linkedPlace = cfiFromReference(ref);
                    if (linkedPlace !== null) requestEbookPlace(assetId, linkedPlace);
                    // Named by the editor it was used in, so it holds however focus has gone.
                    if (line !== undefined && concept) notePdfOpenedFrom(assetId, { concept, line });
                    // A PDF or an EBook opens in the Pane to the right of what holds the link, which stays in
                    // view (ADR 0155), and so does any file a link in an extension's quote asks to open
                    // beside. One already open comes to the front where it is, unless the person asked for
                    // the Pane to the right. On a phone the Layout opens a tab, as it would anyway.
                    if (controller) placeAssetView(controller, { kind: "asset", target: assetId }, ref, beside, placement);
                },
                viewImage: (image) => void openLightbox([image]),
                canOpen: canOpenAsset,
                canCopyImage: canCopyImageAsset,
                applyToEditor: (command) => {
                    const view = getActiveEditorView();
                    return view
                        ? command({
                              state: view.state,
                              dispatch: (tr) => view.dispatch(tr),
                          })
                        : false;
                },
                activeEditor: () => getActiveEditorView() ?? null,
                documents: () => store ?? null,
                rotateImage: rotateImageBytes,
                onRotated: (message, undo) =>
                    showNotice({
                        id: "image-rotated",
                        tone: "info",
                        text: message,
                        actions: [
                            {
                                id: "image-rotated-undo",
                                label: "Undo",
                                run: async () => {
                                    dismissNotice("image-rotated");
                                    try {
                                        await undo();
                                    } catch (error) {
                                        console.warn("[assets] undoing a rotation failed", error);
                                        showNotice({ id: "image-rotated", tone: "error", text: "The rotation could not be undone. Rotate the picture back instead." });
                                    }
                                },
                            },
                        ],
                    }),
                askDelete: askFileDelete,
                onError: (text) => notify(text),
                onNotice: (text) => notify(text),
            },
        );
        // Tab management (close others / to the right / to the left) on any Pane tab.
        const detachTabRows = registerTabCommands(
            commandRegistry,
            contributions,
            {
                controller: () => controller,
                confirmClose: sidebars.confirmClose,
            },
        );
        // The Sidebars' rows: hide, reorder and move a View, the hidden Views, Keyboard shortcuts,
        // the Primary Sidebar's side, Reset workspace (ADR 0198).
        const detachSidebarRows = registerSidebarCommands(commandRegistry, contributions, {
            binding: sidebars.binding,
            controller: () => controller,
            name: (view) => registry.name(view),
            icon: (view) => registry.icon(view),
            confirmHide: sidebars.confirmHide,
        });
        // Copy link to page and Go to address…: the toolbar's field where it shows the address,
        // and a dialog everywhere else.
        const detachPageAddressRows = registerPageAddressCommands(commandRegistry, contributions, { copyLink: copyPageLink, goToAddress });
        // Back and Forward: the Command Menu's rows, the keys, and the toolbar's buttons in a
        // window that has none of its own.
        const detachHistoryStepRows = registerHistoryStepCommands(commandRegistry, contributions);
        detachTabCommands = () => {
            detachTabRows();
            detachSidebarRows();
            detachPageAddressRows();
            detachHistoryStepRows();
        };
        // The built-in Augmentation renderers (mermaid, math) — ADR 0022.
        // And the App Block: an `app` fence runs in a sandboxed frame (ADR 0219).
        const detachRendered = registerAugmentationRenderers(contributions);
        const detachAppBlock = registerAppBlock(contributions);
        detachRenderers = () => {
            detachRendered();
            detachAppBlock();
        };
        // The one list: the same rows the Keyboard Shortcuts card shows (keyboard-shortcuts.ts),
        // live, so a chord an extension adds as it starts works at once.
        detachKeybindings = attachKeybindings(commandRegistry, keybindingTable.bindings);

        // The graph opened successfully: remember it so a root visit resumes here.
        setLastGraphId(graphId);

        layoutStore = createLocalLayoutStore();

        // Navigation History (ADR 0023): Reading Positions per graph (localStorage),
        // per-Visit snapshots per tab (sessionStorage), and the Visit engine over
        // both. The engine reads the controller lazily — presenter swaps recreate it.
        readingPositions = createReadingPositions(graphId);
        formerNames = createFormerNames(graphId);
        // The Tasks View's filter: per-device, per-graph, and deliberately NOT in the Layout
        // model — a per-View state slot there would bump LAYOUT_VERSION and discard everyone's
        // saved pane arrangement to persist a filter.
        taskFilter = createTaskFilterStore(graphId);
        // The Backlinks View's highlight toggle and pin, kept out of the Layout for the same reason.
        backlinksPreferences = createBacklinksPreferencesStore(graphId);
        const snapshots = createVisitSnapshots();
        navEngine = createHistoryEngine({
            graph: graphAddress,
            controller: () => controller,
            // Preserve the query string (?autosaveMs=… in dev/e2e —
            // documentUrl builds a bare path and pushState resolves against the
            // current URL, so the search would otherwise be silently dropped) -
            // all but the Settings param: a Visit is a View becoming active, and
            // Settings is never open on the entry a fresh Visit makes (ADR 0023,
            // 2026-09-20). That drop is what closes the modal when the Publish tab
            // sends someone to a theme or a page, and what lets Back find it again.
            // Every entry says which graph it is in: the address of a folder graph may be two
            // graphs' (chosen-graph.ts), and Back from the other one has to find this one.
            // A Visit made while a Dismissable Overlay's entry is in front (a page chosen in a phone's
            // drawer, which closes after the page opens) takes that entry's place, so Back from the
            // page goes to the page before it rather than to the overlay (overlay-history.ts).
            pushUrl: (url, state) =>
                void writeOwnHistory(() =>
                    goto(withSearch(url, withoutSettingsTab(page.url.search)), {
                        shallow: true,
                        replace: visitReplacesFront(page.state.etherpkOverlay),
                        state: { etherpkVisit: state, ...chosenGraphState({ id: graphId }) },
                    }),
                ),
            // Replacing the entry in front keeps it an overlay's entry when it is one.
            replaceUrl: (url, state) =>
                void writeOwnHistory(() =>
                    goto(withSearch(url, withoutSettingsTab(page.url.search)), {
                        shallow: true,
                        replace: true,
                        state: { etherpkVisit: state, ...chosenGraphState({ id: graphId }), ...overlayMarker() },
                    }),
                ),
            // The last page closed. Unlike a Visit this keeps Settings: a page can close under an
            // open modal (a delete from elsewhere, Lock now), and the modal stays where it was.
            // `location`, not `page.url`, which shallow writes never update.
            replaceUrlWithoutVisit: (url) =>
                void writeOwnHistory(() => {
                    const state = { ...page.state };
                    delete state.etherpkVisit;
                    return goto(url + location.search, { shallow: true, replace: true, state });
                }),
            capture: capturePosition,
            restore: (key, position) => void restorePosition(key, position),
            readingPosition: (key) => readingPositions?.get(key) ?? null,
            saveSnapshot: (id, position) => snapshots.save(id, position),
            loadSnapshot: (id) => snapshots.load(id),
            // A history entry or an address under a page's [[Former Name]] reaches the page under
            // its name now, while no document answers to the old name (former-names.ts).
            formerName: formerNameOf,
            followedFormerName: (from, to) => notify(formerNameMessage(from.target, to.target), undefined, "info"),
        });

        // ── Protection (ADR 0057-0059) ──────────────────────────────────────────────────────
        // The record lives with the user, not with the graph's shared content: in `etherpk/` on a
        // Filesystem Backend (no account, no other member) and in the personal account vault on a
        // Server Backend. A synced graph reached with no account at all — a bare relay, the test
        // harness — keeps a device-local record instead: the passphrase-wrapped key, exactly what a
        // graph folder holds, so nothing ADR 0057 protects is given up; only portability is, as on
        // a Filesystem Backend. An in-memory store here lost the passphrase on every reload.
        const protectionOrigin = graphServerOrigin;
        const serverProtectionApi = useServer && protectionOrigin ? createSyncApiFor(protectionOrigin) : null;
        // The record is read from this device's copy of the vault when the server cannot be
        // reached (ADR 0141), so a protected document unlocks with its passphrase offline.
        const protectionApi =
            serverProtectionApi && protectionOrigin ? fallingBackToVaultCopy(serverProtectionApi, protectionOrigin) : null;
        const protectionRecords = !useServer
            ? fsAdapter
                ? filesystemProtectionStore(fsAdapter)
                : inMemoryProtectionStore()
            : protectionApi
              ? vaultProtectionStore(
                    graphId,
                    vaultProtectionAccess(protectionApi, async () =>
                        requireVaultWrapKey(protectionOrigin!),
                    ),
                )
              : localProtectionStore(graphId);

        const protectionSession = new ProtectionSession({
            store: protectionRecords,
            // The window coming back leaves a graph masked that moving between documents masked.
            mayShow: () => !maskedByMoving,
            // The forced commit of ADR 0058, run before the key is discarded. It cannot fail for
            // want of a key: the machine emits it while the key is still held.
            commit: async () => {
                await protectedStore?.commitAll();
            },
            onChange: () => {
                // A lock transition is not a document change, so the editor needs telling twice:
                // the projections must drop, hide, or re-open, and the fence widgets must redraw.
                // Masked is its own branch (ADR 0058): the bodies are kept but the cards go up,
                // synchronously, before anything else can paint.
                const status = protectionSession.status;
                if (status === "locked") maskedByMoving = false;
                if (status === "locked") {
                    // The relock swaps ciphertext into every protected editor (their coordinators
                    // sweep the plaintext results as it does); only then may the render caches
                    // go, because the clear re-renders whatever the live editors still show.
                    // finally, not then: relockAll rejects on the first failing
                    // relock and the clear must still run.
                    void (protectedStore?.relockAll() ?? Promise.resolve()).finally(() =>
                        clearAugmentationRenderCaches(),
                    );
                } else if (status === "masked") {
                    protectedStore?.maskAll();
                } else {
                    protectedStore?.unmaskAll();
                    void protectedStore?.unlockAll();
                }
                notifyProtectionChanged();
            },
        });
        protection = protectionSession;
        protectionRecordStore = protectionRecords;
        void refreshProtectionRecord();

        protectedStore = createProtectedDocumentStore(s, {
            encrypt: (plaintext: string, editedAt?: number) =>
                protectionSession.service.encrypt(plaintext, editedAt),
            onTextReplaced: (target, replaced) => tellOfReplacedText(target, replaced),
            decryptEnvelope: (armoured: string) =>
                protectionSession.service.decryptArmoured(armoured),
            onError: (error) =>
                notify(`Could not save protected content: ${error.message}`),
            onOpened: (target) => {
                repaintTabPadlocks();
                // Opening a protected document is coming to it (ADR 0058's navigate-away, in
                // reverse); the check inside keeps a hidden tab's preloads from counting.
                if (protectedStore?.protectionKindFor(target) === "document")
                    maybeShown();
            },
            // Its editor was bound to the CRDT before its text seeded, and can never show a
            // projection. Same remount a local protection change gets.
            onCollabBoundProtected: (target) =>
                announceProtectionChanged(target),
        });
        attempt.own(() => {
            protectionSession.dispose();
            protectedStore?.dispose();
        });
        // The augmentation reads this accessor rather than a facet, so it is what makes a locked
        // fence render as "Unlock" instead of the safe default of an unexplained lock card.
        setActiveProtectionStatus(buildProtectionStatus(protectionSession));
        // Deliberately NOT awaited, for the same reason as the passkey lookup below: reading the
        // record is a vault fetch on a Server Backend, and putting a network round trip in front of
        // the index open delayed the whole warm-open sequence. `start()` arms the lock lifecycle
        // synchronously before it gets there, and until the record lands the graph reads as locked
        // — which is what it is. Never fatal: a graph whose record cannot be read must still open.
        void protectionSession
            .start()
            .then(() => notifyProtectionChanged())
            .catch(() => notifyProtectionChanged());
        // Deliberately NOT awaited, and not on the critical path: this opens a fresh IndexedDB
        // database, and blocking a graph open on it pushed a large-graph multi-tab timing budget
        // over its limit. Nothing needs the answer at open — the unlock dialog re-reads it, and
        // the settings tab only shows a row. Never fatal either: a browser with no usable
        // IndexedDB must still open the graph and unlock with a passphrase.
        void boundPasskey(graphId, protectionSession.fingerprint)
            .then((wrap) => (protectionPasskeyBound = wrap !== null))
            .catch(() => (protectionPasskeyBound = false));

        detachProtectionCommands = registerProtectionCommands(
            commandRegistry,
            contributions,
            {
                isConfigured: () => protectionSession.isConfigured,
                isUnlocked: () => protectionSession.isUnlocked,
                isProtected: (concept) => isConceptProtected(concept),
                lockNow,
                promptUnlock: () => void openUnlockProtection(null),
                // A Mind Map is never a Protected Document (ADR 0238): the map is drawn from the page's text, which protection seals.
                promptProtect: (concept) =>
                    isMindMapPage(canonicalConceptName(concept))
                        ? notify(`${concept} is a mind map, and a mind map cannot be a protected document. To protect the page, open its map and choose Remove as mind map from More first.`)
                        : void startProtect(concept),
                promptUnprotect: (concept) => void startUnprotect(concept),
                activeConcept: () => getActiveDocument(),
                // Only pages can be protected — a journal entry's body is its identity by date.
                isProtectable: (concept) => !isJournalConcept(concept),
                onError: (text) => notify(text),
            },
        );

        detachFrontmatterCommands = registerFrontmatterCommands(commandRegistry, contributions, {
            canAddFrontmatter: (concept) => canAddFrontmatterTo(concept, protectionSession.isUnlocked),
            promptAddFrontmatter: (concept) => void startAddFrontmatter(concept),
            activeConcept: () => getActiveDocument(),
            onError: (text) => notify(text),
        });

        // Reconciliation is a Filesystem-only concern (external edits under a dirty buffer).
        // A CRDT backend merges instead of conflicting, so reconcile() is a no-op — skip it.
        if (!useServer) {
            detachReconcile = attachReconciliation(
                s as FilesystemDocumentStore,
                { watch: folderWatch(openFolder) },
            );
            attempt.own(openGit(gitFolder, s as FilesystemDocumentStore));
        }
        attempt.checkpoint();
        workspaceGeneration = publishWorkspaceServices({
            graphId,
            health,
            // The PROJECTION, not the raw store: every editor surface must see a Protected
            // Document's plaintext while the key is held (ADR 0059). The index is given the raw
            // `s` above and keeps seeing ciphertext, which is what keeps protected content out of
            // a file that is plaintext at rest in OPFS.
            store: protectedStore ?? s,
            assets: assetStore,
            versions: versionHistoryService(),
            pdf: createPdfService(),
            ebook: createEbookService(),
            libraryFiles: createLibraryFilesService(),
            libraryStorage: libraryStorageService(),
            askFileDelete,
            thumbnails: createThumbnailsService(),
            index: graphIndex,
            settings: isServerStore
                ? sanitizeGraphSettings(serverGraph?.getMeta().settings ?? {})
                : currentFsSettings,
            events: bus,
            commands: commandRegistry,
            contributions,
            keybindings: keybindingTable,
            readingPositions,
            viewFavourites,
            // Getters over the session's runes, so a template reading them re-renders on a lock
            // transition. Actions only: no key, no record, nothing to leak.
            protection: {
                get isConfigured() {
                    return protectionSession.isConfigured;
                },
                get status() {
                    return protectionSession.status;
                },
                lockNow,
                requestUnlock: () => void openUnlockProtection(null),
                record: () => protectionRecordState(protectionSession),
                readAgain: async () => {
                    await protectionSession.refresh();
                    notifyProtectionChanged();
                },
                idleLockMs: () => readLockSettings().idleLockMs,
                openSettings: () => openGraphSettings("protection"),
            },
            recents,
            taskFilter,
            backlinksPreferences,
            backend: isServerStore ? "server" : "filesystem",
            // The Sync Server a request for this graph goes to: its own for a synced graph, the
            // device's main connection for a graph kept on this device. Read at each request, as
            // the graph's connection can change while it is open.
            syncServer: () => {
                const connection = graphServerOrigin ? syncConnectionFor(graphServerOrigin) : primarySyncConnection();
                return connection ? { origin: connection.origin, api: syncApiFor(connection) } : null;
            },
            publishing: {
                readSource: () => readGraphForPublishing(),
                environment: () => publishEnvironment(),
            },
            frontmatter: {
                backend: isServerStore ? "server" : "filesystem",
                identityOf,
                proposalFor: (target, blockText) => {
                    const registry = identityOf(target);
                    if (!registry) return [];
                    return proposeFrontmatter({
                        text: blockText,
                        registry,
                        backend: isServerStore ? "server" : "filesystem",
                        fileStem: registry.fileStem,
                    });
                },
                episodeEnded: (target, end) =>
                    void frontmatterController.episodeEnded(target, end),
                restore: (target) => frontmatterController.restore(target),
            },
            wikilinkRename: {
                edited: (target, edits) =>
                    void linkRenameController.edited(target, edits),
            },
            findReplace: {
                replace: (request) => replaceWithRenames(request),
            },
            // A View that learns its name late (an asset tab on a synced graph) retitles through
            // this rather than holding the renderer, which a presenter swap replaces. Published
            // here, not via setWorkspaceService: that setter writes to whatever generation is
            // current, and this publish replaces it wholesale - which is exactly how the first
            // attempt at this vanished before any View could call it.
            retitleView: (panelId, title) =>
                renderer?.setTitle?.(panelId, title),
            readdressView: (panelId) => navEngine?.readdress(panelId),
        });
        return true;
    }

    /**
     * The first mount's share of the activation policy below. The Layout is assembled with
     * activation focus suppressed, so the document in front (today's entry, on a new graph) opened
     * with the caret nowhere, where ADR 0023 has a loaded document focused. On a desktop the policy
     * always takes the caret, so it is applied once here; a phone opens on its drawer and keeps the
     * keyboard down, rechecked each frame in case the presenter swaps meanwhile. It waits a few
     * frames for the View to register, then hands over to the View's own retries, and stands down
     * the moment anything else has focus, so it never takes focus from the user or a dialog.
     */
    function focusInitialDocument(): void {
        let frames = 0;
        const attempt = () => {
            if (useMobile) return;
            const focused = document.activeElement;
            if (focused && focused !== document.body) return;
            const active = controller?.activeView();
            if (!active || active.region !== "main" || active.view.kind !== "document") return;
            if (focusEditor(active.panelId)) return;
            if (++frames < 60) requestAnimationFrame(attempt);
        };
        requestAnimationFrame(attempt);
    }

    /**
     * A document View became the active one — however it happened, on whichever presenter.
     *
     * The focus policy lives here, once, because the workspace is the only party that knows
     * both things it depends on: whether the Layout is still assembling, and which presenter
     * is live. The View itself owns the other half of the question — whether it has anything
     * in it to read — because only it can see past [[Frontmatter]] and a [[Draft]] to the body
     * (`PositionAdapter.focusIfEmpty`).
     *
     * Desktop puts the caret in whatever document you activate: that is the VS Code feel ADR
     * 0023 is after, and a keyboard is already on the desk. Mobile takes it only when the
     * document is EMPTY, because there focus means the soft keyboard rising over half the
     * screen — right when there is nothing to write is the one time that is what you wanted,
     * and tapping a wikilink to READ a page is every other time.
     *
     * Deferred a frame for both: dockview focuses the group element AFTER this event and would
     * steal focus straight back, and the mobile presenter has not yet mounted the View (it
     * renders on the effect flush), so its adapter is not registered until after this returns.
     * Re-checked inside that frame, so a fast second activation wins rather than both firing.
     * Not taken from a dialog that opened in that frame (Search on Alt+F straight after a click):
     * the person is typing into it, and the caret would put their keys in the document behind.
     */
    function focusActivatedDocument(panelId: string): void {
        if (suppressNav) return;
        requestAnimationFrame(() => {
            const active = controller?.activeView();
            if (active?.panelId !== panelId || active.view.kind !== "document")
                return;
            if (document.activeElement?.closest('[aria-modal="true"], dialog[open]')) return;
            if (useMobile) focusEditorIfEmpty(panelId);
            else focusEditor(panelId);
        });
    }

    /**
     * Go to a journal day by its date, as Today, Alt+J and the Journal Calendar do (ADR 0154): the
     * day's tab comes to the front at the top of the day, open or not, instead of at its remembered
     * [[Reading Position]].
     *
     * The focus policy runs here as well as on activation, because a tab already in front is not
     * activated again on a desktop, and the reader asked for the day.
     */
    function openJournalDay(day: string): void {
        if (!controller) return;
        const { panelId } = controller.openView(conceptView(day));
        revealTop(day);
        focusActivatedDocument(panelId);
    }

    /**
     * A graph created empty on this device gets its Welcome page on its first open (ADR 0183):
     * written through the open store, so a synced graph's copy is encrypted and synced like any
     * page, and made a Favourite. `seedWelcomePage` does nothing for every other open. Not
     * cancellable part-way, since the claim is already given up when the write starts. A failure
     * leaves the graph without the page and never fails the open.
     */
    async function writeWelcomePage(): Promise<boolean> {
        const open = store;
        if (!open) return false;
        try {
            return await seedWelcomePage({
                graphId,
                // This Client's own demo, so a self-hosted Client does not link to another's. A Native
                // App's own address leads nowhere outside it (web-address.ts).
                demoUrl: webClientAddress("/demo"),
                claims: browserWelcomeClaims(),
                documentCount: () => open.listDocuments().length,
                createPage: (title, body) => open.createPage(title, body),
                addFavourite,
            });
        } catch (error) {
            console.warn("[welcome] could not write the Welcome page", error);
            return false;
        }
    }

    /** The Layout of the open that wrote the Welcome page; nothing for any other open. */
    function welcomeLayout(written: boolean): LayoutModel | undefined {
        return written ? welcomeFirstLayout(freshLayout(), { phone: useMobile }).model : undefined;
    }

    /**
     * Create the renderer for the current viewport (dockview or mobile) and a
     * controller over it, then restore state. Pass a `model` to carry live state
     * across a presenter swap; omit it on first mount to load from the store.
     */
    async function mountPresenter(
        attempt: GraphOpenAttempt,
        model?: LayoutModel,
    ) {
        const saved = model ? null : await attempt.wait(layoutStore!.load(graphId));
        const initial = model ? { version: LAYOUT_VERSION, model } : (saved ?? freshLayout());

        if (useMobile) {
            const { createMobileRenderer } = await attempt.wait(
                import("#lib/layout/renderers/mobile-renderer.svelte.js"),
            );
            mobileRenderer = createMobileRenderer(registry, {
                onActiveViewChange: (panelId) => {
                    noteMainViewActivated(viewForActivatedPanel(panelId));
                    focusActivatedDocument(panelId);
                },
            });
            renderer = mobileRenderer;
        } else {
            const { createDockviewRenderer } = await attempt.wait(
                import("#lib/layout/renderers/dockview-adapter.js"),
            );
            mobileRenderer = undefined;
            await waitForSize(container!, attempt);
            renderer = createDockviewRenderer({
                container: container!,
                registry,
                // Persist drags and resizes, and take the order a Sidebar tab was dragged to.
                onGeometryChange: () => {
                    scheduleSave();
                    sidebars.binding.noteLayoutChanged();
                },
                markFor: (panelId) => tabMarkFor(panelId),
                favouriteFor: (panelId) => tabIsFavourite(panelId),
                // The pin on a pinned tab. The controller owns the flag and is created just
                // below; the renderer asks lazily, on each repaint, so the order is fine.
                pinnedFor: (panelId) =>
                    controller?.isViewPinned(panelId) ?? false,
                // Follow the active editor tab so the Backlinks View tracks whichever
                // document is active, however it was activated (tab click, navigation).
                onActiveViewChange: (view) => {
                    if (view) noteMainViewActivated(view);
                    else noteFileInFront(null);
                    // A raw tab click activates a panel without passing through the
                    // controller; mirror it into the model so persistence and the
                    // Visit engine (via onChange) see the real active View.
                    if (view) controller?.notePanelActivated(viewKey(view));
                    // Then the shared focus policy — the same call the mobile renderer makes.
                    if (view) focusActivatedDocument(viewKey(view));
                },
                // Keep the model in sync when dockview removes a tab on its own, so reopening
                // it from the tree works (and a reload won't re-open it).
                onViewClosed: (panelId) =>
                    controller?.forgetClosedView(panelId),
                // A tab's × closes through the controller, which decides the tab that comes
                // forward (ADR 0150), as every other close does.
                onCloseRequested: (panelId) => sidebars.closeTab(panelId, () => controller?.closePanel(panelId)),
                // A tab dragged to another group: the group it left brings forward the model's
                // choice, not dockview's (ADR 0150).
                onViewMoved: () => controller?.noteRendererChanged(),
                // The Primary Sidebar's close button collapses it. The button goes with the
                // Sidebar, so the keyboard moves to the Activity Bar's icon that brings it back.
                onSidebarCloseRequested: () => {
                    sidebars.closePrimary();
                    document.querySelector<HTMLElement>('[data-testid="activity-bar"] [role="tab"][tabindex="0"]')?.focus();
                },
            });
        }
        controller = createLayoutController({
            renderer,
            registry,
            onViewOpened: (view) => workspaceUsage.viewOpened(view),
            // The person's tab limit: a tab that opens over it closes the tabs used longest ago.
            tabLimit: () => tabLimitOf(personSettings()),
            // A Sidebar View opens in the Sidebar the person keeps it in (ADR 0199).
            regionFor: (kind) => sidebars.binding.regionForKind(kind),
            onChange: () => {
                scheduleSave(); // persist open / close / focus / collapse
                // A Sidebar tab closed, or a View brought back by its Command, changes the arrangement.
                sidebars.binding.noteLayoutChanged();
                if (!suppressNav) navEngine?.sync();
            },
        });
        // Set the accessors BEFORE restore(), because restore() mounts the Views and
        // they read the active store / controller in their onMount.
        if (workspaceGeneration !== undefined) {
            updateWorkspaceServices(workspaceGeneration, {
                layout: controller,
            });
        }
        // Suppress saves while restore() assembles the layout (it emits transitional
        // geometry events); persist the baseline once, then re-enable.
        suppressSave = true;
        suppressNav = true;
        controller.restore(initial);
        // A Layout saved by an app that had an extension this one leaves out still holds its tabs.
        closeViewsOfLeftOut(controller, builtInCatalogue.leftOut ?? []);
        // A restored Layout brings the title its tab was saved with, and one saved before the
        // toolbar named the graph says "Explorer: " and the graph's name. The View's name is the truth.
        renderer?.setTitleForKind?.("document-tree", EXPLORER_NAME);
        retitleExtensionTabs(extensionHost.views());
        followRenamesObserved();
        // Quick notes is a dialog now (ADR 0230). A Layout saved while it was a View still holds its
        // tab, and no View of that kind is registered any more, so the tab is closed here, inside the
        // save suppression and before the baseline save below writes the Layout without it.
        if (controller.isOpen(RETIRED_QUICK_NOTES_VIEW)) controller.closeView(RETIRED_QUICK_NOTES_VIEW);
        // The Sidebars' Views are the person's arrangement of them (ADR 0199), not what the Layout
        // was saved with: each is opened, moved, reordered or closed to match, here and from now
        // on. A Layout saved before a View existed, or under another arrangement, is put right.
        sidebars.attach(controller);
        saveLayout();
        requestAnimationFrame(() => {
            if (attempt.isCurrent()) suppressSave = false;
        });
        // Navigation, on the first mount only: a presenter swap carries live state and keeps its
        // current Visit.
        if (seeded) suppressNav = false;
        else openWhatTheAddressNames(controller, saved !== null);
    }

    /**
     * A Document URL on a fresh load means "restore the layout, then ensure that document is open
     * and focused" (ADR 0023). A bare URL means "restore the layout, then today's journal", and
     * `seed()` puts its address there. `restored` says a saved Layout was there to restore: a fresh
     * one has today in front already, on a phone behind the drawer it opens with, and a graph just
     * created leads with its Welcome page.
     */
    function openWhatTheAddressNames(layout: LayoutController, restored: boolean): void {
        const view = viewTheAddressReaches();
        const reference = view?.kind === "document" ? parseTaskReference(location.href) : null;
        if (view) layout.openView(view);
        else if (restored) openOnToday(layout);
        if (reference) void revealReferencedTask(reference);
        suppressNav = false;
        navEngine?.seed();
        adoptSettingsFromUrl();
        seeded = true;
        // Settings asked for while the Layout was mounting opens now, on an entry after the
        // seeded one, and takes focus in place of the document.
        const asked = settingsAskedBeforeSeed;
        settingsAskedBeforeSeed = null;
        if (asked) openGraphSettings(asked.tab, asked.options);
        else focusInitialDocument();
        runLaunchFromUrl();
        openSharedQuickNotes();
        // Held Quick Notes go into the journal on the first open that can reach it (ADR 0230).
        void drainQuickNotes();
        // Saves are still held back, and what a bare address just did to the Layout (today, the
        // View a share showed) is where the next open starts.
        if (!view) saveLayout();
    }

    /**
     * The graph was opened by its own address: today's journal comes to the front at its top, as
     * the Journal Calendar opens a day (ADR 0154), and the tabs of earlier days nothing was
     * written for go. The demo keeps the Layout it was left with, since its journal entry is its
     * tour, written for the day it was first opened. Nothing is focused here: the open places the
     * keyboard once, at its end.
     */
    function openOnToday(layout: LayoutController): void {
        if (isDemoGraph(graphId)) return;
        const open = store;
        const today = todayISO();
        layout.openView(conceptView(today));
        revealTop(today);
        // A phone's drawer, left open, would be over it.
        if (useMobile) for (const side of ["left", "right"] as const) layout.toggleSidebar(side, false);
        // A synced graph whose documents have not arrived yet cannot say which days have an entry.
        if (!open || open.listDocuments().length === 0) return;
        const hasEntry = (day: string) => draftConceptNowExists(open, graphIndex, day);
        for (const panelId of staleJournalDrafts(layout.regionViews("main").views, { today, hasEntry })) layout.closePanel(panelId);
    }

    /**
     * An app icon shortcut that is an action rather than a document (`?launch=search`, from the
     * root resolver): run it once the graph is open, and take it off the address so a reload or a
     * shared address does not run it again.
     */
    function runLaunchFromUrl() {
        if (!new URLSearchParams(location.search).has(WORKSPACE_LAUNCH_PARAM)) return;
        const launch = workspaceLaunchFrom(location.search);
        const at = launch === "note" ? noteAtFrom(location.search) : null;
        void writeOwnHistory(() =>
            goto(location.pathname + withoutParams(location.search, [WORKSPACE_LAUNCH_PARAM, NOTE_AT_PARAM]) + location.hash, {
                shallow: true,
                replace: true,
                state: page.state,
            }),
        );
        if (launch === "search") void commandRegistry?.execute("search.open");
        else if (launch === "quick-note") void commandRegistry?.execute(QUICK_NOTES_OPEN);
        else if (launch === "note" && at) revealNoteAt(at);
    }

    /**
     * The [[View]] the current URL names, or null for a bare workspace URL. The inverse of
     * `viewUrl` - one place that reads the route params, so both the deep-link path and the
     * popstate path agree about what an address means.
     */
    /**
     * The View the address names, or under a page's [[Former Name]] (a reload on a history entry
     * made before the rename, a bookmark) the renamed page, saying so. `seed()` then writes its
     * name into the address.
     */
    function viewTheAddressReaches(): ViewRef | null {
        const addressed = viewFromParams();
        const renamed = addressed ? formerNameOf(addressed) : null;
        if (!addressed || !renamed) return addressed;
        notify(formerNameMessage(addressed.target, renamed.target), undefined, "info");
        return renamed;
    }

    /**
     * The document a history entry or an address naming `view` reaches when `view` is under one of
     * this graph's [[Former Name]]s, or null when it opens as it is: while a document answers to the
     * old name, by its title or an alias, that document is the one it opens (former-names.ts).
     */
    function formerNameOf(view: ViewRef): ViewRef | null {
        if (view.kind !== "document") return null;
        const renamed = formerNames?.follow(view.target, (name) => documentNamed(name) ?? (documentExists(name) ? name : null));
        return renamed ? { kind: "document", target: renamed } : null;
    }

    /** A View its address names by one key: a [[Mind Map]]'s page (ADR 0238), an [[Asset]]'s id, a [[Theme]]'s id. */
    /** Open a file's tab where `placement` and the file say (`placeAssetToTheRight`): in the Pane to the right of `beside`, or of the View in front, or as a tab. */
    function placeAssetView(layout: LayoutController, view: ViewRef, ref: string, beside: string | undefined, placement: AssetPlacement): void {
        const source = beside ?? layout.frontPanelOf("main") ?? undefined;
        const toTheRight = placeAssetToTheRight(placement, { reader: isReaderFile(ref), open: layout.isOpen(view), asked: beside !== undefined });
        if (toTheRight && source !== undefined && source !== viewKey(view)) layout.openViewToTheRight(view, source);
        else layout.openView(view);
    }

    function keyedViewFromParams(): ViewRef | null {
        // A Mind Map's page is resolved as a document's is.
        const map = page.params.map;
        if (map) return { kind: MIND_MAP_KIND, target: canonicalConceptName(map) };
        const assetId = page.params.assetId;
        if (assetId) return { kind: "asset", target: assetId };
        const themeId = page.params.themeId;
        if (themeId) return { kind: "theme", target: themeId };
        return null;
    }

    /** The View of a route that lists what the graph holds: the Mind Maps View or the Library, or null for any other route. */
    const listViewOfRoute = (): ViewRef | null => mindMapsViewOfRoute(page.route.id, page.params.tab) ?? libraryViewOfRoute(page.route.id, page.params.tab);

    function viewFromParams(): ViewRef | null {
        const concept = page.params.concept;
        // By the name the index resolves it to, as a wikilink opens it: an alias (a bookmark, a
        // renamed page's old name) opens the page it names, under that page's own name.
        // A Block's address (ADR 0209): the document's, with the Block in its fragment. Read from
        // the location, which a shallow write keeps current and `page.url` does not.
        if (concept) return blockViewAt(location.href, canonicalConceptName) ?? { kind: "document", target: canonicalConceptName(concept) };
        const keyed = keyedViewFromParams();
        if (keyed) return keyed;
        // The Mind Maps View, at its own address or the one the Library's Mind maps tab had. Then the
        // Library, on the tab its address names: an address that names none opens Documents.
        const listed = listViewOfRoute();
        if (listed) return listed;
        // An address an extension declares (ADR 0121): the address book says which View it names,
        // and a concept in it is resolved like a document's.
        const address = page.params.address;
        if (address) {
            const rest = page.params.target ?? "";
            const view = extensionHost.addresses.view(address, rest);
            // An Extension Directory extension's page, the extension not on this device: a tab says so.
            if (!view) return extensionHost.addresses.missing(address, rest) ? { kind: EXTENSION_ADDRESS_KIND, target: rest } : null;
            return extensionHost.addresses.takesConcept(view.kind) ? { ...view, target: canonicalConceptName(view.target) } : view;
        }
        return null;
    }

    /**
     * A real navigation carrying `?settings=<tab>` - a deep link, a reload, a post-reload Back -
     * has no state of ours yet, so the tab is read off the URL once and written into the entry's
     * state, which is what the modal follows from then on. Not pushed by this workspace, so
     * closing it strips the address in place rather than going back to wherever the browser
     * came from. A value that is not a tab is dropped from the address rather than left to
     * mislead. Nothing is touched when the address names no Settings at all.
     */
    function adoptSettingsFromUrl() {
        if (!page.url.searchParams.has(SETTINGS_PARAM)) return;
        const tab = settingsTabFromUrl(page.url);
        // `location`, not `page.url`: seed() may just have replaced the address, which
        // `page.url` does not reflect (shallow writes never update it).
        void writeOwnHistory(() => {
            const search = tab
                ? withSettingsTab(location.search, tab)
                : withoutSettingsTab(location.search);
            const state = { ...page.state };
            if (tab) state.etherpkSettings = { tab, pushed: false };
            else delete state.etherpkSettings;
            return goto(location.pathname + search, { shallow: true, replace: true, state });
        });
    }

    /** Swap presenters when the viewport crosses the breakpoint, carrying state. */
    async function switchPresenter(mobile: boolean) {
        const attempt = openAttempt;
        if (!attempt) return;
        try {
            await session.transitionPresenter(async () => {
                attempt.checkpoint();
                if (mobile === useMobile || phase !== "ready") return;
                const snapshot = controller?.serialize().model;
                sidebars.detach();
                renderer?.destroy?.();
                controller = undefined;
                renderer = undefined;
                mobileRenderer = undefined;
                useMobile = mobile;
                await attempt.wait(tick());
                await mountPresenter(attempt, snapshot);
            });
        } catch (error) {
            if (!(error instanceof GraphSessionCancelledError)) throw error;
        }
    }

    async function build() {
        const attempt = session.beginOpen();
        openAttempt = attempt;
        shareWaiting = peekPendingShare()?.graphId === graphId;
        shareLanded = false;
        shareOpensQuickNotes = false;
        // A Settings request held by an open that failed is not carried into this one.
        settingsAskedBeforeSeed = null;
        try {
            if (!(await openGraph(attempt))) {
                attempt.discard();
                return;
            }
            const welcomeWritten = await writeWelcomePage();
            attempt.checkpoint();
            useMobile = prefersMobileLayout();
            // Access can end while the graph is still opening (a deleted graph's cached copy
            // refused a token): the notice stands, the workspace behind it stays hidden.
            if (!accessLoss) phase = "ready";
            await attempt.wait(tick());
            // A graph whose Welcome page was just written opens on it, with today's journal the
            // tab to its right (ADR 0183). Every other open loads the Layout it was left with.
            const firstLayout = welcomeLayout(welcomeWritten);
            await session.transitionPresenter(() => mountPresenter(attempt, firstLayout));
            // Svelte has now mounted the requested DocumentView. Keep the temporary claim
            // until cache hydration has at least issued the foreground request; IndexedDB can
            // otherwise finish after a quick index/presenter path and observe no retain at all.
            await attempt.wait(tick());
            if (preloadedDocumentReady)
                await attempt.wait(preloadedDocumentReady);
            releasePreloadedDocument?.();
            releasePreloadedDocument = undefined;
            preloadedDocumentReady = undefined;
            attempt.checkpoint();
            attempt.commit();
            stopWatch = watchMobileLayout(
                (mobile) => void switchPresenter(mobile),
            );
        } catch (error) {
            sidebars.detach();
                renderer?.destroy?.();
            renderer = undefined;
            controller = undefined;
            mobileRenderer = undefined;
            releasePreloadedDocument?.();
            releasePreloadedDocument = undefined;
            preloadedDocumentReady = undefined;
            if (workspaceGeneration !== undefined) {
                clearWorkspaceServices(workspaceGeneration);
                workspaceGeneration = undefined;
            }
            attempt.discard();
            throw error;
        }
    }

    /**
     * The [[Share Target]]'s hand-off (ADR 0087, amended 2026-09-21; ADR 0230): the Quick Note page
     * chose this graph and stashed the note; it is held the moment the graph's quick notes are wired
     * - the root doc hydrated from the cache on a Server Backend, the notes file read on a Filesystem
     * Backend - before the relay wait, the index and the presenter, so nothing is lost if the open
     * stalls. Once the graph is open the note goes into the journal of the day it was shared, and the
     * Quick Note dialog says where (`openSharedQuickNotes`). Taken before the add, so a reload cannot
     * add it twice; a refused write puts the text in the box, and the notice says why.
     *
     * A share with files (ADR 0186) waits for the graph's asset store, which is built a little later
     * in the open than the notes are wired: the early call leaves it stashed and the call after the
     * store exists lands it. Its files are stored first and their references written after the text.
     */
    async function landPendingShare(): Promise<void> {
        const waiting = peekPendingShare();
        if (waiting?.graphId === graphId && waiting.filesId && !assetStore) return;
        const share = takePendingShare(graphId);
        shareWaiting = false;
        if (!share) return;
        try {
            const text = share.filesId ? await shareTextWithStoredFiles(share, share.filesId) : share.text;
            sharedNote = await addQuickNote(text, { createdAt: share.createdAt, under: share.under, device: quickNoteDevice });
            shareLanded = true;
        } catch (err) {
            notify(keepShareThatFailed(share, err as Error));
        }
        shareOpensQuickNotes = true;
        openSharedQuickNotes();
    }

    /** The note a share handed over, held, until the open has delivered it. */
    let sharedNote: QuickNote | null = null;

    /**
     * Show the Quick Note dialog for the share that landed: now, or from the end of the first
     * `mountPresenter` when the share landed before the Layout was up. The note goes into the journal
     * as the dialog opens, and the dialog says where, or that it is waiting.
     */
    function openSharedQuickNotes(): void {
        if (!seeded || !shareOpensQuickNotes) return;
        shareOpensQuickNotes = false;
        openQuickNote(false);
        const note = sharedNote;
        sharedNote = null;
        if (note) void quickNotes().deliver(note).then((delivery) => noteInProgress.showDelivery(delivery));
    }

    /** Open the [[Quick Note Dialog]], saying nothing yet about the last note. */
    function openQuickNote(focusBox = true): void {
        quickNoteFocusBox = focusBox;
        noteInProgress.forgetOutcome();
        // A Context Menu left open would stay over the dialog, and give the keyboard back to where it
        // was raised once it closed, out of the dialog. It closes first, and the dialog opens after.
        closeContextMenu();
        void tick().then(() => {
            quickNoteOpen = true;
        });
        void refreshQuickNotesShared();
    }

    /**
     * Whether anyone else can read this graph's journal, for the dialog's line saying so
     * (`graphIsShared`): a member who does not own the graph, the Owner's roster, or, when the server
     * cannot say, another member's lists in this device's copy.
     */
    async function refreshQuickNotesShared(): Promise<void> {
        const sg = serverGraph;
        if (!sg) {
            quickNotesShared = false;
            return;
        }
        const owner = (await currentOwnerRole?.catch(() => null)) ?? null;
        const members = owner === true && currentMembers ? await currentMembers().catch(() => null) : null;
        const ownKey = currentMemberKey;
        const otherLists = memberKeysIn(sg.rootDoc).some((key) => key !== ownKey);
        if (sg === serverGraph) quickNotesShared = graphIsShared({ owner, members, otherLists });
    }

    /** How held Quick Notes reach this graph's journal (ADR 0230), made for the graph that is open. */
    let quickNoteDeliverer: { graph: string; deliverer: QuickNoteDeliverer } | null = null;
    function quickNotes(): QuickNoteDeliverer {
        if (quickNoteDeliverer?.graph === graphId) return quickNoteDeliverer.deliverer;
        const deliverer = createQuickNoteDelivery({
            device: quickNoteDevice,
            held: { list: getQuickNotes, remove: removeQuickNotes },
            discard: discardQuickNotes,
            journal: () =>
                store
                    ? {
                          store,
                          sameConcept: sameConceptAs,
                          // The Journal Template, read through the store's snapshot as a new day's Draft reads it.
                          template: (day) =>
                              journalTemplateText(day, {
                                  name: () => getActiveGraphSettings().journalTemplate ?? null,
                                  read: async (concept) => templateBodyOf(await store?.snapshotDocument(concept).catch(() => null)),
                              }),
                      }
                    : null,
            async unreachable() {
                const open = store;
                if (!open || !canCreateDocuments(open)) return "This graph cannot create a journal entry.";
                const sg = serverGraph;
                if (!sg) return null;
                // The browser's own flag too, as the sync status reads it: a socket can look open for a
                // while after the network has gone.
                if (!sg.isConnected() || !navigator.onLine) return "offline";
                // A journal is found by its day in the registry: believed once the server confirms it.
                return (await (open as unknown as ServerDocumentStore).confirmRegistry(5000)) ? null : "The graph's list of documents could not be confirmed in time.";
            },
            // Stored on this device: the synced graph's outbox, or the folder's file.
            async stored(placed) {
                if (serverGraph) await serverGraph.flushAll();
                else await (store as FilesystemDocumentStore | undefined)?.flushDocument(placed.document);
            },
            log: placedLog(graphId),
            lock: drainLock(graphId),
        });
        quickNoteDeliverer = { graph: graphId, deliverer };
        return deliverer;
    }

    /**
     * Move this device's held Quick Notes into the journal, when it can be reached: as the graph
     * opens, and as a synced graph's connection comes back. Says so when a note it moved was waiting.
     */
    async function drainQuickNotes(): Promise<void> {
        if (phase !== "ready" || getQuickNotes().length === 0) return;
        const result = await quickNotes()
            .drain()
            .catch((error: unknown) => {
                console.warn("[quick-notes] could not move the waiting notes", error);
                return null;
            });
        if (!result || !("outcome" in result)) return;
        const moved = result.outcome.placed.length;
        if (moved > 0 && !quickNoteOpen) notify(moved === 1 ? "Added 1 waiting quick note to the journal." : `Added ${moved} waiting quick notes to the journal.`);
    }

    /** `launch=note` (Open in journal from the Quick Note page): the note's line in the document the address names. */
    function revealNoteAt(at: { line: number; fingerprint: string | null }): void {
        const view = viewFromParams();
        if (view?.kind === "document") void revealNoteLine(view.target, at.line, at.fingerprint);
    }

    /** "Open in journal" in the dialog: the entry, with the note's line in view. */
    function openQuickNoteInJournal(placed: PlacedQuickNote): void {
        quickNoteOpen = false;
        void revealNoteLine(placed.document, placed.line, placed.fingerprint);
    }

    /**
     * Show a note's line in its entry, found by its number and its Block fingerprint
     * (`block-link.ts`), so lines added above it since do not lose it. Without a fingerprint, or when
     * the line cannot be found, the entry opens at the line named.
     */
    async function revealNoteLine(document: string, line: number, fingerprint: string | null): Promise<void> {
        let at = line;
        const open = store;
        if (fingerprint && open) {
            try {
                await open.whenReady?.(document);
                const text = open.open(document).getText();
                const body = text.split("\n").slice(frontmatterLineOffset(text));
                at = (await findBlock(body, line, fingerprint))?.line ?? line;
            } catch {
                // The entry could not be read: it opens at the line the address named.
            }
        }
        openConceptAtLine(document, at);
    }

    /** A share that could not be added: its text goes into the box, and the notice says what happened. */
    function keepShareThatFailed(share: PendingShare, error: Error): string {
        const kept = share.text.trim() !== "";
        if (kept) noteInProgress.offer(share.text);
        if (!share.filesId) return `Could not keep the shared text, so it is in the Quick note box for you to add later: ${error.message}`;
        return `Could not keep what you shared: ${error.message}${kept ? " The text is in the Quick note box for you to add later." : ""}`;
    }

    /**
     * Store a share's files in the open graph and write their references after its text. A
     * task's checkbox goes on its text, or on its first file's name when it is files alone
     * (`shareNoteTextWithFiles`). The copy the files waited as is removed once the graph holds them.
     */
    async function shareTextWithStoredFiles(share: PendingShare, filesId: string): Promise<string> {
        const saved = await storeNoteFiles(await readSharedFiles(filesId), assetStore!);
        await forgetSharedFiles(filesId).catch(() => {});
        return shareNoteTextWithFiles(share.text, saved, share.task === true, defaultMaxImageDisplaySize());
    }

    async function runBuild() {
        try {
            await build();
        } catch (err) {
            if (err instanceof GraphSessionCancelledError) return;
            // An open that failed because access ended says why access ended, not that it failed.
            if (accessLoss) {
                phase = "access-lost";
                return;
            }
            if (err instanceof VaultLockedError) {
                unlockWith =
                    err instanceof DevicePasscodeLockedError
                        ? "passcode"
                        : "account";
                phase = "needs-unlock";
            } else {
                phase = "error";
                openFailedUnreachable = !openingFolder && isServerUnreachable(err);
                // The raw error is for the console; the notice says what to do next.
                console.warn("[workspace] could not open the graph", err);
                message = openingFolder
                    ? describeFolderOpenFailure(err)
                    : describeSyncFailure(err, "open the graph");
            }
        }
    }

    /**
     * The in-place repair for a Server graph the server lists but this device cannot see:
     * write the registry record here, then open as normal. The open's own key path takes it
     * from there: a locked vault becomes the unlock prompt, and the first sync pulls the real
     * name from the encrypted meta map into the record.
     */
    async function setUpHere() {
        const diagnosis = missing;
        if (diagnosis?.kind !== "available" || settingUp) return;
        // The account the listing server confirmed: the record goes under that server and account.
        // Copied out of the diagnosis, which is reactive state: IndexedDB cannot clone a proxy.
        const scope = { serverOrigin: diagnosis.scope.serverOrigin, principalId: diagnosis.scope.principalId };
        settingUp = true;
        setupError = null;
        try {
            await registerSyncedGraphOnDevice(
                { id: graphId, rootDocId: diagnosis.rootDocId },
                { registry: createIdbGraphRegistry(), scope },
            );
        } catch (err) {
            console.warn(
                "[workspace] could not register the graph on this device",
                err,
            );
            setupError = describeSyncFailure(
                err,
                "set this graph up on this device",
            );
            settingUp = false;
            return;
        }
        settingUp = false;
        missing = null;
        phase = "loading";
        await runBuild();
    }

    /**
     * Remove the copy of a graph this account no longer has access to (`no-longer-member`): the
     * registry hides its record, so nothing else in the app offers to. Its unsent changes are
     * counted first; the copy goes only when there are none, or once the person has seen them and
     * chosen to remove it anyway (`discardUnlessUnsent` counts again at that moment).
     */
    async function removeHeldCopy(): Promise<void> {
        const diagnosis = missing;
        if (diagnosis?.kind !== "no-longer-member" || removingHeldCopy) return;
        removingHeldCopy = true;
        removeHeldCopyError = null;
        try {
            const outcome = await discardUnlessUnsent(
                { graphId, rootDocId: diagnosis.rootDocId },
                {
                    inspect: staleCopyUnsentChanges,
                    // The copy, its search index, the record and what the browser remembers about it.
                    discard: () => forgetGraphOnDevice({ id: graphId, backend: "server" }),
                    agreed: heldCopyUnsent?.unsent.map((document) => document.docId),
                },
            );
            if (outcome.kind === "confirm") {
                heldCopyUnsent = { unsent: outcome.unsent, downloaded: false };
                return;
            }
            await queueHistoryWrite(() => goto("/dashboard"));
        } catch (err) {
            removeHeldCopyError = describeSyncFailure(err, "remove this graph from this device");
        } finally {
            removingHeldCopy = false;
        }
    }

    async function downloadHeldCopyUnsent(): Promise<void> {
        const held = heldCopyUnsent;
        if (!held || missing?.kind !== "no-longer-member") return;
        try {
            // Said to be kept only once it is: an app that asks where to save can be told not to.
            if ((await saveUnsentChangesFile(held.unsent, missing.name)) === "cancelled" || heldCopyUnsent !== held) return;
            heldCopyUnsent = { ...held, downloaded: true };
        } catch (err) {
            console.error("[workspace] the unsent changes were not saved", err);
            removeHeldCopyError = `The unsent changes were not saved. ${saveFailureReason(err)}`;
        }
    }

    function keepHeldCopy(): void {
        heldCopyUnsent = null;
        removeHeldCopyError = null;
    }

    /**
     * Push the edits a failed save left in memory: over the reopened Local Cache on the Server
     * path, or back to the folder for the documents whose write failed on the Filesystem path.
     */
    async function retrySave() {
        if (retryingSave) return;
        const sg = serverGraph;
        if (!sg) {
            const fs = store as FilesystemDocumentStore | undefined;
            if (!fs || !("flushDocument" in fs)) return;
            retryingSave = true;
            try {
                const failed = [...fsSaveFailures];
                fsSaveFailures.clear();
                for (const concept of failed) await fs.flushDocument(concept);
                // flushDocument resolves whether or not the write succeeded; a write that failed
                // again has re-added its document through onSaveError by now.
                if (fsSaveFailures.size === 0) {
                    saveFailure = null;
                    health.clear("sync-degraded");
                }
            } finally {
                retryingSave = false;
            }
            return;
        }
        retryingSave = true;
        try {
            await sg.flushAll();
            saveFailure = null;
            health.clear("sync-degraded");
        } catch (err) {
            console.warn("[sync] retrying the save failed", err);
            saveFailure = describeSyncFailure(err, "save your latest changes");
        } finally {
            retryingSave = false;
        }
    }

    /**
     * The Grant access button. It asks first, inside the click: the open has registry reads and
     * more to await before it reaches the folder, and the browser asks only while the click is
     * recent. An answer other than yes stays on this screen and says so; the open runs after a yes.
     */
    async function grantAccess() {
        const folder = folderAwaitingGrant;
        if (!folder || granting) return;
        granting = true;
        grantError = null;
        let granted = false;
        try {
            granted = await tryEnsurePermission(folder);
            if (!granted) {
                grantError =
                    "EtherPK still does not have access to this folder, so the graph stays closed. Select Grant access to try again. If the browser does not ask, close every EtherPK tab and open the graph again.";
            }
        } catch (err) {
            console.warn("[workspace] could not ask for the graph's folder", err);
            grantError = describeFolderOpenFailure(err);
        } finally {
            granting = false;
        }
        if (!granted) return;
        folderAwaitingGrant = null;
        phase = "loading";
        await runBuild();
    }

    /**
     * Choose folder, for a graph whose folder a Native App can no longer reach: the folder chosen
     * takes the lost one's place and the graph opens from there. Its name is in the graph's address,
     * so a folder that was renamed opens at its own.
     */
    async function rechooseFolder() {
        if (granting) return;
        granting = true;
        grantError = null;
        let rechosen: RechosenFolder | null = null;
        try {
            const registry = createIdbGraphRegistry();
            const record = await registry.getGraph(graphId);
            if (!record) throw new DOMException("The graph is not on this device's list.", "NotFoundError");
            rechosen = await rechooseGraphFolder(record, await pickFolder(), registry);
            if (rechosen.kind === "refused") grantError = rechosen.message;
        } catch (err) {
            // Closing the picker is a choice, and nothing is said.
            if (!isPickerCancel(err)) {
                console.warn("[workspace] could not open the folder chosen for the graph", err);
                grantError = describeFolderOpenFailure(err);
            }
        } finally {
            granting = false;
        }
        if (rechosen?.kind !== "graph") return;
        const { graph } = rechosen;
        folderAwaitingGrant = null;
        folderLost = false;
        phase = "loading";
        if (sameGraphAddress(graphAddressOf(graph), graphAddress)) await runBuild();
        else await queueHistoryWrite(() => goto(graphUrl(graphAddressOf(graph)), { replaceState: true, state: chosenGraphState(graph) }));
    }

    /**
     * The sync session ended for good. It has already closed its socket and will not reconnect;
     * this says why, in place of the workspace. Unsent changes stay in the Local Cache: after a
     * sign-out or a refused token they sync once the person is back in, and after a lost
     * membership they are counted, offered as a download, and never sent (accepting a later
     * invite clears them; see the Dashboard).
     */
    async function accessEnded(loss: SyncAccessLoss): Promise<void> {
        if (accessLoss) return;
        let unsentDocuments = 0;
        if (loss.kind === "membership" && serverCache) {
            // One item per pending document, the root counted as "quick notes and graph
            // settings": the same list the download and the Dashboard's invite check read.
            unsentDocuments = (
                await serverCache.pendingDocIds().catch(() => [] as string[])
            ).length;
        }
        accessLoss = workspaceAccessLoss(loss, {
            managed: serverAtOpen?.managed ?? false,
            server: serverAtOpen?.server ?? null,
            unsentDocuments,
        });
        phase = "access-lost";
    }

    /**
     * Another tab (or this tab's account menu) ended the account on `serverOrigin`. A graph on
     * another server carries on: signing out of one server says nothing about the others. A
     * signal that names no server ends every graph.
     */
    function endSyncFromElsewhere(reason: AccountEndReason, serverOrigin?: string): void {
        if (connectionAtOpen === null || !serverGraph) return;
        if (serverOrigin !== undefined && serverOrigin !== graphServerOrigin) return;
        serverGraph.endAccess({ kind: "credentials", cause: new AccountEnded(reason) });
    }

    /**
     * Forgetting this graph's server in another tab removes its connection; replacing its access
     * token ends this session too. Other servers' connections changing leaves it alone. The
     * `storage` event is the backstop for a browser without BroadcastChannel.
     */
    function watchSyncConnections(event: StorageEvent): void {
        if (event.key !== SYNC_CONNECTIONS_STORAGE_KEY && event.key !== null) return;
        if (connectionAtOpen === null || !graphServerOrigin) return;
        if (connectionChanged(connectionAtOpen, syncConnectionFor(graphServerOrigin))) {
            endSyncFromElsewhere("disconnected", graphServerOrigin);
        }
    }

    /**
     * Whether the connection is another one now: gone, of another kind or to another place, or
     * carrying another access token. A token sealed by a Device Passcode this tab has not had
     * entered reads as null, which is unknown rather than changed (ADR 0129): sealing, re-sealing
     * or opening it in another tab changes how it is stored, not which token it is.
     */
    function connectionChanged(
        atOpen: ResolvedSyncConnection,
        now: ResolvedSyncConnection | null,
    ): boolean {
        if (!now) return true;
        if (now.kind !== atOpen.kind || now.origin !== atOpen.origin) return true;
        return (
            atOpen.credential !== null &&
            now.credential !== null &&
            atOpen.credential !== now.credential
        );
    }

    /**
     * Download the documents whose changes will never be sent, as one Markdown file, read from
     * this device's Local Cache: the relay is no longer there to ask.
     */
    async function downloadUnsentChanges(): Promise<void> {
        const sg = serverGraph;
        const cache = serverCache;
        if (!sg || !cache || !serverRootDocId || downloadingUnsent) return;
        downloadingUnsent = true;
        unsentDownloadError = null;
        try {
            // The live engines are read over their cache rows: they can be a debounce ahead.
            const unsent = await readUnsentChanges(cache, serverRootDocId, (docId) =>
                docId === serverRootDocId ? sg.rootDoc : sg.docSync(docId).doc,
            );
            await saveUnsentChangesFile(unsent, exportStem());
        } catch (err) {
            console.warn("[workspace] could not prepare the unsent changes", err);
            unsentDownloadError = `Could not prepare the download: ${(err as Error).message}. Try again.`;
        } finally {
            downloadingUnsent = false;
        }
    }

    /**
     * The failed open could not reach the server (ADR 0141): it is tried again by itself when the
     * browser reports the network is back, so nobody has to press Try again.
     */
    let openFailedUnreachable = false;

    /**
     * Send the files this graph queued with no network (ADR 0143): when the graph opens, when the
     * browser is back online and when the tab comes back. A server still out of reach leaves them
     * for the next try. A refusal (the plan, the account) is said in the notice rail, and the
     * files stay on this device until a later try succeeds.
     */
    async function sendQueuedUploads(): Promise<void> {
        const store = serverAssetStore;
        if (!store) return;
        const result = await store.uploadQueued().catch((error: unknown) => {
            console.warn("[assets] could not send the files saved on this device", error);
            return null;
        });
        if (!result || store !== serverAssetStore) return;
        const id = `queued-uploads:${graphId}`;
        if (result.refusal) {
            const files = result.waiting === 1 ? "1 file" : `${result.waiting.toLocaleString()} files`;
            showNotice({
                id,
                tone: "error",
                title: "Files are waiting to upload",
                text: `${files} saved on this device could not be uploaded: ${result.refusal.message.replace(/\.$/, "")}. They stay on this device, and EtherPK tries again when you are back online or open the graph again.`,
            });
        } else if (result.waiting === 0) {
            dismissNotice(id);
        }
    }

    /** Retry a failed open. The notice covers the workspace, so it needs a way forward. */
    async function retryOpen() {
        phase = "loading";
        message = "";
        openFailedUnreachable = false;
        await runBuild();
    }

    /** After the Recovery Code unlock dialog succeeds, retry opening the graph. */
    async function afterUnlock() {
        if (offerPasscodeAfterUnlock && devicePasscode.state() === "off") {
            offerPasscodeAfterUnlock = false;
            passcodeOffer = {
                intro: "Your Encryption Keys are unlocked again. Set a new passcode for this device, or leave it off. You can set one later on the This Device tab of the Dashboard.",
                dismissLabel: "Leave it off",
            };
        }
        phase = "loading";
        await runBuild();
    }

    /**
     * Forgot your passcode? removed the keys it protected and the access tokens it sealed (ADR 0129):
     * the keys are unlocked again as on a new device, then a new passcode is offered. A custom
     * server's token went with it, and only a new one reaches the graph again.
     */
    function afterPasscodeForgotten() {
        offerPasscodeAfterUnlock = true;
        if (graphServerOrigin && !syncConnectionFor(graphServerOrigin)) {
            phase = "error";
            message = `The access token for ${syncServerName(graphServerOrigin)} was removed with the passcode. Connect to it again with a new token on the graph list, then open the graph.`;
            return;
        }
        unlockWith = "account";
    }

    /**
     * Said once per device, the first time a synced graph opens without a Device Passcode (ADR 0129):
     * the keys sit in this browser without encryption, and a passcode keeps them encrypted.
     */
    function offerDevicePasscodeOnce(): void {
        if (devicePasscode.state() !== "off" || devicePasscodeNoticeShown()) return;
        markDevicePasscodeNoticeShown();
        showNotice({
            id: DEVICE_PASSCODE_NOTICE,
            tone: "info",
            dismissal: "manual",
            title: "Your Encryption Keys are stored on this device",
            text: `The Encryption Keys that open your synced graphs are kept in ${THIS_PLACE} without encryption. A passcode keeps them encrypted, and you enter it once each time you ${OPEN_HERE}. You can also set one later on the This Device tab of the Dashboard.`,
            actions: [
                {
                    label: "Set a passcode",
                    primary: true,
                    id: "device-passcode-notice-set",
                    run: () => {
                        dismissNotice(DEVICE_PASSCODE_NOTICE);
                        passcodeOffer = { dismissLabel: "Not now" };
                    },
                },
                {
                    label: "Not now",
                    id: "device-passcode-notice-dismiss",
                    run: () => dismissNotice(DEVICE_PASSCODE_NOTICE),
                },
            ],
        });
    }

    /** Whether the document has a file in a folder on this device. */
    function hasFile(concept: string): boolean {
        return fsFolderName !== undefined && fileLocationOf(concept) !== null;
    }

    /** The same, where the file has a path: one the app knows, or that the person can be asked for. */
    function hasFilePath(concept: string): boolean {
        return hasFile(concept) && (!isNativeFolder(openFolder) || readGraphFolderPath(graphId) !== null);
    }

    /** Ask where the folder is. A Native App knows, or is on a platform with no path to give. */
    function askFolderPath(): Promise<string | null> {
        if (isNativeFolder(openFolder)) return Promise.resolve(null);
        return new Promise((answered) => (folderPathPrompt = { skippable: true, answered }));
    }

    /** A Native App knows where the folder is, so nobody is asked to type it. */
    async function rememberFolderPath(folder: FolderHandle): Promise<void> {
        const path = isNativeFolder(folder) ? await nativeFolderPath(folder) : null;
        if (path) writeGraphFolderPath(graphId, path);
    }

    /**
     * Where a document sits under the graph folder (`pages/Alpha.md`), from the Filesystem
     * store's registry; null on a Server graph, or for a concept with no file yet (a [[Draft]]).
     */
    function fileLocationOf(
        concept: string,
    ): { subdir: Subdir; fileName: string } | null {
        if (isServerStore || !store || !("listDocuments" in store)) return null;
        const key = conceptKey(concept);
        const entry = store.listDocuments().find((e) => e.key === key);
        return entry ? { subdir: entry.subdir, fileName: entry.fileName } : null;
    }

    /**
     * Copy a document's full path on this device (folder-path.ts). The folder path is asked for
     * on first use and remembered; the copy then runs from the dialog's own submit, so it still
     * sits inside a user gesture, which the async clipboard API requires.
     */
    async function copyDocumentFilePath(concept: string): Promise<void> {
        const location = fileLocationOf(concept);
        if (!location || fsFolderName === undefined) return;
        const folder = readGraphFolderPath(graphId);
        if (!folder) {
            folderPathPrompt = {
                skippable: false,
                answered: (given) => {
                    if (given === null) return;
                    writeGraphFolderPath(graphId, given);
                    void copyDocumentFilePath(concept);
                },
            };
            return;
        }
        const path = joinGraphPath(folder, location.subdir, location.fileName);
        try {
            await writeClipboardText(path);
            notify(`Copied ${path}`);
        } catch (err) {
            notify(copyFailureMessage("file path", err, path));
        }
    }

    /** Show in file manager, where the app's shell can: absent in a browser, and the menu row with it. */
    const showFileInFileManager = hasNativeFeature("showInFileManager") ? (concept: string) => void showDocumentFile(concept) : undefined;

    async function showDocumentFile(concept: string): Promise<void> {
        const location = fileLocationOf(concept);
        if (!location || !isNativeFolder(openFolder)) return;
        try {
            await showNativeFile(openFolder, `${location.subdir}/${location.fileName}`);
        } catch (err) {
            console.warn("[workspace] a file could not be shown", err);
            notify(`Could not show the file of “${concept}”. Open the folder “${openFolder.name}” yourself to find it.`);
        }
    }

    /** Close the folder path dialog with what the person gave, or null, and carry on with whatever raised it. */
    function answerFolderPath(path: string | null): void {
        const prompt = folderPathPrompt;
        folderPathPrompt = null;
        prompt?.answered(path);
    }

    /**
     * How an agent can reach this graph, and `document`'s file in it, for an [[Agent Instruction]].
     * A folder on disk is asked after once (folderPathOrAskOnce); the copy then runs after the
     * dialog closes, whichever way it closes.
     */
    async function agentReach(document: string | null): Promise<AgentReach> {
        // An address the person opens from the agent's terminal: an etherpk: link in a Native App.
        const agentsUrl = openingAddress(agentsSettingsUrl("", graphAddress));
        if (isServerStore) return { kind: "synced", graphName: syncedGraphName(), agentsUrl };
        if (fsFolderName === undefined) return { kind: "browser", graphName: graphDisplayName || null, agentsUrl };
        const folderPath = await folderPathOrAskOnce(graphId, askFolderPath);
        return { kind: "folder", folderName: fsFolderName, folderPath, file: document === null ? null : fileLocationOf(document) };
    }

    // ── Publishing (ADR 0082) ─────────────────────────────────────────────────────────────
    /**
     * The last outcome of each publication this session, by id. Kept here rather than in the
     * Publish tab because the tab is mounted per open of Settings, and a finished publish's
     * toast offers "Show report" after the modal has long closed.
     */
    let publishOutcomes = $state<Record<string, PublishOutcome>>({});

    /** The Publish dialog open for one document, or null. */
    let publishingDocument = $state<{
        concept: string;
        isProtected: boolean;
        current: { isPublic: boolean; publications: string[] };
    } | null>(null);

    /** The Add frontmatter dialog open for one document, or null. */
    let addingFrontmatter = $state<{
        concept: string;
        choices: AddFrontmatterChoice[];
        initial: AddableKey[];
    } | null>(null);
    /** What to do once the dialog has closed and handed focus back: land on the keys just added. */
    let afterAddFrontmatter: (() => void) | null = null;

    function frontmatterKindOf(concept: string): "page" | "journal" {
        return isJournalConcept(concept) ? "journal" : "page";
    }

    /**
     * Whether Add frontmatter has anything to do for a document, read from the text the store
     * already holds, as the menu's other rows read theirs. A concept with no document yet (a
     * Draft) can have one made; a locked Protected Document cannot be edited at all.
     */
    function canAddFrontmatterTo(concept: string, unlocked: boolean): boolean {
        if (!store) return false;
        try {
            const text = store.open(concept).getText();
            if (documentProtection(text).kind !== "none" && !unlocked) return false;
            return canAddFrontmatter(text, frontmatterKindOf(concept));
        } catch (error) {
            return error instanceof DocumentNotFoundError && canCreateDocuments(store);
        }
    }

    /** Open the dialog, or say where the block breaks when it does not parse. */
    async function startAddFrontmatter(concept: string) {
        if (!store) return;
        const text = await readForAddFrontmatter(store as FrontmatterStore, concept);
        const plan = planAddFrontmatter(text, frontmatterKindOf(concept));
        if (plan.kind === "unreadable") {
            // Nothing is written into a block that does not parse: whatever the person was typing
            // would be lost. Say where it breaks and put the caret there instead.
            notify(`Could not add frontmatter to ${concept}: line ${plan.line + 1} does not parse. ${plan.message}`);
            openConceptAtLine(concept, plan.line - frontmatterLineOffset(text));
            return;
        }
        addingFrontmatter = { concept, choices: plan.choices, initial: readAddFrontmatterKeys(graphId) };
    }

    /**
     * Write the chosen keys. The document being edited takes them through its editor, so one
     * undo removes them and the caret lands on the first value; any other document through the
     * store, and it is then opened at that value.
     */
    async function addFrontmatter(concept: string, keys: AddableKey[]): Promise<void> {
        if (!store) throw new Error("Could not add frontmatter: no graph is open.");
        const frontmatterStore = store as FrontmatterStore;
        writeAddFrontmatterKeys(graphId, keys);
        const view = getActiveEditorView();
        const active = getActiveDocument();
        if (view && active !== null && conceptKey(active) === conceptKey(concept) && documentExists(concept)) {
            addFrontmatterThroughEditor(view, concept, keys, registryAliases(frontmatterStore, concept));
            afterAddFrontmatter = () => view.focus();
            return;
        }
        const added = await addFrontmatterThroughStore(frontmatterStore, concept, keys);
        afterAddFrontmatter = () => {
            if (added.line === null) openConcept(concept);
            else openConceptAtLine(concept, added.line - frontmatterLineOffset(added.text));
        };
    }

    function closeAddFrontmatter() {
        addingFrontmatter = null;
        const then = afterAddFrontmatter;
        afterAddFrontmatter = null;
        // After the dialog has handed focus back to where it was opened from, or that would
        // take it straight back from the editor.
        if (then) requestAnimationFrame(then);
    }

    /** Every document's materialised text, read the way the Local Mirror reads (never `open()`). */
    async function readGraphForPublishing(
        onProgress?: (done: number, total: number) => void,
    ): Promise<{ source: PublishSource; unsettled: string[] }> {
        const assets = assetStore ?? null;
        if (isServerStore) {
            const serverStore = store as ServerDocumentStore | undefined;
            if (!serverStore) throw new Error("No graph is open.");
            return readPublishSource(
                {
                    listDocuments: () => serverStore.listIdentities(),
                    readTexts: (ids, progress) => serverStore.readTexts(ids, { onProgress: progress }),
                },
                assets,
                onProgress,
            );
        }
        if (!fsAdapter) throw new Error("No graph is open.");
        const reader = await folderPublishReader(fsAdapter).read(onProgress);
        return readPublishSource(reader, assets, onProgress);
    }

    /** The publications the graph defines right now, for the per-document dialog. */
    async function loadPublications(): Promise<Publication[]> {
        const { source } = await readGraphForPublishing();
        return summarisePublishing(source).publications;
    }

    function publishEnvironment() {
        return createBrowserPublishEnvironment({
            graphTheme: async (id) => getGraphTheme(id),
            // Whatever an extension contributed to draw a Map Block with (ADR 0121), read as a
            // publish needs it, so a switch made since the graph opened is respected.
            mapPicture: () => contributions.get(MAP_PICTURE_KIND, MAP_FENCE_INFO) as MapPictureRenderer | undefined,
            // The `publish` of the extension drawing a fence, as the fence registry holds it now.
            fencePublisher: (info) => {
                const fence = lookupInteractiveFence(info);
                return fence?.publish?.bind(fence);
            },
        });
    }

    /** "14:05": when a wait GitHub asked for ends, as the Activity says it. */
    function clockTime(ms: number): string {
        return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }

    /** This publication's remembered repository on this device, or an error saying to save one. */
    async function repositoryRecordOf(publicationId: string): Promise<PublicationRepositoryRecord> {
        const record = await readPublicationDestination(graphId, publicationId);
        if (!record || !isRepositoryRecord(record)) throw new Error("Save a repository first.");
        return record;
    }

    /** Throws, in words for the person, when a site cannot be written into the folder. */
    async function checkPublishFolder(handle: FolderHandle): Promise<void> {
        if (await isFolderLost(handle)) throw new Error(LOST_PUBLISH_FOLDER);
        if (!(await ensurePermission(handle, "readwrite"))) {
            throw new Error("EtherPK was not allowed to write to the folder. Choose it again to grant access.");
        }
        // Again at publish time: the folder may have been chosen before the check existed, or a
        // graph opened there since.
        const overlap = await findPublishFolderOverlap(handle, await readKnownGraphFolders());
        if (overlap) throw new Error(publishFolderOverlapMessage(handle.name, overlap));
    }

    async function publishTo(publication: Publication, target: PublishTarget, options: { confirmed?: boolean } = {}): Promise<PublishAttempt> {
        const record = target === "zip" ? undefined : await readPublicationDestination(graphId, publication.id);
        const folderRecord = target === "folder" && record && !isRepositoryRecord(record) ? record : undefined;
        const repositoryRecord = target === "repository" && record && isRepositoryRecord(record) ? record : undefined;
        const handle = folderRecord?.handle as FolderHandle | undefined;
        if (target === "folder" && !handle) throw new Error("Choose a folder first.");
        if (target === "repository" && !repositoryRecord) throw new Error("Save a repository first.");
        if (handle) await checkPublishFolder(handle);
        // A repository never checked is checked before the graph is read, so a token that cannot
        // write there fails in a second rather than after the render (ADR 0152).
        if (repositoryRecord && !repositoryRecord.checkedAt) {
            requireReady(await checkWithToken({ settings: personSettings() }, repositoryRecord.repository), repositoryRecord.repository);
        }
        let outcome: PublishOutcome | null = null;
        let replaced: string[] | null = null;
        let failure: unknown = null;
        const writePhases =
            target === "repository"
                ? [
                      { label: "Reading the branch", unit: "items" as const },
                      { label: "Uploading", unit: "items" as const },
                      { label: "Committing", unit: "items" as const },
                  ]
                : [{ label: target === "zip" ? "Building the zip" : "Writing the folder", unit: "items" as const }];
        await runActivity({
            kind: "publish",
            title: `Publishing ${publication.name}`,
            failureTitle: `Publishing ${publication.name} failed`,
            cancellable: false,
            phases: [{ label: "Reading the graph", unit: "items" }, { label: "Rendering", unit: "items" }, ...writePhases],
            run: async (activity) => {
                try {
                    activity.beginPhase(0, 0);
                    const { source, unsettled } = await readGraphForPublishing((done, total) =>
                        activity.report({ phase: 0, done, total }),
                    );
                    activity.beginPhase(1, 0);
                    const run = await runPublish(publication, {
                        source,
                        unsettled,
                        environment: publishEnvironment(),
                        destination: target === "repository" ? "repository" : "folder",
                        onProgress: (p) => {
                            if (p.phase === "rendering") activity.report({ phase: 1, done: p.done, total: p.total });
                        },
                    });
                    if (!run.report.ok) {
                        outcome = { report: run.report, target };
                        publishOutcomes = { ...publishOutcomes, [publication.id]: outcome };
                        return {
                            state: "partial",
                            title: `${publication.name} was not published`,
                            detail: run.report.errors.map((e) => e.message).join(" "),
                            action: showReportAction(publication.id),
                        };
                    }
                    activity.beginPhase(2, run.bundle.size);
                    let where: string;
                    if (target === "zip") {
                        const bytes = zipSite(run.bundle, run.seeded, run.agentsMd(null));
                        downloadZip(bytes, `${publication.id}-site.zip`);
                        outcome = { report: run.report, target };
                        where = " in the zip";
                    } else if (repositoryRecord) {
                        const repo = repositoryRecord.repository;
                        const phaseOf = { reading: 2, uploading: 3, committing: 4 } as const;
                        let result;
                        try {
                            const api = gitHubApiFor({ settings: personSettings() }, (until) => activity.note(`Waiting for GitHub until ${clockTime(until)}`));
                            result = await publishToRepository(
                                api,
                                repo,
                                { publicationId: publication.id, bundle: run.bundle, seeded: run.seeded, agentsMd: run.agentsMd },
                                {
                                    confirmed: options.confirmed,
                                    onProgress: (phase, done, total) => {
                                        activity.note(null);
                                        activity.report({ phase: phaseOf[phase], done, total });
                                    },
                                },
                            );
                        } catch (error) {
                            throw personFacing(error, repo);
                        }
                        if (result.state === "needs-confirmation") {
                            // Nothing was committed; the tab asks, naming the files.
                            replaced = result.replaced;
                            return {
                                state: "partial",
                                title: `${publication.name} was not published`,
                                detail: `Publishing would replace ${result.replaced.length} file${result.replaced.length === 1 ? "" : "s"} on ${repo.branch} that this site did not write. Confirm in Settings → Publish.`,
                                action: { label: "Open Publish", run: () => openGraphSettings("publish") },
                            };
                        }
                        const commit = result.state === "committed" ? result.commit : null;
                        outcome = { report: run.report, target, written: result.written, repository: repo, commit };
                        await writePublicationDestination({
                            ...repositoryRecord,
                            publishedAt: run.report.generatedAt,
                            // A publish that reached GitHub proves the token as well as a check does.
                            checkedAt: new Date().toISOString(),
                            commitUrl: commit?.url ?? repositoryRecord.commitUrl,
                        });
                        where = commit ? ` to ${repo.owner}/${repo.name}@${repo.branch}` : `, nothing changed on ${repo.owner}/${repo.name}@${repo.branch}, so no commit`;
                    } else {
                        const written = await writeSite(siteFolderFor(handle as FolderHandle), run.bundle, {
                            seeded: run.seeded,
                            agentsMd: run.agentsMd,
                            onProgress: (done, total) => activity.report({ phase: 2, done, total }),
                        });
                        outcome = { report: run.report, target, written };
                        if (folderRecord) await writePublicationDestination({ ...folderRecord, publishedAt: run.report.generatedAt });
                        where = ` in ${folderRecord?.folder ?? "the folder"}`;
                    }
                    publishOutcomes = { ...publishOutcomes, [publication.id]: outcome };
                    writeLastPublication(graphId, publication.id);
                    const warnings = run.report.warnings.length;
                    return {
                        title: `Published ${publication.name}`,
                        detail: `${run.report.included.length} document${run.report.included.length === 1 ? "" : "s"}${where}${
                            warnings > 0 ? `, ${warnings} warning${warnings === 1 ? "" : "s"} in the report` : ""
                        }`,
                        // The report is where the warnings are read, so the toast leads there; a
                        // clean publish still offers it, but goes by itself.
                        action: showReportAction(publication.id),
                        dismissal: warnings > 0 ? "manual" : "auto",
                    };
                } catch (error) {
                    failure = error;
                    throw error;
                }
            },
        });
        if (failure) throw failure;
        if (replaced) return { state: "needs-confirmation", replaced };
        if (!outcome) throw new Error("The publish did not finish.");
        return { state: "published", outcome };
    }

    /** The toast's follow-on: Settings → Publish, with that publication's report open. */
    function showReportAction(publicationId: string) {
        return {
            label: "Show report",
            run: () => openGraphSettings("publish", { publishReport: publicationId }),
        };
    }

    /**
     * The Publish command: the publication last published from this device (or the graph's
     * only one) again, to its remembered folder or repository, with no dialog in between. When it
     * cannot tell which publication or where, or a first publish to a repository needs the
     * person's go-ahead, the Publish tab opens instead, which is where those are settled.
     */
    async function publishAgain(): Promise<void> {
        let candidate: Publication | undefined;
        try {
            const publications = await loadPublications();
            const remembered = readLastPublication(graphId);
            candidate = publications.find((p) => p.id === remembered) ?? (publications.length === 1 ? publications[0] : undefined);
        } catch (error) {
            notify(`Could not read the graph's publications: ${(error as Error).message}`);
            return;
        }
        if (!candidate) {
            openGraphSettings("publish");
            return;
        }
        const record = await readPublicationDestination(graphId, candidate.id);
        if (!record) {
            notify(`No folder or repository is chosen for ${candidate.name} on this device - choose one to publish from the keyboard.`);
            openGraphSettings("publish");
            return;
        }
        try {
            const attempt = await publishTo(candidate, isRepositoryRecord(record) ? "repository" : "folder");
            // The toast says what would be replaced; the tab is where the person agrees to it.
            if (attempt.state === "needs-confirmation") openGraphSettings("publish");
        } catch (error) {
            // The Activity toast has already reported a failed run; this is the step before it.
            notify((error as Error).message);
        }
    }

    function publishTabProps(): PublishTabProps {
        return {
            folderSupported: canPickFolder(),
            load: async () => {
                const { source, unsettled } = await readGraphForPublishing();
                const summary = summarisePublishing(source);
                return { ...summary, unsettled };
            },
            destinationOf: async (publicationId) => {
                const record = await readPublicationDestination(graphId, publicationId);
                if (!record) return null;
                if (isRepositoryRecord(record)) {
                    return { kind: "repository", ...record.repository, checkedAt: record.checkedAt, publishedAt: record.publishedAt, commitUrl: record.commitUrl };
                }
                return { kind: "folder", folder: record.folder, publishedAt: record.publishedAt };
            },
            onchoosefolder: async (publicationId) => {
                let handle: FolderHandle;
                try {
                    handle = await pickFolder();
                } catch (err) {
                    // Closing the picker is a choice, and nothing is said.
                    if (isPickerCancel(err)) return null;
                    // The browser's own message names its API; the publication's row says this.
                    console.error("Could not choose a publish folder:", err);
                    throw new Error("Could not open that folder. Try again, or choose a different one.");
                }
                // A publish deletes the files it did not write from its folder: never a graph's.
                // Refused before it is remembered, and shown at the publication's row.
                const overlap = await findPublishFolderOverlap(handle, await readKnownGraphFolders());
                if (overlap) throw new Error(publishFolderOverlapMessage(handle.name, overlap));
                // One destination per publication on a device: the folder replaces any repository.
                await writePublicationDestination({
                    key: publicationDestinationKey(graphId, publicationId),
                    graphId,
                    publicationId,
                    handle,
                    folder: handle.name,
                });
                return { folder: handle.name };
            },
            onforgetdestination: async (publicationId) => {
                const kept = await readPublicationDestination(graphId, publicationId);
                await forgetPublicationDestination(graphId, publicationId);
                if (kept && !isRepositoryRecord(kept)) await releaseFolder(kept.handle);
            },
            onsaverepository: async (publicationId, repository): Promise<RepositoryCheckState> => {
                const existing = await readPublicationDestination(graphId, publicationId);
                const same =
                    existing &&
                    isRepositoryRecord(existing) &&
                    existing.repository.owner === repository.owner &&
                    existing.repository.name === repository.name &&
                    existing.repository.branch === repository.branch;
                // Remembered before the check, in place of any folder, so a refusal keeps it as typed.
                const record: PublicationRepositoryRecord = {
                    key: publicationDestinationKey(graphId, publicationId),
                    graphId,
                    publicationId,
                    repository,
                    ...(same ? { publishedAt: existing.publishedAt, commitUrl: existing.commitUrl } : {}),
                };
                await writePublicationDestination(record);
                const state = await checkWithToken({ settings: personSettings() }, repository);
                if (state === "ready") await writePublicationDestination({ ...record, checkedAt: new Date().toISOString() });
                return state;
            },
            oncreatebranch: async (publication): Promise<RepositoryCheckState> => {
                const record = await repositoryRecordOf(publication.id);
                const readme = seededFiles(publication, "repository").get("README.md") ?? `# ${publication.name}\n`;
                try {
                    await createBranch(gitHubApiFor({ settings: personSettings() }), record.repository, readme);
                } catch (error) {
                    throw personFacing(error, record.repository);
                }
                const state = await checkWithToken({ settings: personSettings() }, record.repository);
                if (state === "ready") await writePublicationDestination({ ...record, checkedAt: new Date().toISOString() });
                return state;
            },
            githubToken: gitHubTokenControls(personSettings()),
            onpublish: publishTo,
            outcomes: publishOutcomes,
            showReport: graphSettingsDialog?.publishReport,
            onopenpage: (concept) => openViewFromSettings(conceptView(concept)),
            oncreatepublication: async (input: NewPublicationInput) => {
                if (!store) throw new Error("No graph is open.");
                const concept = await createPublicationPage(store, input);
                openViewFromSettings(conceptView(concept));
            },
            onupdatepublication: async (publication, changes) => {
                if (!store) throw new Error("No graph is open.");
                await updatePublicationPage(store, publication.concept, publication, changes);
            },
            subscribeThemes: subscribeGraphThemes,
            bundledThemes: bundledThemeList(),
            oncustomisetheme: async (publication) => {
                if (!store) throw new Error("No graph is open.");
                const existing = getGraphThemes().map((theme) => theme.id);
                const id = freeThemeId(`${publication.id}-theme`, existing);
                const theme = await copyThemeForGraph(publication.theme, id, `${publication.name} theme`, {
                    existingIds: existing,
                    fetchText: async (url) => {
                        const response = await fetch(url, { mode: "cors", credentials: "omit" });
                        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
                        return response.text();
                    },
                });
                await saveGraphTheme(theme);
                await updatePublicationPage(store, publication.concept, publication, { theme: id });
                openViewFromSettings({ kind: "theme", target: id });
            },
            onopentheme: (id) => openViewFromSettings({ kind: "theme", target: id }),
            onaddtheme: async ({ ref, id, name }) => {
                const theme = await copyThemeForGraph(ref, id, name, {
                    existingIds: getGraphThemes().map((existing) => existing.id),
                    fetchText: async (url) => {
                        const response = await fetch(url, { mode: "cors", credentials: "omit" });
                        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
                        return response.text();
                    },
                });
                await saveGraphTheme(theme);
            },
            ondeletetheme: (id) => removeGraphTheme(id),
            includeSlotsOf: async (themeRef) => {
                try {
                    const loaded = await createThemeLoader({
                        graphTheme: async (id) => getGraphTheme(id),
                        fetchText: async (url) => {
                            const response = await fetch(url, { mode: "cors", credentials: "omit" });
                            if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
                            return response.text();
                        },
                    })(themeRef);
                    return loaded.theme.manifest.includes;
                } catch {
                    return null;
                }
            },
        };
    }

    /** The Publish dialog for one document: read its current keys, then let the dialog write them. */
    async function startPublishDocument(concept: string) {
        if (!store) return;
        await store.whenReady?.(concept);
        const text = store.open(concept).getText();
        const membership = readMembership(text);
        publishingDocument = {
            concept,
            isProtected: containsCipherFence(text),
            current: { isPublic: membership.isPublic, publications: membership.publications },
        };
    }

    /**
     * Open Settings, or move an open Settings to a tab. A history write, which the effect on
     * settingsTab turns into the modal (ADR 0023, 2026-09-20): opening pushes an entry naming
     * the tab, so Back closes it and Forward brings it back; moving replaces that entry. A
     * caller that names a tab (the mirror dot, a toast, the Publish chord) lands there; the
     * plain cog and the command land on the tab this graph's Settings was last on, so a run of
     * edits to one tab does not start from General each time. Resolved here, so the address
     * never says "settings" without saying which tab; the dialog still falls back to General
     * if the tab is not offered (a Folder graph has no Mirror tab) and says so.
     */
    function openGraphSettings(tab?: SettingsTab, options: { publishReport?: string; agentsSubTab?: string } = {}) {
        // The toolbar shows before the first Layout has mounted, and seed() then writes the first
        // Visit's address by replacing the history entry in front. An entry pushed for Settings
        // before that is the one it replaces, which closes Settings as it opens, so a request
        // that early is held and opened just after the seed (mountPresenter).
        if (!seeded) {
            settingsAskedBeforeSeed = { tab, options };
            return;
        }
        const target = tab ?? readSettingsTab(graphId) ?? "general";
        // Decided when the write runs: an open still on its way to the address counts as open.
        void writeOwnHistory(() => {
            if (page.state.etherpkSettings) {
                // Open already: the Publish tab is mounted and read its report request once, so a
                // report asked for now is not shown (as before this change) - and must not be
                // carried to some later, unrelated open.
                pendingPublishReport = undefined;
                pendingAgentsSubTab = undefined;
                return renameSettingsEntry(target);
            }
            pendingPublishReport = options.publishReport;
            pendingAgentsSubTab = options.agentsSubTab;
            // Settings is a place with an entry of its own, never a Dismissable Overlay's entry.
            const { etherpkOverlay: _overlay, ...under } = page.state;
            return goto(location.pathname + withSettingsTab(location.search, target), {
                shallow: true,
                state: {
                    ...under,
                    etherpkSettings: { tab: target, pushed: true },
                },
            });
        });
    }

    /** The open Settings changes tab: the same history entry, renamed - never a second entry. */
    function moveSettingsTab(tab: SettingsTab) {
        void writeOwnHistory(() => renameSettingsEntry(tab));
    }

    /** The Settings entry renamed for `tab`. Run only as a queued history write. */
    function renameSettingsEntry(tab: SettingsTab): Promise<void> | undefined {
        const current = page.state.etherpkSettings;
        if (!current || current.tab === tab) return undefined;
        return goto(location.pathname + withSettingsTab(location.search, tab), {
            shallow: true,
            replace: true,
            state: {
                ...page.state,
                etherpkSettings: { ...current, tab },
            },
        });
    }

    /**
     * Close Settings. The modal goes at once, so a dialog that opens next (set a passphrase,
     * pick a mirror folder) is not fought over for focus by one still unmounting; the history
     * entry goes with it - by going back when this workspace pushed it, so Forward can bring it
     * back on its tab, and in place when the address arrived by deep link or reload and nothing
     * of ours sits beneath it.
     */
    function closeGraphSettings() {
        graphSettingsDialog = null;
        // A prep still in flight must not land the modal again while the Back is on its way.
        settingsShowToken += 1;
        void writeOwnHistory(() => {
            const current = page.state.etherpkSettings;
            if (!current) return undefined;
            if (current.pushed) return goBackSettled();
            const state = { ...page.state };
            delete state.etherpkSettings;
            return goto(location.pathname + withoutSettingsTab(location.search), { shallow: true, replace: true, state });
        });
    }

    /** The marker of the Dismissable Overlay's entry in front, as state to keep on replacing it. */
    function overlayMarker(): { etherpkOverlay?: string } {
        const marker = page.state.etherpkOverlay;
        return marker === undefined ? {} : { etherpkOverlay: marker };
    }

    /**
     * Leave Settings for a View - a theme in its editor, a publication's page. The View's own
     * Visit pushes an address without the Settings param, which is what closes the modal and
     * what makes Back return to the tab that sent the user there. When the View is already the
     * active one there is no Visit to push, so the modal closes the ordinary way instead.
     */
    function openViewFromSettings(view: ViewRef) {
        const active = controller?.activeView();
        if (active && active.region === "main" && sameView(active.view, view)) {
            closeGraphSettings();
            return;
        }
        graphSettingsDialog = null;
        controller?.openView(view);
    }

    /** The modal's snapshot for the tab the entry names: the async prep, then the state the template renders. */
    async function showGraphSettings() {
        const token = ++settingsShowToken;
        // Fetch the Storage Footprint first (single counter-row read); tolerate failure.
        const storage = await fetchGraphStorage?.().catch(() => null);
        // Whether THIS device holds a passkey wrap for the current key, asked now rather than
        // trusted from graph open: that lookup ran before the record had loaded, so it could not
        // tell a wrap for the graph's key from one for a key the graph no longer uses.
        if (protection) {
            protectionPasskeyBound =
                (await boundPasskey(graphId, protection.fingerprint).catch(
                    () => null,
                )) !== null;
        }
        // Back may have closed it while the footprint was being read: a modal the entry no
        // longer names must not appear.
        const tab = settingsTab;
        if (token !== settingsShowToken || tab === null) return;
        graphSettingsDialog = {
            name: graphDisplayName,
            settings: isServerStore
                ? sanitizeGraphSettings(serverGraph?.getMeta().settings ?? {})
                : currentFsSettings,
            storage: storage ?? null,
            tab,
            publishReport: pendingPublishReport,
            agentsSubTab: pendingAgentsSubTab,
        };
        pendingPublishReport = undefined;
        pendingAgentsSubTab = undefined;
        if (tab === "mirror") void refreshExportTab();
    }

    /** Read the storage figures again while Graph Settings is open: its history was removed. */
    async function refreshGraphSettingsStorage(): Promise<void> {
        const storage = await fetchGraphStorage?.().catch(() => null);
        if (graphSettingsDialog && storage) graphSettingsDialog = { ...graphSettingsDialog, storage };
    }

    /**
     * The [[Journal Template]] setting after the page it names was renamed: carried to the new
     * name, as a favourite is (ADR 0145). A rename of any other page writes nothing.
     */
    function followJournalTemplateRename(from: string, to: string): void {
        const next = journalTemplateAfterRename(getActiveGraphSettings().journalTemplate, from, to);
        if (next !== null) void patchGraphSettings({ journalTemplate: next });
    }

    /**
     * Write some of the shared Graph Settings without the dialog, keeping every other field as it
     * is now: the Journal Template following a rename. On a Server Backend the meta change
     * refreshes the active settings itself; a folder graph's are refreshed here.
     */
    async function patchGraphSettings(patch: Partial<GraphSettings>): Promise<void> {
        if (isServerStore) {
            const sg = serverGraph;
            if (!sg) return;
            const current = sanitizeGraphSettings(sg.getMeta().settings ?? {});
            sg.setMetaSettings({ ...current, ...patch } as Record<string, unknown>);
            return;
        }
        const adapter = fsAdapter;
        if (!adapter) return;
        try {
            currentFsSettings = sanitizeGraphSettings({ ...currentFsSettings, ...patch });
            await writeGraphSettings(adapter, currentFsSettings);
            contentWidth = maxContentWidthOf(currentFsSettings);
            if (workspaceGeneration !== undefined) {
                updateWorkspaceServices(workspaceGeneration, { settings: currentFsSettings });
            }
        } catch (err) {
            notify(`Could not save the graph settings: ${(err as Error).message}`);
        }
    }

    /**
     * Save the General tab of Settings, after each change; the dialog stays open and says how the
     * write went. Synced: name + settings go to the encrypted meta map (ADR 0031). Filesystem:
     * settings go to etherpk/settings.json and the name is the local registry display name only
     * (the folder on disk keeps its name). Rejects when the write fails, for the dialog to say so,
     * and says so in a notice too when the dialog has been closed meanwhile.
     */
    async function saveGraphSettings(result: {
        name: string;
        settings: GraphSettings;
        folderPath?: string;
    }): Promise<void> {
        // Per device, so written here rather than with the shared settings below; blank forgets it.
        if (result.folderPath !== undefined)
            writeGraphFolderPath(graphId, result.folderPath);
        if (isServerStore) {
            const sg = serverGraph;
            if (!sg) return;
            const name = result.name.trim();
            if (name && name !== sg.getMeta().name) sg.setMetaName(name);
            // The dialog's fields, with the shared favourites exactly as the root doc holds them now:
            // its copy of them is from when it opened, and writing it back would bring a removed
            // favourite back for every Member who follows the shared list (ADR 0159).
            sg.setMetaSettings(settingsKeepingSharedFavourites(result.settings, sg.getMeta().settings));
            // onMetaChange's apply() refreshes the registry cache, display name, and active settings.
            // The change is in this device's copy of the graph now, as an edit to a document is, and
            // is sent at once rather than after the append debounce: the person may close the tab
            // straight after. The sync engine reports a failed send itself, so it is only logged here.
            sg.flushAll().catch((error: unknown) => console.warn("[settings] could not send the graph settings", error));
            return;
        }
        const adapter = fsAdapter;
        if (!adapter) return;
        try {
            await saveFolderGraphSettings(adapter, result);
        } catch (err) {
            console.warn("[settings] could not save the graph settings", err);
            // The dialog says so while it is open; closed, nothing else would.
            if (!graphSettingsDialog) notify("A change to the graph settings could not be saved. Open Settings to try again.");
            throw err;
        }
    }

    /** A folder graph's settings to `etherpk/settings.json`, and its name and colour to the registry's record. */
    async function saveFolderGraphSettings(adapter: NonNullable<typeof fsAdapter>, result: { name: string; settings: GraphSettings }): Promise<void> {
        await writeGraphSettings(adapter, result.settings);
        currentFsSettings = sanitizeGraphSettings(result.settings);
        setGraphAccent(graphId, currentFsSettings.toolbarColor);
        contentWidth = maxContentWidthOf(currentFsSettings);
        if (workspaceGeneration !== undefined) {
            updateWorkspaceServices(workspaceGeneration, {
                settings: currentFsSettings,
            });
        }
        const name = result.name.trim();
        const registryStore = createIdbGraphRegistry();
        const record = await registryStore.getGraph(graphId);
        if (record) {
            // One write refreshes both caches the record holds: the display name, and
            // the toolbar colour the header's Graphs menu paints the row with.
            const renamed = name && name !== record.name ? { ...record, name } : record;
            const next = withCachedToolbarColor(renamed, currentFsSettings.toolbarColor) ?? renamed;
            if (next !== record) await registryStore.insertGraph(next);
            if (renamed !== record) graphDisplayName = name;
        }
    }

    /**
     * Enable a Local Mirror (ADR 0008): pick a directory and continuously write the graph's
     * materialized markdown and assets to it, for Data Ownership. Server-master, faithful
     * (deletes strays), so the folder is checked before anything is written: a folder graph's
     * folder or another graph's mirror is refused by name, and a folder holding anything in
     * journals/, pages/, assets/ or etherpk/ gets a confirmation that counts what goes.
     */
    async function enableMirror() {
        const s = store as ServerDocumentStore | undefined;
        if (!s || !isServerStore) return;
        let checking: ReturnType<typeof setTimeout> | undefined;
        try {
            const handle = await pickFolder();
            // Reading a large folder takes a moment, and nothing else is on screen meanwhile.
            // Delayed so the common case, an empty folder, never flashes it.
            checking = setTimeout(
                () => notify(`Checking “${handle.name}” before mirroring to it…`),
                400,
            );
            // With protected documents excluded (ADR 0216), a file one has in the folder is
            // deleted on the first pass, and the confirmation counts it as that.
            const excludedDocs = copyExclusions.mirror
                ? await protectedIdentities(s, graphIndex?.allConcepts() ?? [])
                : [];
            const excludedIds = new Set(excludedDocs.map((doc) => doc.docId));
            const decision = await checkMirrorTakeover({
                handle,
                folder: handle.name,
                known: await readKnownGraphFolders(graphId),
                reader: readOnlyFolder(handle),
                docs: s.listIdentities().filter((doc) => !excludedIds.has(doc.docId)),
                excludedDocs,
                heldAssetIds: async () =>
                    listMirrorAssetIds ? await listMirrorAssetIds() : null,
                // Another device's mirror, known only by the marker it left there.
                graphId,
                findMarker: () => findMirrorMarker(treeAdapterFor(handle)),
            });
            clearTimeout(checking);
            if (decision.kind === "start") {
                await startMirror(handle, handle.name, { announce: true });
                return;
            }
            mirrorTakeover =
                decision.kind === "confirm"
                    ? { ...decision, handle, folder: handle.name }
                    : decision;
        } catch (err) {
            clearTimeout(checking);
            // Closing the picker without choosing is a decision, not a failure to report.
            if (isPickerCancel(err)) return;
            notify(`Could not enable mirroring: ${(err as Error).message}`);
        }
    }

    /**
     * Run the mirror against `handle`, and remember the folder so the next session on this device
     * picks it up by itself. A mirror that stops at the end of a session leaves a folder the user
     * believes is a current backup and is not.
     */
    async function startMirror(
        handle: FolderHandle,
        folder: string,
        options: { announce?: boolean; persist?: boolean } = {},
    ) {
        const s = store as ServerDocumentStore | undefined;
        if (!s || !isServerStore) return;
        // A stop still waiting on its last pass would otherwise release this mirror's lock and
        // forget its folder once it finished (mirror-stop.ts).
        await mirrorStops.settled();
        mirrorTakeover = null;
        mirrorNeedsPermission = null;
        // A Web Lock cannot be taken from its holder. If another tab has the folder, remember the
        // choice so that tab's successor - which may be this one - picks it up, and say so rather
        // than writing the same bytes alongside it.
        if (!(await claimMirrorFolder())) {
            if (options.persist !== false) {
                await writeMirrorFolder({ graphId, handle, folder }).catch(
                    () => {},
                );
            }
            notify(
                "Another tab is mirroring this graph. This tab will take over the folder when that one closes.",
            );
            return;
        }
        mirrorHandleInUse = handle;
        mirror?.dispose();
        mirror = createLocalMirror(
            createMirrorSource(mirrorSourceDeps(s)),
            directoryAdapterFor(handle),
            // The marker tells any EtherPK given the folder that it is this graph's mirror.
            { folder, excludeProtected: copyExclusions.mirror, marker: { graphId } },
        );
        const own = mirror;
        session.own(() => {
            own.dispose();
            settleMirrorActivity(own);
        });
        mirrorStatus = own.status();
        own.onStatus((status) => {
            if (mirror !== own) return;
            mirrorStatus = status;
            reportMirrorPass(status);
        });
        own.start();
        if (options.persist !== false) {
            await writeMirrorFolder({ graphId, handle, folder }).catch(() => {
                notify(
                    "Mirroring started, but this device could not remember the folder for next time.",
                );
            });
        }
        // Said here because the Settings modal that offered it has closed, and the state now
        // lives on its Mirror tab, which nothing on screen points at.
        if (options.announce) notify(`Mirroring this graph to “${folder}”.`);
    }

    /**
     * End the Activity for a mirror that is being taken down mid-pass. The mirror clears its
     * listeners on dispose without a final status, so nothing else would ever finish the toast.
     */
    function settleMirrorActivity(own: LocalMirror): void {
        if (!mirrorActivity || mirror !== own) return;
        const finish = mirrorActivity.finish;
        mirrorActivity = undefined;
        finish({
            state: "partial",
            detail: "Stopped before the folder was checked complete.",
        });
    }

    /**
     * Report a long full pass where the user is actually looking (ADR 0035). Only a requested full
     * pass over a graph big enough to take noticeable time earns a toast: the first pass of a
     * session, every resume and Mirror now. A toast per debounced write would be noise, and so would
     * one for the full pass a change sets off: on load the graph's metadata settles while the first
     * pass runs (the protection record is read, the person's lists arrive), and each change took a
     * full pass of its own, so every load said "Mirrored to" twice. The Mirror tab carries the
     * steady state.
     */
    function reportMirrorPass(status: MirrorStatus): void {
        const running = status.pass;
        if (!mirrorActivity && earnsMirrorToast(running)) openMirrorActivity(status.folder);
        if (!mirrorActivity) return;
        if (running) {
            const phase = MIRROR_ACTIVITY_PHASES.indexOf(
                running.progress.phase,
            );
            if (phase >= 0) {
                mirrorActivity.report({
                    phase,
                    done: running.progress.done,
                    total: running.progress.total,
                });
            }
            return;
        }
        // A pass that failed and waits for its retry has not ended: the retry reports into the
        // same toast, rather than this one saying the folder is mirrored and the retry another.
        if (status.retrying) return;
        // The pass ended. Which way it ended is the folder's state, not the toast's guess.
        const finish = mirrorActivity.finish;
        mirrorActivity = undefined;
        finish(
            status.paused
                ? {
                      state: "partial",
                      detail: status.paused.message,
                      title: `Mirroring to “${status.folder}” stopped`,
                  }
                : {
                      detail: withExcludedProtected(
                          `${status.documents} ${status.documents === 1 ? "document" : "documents"} and ${status.assets} ${status.assets === 1 ? "attachment" : "attachments"} are in the folder.`,
                          status.excludedProtected,
                      ),
                      title: `Mirrored to “${status.folder}”`,
                  },
        );
    }

    /** Whether a pass is worth a toast: a requested full pass over enough items to take noticeable time. */
    function earnsMirrorToast(pass: MirrorStatus["pass"]): boolean {
        return pass?.kind === "full" && pass.requested && pass.progress.total >= MIRROR_TOAST_MIN_ITEMS;
    }

    /** Start the Activity a long mirror pass reports into; `reportMirrorPass` finishes it. */
    function openMirrorActivity(folder: string): void {
        const phases = MIRROR_ACTIVITY_PHASES.map((phase) => ({
            label: MIRROR_PHASE_LABELS[phase],
            unit: "items" as const,
        }));
        let settle: (outcome?: ActivityOutcome) => void = () => {};
        const finished = new Promise<ActivityOutcome | undefined>(
            (resolve) => (settle = resolve),
        );
        const handle = {
            report: (_: ActivityProgress) => {},
            finish: settle,
        };
        mirrorActivity = handle;
        void runActivity({
            kind: "mirror",
            title: `Mirroring to “${folder}”`,
            phases,
            cancellable: false,
            run: async (activity) => {
                handle.report = (progress) => activity.report(progress);
                return (await finished) ?? {};
            },
        });
    }

    /**
     * Pick up a mirror this device configured earlier, if this tab is the one that should run it.
     *
     * Permission is only queried, never asked for: a page load is not a user gesture, so an
     * ungranted folder becomes a "reconnect" state rather than an unexplained silence or an
     * unprompted browser dialog. The folder's cross-tab lock is taken first, so a second tab on
     * the same graph waits rather than writing the same bytes alongside the first.
     */
    async function resumeMirror() {
        if (!isServerStore || mirror) return;
        const remembered = await readMirrorFolder(graphId).catch(
            () => undefined,
        );
        if (!remembered?.handle) return;
        const handle = remembered.handle as FolderHandle;
        if (!(await claimMirrorFolder())) return;
        const lost = await isFolderLost(handle);
        if (!lost && (await hasPermission(handle))) {
            await startMirror(handle, remembered.folder, { persist: false });
            return;
        }
        mirrorNeedsPermission = { handle, folder: remembered.folder, lost };
    }

    /**
     * Take this graph's mirror lock, or queue for it. Resolves whether this tab owns the folder
     * now; a tab that does not own it takes over by itself the moment the owner goes away, which
     * closing a tab, a crash and a discard all look like to Web Locks and to nothing else.
     */
    async function claimMirrorFolder(): Promise<boolean> {
        if (releaseMirrorLock) return true;
        if (!crossTabLocksAvailable()) return true; // no locks, no coordination: behave as before
        const lockName = `${MIRROR_LOCK_PREFIX}${graphId}`;
        const release = await tryClaimLock(lockName);
        if (release) {
            releaseMirrorLock = release;
            mirrorHeldElsewhere = false;
            session.own(() => releaseMirrorFolder());
            return true;
        }
        mirrorHeldElsewhere = true;
        cancelMirrorClaim?.();
        cancelMirrorClaim = claimLockWhenFree(lockName, (takeover) => {
            releaseMirrorLock = takeover;
            mirrorHeldElsewhere = false;
            session.own(() => releaseMirrorFolder());
            void resumeMirror();
        });
        session.own(() => cancelMirrorClaim?.());
        return false;
    }

    function releaseMirrorFolder(): void {
        releaseMirrorLock?.();
        releaseMirrorLock = undefined;
        cancelMirrorClaim?.();
        cancelMirrorClaim = undefined;
    }

    /** Stop mirroring and forget the folder. Whatever is already in it is left alone. */
    /**
     * The live graph as the mirror and the export read it (ADR 0008, ADR 0092): the store's
     * cache-seeded batch read, the asset store, the server's asset list, and what travels with
     * the folder beside the documents - settings, Quick Notes, themes and the copier's own
     * protection record.
     */
    function mirrorSourceDeps(s: ServerDocumentStore): MirrorSourceDeps {
        return {
            store: s,
            assets: assetStore,
            listAssetIds: listMirrorAssetIds,
            pdfStates: () => readOwnPdfStateFiles(serverGraph, personalLists?.memberKey),
            ebookStates: () => readOwnEbookStateFiles(serverGraph, personalLists?.memberKey),
            personalRecords: () => readOwnPersonalRecordsFiles(serverGraph, personalLists?.memberKey),
            metadata: () => {
                // The exporting person's own lists (ADR 0159): their favourites in the shared
                // settings, their Quick Notes (with the shared ones for the Owner) and their
                // bookmarks, never another Member's.
                const own = personalLists?.mirrored();
                return {
                    name: serverGraph?.getMeta().name,
                    // Not known without the lists: the mirror then leaves settings.json alone,
                    // where an empty object would empty it.
                    settings: own ? (own.settings as Record<string, unknown>) : undefined,
                    quickNotes: own?.quickNotes ?? [],
                    bookmarks: own?.bookmarks,
                    ...mirroredPdfBookmarks(own),
                    ...mirroredEbookBookmarks(own),
                    spellingDictionary: serverGraph?.spellingDictionary().list() ?? [],
                    themes: serverGraph?.themes().list() ?? [],
                    protection: protectionRecord,
                };
            },
            // Quick Notes, the Graph Dictionary, themes and the protection record travel with the
            // folder too (ADR 0078, ADR 0095, ADR 0082, ADR 0093), so a change to any of them takes
            // the same full pass a settings change does.
            onMetadataChange: (listener) => {
                const offMeta =
                    serverGraph?.onMetaChange(listener) ?? (() => {});
                // The person's lists, and the Owner role arriving, which adds the shared Quick
                // Notes to quick-notes.json.
                const offPersonal = personalLists?.observeMirrored(listener) ?? (() => {});
                const offDictionary =
                    serverGraph?.spellingDictionary().observe(listener) ?? (() => {});
                const offThemes =
                    serverGraph?.themes().observe(listener) ?? (() => {});
                protectionRecordListeners.add(listener);
                return () => {
                    offMeta();
                    offPersonal();
                    offDictionary();
                    offThemes();
                    protectionRecordListeners.delete(listener);
                };
            },
        };
    }

    /**
     * Read the protection record afresh (ADR 0093) - on open, and after it is set up or its
     * passphrase changes - and tell the mirror when it moved, so the folder's copy follows.
     */
    async function refreshProtectionRecord(): Promise<void> {
        const store = protectionRecordStore;
        if (!store) return;
        let next: ProtectionRecord | null | undefined;
        try {
            const read = await store.read();
            next =
                read.kind === "ok"
                    ? read.record
                    : read.kind === "missing"
                      ? null
                      : undefined;
        } catch {
            next = undefined;
        }
        if (store !== protectionRecordStore) return; // the graph changed under the read
        const same =
            next === protectionRecord ||
            (next != null &&
                protectionRecord != null &&
                next.fingerprint === protectionRecord.fingerprint &&
                next.wrapped === protectionRecord.wrapped);
        protectionRecord = next;
        if (!same) for (const listener of protectionRecordListeners) listener();
    }

    // ── Export (ADR 0092) ─────────────────────────────────────────────────────────────────

    /** The mirror's four phases, as the export's Activity declares them. */
    const EXPORT_ACTIVITY_PHASES = MIRROR_ACTIVITY_PHASES.map((phase) => ({
        label: MIRROR_PHASE_LABELS[phase],
        unit: "items" as const,
    }));

    /** Whether this browser offers private storage to build an archive in. */
    function scratchAvailable(): boolean {
        return (
            typeof navigator !== "undefined" &&
            typeof navigator.storage?.getDirectory === "function"
        );
    }

    /** What the Export half of the tab shows: the counts, and any scratch file left behind. */
    async function refreshExportTab(): Promise<void> {
        if (!isServerStore) return;
        exportEstimate = null;
        const s = store as ServerDocumentStore | undefined;
        const documents = s?.listIdentities().length ?? 0;
        // Counted whether or not the export excludes them (ADR 0216), so ticking the option
        // changes the sentence without counting again. A read that fails counts none: the
        // export itself decides from each document's text.
        const protectedDocuments = s
            ? await protectedIdentities(s, graphIndex?.allConcepts() ?? []).then(
                  (found) => found.length,
                  () => 0,
              )
            : 0;
        // A graph reached with no asset storage (the dev harness) has nothing to download, and
        // exports its documents; a server that will not answer is the one case that stops it.
        if (!listExportAssets) {
            exportEstimate = { documents, assets: 0, bytes: 0, protectedDocuments };
        } else {
            try {
                const assets = (await listExportAssets()).filter(
                    (asset) => asset.status === "complete",
                );
                exportEstimate = {
                    documents,
                    assets: assets.length,
                    bytes: assets.reduce((sum, asset) => sum + asset.size, 0),
                    protectedDocuments,
                };
            } catch {
                exportEstimate = "offline";
            }
        }
        await refreshExportLeftover();
    }

    async function refreshExportLeftover(): Promise<void> {
        if (!scratchAvailable()) return;
        exportLeftover = await leftoverExportFor(
            graphId,
            opfsScratchStore(),
        ).catch(() => null);
    }

    /** The archive's top-level folder: the graph's name as a folder graph would name its folder. */
    function exportStem(): string {
        return graphExportStem(
            serverGraph?.getMeta().name || graphDisplayName,
            graphId,
        );
    }

    /**
     * Export the graph as one zip (ADR 0092): the mirror pass streamed into the save picker's
     * file where there is one, or into a scratch file that is then downloaded. The archive is
     * finished but not handed over until the report says nothing is missing; otherwise the tab
     * offers Keep or Discard (decision 6).
     */
    async function startExport(): Promise<void> {
        const s = store as ServerDocumentStore | undefined;
        if (!s || !isServerStore || exportRunning) return;
        if (pendingExport) {
            notify(
                "Keep or discard the last export first, under Settings > Mirror and Export.",
            );
            return;
        }
        if (isRunning("export")) {
            notify("An export is already running in this tab.");
            return;
        }
        const release = await tryClaimLock(exportLockName(graphId));
        if (!release) {
            notify(
                `${ANOTHER_TAB} is exporting this graph. Wait for it to finish.`,
            );
            return;
        }
        const stem = exportStem();
        const fileName = `${stem} ${todayISO()}.zip`;
        let sink: DeliverableSink;
        if (saveFilePickerAvailable()) {
            // Close Settings first, as the mirror's folder pick does: the save picker is a native
            // dialog, and two dialogs fight over focus and Escape.
            closeGraphSettings();
            let picked: Awaited<ReturnType<typeof pickExportFile>>;
            try {
                picked = await pickExportFile(fileName);
            } catch (err) {
                release();
                // Closing the picker without choosing is a decision, not a failure to report.
                if ((err as Error).name === "AbortError") return;
                notify(`Could not choose where to export: ${(err as Error).message}`);
                return;
            }
            sink = createSaveFileSink(picked.open, picked.unused);
        } else {
            if (!scratchAvailable()) {
                release();
                notify(
                    `${THIS_PLACE_START} has nowhere to build the archive: neither a save picker nor private storage.`,
                );
                return;
            }
            try {
                const scratch = opfsScratchStore();
                await sweepExportScratch({ store: scratch }).catch(() => []);
                await scratch.remove(scratchFileName(graphId)).catch(() => {});
                // The archive lives in the origin's storage until it is downloaded, so it has to
                // fit there; the estimate is the attachments, which are nearly all of it.
                const needed =
                    exportEstimate && exportEstimate !== "offline"
                        ? exportEstimate.bytes
                        : 0;
                const device = await describeDeviceStorage();
                const spare =
                    device.quota !== null && device.usage !== null
                        ? device.quota - device.usage
                        : null;
                if (spare !== null && spare < needed) {
                    release();
                    notify(
                        `This graph's attachments come to about ${formatBytes(needed)}, and ${THIS_PLACE} has about ${formatBytes(Math.max(0, spare))} of storage to build the archive in. ${EXPORT_ELSEWHERE}`,
                    );
                    return;
                }
            } catch (err) {
                release();
                notify(`Could not start the export: ${(err as Error).message}`);
                return;
            }
            sink = createScratchFileSink({ name: scratchFileName(graphId) });
        }
        exportRunning = true;
        const graphName = serverGraph?.getMeta().name || graphDisplayName || "this graph";
        try {
            await runActivity({
                kind: "export",
                title: `Exporting “${graphName}”`,
                failureTitle: `Export of “${graphName}” did not finish`,
                phases: EXPORT_ACTIVITY_PHASES,
                cancellable: true,
                run: async (activity) => {
                    const run = runGraphExport({
                        source: createMirrorSource(mirrorSourceDeps(s)),
                        sink,
                        rootName: stem,
                        excludeProtected: copyExclusions.export,
                        onProgress: (status) => {
                            const progress = status.pass?.progress;
                            if (!progress) return;
                            activity.report({
                                phase: MIRROR_ACTIVITY_PHASES.indexOf(progress.phase),
                                done: progress.done,
                                total: progress.total,
                            });
                        },
                    });
                    activity.signal.addEventListener("abort", () => run.cancel(), {
                        once: true,
                    });
                    let report: ExportReport;
                    try {
                        report = await run.done; // a failure or a cancel has already discarded the sink
                    } catch (err) {
                        release();
                        throw err;
                    } finally {
                        exportRunning = false;
                    }
                    const summary = withExcludedProtected(
                        `${report.documents} ${report.documents === 1 ? "document" : "documents"} and ${report.assets} ${report.assets === 1 ? "attachment" : "attachments"}, ${formatBytes(report.bytes)}.`,
                        report.excludedProtected,
                    );
                    if (report.complete) {
                        try {
                            await sink.handOver(fileName);
                        } finally {
                            release();
                            void refreshExportLeftover();
                        }
                        return { title: `Exported “${graphName}”`, detail: summary };
                    }
                    pendingExport = {
                        report,
                        sink,
                        fileName: `${stem} ${todayISO()} (incomplete).zip`,
                        release,
                    };
                    const left = report.skipped.length + report.missingAssets.length;
                    return {
                        state: "partial",
                        title: `Export of “${graphName}” is incomplete`,
                        detail: `${left} ${left === 1 ? "item was" : "items were"} left out. Keep or discard it under Settings > Mirror and Export.`,
                        action: {
                            label: "Review",
                            run: () => openGraphSettings("mirror"),
                        },
                        dismissal: "manual",
                    };
                },
            });
        } catch (err) {
            // Only a conflict lands here; the run's own failures are the toast's to report.
            exportRunning = false;
            release();
            await sink.discard().catch(() => {});
            notify(`Could not start the export: ${(err as Error).message}`);
        }
    }

    /**
     * Switch whether the mirror or the export excludes Protected Documents (ADR 0216). The choice
     * is kept on this device for the graph; when it cannot be kept, the person is told it lasts
     * for this tab only, since the next session would copy what they asked to keep out. A
     * running mirror takes its pass at once.
     */
    function setCopyExclusion(copy: keyof CopyExclusions, exclude: boolean): void {
        if (copyExclusions[copy] === exclude) return;
        copyExclusions = { ...copyExclusions, [copy]: exclude };
        if (!writeCopyExclusions(graphId, copyExclusions)) notify(EXCLUSION_NOT_KEPT);
        if (copy === "mirror") mirror?.setExcludeProtected(exclude);
    }

    /**
     * Another tab of this browser changed the choice. The tab that holds the mirror's folder may
     * be this one, so the mirror follows; a tab that holds no mirror only redraws its checkbox.
     */
    function followCopyExclusions(event: StorageEvent): void {
        if (copyExclusionsGraphOf(event.key) !== graphId) return;
        copyExclusions = readCopyExclusions(graphId);
        mirror?.setExcludeProtected(copyExclusions.mirror);
    }

    async function keepPendingExport(): Promise<void> {
        const pending = pendingExport;
        if (!pending) return;
        pendingExport = null;
        try {
            await pending.sink.handOver(pending.fileName);
        } catch (err) {
            notify(`Could not hand the export over: ${(err as Error).message}`);
        } finally {
            pending.release();
            void refreshExportLeftover();
        }
    }

    async function discardPendingExport(): Promise<void> {
        const pending = pendingExport;
        if (!pending) return;
        pendingExport = null;
        try {
            await pending.sink.discard();
        } finally {
            pending.release();
            void refreshExportLeftover();
        }
    }

    async function removeExportLeftover(): Promise<void> {
        if (!scratchAvailable()) return;
        await opfsScratchStore()
            .remove(scratchFileName(graphId))
            .catch((err: Error) => notify(`Could not remove the file: ${err.message}`));
        await refreshExportLeftover();
    }

    function stopMirror(): Promise<void> {
        return mirrorStops.stop(() => stopMirrorNow("this tab"));
    }

    /**
     * Stop this graph's mirror, take its marker out of the folder and forget the folder. When
     * another tab of this browser runs the mirror, that tab is asked to do the stopping, since a
     * marker removed here would only be written back by its next pass.
     */
    async function stopMirrorNow(by: "this tab" | "another tab") {
        if (!mirror && mirrorHeldElsewhere) {
            await stopMirrorInAnotherTab();
            return;
        }
        const { own, handle } = detachMirror();
        const kept = await readMirrorFolder(graphId).catch(() => undefined);
        const unmarked = await unmarkStoppedMirror(own, handle ?? (kept?.handle as FolderHandle | undefined));
        own?.dispose();
        // The tab that asked has forgotten the folder already, and may since have chosen a new one.
        if (by === "this tab") {
            // Forgotten before the lock goes: a tab queued for the lock resumes the folder remembered.
            await forgetMirrorFolder(graphId).catch(() => {});
            await releaseFolder(kept?.handle);
        }
        releaseMirrorFolder();
        notify(mirrorStoppedNotice({ by, unmarked }));
    }

    /** Stop the mirror and clear the workspace's hold on it. Returns the mirror and its folder. */
    function detachMirror(): { own: LocalMirror | undefined; handle: FolderHandle | undefined } {
        const own = mirror;
        const handle = mirrorHandleInUse ?? mirrorNeedsPermission?.handle;
        own?.stop();
        if (own) settleMirrorActivity(own);
        mirror = undefined;
        mirrorStatus = null;
        mirrorNeedsPermission = null;
        mirrorHandleInUse = undefined;
        return { own, handle };
    }

    /**
     * Take the marker out of a stopped mirror's folder, so the folder opens as a folder graph again.
     * A running mirror takes it out itself once its pass under way has ended, so that pass cannot
     * write it back; a mirror that is not running (waiting for permission, say) has no pass to wait
     * for. Resolves whether the marker is gone.
     */
    function unmarkStoppedMirror(own: LocalMirror | undefined, folder: FolderHandle | undefined): Promise<boolean> {
        const removal = own
            ? own.unmark()
            : folder
              ? removeMirrorMarker(directoryAdapterFor(folder))
              : Promise.resolve();
        return removal.then(
            () => true,
            (err: unknown) => {
                console.error("Could not remove the mirror's marker:", err);
                return false;
            },
        );
    }

    /**
     * Stop mirroring from a tab that does not hold the mirror. The folder is forgotten first, so no
     * tab takes the mirror over when its holder lets go, and the holder is then signalled to stop
     * and unmark the folder (mirror-stop.ts).
     */
    async function stopMirrorInAnotherTab() {
        const kept = await readMirrorFolder(graphId).catch(() => undefined);
        releaseMirrorFolder();
        mirrorHeldElsewhere = false;
        await forgetMirrorFolder(graphId).catch(() => {});
        await releaseFolder(kept?.handle);
        signalMirrorStop(graphId);
        notify(mirrorStoppedNotice({ by: "signal sent", unmarked: false }));
    }

    /**
     * What the Mirror tab shows for a folder this device remembers but cannot write to yet. The
     * mirror itself does not exist in that state, so there is nothing for it to report - and
     * saying nothing would leave the tab offering to set up a mirror that is already set up.
     */
    function rememberedMirrorStatus(): MirrorStatus | null {
        if (!mirrorNeedsPermission) return null;
        return {
            folder: mirrorNeedsPermission.folder,
            running: false,
            syncing: false,
            paused: mirrorNeedsPermission.lost
                ? { kind: "folder", message: "EtherPK can no longer open this folder. It may have been moved, renamed or deleted, or EtherPK may have lost its permission." }
                : {
                      kind: "permission",
                      message:
                          "EtherPK needs your permission again before it can write to this folder.",
                  },
            documents: 0,
            assets: 0,
            skipped: [],
            excludedProtected: 0,
            collisions: [],
            missingAssets: [],
            danglingLinks: [],
            changesElsewhereUnchecked: false,
        };
    }

    /** The mirror's status as its tab shows it. */
    function shownMirrorStatus(): MirrorStatus | null {
        const status = mirrorStatus ?? rememberedMirrorStatus();
        // A Native App has no permission to ask for again. Choosing the folder is what gives it.
        if (status?.paused?.kind !== "permission" || !isNativeFolder(mirrorHandleInUse)) return status;
        return { ...status, paused: { ...status.paused, kind: "folder" } };
    }

    /**
     * The orphan tools, with the mirror told afterwards. Deleting an asset changes no document
     * and no registry entry, so nothing else would ever mention it - and the folder would keep
     * the copy until something unrelated happened to trigger a full pass.
     */
    function mirrorAwareAssetTools(): GraphAssetTools | null {
        const tools = forgettingTools();
        if (!tools) return null;
        return {
            ...tools,
            async remove(ids) {
                const removed = await tools.remove(ids);
                // A reference to one of them shows it as missing from now on, not a copy a store still holds.
                assetStore?.removed?.(ids);
                redrawAssetPictures(ids);
                if (removed > 0) void mirror?.sync();
                return removed;
            },
        };
    }

    /**
     * Show a settled sync state. A notice the person closed is forgotten here once its state has
     * gone, so it shows again the next time that state comes back (graph-status.ts).
     */
    function showSyncIndicator(indicator: SyncIndicator): void {
        syncIndicator = indicator;
        const next = graphStatus(true, indicator, { state: "hidden" });
        dismissedCallout = calloutToShow(next.shown ? next.callout : null, dismissedCallout).nextDismissed;
    }
    /** What the orphan scan says beside a PDF that nothing links to but a person may still be using. */
    async function orphanNotesInput(): Promise<OrphanNotesInput> {
        const favourites = new Set(
            getFavourites().flatMap((entry) => (typeof entry !== "string" && entry.kind === "asset" && entry.concept ? [pdfFavouriteTarget(entry.concept)] : [])),
        );
        const memberKey = personalLists?.memberKey;
        if (serverGraph && memberKey) return { favourites, annotatedHashes: [...serverGraph.pdfStateIndex(memberKey).hashes(), ...serverGraph.ebookStateIndex(memberKey).hashes()] };
        const files = fsAdapter ? await fsAdapter.list("etherpk") : [];
        return { favourites, annotatedHashes: files.flatMap(({ name }) => pdfHashFromStateFile(name) ?? ebookHashFromStateFile(name) ?? []) };
    }

    /**
     * What the status dot shows: sync and the Local Mirror together (graph-status.ts). Derived
     * rather than stored: every input already exists, and a second copy of "is everything all
     * right" is a second thing to get wrong.
     */
    const status = $derived(
        graphStatus(
            syncActivity !== null,
            syncIndicator,
            mirrorIndicatorView(mirrorStatus ?? rememberedMirrorStatus(), mirrorHeldElsewhere),
        ),
    );
    /** The notice beside the dot, less the one the person closed. */
    const statusCallout = $derived(status.shown ? calloutToShow(status.callout, dismissedCallout).show : null);
    const statusActions = $derived<GraphStatusActions>({
        sync: syncStatusActions,
        openMirrorSettings: () => openGraphSettings("mirror"),
    });

    /** Opening the dialog closes the notice: the dialog says the same, at length. */
    function openStatusDialog(): void {
        dismissStatusCallout();
        statusDialogOpen = true;
    }

    function dismissStatusCallout(): void {
        if (status.shown && status.callout) dismissedCallout = status.callout.id;
    }

    // The dot sits in the app's header, which the route layout draws, so what it needs is
    // published to it (graph-status-host.svelte.ts). An effect, because the header is outside
    // this component.
    $effect(() => {
        headerGraphStatus.set(
            phase === "ready" && status.shown
                ? { status, callout: statusCallout, open: openStatusDialog, dismissCallout: dismissStatusCallout }
                : null,
        );
        return () => headerGraphStatus.set(null);
    });

    /**
     * A mirror paused because the Sync Server was out of reach carries on once the connection is
     * back, the browser's or the relay's, without being asked: nothing about the folder changed.
     */
    function resumeMirrorAfterOutage(): void {
        if (mirrorStatus?.paused?.kind === "offline") mirror?.resume();
    }

    /**
     * The folder whose permission clears a pause, or null when one has to be chosen: none is remembered,
     * it is missing, or a Native App lost it, and then there is no permission to ask for.
     */
    async function mirrorFolderToAskFor(): Promise<FolderHandle | null> {
        const handle = mirrorNeedsPermission?.handle ?? mirrorHandleInUse;
        if (!handle || mirrorStatus?.paused?.kind === "folder") return null;
        return (await isFolderLost(handle)) ? null : handle;
    }

    /**
     * Clear a pause. A missing folder needs a new one; anything else needs the permission this
     * click is the gesture for, and then another attempt.
     */
    async function reconnectMirror() {
        closeGraphSettings();
        const pending = mirrorNeedsPermission;
        const handle = await mirrorFolderToAskFor();
        if (!handle) {
            void enableMirror();
            return;
        }
        if (!(await ensurePermission(handle))) {
            notify("EtherPK still has no permission to write to that folder.");
            return;
        }
        if (pending) {
            await startMirror(handle, pending.folder, { persist: false });
            return;
        }
        mirror?.resume();
    }

    async function resolve(choice: "keep-mine" | "take-disk") {
        if (!store || !conflict || resolvingConflict) return;
        resolvingConflict = true;
        conflictError = null;
        try {
            await store.resolveConflict(conflict.target, choice);
            conflict = null;
        } catch (error) {
            // Keep the prompt: the buffer and the file still disagree until a choice goes through.
            const what = choice === "keep-mine" ? "save your version to the file" : "read the version from disk";
            conflictError = `Could not ${what}: ${error instanceof Error ? error.message : String(error)}. Try again.`;
        } finally {
            resolvingConflict = false;
        }
    }

    /** Copy link to page: the link to the page in front, said in a notice since nothing on screen shows it. */
    async function copyPageLink(): Promise<void> {
        if (await copyPageAddress(pageLink(currentAddressPath(), addressPlace()), "the link to this page")) sayLinkCopied();
    }

    /** Go to address…: the toolbar's field where it shows the address, and a dialog everywhere else. */
    function goToAddress(): void {
        if (addressInToolbar && addressField) addressField.focus();
        else addressDialogOpen = true;
    }

    /**
     * Go to the page a person typed or pasted into the page address: a real navigation, as a link
     * the operating system hands the app is (launch-target.ts, native/launches.ts), so another
     * graph's address opens that graph.
     */
    function goToPagePath(path: string): void {
        addressDialogOpen = false;
        void queueHistoryWrite(() => goto(path));
    }

    /**
     * A write to this workspace's own history entry. Writes wait their turn (history-writes.ts),
     * and one can come up after the workspace has closed, when the entry in front belongs to the
     * page opened since: the Dashboard, or another graph. Such a write is dropped, as is one
     * that comes up on an entry of the other folder with this graph's address. It would put this
     * graph's address and state on that entry.
     */
    function writeOwnHistory(write: () => unknown): Promise<void> {
        return queueHistoryWrite(() => (session.isDisposed() || entryIsAnotherGraphs() ? undefined : write()));
    }

    async function disposeWorkspaceResources() {
        window.removeEventListener("pagehide", flushPersistence);
        document.removeEventListener("visibilitychange", keepEditsWhenHidden);
        window.removeEventListener("beforeunload", askBeforeLosingEdits);
        stopWatch?.();
        flushPersistence();
        clearPendingRestores();
        navEngine = undefined;
        formerNames = undefined;
        detachReconcile?.();
        detachDocsBridge?.();
        detachDocRemoved?.();
        detachDocRenamed?.();
        detachActiveForProtection?.();
        detachActiveForBacklinks?.();
        identityIndex = null;
        detachKeybindings?.();
        detachEditorCommands?.();
        detachLinkCommands?.();
        detachRenderers?.();
        releasePreloadedDocument?.();
        releasePreloadedDocument = undefined;
        preloadedDocumentReady = undefined;
        sidebars.detach();
                renderer?.destroy?.();
        renderer = undefined;
        controller = undefined;
        mobileRenderer = undefined;
        detachMeta?.();
        if (metaSeedTimer) clearTimeout(metaSeedTimer);
        setActiveDocument(null);
        noteFileInFront(null);
        if (workspaceGeneration !== undefined) {
            clearWorkspaceServices(workspaceGeneration);
            workspaceGeneration = undefined;
        }
        assetTools = null;
        listGraphFiles = null;
        fileNameSearch = null;
        thumbnailServer = null;
        resetPdfBookmarks();
        resetEbookBookmarks();
        formattingScan?.dispose();
        formattingScan = null;
        duplicateNames?.dispose();
        duplicateNames = null;
        duplicateNamesAtOpen = 0;
        duplicateRegistryConfirmed = false;
        fetchGraphStorage = null;
        fsAdapter = undefined;
        fsFolderName = undefined;
        folderPathPrompt = null;
        // Nothing said about this graph may outlive it on the Dashboard or in the next one. The
        // bookmark notices go too: a removal's Undo offered over another graph would restore this
        // graph's bookmarks there (the restore refuses after the close as well).
        for (const id of [
            STATUS_NOTICE,
            SAVE_FAILURE_NOTICE,
            INDEX_NOTICE,
            STORAGE_RECOVERY_NOTICE,
            BOOKMARK_NOTICE_ID,
            BOOKMARK_STATUS_NOTICE_ID,
            PROTECTED_BOOKMARKS_NOTICE_ID,
            bookmarksFileNoticeId(graphId),
        ])
            dismissNotice(id);
        clearGraphAccent(graphId);
        resetFavourites();
        resetQuickNotes();
        noteInProgress.reset();
        quickNoteOpen = false;
        quickNoteDeliverer = null;
        sharedNote = null;
        // Everything every packaged extension added to this graph is taken back (ADR 0121). Before
        // the bookmark list closes: the Task Editor is an extension's, stands outside the Layout, and
        // holds editors that store where their bookmarks are as they close.
        extensionHost.stop();
        // The Layout's editors were destroyed above (renderer.destroy) and an extension's just now,
        // and each wrote back where its bookmarks are as it went. Those writes are bound to this
        // graph's list. The wait for them is at the end of this function, so the graph's storage,
        // which is disposed after it, is still open when they run.
        const bookmarkWrites = bookmarkList?.close() ?? Promise.resolve();
        bookmarkList = undefined;
        resetBookmarkStatus();
        setGraphDictionary([], null);
        resetGraphThemes();
        recents = null;
        taskFilter = undefined;
        backlinksPreferences = undefined;
        detachDocumentCommands?.();
        detachDocumentCommands = undefined;
        closeFenceWindow();
        closeExtensionWindow();
        setFenceHosting(null);
        detachThemeEvents?.();
        detachThemeEvents = undefined;
        detachTaskCommands?.();
        detachTaskCommands = undefined;
        detachBookmarkCommands?.();
        detachBookmarkCommands = undefined;
        detachPasteCommands?.();
        detachPasteCommands = undefined;
        detachSpellingCommands?.();
        detachSpellingCommands = undefined;
        detachBacklinksCommands?.();
        detachBacklinksCommands = undefined;
        detachJournalCommands?.();
        detachJournalCommands = undefined;
        detachInstallCommands?.();
        detachInstallCommands = undefined;
        detachShareCommands();
        detachShareCommands = () => {};
        detachTemplateCommands?.();
        detachTemplateCommands = undefined;
        detachProtectionCommands?.();
        detachProtectionCommands = undefined;
        detachFrontmatterCommands?.();
        detachFrontmatterCommands = undefined;
        // Order matters: the session locks (committing pending plaintext) before the store drops
        // its projections, so a graph switch never strands unwritten protected work.
        setActiveProtectionStatus(null);
        protection?.dispose();
        protection = undefined;
        protectedStore?.dispose();
        protectedStore = undefined;
        settingProtectionPassphrase = null;
        unlockingProtection = null;
        protectionPasskeyBound = false;
        detachAssetCommands?.();
        detachAssetCommands = undefined;
        // The Lightbox shows this graph's images, whose addresses go with it.
        closeLightbox();
        detachTabCommands?.();
        detachTabCommands = undefined;
        detachAssetViewers?.();
        detachAssetViewers = undefined;
        // A dialog still waiting on an answer would leave its Command pending forever.
        askingDelete?.answer({ action: "cancel", include: false });
        // Last, and awaited: the session disposes the store, the root document and the cache only
        // after this resolves (graph-session.ts runs session teardown before the open's resources),
        // so the bookmark writes made before the close land in this graph. The wait is bounded by
        // CLOSE_WAIT_MS. A write still queued then is refused, and its caller is told.
        await bookmarkWrites;
    }

    onMount(() => {
        session = createGraphSession(graphId);
        if (dev) {
            (
                window as unknown as {
                    __etherpkWorkspaceLifecycle?: {
                        graphId: string;
                        disposed(): boolean;
                        publishedGraph(): string | null;
                    };
                }
            ).__etherpkWorkspaceLifecycle = {
                graphId,
                disposed: () => session.isDisposed(),
                publishedGraph: () =>
                    currentWorkspaceServices()?.graphId ?? null,
            };
        }
        window.addEventListener("pagehide", flushPersistence);
        document.addEventListener("visibilitychange", keepEditsWhenHidden);
        window.addEventListener("beforeunload", askBeforeLosingEdits);
        session.own(disposeWorkspaceResources);
        session.own(guardLeaving(saveBeforeLeaving));
        // A bookmark that arrives from another device for a page protected here goes too.
        session.own(subscribeBookmarks(() => protectedBookmarks.schedule()));
        session.own(() => protectedBookmarks.dispose());
        // The size each picture of this graph was last drawn at, kept across sessions so the
        // editor holds a picture's space before it has decoded (image-footprints.ts).
        const footprints = browserImageFootprints(graphId);
        setActiveImageFootprints(footprints);
        session.own(() => {
            releaseActiveImageFootprints(footprints);
            footprints.dispose();
        });
        // The bullets folded in this graph's documents, kept on this device (ADR 0191).
        const folds = browserFoldMemory(graphId);
        setActiveFoldMemory(folds);
        session.own(() => {
            releaseActiveFoldMemory(folds);
            folds.dispose();
        });
        // Where each Mind Map of this graph was left, and its folds, are kept under the graph (map-device-memory.ts).
        setMapMemoryGraph(graphId);
        session.own(() => {
            releaseMapMemoryGraph(graphId);
            // The last copy made on a map is kept in memory for a menu's Paste (map-carried.ts): it goes with the graph.
            rememberCarried("", "keys");
        });
        // Spell Check (ADR 0095). One service for the tab, opened on this graph while the device
        // preference is on (closed, it neither downloads nor holds a dictionary); it hears the
        // Graph Dictionary's words, reports downloads on the activity rail, and tries a failed
        // download again when the connection returns.
        const spell = getBrowserSpellService();
        setActiveSpellService(spell);
        const followPreference = (enabled: boolean) => (enabled ? spell.open(graphId) : spell.close());
        followPreference(isSpellCheckEnabled());
        const stopSpellPreference = subscribeSpellCheck(followPreference);
        const stopSpellWords = subscribeGraphDictionary((words) => spell.setWords(words));
        const stopSpellNotices = bindSpellingNotices(spell);
        const retrySpelling = () => spell.retry();
        window.addEventListener("online", retrySpelling);
        session.own(() => {
            window.removeEventListener("online", retrySpelling);
            stopSpellPreference();
            stopSpellWords();
            stopSpellNotices();
            spell.close();
            setActiveSpellService(null);
        });
        const stopRecoveries = subscribeStorageRecoveries((all) => (storageRecovery = all));
        // Sign-out and Disconnect in any tab of this Client end this graph's sync too.
        const stopAccountSignals = onAccountSignal((signal) => {
            if (signal.type === "ended") endSyncFromElsewhere(signal.reason, signal.serverOrigin);
        });
        window.addEventListener("storage", watchSyncConnections);
        window.addEventListener("storage", followCopyExclusions);
        session.own(() => {
            stopAccountSignals();
            window.removeEventListener("storage", watchSyncConnections);
            window.removeEventListener("storage", followCopyExclusions);
        });
        // The sync status reads the browser's online flag; a refused write is tried again when the
        // connection returns and when the person comes back to the tab, which is when a plan
        // restarted in another tab usually shows. The relay reconnects at the same two moments
        // rather than when its backoff, up to 30 seconds by then, runs out: a phone that slept may
        // have missed the network coming back.
        const followOnline = () => {
            refreshSyncIndicator();
            if (navigator.onLine) {
                serverGraph?.reconnectNow();
                serverGraph?.retryRefused();
                void sendQueuedUploads();
                resumeMirrorAfterOutage();
                // Quick Notes held while offline go into the journal now (ADR 0230).
                void drainQuickNotes();
                if (phase === "error" && openFailedUnreachable) void retryOpen();
            }
        };
        const retryWhenVisible = () => {
            if (document.visibilityState !== "visible") return;
            serverGraph?.reconnectNow();
            serverGraph?.retryRefused();
            void sendQueuedUploads();
        };
        window.addEventListener("online", followOnline);
        window.addEventListener("offline", followOnline);
        document.addEventListener("visibilitychange", retryWhenVisible);
        // A Task Reference pasted into the address bar of a tab already showing its document
        // changes only the fragment, which is no navigation: the task is found from here. The
        // address itself names the document; the route's params would not, since the Visit
        // engine moves between documents by shallow history entries.
        const followTaskFragment = () => {
            if (phase !== "ready") return;
            const reference = parseTaskReference(location.href);
            if (reference) void revealReferencedTask(reference);
        };
        window.addEventListener("hashchange", followTaskFragment);
        session.own(() => {
            window.removeEventListener("online", followOnline);
            window.removeEventListener("offline", followOnline);
            window.removeEventListener("hashchange", followTaskFragment);
            document.removeEventListener("visibilitychange", retryWhenVisible);
            syncIndicatorSettle?.dispose();
            syncIndicatorSettle = null;
        });
        (async () => {
            await tick();
            await runBuild();
        })();
        return () => {
            stopRecoveries();
            indexingIndicator.dispose();
            void session.dispose();
        };
    });
</script>

<svelte:head><title>EtherPK — graph</title></svelte:head>

<WorkspaceOpenState
    {phase}
    {loadingStep}
    {indexed}
    {message}
    {missing}
    {settingUp}
    {setupError}
    {granting}
    {grantError}
    {shareWaiting}
    {shareLanded}
    accessLost={accessLostNotice}
    downloading={downloadingUnsent}
    downloadError={unsentDownloadError}
    ondownload={() => void downloadUnsentChanges()}
    {folderLost}
    ongrant={() => void (folderLost ? rechooseFolder() : grantAccess())}
    onback={() => void queueHistoryWrite(() => goto("/dashboard"))}
    onretry={() => void retryOpen()}
    onsetup={() => void setUpHere()}
    {returnPath}
    heldCopyUnsent={heldCopyUnsent?.unsent.length ?? null}
    heldCopyDownloaded={heldCopyUnsent?.downloaded ?? false}
    {removingHeldCopy}
    {removeHeldCopyError}
    onremoveheldcopy={() => void removeHeldCopy()}
    ondownloadheldcopy={downloadHeldCopyUnsent}
    onkeepheldcopy={keepHeldCopy}
/>

{#if phase === "needs-unlock" && graphServerOrigin}
    {#if unlockWith === "passcode"}
        <DevicePasscodeDialog
            mode="unlock"
            ondone={afterUnlock}
            onclose={() => queueHistoryWrite(() => goto("/dashboard"))}
            onforgotten={afterPasscodeForgotten}
        />
    {:else}
        <UnlockDialog serverOrigin={graphServerOrigin} onunlocked={afterUnlock} onclose={() => queueHistoryWrite(() => goto("/dashboard"))} />
    {/if}
{:else if passcodeOffer}
    <DevicePasscodeDialog
        mode="set"
        intro={passcodeOffer.intro}
        dismissLabel={passcodeOffer.dismissLabel}
        ondone={() => (passcodeOffer = null)}
        onclose={() => (passcodeOffer = null)}
    />
{/if}

{#if offerDuplicateReview && duplicateNames}
    <DuplicateNamesDialog
        names={duplicateNamesAtOpen}
        onreview={() => {
            if (!duplicateNames) return;
            duplicateNames.noticeDismissed = true;
            duplicateNames.requestReveal();
            openGraphSettings("maintenance");
        }}
        onclose={() => {
            if (duplicateNames) duplicateNames.noticeDismissed = true;
        }}
    />
{/if}

<!-- The Context Menu is hosted once here so a right-click anywhere in the workspace — including
     dockview's tab DOM, which we do not render — can raise it without owning a popup. -->
<ContextMenu />

<!-- Said once per device, never on a timer: this is a fixed property of the browser, and
     there is nothing the user can do about it (ADR 0041 §4). -->

{#if searchController}
    <SearchModal controller={searchController} />
{/if}

{#if settingProtectionPassphrase}
    <SetProtectionPassphraseDialog
        concept={settingProtectionPassphrase.concept ?? undefined}
        onset={async (passphrase) => {
            const pending = settingProtectionPassphrase;
            await protection?.enable(passphrase);
            void refreshProtectionRecord();
            settingProtectionPassphrase = null;
            // Enabling leaves the graph unlocked, so the action that triggered this can run
            // straight away rather than making the user pick the menu item a second time.
            pending?.then?.();
        }}
        onclose={() => (settingProtectionPassphrase = null)}
    />
{/if}

{#if protectingDraft}
    <ConfirmDialog
        open={true}
        title={`Create “${protectingDraft}” and protect it?`}
        message={`“${protectingDraft}” has no page yet. EtherPK creates the page when you first type in it. To protect it now, EtherPK creates an empty page and encrypts it. Anything you add after that is protected.`}
        confirmLabel="Create and protect"
        onconfirm={() => {
            const concept = protectingDraft;
            protectingDraft = null;
            if (concept) void startProtect(concept, { create: true });
        }}
        oncancel={() => (protectingDraft = null)}
    />
{/if}

{#if protectingPublic}
    <ConfirmDialog
        open={true}
        title="Withdraw from publishing and protect?"
        message={protectingPublicMessage(protectingPublic)}
        confirmLabel="Withdraw and protect"
        destructive={true}
        onconfirm={() => {
            const pending = protectingPublic;
            protectingPublic = null;
            if (!pending || !store) return;
            void setDocumentPublishing(store, pending.concept, { public: null, publications: null })
                .then(() => startProtect(pending.concept, { withdrawn: true }))
                .catch((error: unknown) => notify(`Could not withdraw ${pending.concept}: ${error instanceof Error ? error.message : String(error)}`));
        }}
        oncancel={() => (protectingPublic = null)}
    />
{/if}

{#if unlockingProtection}
    <UnlockProtectionDialog
        hasPasskey={unlockingProtection.hasPasskey}
        onpassphrase={async (passphrase) => {
            const pending = unlockingProtection;
            await protection?.unlock(passphrase);
            unlockingProtection = null;
            pending?.then?.();
        }}
        onpasskey={async () => {
            const pending = unlockingProtection;
            const key = await unlockWithPasskey(
                graphId,
                protection?.fingerprint ?? null,
            );
            protection?.unlockWithKey(key);
            unlockingProtection = null;
            pending?.then?.();
        }}
        onclose={() => (unlockingProtection = null)}
    />
{/if}

{#if renaming}
    <RenameDocumentDialog
        concept={renaming.concept}
        plan={renaming.plan}
        pageless={renaming.pageless}
        busy={renaming.busy}
        error={renaming.error}
        initialName={renaming.initialName}
        scopeRows={renaming.scopeRows}
        pageStatus={renaming.pageStatus}
        onpreview={(candidate) => {
            const current = renaming;
            if (current) void refreshRenamePlan(current.concept, candidate);
        }}
        onconfirm={(next, strategy, scopes) => void confirmRename(next, strategy, scopes)}
        oncancel={dismissRename}
    />
{/if}

{#if linkRenaming}
    {#key linkRenaming.id}
        <LinkRenameDialog
            rows={linkRenaming.rows}
            busy={linkRenaming.busy}
            replace={linkRenaming.replace ? { replaced: linkRenaming.replace.replaced, notice: linkRenaming.replace.notice, onoutside: replaceOutsideLinks } : undefined}
            onconfirm={(choices) => void confirmLinkRenames(choices)}
            onclose={dismissLinkRenames}
        />
    {/key}
{/if}

{#if deleting}
    <ConfirmDialog
        open={true}
        title="Delete this document?"
        message={deleteDocumentMessage(deleting.concept, deleting.references, graphKeptDays)}
        confirmLabel="Delete"
        destructive={true}
        onconfirm={() => void confirmDelete()}
        oncancel={() => (deleting = null)}
    />
{/if}

{#if deletingIncluded}
    <ConfirmDialog
        open={true}
        title="Used as an include"
        message={deleteRefusedAsIncludeMessage(deletingIncluded.concept, deletingIncluded.publications)}
        confirmLabel="OK"
        hideCancel={true}
        onconfirm={() => (deletingIncluded = null)}
        oncancel={() => (deletingIncluded = null)}
    />
{/if}

{#if askingDelete}
    {@const asked = askingDelete}
    <FileDeleteDialog
        question={asked.question}
        onanswer={(answer) => asked.answer(answer)}
        onopendocument={(concept) => {
            asked.answer({ action: "cancel", include: false });
            void openConcept(concept);
        }}
    />
{/if}

{#if addressDialogOpen}
    <PageAddressDialog ongo={goToPagePath} onclose={() => (addressDialogOpen = false)} />
{/if}
{#if shortcutsDialogOpen}
    <KeyboardShortcutsDialog bindings={keybindingTable.bindings} onclose={() => (shortcutsDialogOpen = false)} />
{/if}

{#if shareDialog}
    <InviteDialog
        api={shareDialog.api}
        {graphId}
        graphName={graphDisplayName || undefined}
        heldKey={shareDialog.heldKey}
        ownEmail={shareDialog.access.ownEmail}
        inviteeNeeds={shareDialog.access.inviteeNeeds}
        onclose={(result) => {
            shareDialog = null;
            if (result) notify(`Invite sent to ${result.sentTo}.`);
        }}
    />
{/if}

<SidebarClosePrompt {sidebars} />

{#if phase === "ready"}
    <QuickNoteDialog
        open={quickNoteOpen}
        onclose={() => (quickNoteOpen = false)}
        device={quickNoteDevice}
        deliver={(note) => quickNotes().deliver(note)}
        addFromHere={(note) => quickNotes().addFromHere(note)}
        discard={(note) => quickNotes().discard(note)}
        shared={quickNotesShared}
        focusBox={quickNoteFocusBox}
        onopenjournal={openQuickNoteInJournal}
    />
{/if}

{#if resetDialogOpen}
    <ConfirmDialog
        open={true}
        {...RESET_WORKSPACE_PROMPT}
        onconfirm={() => void resetWorkspace()}
        oncancel={() => (resetDialogOpen = false)}
    />
{/if}

{#if folderPathPrompt && fsFolderName !== undefined}
    <GraphFolderPathDialog
        folderName={fsFolderName}
        skippable={folderPathPrompt.skippable}
        onsave={answerFolderPath}
        onclose={() => answerFolderPath(null)}
    />
{/if}

{#if statusDialogOpen && status.shown}
    <GraphStatusDialog {status} actions={statusActions} onclose={() => (statusDialogOpen = false)} />
{/if}

{#if graphSettingsDialog}
    <GraphSettingsDialog
        {graphId}
        name={graphSettingsDialog.name}
        settings={graphSettingsDialog.settings}
        storageInfo={graphSettingsDialog.storage}
        versionHistory={versionHistoryService() ?? null}
        {graphOwner}
        onstoragechanged={() => void refreshGraphSettingsStorage()}
        {indexPersisted}
        {indexPersistenceBlocked}
        indexProgress={indexed}
        onrebuildindex={rebuildIndex}
        extensions={extensionHost}
        {extensionDirectory}
        {installedSync}
        templates={() => graphIndex?.templates() ?? Promise.resolve([])}
        tab={graphSettingsDialog.tab}
        onshare={shareAccess
            ? () => {
                  // Close Settings first, as the mirror's folder picker does: two stacked
                  // modals fight over focus and Escape.
                  closeGraphSettings();
                  void shareGraph();
              }
            : null}
        nameHelp={isServerStore
            ? "Changes the graph name for all members."
            : "Changes the display name only - the folder on disk keeps its name."}
        folderPath={!isServerStore && fsFolderName !== undefined && !isNativeFolder(openFolder)
            ? {
                  path: readGraphFolderPath(graphId) ?? "",
                  folderName: fsFolderName,
              }
            : null}
        mirror={isServerStore
            ? {
                  status: shownMirrorStatus(),
                  heldElsewhere: mirrorHeldElsewhere,
                  supported: canPickFolder(),
                  onenable: () => {
                      // Close Settings first, as protection setup does: the folder picker is a
                      // native dialog, and a non-empty folder asks for confirmation in a modal of
                      // its own - two stacked modals fight over focus and Escape.
                      closeGraphSettings();
                      void enableMirror();
                  },
                  onsync: () => void mirror?.sync(),
                  onstop: () => {
                      closeGraphSettings();
                      void stopMirror();
                  },
                  onresume: () => void reconnectMirror(),
                  excludeProtected: copyExclusions.mirror,
                  onexcludeprotected: (exclude) => setCopyExclusion("mirror", exclude),
                  exportGraph: {
                      estimate: exportEstimate,
                      running: exportRunning,
                      pending: pendingExport
                          ? {
                                skipped: pendingExport.report.skipped,
                                missingAssets: pendingExport.report.missingAssets,
                                onkeep: () => void keepPendingExport(),
                                ondiscard: () => void discardPendingExport(),
                            }
                          : null,
                      leftover: exportLeftover
                          ? {
                                size: exportLeftover.size,
                                onremove: () => void removeExportLeftover(),
                            }
                          : null,
                      savePicker: saveFilePickerAvailable(),
                      excludeProtected: copyExclusions.export,
                      onexcludeprotected: (exclude) => setCopyExclusion("export", exclude),
                      onexport: () => void startExport(),
                  },
              }
            : null}
        agents={agentsTabProps()}
        agentsSubTab={graphSettingsDialog.agentsSubTab}
        publish={publishTabProps()}
        duplicateNames={duplicateNames}
        formatting={formattingScan && !useMobile
            ? {
                  session: formattingScan,
                  backup: isServerStore
                      ? "export"
                      : fsFolderName !== undefined
                        ? "folder"
                        : "none",
                  // Settings closes and the page opens; its View's address drops the settings
                  // param, so Back returns to Maintenance with the results intact.
                  onopenpage: (concept, line) => {
                      openViewFromSettings(conceptView(concept));
                      revealLine(concept, line);
                  },
              }
            : null}
        spelling={{
            service: getBrowserSpellService(),
            dictionaryHost: dictionaryHostLabel(dictionaryBaseUrl()),
        }}
        protection={protection
            ? {
                  isConfigured: protection.isConfigured,
                  isUnlocked: protection.isUnlocked,
                  lockSettings: readLockSettings(),
                  canBindPasskey: passkeysAvailable(),
                  hasPasskey: protectionPasskeyBound,
                  onsettings: (next) => {
                      writeLockSettings(next);
                      // The Protected Documents View says when the graph locks by itself.
                      notifyProtectionChanged();
                  },
                  onsetup: () => {
                      // Close Settings first: the set-passphrase dialog is a modal of its own, and
                      // two stacked modals fight over focus and Escape.
                      closeGraphSettings();
                      settingProtectionPassphrase = {
                          concept: null,
                          then: null,
                      };
                  },
                  onbindpasskey: bindProtectionPasskey,
                  onunbindpasskey: unbindProtectionPasskey,
                  onchangepassphrase: async (current, next) => {
                      await protection?.changePassphrase(current, next);
                      void refreshProtectionRecord();
                  },
              }
            : null}
        onchangetab={(tab) => {
            writeSettingsTab(graphId, tab);
            moveSettingsTab(tab);
            if (tab === "mirror") void refreshExportTab();
        }}
        onresetworkspace={() => {
            // The reset's own address has no Settings in it, so the modal goes with the Layout.
            graphSettingsDialog = null;
            settingsShowToken += 1;
            void resetWorkspace();
        }}
        onsave={saveGraphSettings}
        onclose={closeGraphSettings}
    />
{/if}

{#if publishingDocument}
    <PublishDocumentDialog
        concept={publishingDocument.concept}
        isProtected={publishingDocument.isProtected}
        current={publishingDocument.current}
        loadPublications={loadPublications}
        onsave={async (next) => {
            if (!store || !publishingDocument) return;
            await setDocumentPublishing(store, publishingDocument.concept, {
                public: next.isPublic ? true : null,
                publications: next.publications,
            });
        }}
        onopensettings={() => {
            publishingDocument = null;
            openGraphSettings("publish");
        }}
        onclose={() => (publishingDocument = null)}
    />
{/if}

{#if addingFrontmatter}
    <AddFrontmatterDialog
        concept={addingFrontmatter.concept}
        choices={addingFrontmatter.choices}
        initial={addingFrontmatter.initial}
        onadd={(keys) => addFrontmatter(addingFrontmatter!.concept, keys)}
        onclose={closeAddFrontmatter}
    />
{/if}

{#if mirrorTakeover?.kind === "confirm"}
    {@const takeover = mirrorTakeover}
    <ConfirmDialog
        open={true}
        title={takeover.title}
        message={takeover.message}
        confirmLabel={takeover.confirmLabel}
        destructive={takeover.destructive}
        onconfirm={() =>
            void startMirror(takeover.handle, takeover.folder, {
                announce: true,
            })}
        oncancel={() => (mirrorTakeover = null)}
    />
{:else if mirrorTakeover?.kind === "refuse"}
    <!-- A folder that already belongs to a folder graph or another graph's mirror is never taken
         over: confirming would delete that graph's files. The way forward is another folder. -->
    <ConfirmDialog
        open={true}
        title={mirrorTakeover.title}
        message={mirrorTakeover.message}
        confirmLabel="Choose another folder"
        onconfirm={() => {
            mirrorTakeover = null;
            void enableMirror();
        }}
        oncancel={() => (mirrorTakeover = null)}
    />
{/if}

<!-- Back and Forward after the toolbar's heading, where the window has no buttons for them, and
     then the page's address, which such a window does not show either. -->
{#snippet toolbarHistory()}
    <PageHistoryButtons keybindings={keybindingTable} onstep={(step) => void commandRegistry?.execute(historyStepCommand(step))} />
{/snippet}
{#snippet toolbarAddress()}
    <PageAddressField bind:this={addressField} small asText floatingError ongo={goToPagePath} />
{/snippet}

<!-- The presenter is chosen by viewport. Desktop: a toolbar + the dockview host
     (which must exist whenever ready & desktop). Mobile: the self-contained
     MobilePresenter, which carries its own chrome (drawer toggles + tab strip),
     so the desktop toolbar is not rendered. -->
<div class="workspace" class:hidden={phase !== "ready"} style={workspaceStyle}>
    {#if !useMobile}
        <WorkspaceToolbar
            ontoggleleft={() => toggleSidebar("left")}
            ontoggleright={() => toggleSidebar("right")}
            leftLabel={sidebars.toggleLabel("left")}
            rightLabel={sidebars.toggleLabel("right")}
            heading={toolbarHeading}
            indexing={indexingIconShown}
            actions={toolbarActions}
            history={addressInToolbar ? toolbarHistory : undefined}
            address={addressInToolbar ? toolbarAddress : undefined}
        />
        <!-- The Activity Bar stands beside the Layout, on the Primary Sidebar's side, and stays
             while that Sidebar is collapsed (ADR 0198). -->
        <div class="layout-row" class:primary-right={activityBar?.side === "right"}>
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
            <div
                bind:this={container}
                data-testid="workspace-layout"
                class="layout"
            ></div>
        </div>
    {:else}
        <div class="layout" data-testid="workspace-mobile">
            {#if controller && mobileRenderer}
                <MobilePresenter
                    {controller}
                    renderer={mobileRenderer}
                    markFor={tabMarkFor}
                    favouriteFor={tabIsFavourite}
                    {sidebars}
                />
            {/if}
        </div>
    {/if}
</div>

<!--
    Only a choice settles which version is kept, so the prompt cannot be dismissed: no close button,
    no Escape, no backdrop click (`closeOnBackdrop={false}`).
-->
{#if conflict}
    <Dialog
        open={true}
        title="External change"
        testId="graph-conflict"
        closeOnBackdrop={false}
        busy={resolvingConflict}
        busyReason="Saving your choice…"
    >
        {#snippet body()}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">
                "{conflict?.target}" changed on disk while you have unsaved edits. Keep your version, or take the version from disk?
            </p>
            {#if conflictError}
                <p class="text-sm text-red-600 dark:text-red-400" role="alert" data-testid="conflict-error">{conflictError}</p>
            {/if}
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                data-testid="conflict-keep-mine"
                class="gk-button"
                onclick={() => resolve("keep-mine")}>Keep mine</button
            >
            <button
                type="button"
                data-testid="conflict-take-disk"
                class="gk-button"
                onclick={() => resolve("take-disk")}>Take disk</button
            >
        {/snippet}
    </Dialog>
{/if}

<style>
    .workspace {
        position: fixed;
        /* The route layout sets the top: the app header, plus the Demo Graph bar when there is one. */
        inset: var(--workspace-top, 3.5rem) 0 0 0;
        display: flex;
        flex-direction: column;
        background: var(--gk-surface-1);
    }
    .workspace.hidden {
        display: none;
    }
    .layout {
        position: relative;
        /* `clip`, NOT `hidden` — the shell is a viewport, never a scroller, and this is where
           that rule is written down (compass-theme.css and MobilePresenter's `.content` follow
           it for the boxes inside).

           An `overflow: hidden` box is still a scroll container: the user cannot scroll it, but
           anything that scrolls a descendant into view can. CodeMirror scrolls a caret into
           view by walking up from its own scroller, moving every box that has overflow to
           scroll and stopping only at the first fixed or sticky ancestor — which here is
           `.workspace`, and is why the page itself never moved. So ONE overhanging child
           anywhere in the dockview shell (a stale panel position, an open popover) was enough
           for landing the caret on a [[Task]] or [[Search]] result to drag the whole workspace
           up: tab strips and both sidebars scrolled off the top, and the shell's own background
           left as a gap at the bottom of the viewport.

           `clip` clips exactly as `hidden` did while leaving the box with no scrolling area to
           move, so the shell cannot be displaced by any path — a landing, a keystroke, or the
           browser revealing a focused element. It is also `visible`, not `hidden`, wherever it
           is unsupported, so a browser without it spills rather than silently clips.
           See tests-client/workspace-shell-clip.test.ts. */
        overflow: clip;
        flex: 1;
        min-height: 0;
        min-width: 0;
    }
    /* The Activity Bar and the Layout, side by side, the bar on the Primary Sidebar's side. */
    .layout-row {
        display: flex;
        flex: 1;
        min-height: 0;
    }
    .layout-row.primary-right {
        flex-direction: row-reverse;
    }
</style>
