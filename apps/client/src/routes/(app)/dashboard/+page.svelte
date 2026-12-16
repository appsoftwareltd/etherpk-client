<script lang="ts">
    /**
     * The knowledge-graph picker: list the graphs this browser knows, open one, create a
     * Folder graph from a folder, or create/join a synced (Server-backed, E2EE) graph. Backend
     * is fixed at creation (ADR 0007).
     *
     * Two tabs: Graphs, and Sync (`?tab=sync`). A device can hold connections to several Sync
     * Servers at once (ADR 0111), and this page shows them all: the Graphs tab has a group per
     * server, and the Sync tab a sub-tab per server (`&server=<host>`) with its account, its keys
     * and its copies in this browser. No server is "the current one": each is a SyncServerView,
     * and every action names the server it acts on. Folder graphs belong to no server.
     */
    import { STORAGE_LIMIT_OF, THIS_PLACE, THIS_PLACE_START } from "#lib/native/place.js";
    import { onMount, tick, untrack } from "svelte";

    import { dev } from "$app/env";
    import { afterNavigate, goto } from "$app/navigation";
    import { queueHistoryWrite } from "#lib/navigation/history-writes.js";
    import { page } from "$app/state";
    import * as env from "$app/env/public";
    import AgentsSettingsTabs from "#lib/extensions/AgentsSettingsTabs.svelte";
    import { RELEASE_VERSION } from "#lib/release.js";
    import { managedSyncOrigin } from "#lib/sync/sync-deployment.js";
    import { headlessClientPackage, type AgentsTabProps } from "#lib/sync/ui/agents-tab.js";
    import AgentsMcpTab from "#lib/sync/ui/AgentsMcpTab.svelte";
    import {
        type DeviceStorageReport,
        type DirectoryAdapter,
        type GraphRecord,
        type GraphSettings,
        type ServerGraphScope,
        type StorageRecovery,
        STORAGE_RECOVERY_FOOTNOTE,
        STORAGE_RECOVERY_INSTALL_LINE,
        STORAGE_RECOVERY_HEADLINE,
        STORAGE_RECOVERY_INTRO,
        acknowledgeStorageRecoveries,
        createIdbGraphRegistry,
        applyGraphOrder,
        createIdbGraphStoragePort,
        type FileHandle,
        type FolderHandle,
        canPickFolder,
        directoryAdapterFor,
        isFolderLost,
        isFolderOnDisk,
        pickFolder,
        treeAdapterFor,
        browserAsksBeforePersisting,
        describeDeviceStorage,
        ensurePermission,
        ensurePersistentStorage,
        getLastGraphId,
        isPickerCancel,
        readGraphSettings,
        PLACEHOLDER_SYNCED_GRAPH_NAME,
        registerSyncedGraphOnDevice,
        sanitizeGraphSettings,
        storageRecoveryItems,
        subscribeStorageRecoveries,
        withCachedToolbarColor,
        writeGraphSettings,
    } from "#lib/storage/index.js";
    import { addListedGraphs } from "#lib/storage/synced-graphs-on-device.js";
    import { graphUrl } from "#lib/navigation/document-url.js";
    import { graphAddressOf, graphsSharingAnAddress } from "#lib/navigation/graph-address.js";
    import { chosenGraphState } from "#lib/workspace/chosen-graph.js";
    import { releaseFolder } from "#lib/storage/release-folder.js";
    import { describeChosenFolderFailure } from "#lib/workspace/folder-open-copy.js";
    import { lostFolderOf } from "#lib/workspace/lost-folder-copy.js";
    import { openChosenFolder } from "#lib/workspace/open-chosen-folder.js";
    import { examineChosenFolder, registerPlainFolder } from "#lib/plain/choose-folder.js";
    import { type FolderIntent, routeChosenFolder } from "#lib/plain/chosen-folder-route.js";
    import { type FolderChoice, type FolderProbe, probeFolder } from "#lib/plain/classify-folder.js";
    import type { ImportFormat } from "#lib/import/types.js";
    import { chosenPlainFolderState, plainFolderUrl } from "#lib/plain/plain-address.js";
    import type { PlainFolderRecord } from "#lib/plain/plain-folder-registry.js";
    import type { PlainFoldersListing } from "#lib/plain/plain-folders-section.js";
    import { createIdbPlainFolderRegistry } from "#lib/plain/plain-folder-registry-idb.js";
    import OpenFolderDialog from "#lib/plain/ui/OpenFolderDialog.svelte";
    import MirrorFolderDialog from "#lib/plain/ui/MirrorFolderDialog.svelte";
    import type { MirrorMarker } from "#lib/storage/synced/mirror-marker.js";
    import PlainFoldersSection from "#lib/plain/ui/PlainFoldersSection.svelte";
    import { forgetFileEditors } from "#lib/plain/file-editors.js";
    import { idbUnsavedCopyBackend } from "#lib/plain/unsaved-copies.js";
    import { forgetRemoteImageTrust } from "#lib/plain/remote-images.js";
    import { LOCAL_LAYOUT_KEY_PREFIX } from "#lib/layout/store.js";
    import { readKnownGraphFolders } from "#lib/storage/folder-ownership.js";
    import { carriesFiles, dropRefusal, droppedHandle } from "#lib/plain/dropped-entry.js";
    import { launchedFiles } from "#lib/plain/launched-file.svelte.js";
    import {
    } from "#lib/storage/synced/mirror-takeover.js";
    import { deleteAssetCopies } from "#lib/storage/synced/asset-copies.js";
    import {
        discardIndexPool,
        discardUnlistedIndexPools,
    } from "#lib/document/index-pool-discard.js";
    import {
        accountIdentityFingerprint,
        inspectInvite,
        publishedIdentity,
        savePin,
        type InviteCheck,
        clearSyncAccount,
        createAccountKeys,
        createSyncApi,
        defaultCustomSyncUrl,
        defaultServerForNewGraph,
        ensureGraphKeys,
        forgetSyncConnection,
        isManagedSyncConfigured,
        listSyncConnections,
        managedSyncBaseUrl,
        readLastNewGraphServer,
        readSyncAccount,
        rememberNewGraphServer,
        saveCustomSyncConnection,
        saveManagedSyncConnection,
        syncServerName,
        syncTabName,
        getVaultWrapKey,
        lockVault,
        type ResolvedSyncConnection,
        acceptInvite as acceptInviteFlow,
        inviteGraphName,
        type PendingInvite,
        regenerateRecoveryCode,
        type RecoveryCodeRegeneration,
        createGraphNamePublisher,
        renameSyncedGraph,
        openSyncedGraphMetaSession,
        openHeldVault,
        resolveSyncedGraphConnection,
        type SyncedMetaSession,
        type SyncedMetaSessionDeps,
        deleteGraphCache,
        graphCacheHolds,
        type SyncApi,
        SyncApiError,
        SYNC_CONNECTIONS_CHANGED_EVENT,
        SYNC_CONNECTIONS_STORAGE_KEY,
        VaultLockedError,
        UnlockCancelledError,
        VaultExistsError,
        MissingGraphKeyError,
        collectKeyHandouts,
        prepareKeyReplacement,
        syncApiFor,
        devicePasscode,
        DevicePasscodeLockedError,
        type DevicePasscodeState,
        type HandoutOutcome,
        type KeyReplacementResult,
        type PreparedKeyReplacement,
    } from "#lib/sync/index.js";
    import {
        NEW_GRAPH_PARAM,
        type SyncPlusOfferTerms,
        NEW_GRAPH_SYNCED,
        formatBytes,
        safeReturnPath,
    } from "@appsoftwareltd/etherpk-shared";
    import {
        returnHereSignedIn,
    } from "#lib/auth/sign-in-links.js";
    import {
        EnvelopeError,
        fingerprint,
        type GraphKeyring,
        type KeyVault,
        type PublicIdentity,
    } from "#lib/crypto/index.js";
    import { inviteeNeedsOf, vaultKeyForInvite } from "#lib/sync/share-access.js";
    import { promptRecoveryCode, type PendingRecoveryCode } from "#lib/sync/recovery-code-prompt.js";
    import {
        recoveryCodeKeeper,
        recoveryCodeStorageOffer,
        type RecoveryCodeStorage,
    } from "#lib/sync/stored-recovery-code.js";
    import StoredRecoveryCodeDialog from "#lib/sync/ui/StoredRecoveryCodeDialog.svelte";
    import { describeSyncFailure } from "#lib/sync/sync-error-copy.js";
    import { describeConnectionCheckFailure, managedSyncAddressError } from "#lib/sync/connection-check.js";
    import InviteDialog from "#lib/sync/ui/InviteDialog.svelte";
    import AcceptInviteDialog from "#lib/sync/ui/AcceptInviteDialog.svelte";
    import VerifyMemberDialog from "#lib/sync/ui/VerifyMemberDialog.svelte";
    import { checkAccountIdentity, reportIdentityRepair } from "#lib/sync/ui/identity-check.js";
    import { describeRotation, rotateGraphKeyOnce } from "#lib/sync/ui/key-rotation.js";
    import UnlockDialog from "#lib/sync/ui/UnlockDialog.svelte";
    import DevicePasscodeDialog, {
        type DevicePasscodeDialogMode,
    } from "#lib/sync/ui/DevicePasscodeDialog.svelte";
    import { devicePasscodeState } from "#lib/sync/ui/device-passcode-state.svelte.js";
    import { devicePasscodeMarkDue } from "#lib/sync/device-passcode-notice.js";
    import DevicePasscodeSection from "#lib/workspace/DevicePasscodeSection.svelte";
    import ResetDialog from "#lib/sync/ui/ResetDialog.svelte";
    import TransferOwnershipDialog from "#lib/sync/ui/TransferOwnershipDialog.svelte";
    import RenameGraphDialog from "#lib/sync/ui/RenameGraphDialog.svelte";
    import GraphSettingsDialog from "#lib/sync/ui/GraphSettingsDialog.svelte";
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";
    import { delayedFlag } from "@appsoftwareltd/etherpk-shared/delayed";
    import {
        acceptUnlessUnsent,
        discardUnlessUnsent,
        saveUnsentChangesFile,
        staleCopyUnsentChanges,
        type UnsentDocument,
    } from "#lib/sync/unsent-changes.js";
    import ImportGraphDialog, {
        type ImportSyncTarget,
    } from "#lib/import/ui/ImportGraphDialog.svelte";
    import ImportToSyncPlusDialog, {
        type SyncPlusOfferButton,
    } from "#lib/import/ui/ImportToSyncPlusDialog.svelte";
    import {
        SYNC_PLUS_IMPORT_PARAM,
        SyncPlusImportRefusal,
        importToSyncPlusStep,
    } from "#lib/import/import-to-sync-plus.js";
    import {
        pendingSyncPlusImport,
        recordSyncPlusCopy,
    } from "#lib/import/sync-plus-import-store.svelte.js";
    import { sourceFilesOf } from "#lib/import/directory-handle-source.js";
    import { startImport } from "#lib/import/import-activity.js";
    import type { SourceFile } from "#lib/import/types.js";
    import { isRunning } from "#lib/activity/store.js";
    import {
        importMarkers,
        type ImportMarker,
    } from "#lib/import/import-marker.js";
    import { signInToEtherPK, signOutOfInstalledApp } from "#lib/auth/managed-sign-in.js";
    import { clearManagedAccessToken, freshManagedBearerToken } from "#lib/auth/managed-token.js";
    import { showNotice } from "#lib/activity/notices.js";
    import AppUpdateStatus from "#lib/native/AppUpdateStatus.svelte";
    import BuildStampLine from "@appsoftwareltd/etherpk-shared/build-stamp-line";
    import { RUNNING_BUILD } from "#lib/update/running-build.js";
    import DefaultAppSetting from "#lib/native/DefaultAppSetting.svelte";
    import { isNativeApp } from "#lib/native/bridge.js";
    import { storeRules } from "#lib/native/store-rules.js";
    import { leaveFor, linkOpening } from "#lib/native/links.js";
    import ExternalLinkMark from "@appsoftwareltd/etherpk-shared/external-link-mark";
    import { externalLinkNote } from "@appsoftwareltd/etherpk-shared";
    import { launchedFolder } from "#lib/plain/launched-folder.svelte.js";
    import { saveFailureReason } from "#lib/native/save-file.js";
    import type { GraphGripProps } from "#lib/workspace/GraphGrip.svelte";
    import { iconSvg } from "#lib/surface/icons.js";
    import GraphOrderList from "#lib/workspace/GraphOrderList.svelte";
    import GraphPickerRow from "#lib/workspace/GraphPickerRow.svelte";
    import KindIcons from "#lib/workspace/KindIcons.svelte";
    import { KINDS } from "#lib/workspace/workspace-heading.js";
    import { graphOrderOf, saveGraphOrder } from "#lib/workspace/graph-order-state.js";
    import InstallOffer from "#lib/install/InstallOffer.svelte";
    import AddFolderMenu from "#lib/workspace/AddFolderMenu.svelte";
    import SyncServerGroup, {
        type SyncServerGroupActions,
    } from "#lib/workspace/SyncServerGroup.svelte";
    import SyncServerForget from "#lib/workspace/SyncServerForget.svelte";
    import SyncServerSettings, {
        type SyncServerSettingsActions,
    } from "#lib/workspace/SyncServerSettings.svelte";
    import {
        SyncServerView,
        refusedCredential,
    } from "#lib/workspace/sync-server-view.svelte.js";
    import {
        AGENTS_ICON,
        FOLDER_GRAPHS_ICON,
        NOT_SET_ICON,
        SYNC_ICON,
    } from "#lib/workspace/graphs-page-icons.js";
    import { NOT_SYNCED_NOTE } from "#lib/workspace/graph-card.js";
    import { forgetGraphOnDevice } from "#lib/workspace/graph-device-memory.js";
    import { isDemoGraph } from "#lib/demo/demo-graph.js";
    import GraphChoicePanels from "#lib/workspace/GraphChoicePanels.svelte";
    import {
        FOLDER_UNAVAILABLE_NOTICE,
        graphChoicePanels,
        newSyncedGraphStep,
        type GraphChoiceAction,
    } from "#lib/workspace/graph-choice-panels.js";
    import {
        copyServer,
        countCopiesByServer,
        storedCopies,
        loadSyncedGraphViews,
        serverGroupVisible,
        LOCKED_GRAPH_NAME,
        lockedGraphDetails,
        syncTabSignInOnly,
        syncedRowName,
        namesToTake,
        unlabelledGraphsToRead,
        persistableGraphRecord,
        type SyncedGraphView,
        type SyncedMember,
    } from "#lib/workspace/graph-picker-helpers.js";
    import {
        agentsGraphChoices,
        agentsTabPropsFor,
        agentsTabPropsWithoutGraph,
        chosenAgentsGraph,
        readAgentsGraph,
        rememberAgentsGraph,
        type AgentsGraphChoice,
        type AgentsPickerLocal,
        type AgentsPickerServer,
        type AgentsTabContext,
    } from "#lib/workspace/graphs-page-agents.js";
    import { serverKeysLocked, syncedGroupRows } from "#lib/workspace/sync-server-rows.js";
    import { readGraphFolderPath } from "#lib/storage/fs/folder-path.js";
    import { leaveWelcomeClaim } from "#lib/welcome/welcome-claims-browser.js";

    const registry = createIdbGraphRegistry();
    const supported = canPickFolder();
    const managedSyncAvailable = isManagedSyncConfigured(env);
    const configuredCustomSyncUrl = defaultCustomSyncUrl(env);

    let graphs = $state<GraphRecord[]>([]);
    // The Demo Graph is listed apart from the graphs this browser owns (ADR 0069): a box of its
    // own below them, whatever its place in creation order, so a throwaway never sits above
    // real work and its Reset is not read as one more row's forget.
    const demoGraph = $derived(graphs.find((g) => isDemoGraph(g.id)) ?? null);
    const ordinaryGraphs = $derived(graphs.filter((g) => !isDemoGraph(g.id)));
    // The demo is offered until this browser has it; after that its row carries the reset.
    const demoAvailable = $derived(demoGraph === null);
    let status = $state("");
    let statusTone = $state<"info" | "error">("info");
    /**
     * The Sync Server just saved from the Sync tab, while "Connected to …" is the page's status: what
     * to do next (create a synced graph on it, or go back to the graph list) is offered beside it.
     * Null once the status says something else, or a page sent the person here to come back.
     */
    let savedServerNext = $state<string | null>(null);
    /** How this page's links to a Sync Server's own pages open, as a screen reader is told (external-link.ts). */
    const newTabNote = externalLinkNote(linkOpening("new-tab"));

    /** The page's tabs in the order they are shown, which is also the arrow keys' order. */
    const GRAPHS_PAGE_TABS = ["graphs", "sync", "agents", "device"] as const;
    type GraphsPageTab = (typeof GRAPHS_PAGE_TABS)[number];

    /**
     * Which tab shows: the graphs, the Sync settings, or what this device holds. Kept in the
     * address as `?tab=sync` or `?tab=device`, replaced rather than pushed, so Back leaves the
     * page rather than walking between tabs. Held here as well because a shallow `replaceState`
     * changes the address bar but not `page.url`; a real navigation to this page reads it back
     * from the address (`afterNavigate` below).
     */
    let activeTab = $state<GraphsPageTab>(tabIn(page.url));
    /** The sync tab's label, and its name in a message that sends a person there: "Sync+" where Managed Sync is offered. */
    const syncTab = syncTabName();
    /**
     * The Agents tab's Sync Server, by origin, for logging an agent's device in while there is no
     * graph to choose; the first when null.
     */
    let agentsServerOrigin = $state<string | null>(null);
    /**
     * The graph the Agents tab is about, as its picker names it. Starts on the one chosen in this
     * browser before; null leaves it to the graph opened last (graphs-page-agents.ts).
     */
    let agentsGraphPicked = $state<string | null>(readAgentsGraph());
    /**
     * Each folder graph's folder name, or null for one kept in the browser, which no agent can
     * reach. Asked of the handles when the list is read: telling the two apart is asynchronous.
     */
    let localFolders = $state.raw<Record<string, string | null>>({});
    /** The Sync tab's sub-tab as the address names it (`&server=`): a server's host, or `add`. */
    let requestedSyncPanel = $state<string | null>(
        page.url.searchParams.get("server"),
    );

    function tabIn(url: { readonly searchParams: Pick<URLSearchParams, "get"> }): GraphsPageTab {
        const tab = url.searchParams.get("tab");
        return tab === "sync" || tab === "agents" || tab === "device" ? tab : "graphs";
    }

    afterNavigate(({ to, shallow, type }) => {
        // This page's own shallow replaces run the navigation hooks since SvelteKit 3.
        if (shallow && type === "goto") return;
        if (!to?.url) return;
        activeTab = tabIn(to.url);
        requestedSyncPanel = to.url.searchParams.get("server");
    });

    /** One view per Sync Server this device holds (ADR 0111), in the order they were added. */
    let servers = $state.raw<SyncServerView[]>([]);
    /** The stored connections have been read: until then, no servers means "not known yet". */
    let connectionsRead = $state(false);
    /** Managed Sync, when this device holds a connection to it. */
    const managedServer = $derived(
        servers.find((server) => server.connection.kind === "managed") ?? null,
    );
    /** Managed Sync first, then the rest in the order they were added: the groups and sub-tabs alike. */
    const orderedServers = $derived(
        managedServer
            ? [
                  managedServer,
                  ...servers.filter((server) => server !== managedServer),
              ]
            : servers,
    );
    /** The server whose account stands for the device where one must: Managed Sync, else the first added. */
    const primaryServer = $derived(orderedServers[0] ?? null);
    /** The Sync tab's sub-tab: the one the address asks for when it exists, else the primary server, else Add. */
    const syncPanel = $derived.by((): SyncServerView | "add" => {
        if (requestedSyncPanel === "add") return "add";
        return (
            orderedServers.find(
                (server) => server.panelKey === requestedSyncPanel,
            ) ??
            primaryServer ??
            "add"
        );
    });

    function serverFor(
        origin: string | null | undefined,
    ): SyncServerView | null {
        return origin
            ? (servers.find((server) => server.origin === origin) ?? null)
            : null;
    }

    // Adding a Sync Server: Managed Sync's sign-in, or a custom server's address and access token.
    let connectionMode = $state<"managed" | "custom">(
        managedSyncAvailable ? "managed" : "custom",
    );
    let serverBaseUrl = $state(configuredCustomSyncUrl);
    let token = $state("");
    // What is wrong with each Custom server field, said at the field (rule 6).
    let syncUrlError = $state<string | null>(null);
    let syncTokenError = $state<{ message: string; tokensUrl?: string } | null>(
        null,
    );
    let syncSaving = $state(false);
    /** The add form offers Managed Sync: this Client offers it and the device does not hold it yet. */
    const addOffersManaged = $derived(
        managedSyncAvailable && managedServer === null,
    );
    /**
     * The Sync tab shows only the sign-in: Managed Sync is offered and this device has no account
     * yet (graph-picker-helpers.ts). A server of one's own is behind a disclosure there.
     */
    const syncSignInOnly = $derived(
        syncTabSignInOnly({
            managedOffered: managedSyncAvailable,
            servers: servers.map((server) => ({
                kind: server.connection.kind,
                authState: server.authState,
                accountKnown: readSyncAccount(server.origin) !== null,
            })),
        }),
    );
    /**
     * The sign-in's disclosure is open: the person chose a server of their own, which is also what
     * the page's other ways in then offer (signsInToManagedSync).
     */
    const ownServerOpen = $derived(connectionMode === "custom");

    function toggleOwnServer() {
        if (ownServerOpen) {
            connectionMode = "managed";
            syncUrlError = null;
            syncTokenError = null;
            return;
        }
        connectionMode = "custom";
        if (!serverBaseUrl.trim()) serverBaseUrl = configuredCustomSyncUrl;
    }

    /** The typed server's origin, for links to its pages; null until the address parses. */
    const customServerOrigin = $derived.by(() => {
        const typed = serverBaseUrl.trim();
        if (!/^https?:\/\//i.test(typed)) return null;
        try {
            return new URL(typed).origin;
        } catch {
            return null;
        }
    });

    // Dialog state. The Recovery Code ritual is NOT here - it is hosted in the app shell so
    // a background import can finish on any route (promptRecoveryCode, ADR 0035).
    let inviteDialog = $state<{
        server: SyncServerView;
        graphId: string;
        graphName?: string;
        /** The key this device holds for the vault, which holds the graph's keyring and the pins. */
        heldKey: Uint8Array;
    } | null>(null);
    /** An invite whose signature and inviter fingerprint the user is looking at (ADR 0126). */
    let acceptCheck = $state.raw<{
        server: SyncServerView;
        invite: PendingInvite;
        check: InviteCheck;
    } | null>(null);
    /**
     * Somebody whose fingerprint the user is comparing before pinning it (ADR 0126): a member of a
     * graph the user owns, or the owner of a graph the user plays in, whose key changed.
     */
    let verifyingMember = $state.raw<{
        server: SyncServerView;
        userId: string;
        email: string;
        /** The keys presented differ from the ones pinned for them. */
        changed: boolean;
        identity: PublicIdentity;
        fingerprint: string;
    } | null>(null);
    /** The member whose removal is in flight (ADR 0127). */
    let removingMember = $state<string | null>(null);
    let unlockThen = $state<null | (() => Promise<void>)>(null);
    /** The server whose keys the open unlock dialog unlocks. */
    let unlockOrigin = $state<string | null>(null);
    /**
     * How the open unlock asks: for this device's passcode while it has not been entered in this
     * browser session (ADR 0129), else for the account's Recovery Code or an approval.
     */
    let unlockWith = $state<"passcode" | "account">("account");
    /**
     * A Device Passcode dialog not tied to unlocking one server's keys: asked at page load, offered
     * again after a forgotten passcode, or needed before a custom server's token can be saved.
     * `then` runs once it is done.
     */
    let passcodePrompt = $state.raw<null | {
        mode: DevicePasscodeDialogMode;
        intro?: string;
        dismissLabel?: string;
        then?: () => void;
    }>(null);
    /** The passcode was forgotten on this visit: once keys are unlocked again, offer a new one. */
    let offerPasscodeAfterUnlock = false;
    // Set alongside unlockThen when a caller is AWAITING the unlock rather than resuming
    // after it, so cancelling the dialog fails that caller instead of hanging it forever.
    let unlockCancelled: null | (() => void) = null;
    /** The server whose Reset encryption keys dialog is open. */
    let resetServer = $state<SyncServerView | null>(null);
    /** The server whose stored Recovery Code is being shown (ADR 0237), or null. */
    let storedCodeServer = $state<SyncServerView | null>(null);

    /**
     * Imports a closed or reloaded tab cut off partway (import-marker.ts), with what each left:
     * a synced graph partly uploaded, or a folder partly written.
     */
    let interruptedImports = $state<ImportMarker[]>([]);
    /** Graphs an import was cut off partway through, for their rows' Import interrupted badge. */
    const interruptedGraphIds = $derived(
        new Set(
            interruptedImports.flatMap((item) =>
                item.graphId ? [item.graphId] : [],
            ),
        ),
    );
    /** The interrupted import whose Delete waits for its confirmation, and one being deleted. */
    let confirmingPartialDelete = $state<string | null>(null);
    let deletingPartial = $state<string | null>(null);

    function forgetInterruptedImport(item: ImportMarker) {
        importMarkers().forget(item.id);
        interruptedImports = interruptedImports.filter(
            (other) => other.id !== item.id,
        );
    }

    /**
     * Remove what an interrupted synced import left on its server. A graph already gone is done. A
     * marker from before imports recorded their server names none, and is taken to be the primary
     * server's.
     */
    async function deletePartialImport(item: ImportMarker) {
        const server =
            serverFor(item.serverOrigin) ??
            (item.serverOrigin ? null : primaryServer);
        if (!item.graphId || deletingPartial) return;
        if (!server) {
            setStatus(
                item.serverOrigin
                    ? `This device is no longer connected to ${syncServerName(item.serverOrigin)}. Add it again on the ${syncTab} tab to delete the partial graph.`
                    : noSyncConnectionMessage(),
                "error",
            );
            return;
        }
        deletingPartial = item.id;
        try {
            await server.api.deleteGraph(item.graphId).catch((err: unknown) => {
                if (!(err instanceof SyncApiError && err.status === 404))
                    throw err;
            });
            // The graph may have been listed while the import ran, and so have a record here
            // (ADR 0244): it goes with the graph, with whatever the browser kept for it.
            await forgetGraphOnDevice({ id: item.graphId, backend: "server" });
            forgetInterruptedImport(item);
            setStatus(
                `Deleted the partial graph left by the import of "${item.name}".`,
            );
            await refresh();
        } catch (err) {
            setStatus(
                describeSyncFailure(err, "delete the partial graph"),
                "error",
            );
        } finally {
            deletingPartial = null;
            confirmingPartialDelete = null;
        }
    }

    /** The invite whose Decline is waiting for its confirmation, and one being withdrawn. */
    let decliningInvite = $state<string | null>(null);
    let withdrawingInvite = $state<string | null>(null);

    /**
     * Every synced graph's copy this browser holds, under any account and for any server, whatever
     * hides it (another account, a withdrawn membership, a sign-out, a forgotten server): what each
     * server's Remove would remove, and what tells a returning browser from a first visit.
     */
    let heldCopies = $state.raw<GraphRecord[]>([]);
    /** The graphs this browser has downloaded something of (`graphCacheHolds`), by id. */
    let downloadedCopies = $state.raw<ReadonlySet<string>>(new Set());
    /**
     * Whether the next list from its server puts a record of this graph straight back: the server is
     * signed in to as the record's account, with its keys unlocked here (ADR 0244).
     */
    function listedAgain(record: GraphRecord): boolean {
        const server = serverFor(record.serverScope?.serverOrigin);
        return (
            // A graph the account left, or one deleted, is listed no more: its record is hidden and stays.
            record.membershipActive !== false &&
            server !== null &&
            server.authState === "authenticated" &&
            server.vaultUnlocked &&
            readSyncAccount(server.origin)?.principalId === record.serverScope?.principalId
        );
    }
    /** What the "Synced graphs in this browser" section counts and removes (`storedCopies`). */
    const copyCounts = $derived(
        countCopiesByServer(
            storedCopies(heldCopies, downloadedCopies, listedAgain),
            servers.map((server) => server.origin),
        ),
    );
    /**
     * Removing synced graphs from this browser, once the check has run: one server's copies (null:
     * the copies of servers this device no longer holds), with the unsent changes in each and
     * whether they were downloaded. `grew`: more became unsent while the dialog was open, so it asks
     * again. Null while closed.
     */
    let removeSynced = $state<{
        server: SyncServerView | null;
        held: Array<{ graph: GraphRecord; unsent: UnsentDocument[] }>;
        downloaded: boolean;
        grew: boolean;
    } | null>(null);
    /** Whose copies are being checked before removal: a server's origin, or `unheld`. */
    let removeCopiesChecking = $state<string | null>(null);
    let removeSyncedBusy = $state(false);
    /**
     * Where Sync settings go back to once a connection is made: the page that sent the person
     * here to connect (`?return=`), checked like any other return path.
     */
    const returnTo = $derived(
        safeReturnPath(page.url.searchParams.get("return"), "") || null,
    );
    const corporateBillingUrl = $derived(
        (page.data.corporateBillingUrl as string | null | undefined) ?? null,
    );
    const corporatePricingUrl = $derived(
        (page.data.corporatePricingUrl as string | null | undefined) ?? null,
    );
    /** The account site's registration page, going on to Billing: where someone new starts Sync+. */
    const corporateSignUpUrl = $derived(
        (page.data.corporateSyncPlusSignUpUrl as string | null | undefined) ?? null,
    );
    const corporateAccountUrl = $derived(
        (page.data.corporateAccountUrl as string | null | undefined) ?? null,
    );
    /** A plan still being confirmed is said only once confirming takes long enough to notice. */
    const showPlanPending = delayedFlag(
        () => servers.some((server) => server.shownPlanNotice === "pending"),
        300,
    );
    let transferDialog = $state<{
        server: SyncServerView;
        graph: SyncedGraphView;
        candidates: SyncedMember[];
    } | null>(null);
    let leaveConfirm = $state<{
        server: SyncServerView;
        graph: SyncedGraphView;
    } | null>(null);
    /**
     * An invite to a graph this browser still holds a copy of with changes the server never
     * received. Accepting discards the copy, so the person sees what would be lost, can download
     * it, and confirms or cancels.
     */
    let staleCopy = $state<{
        server: SyncServerView;
        invite: PendingInvite;
        /** The inviter fingerprint the user confirmed, which the accept is checked against. */
        confirmedFingerprint: string;
        unsent: UnsentDocument[];
        graphName: string;
        downloaded: boolean;
        /** More became unsent after the dialog opened, so the count was taken again. */
        grew?: boolean;
    } | null>(null);
    /** The invite whose local copy is being checked, so a second press does not start another. */
    let checkingInvite = $state<string | null>(null);
    let leaveBusy = $state(false);
    let deleteConfirm = $state<{
        server: SyncServerView;
        graph: SyncedGraphView;
    } | null>(null);
    let deleteText = $state("");
    let deleteBusy = $state(false);
    /** Reported inside the delete dialog, so a retry keeps the typed confirmation. */
    let deleteError = $state<string | null>(null);
    let renameDialog = $state<GraphRecord | null>(null);
    let forgetConfirm = $state<GraphRecord | null>(null);
    let forgetBusy = $state(false);
    /** Reported inside the Forget dialog, which stays open so the person can retry or cancel. */
    let forgetError = $state<string | null>(null);
    /**
     * What Forget or Leave would delete that the server never received: this browser's unsent
     * changes to the graph, read before the dialog opens and again at the moment of deleting,
     * because another tab may still be typing into it.
     */
    let discardUnsent = $state<{
        graphId: string;
        unsent: UnsentDocument[];
        downloaded: boolean;
        /** More became unsent after the dialog opened, so the count was taken again. */
        grew?: boolean;
    } | null>(null);
    /** The graph whose copy is being checked, so a second press does not start another check. */
    let discardChecking = $state<string | null>(null);
    // Shared Graph Settings for a synced graph, edited over a short-lived meta session.
    let syncedSettings = $state<{
        record: GraphRecord;
        name: string;
        settings: GraphSettings;
        session: SyncedMetaSession;
    } | null>(null);
    // Graph Settings for a folder graph — the same dialog over the folder's adapter.
    let localSettings = $state<{
        record: GraphRecord;
        settings: GraphSettings;
        adapter: DirectoryAdapter;
    } | null>(null);
    // Name-at-creation for New Synced Graph — no more piles of "Synced graph".
    let createDialog = $state(false);
    /** The server the open create dialog creates on: chosen in it when the device holds several. */
    let createOrigin = $state<string | null>(null);
    let createName = $state("");
    let createBusy = $state(false);
    /** What Create is waiting on, for the dialog's busy line. */
    let createStage = $state("Creating…");
    /** Reported inside the create dialog, which stays open with the name typed. */
    let createError = $state<string | null>(null);
    /** "New Synced Graph" was pressed and is waiting on the account checks. */
    let createPending = $state(false);
    // Import a graph from a Logseq / Obsidian / EtherPK / AS Notes source folder.
    let importDialog = $state(false);
    /** A folder the person chose on the way to an import: the dialog opens with it as its source. */
    let importSourceFolder = $state.raw<FolderHandle | null>(null);
    let importSourceFormat = $state<ImportFormat | null>(null);

    // Plain Folders (ADR 0194): kept apart from the graphs, in a registry of their own.
    const plainRegistry = createIdbPlainFolderRegistry();
    let plainFolders = $state.raw<PlainFolderRecord[]>([]);
    let plainFoldersListing = $state<PlainFoldersListing>("pending");
    /** A chosen folder that is not a graph, and the question it raises. */
    let folderQuestion = $state.raw<{
        handle: FolderHandle;
        probe: FolderProbe;
        choices: FolderChoice[];
        /** The choice selected as the question opens. */
        preferred: FolderChoice;
        /** New / Open Folder Graph was pressed: a graph is what was asked for. */
        graphAsked: boolean;
        /** The Plain Folder this device lists the folder as, which a graph created in it replaces. */
        listed: PlainFolderRecord | null;
    } | null>(null);
    /** Open Plain Folder was given a folder that holds a graph: the question that says so is open for it. */
    let graphFolderAsked = $state.raw<FolderHandle | null>(null);
    let graphFolderBusy = $state(false);
    let graphFolderError = $state<string | null>(null);
    let folderQuestionBusy = $state(false);
    let folderQuestionError = $state<string | null>(null);
    /** A chosen folder that is another device's Local Mirror, by its marker: warned about, with Import offered. */
    let mirrorFolder = $state.raw<{ handle: FolderHandle; marker: MirrorMarker; format: ImportFormat } | null>(null);
    let plainFolderMessage = $state.raw<{ id: string; text: string; tone: "info" | "error" } | null>(null);

    /** A list that cannot be read is said so in the section; the graphs above are not held up by it. */
    async function listPlainFolders(): Promise<void> {
        try {
            plainFolders = await plainRegistry.list();
            plainFoldersListing = "listed";
        } catch (err) {
            plainFoldersListing = "unreadable";
            console.error("Could not read the Plain Folder list:", err);
        }
    }
    /** The graph list could not be read at all, which is not the same as there being none. */
    let registryUnreadable = $state(false);
    /** The registry has answered once (or failed to): until then an empty list means nothing. */
    let graphsListed = $state(false);
    /**
     * The first refresh has finished, every server included, or took too long to wait for: what a
     * browser with nothing of its own waits on before it is called a first visit.
     */
    let initialRefreshDone = $state(false);

    /** Folder graphs, apart from the demo: they belong to no Sync Server. */
    const folderGraphs = $derived(
        applyGraphOrder(
            ordinaryGraphs.filter((graph) => graph.backend !== "server"),
            graphOrderOf(null),
            (graph) => graph.id,
        ),
    );

    /** The folder graphs kept in folders with one name: a link to either asks which is meant (ADR 0192). */
    const sharedAddressIds = $derived(graphsSharingAnAddress(folderGraphs));

    /** This device's records of the graphs on `server`. */
    function recordsFor(server: SyncServerView): GraphRecord[] {
        return graphs.filter(
            (graph) =>
                graph.backend === "server" &&
                graph.serverScope?.serverOrigin === server.origin,
        );
    }

    /** Each Sync Server with its graphs as the Graphs tab lists them, for the Agents tab's picker. */
    const agentsServers = $derived(
        orderedServers.map((server): AgentsPickerServer => {
            const keysLocked = serverKeysLocked(server);
            return {
                origin: server.origin,
                name: server.name,
                kind: server.connection.kind,
                serverBaseUrl: server.connection.serverBaseUrl,
                authState: server.authState,
                keysLocked,
                rows: syncedGroupRows(server, recordsFor(server)).map((row) => ({
                    id: row.id,
                    label: syncedRowName(row, keysLocked),
                    // The name the graph's MCP server is registered under: none while only the id
                    // placeholder stands in for it.
                    name: row.record?.name ?? (row.view && row.view.nameSource !== "placeholder" ? row.view.name : null),
                })),
            };
        }),
    );
    const agentsLocals = $derived(
        folderGraphs.map(
            (graph): AgentsPickerLocal => ({
                id: graph.id,
                name: graph.name,
                folderName: localFolders[graph.id] ?? null,
                folderPath: readGraphFolderPath(graph.id),
            }),
        ),
    );
    const agentsChoices = $derived(agentsGraphChoices(agentsServers, agentsLocals));
    /** The choices under their headings, in the order they come. */
    const agentsChoiceGroups = $derived.by(() => {
        const groups: Array<{ label: string; choices: AgentsGraphChoice[] }> = [];
        for (const choice of agentsChoices) {
            const last = groups.at(-1);
            if (last?.label === choice.group) last.choices.push(choice);
            else groups.push({ label: choice.group, choices: [choice] });
        }
        return groups;
    });
    /** The graph the tab is about: the one picked, else the one opened last, else the first. */
    const agentsGraph = $derived(chosenAgentsGraph(agentsChoices, agentsGraphPicked, getLastGraphId()));
    /** With no graph: the server an agent is logged in to, the one picked or the first. */
    const agentsServer = $derived(agentsServers.find((server) => server.origin === agentsServerOrigin) ?? agentsServers[0] ?? null);
    /** What the shared Agents tab shows: the chosen graph's own tab, or the sign-in with no graph. */
    const agentsProps = $derived.by((): AgentsTabProps | null => {
        const context: AgentsTabContext = {
            servers: agentsServers,
            locals: agentsLocals,
            // The EtherPK-hosted Client runs the latest release, which is also npm's latest. A
            // self-hosted Client names its own release, as a graph's own Agents tab does.
            headlessClient: headlessClientPackage(managedSyncOrigin(env) ? null : RELEASE_VERSION),
            // With no server held: whether the way in is the EtherPK sign-in or a server of one's
            // own, as every other way in on this page reads it.
            managedOffered: signsInToManagedSync(),
            actions: {
                signIn: (origin) => {
                    const server = serverFor(origin);
                    if (server) startSignIn(server);
                },
                reconnect: (origin) => {
                    const server = serverFor(origin);
                    if (server) void reconnect(server);
                },
                unlock: (origin) => {
                    const server = serverFor(origin);
                    if (server) unlockKeys(server);
                },
                connect: () => (signsInToManagedSync() ? connectManagedSync() : void openSyncPanel("add")),
                createSetupCode: (origin) => {
                    const server = serverFor(origin);
                    if (!server) return Promise.reject(new Error(`This device is no longer connected to ${syncServerName(origin)}.`));
                    return server.api.createAgentSetupCode();
                },
                listAccessTokens: (origin) => {
                    const server = serverFor(origin);
                    if (!server) return Promise.reject(new Error(`This device is no longer connected to ${syncServerName(origin)}.`));
                    return server.api.listAccessTokens();
                },
                revokeAccessToken: (origin, id) => {
                    const server = serverFor(origin);
                    if (!server) return Promise.reject(new Error(`This device is no longer connected to ${syncServerName(origin)}.`));
                    return server.api.revokeAccessToken(id);
                },
            },
        };
        if (agentsGraph === null) return agentsTabPropsWithoutGraph(agentsServer, context);
        return agentsTabPropsFor(agentsGraph, context);
    });

    function chooseAgentsGraph(value: string) {
        agentsGraphPicked = value;
        rememberAgentsGraph(value);
    }

    /**
     * Ask each folder graph's handle whether it is a folder on disk, which an agent can open, or a
     * folder in the browser's own storage, which it cannot. Kept from one read of the list to the
     * next, so the Agents tab does not blink while the answers come back.
     */
    async function readLocalFolders(list: readonly GraphRecord[]) {
        const entries = await Promise.all(
            list
                .filter((graph) => graph.backend !== "server")
                .map(async (graph) => {
                    const handle = graph.handle as FolderHandle;
                    return [graph.id, (await isFolderOnDisk(handle)) ? handle.name : null] as const;
                }),
        );
        const next = Object.fromEntries(entries);
        const same =
            Object.keys(next).length === Object.keys(localFolders).length &&
            Object.entries(next).every(([id, name]) => localFolders[id] === name);
        if (!same) localFolders = next;
    }

    /** The registry and the stored connections have been read; before that nothing below is known. */
    const listReady = $derived(graphsListed && connectionsRead);

    /**
     * The This Device tab marks a Device Passcode not set (ADR 0129) only while this device stores
     * what a passcode would encrypt: a server's Encryption Keys, or a custom server's access token.
     * Managed Sync held with no account signed in stores neither. A passcode is optional, so a mark
     * on the tab is all the reminder there is.
     */
    const passcodeNotSet = $derived(
        listReady && devicePasscodeMarkDue(devicePasscodeState(), servers),
    );
    /**
     * Whether this is a first visit is known: at once for a browser holding graphs of its own, else
     * only once every server has answered, so the first-run card and a returning browser's lists
     * never replace each other on screen. The Graphs tab shows a skeleton until then, the server's
     * render included, which has no stored connections to read.
     */
    const firstRunKnown = $derived(
        listReady &&
            (registryUnreadable ||
                folderGraphs.length > 0 ||
                heldCopies.length > 0 ||
                initialRefreshDone),
    );
    /**
     * A browser with nothing of its own yet: no graphs but the demo, no synced graph held for any
     * server (signed in or not), and none on any server's account. The page then says so in one card
     * (the first-run card) rather than showing empty lists.
     */
    const firstRun = $derived(
        firstRunKnown &&
            !registryUnreadable &&
            folderGraphs.length === 0 &&
            heldCopies.length === 0 &&
            servers.every((server) => server.graphs.length === 0),
    );
    /**
     * Nothing this browser holds rules a first visit out, though the servers may not have answered
     * yet: the Graphs tab then waits in the shape of the choice panels, not of a list.
     */
    const mayBeFirstRun = $derived(
        listReady &&
            !registryUnreadable &&
            folderGraphs.length === 0 &&
            heldCopies.length === 0,
    );
    /** What the two choice panels say and do for a browser with no graph of its own. */
    const choicePanels = $derived(
        graphChoicePanels({
            folderSupported: supported,
            managedOffered: signsInToManagedSync(),
            servers: servers.map((server) => ({
                kind: server.connection.kind,
                authState: server.authState,
                syncPlusRequired: server.syncPlusRequired,
                planEnded: server.planNotice === "ended",
                createBlockedReason: server.createBlockedReason,
            })),
            trialUrl: corporateSignUpUrl,
            billingUrl: corporateBillingUrl,
            pricingUrl: corporatePricingUrl,
            offer: (page.data.syncPlusOffer as SyncPlusOfferTerms | null | undefined) ?? null,
            storeSite: storeRules()?.accountSite ?? null,
        }),
    );
    /**
     * No server can take a new graph now. New Synced Graph stays a button that can be pressed: it
     * then leads to Billing for an account without Sync+, or says the reason; the plan line in each
     * server's group says why as well, and the button is described by those lines. A server that is
     * signed out or not answering does not count: pressing the button then starts the way back in.
     */
    const createBlocked = $derived(
        servers.length > 0 &&
            servers.every(
                (server) =>
                    server.authState === "authenticated" &&
                    server.createBlockedReason !== null,
            ),
    );
    const SECONDARY_BUTTON = "gk-button";
    /** The page's actions beside its title. */
    const HEADER_BUTTON = "gk-button gk-button--primary";
    /**
     * The page's tabs. On a phone the icon is over the label, so all four fit the width; from `sm`
     * up it is before it.
     */
    const PAGE_TAB =
        "-mb-px flex flex-col items-center justify-end gap-1 border-b-2 px-2 py-2 text-sm font-medium sm:flex-row sm:justify-center sm:gap-1.5 sm:px-3 pointer-coarse:min-h-11";
    const pageTab = (selected: boolean) =>
        `${PAGE_TAB} ${
            selected
                ? "border-neutral-900 text-neutral-950 dark:border-white dark:text-white"
                : "border-transparent text-neutral-600 hover:text-neutral-950 dark:text-neutral-400 dark:hover:text-white"
        }`;
    /** The rule between the Sync tab's top-level sections. */
    const SECTION_RULE = "border-neutral-200 dark:border-white/10";

    /**
     * What this tab has put back from the device's safety copy after the browser dropped
     * IndexedDB (storage/safety-copy.ts). Shown until dismissed: the person should know why
     * their graphs are about to download again, and that nothing on the server changed.
     */
    let recoveries = $state.raw<readonly StorageRecovery[]>([]);
    /** The notice's bullets: graphs by name, passkeys by the graph they belong to. */
    const recoveredItems = $derived(
        storageRecoveryItems(
            recoveries,
            (graphId) => graphs.find((graph) => graph.id === graphId)?.name,
        ),
    );
    /** Whether this browser has agreed to keep the origin's storage, and how much it uses. */
    let deviceStorage = $state.raw<DeviceStorageReport | null>(null);
    // Firefox asks before it keeps the data, so a person who chose Not now (or let its prompt go)
    // is offered the request again here. Other browsers decide on their own; a button would do
    // nothing they could see.
    let askingToKeep = $state(false);
    async function askToKeepData() {
        if (askingToKeep) return;
        askingToKeep = true;
        try {
            await ensurePersistentStorage();
            deviceStorage = await describeDeviceStorage();
        } finally {
            askingToKeep = false;
        }
    }
    /** Running as an installed app, which is the one thing that reliably earns persistence on a phone. */
    let installedApp = $state(false);
    const deletePlayerCount = $derived(
        deleteConfirm
            ? (deleteConfirm.graph.members ?? []).filter(
                  (m) => m.role === "player" && m.status !== "invited",
              ).length
            : 0,
    );

    function setStatus(message: string, tone: "info" | "error" = "info") {
        status = message;
        statusTone = tone;
        savedServerNext = null;
    }

    /** After a server is saved: the graph list, with the focus on its tab, where the actions were. */
    async function backToGraphsAfterSave() {
        savedServerNext = null;
        showTab("graphs");
        await tick();
        document.getElementById("graphs-tab-graphs")?.focus();
    }

    /** After a server is saved: name a new synced graph, on the server just saved. */
    function createOnSavedServer() {
        const origin = savedServerNext;
        savedServerNext = null;
        startCreateServerGraph(origin);
    }

    /**
     * Outcomes that belong to one graph, reported beside that graph (rule 6).
     *
     * The page-level banner still carries genuinely page-level messages: sync settings,
     * account keys, imports. Everything scoped to a row used to travel up there too, which on
     * a long list meant a delete or a rename confirmed itself off-screen.
     */
    let rowMessage = $state<
        Record<string, { text: string; tone: "info" | "error" }>
    >({});

    function setRowStatus(
        graphId: string,
        text: string,
        tone: "info" | "error" = "info",
    ) {
        rowMessage = { ...rowMessage, [graphId]: { text, tone } };
    }

    /**
     * Add a line after the row's message rather than replace it. Cancelling an invite or removing a
     * member makes the graph due a new key, which this page then makes at once. Replacing the
     * message took away the confirmation of what the person just did, a moment after it appeared.
     */
    function addRowStatus(graphId: string, text: string) {
        const shown = rowMessage[graphId];
        if (shown?.tone === "info" && shown.text.includes(text)) return;
        setRowStatus(graphId, shown?.tone === "info" ? `${shown.text} ${text}` : text);
    }

    function clearRowStatus(graphId: string) {
        if (!rowMessage[graphId]) return;
        const next = { ...rowMessage };
        delete next[graphId];
        rowMessage = next;
    }

    /**
     * Whether this device's way to a synced graph is the EtherPK account rather than a custom
     * server: it holds Managed Sync, or, holding no server yet, Managed Sync is offered here.
     */
    function signsInToManagedSync(): boolean {
        if (servers.length > 0) return managedServer !== null;
        return managedSyncAvailable && connectionMode !== "custom";
    }

    /** The key this device holds for `origin`'s account, or null while it is locked here. */
    function heldKey(origin: string): Uint8Array | null {
        return getVaultWrapKey(origin);
    }

    /**
     * The account confirmed on `origin`, for a record written under it. A flow started on one server
     * finishes on that server, whatever else the page does meanwhile.
     */
    function requireServerScope(origin: string): ServerGraphScope {
        const scope = readSyncAccount(origin);
        if (!scope)
            throw new Error(
                `Sign in to ${syncServerName(origin)} before adding a synced graph from that server.`,
            );
        return scope;
    }

    /**
     * What an action that needs a sync connection says when this device has none. With Managed
     * Sync it is the EtherPK account, and a synced graph of one's own needs Sync+ (ADR 0068);
     * with a custom server it is the server's address and an access token.
     */
    function noSyncConnectionMessage(): string {
        if (signsInToManagedSync()) {
            return supported
                ? "Synced graphs need an EtherPK account with Sync+. Sign in to create one, or open a folder on this device instead."
                : "Synced graphs need an EtherPK account with Sync+. Sign in to create one.";
        }
        return "Connect this device to a Sync Server first: add its address and an access token in Sync settings.";
    }

    /**
     * The same way in: the same kind of connection and address, and no sign the access token
     * changed. A token sealed by a Device Passcode this tab has not had entered reads as null, which
     * is unknown rather than changed (ADR 0129).
     */
    function sameCredential(
        a: ResolvedSyncConnection,
        b: ResolvedSyncConnection,
    ): boolean {
        return (
            a.kind === b.kind &&
            a.serverBaseUrl === b.serverBaseUrl &&
            (a.credential === null ||
                b.credential === null ||
                a.credential === b.credential)
        );
    }

    /**
     * Match the page's server views to the stored connections: keep each one still held, make one
     * for a server just added, and stop the timers of one forgotten. A custom server saved again
     * with a new token gets a fresh view, since its Sync API carries the token.
     */
    function reconcileServers() {
        const held = listSyncConnections();
        const next = held.map((connection) => {
            const existing = servers.find(
                (server) => server.origin === connection.origin,
            );
            return existing && sameCredential(existing.connection, connection)
                ? existing
                : new SyncServerView(connection);
        });
        for (const server of servers)
            if (!next.includes(server)) server.dispose();
        servers = next;
        connectionsRead = true;
    }

    /**
     * Read everything again: the servers held, each one's account, this browser's graphs, and each
     * server's list, invites and vault. The accounts are checked alongside the first registry read,
     * so folder graphs never wait on a slow server.
     */
    async function refresh() {
        reconcileServers();
        const checked = Promise.all(
            servers.map((server) => server.checkAccount()),
        );
        const listed = await listRegistry();
        await checked;
        if (!listed) return;
        await Promise.all(servers.map((server) => refreshServer(server)));
    }

    /**
     * Refresh after a connection was added or dropped outside this page: in another tab, or from
     * the header menu. A server added while the Add sub-tab is open is what that form was for, so
     * its own sub-tab opens.
     */
    async function refreshAfterOutsideChange() {
        const before = new Set(servers.map((server) => server.origin));
        await refresh();
        const added = orderedServers.find(
            (server) => !before.has(server.origin),
        );
        if (added && activeTab === "sync" && syncPanel === "add")
            showSyncPanel(added);
    }

    /** Read this browser's graphs and synced copies. False when the list cannot be read at all. */
    async function listRegistry(): Promise<boolean> {
        // A registry of their own: they are listed though the graphs cannot be, and neither list waits
        // on the other to be read.
        const plainListed = listPlainFolders();
        try {
            const listed = await registry.listGraphs();
            // Before the list shows, so the Agents tab never calls a folder a graph in the browser.
            await readLocalFolders(listed).catch(() => undefined);
            graphs = listed;
            await plainListed;
        } catch (err) {
            // A registry that cannot be read is not a registry that is empty, and the two used
            // to look identical: the list rejected, everything after it was skipped, and the
            // page said "No graphs yet" to someone whose graphs were all still there (2026-09-09).
            registryUnreadable = true;
            graphsListed = true;
            console.error("Could not read the graph list:", err);
            setStatus(
                `Your graphs could not be read from ${THIS_PLACE}'s storage, so none are listed. Nothing has been deleted.`,
                "error",
            );
            return false;
        }
        registryUnreadable = false;
        graphsListed = true;
        heldCopies = (
            await createIdbGraphStoragePort()
                .getAll()
                .catch(() => [] as GraphRecord[])
        ).filter((record) => record.backend === "server");
        downloadedCopies = await downloadedOf(heldCopies);
        return true;
    }

    /** Which of `records` this browser has downloaded something of. A cache that cannot be read counts, so nothing is passed over. */
    async function downloadedOf(records: readonly GraphRecord[]): Promise<Set<string>> {
        const held = await Promise.all(
            records.map((record) =>
                graphCacheHolds(record.id).catch((err: unknown) => {
                    console.error("Could not look in the Local Cache of", record.id, err);
                    return true;
                }),
            ),
        );
        return new Set(records.filter((_, index) => held[index]).map((record) => record.id));
    }

    /**
     * Read one server's list, invites and vault. A server that refused this device gets none of
     * them, and one that did not answer is not asked again until Try again: its group lists the
     * copies this browser holds meanwhile.
     */
    async function refreshServer(server: SyncServerView) {
        if (server.authState !== "authenticated") {
            server.error = null;
            return;
        }
        // Independent fetches: the list does not wait behind the invites call.
        await Promise.all([
            refreshInvites(server),
            refreshSynced(server),
            server.refreshVault(),
        ]);
        // A person who has the Sync Server store their Recovery Code is unlocked as they arrive,
        // with nothing to type (ADR 0237). One who saved their code is asked when they need the keys.
        // Not while an unlock dialog for this server is open: that dialog is the person's to answer.
        if (
            server.vaultExists &&
            !server.heldKey() &&
            server.account?.recoveryCodeStorage?.stored &&
            !(unlockThen && unlockOrigin === server.origin)
        ) {
            await unlockedWithStoredCode(server);
        }
    }

    /** Try a server again: its account, then everything that hangs off it. */
    async function retryServer(server: SyncServerView) {
        await server.checkAccount();
        await listRegistry();
        await refreshServer(server);
    }

    /**
     * Re-read the plans, the pending invites and the owned graphs' rosters when the tab comes back
     * into view. The page stays open for days: a card fixed or a plan lapsed in another tab, or an
     * invite sent, accepted, declined or cancelled on another device, otherwise showed only after a
     * reload. Quiet on purpose: nothing says "Checking…", and the rosters are read at most every
     * thirty seconds, since each owned graph's roster is a request of its own.
     */
    let lastSharingRefresh = 0;
    function onVisible() {
        if (document.visibilityState !== "visible") return;
        for (const server of servers) void server.recheckPlan();
        if (Date.now() - lastSharingRefresh < 30_000) return;
        lastSharingRefresh = Date.now();
        for (const server of servers) {
            if (server.authState !== "authenticated") continue;
            void refreshInvites(server);
            void refreshSynced(server);
        }
    }

    /**
     * The vault's keyrings while it is unlocked here, so the synced list can read the server's
     * name envelope for graphs this device never opened (ADR 0031, amended 2026-09-17).
     * Null when the vault is locked, absent or unreadable: the list then keeps the id
     * placeholder, and the row copy says what would change that.
     */
    /**
     * The vault, when this device holds its key: its keyrings label graphs not on this device,
     * and its pins say which members of an owned graph have been verified (ADR 0126). The first
     * time a page has the keys, it also checks the identity the server publishes for the account.
     */
    async function heldVault(server: SyncServerView): Promise<KeyVault | null> {
        try {
            const opened = await openHeldVault({
                api: server.api,
                origin: server.origin,
            });
            if (opened)
                void checkAccountIdentity(
                    server.api,
                    opened.vaultKey,
                    server.origin,
                    readSyncAccount(server.origin)?.principalId,
                );
            return opened?.vault ?? null;
        } catch (err) {
            console.warn(
                "[graphs] could not open the vault to read graph names",
                err,
            );
            return null;
        }
    }

    // Graphs this page already published an envelope for, so a refresh does not repeat the write.
    const backfilledEnvelopes = new Set<string>();

    /**
     * A graph on this device whose server row carries no name envelope yet - opened before
     * envelopes existed - gets one from the record's cached name, so the account's other
     * devices can label it without waiting for this one to open it again. Best-effort: the
     * next open republishes the canonical name anyway.
     */
    function backfillNameEnvelopes(
        api: SyncApi,
        keyrings: GraphKeyring[],
        views: SyncedGraphView[],
    ) {
        for (const view of views) {
            if (!view.onDevice || view.hasNameEnvelope) continue;
            if (view.name === PLACEHOLDER_SYNCED_GRAPH_NAME) continue;
            if (backfilledEnvelopes.has(view.id)) continue;
            const keyring = keyrings.find((k) => k.graphId === view.id);
            if (!keyring) continue;
            backfilledEnvelopes.add(view.id);
            createGraphNamePublisher({
                api,
                keyring,
                graphId: view.id,
            }).publish(view.name);
        }
    }

    /**
     * A graph not on this device whose server row carries no name envelope has to be asked
     * directly, once: open its root document far enough to read the meta map, publish what
     * it says so no device ever has to do this again, and label the row. One at a time, each
     * bounded by the session's connect timeout, and only while the keys are unlocked here. A
     * read the relay did not answer is not recorded, so the next refresh tries it again.
     */
    async function readUnlabelledNames(
        server: SyncServerView,
        keyrings: GraphKeyring[],
        views: SyncedGraphView[],
    ) {
        const pending = unlabelledGraphsToRead(views, keyrings).filter(
            ({ view }) => !server.nameReadsDone.has(view.id),
        );
        for (const { view } of pending) server.nameReads[view.id] = "reading";
        for (const { view, keyring } of pending) {
            server.nameReadsDone.add(view.id);
            const publisher = createGraphNamePublisher({
                api: server.api,
                keyring,
                graphId: view.id,
            });
            let name: string | undefined;
            try {
                const session = await openSyncedGraphMetaSession(
                    await metaSessionDepsFor(
                        view.id,
                        view.rootDocId,
                        server.origin,
                        {
                            keyring,
                            publishName: publisher.publish,
                        },
                    ),
                );
                try {
                    name = session.meta.name;
                } finally {
                    session.close();
                }
                await publisher.settled();
            } catch (err) {
                console.warn(
                    "[graphs] could not read a graph's name from its root document",
                    err,
                );
                server.nameReadsDone.delete(view.id);
                server.nameReads[view.id] = "unreachable";
                continue;
            }
            if (name) {
                const read = name;
                server.graphs = server.graphs.map((g) =>
                    g.id === view.id
                        ? { ...g, name: read, nameSource: "document" as const }
                        : g,
                );
                delete server.nameReads[view.id];
                await showAsAdded(server);
            } else {
                server.nameReads[view.id] = "unnamed";
            }
        }
    }

    /**
     * Register the graphs a server listed that this device holds no record of
     * (synced-graphs-on-device.ts). Nothing is downloaded: a record is a name and two ids. A failure
     * is logged and adds nothing, and the graph's row then offers Open, which adds it and says why
     * it could not.
     */
    async function addListed(
        scope: ServerGraphScope,
        listed: readonly SyncedGraphView[],
    ): Promise<string[]> {
        try {
            return await addListedGraphs(listed, scope, { registry });
        } catch (err) {
            console.error("[graphs] could not add the listed graphs to this device", err);
            return [];
        }
    }

    /**
     * Give each record the name its graph's name envelope carries, where the two differ
     * (`namesToTake`). True when a record was written. A write that fails is logged and leaves the
     * record's name as it was, which the next list tries again.
     */
    async function takeEnvelopeNames(listed: readonly SyncedGraphView[]): Promise<boolean> {
        const taken = namesToTake(listed, graphs);
        for (const { record, name } of taken) {
            try {
                await registry.insertGraph(persistableGraphRecord(record, name));
            } catch (err) {
                console.error("[graphs] could not take a graph's name from its name envelope", err);
            }
        }
        return taken.length > 0;
    }

    /** Add the graphs of `server` whose name has just been read, and show them as on this device. */
    async function showAsAdded(server: SyncServerView) {
        const scope = readSyncAccount(server.origin);
        if (!scope || !server.heldKey()) return;
        const added = new Set(await addListed(scope, server.graphs));
        if (added.size === 0) return;
        graphs = await registry.listGraphs();
        server.graphs = server.graphs.map((graph) =>
            added.has(graph.id)
                ? { ...graph, nameSource: "device" as const, onDevice: true }
                : graph,
        );
    }

    /**
     * `server`'s memberships, cross-referenced with the local registry for names (the server never
     * knows them, ADR 0024), and the registry reconciled with them.
     */
    async function refreshSynced(server: SyncServerView) {
        server.loading = true;
        try {
            // First, so the vault read below holds every new epoch's key: the name envelopes of
            // graphs whose key changed are sealed under it.
            await collectKeyCopies(server);
            const vault = await heldVault(server);
            const keyrings = vault?.keyrings ?? null;
            const overview = await loadSyncedGraphViews(server.api, graphs, {
                keyrings: keyrings ?? undefined,
                pins: vault ?? undefined,
            });
            const scope = readSyncAccount(server.origin);
            if (scope) {
                await registry.reconcileServerMemberships(
                    scope,
                    overview.graphs.map((graph) => graph.id),
                );
                // With the keys unlocked, every graph the server lists is on this device.
                if (keyrings) await addListed(scope, overview.graphs);
                graphs = await registry.listGraphs();
                // A graph renamed on another device: its record takes the name the server carries.
                if (keyrings && (await takeEnvelopeNames(overview.graphs))) graphs = await registry.listGraphs();
                const localById = new Map(
                    graphs.map((graph) => [graph.id, graph]),
                );
                overview.graphs = overview.graphs.map((graph) => {
                    const local = localById.get(graph.id);
                    return local
                        ? {
                              ...graph,
                              name: local.name,
                              nameSource: "device" as const,
                              onDevice: true,
                          }
                        : graph;
                });
            }
            server.ownedStorage = overview.ownedStorage;
            server.graphs = overview.graphs;
            server.listed = true;
            server.error = null;
            if (keyrings) {
                backfillNameEnvelopes(server.api, keyrings, overview.graphs);
                void readUnlabelledNames(server, keyrings, overview.graphs);
            }
            // In the background: the list is shown while each due graph gets its new key.
            void rotateDueGraphs(server, overview.graphs);
        } catch (err) {
            server.graphs = [];
            server.listed = false;
            if (refusedCredential(err)) {
                // Signed out since the account check: that is what the group says, not a
                // connection failure.
                server.error = null;
                server.markSignedOut();
            } else {
                server.error = describeSyncFailure(
                    err,
                    `load your synced graphs from ${server.name}`,
                );
            }
        } finally {
            server.loading = false;
        }
    }

    async function refreshInvites(server: SyncServerView) {
        let listed: PendingInvite[];
        try {
            listed = await server.api.listInvites();
        } catch {
            listed = [];
        }
        server.invites = listed;
        if (listed.length > 0) void readInviteNames(server, listed);
    }

    /**
     * Name each invite's graph from its sealed keyring. Needs the keys unlocked here; locked,
     * the invite says "a shared graph" and the name arrives with Accept. Best-effort: a vault
     * that will not open leaves the names out rather than failing the list.
     */
    async function readInviteNames(
        server: SyncServerView,
        listed: PendingInvite[],
    ) {
        if (listed.length === 0 || !server.heldKey()) return;
        try {
            const opened = await openHeldVault({
                api: server.api,
                origin: server.origin,
            });
            if (!opened) return;
            const named: Record<string, string> = {};
            for (const invite of listed) {
                const name = await inviteGraphName(
                    invite,
                    opened.vault.identityPrivateKey,
                );
                if (name) named[invite.id] = name;
            }
            server.inviteNames = named;
        } catch (err) {
            console.warn(
                "[graphs] could not open the vault to name pending invites",
                err,
            );
        }
    }

    /**
     * Decline an invite: it goes from the list and cannot be accepted any more; the owner
     * would need to invite again. An invite already withdrawn (cancelled by its owner, or
     * declined in another tab) comes off the list with a word to that effect.
     */
    async function declineInvite(
        server: SyncServerView,
        invite: PendingInvite,
    ) {
        if (withdrawingInvite) return;
        withdrawingInvite = invite.id;
        try {
            await server.api.withdrawInvite(invite.id);
            server.invites = server.invites.filter(
                (pending) => pending.id !== invite.id,
            );
            setStatus("Invite declined.");
        } catch (err) {
            if (err instanceof SyncApiError && err.status === 404) {
                server.invites = server.invites.filter(
                    (pending) => pending.id !== invite.id,
                );
                setStatus("That invite had already been withdrawn.");
            } else {
                setStatus(
                    describeSyncFailure(err, "decline the invite"),
                    "error",
                );
            }
        } finally {
            withdrawingInvite = null;
            decliningInvite = null;
        }
    }

    /** Cancel an invite this owner sent: the invitee can no longer accept it. */
    async function cancelInvite(
        server: SyncServerView,
        graph: SyncedGraphView,
        member: SyncedMember,
    ) {
        if (!member.inviteId || withdrawingInvite) return;
        withdrawingInvite = member.inviteId;
        clearRowStatus(graph.id);
        try {
            await server.api.withdrawInvite(member.inviteId);
            setRowStatus(graph.id, `Invite to ${member.email} cancelled.`);
        } catch (err) {
            if (err instanceof SyncApiError && err.status === 404) {
                setRowStatus(
                    graph.id,
                    `${member.email} is no longer invited: they accepted or declined meanwhile.`,
                );
            } else {
                setRowStatus(
                    graph.id,
                    describeSyncFailure(err, "cancel the invite"),
                    "error",
                );
            }
        } finally {
            withdrawingInvite = null;
            await refreshSynced(server);
        }
    }

    /**
     * Run `action` if `server`'s vault is unlocked here, else open the unlock dialog for that server
     * and resume after.
     */
    async function requireUnlockedVault(
        server: SyncServerView,
        action: () => Promise<void>,
    ): Promise<void> {
        if (server.heldKey()) {
            await action();
            return;
        }
        // No vault on the account (fresh, or just reset): an unlock prompt would ask for a
        // Recovery Code that does not exist. Explain instead of dead-ending the user.
        if (server.vaultExists === false) {
            setStatus(
                "This account has no Encryption Keys yet. They are created with your first synced graph.",
                "error",
            );
            return;
        }
        if (await unlockedWithStoredCode(server)) {
            await action();
            return;
        }
        supersedePendingUnlock();
        unlockWith = unlockRoute();
        unlockOrigin = server.origin;
        unlockThen = action;
    }

    /**
     * Unlock `server`'s keys on this device with the Recovery Code the server stores for the
     * account (ADR 0237), so that no dialog opens for a person who chose storage. False when the
     * device is still locked: the server stores no code, or one that does not open the vault, and
     * the unlock dialog that opens next says which.
     *
     * Never while a Device Passcode waits to be entered: the keys the passcode seals may be all
     * that is needed, and this page does not use the stored code as a way around the passcode. A
     * person who forgot the passcode removes it first, and is then unlocked with the stored code.
     */
    async function unlockedWithStoredCode(server: SyncServerView): Promise<boolean> {
        if (!server.knowsStoredRecoveryCodes) return false;
        if (unlockRoute() === "passcode") return false;
        const outcome = await server.unlockWithStoredCode();
        if (outcome !== "unlocked") return false;
        // The keys now open the name envelopes: label the graphs this device never added.
        if (server.authState === "authenticated") void refreshSynced(server);
        return true;
    }

    /**
     * Which prompt unlocks keys now: this device's passcode while it has not been entered in this
     * browser session, since the keys it protects may be all that is needed (ADR 0129), else the
     * account's Recovery Code or an approval.
     */
    function unlockRoute(): "passcode" | "account" {
        return devicePasscode.state() === "locked" ? "passcode" : "account";
    }

    /**
     * The Device Passcode was entered or turned off, here or in another tab (ADR 0129), so nothing
     * waits on it any more: a prompt still asking for it is answered, an unlock carries on with the
     * keys it opened or asks for the account's, and the servers that waited on it are checked again.
     * Runs again harmlessly when a dialog reports what its own state change already ran.
     */
    function passcodeChanged(state: DevicePasscodeState) {
        if (state === "locked") return;
        const prompt = passcodePrompt;
        if (prompt?.mode === "unlock") {
            passcodePrompt = null;
            prompt.then?.();
        }
        if (unlockThen && unlockWith === "passcode") {
            if (unlockOrigin && heldKey(unlockOrigin)) void runUnlockThen();
            else unlockWith = "account";
        }
        if (
            servers.some(
                (server) =>
                    server.authState === "locked" || !server.vaultUnlocked,
            )
        )
            void refresh();
    }

    /**
     * Forgot your passcode? removed the keys it protected and the access tokens it sealed (ADR 0129).
     * Keys are unlocked again as on a new device, with the Recovery Code or by approval, for the
     * server the user was unlocking, else the primary one; then a new passcode is offered.
     */
    function afterPasscodeForgotten() {
        offerPasscodeAfterUnlock = true;
        setStatus(
            "The passcode is forgotten, and the Encryption Keys it protected are removed from this device. Unlock your Encryption Keys again with your Recovery Code or from another device.",
        );
        // Reconciles the servers first: a custom server whose token went with the passcode is gone.
        void refresh();
        const server = serverFor(unlockOrigin) ?? primaryServer;
        if (!server || server.vaultExists === false) {
            cancelUnlock();
            return;
        }
        if (!unlockThen || unlockOrigin !== server.origin) {
            supersedePendingUnlock();
            unlockOrigin = server.origin;
            unlockThen = async () => {
                server.syncUnlocked();
            };
        }
        // A person whose Sync Server stores their Recovery Code is unlocked again with nothing to
        // type (ADR 0237). No dialog shows while the stored code is tried, and the unlock dialog
        // opens only when the stored code did not unlock the device.
        const resume = unlockThen;
        const cancelled = unlockCancelled;
        unlockThen = null;
        void (async () => {
            const unlocked = await unlockedWithStoredCode(server);
            // Something else asked to unlock meanwhile: that request has the dialog now.
            if (unlockThen) return;
            unlockWith = "account";
            unlockOrigin = server.origin;
            unlockThen = resume;
            unlockCancelled = cancelled;
            if (unlocked) await runUnlockThen();
        })();
    }

    /** Fail whoever was awaiting the dialog before handing it to a new caller. */
    function supersedePendingUnlock() {
        const cancelled = unlockCancelled;
        unlockCancelled = null;
        cancelled?.();
    }

    /**
     * Settle the account's encryption keys on `server` BEFORE anything is written for a new synced
     * graph there. Documents and assets reach the server during an import while the Graph Key that
     * opens them lives only in this tab, so a keyless account mints and commits its vault first
     * (ADR 0029 rung 1) and a locked one unlocks first. A vault not yet known is asked about now;
     * an unknown answer (the check failed, e.g. the server is unreachable) must not block: let the
     * attempt run and report the real error.
     */
    async function ensureAccountKeysReady(
        server: SyncServerView,
    ): Promise<void> {
        if (server.heldKey()) return;
        if (server.vaultExists === null) await server.refreshVault();
        if (server.vaultExists === true) {
            await unlockVaultInteractively(server.origin);
            server.syncUnlocked();
            return;
        }
        if (server.vaultExists !== false) return;
        // The ritual interrupts what they asked for, so the page says why it appeared. The dialog
        // keeps to the code, and under it the one thing that matters about the interruption.
        setStatus(
            "This account had no Encryption Keys, so they are being created now. Nothing is uploaded until you save your Recovery Code.",
        );
        await mintAccountKeysWithRitual(
            server,
            "Nothing is uploaded to the sync server until you have saved this Recovery Code.",
        );
    }

    /**
     * Mint `server`'s account keys and hold until the Recovery Code is acknowledged, because the
     * acknowledgement is what writes the vault. Resolves with the keys usable on this device.
     */
    async function mintAccountKeysWithRitual(
        server: SyncServerView,
        reason?: string,
    ): Promise<void> {
        let created: Awaited<ReturnType<typeof createAccountKeys>>;
        try {
            created = await createAccountKeys(server.api);
        } catch (err) {
            // Another device minted first: join those keys rather than starting a rival account.
            if (err instanceof VaultExistsError) {
                server.vaultExists = true;
                await unlockVaultInteractively(server.origin);
                server.syncUnlocked();
                return;
            }
            throw err;
        }
        await new Promise<void>((resolve, reject) => {
            promptRecoveryCode({
                code: created.recoveryCode,
                arrival: "first",
                reason,
                ...recoveryCodeServer(server.origin),
                storage: storageOffer(server, false),
                commit: created.commit,
                then: (err) => (err ? reject(err) : resolve()),
            });
        });
        server.cacheKey(created.deviceKey);
        server.vaultExists = true;
        void server.refreshRecoveryCodeStorage();
    }

    /**
     * The choice of where to keep a Recovery Code issued for `server`'s account (ADR 0237), or
     * undefined when that server stores no codes. `hasCode` is false for an account's first code,
     * which opens the choice with neither option selected. `storedNote` says what continuing does
     * to the code and keys in use, for the person who picks storage and is shown no code.
     */
    function storageOffer(
        server: SyncServerView,
        hasCode: boolean,
        storedNote?: string,
    ): PendingRecoveryCode["storage"] {
        const offer = recoveryCodeStorageOffer(server.account, server.name, hasCode);
        return offer ? { ...offer, ...(storedNote ? { storedNote } : {}) } : undefined;
    }

    /**
     * Which server and account a Recovery Code belongs to, for the dialog and the saved file to
     * name (ADR 0111): the second server's code must never read as a replacement for the first's.
     */
    function recoveryCodeServer(origin: string): {
        serverOrigin: string;
        account: string | null;
    } {
        return {
            serverOrigin: origin,
            account: serverFor(origin)?.account?.principal.email ?? null,
        };
    }

    /**
     * Await an interactive unlock. Callers that cannot be resumed by a callback - a running
     * import asking for the key, a pre-flight before creating anything server-side - hold this
     * promise until the dialog succeeds, and are rejected if the user cancels.
     */
    async function unlockVaultInteractively(origin: string): Promise<Uint8Array> {
        const cached = heldKey(origin);
        if (cached) return cached;
        const server = serverFor(origin);
        if (server && (await unlockedWithStoredCode(server))) {
            const stored = heldKey(origin);
            if (stored) return stored;
        }
        return new Promise<Uint8Array>((resolve, reject) => {
            // Typed, so a flow can tell the person stopping from a failure, and the message names the
            // keys still being locked rather than a connection problem.
            unlockCancelled = () => reject(new UnlockCancelledError());
            unlockWith = unlockRoute();
            unlockOrigin = origin;
            unlockThen = async () => {
                const key = heldKey(origin);
                if (key) resolve(key);
                else
                    reject(
                        new VaultLockedError(
                            "The Encryption Keys on this device are still locked.",
                        ),
                    );
            };
        });
    }

    /**
     * The import dialog's synced destinations: every server this device holds, each able to take
     * the graph or saying why not. An import goes to the server chosen when it starts and stays
     * there: its keys, its Recovery Code and its record belong to that server's account (ADR 0111).
     */
    function importTargets(): ImportSyncTarget[] {
        return orderedServers.map((server) => {
            const scope =
                server.authState === "authenticated"
                    ? readSyncAccount(server.origin)
                    : null;
            return {
                origin: server.origin,
                deps: scope
                    ? {
                          api: server.api,
                          serverBaseUrl: server.connection.serverBaseUrl,
                          serverScope: scope,
                      }
                    : null,
                unavailableReason:
                    server.createBlockedReason ??
                    (scope ? null : `Checking your account on ${server.name}…`),
                assetLimits: server.account?.entitlement.limits ?? null,
            };
        });
    }

    /** Why no server can take an imported graph, when none can. */
    const importUnavailableReason = $derived(
        servers.length === 0
            ? signsInToManagedSync()
                ? "Sign in with an EtherPK account that has Sync+ to import into a synced graph."
                : `Connect this device to a Sync Server on the ${syncTab} tab to import into a synced graph.`
            : "None of your Sync Servers can take a new graph now. The Graphs tab says why for each.",
    );

    /**
     * The Import dialog's ways to a synced destination when it has nowhere to import to: the
     * Synced Graph panel's own buttons, when they set something up (a sign-in, a plan, a server).
     * The panel's Create button is left out, because an import names its own graph.
     */
    const importSyncSetup = $derived(
        [choicePanels.synced.primary, choicePanels.synced.secondary]
            .filter((button) => button !== null)
            .filter(({ action }) => action.kind !== "create-synced")
            .map(({ label, action }) => ({
                label,
                href: action.kind === "link" ? action.href : null,
                run: () => runChoice(action),
            })),
    );

    /**
     * Keys must be in hand before an import creates anything on its server. The plan check comes
     * first for the same reason as in createServerGraph: the destination was offered from a plan
     * that may have changed since.
     */
    async function importVaultReady(origin: string): Promise<void> {
        const server = serverFor(origin);
        if (!server) throw new Error(noSyncConnectionMessage());
        await server.accountCheck;
        if (server.createBlockedReason)
            throw new Error(server.createBlockedReason);
        await ensureAccountKeysReady(server);
        rememberNewGraphServer(origin);
    }

    /**
     * Show a tab, replacing the address rather than adding a history entry for it. The address is
     * read from the window: after an earlier shallow replace, `page.url` still carries parameters
     * that have since come off (`?sync=connect`, `?managed=…`). The Sync tab keeps its sub-tab.
     */
    function showTab(tab: GraphsPageTab) {
        activeTab = tab;
        void queueHistoryWrite(() => {
            const url = new URL(window.location.href);
            if (tab === "graphs") url.searchParams.delete("tab");
            else url.searchParams.set("tab", tab);
            // The server sub-tab belongs to the Sync tab's address alone.
            if (tab !== "sync") url.searchParams.delete("server");
            return goto(url.pathname + url.search + url.hash, { shallow: true, replace: true, state: page.state });
        });
    }

    /** Show the Sync tab on one server's sub-tab, or Add, with the choice kept in the address. */
    function showSyncPanel(panel: SyncServerView | "add") {
        const key = panel === "add" ? "add" : panel.panelKey;
        requestedSyncPanel = key;
        activeTab = "sync";
        void queueHistoryWrite(() => {
            const url = new URL(window.location.href);
            url.searchParams.set("tab", "sync");
            url.searchParams.set("server", key);
            return goto(url.pathname + url.search + url.hash, { shallow: true, replace: true, state: page.state });
        });
    }

    /**
     * Where the Sync tab's next step is, as a selector inside the tab: the sign-in while that is
     * all the tab shows (no account yet) or Managed Sync is offered on Add, else the server
     * address or, with one filled in, the token; on a server, its sub-tab.
     */
    function syncPanelNextStep(panel: SyncServerView | "add"): string {
        const signIn = '[data-testid="managed-sync-connect"]';
        const field = serverBaseUrl.trim() ? "#sync-token" : "#sync-url";
        if (syncSignInOnly) return ownServerOpen ? field : signIn;
        if (panel !== "add") return '[data-testid="sync-server-tab"][aria-selected="true"]';
        return addOffersManaged && connectionMode === "managed" ? signIn : field;
    }

    /** Open the Sync tab on `panel` with the focus where the next step is (syncPanelNextStep). */
    async function openSyncPanel(panel: SyncServerView | "add") {
        if (panel === "add") primeAddForm();
        showSyncPanel(panel);
        await tick();
        const root = document.getElementById("graphs-sync-settings");
        root?.scrollIntoView({ block: "nearest" });
        root?.querySelector<HTMLElement>(syncPanelNextStep(panel))?.focus();
    }

    /**
     * The header's Connect Sync: Managed Sync's own sub-tab when the device holds it but is signed
     * out there, where Sign in is; otherwise the form to add a server. Decided once the account
     * checks have answered.
     */
    async function openConnectSync() {
        activeTab = "sync";
        await Promise.all(servers.map((server) => server.accountCheck));
        await openSyncPanel(
            managedServer?.authState === "signed-out" ? managedServer : "add",
        );
    }

    // The header's Connect Sync and the notices that send people here open the Sync tab. Read on
    // every change of address, not once at mount: a click while this page is open navigates to
    // the same route, which does not remount it. The parameter then comes off, so the next click
    // opens it again and a reload does not.
    $effect(() => {
        if (page.url.searchParams.get("sync") !== "connect") return;
        // After a macrotask, as announceArrival does: on a first load the router is still starting.
        setTimeout(() => {
            void queueHistoryWrite(() => {
                const url = new URL(window.location.href);
                url.searchParams.delete("sync");
                url.searchParams.set("tab", "sync");
                return goto(url.pathname + url.search, { shallow: true, replace: true });
            });
            untrack(() => void openConnectSync());
        }, 0);
    });

    /** Prime the add form: Managed Sync while it is offered and not held, else a custom server. */
    function primeAddForm() {
        if (addOffersManaged) {
            connectionMode = "managed";
            return;
        }
        connectionMode = "custom";
        if (!serverBaseUrl.trim()) serverBaseUrl = configuredCustomSyncUrl;
    }

    /**
     * A custom server refused its access token: the add form, filled in with that server's
     * address, takes a new one. Saving the same address replaces the connection in place.
     */
    async function reconnect(server: SyncServerView) {
        connectionMode = "custom";
        serverBaseUrl = server.connection.serverBaseUrl;
        token = "";
        syncUrlError = null;
        syncTokenError = null;
        showSyncPanel("add");
        await tick();
        document.getElementById("sync-token")?.focus();
    }

    function connectManagedSync() {
        if (!managedSyncAvailable) {
            setStatus(
                "Managed Sync is not available from this Client.",
                "error",
            );
            return;
        }
        // Held beside any custom server the device already holds.
        saveManagedSyncConnection();
        // Back to the page that sent the person here to connect, if one did; otherwise to this
        // page as it is now, tab and server sub-tab included, which then says the sign-in worked.
        void signInToEtherPK(
            returnTo ?? returnHereSignedIn(window.location),
        );
    }

    /** The server whose Forget waits for its confirmation, and one being forgotten. */
    let confirmingForget = $state<string | null>(null);
    let forgettingServer = $state<string | null>(null);

    /**
     * Forget a server on this device: its connection, the account confirmed there and its keys
     * held here. Nothing on the server changes. Its synced graphs' copies stay in this browser,
     * hidden, until the server is added again or they are removed under This browser. Forgetting
     * Managed Sync also ends the Client's session, so a silent sign-in cannot add it straight back.
     */
    async function forgetServer(server: SyncServerView) {
        if (forgettingServer) return;
        const { connection } = server;
        forgettingServer = connection.origin;
        try {
            // In an installed app the shell holds the sign-in. One it could not forget comes back when
            // the app opens again, so nothing here is forgotten and the notice it showed says why.
            if (
                connection.kind === "managed" &&
                isNativeApp() &&
                !(await signOutOfInstalledApp())
            )
                return;
            lockVault(connection.origin);
            clearSyncAccount(connection.origin);
            if (connection.kind === "managed") {
                clearManagedAccessToken();
                if (!isNativeApp())
                    await fetch("/auth/logout", { method: "POST" }).catch(
                        () => undefined,
                    );
            }
            await ownConnectionChange(() =>
                forgetSyncConnection(connection.origin),
            );
            confirmingForget = null;
            setStatus(
                connection.kind === "managed"
                    ? `Forgot ${server.name} on this device. Your EtherPK account and its graphs are unchanged.`
                    : `Forgot ${server.name} on this device. Its access token stays active until you revoke it on the server.`,
            );
            await refresh();
            // Its sub-tab is gone: the Sync tab moves to the primary server, else Add.
            showSyncPanel(primaryServer ?? "add");
        } finally {
            forgettingServer = null;
        }
    }

    /**
     * A write to the stored connections made by this page, which refreshes itself afterwards. The
     * write announces itself synchronously to this tab (SYNC_CONNECTIONS_CHANGED_EVENT), and the
     * listener that keeps the page in step with the header menu skips it while this is set.
     */
    let changingConnections = false;
    async function ownConnectionChange<T>(
        write: () => T | Promise<T>,
    ): Promise<T> {
        changingConnections = true;
        try {
            return await write();
        } finally {
            changingConnections = false;
        }
    }

    /**
     * A one-shot arrival notice: a custom server's disconnect or a sign-in that ended on this page
     * says so here, then the parameter comes off the address so a reload does not repeat it. A
     * managed sign-out finishes on Corporate's home, which says so there.
     */
    function announceArrival() {
        const managed = page.url.searchParams.get("managed");
        const sync = page.url.searchParams.get("sync");
        const notice =
            managed === "connected"
                ? "Signed in to EtherPK."
                : sync === "disconnected"
                  ? "This device is disconnected from that Sync Server. Its access token stays active until you revoke it on the server."
                  : null;
        if (!notice) return;
        setStatus(notice);
        // After a macrotask: on a first load SvelteKit's router finishes starting after this
        // page mounts, and a shallow goto before then throws in development.
        setTimeout(() => {
            void queueHistoryWrite(() => {
                const url = new URL(window.location.href);
                url.searchParams.delete("managed");
                if (sync === "disconnected") url.searchParams.delete("sync");
                return goto(url.pathname + url.search, { shallow: true, replace: true });
            });
        }, 0);
    }

    /** Signed out of `server`, an action that needs the account starts the way back in instead. */
    function startSignIn(server: SyncServerView) {
        if (server.connection.kind === "managed") {
            connectManagedSync();
            return;
        }
        setStatus(
            `${server.name} did not accept this device's access token. Add a new one on the ${syncTab} tab, then try again.`,
            "error",
        );
        void reconnect(server);
    }

    /** The rules a Custom server field is held to before anything is sent. */
    function syncFieldErrors(url: string, pat: string) {
        return {
            url: !url
                ? "Enter the Sync Server's address."
                : !/^https?:\/\//i.test(url)
                  ? "Start the address with https://, or http:// for a server on this device."
                  : managedSyncAddressError(url, managedSyncBaseUrl()),
            token: pat
                ? null
                : {
                      message:
                          "Enter a Personal Access Token from the Sync Server.",
                  },
        };
    }

    async function focusFirstSyncError() {
        await tick();
        document
            .getElementById(syncUrlError ? "sync-url" : "sync-token")
            ?.focus();
    }

    /**
     * Save a Custom server connection once the server has accepted it. The account lookup answers
     * before anything is written, so a mistyped, revoked or graph-limited token, or the app's own
     * address pasted as the server's, is said at its field while the form is still open.
     */
    async function saveSyncConfig() {
        if (syncSaving) return;
        const url = serverBaseUrl.trim();
        const pat = token.trim();
        const errors = syncFieldErrors(url, pat);
        syncUrlError = errors.url;
        syncTokenError = errors.token;
        if (syncUrlError || syncTokenError) {
            await focusFirstSyncError();
            return;
        }
        syncSaving = true;
        try {
            await createSyncApi({ baseUrl: url, token: pat }).me();
        } catch (err) {
            const failure = describeConnectionCheckFailure(err, url);
            if (failure.field === "token") {
                syncTokenError = {
                    message: failure.message,
                    tokensUrl: failure.tokensUrl,
                };
            } else {
                syncUrlError = failure.message;
            }
            await focusFirstSyncError();
            return;
        } finally {
            syncSaving = false;
        }
        // Beside any other server this device holds, replacing only one to the same server (a new
        // token for it).
        let saved: ResolvedSyncConnection;
        try {
            saved = await ownConnectionChange(() =>
                saveCustomSyncConnection(url, pat),
            );
        } catch (err) {
            // A Device Passcode stores the token sealed, so it is asked for first; the form keeps
            // what was typed and saves once it is entered (ADR 0129).
            if (err instanceof DevicePasscodeLockedError) {
                passcodePrompt = {
                    mode: "unlock",
                    then: () => void saveSyncConfig(),
                };
                return;
            }
            throw err;
        }
        token = "";
        setStatus(`Connected to ${syncServerName(saved.origin)}.`);
        await showSavedServer(saved.origin);
    }

    /**
     * After a Sync Server is saved: its own sub-tab, and the next steps beside "Connected to …", or
     * the page that sent the person here, once the connection works.
     */
    async function showSavedServer(origin: string) {
        if (!returnTo) savedServerNext = origin;
        await refresh();
        const server = serverFor(origin);
        if (server) showSyncPanel(server);
        if (returnTo && server?.authState === "authenticated")
            void queueHistoryWrite(() => goto(returnTo));
    }

    /**
     * The address asked for a new synced graph (`?new=synced`), as the account site's Billing page
     * does once Sync+ is active. Held here because the parameter comes off the address as soon as
     * it is acted on, so a reload or Back does not open the dialog again.
     */
    /** A sign-in has just finished on this page, so the request does not start another. */
    const arrivedSignedIn = page.url.searchParams.get("managed") === "connected";
    /**
     * The folder graph Import to Sync+ was asked for: by the header button
     * (`?import-to-sync-plus=<graph id>`), or by an import left pending while the person signed in,
     * signed up or started Sync+, read on the return from there (a sign-in, or Billing's
     * `?new=synced`). It is acted on once, when the graph list has been read.
     */
    let syncPlusRequested = $state<string | null>(
        page.url.searchParams.get(SYNC_PLUS_IMPORT_PARAM) ??
            (page.url.searchParams.get(NEW_GRAPH_PARAM) === NEW_GRAPH_SYNCED || arrivedSignedIn
                ? (pendingSyncPlusImport.read()?.graphId ?? null)
                : null),
    );
    // A return from Billing with an import pending opens that import, not the naming dialog. Read
    // once, as the page arrives: the request is acted on once.
    // svelte-ignore state_referenced_locally
    let newGraphRequested = $state(
        page.url.searchParams.get(NEW_GRAPH_PARAM) === NEW_GRAPH_SYNCED &&
            syncPlusRequested === null,
    );

    // Acts once on the request, when every server has answered: the account checks decide whether
    // the naming dialog can open, and they answer after the page has mounted.
    $effect(() => {
        if (!newGraphRequested || !listReady || !initialRefreshDone) return;
        const step = newSyncedGraphStep({
            managedOffered: signsInToManagedSync(),
            arrivedSignedIn,
            servers: servers.map((server) => ({
                kind: server.connection.kind,
                authState: server.authState,
                createBlockedReason: server.createBlockedReason,
                planPending: server.planNotice === "pending",
            })),
        });
        if (step === "wait") return;
        untrack(() => {
            newGraphRequested = false;
            // The sign-in comes back to this address, request included.
            if (step === "sign-in") return connectManagedSync();
            clearNewGraphRequest();
            if (step === "open") startCreateServerGraph();
        });
    });

    /** Take the request off the address, after a macrotask for the reason `announceArrival` gives. */
    function clearNewGraphRequest() {
        setTimeout(() => {
            void queueHistoryWrite(() => {
                const url = new URL(window.location.href);
                url.searchParams.delete(NEW_GRAPH_PARAM);
                return goto(url.pathname + url.search, { shallow: true, replace: true });
            });
        }, 0);
    }

    /** The folder graph the Import to Sync+ dialog is open for. */
    let syncPlusDialog = $state<{ graphId: string; graphName: string; name: string } | null>(null);

    // Opens the dialog the address or a pending import asked for, once the graph list is read. The
    // account checks need not have answered: the dialog waits for them in view.
    $effect(() => {
        const graphId = syncPlusRequested;
        if (graphId === null || !listReady) return;
        untrack(() => {
            syncPlusRequested = null;
            const pending = pendingSyncPlusImport.read();
            const graph = folderGraphs.find((record) => record.id === graphId);
            setTimeout(() => {
                void queueHistoryWrite(() => {
                    const url = new URL(window.location.href);
                    url.searchParams.delete(SYNC_PLUS_IMPORT_PARAM);
                    url.searchParams.delete(NEW_GRAPH_PARAM);
                    return goto(url.pathname + url.search, { shallow: true, replace: true });
                });
            }, 0);
            if (!graph) {
                pendingSyncPlusImport.clear();
                setStatus(
                    `The folder graph to import to Sync+ is no longer in ${THIS_PLACE}'s list. Open it again from its folder to import it.`,
                    "error",
                );
                return;
            }
            // A name typed before leaving for Billing comes back with the import.
            const name = pending?.graphId === graph.id ? pending.name : graph.name;
            syncPlusDialog = { graphId: graph.id, graphName: graph.name, name };
        });
    });

    /** What the account allows: import now, wait for the check, or the way to Sync+. */
    const syncPlusStep = $derived(
        importToSyncPlusStep(
            orderedServers.map((server) => ({
                origin: server.origin,
                kind: server.connection.kind,
                authState: server.authState,
                createBlockedReason: server.createBlockedReason,
                planPending: server.planNotice === "pending",
                keysHeld: server.vaultUnlocked,
            })),
        ),
    );

    /**
     * The Synced Graph panel's own ways on, for the dialog's `offer` step. Each first leaves the
     * import pending, so the page it leads back to opens it again: a sign-in comes back here, and
     * Billing comes back to `?new=synced`.
     */
    const syncPlusOffer = $derived.by(() => {
        const panel = choicePanels.synced;
        const buttons: SyncPlusOfferButton[] = [panel.primary, panel.secondary]
            .filter((button) => button !== null)
            .filter(({ action }) => action.kind !== "create-synced")
            .map(({ label, action }) => ({
                label,
                run: (name: string) => {
                    const source = syncPlusDialog;
                    if (!source) return;
                    if (action.kind === "connect-server") {
                        // A custom server is set up on the Sync tab: no return trip to wait for.
                        syncPlusDialog = null;
                        runChoice(action);
                        return;
                    }
                    pendingSyncPlusImport.write({ graphId: source.graphId, name });
                    if (action.kind === "link") leaveFor(action.href);
                    else runChoice(action);
                },
            }));
        return { text: panel.plan?.text ?? null, pricingUrl: panel.plan?.pricingUrl ?? null, reason: panel.reason, buttons };
    });

    /** The folder's files, asking for permission to read it first: called inside the dialog's press. */
    async function readSyncPlusSource(): Promise<SourceFile[]> {
        const source = syncPlusDialog;
        const graph = source ? await registry.getGraph(source.graphId) : undefined;
        if (!graph || graph.backend !== "filesystem")
            throw new SyncPlusImportRefusal(
                `This folder graph is no longer in ${THIS_PLACE}'s list. Open it again from its folder to import it.`,
            );
        if (await isFolderLost(graph.handle)) throw new SyncPlusImportRefusal(lostFolderOf(graph.name));
        if (!(await ensurePermission(graph.handle, "read")))
            throw new SyncPlusImportRefusal(
                "EtherPK needs permission to read the graph's folder. Choose Import again and allow it when the browser asks.",
            );
        let walked;
        try {
            walked = await sourceFilesOf(graph.handle as FolderHandle);
        } catch (err) {
            console.error("Could not read the folder for Import to Sync+:", err);
            throw new SyncPlusImportRefusal(
                "Could not read the graph's folder. Check that it is still where it was, then try again.",
            );
        }
        // A copy of the graph that left files out would look whole, so a file that cannot be read stops it.
        refuseUnreadable(walked.unreadable);
        return walked.files;
    }

    function refuseUnreadable([first, ...others]: string[]): void {
        if (first === undefined) return;
        const more = others.length > 0 ? ` and ${others.length} other ${others.length === 1 ? "file" : "files"}` : "";
        throw new SyncPlusImportRefusal(
            `${first}${more} could not be read. Close any program using ${others.length > 0 ? "the files" : "the file"}, then choose Import again.`,
        );
    }

    /**
     * Settle the keys on the server chosen, in front of the person, then start the import and close.
     * After that the toast owns the run, as for the Import dialog (ADR 0035).
     */
    async function startSyncPlusImport(run: {
        origin: string;
        name: string;
        files: SourceFile[];
        protectionKey: Uint8Array | null;
    }): Promise<void> {
        const source = syncPlusDialog;
        if (!source) return;
        // At most one import at a time, as the Import dialog has it.
        if (isRunning("import"))
            throw new SyncPlusImportRefusal(
                "An import is already running. Wait for it to finish, or cancel it first.",
            );
        const target = importTargets().find((candidate) => candidate.origin === run.origin);
        if (!target?.deps)
            throw new SyncPlusImportRefusal(
                target?.unavailableReason ?? "Sign in again, then try again.",
            );
        try {
            await importVaultReady(run.origin);
        } catch (err) {
            run.protectionKey?.fill(0);
            throw err;
        }
        const { deps } = target;
        void startImport({
            files: run.files,
            format: "etherpk",
            name: run.name,
            reportDate: new Date().toISOString().slice(0, 10),
            onOpen: onImported,
            onSettled: (result) => {
                // The header offers Import to Sync+ for this folder graph no longer.
                recordSyncPlusCopy(source.graphId, result.graphId);
                onImportSettled(result, run.origin);
            },
            destination: {
                kind: "server",
                deps: {
                    api: deps.api,
                    registry,
                    serverBaseUrl: deps.serverBaseUrl,
                    serverScope: deps.serverScope,
                    getWrapKey: () => unlockVaultInteractively(run.origin),
                    protectionKey: run.protectionKey,
                },
            },
        });
        pendingSyncPlusImport.clear();
        syncPlusDialog = null;
    }

    function cancelSyncPlusImport() {
        pendingSyncPlusImport.clear();
        syncPlusDialog = null;
    }

    /**
     * The person closed the question without choosing. In a Native App the shell was given the folder
     * when it was chosen or handed over, and gives it back unless a record of it is kept.
     */
    function declineFolderQuestion() {
        const question = folderQuestion;
        folderQuestion = null;
        if (question) void releaseFolder(question.handle);
    }

    /** The person closed the mirror warning. Nothing was written, and the folder is let go as after any other question. */
    function declineMirrorFolder() {
        const chosen = mirrorFolder;
        mirrorFolder = null;
        if (chosen) void releaseFolder(chosen.handle);
    }

    /** Import the mirror's folder into a new graph: the import copies the files and never writes here. */
    function importMirrorFolder() {
        const chosen = mirrorFolder;
        if (!chosen) return;
        mirrorFolder = null;
        importSourceFolder = chosen.handle;
        importSourceFormat = chosen.format;
        importDialog = true;
    }

    /** The person answered the question a chosen folder raised. Nothing was written before this. */
    async function answerFolderQuestion(choice: FolderChoice) {
        const question = folderQuestion;
        if (!question || folderQuestionBusy) return;
        folderQuestionBusy = true;
        folderQuestionError = null;
        try {
            if (choice === "import") {
                // The import copies into a new graph and never writes here; its own dialog takes over.
                importSourceFolder = question.handle;
                importSourceFormat = question.probe.format;
                folderQuestion = null;
                importDialog = true;
            } else if (choice === "graph") {
                // A graph in a folder listed as a Plain Folder takes it off that list, once the
                // graph is certain to open: a refusal leaves the list as it was.
                const listed = question.listed;
                const refusal = await openAsFolderGraph(question.handle, listed ? () => dropPlainFolder(listed) : undefined);
                if (refusal) folderQuestionError = refusal;
                else folderQuestion = null;
            } else {
                const folder = question.listed ?? (await registerPlainFolder(question.handle, plainRegistry, () => crypto.randomUUID(), Date.now));
                folderQuestion = null;
                await openPlainFolder(folder);
            }
        } catch (err) {
            console.error("Could not open the chosen folder:", err);
            folderQuestionError = describeChosenFolderFailure(err);
        } finally {
            folderQuestionBusy = false;
        }
    }

    /** Open a Plain Folder from its card: the browser asks again for a picked folder's access, which needs this press. */
    async function openPlainFolderCard(folder: PlainFolderRecord) {
        plainFolderMessage = null;
        try {
            if (!(await ensurePermission(folder.handle))) {
                plainFolderMessage = { id: folder.id, text: "The browser did not grant access to this folder. Press Open and choose Allow.", tone: "error" };
                return;
            }
            await openPlainFolder(folder);
        } catch (err) {
            plainFolderMessage = { id: folder.id, text: `Could not open this folder: ${err instanceof Error ? err.message : String(err)}`, tone: "error" };
        }
    }

    /**
     * Take a folder off this device's Plain Folders with what this browser kept for it, because a
     * graph is being created in it. The folder itself is kept hold of: the graph opens it next.
     */
    async function dropPlainFolder(folder: PlainFolderRecord) {
        await plainRegistry.remove(folder.id);
        localStorage.removeItem(`${LOCAL_LAYOUT_KEY_PREFIX}plain-folder:${folder.id}`);
        forgetRemoteImageTrust(folder.id, localStorage);
        forgetFileEditors(folder.id, localStorage);
        await idbUnsavedCopyBackend().removeFolder(folder.id);
    }

    /** The person closed the question about a graph's folder. Nothing was written, and the folder is let go. */
    function declineGraphFolder() {
        const handle = graphFolderAsked;
        graphFolderAsked = null;
        graphFolderError = null;
        if (handle) void releaseFolder(handle);
    }

    /** Open the folder as the graph it holds, which is what the question about it offers. */
    async function openGraphFolderAsked() {
        const handle = graphFolderAsked;
        if (!handle || graphFolderBusy) return;
        graphFolderBusy = true;
        graphFolderError = null;
        try {
            const refusal = await openAsFolderGraph(handle);
            if (refusal) graphFolderError = refusal;
            else graphFolderAsked = null;
        } catch (err) {
            console.error("Could not open the chosen folder:", err);
            graphFolderError = describeChosenFolderFailure(err);
        } finally {
            graphFolderBusy = false;
        }
    }

    /** Forget a Plain Folder on this device, with what this browser kept for it. The folder is not touched. */
    async function forgetPlainFolder(folder: PlainFolderRecord) {
        try {
            await plainRegistry.remove(folder.id);
            await releaseFolder(folder.handle);
            localStorage.removeItem(`${LOCAL_LAYOUT_KEY_PREFIX}plain-folder:${folder.id}`);
            forgetRemoteImageTrust(folder.id, localStorage);
            forgetFileEditors(folder.id, localStorage);
            await idbUnsavedCopyBackend().removeFolder(folder.id);
            await listPlainFolders();
        } catch (err) {
            plainFolderMessage = { id: folder.id, text: `Could not forget this folder: ${err instanceof Error ? err.message : String(err)}`, tone: "error" };
        }
    }

    /** A choice panel's button was pressed. A link to the account site is an anchor and never arrives here. */
    function runChoice(action: GraphChoiceAction) {
        // The panel creates a Folder Graph, as the Graphs tab's Folder menu does.
        if (action.kind === "open-folder") void openFolder("graph");
        else if (action.kind === "sign-in") connectManagedSync();
        // With no server held and no Managed Sync, this opens the Sync tab's form and says why.
        else if (action.kind !== "link") startCreateServerGraph();
    }

    /** Register the folder as a Folder graph and open it: what choosing a folder always did until ADR 0194. */
    async function openAsFolderGraph(handle: FolderHandle, beforeOpening?: () => Promise<void>): Promise<string | null> {
        // A mirror's folder is refused, a folder already open as a graph opens as that
        // graph, and any other is registered (open-chosen-folder.ts).
        const outcome = await openChosenFolder(handle, registry);
        if (outcome.kind === "refused") return outcome.message;
        await beforeOpening?.();
        await queueHistoryWrite(() => goto(graphUrl(graphAddressOf(outcome.graph)), { state: chosenGraphState(outcome.graph) }));
        return null;
    }

    function openPlainFolder(folder: PlainFolderRecord): Promise<void> {
        return queueHistoryWrite(() => goto(plainFolderUrl(folder.name), { state: chosenPlainFolderState(folder) }));
    }

    // A folder the operating system handed to a Native App, opened as one chosen here.
    $effect(() => {
        const folder = launchedFolder.current;
        if (!folder || !listReady) return;
        launchedFolder.set(null);
        untrack(() => openFolderHandle(folder)).catch((err: unknown) => {
            console.error("Could not open a folder:", err);
            setStatus("Could not open that folder. Try again, or choose a different one.", "error");
        });
    });

    /**
     * Choose a folder and open it. `intent` is what was chosen in the Folder menu, or pressed in a
     * first-run panel: a Folder Graph or a Plain Folder (chosen-folder-route.ts).
     */
    async function openFolder(intent: Exclude<FolderIntent, null>) {
        try {
            await openFolderHandle(await pickFolder(), intent);
        } catch (err) {
            // Closing the picker is a choice, not a failure: nothing is said and the page stays
            // as it was.
            if (isPickerCancel(err)) return;
            console.error("Could not open a folder:", err);
            setStatus(
                "Could not open that folder. Try again, or choose a different one.",
                "error",
            );
        }
    }

    /**
     * A folder or a markdown file dropped onto the page from the device's file manager: the folder
     * is looked at and asked about, and the file is shown on its own (dropped-entry.ts).
     */
    async function openDropped(event: DragEvent) {
        if (!carriesFiles(event.dataTransfer) || (event.target as Element | null)?.closest?.("dialog, [role='dialog']")) return;
        // A Native App's shell takes the drop, which gives it access to what was dropped.
        if (isNativeApp()) return;
        event.preventDefault();
        try {
            const dropped = await droppedHandle(event.dataTransfer);
            const refusal = dropRefusal(dropped);
            if (refusal) setStatus(refusal, "error");
            else if (dropped!.kind === "directory") await openFolderHandle(dropped as FolderHandle);
            else {
                launchedFiles.set([{ handle: dropped as FileHandle, folder: null }]);
                await goto("/open-file");
            }
        } catch (err) {
            console.error("Could not open what was dropped:", err);
            setStatus("Could not open what was dropped. Use the Folder button on the Graphs tab instead.", "error");
        }
    }

    /**
     * Open a folder the person chose or dropped. With no `intent` (a folder dropped on the page, or
     * handed over by the system) the person is asked what to open it as. Rejects when the folder
     * cannot be read.
     */
    async function openFolderHandle(handle: FolderHandle, intent: FolderIntent = null) {
        // Look inside before anything is written (choose-folder.ts), then do what the button
        // asked for where the folder allows it (chosen-folder-route.ts).
        const chosen = await examineChosenFolder(handle, {
            plainFolders: () => plainRegistry.list(),
            knownFolders: () => readKnownGraphFolders(),
            treeOf: treeAdapterFor,
        });
        const route = routeChosenFolder(chosen, intent);
        if (route.kind === "refuse") {
            setStatus(route.message, "error");
            void releaseFolder(handle);
        } else if (route.kind === "mirror-warning") {
            // Another device's mirror: opening it as it stands would lose edits to the mirror's next pass.
            mirrorFolder = { handle, marker: route.mirror.marker, format: route.format };
        } else if (route.kind === "open-plain") {
            await openPlainFolder(route.folder);
        } else if (route.kind === "add-plain") {
            await openPlainFolder(await registerPlainFolder(handle, plainRegistry, () => crypto.randomUUID(), Date.now));
        } else if (route.kind === "open-graph") {
            const refusal = await openAsFolderGraph(handle);
            if (refusal) setStatus(refusal, "error");
        } else if (route.kind === "holds-graph") {
            graphFolderError = null;
            graphFolderAsked = handle;
        } else {
            folderQuestionError = null;
            folderQuestion =
                route.kind === "ask"
                    ? { handle, probe: route.verdict.probe, choices: route.verdict.choices, preferred: route.verdict.preferred, graphAsked: false, listed: null }
                    : // A listed Plain Folder was not looked inside when it was recognised: look now, for what the question says.
                      {
                          handle,
                          probe: chosen.kind === "ask" ? chosen.verdict.probe : await probeFolder(treeAdapterFor(handle)),
                          choices: route.choices,
                          preferred: route.choices[0],
                          graphAsked: true,
                          listed: route.listed,
                      };
        }
    }

    /** The server the New Synced Graph dialog starts on: `preferred` when it can take a graph. */
    function newGraphOrigin(usable: string[], preferred: string | null): string | null {
        if (preferred && usable.includes(preferred)) return preferred;
        return defaultServerForNewGraph(usable, readLastNewGraphServer(), managedServer?.origin ?? null);
    }

    /**
     * Step 1 of creation: ask for a name, and with more than one server held, which server. The
     * account checks answer first, so a server whose plan cannot take the graph is offered with its
     * reason rather than refused after the name is typed. The keys wait for Create, when the server
     * is known. `preferredOrigin` is the server the dialog starts on, when it can take a new graph.
     */
    function startCreateServerGraph(preferredOrigin: string | null = null) {
        if (createPending) return;
        if (servers.length === 0) {
            // Nothing to create a synced graph through yet, so start the way to one rather than
            // refusing: the EtherPK sign-in, which comes back here.
            if (signsInToManagedSync()) {
                connectManagedSync();
                return;
            }
            // A custom server's address and token, asked for where they are typed.
            setStatus(
                serverBaseUrl.trim()
                    ? "Connect this device to a Sync Server to create a synced graph: enter an access token from it below."
                    : "Connect this device to a Sync Server to create a synced graph: enter its address and an access token below.",
            );
            void openSyncPanel("add");
            return;
        }
        createPending = true;
        void (async () => {
            try {
                // The plans are only known once the account checks have answered; a click that
                // lands before then waits for them rather than racing them (it then either
                // proceeds or is refused, exactly as a later click would be).
                await Promise.all(servers.map((server) => server.accountCheck));
                const usable = orderedServers.filter(
                    (server) => server.createBlockedReason === null,
                );
                if (servers.length === 1) {
                    const only = servers[0];
                    // Signed out, or the token refused: naming a graph could only fail later.
                    if (only.authState === "signed-out") {
                        startSignIn(only);
                        return;
                    }
                    // An account without Sync+: Billing, where it starts, in place of a refusal.
                    if (only.syncPlusRequired && corporateBillingUrl) {
                        leaveFor(corporateBillingUrl);
                        return;
                    }
                    if (only.createBlockedReason) {
                        setStatus(only.createBlockedReason, "error");
                        return;
                    }
                } else if (usable.length === 0) {
                    setStatus(
                        "None of your Sync Servers can take a new graph now. Each one's group below says why.",
                        "error",
                    );
                    return;
                }
                createName = "";
                createError = null;
                createOrigin = newGraphOrigin(usable.map((server) => server.origin), preferredOrigin);
                createDialog = true;
            } finally {
                createPending = false;
            }
        })();
    }

    /**
     * Create the graph on the server chosen. Its plan is checked again and its keys settled first,
     * in front of the person: naming a graph this device cannot key, then creating it server-side
     * only to fail, used to leave an empty graph against the owner's allowance, and on a keyless
     * account the code ritual belongs before the graph, not after it.
     */
    async function createServerGraph() {
        const name = createName.trim();
        const server = serverFor(createOrigin);
        if (createBusy || !name) return;
        if (!server) {
            createError = "Choose the Sync Server to store the graph on.";
            return;
        }
        createBusy = true;
        createError = null;
        try {
            createStage = "Checking your plan…";
            await server.accountCheck;
            if (server.createBlockedReason) {
                createError = server.createBlockedReason;
                return;
            }
            createStage = "Preparing your Encryption Keys…";
            await ensureAccountKeysReady(server);
            createStage = "Creating…";
            const graph = await server.api.createGraph(); // server stores no name (ADR 0024)
            const keys = await withGraphCleanupOnFailure(
                server.api,
                graph.id,
                () =>
                    ensureGraphKeys(
                        server.api,
                        graph.id,
                        () => unlockVaultInteractively(server.origin),
                        { newGraph: true },
                    ),
            );
            const { recoveryCodeJustGenerated, deviceKey, commit } = keys;
            server.cacheKey(deviceKey);
            // The name lands in the local registry now; the first open seeds it into the
            // encrypted meta map (ADR 0031), where it becomes canonical for every member.
            await registry.insertGraph({
                id: graph.id,
                name,
                backend: "server",
                createdAt: Date.now(),
                handle: { rootDocId: graph.rootDocId },
                serverScope: requireServerScope(server.origin),
                membershipActive: true,
            });
            rememberNewGraphServer(server.origin);
            // Created here and empty: its first open on this device writes the Welcome page
            // (ADR 0183). No other device is told to, so the page is written once.
            leaveWelcomeClaim(graph.id);
            createDialog = false;
            if (recoveryCodeJustGenerated) {
                // Prevention (ADR 0029): the vault is written only once the code is acknowledged.
                // Creation still navigates on confirm - unlike an import, the user has been
                // waiting on a dialog and has gone nowhere.
                promptRecoveryCode({
                    code: recoveryCodeJustGenerated,
                    arrival: "first",
                    ...recoveryCodeServer(server.origin),
                    storage: storageOffer(server, false),
                    commit,
                    then: (err) => {
                        if (err)
                            return setStatus(
                                `Saved your Recovery Code. ${describeSyncFailure(err, "finish setup")}`,
                                "error",
                            );
                        void queueHistoryWrite(() => goto(graphUrl({ where: "sync", name: graph.id })));
                    },
                });
                return;
            }
            await commit();
            await queueHistoryWrite(() => goto(graphUrl({ where: "sync", name: graph.id })));
        } catch (err) {
            createError = describeSyncFailure(err, "create a synced graph");
        } finally {
            createBusy = false;
            createStage = "Creating…";
        }
    }

    /**
     * A graph exists on the server the moment it is created, before it can be keyed. If the
     * keying or registration that follows fails, remove it: an empty graph nobody can open
     * still counts against the owner's allowance (runServerImport does the same).
     */
    async function withGraphCleanupOnFailure<T>(
        api: SyncApi,
        graphId: string,
        work: () => Promise<T>,
    ): Promise<T> {
        try {
            return await work();
        } catch (err) {
            await api.deleteGraph(graphId).catch(() => {});
            throw err;
        }
    }

    /**
     * The import SUCCEEDED, wherever the user now is. Cache the device key and, on a fresh
     * account, start the Recovery Code ritual immediately - the identity and keyring exist
     * only in memory until `commit()`, so this cannot wait on the user pressing "Open"
     * (ADR 0029 + 0035). It deliberately does NOT navigate: an eight-minute background
     * import must not yank the user out of whatever they moved on to.
     */
    function onImportSettled(
        result: {
            graphId: string;
            recoveryCode?: string;
            commit?: (storage?: RecoveryCodeStorage) => Promise<void>;
            deviceKey?: Uint8Array;
        },
        origin: string | null,
    ) {
        if (result.deviceKey && origin) {
            const server = serverFor(origin);
            if (server) server.cacheKey(result.deviceKey);
        }
        // An import runs in the background and finishes wherever the user has wandered to. When
        // that is this page, the new graph would otherwise be missing from both lists until a
        // reload - the local registry is read on mount, and the synced panel with it.
        void refresh();
        if (result.recoveryCode && origin) {
            const importedTo = serverFor(origin);
            promptRecoveryCode({
                code: result.recoveryCode,
                arrival: "first",
                ...recoveryCodeServer(origin),
                storage: importedTo ? storageOffer(importedTo, false) : undefined,
                // A code always arrives with the write that makes it real; an import that
                // somehow reports one without it has nothing left to persist.
                commit: result.commit ?? (async () => {}),
                // No navigation here: the toast's "Open" owns that.
                then: (err) => {
                    if (err)
                        setStatus(
                            `Saved your Recovery Code. ${describeSyncFailure(err, "finish setup")}`,
                            "error",
                        );
                },
            });
        }
    }

    /** The finished toast's "Open" button - the only thing that navigates. */
    function onImported(result: { graphId: string }) {
        void queueHistoryWrite(async () => {
            // The address needs the record: a folder graph is named by its folder (ADR 0192).
            const graph = await registry.getGraph(result.graphId);
            if (graph) await goto(graphUrl(graphAddressOf(graph)), { state: chosenGraphState(graph) });
            else await goto("/dashboard");
        });
    }

    async function openGraph(graph: GraphRecord) {
        if (graph.backend === "server") {
            await queueHistoryWrite(() => goto(graphUrl(graphAddressOf(graph))));
            return;
        }
        const granted = await ensurePermission(graph.handle);
        if (!granted) {
            setRowStatus(
                graph.id,
                `Permission to "${graph.name}" was denied. Grant access when the browser asks, then open it again.`,
                "error",
            );
            return;
        }
        // The address of a folder graph is its folder's name, which another folder may share:
        // the entry carries which graph was opened, so the workspace does not ask (chosen-graph.ts).
        await queueHistoryWrite(() => goto(graphUrl(graphAddressOf(graph)), { state: chosenGraphState(graph) }));
    }

    /**
     * The graph's search index goes from this browser with the graph: it holds the graph's note
     * text, block by block. Not awaited: the discard waits for a worker that is still letting go
     * of the pool, and a tab that still has the graph open keeps it, in which case the sweep the
     * next time this page loads discards it ({@link sweepIndexPools}).
     */
    function discardGraphIndex(graphId: string): void {
        void discardIndexPool(graphId).catch((error) =>
            console.warn(
                "[index] could not discard the search index of",
                graphId,
                error,
            ),
        );
    }

    /**
     * Discard the search index of every graph this browser holds no record of: one a tab held
     * when it was deleted, left or forgotten, or one an older build left behind. Against every
     * record on the device, not the list this page shows: a signed-out, expired or other account
     * hides its synced graphs without them being gone, and sweeping against the visible list
     * would discard their indexes after every session expiry. A registry read of its own, so an
     * unreadable registry sweeps nothing rather than everything.
     */
    async function sweepIndexPools(): Promise<void> {
        try {
            await discardUnlistedIndexPools(await registry.listAllGraphIds());
        } catch (error) {
            console.warn(
                "[index] could not sweep unlisted search indexes",
                error,
            );
        }
    }

    /** A synced registry record's root document id, which lives on its handle. */
    function rootDocIdOf(graph: GraphRecord): string {
        return (graph.handle as { rootDocId: string }).rootDocId;
    }

    /** The unsent documents the open dialog listed for `graphId`: what the person agreed to lose. */
    function agreedUnsent(graphId: string): string[] {
        return discardUnsent?.graphId === graphId
            ? discardUnsent.unsent.map((document) => document.docId)
            : [];
    }

    /**
     * Read what this browser holds for a synced graph that the server never received, before a
     * dialog offers to delete it. A failed read opens nothing: deleting what could not be checked
     * is exactly the loss this guards against.
     */
    async function checkUnsentBeforeDiscard(
        graphId: string,
        rootDocId: string,
        name: string,
    ): Promise<boolean> {
        discardChecking = graphId;
        try {
            discardUnsent = {
                graphId,
                unsent: await staleCopyUnsentChanges(graphId, rootDocId),
                downloaded: false,
            };
            return true;
        } catch (err) {
            console.error(`Could not check the copy of ${name}:`, err);
            setStatus(
                `Could not check ${THIS_PLACE}'s copy of "${name}" for changes the server has not received, so nothing was changed. Try again.`,
                "error",
            );
            return false;
        } finally {
            discardChecking = null;
        }
    }

    /** Ask before forgetting a Folder Graph. A synced graph is not forgotten one at a time (ADR 0244). */
    function askForget(graph: GraphRecord) {
        forgetError = null;
        forgetConfirm = graph;
    }

    async function askLeave(server: SyncServerView, graph: SyncedGraphView) {
        if (discardChecking) return;
        discardUnsent = null;
        if (
            !(await checkUnsentBeforeDiscard(
                graph.id,
                graph.rootDocId,
                graph.name,
            ))
        )
            return;
        leaveConfirm = { server, graph };
    }

    /**
     * Start removing the synced graphs this browser holds for `server` (null: for servers the
     * device no longer holds), under any account: count what each copy holds that the server never
     * received first. A copy that cannot be checked stops it, since deleting what could not be
     * checked is the loss the check exists to prevent.
     */
    async function startRemoveCopies(server: SyncServerView | null) {
        if (removeCopiesChecking || removeSynced) return;
        removeCopiesChecking = server?.origin ?? "unheld";
        try {
            const held = servers.map((each) => each.origin);
            // Read again: what is stored may have changed since the section was drawn.
            const records = (await createIdbGraphStoragePort().getAll()).filter((record) => record.backend === "server");
            const copies = storedCopies(records, await downloadedOf(records), listedAgain).filter(
                (record) => copyServer(record, held) === (server?.origin ?? null),
            );
            const checked: Array<{
                graph: GraphRecord;
                unsent: UnsentDocument[];
            }> = [];
            for (const graph of copies) {
                checked.push({
                    graph,
                    unsent: await staleCopyUnsentChanges(
                        graph.id,
                        rootDocIdOf(graph),
                    ),
                });
            }
            if (checked.length === 0) {
                await listRegistry();
                setStatus(
                    server
                        ? `No synced graphs from ${server.name} are stored in ${THIS_PLACE}.`
                        : `No synced graphs from other Sync Servers are stored in ${THIS_PLACE}.`,
                );
                return;
            }
            removeSynced = {
                server,
                held: checked,
                downloaded: false,
                grew: false,
            };
        } catch (err) {
            console.error("Could not check this browser's synced graphs:", err);
            setStatus(
                `Could not check ${THIS_PLACE}'s synced graphs for changes the server has not received, so nothing was removed. Try again.`,
                "error",
            );
        } finally {
            removeCopiesChecking = null;
        }
    }

    /**
     * Save unsent changes before they are discarded. True once every file is kept: an app that asks
     * where to save can be told not to, and then nothing may say that they were downloaded.
     */
    async function savedUnsent(copies: { unsent: UnsentDocument[]; name: string }[]): Promise<boolean> {
        try {
            for (const { unsent, name } of copies) {
                if (unsent.length > 0 && (await saveUnsentChangesFile(unsent, name)) === "cancelled") return false;
            }
            return true;
        } catch (err) {
            console.error("Could not save unsent changes:", err);
            showNotice({ id: "unsent-changes", tone: "error", text: `The unsent changes were not saved. ${saveFailureReason(err)}` });
            return false;
        }
    }

    async function downloadRemoveSyncedUnsent() {
        const shown = removeSynced;
        if (!shown) return;
        const copies = shown.held.map(({ graph, unsent }) => ({ unsent, name: graph.name }));
        if ((await savedUnsent(copies)) && removeSynced === shown) removeSynced = { ...shown, downloaded: true };
    }

    /**
     * Remove them: each copy goes only if what is unsent in it is what the dialog showed
     * (`discardUnlessUnsent` counts again). The keys are left as they are: signing out is what
     * locks them, and the section says to do that first on a shared machine. Other servers' copies
     * are untouched, and the graphs stay on their server, listed here while its keys are unlocked.
     */
    async function executeRemoveSynced() {
        const pending = removeSynced;
        if (!pending || removeSyncedBusy) return;
        removeSyncedBusy = true;
        const grew: Array<{ graph: GraphRecord; unsent: UnsentDocument[] }> =
            [];
        let removed = 0;
        const where = pending.server
            ? pending.server.name
            : "Sync Servers this device no longer holds";
        try {
            for (const { graph, unsent } of pending.held) {
                const outcome = await discardUnlessUnsent(
                    { graphId: graph.id, rootDocId: rootDocIdOf(graph) },
                    {
                        inspect: staleCopyUnsentChanges,
                        discard: () => forgetGraphOnDevice(graph),
                        agreed: unsent.map((document) => document.docId),
                    },
                );
                if (outcome.kind === "confirm")
                    grew.push({ graph, unsent: outcome.unsent });
                else removed += 1;
            }
            removeSynced =
                grew.length > 0
                    ? { ...pending, held: grew, downloaded: false, grew: true }
                    : null;
            await refresh();
            if (grew.length === 0) {
                const copies =
                    removed === 1
                        ? "copy of 1 synced graph"
                        : `copies of ${removed} synced graphs`;
                setStatus(
                    `Removed ${THIS_PLACE}'s ${copies} from ${where}. The graphs are still on the sync server.`,
                );
            }
        } catch (err) {
            removeSynced = null;
            await refresh();
            setStatus(
                `${describeSyncFailure(err, `remove the synced graphs from ${where} from ${THIS_PLACE}`)} ${removed} of ${pending.held.length} were removed - try again for the rest.`,
                "error",
            );
        } finally {
            removeSyncedBusy = false;
        }
    }

    async function downloadDiscardUnsent(name: string) {
        const shown = discardUnsent;
        if (!shown) return;
        if ((await savedUnsent([{ unsent: shown.unsent, name }])) && discardUnsent === shown) discardUnsent = { ...shown, downloaded: true };
    }

    /**
     * Forget a Folder Graph (confirmed via dialog): this device's record of it and what the browser
     * kept for it. Its folder and files are not touched.
     */
    async function executeForget() {
        const graph = forgetConfirm;
        if (!graph || forgetBusy) return;
        forgetBusy = true;
        forgetError = null;
        try {
            await forgetGraphOnDevice(graph);
            forgetConfirm = null;
            await refresh();
        } catch (err) {
            forgetError = describeSyncFailure(err, "forget the graph");
        } finally {
            forgetBusy = false;
        }
    }

    /**
     * The held server a synced record lives on, or null with its row told why: the page never
     * acts on a graph through a server other than its own.
     */
    function serverOfRecord(graph: GraphRecord): SyncServerView | null {
        const server = serverFor(graph.serverScope?.serverOrigin);
        if (!server) {
            setRowStatus(
                graph.id,
                `This device is not connected to the Sync Server that stores this graph. Add it on the ${syncTab} tab.`,
                "error",
            );
        }
        return server;
    }

    /** Open the rename dialog — a synced rename needs the vault (it writes the meta map). */
    function renameGraph(graph: GraphRecord) {
        if (graph.backend !== "server") {
            renameDialog = graph;
            return;
        }
        const server = serverOfRecord(graph);
        if (!server) return;
        void requireUnlockedVault(server, async () => {
            renameDialog = graph;
        });
    }

    /**
     * Everything a short-lived meta session needs: config + sync token + the vault keyring.
     * A caller that already opened the vault passes the keyring; one that wants to await the
     * publish passes its own publisher's `publish`.
     */
    async function metaSessionDepsFor(
        graphId: string,
        rootDocId: string,
        origin: string,
        options: {
            keyring?: GraphKeyring;
            publishName?: (name: string) => void;
        } = {},
    ): Promise<SyncedMetaSessionDeps> {
        const connection = resolveSyncedGraphConnection(graphId, origin);
        if (!connection)
            throw new Error(
                `This device is not connected to ${syncServerName(origin)}. Connect to it on the ${syncTab} tab.`,
            );
        const { api } = connection;
        let keyring = options.keyring;
        if (!keyring) {
            // Typed, so the failure copy says the Encryption Keys are locked rather than blaming the
            // connection.
            if (!heldKey(origin)) throw new VaultLockedError();
            const opened = await openHeldVault({ api, origin });
            if (!opened) throw new Error("No vault on this device");
            keyring = opened.vault.keyrings.find((k) => k.graphId === graphId);
        }
        if (!keyring) throw new MissingGraphKeyError(graphId);
        const held = keyring;
        return {
            graphId,
            rootDocId,
            keyring: held,
            relayUrl: connection.relayUrl,
            token: connection.token,
            // A rename from this page reaches the server's name envelope like one from the
            // workspace does, so other devices label the graph by its new name.
            publishName:
                options.publishName ??
                createGraphNamePublisher({ api, keyring: held, graphId })
                    .publish,
        };
    }

    /** The deps for a graph already in the local registry (rootDocId and server live on its record). */
    function recordMetaDeps(
        graph: GraphRecord,
    ): Promise<SyncedMetaSessionDeps> {
        return metaSessionDepsFor(
            graph.id,
            (graph.handle as { rootDocId: string }).rootDocId,
            graph.serverScope!.serverOrigin,
        );
    }

    /** Open the shared Graph Settings dialog for a folder graph: resolve the folder, read settings.json. */
    async function openLocalSettings(graph: GraphRecord) {
        try {
            if (await isFolderLost(graph.handle)) {
                setRowStatus(graph.id, lostFolderOf(graph.name), "error");
                return;
            }
            const granted = await ensurePermission(graph.handle);
            if (!granted) {
                setRowStatus(
                    graph.id,
                    `Permission to "${graph.name}" was denied. Grant access when the browser asks, then open it again.`,
                    "error",
                );
                return;
            }
            const adapter = directoryAdapterFor(graph.handle as FolderHandle);
            const settings = await readGraphSettings(adapter);
            localSettings = {
                record: graph,
                settings,
                adapter,
            };
        } catch (err) {
            setRowStatus(
                graph.id,
                describeSyncFailure(err, "open the graph settings"),
                "error",
            );
        }
    }

    /**
     * Save from the folder-graph settings dialog, after each change: settings.json + the registry
     * display name. The dialog stays open and says how it went, so a failure rejects for it; one
     * that lands after it has closed is said on the graph's card instead.
     */
    async function saveLocalSettings(result: {
        name: string;
        settings: GraphSettings;
    }): Promise<void> {
        const ctx = localSettings;
        if (!ctx) return;
        try {
            await writeGraphSettings(ctx.adapter, result.settings);
            const record = persistableGraphRecord(
                ctx.record,
                result.name.trim() || ctx.record.name,
            );
            // The card shows the colour, so the registry's copy of it has to change with the save.
            await registry.insertGraph(
                withCachedToolbarColor(record, result.settings.toolbarColor) ??
                    record,
            );
            await refresh();
        } catch (err) {
            if (localSettings !== ctx) {
                setRowStatus(ctx.record.id, describeSyncFailure(err, "save the graph settings"), "error");
            }
            throw err;
        }
    }

    async function performRename(
        graph: GraphRecord,
        newName: string,
    ): Promise<void> {
        if (graph.backend === "server") {
            // The publish is awaited: the list read next takes each record's name from the
            // server's name envelope, and one read before the new name arrived there would put
            // the old name back on the row.
            const deps = await recordMetaDeps(graph);
            // Not null: `recordMetaDeps` has just resolved the same connection, and throws without one.
            const { api } = resolveSyncedGraphConnection(graph.id, graph.serverScope!.serverOrigin)!;
            const publisher = createGraphNamePublisher({ api, keyring: deps.keyring, graphId: graph.id });
            await renameSyncedGraph({ ...deps, publishName: publisher.publish }, newName);
            await publisher.settled();
        }
        await registry.insertGraph(persistableGraphRecord(graph, newName));
        await refresh();
        setRowStatus(graph.id, `Renamed to "${newName}".`);
    }

    /**
     * Shared Graph Settings for a synced graph (ADR 0031), edited from the picker over a
     * short-lived encrypted connection. Settings are one set per graph — every member
     * shares them, like the name.
     */
    function openSyncedSettings(graph: GraphRecord) {
        const server = serverOfRecord(graph);
        if (!server) return;
        void requireUnlockedVault(server, async () => {
            setRowStatus(graph.id, "Opening graph settings…");
            try {
                const session = await openSyncedGraphMetaSession(
                    await recordMetaDeps(graph),
                );
                syncedSettings = {
                    record: graph,
                    name: session.meta.name ?? graph.name,
                    settings: sanitizeGraphSettings(
                        session.meta.settings ?? {},
                    ),
                    session,
                };
                clearRowStatus(graph.id);
            } catch (err) {
                setRowStatus(
                    graph.id,
                    describeSyncFailure(err, "open graph settings"),
                    "error",
                );
            }
        });
    }

    /**
     * Save a synced graph's settings from the picker, after each change, over the session the
     * dialog opened; the session closes with the dialog. A failure rejects for the dialog to say,
     * and is said on the graph's card when it lands after the dialog has closed.
     */
    async function saveSyncedSettings(result: {
        name: string;
        settings: GraphSettings;
    }): Promise<void> {
        const ctx = syncedSettings;
        if (!ctx) return;
        try {
            await ctx.session.save(
                result.name,
                result.settings as Record<string, unknown>,
            );
            const record = persistableGraphRecord(ctx.record, result.name);
            await registry.insertGraph(
                withCachedToolbarColor(record, result.settings.toolbarColor) ??
                    record,
            );
            await refresh();
        } catch (err) {
            if (syncedSettings !== ctx) {
                setRowStatus(ctx.record.id, describeSyncFailure(err, "save the graph settings"), "error");
            }
            throw err;
        }
    }

    function inviteToGraph(
        server: SyncServerView,
        graphId: string,
        graphName?: string,
    ) {
        void requireUnlockedVault(server, async () => {
            const wrapKey = server.heldKey()!;
            try {
                // The same read the in-graph Share item makes (share-access.ts).
                const vaultKey = await vaultKeyForInvite(server.api, wrapKey, graphId);
                server.cacheKey(vaultKey); // self-heal: the vault key survives re-keys
                inviteDialog = { server, graphId, graphName, heldKey: vaultKey };
            } catch (err) {
                setRowStatus(
                    graphId,
                    describeSyncFailure(err, "start the invite"),
                    "error",
                );
            }
        });
    }

    /**
     * Open the shared transfer dialog for a graph the user owns (keyless — no unlock needed).
     *
     * A graph with no players still opens it. Refusing here reported "invite a player first"
     * into the page banner, which sits well above the row that was clicked; the dialog says
     * the same thing where the user is looking (rule 7: prefer local guidance to a dead end).
     */
    function startTransfer(server: SyncServerView, graph: SyncedGraphView) {
        clearRowStatus(graph.id);
        // Only somebody who has accepted holds the graph's key and can take it over.
        const candidates = (graph.members ?? []).filter(
            (m) => m.role === "player" && m.status !== "invited",
        );
        transferDialog = { server, graph, candidates };
    }

    /**
     * Open a graph its server lists and this device holds no record of: one that could not be
     * added when the list arrived, because its name could not be read or the write failed
     * (synced-graphs-on-device.ts). The record takes the name the row shows, or failing that the
     * one read from the encrypted meta map here; opening the graph refreshes it either way. The
     * same write repairs a record stranded under a previous account scope, and the workspace's
     * "Set it up here" runs it too (register-synced-graph.ts).
     */
    function openListed(server: SyncServerView, graph: SyncedGraphView) {
        const origin = server.origin;
        // Unlock-gated so the graph's REAL name can be read first: otherwise the record shows
        // the placeholder until the graph has loaded, and so does the header's Graphs menu.
        void requireUnlockedVault(server, async () => {
            // The row is already named: no root document download is needed.
            let name: string | undefined =
                graph.nameSource !== "placeholder" ? graph.name : undefined;
            if (!name) {
                // A read over the network, which can take a moment: say so on the row.
                setRowStatus(graph.id, "Opening…");
                try {
                    const session = await openSyncedGraphMetaSession(
                        await metaSessionDepsFor(
                            graph.id,
                            graph.rootDocId,
                            origin,
                        ),
                    );
                    try {
                        name = session.meta.name;
                    } finally {
                        session.close();
                    }
                } catch (err) {
                    // Keys that cannot open this graph are not "offline": opening it under a
                    // placeholder name would hide the fault behind a workspace that never loads.
                    // Say so, and add nothing.
                    if (
                        err instanceof EnvelopeError ||
                        err instanceof VaultLockedError
                    ) {
                        setRowStatus(
                            graph.id,
                            describeSyncFailure(err, "open the graph"),
                            "error",
                        );
                        return;
                    }
                    // Offline: keep the default; the open heals the name.
                    console.warn(
                        "[graphs] could not read the graph name before opening it; the open heals it",
                        err,
                    );
                }
            }
            let record: GraphRecord;
            try {
                record = await registerSyncedGraphOnDevice(
                    { id: graph.id, rootDocId: graph.rootDocId, name },
                    { registry, scope: requireServerScope(origin) },
                );
            } catch (err) {
                // Thrown inside the unlock continuation, this used to leave the row stuck on
                // its progress line with no explanation.
                setRowStatus(
                    graph.id,
                    describeSyncFailure(err, "open the graph"),
                    "error",
                );
                return;
            }
            clearRowStatus(graph.id);
            await openGraph(record);
        });
    }

    /** No name can be read for `graph`: its server's keys are locked here and no copy names it. */
    function nameIsLocked(server: SyncServerView, graph: SyncedGraphView): boolean {
        return serverKeysLocked(server) && graph.nameSource === "placeholder";
    }

    /** What a question about `graph` calls it: its name, or Locked graph, never a piece of its id. */
    function nameToConfirm(server: SyncServerView, graph: SyncedGraphView): string {
        return nameIsLocked(server, graph) ? LOCKED_GRAPH_NAME : graph.name;
    }

    async function askDelete(server: SyncServerView, graph: SyncedGraphView) {
        if (discardChecking) return;
        discardUnsent = null;
        deleteText = "";
        deleteError = null;
        if (
            !(await checkUnsentBeforeDiscard(
                graph.id,
                graph.rootDocId,
                graph.name,
            ))
        )
            return;
        deleteConfirm = { server, graph };
    }

    /**
     * Permanently delete an owned graph (confirmed by typing DELETE). Every member loses it, and
     * this browser's copy goes with its outbox, so the same unsent guard as Forget and Leave: the
     * count is taken again here, and a read that fails deletes nothing.
     */
    async function executeDelete() {
        const pending = deleteConfirm;
        if (!pending || deleteBusy || deleteText !== "DELETE") return;
        const { server, graph } = pending;
        // Read before the delete: afterwards the server no longer lists the graph.
        const deletedName = nameToConfirm(server, graph);
        deleteBusy = true;
        deleteError = null;
        try {
            const outcome = await discardUnlessUnsent(
                { graphId: graph.id, rootDocId: graph.rootDocId },
                {
                    inspect: staleCopyUnsentChanges,
                    discard: async () => {
                        await server.api.deleteGraph(graph.id);
                        await forgetGraphOnDevice({
                            id: graph.id,
                            backend: "server",
                        });
                    },
                    agreed: agreedUnsent(graph.id),
                },
            );
            if (outcome.kind === "confirm") {
                // Nothing deleted; the typed DELETE stays for the second confirmation.
                discardUnsent = {
                    graphId: graph.id,
                    unsent: outcome.unsent,
                    downloaded: false,
                    grew: true,
                };
                return;
            }
            discardUnsent = null;
            deleteConfirm = null;
            deleteText = "";
            await refresh();
            setStatus(
                `"${deletedName}" has been permanently deleted from ${server.name}.`,
            );
        } catch (err) {
            // Stay open: the typed DELETE is the expensive part, and making the user retype it
            // after the server's failure reads as a punishment for someone else's fault.
            deleteError = describeSyncFailure(err, "delete the graph");
        } finally {
            deleteBusy = false;
        }
    }

    /** Drop this user's Player membership (confirmed via dialog). Keyless, like transfer. */
    async function executeLeave() {
        const pending = leaveConfirm;
        if (leaveBusy || !pending) return;
        const { server, graph } = pending;
        const leftName = nameToConfirm(server, graph);
        leaveBusy = true;
        try {
            // Leaving deletes this browser's copy with its outbox, so the same guard as Forget:
            // nothing unsent is lost without the person having seen it counted.
            const outcome = await discardUnlessUnsent(
                { graphId: graph.id, rootDocId: graph.rootDocId },
                {
                    inspect: staleCopyUnsentChanges,
                    discard: async () => {
                        await server.api.leaveGraph(graph.id);
                        await forgetGraphOnDevice({
                            id: graph.id,
                            backend: "server",
                        });
                    },
                    agreed: agreedUnsent(graph.id),
                },
            );
            if (outcome.kind === "confirm") {
                discardUnsent = {
                    graphId: graph.id,
                    unsent: outcome.unsent,
                    downloaded: false,
                    grew: true,
                };
                return;
            }
            discardUnsent = null;
            leaveConfirm = null;
            await refresh();
            setStatus(
                `You have left "${leftName}". Ask the owner for a new invite to rejoin.`,
            );
        } catch (err) {
            setRowStatus(
                graph.id,
                describeSyncFailure(err, "leave the graph"),
                "error",
            );
            leaveConfirm = null;
            discardUnsent = null;
        } finally {
            leaveBusy = false;
        }
    }

    /**
     * Accept an invite, first step (ADR 0126): check its signature, and the inviter's fingerprint
     * against this account's pins, and show what was found. The account's own identity and its
     * pins are in the vault, so the keys must be unlocked. Nothing is accepted until the user
     * confirms in the dialog.
     */
    function acceptInvite(server: SyncServerView, invite: PendingInvite) {
        if (checkingInvite) return;
        checkingInvite = invite.id;
        void requireUnlockedVault(server, async () => {
            try {
                acceptCheck = {
                    server,
                    invite,
                    check: await inspectInvite(
                        server.api,
                        invite,
                        server.heldKey()!,
                    ),
                };
            } catch (err) {
                setStatus(describeSyncFailure(err, "check the invite"), "error");
            }
        }).finally(() => {
            checkingInvite = null;
        });
    }

    /**
     * Accept an invite the user has checked, against the fingerprint they were shown. When this
     * browser already holds a copy of the graph with changes the server never received, nothing
     * is accepted yet: the dialog below names what would be lost. A failure to read the copy
     * accepts nothing and deletes nothing.
     */
    async function acceptCheckedInvite(
        server: SyncServerView,
        invite: PendingInvite,
        confirmedFingerprint: string,
    ) {
        if (checkingInvite) return;
        checkingInvite = invite.id;
        try {
            const outcome = await acceptUnlessUnsent(invite, {
                inspect: staleCopyUnsentChanges,
                accept: () =>
                    acceptInviteDiscardingCopy(server, invite, confirmedFingerprint),
            });
            if (outcome.kind === "confirm") {
                const record = await registry
                    .getGraph(invite.graphId)
                    .catch(() => null);
                staleCopy = {
                    server,
                    invite,
                    confirmedFingerprint,
                    unsent: outcome.unsent,
                    graphName: record?.name ?? "Shared graph",
                    downloaded: false,
                };
            }
        } catch (err) {
            console.error("Could not check this browser's copy of the graph:", err);
            setStatus(
                `Could not check ${THIS_PLACE}'s copy of the graph, so nothing was accepted or deleted. Try again.`,
                "error",
            );
        } finally {
            checkingInvite = null;
        }
    }

    /**
     * Compare a member's Security Fingerprint before pinning it (ADR 0126). The member list
     * offers this only while the keys are unlocked here, because the pins are in the vault.
     */
    async function startVerifyMember(
        server: SyncServerView,
        member: SyncedMember,
    ) {
        const identity = publishedIdentity(member.identity);
        if (!identity) return;
        verifyingMember = {
            server,
            userId: member.userId,
            email: member.email,
            changed: member.trust === "changed",
            identity,
            fingerprint: await fingerprint(identity),
        };
    }

    /**
     * Compare the new fingerprint of the owner of a graph this account plays in, whose copy of the
     * graph's newest key was signed with keys other than the ones pinned for them (ADR 0127). Once
     * it is pinned, the next collection takes the copy in.
     */
    function startVerifyOwner(server: SyncServerView, view: SyncedGraphView) {
        const outcome = server.keyCopies[view.id];
        if (outcome?.kind !== "owner-key-changed") return;
        verifyingMember = {
            server,
            userId: outcome.ownerId,
            email: outcome.ownerEmail ?? "the owner",
            changed: true,
            identity: outcome.identity,
            fingerprint: outcome.fingerprint,
        };
    }

    /** Pin the fingerprint once the user has compared it. */
    async function pinVerifiedMember(pending: NonNullable<typeof verifyingMember>) {
        const heldKey = pending.server.heldKey();
        if (!heldKey) throw new VaultLockedError();
        await savePin(pending.server.api, heldKey, pending.userId, pending.identity, {
            email: pending.email,
            verified: true,
        });
    }

    /**
     * Collect the copies of graph keys waiting for this account on `server` (ADR 0127), while its
     * keys are unlocked here: each new epoch's key goes into the vault, and a copy that could not
     * be taken in is shown on its graph's row. Best effort: the next refresh tries again.
     */
    async function collectKeyCopies(server: SyncServerView): Promise<void> {
        const heldKey = server.heldKey();
        if (!heldKey) return;
        try {
            const { outcomes } = await collectKeyHandouts(server.api, heldKey);
            const refused: Record<string, HandoutOutcome> = {};
            for (const outcome of outcomes)
                if (outcome.kind !== "added" && outcome.kind !== "not-joined")
                    refused[outcome.graphId] = outcome;
            server.keyCopies = refused;
        } catch (err) {
            console.warn("[graphs] could not collect the keys of shared graphs", err);
        }
    }

    /**
     * Give each owned graph the server marks due a new key (ADR 0127): after a member left, was
     * removed or reset their account. One graph at a time, while the keys are unlocked here; a
     * graph whose change cannot go ahead says why on its row and is tried again next time.
     */
    async function rotateDueGraphs(server: SyncServerView, views: SyncedGraphView[]) {
        for (const view of views) {
            if (view.role !== "owner" || !view.rotationDue) continue;
            if (!server.heldKey()) {
                setRowStatus(
                    view.id,
                    `Somebody left this graph, so it needs a new Graph Key. Unlock your Encryption Keys on the ${syncTab} tab, and EtherPK makes one.`,
                );
                continue;
            }
            await rotateKey(server, view);
        }
    }

    /** Change one owned graph's key from this page, saying on its row how it went. */
    async function rotateKey(server: SyncServerView, view: SyncedGraphView): Promise<void> {
        const heldKey = server.heldKey();
        if (!heldKey) {
            setRowStatus(view.id, `Unlock your Encryption Keys on the ${syncTab} tab to change this graph’s Graph Key.`, "error");
            return;
        }
        if (server.rotating.has(view.id)) return;
        server.rotating = new Set([...server.rotating, view.id]);
        try {
            const result = await rotateGraphKeyOnce(server.api, heldKey, server.origin, view.id);
            const told = describeRotation(result, view.name);
            if (told) setRowStatus(view.id, told.text, told.tone);
            else addRowStatus(view.id, "This graph has a new key. Former members cannot read what is written from now on.");
            if (result.kind === "rotated")
                server.graphs = server.graphs.map((graph) =>
                    graph.id === view.id ? { ...graph, rotationDue: false } : graph,
                );
        } catch (err) {
            setRowStatus(view.id, describeSyncFailure(err, "change this graph’s key"), "error");
        } finally {
            const next = new Set(server.rotating);
            next.delete(view.id);
            server.rotating = next;
        }
    }

    /**
     * The owner's Rotate key: mark the graph due first, so a change cut short here is finished by
     * the next device, then make the new key.
     */
    async function rotateKeyNow(server: SyncServerView, view: SyncedGraphView) {
        // A press of its own: what the row said before is not added to.
        clearRowStatus(view.id);
        if (!server.heldKey()) {
            setRowStatus(view.id, `Unlock your Encryption Keys on the ${syncTab} tab to change this graph’s Graph Key.`, "error");
            return;
        }
        try {
            await server.api.requestRotation(view.id);
        } catch (err) {
            setRowStatus(view.id, describeSyncFailure(err, "change this graph’s key"), "error");
            return;
        }
        await rotateKey(server, view);
    }

    /**
     * Remove a Player the owner has confirmed removing (ADR 0127). The server closes their
     * connections at once and marks the graph due a new key, which the refresh then makes.
     */
    async function removeMember(server: SyncServerView, view: SyncedGraphView, member: SyncedMember) {
        if (removingMember) return;
        removingMember = member.userId;
        try {
            await server.api.removeMember(view.id, member.userId);
        } catch (err) {
            setRowStatus(view.id, describeSyncFailure(err, `remove ${member.email}`), "error");
            return;
        } finally {
            removingMember = null;
        }
        setRowStatus(view.id, `${member.email} no longer has access to this graph.`);
        await refreshSynced(server);
    }

    /** The person saw what would be lost and chose to accept anyway. */
    async function confirmStaleCopyDiscard() {
        const pending = staleCopy;
        if (!pending) return;
        // Closed first: accepting may need the unlock dialog, which must not stack on this one.
        staleCopy = null;
        await acceptInviteDiscardingCopy(
            pending.server,
            pending.invite,
            pending.confirmedFingerprint,
            pending.unsent.map((document) => document.docId),
            pending.graphName,
        );
    }

    async function downloadStaleCopy() {
        const shown = staleCopy;
        if (!shown) return;
        if ((await savedUnsent([{ unsent: shown.unsent, name: shown.graphName }])) && staleCopy === shown) staleCopy = { ...shown, downloaded: true };
    }

    /**
     * Accept, then replace any copy of the graph this browser holds with the server's: a copy
     * from an earlier membership (a tab that kept typing after the member was removed, or an
     * owner who deleted and re-shared) replayed now would land in the shared graph as if typed
     * today. Reached only when that copy has nothing unsent, or the person has confirmed
     * discarding the documents in `agreed`. The copy is checked again after any unlock prompt
     * and before the invite is accepted: another tab can have added unsent work in the meantime,
     * and then nothing is accepted and the dialog asks again with the new count.
     */
    function acceptInviteDiscardingCopy(
        server: SyncServerView,
        invite: PendingInvite,
        confirmedFingerprint: string,
        agreed: readonly string[] = [],
        graphName?: string,
    ): Promise<void> {
        return requireUnlockedVault(server, async () => {
            const heldKey = server.heldKey()!;
            try {
                let accepted:
                    | Awaited<ReturnType<typeof acceptInviteFlow>>
                    | undefined;
                const outcome = await discardUnlessUnsent(invite, {
                    inspect: staleCopyUnsentChanges,
                    agreed,
                    discard: async () => {
                        // Checked again inside: an inviter key that changed since the dialog
                        // showed it is refused rather than accepted.
                        accepted = await acceptInviteFlow(
                            server.api,
                            invite,
                            heldKey,
                            confirmedFingerprint,
                        );
                        await deleteGraphCache(accepted.graphId);
                        // Its kept files and queued uploads too, so none is sent into the graph rejoined (ADR 0143).
                        await deleteAssetCopies(accepted.graphId);
                    },
                });
                if (outcome.kind === "confirm" || !accepted) {
                    if (outcome.kind === "confirm") {
                        const record = await registry
                            .getGraph(invite.graphId)
                            .catch(() => null);
                        staleCopy = {
                            server,
                            invite,
                            confirmedFingerprint,
                            unsent: outcome.unsent,
                            graphName:
                                graphName ?? record?.name ?? "Shared graph",
                            downloaded: false,
                            grew: agreed.length > 0,
                        };
                    }
                    return;
                }
                discardGraphIndex(accepted.graphId);
                await registry.insertGraph({
                    id: accepted.graphId,
                    // The name travels inside the sealed invite (ADR 0031); older invites lack it.
                    name: accepted.name ?? "Shared graph",
                    backend: "server",
                    createdAt: Date.now(),
                    handle: { rootDocId: accepted.rootDocId },
                    serverScope: requireServerScope(server.origin),
                    membershipActive: true,
                });
                await refresh();
                setStatus(
                    "Invite accepted. The shared graph is now in your list.",
                );
            } catch (err) {
                setStatus(
                    describeSyncFailure(err, "accept the invite"),
                    "error",
                );
            }
        });
    }

    async function runUnlockThen() {
        const action = unlockThen;
        const server = serverFor(unlockOrigin);
        unlockThen = null;
        unlockCancelled = null;
        unlockOrigin = null;
        server?.syncUnlocked();
        if (action) await action();
        // The keys now open the name envelopes: label the graphs this device never added.
        if (server?.vaultUnlocked && server.authState === "authenticated")
            void refreshSynced(server);
        if (offerPasscodeAfterUnlock && devicePasscode.state() === "off") {
            offerPasscodeAfterUnlock = false;
            passcodePrompt = {
                mode: "set",
                intro: "Your Encryption Keys are unlocked again. Set a new passcode for this device, or leave it off. You can set one later on the This Device tab.",
                dismissLabel: "Leave it off",
            };
        }
    }

    /**
     * Mint the account's keys and Recovery Code on their own. Waiting for the first synced graph
     * made the ritual a surprise at the end of a long import, and left an account that had just
     * been reset with no way to get a code at all until it uploaded something.
     */
    function createKeys(server: SyncServerView) {
        void (async () => {
            try {
                await mintAccountKeysWithRitual(
                    server,
                    `These are your account's new Encryption Keys on ${server.name}. Every synced graph you create or join on this Sync Server from now on is protected by them.`,
                );
                setStatus(
                    `Encryption Keys created on ${server.name}. Your synced graphs there will use them from now on.`,
                );
            } catch (err) {
                // Another device had made the keys and the person closed the unlock that
                // followed: they chose to stop, so there is nothing to report.
                if (err instanceof UnlockCancelledError) return;
                setStatus(
                    describeSyncFailure(err, "create Encryption Keys"),
                    "error",
                );
            }
        })();
    }

    function regenerateKit(server: SyncServerView) {
        const origin = server.origin;
        void requireUnlockedVault(server, async () => {
            let prepared: RecoveryCodeRegeneration;
            try {
                prepared = await regenerateRecoveryCode(
                    server.api,
                    server.heldKey()!,
                );
            } catch (err) {
                setStatus(
                    describeSyncFailure(err, "regenerate the Recovery Code"),
                    "error",
                );
                return;
            }
            // Nothing has been written: the current code works until the user confirms they
            // have saved this one, and only then does commit re-wrap the vault (ADR 0029,
            // amended 2026-09-17). A crash or a closed tab before that changes nothing.
            let deviceKey: Uint8Array | null = null;
            let stored = false;
            promptRecoveryCode({
                code: prepared.code,
                arrival: "regenerate",
                ...recoveryCodeServer(origin),
                reason: `Your current Recovery Code for ${server.name} still works. When you continue, it stops working for good and only this new Recovery Code can unlock your Encryption Keys there. Save this one first.`,
                storage: storageOffer(
                    server,
                    true,
                    `Your current Recovery Code for ${server.name} stops working when you continue.`,
                ),
                commit: async (storage) => {
                    stored = storage === "stored";
                    deviceKey = await prepared.commit(storage);
                },
                cancel: () => setStatus("Your Recovery Code is unchanged."),
                then: (err) => {
                    if (err) {
                        void settleFailedRegenerate(prepared, err, server);
                        return;
                    }
                    // Cached only now: for a legacy vault the upgrade minted this key at commit.
                    server.cacheKey(deviceKey!);
                    void server.refreshRecoveryCodeStorage();
                    setStatus(
                        stored
                            ? `${recoveryCodeKeeper(server.account!, server.name)} now stores a new Recovery Code for ${server.name}. The earlier Recovery Code no longer works.`
                            : REGENERATE_ACTIVE,
                    );
                },
            });
        });
    }

    const REGENERATE_ACTIVE =
        "Your new Recovery Code is active. The old one no longer works.";

    /**
     * A commit that threw is ambiguous: a request can time out after the server applied it.
     * Telling the user "your old code still works" when it does not would have them discard
     * the only working code, so ask the server which code opens the vault before saying
     * anything. Three honest outcomes; the third is the one where the server cannot be reached.
     */
    async function settleFailedRegenerate(
        prepared: RecoveryCodeRegeneration,
        err: Error,
        server: SyncServerView,
    ): Promise<void> {
        let active: Uint8Array | null;
        try {
            active = await prepared.activeVaultKey();
        } catch {
            setStatus(
                "Could not confirm the change. Keep the new Recovery Code you saved, and keep the old one too until you are back online and can regenerate again.",
                "error",
            );
            return;
        }
        if (active) {
            server.cacheKey(active);
            setStatus(REGENERATE_ACTIVE);
            return;
        }
        setStatus(
            `${describeSyncFailure(err, "regenerate the Recovery Code")} Nothing changed. Your current Recovery Code still works and the new one was not activated. Try again.`,
            "error",
        );
    }

    /**
     * Key Replacement (ADR 0128), once the user has confirmed it on the Sync tab: a new Recovery
     * Code, vault key and identity, with every other device cut off. The code is shown first, and
     * nothing changes until the user confirms they saved it, as with Regenerate.
     */
    function replaceKeys(server: SyncServerView) {
        const origin = server.origin;
        void requireUnlockedVault(server, async () => {
            let prepared: PreparedKeyReplacement;
            try {
                prepared = await prepareKeyReplacement(server.api, server.heldKey()!);
            } catch (err) {
                setStatus(describeSyncFailure(err, "replace your Encryption Keys"), "error");
                return;
            }
            let replaced: KeyReplacementResult | null = null;
            promptRecoveryCode({
                code: prepared.code,
                arrival: "replace",
                ...recoveryCodeServer(origin),
                reason: `Your current Encryption Keys and Recovery Code for ${server.name} keep working until you continue. Then only this Recovery Code unlocks your Encryption Keys there, and your other devices must be unlocked again. Save it first.`,
                storage: storageOffer(
                    server,
                    true,
                    `Your current Encryption Keys and Recovery Code for ${server.name} stop working when you continue, and your other devices must be unlocked again.`,
                ),
                commit: async (storage) => {
                    setStatus(`Replacing your Encryption Keys on ${server.name}…`);
                    replaced = await prepared.commit(storage);
                },
                cancel: () => setStatus("Your Encryption Keys are unchanged."),
                then: (err) => {
                    if (err) {
                        void settleFailedReplacement(prepared, err, server);
                        return;
                    }
                    void finishReplacement(server, replaced!);
                },
            });
        });
    }

    /**
     * After the keys were replaced: take up what this device needs to carry on, give every graph
     * the account owns a new key, and tell the user what they still have to do.
     */
    async function finishReplacement(server: SyncServerView, result: KeyReplacementResult) {
        server.cacheKey(result.vaultKey);
        // The replacement revoked every credential issued before it, this device's included.
        let api = server.api;
        if (result.accessToken && server.connection.kind === "custom") {
            try {
                api = syncApiFor(
                    await ownConnectionChange(() =>
                        saveCustomSyncConnection(server.connection.serverBaseUrl, result.accessToken!),
                    ),
                );
            } catch (err) {
                // The old token was revoked with the keys, so without this one the server is out of reach.
                setStatus(
                    `${describeSyncFailure(err, "save the new access token")} Your Encryption Keys were replaced. Add a new access token for ${server.name} to keep syncing there.`,
                    "error",
                );
                return;
            }
            reconcileServers();
        } else if (server.connection.kind === "managed") {
            // The next managed token from Corporate is issued after the replacement.
            await freshManagedBearerToken().catch(() => undefined);
        }

        const names = new Map(server.graphs.map((graph) => [graph.id, graph.name]));
        const nameOf = (graphId: string) => names.get(graphId) ?? "a graph";
        const items: string[] = [];
        for (const [index, graphId] of result.ownedGraphIds.entries()) {
            setStatus(`Giving ${nameOf(graphId)} a new key (${index + 1} of ${result.ownedGraphIds.length})…`);
            try {
                const rotation = await rotateGraphKeyOnce(api, result.vaultKey, server.origin, graphId);
                const told = describeRotation(rotation, nameOf(graphId));
                if (told?.tone === "error") items.push(told.text);
            } catch (err) {
                items.push(`${describeSyncFailure(err, `give ${nameOf(graphId)} a new key`)} It is tried again when you next open the graph.`);
            }
        }
        const inviteName = (graphId: string) => {
            const invite = server.invites.find((pending) => pending.graphId === graphId);
            return invite ? (server.inviteNames[invite.id] ?? "a graph") : "a graph";
        };
        for (const invite of result.declinedInvites) {
            items.push(`${invite.inviterEmail ?? "Someone"} invited you to ${inviteName(invite.graphId)}. Ask them to invite you again.`);
        }
        for (const invite of result.withdrawnInvites) {
            items.push(`Your invite to ${invite.inviteeEmail ?? "someone"} for ${nameOf(invite.graphId)} was cancelled. Invite them again.`);
        }
        for (const shared of result.sharedGraphs) {
            items.push(
                `${nameOf(shared.graphId)}: ask ${shared.ownerEmail ?? "its owner"} to compare your new security fingerprint, then select Rotate key on that graph.`,
            );
        }
        const managed = server.connection.kind === "managed";
        showNotice({
            id: `keys-replaced:${server.origin}`,
            tone: "info",
            dismissal: "manual",
            title: `Your Encryption Keys on ${server.name} were replaced`,
            text: `Your other devices must be unlocked again. Your new security fingerprint is ${result.fingerprint}.${items.length > 0 ? " Still to do:" : ""}`,
            items,
            footnote: managed
                ? "Devices still signed in to your EtherPK Account can still reach the server. They cannot unlock your new Encryption Keys, but they could reset them. To sign them out, open your Account and go to Sessions."
                : undefined,
            actions:
                managed && corporateAccountUrl
                    ? [
                          {
                              id: "keys-replaced-account",
                              label: "Open Account",
                              run: () => {
                                  window.open(corporateAccountUrl!, "_blank", "noopener");
                              },
                          },
                      ]
                    : undefined,
        });
        setStatus(`Your Encryption Keys on ${server.name} were replaced.`);
        await refresh();
    }

    /**
     * A replacement whose request threw may still have landed: the server is asked which code opens
     * the vault before the user is told anything, as for Regenerate.
     */
    async function settleFailedReplacement(prepared: PreparedKeyReplacement, err: Error, server: SyncServerView): Promise<void> {
        let active: Uint8Array | null;
        try {
            active = await prepared.activeVaultKey();
        } catch {
            setStatus(
                "Could not confirm whether your Encryption Keys were replaced. Keep the new Recovery Code you saved, and the old one too, until you are back online and can check.",
                "error",
            );
            return;
        }
        if (active) {
            server.cacheKey(active);
            setStatus(
                `Your Encryption Keys on ${server.name} were replaced, but this device did not get the details back. If it signs in with an access token, add a new one in Sync settings.`,
                "error",
            );
            await refresh();
            return;
        }
        setStatus(
            `${describeSyncFailure(err, "replace your Encryption Keys")} Nothing changed: your current Encryption Keys and Recovery Code still work. Try again.`,
            "error",
        );
    }

    /** Closing the dialog abandons a resumable action and fails an awaiting one. */
    function cancelUnlock() {
        const cancelled = unlockCancelled;
        unlockThen = null;
        unlockCancelled = null;
        unlockOrigin = null;
        unlockWith = "account";
        cancelled?.();
    }

    /** Ask for this device's passcode on its own, as a server waiting on it asks (ADR 0129). */
    function enterPasscode() {
        passcodePrompt = { mode: "unlock" };
    }

    /**
     * Reveal this account's own identity fingerprint, so an invitee can read it out and the
     * inviter's comparison in InviteDialog can be completed.
     * Needs the vault open, because the identity key lives inside it.
     */
    function showOwnFingerprint(server: SyncServerView) {
        server.fingerprintPending = true;
        void requireUnlockedVault(server, async () => {
            try {
                // Runs the own-key check too, so the fingerprint shown is the one published.
                const own = await accountIdentityFingerprint(
                    server.api,
                    server.heldKey()!,
                );
                server.fingerprint = own?.fingerprint ?? null;
                if (own?.repaired) reportIdentityRepair(server.origin);
                if (!server.fingerprint) {
                    setStatus(
                        "This account has no Encryption Keys yet, so it has no fingerprint.",
                        "error",
                    );
                }
            } catch (err) {
                setStatus(
                    describeSyncFailure(err, "read your security fingerprint"),
                    "error",
                );
            } finally {
                server.fingerprintPending = false;
            }
        }).finally(() => {
            // requireUnlockedVault resolves without running the action when the user cancels.
            server.fingerprintPending = false;
        });
    }

    /** Unlock on its own, so the keys can be restored without regenerating the Recovery Code. */
    function unlockKeys(server: SyncServerView) {
        void (async () => {
            // A code the Sync Server stores unlocks with no dialog (ADR 0237), and replaces a key
            // held here that a reset or a replacement on another device left out of date.
            if (await unlockedWithStoredCode(server)) {
                setStatus(`Encryption Keys for ${server.name} unlocked on this device.`);
                return;
            }
            // Straight to the dialog, even with a key held here: that key may be one a reset on
            // another device left out of date, and a successful unlock replaces it.
            supersedePendingUnlock();
            // The Recovery Code or an approval, as the button says, even while a Device Passcode waits:
            // a key unlocked so is stored under the passcode once it is entered.
            unlockWith = "account";
            unlockOrigin = server.origin;
            unlockThen = async () => {
                server.syncUnlocked();
                setStatus(`Encryption Keys for ${server.name} unlocked on this device.`);
            };
        })();
    }

    async function onResetComplete() {
        const server = resetServer;
        resetServer = null;
        if (!server) return;
        // Forget this server's synced graphs here and its unlocked vault; a fresh identity is
        // minted next time. Other servers' graphs and keys have nothing to do with this reset.
        for (const g of recordsFor(server)) await registry.removeGraph(g.id);
        server.lock();
        server.vaultExists = false; // eager — refresh() re-checks, but don't flash the old button
        await refresh();
        setStatus(
            `Your Encryption Keys on ${server.name} have been reset. Create a new synced graph there to start over.`,
        );
    }

    /**
     * Arrow keys move to the next or previous tab, wrapping at the ends, and Home and End to the
     * first and last, as the ARIA tabs pattern expects.
     */
    function onTabKeydown(event: KeyboardEvent) {
        const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const at = GRAPHS_PAGE_TABS.indexOf(activeTab);
        const last = GRAPHS_PAGE_TABS.length - 1;
        const index =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? last
                  : event.key === "ArrowRight"
                    ? (at + 1) % GRAPHS_PAGE_TABS.length
                    : (at + last) % GRAPHS_PAGE_TABS.length;
        const next = GRAPHS_PAGE_TABS[index];
        showTab(next);
        void tick().then(() =>
            document.getElementById(`graphs-tab-${next}`)?.focus(),
        );
    }

    /** The same keys move between the Sync tab's sub-tabs: one per server, then Add. */
    function onSyncTabKeydown(event: KeyboardEvent) {
        const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const panels: Array<SyncServerView | "add"> = [
            ...orderedServers,
            "add",
        ];
        const at = panels.indexOf(syncPanel);
        const index =
            event.key === "Home"
                ? 0
                : event.key === "End"
                  ? panels.length - 1
                  : (at +
                        (event.key === "ArrowRight" ? 1 : panels.length - 1)) %
                    panels.length;
        showSyncPanel(panels[index]);
        void tick().then(() =>
            document
                .querySelector<HTMLElement>(
                    '#sync-server-tabs [role="tab"][aria-selected="true"]',
                )
                ?.focus(),
        );
    }

    /** What a server's group asks of the page. */
    function groupActions(server: SyncServerView): SyncServerGroupActions {
        return {
            open: (record) => void openGraph(record),
            openListed: (view) => openListed(server, view),
            rename: (record) => renameGraph(record),
            settings: (record) => openSyncedSettings(record),
            invite: (view, record) =>
                inviteToGraph(
                    server,
                    view.id,
                    record ? record.name : undefined,
                ),
            transfer: (view) => startTransfer(server, view),
            delete: (view) => void askDelete(server, view),
            leave: (view) => void askLeave(server, view),
            cancelInvite: (view, member) =>
                void cancelInvite(server, view, member),
            verifyMember: (_view, member) =>
                void startVerifyMember(server, member),
            removeMember: (view, member) =>
                void removeMember(server, view, member),
            rotateKey: (view) => void rotateKeyNow(server, view),
            verifyOwner: (view) => startVerifyOwner(server, view),
            acceptInvite: (invite) => acceptInvite(server, invite),
            declineInvite: (invite) => void declineInvite(server, invite),
            beginDecline: (inviteId) => (decliningInvite = inviteId),
            signIn: () => startSignIn(server),
            reconnect: () => void reconnect(server),
            retry: () => void retryServer(server),
            enterPasscode,
            showSettings: () => void openSyncPanel(server),
            unlock: () => unlockKeys(server),
        };
    }

    /** What a server's sub-tab on the Sync tab asks of the page. */
    function settingsActions(
        server: SyncServerView,
    ): SyncServerSettingsActions {
        return {
            signIn: () => startSignIn(server),
            reconnect: () => void reconnect(server),
            beginForget: () => (confirmingForget = server.origin),
            cancelForget: () => (confirmingForget = null),
            forget: () => void forgetServer(server),
            checkPlan: () => void server.recheckPlan({ manual: true }),
            createKeys: () => createKeys(server),
            regenerate: () => regenerateKit(server),
            replaceKeys: () => replaceKeys(server),
            unlock: () => unlockKeys(server),
            showRecoveryCode: () => (storedCodeServer = server),
            showFingerprint: () => showOwnFingerprint(server),
            reset: () => (resetServer = server),
            enterPasscode,
        };
    }

    onMount(() => {
        announceArrival();
        void importMarkers()
            .findInterrupted()
            .then((found) => (interruptedImports = found));
        // A connection made or dropped in another tab reaches this one through the storage event;
        // this page's own changes either refresh it themselves or navigate away.
        const onStorage = (event: StorageEvent) => {
            if (
                event.key !== SYNC_CONNECTIONS_STORAGE_KEY &&
                event.key !== null
            )
                return;
            void refreshAfterOutsideChange();
        };
        window.addEventListener("storage", onStorage);
        // This tab's own header menu can forget or add a connection too.
        const onConnectionsChanged = () => {
            // This page's own writes refresh it themselves.
            if (changingConnections) return;
            const held = listSyncConnections();
            const same =
                held.length === servers.length &&
                held.every((connection, index) =>
                    sameCredential(connection, servers[index].connection),
                );
            if (!same) void refreshAfterOutsideChange();
        };
        window.addEventListener(
            SYNC_CONNECTIONS_CHANGED_EVENT,
            onConnectionsChanged,
        );
        // Subscribed before the first refresh, so a restore that happens inside it is caught;
        // one that happened earlier in this tab (a workspace open) is replayed on subscribe.
        const stopRecoveries = subscribeStorageRecoveries(
            (all) => (recoveries = all),
        );
        installedApp =
            window.matchMedia("(display-mode: standalone)").matches ||
            (navigator as Navigator & { standalone?: boolean }).standalone ===
                true;
        void describeDeviceStorage().then((report) => (deviceStorage = report));
        // A server that never answers must not hold a first visit on the skeleton for good: after
        // a few seconds the page decides without it, and its group says it is still loading.
        const patience = setTimeout(() => (initialRefreshDone = true), 6_000);
        // The Device Passcode (ADR 0129): an open tab hands its key over, else the page asks at once,
        // since the synced graphs' names need the keys it protects. The first refresh waits for the
        // hand-over, so a server's token is not read as unavailable for the moment it takes.
        const passcodeReady =
            devicePasscode.state() === "locked"
                ? devicePasscode.unlockWithoutAsking()
                : Promise.resolve(true);
        void passcodeReady.then((entered) => {
            if (
                !entered &&
                listSyncConnections().length > 0 &&
                !unlockThen &&
                !passcodePrompt
            )
                passcodePrompt = { mode: "unlock" };
        });
        const stopPasscode = devicePasscode.onChange(passcodeChanged);
        void passcodeReady
            .then(() => refresh())
            .finally(() => {
                clearTimeout(patience);
                initialRefreshDone = true;
            })
            .then(sweepIndexPools)
            .catch((error) =>
                console.warn("[graphs] the first refresh failed", error),
            );
        return () => {
            clearTimeout(patience);
            for (const server of servers) server.dispose();
            stopRecoveries();
            stopPasscode();
            window.removeEventListener("storage", onStorage);
            window.removeEventListener(
                SYNC_CONNECTIONS_CHANGED_EVENT,
                onConnectionsChanged,
            );
        };
    });
</script>

<svelte:head><title>Dashboard · EtherPK</title></svelte:head>
<!-- A folder or a markdown file dragged in from the file manager is opened where it is dropped (openDropped). -->
<svelte:document
    onvisibilitychange={onVisible}
    ondragover={(event) => {
        if (carriesFiles(event.dataTransfer)) event.preventDefault();
    }}
    ondrop={(event) => void openDropped(event)}
/>

{#snippet loadingSkeleton(label: string)}
    <!-- Mirrors the list it stands in for: a heading line, then a card per graph. The server renders
         it too, since it has no stored connections to read, so nothing that is not so ever shows
         first (a "Sign in" panel flashed for signed-in people, 2026-09-29). -->
    <div data-testid="graphs-loading" class="space-y-3" role="status">
        <span class="sr-only">{label}</span>
        <div
            class="h-7 w-40 rounded-md bg-neutral-200 motion-safe:animate-pulse dark:bg-white/10"
            aria-hidden="true"
        ></div>
        <div class="space-y-3" aria-hidden="true">
            {#each [0, 1, 2] as row (row)}
                <div class="flex items-center gap-3 rounded-xl border border-neutral-200 bg-white px-4 py-3 dark:border-white/10 dark:bg-white/5">
                    <div class="flex-1 space-y-2">
                        <div
                            class="h-4 w-48 max-w-full rounded bg-neutral-200 motion-safe:animate-pulse dark:bg-white/10"
                        ></div>
                        <div
                            class="h-4 w-28 rounded bg-neutral-100 motion-safe:animate-pulse dark:bg-white/5"
                        ></div>
                    </div>
                    <div
                        class="h-8 w-20 rounded-lg bg-neutral-200 motion-safe:animate-pulse dark:bg-white/10"
                    ></div>
                </div>
            {/each}
        </div>
    </div>
{/snippet}

<!-- A custom server's address and access token, with the links to its pages: the body of the
     form that adds a server, on the Add sub-tab and behind the sign-in's disclosure alike. -->
{#snippet customServerFields(cancel: boolean)}
    <div>
        <label
            for="sync-url"
            class="gk-label mb-1.5 block"
            >Sync server URL</label
        >
        <input
            id="sync-url"
            data-testid="sync-url"
            bind:value={serverBaseUrl}
            oninput={() => {
                // Once a field has errored it re-checks as it is corrected.
                if (syncUrlError)
                    syncUrlError =
                        syncFieldErrors(
                            serverBaseUrl.trim(),
                            token.trim(),
                        ).url;
            }}
            placeholder="https://sync.example.com"
            aria-invalid={syncUrlError
                ? "true"
                : undefined}
            aria-describedby={syncUrlError
                ? "sync-url-help sync-url-error"
                : "sync-url-help"}
            class="gk-input"
        />
        <p
            id="sync-url-help"
            class="mt-1 text-sm text-neutral-500 dark:text-neutral-400"
        >
            Include the scheme. Use http:// for
            a local server, https:// for a
            hosted one. A server this device
            already holds gets the new token.
        </p>
        {#if syncUrlError}
            <p
                id="sync-url-error"
                data-testid="sync-url-error"
                class="mt-1 text-sm text-red-600 dark:text-red-400"
            >
                {syncUrlError}
            </p>
        {/if}
    </div>
    <div>
        <label
            for="sync-token"
            class="gk-label mb-1.5 block"
            >Personal Access Token</label
        >
        <input
            id="sync-token"
            data-testid="sync-token"
            type="password"
            bind:value={token}
            oninput={() => {
                if (syncTokenError)
                    syncTokenError =
                        syncFieldErrors(
                            serverBaseUrl.trim(),
                            token.trim(),
                        ).token;
            }}
            placeholder="epk_pat_…"
            aria-invalid={syncTokenError
                ? "true"
                : undefined}
            aria-describedby={syncTokenError
                ? "sync-token-error sync-token-help"
                : "sync-token-help"}
            class="gk-input font-mono"
        />
        {#if syncTokenError}
            <p
                id="sync-token-error"
                data-testid="sync-token-error"
                class="mt-1 text-sm text-red-600 dark:text-red-400"
            >
                {syncTokenError.message}
                {#if syncTokenError.tokensUrl}
                    <a
                        href={syncTokenError.tokensUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-describedby="graphs-new-tab-note"
                        class="font-medium underline"
                        >Access tokens<ExternalLinkMark newTab /></a
                    >
                {/if}
            </p>
        {/if}
    </div>
    <p
        id="sync-token-help"
        class="text-sm text-neutral-500 dark:text-neutral-400"
        data-testid="sync-token-help"
    >
        <!-- The token is made on the Sync Server, signed in to the person's account there, which
             is not their EtherPK account unless the server is EtherPK's. -->
        {#if customServerOrigin}
            Sign in to your account on that Sync Server, or
            <a
                href="{customServerOrigin}/register"
                target="_blank"
                rel="noopener noreferrer"
                aria-describedby="graphs-new-tab-note"
                class="gk-link"
                >create one<ExternalLinkMark newTab /></a
            >, then create a token on its <a
                href="{customServerOrigin}/account/tokens"
                target="_blank"
                rel="noopener noreferrer"
                aria-describedby="graphs-new-tab-note"
                class="gk-link"
                >Access tokens page<ExternalLinkMark newTab /></a
            >.
        {:else}
            Sign in to your account on that Sync Server, or
            create one, then create a token on its Access
            tokens page.
        {/if}
        A token lets this device sync, but can never
        decrypt your notes. The server gives you
        its own Recovery Code: a Recovery Code you saved for
        another server does not cover it.
    </p>
    <div class="flex justify-end gap-2">
        {#if cancel && primaryServer}
            <button
                type="button"
                onclick={() => {
                    syncUrlError = null;
                    syncTokenError = null;
                    showSyncPanel(
                        primaryServer,
                    );
                }}
                class="gk-button"
                >Cancel</button
            >
        {/if}
        <button
            type="submit"
            data-testid="sync-save"
            aria-busy={syncSaving}
            class="gk-button gk-button--primary aria-busy:cursor-progress"
            >{syncSaving
                ? "Checking the connection…"
                : "Save custom server"}</button
        >
    </div>
{/snippet}

<!-- The Agents tab's picker: which graph the tab is about, or, with no graph and several Sync
     Servers, which server an agent is logged in to. -->
{#snippet agentsPicker()}
    {#if agentsChoices.length > 0}
        <div class="flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            <label for="graphs-agents-graph">Graph</label>
            <select
                id="graphs-agents-graph"
                class="gk-select max-w-full pointer-coarse:min-h-11"
                value={agentsGraph}
                onchange={(event) => chooseAgentsGraph(event.currentTarget.value)}
                data-testid="graphs-agents-graph"
            >
                {#each agentsChoiceGroups as group (group.label)}
                    <optgroup label={group.label}>
                        {#each group.choices as choice (choice.value)}
                            <option value={choice.value}>{choice.label}</option>
                        {/each}
                    </optgroup>
                {/each}
            </select>
        </div>
    {:else if servers.length > 1}
        <div class="flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            <label for="graphs-agents-server">Sync Server</label>
            <select
                id="graphs-agents-server"
                class="gk-select max-w-full pointer-coarse:min-h-11"
                value={agentsServer?.origin}
                onchange={(event) => (agentsServerOrigin = event.currentTarget.value)}
                data-testid="graphs-agents-server"
            >
                {#each servers as candidate (candidate.origin)}<option value={candidate.origin}>{candidate.name}</option>{/each}
            </select>
        </div>
    {/if}
{/snippet}

<!-- In the question before deleting or leaving a graph whose name cannot be read: what the server
     knows of it, so it can be told from the next locked graph. -->
{#snippet lockedGraphDetailsNote(server: SyncServerView, graph: SyncedGraphView)}
    {#if nameIsLocked(server, graph)}
        <div
            class="rounded-lg bg-neutral-50 p-3 text-sm text-neutral-700 dark:bg-white/5 dark:text-neutral-300"
            data-testid="locked-graph-details"
        >
            <p>Its name cannot be read while your Encryption Keys are locked on this device. This is the graph:</p>
            <ul class="mt-1 list-disc space-y-0.5 pl-5">
                {#each lockedGraphDetails(graph) as detail (detail)}
                    <li>{detail}</li>
                {/each}
                <li>Graph id <span class="font-mono select-all [overflow-wrap:anywhere]">{graph.id}</span></li>
            </ul>
        </div>
    {/if}
{/snippet}

<!-- An icon of the page's own actions and tabs: 16px, at the line weight `iconSvg` draws its own. -->
{#snippet pageIcon(path: string)}
    <svg
        class="h-4 w-4 shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.1"
        aria-hidden="true"
    >
        <path stroke-linecap="round" stroke-linejoin="round" d={path} />
    </svg>
{/snippet}

{#snippet serverIcon(size: string)}
    <svg
        class="{size} shrink-0"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        aria-hidden="true"
    >
        <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d={SYNC_ICON}
        />
    </svg>
{/snippet}

<div class="mx-auto max-w-5xl px-4 py-8 space-y-6">
    <header class="flex min-h-9 items-center">
        <h1 class="text-2xl font-semibold text-neutral-950 dark:text-white">
            Dashboard
        </h1>
    </header>

    <!-- Arrow keys move between the tabs (onTabKeydown); only the selected one is in the tab order. -->
    <div
        role="tablist"
        tabindex="-1"
        aria-label="Graphs, sync settings, agents and this device"
        onkeydown={onTabKeydown}
        class="flex gap-1 border-b border-neutral-200 dark:border-white/10"
    >
        <button
            type="button"
            role="tab"
            id="graphs-tab-graphs"
            data-testid="graphs-tab"
            aria-selected={activeTab === "graphs"}
            aria-controls="graphs-panel"
            tabindex={activeTab === "graphs" ? 0 : -1}
            onclick={() => showTab("graphs")}
            class={pageTab(activeTab === "graphs")}
        >
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
            {@html iconSvg("graph")}
            Graphs
        </button>
        <button
            type="button"
            role="tab"
            id="graphs-tab-sync"
            data-testid="graphs-sync-settings-toggle"
            aria-selected={activeTab === "sync"}
            aria-controls="graphs-sync-settings"
            tabindex={activeTab === "sync" ? 0 : -1}
            onclick={() => showTab("sync")}
            class={pageTab(activeTab === "sync")}
        >
            {@render pageIcon(SYNC_ICON)}
            {syncTab}
        </button>
        <button
            type="button"
            role="tab"
            id="graphs-tab-agents"
            data-testid="graphs-agents-tab"
            aria-selected={activeTab === "agents"}
            aria-controls="graphs-agents-settings"
            tabindex={activeTab === "agents" ? 0 : -1}
            onclick={() => showTab("agents")}
            class={pageTab(activeTab === "agents")}
        >
            {@render pageIcon(AGENTS_ICON)}
            Agents
        </button>
        <button
            type="button"
            role="tab"
            id="graphs-tab-device"
            data-testid="graphs-device-tab"
            aria-selected={activeTab === "device"}
            aria-controls="graphs-device-settings"
            tabindex={activeTab === "device" ? 0 : -1}
            onclick={() => showTab("device")}
            class={pageTab(activeTab === "device")}
        >
            {@render pageIcon(FOLDER_GRAPHS_ICON)}
            <span class="flex flex-wrap items-center justify-center gap-x-1.5">
            This Device
            {#if passcodeNotSet}
                <!-- In the tab's own colour: a hint that something is not set, not an alarm. -->
                <svg
                    class="h-4 w-4"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                    data-testid="graphs-device-tab-passcode-not-set"
                >
                    <path
                        fill-rule="evenodd"
                        clip-rule="evenodd"
                        d={NOT_SET_ICON}
                    />
                </svg>
                <span class="sr-only">(passcode not set)</span>
            {/if}
            </span>
        </button>
    </div>

    <!--
        One slot carries every page-level outcome, announced, just under the tabs, so it is in
        view whichever tab caused it. Per-row outcomes report on their row.
    -->
    <!-- What a link that opens a Sync Server's page in a new tab is described by. -->
    <span id="graphs-new-tab-note" hidden>{newTabNote}</span>

    {#if status}
        <p
            data-testid="graphs-status"
            role={statusTone === "error" ? "alert" : "status"}
            class="text-sm {statusTone === 'error'
                ? 'text-red-600 dark:text-red-400'
                : 'text-neutral-600 dark:text-neutral-400'}"
        >
            {status}
        </p>
        <!-- A Sync Server has just been saved: the two next steps, so the person is not left on
             its settings wondering what to do. -->
        {#if savedServerNext}
            <div data-testid="sync-saved-next" class="flex flex-wrap gap-2">
                <button
                    type="button"
                    data-testid="sync-saved-create-graph"
                    onclick={createOnSavedServer}
                    class="gk-button gk-button--primary">Create a synced graph</button
                >
                <button
                    type="button"
                    data-testid="sync-saved-back"
                    onclick={() => void backToGraphsAfterSave()}
                    class="gk-button">Back to graphs</button
                >
            </div>
        {/if}
    {/if}

    <!--
        A browser that cannot open a folder, said next to the buttons. A first visit gets the
        first-run card instead, which names only the actions this browser has and says the same;
        this notice is for a browser that already has graphs, with the way to a synced graph when
        none is set up.
    -->
    {#if !supported && firstRunKnown && !firstRun}
        <div
            class="rounded-lg border border-neutral-300 bg-neutral-50 px-4 py-3 text-sm text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
            data-testid="graphs-unsupported"
        >
            <p class="m-0">{FOLDER_UNAVAILABLE_NOTICE}</p>
            {#if servers.length === 0}
                <button
                    type="button"
                    onclick={() =>
                        signsInToManagedSync()
                            ? connectManagedSync()
                            : void openSyncPanel("add")}
                    class="gk-button mt-2"
                    >{signsInToManagedSync()
                        ? "Sign in"
                        : "Connect to a Sync Server"}</button
                >
            {/if}
        </div>
    {/if}

    {#if activeTab === "graphs"}
        <div
            role="tabpanel"
            id="graphs-panel"
            aria-labelledby="graphs-tab-graphs"
            class="space-y-8"
        >
            <!-- The first row of the Graphs tab, since each button adds to the lists below it, and
                 no other tab has a use for one. Offered once the page knows this browser has a graph: before then, which actions apply
                 (a folder) is not known, and a browser with none gets the choice panels below, which
                 carry the same actions with what each one means. All are filled (Style Guide, Layout):
                 none of them is the right first step for everyone. They stand in the order the page
                 lists what they make: synced graphs, then folders. A plus before a button's icon says
                 the button adds to the lists: a graph or folder already listed is opened from its
                 row. The Folder button is a menu of the two things a folder can be added as
                 (AddFolderMenu.svelte), so a folder that fits the choice opens with nothing asked
                 (chosen-folder-route.ts). The demo is a line of help under the lists, and a
                 Quick note is written from inside a graph. -->
            {#if firstRunKnown && !firstRun}
                <div data-testid="graphs-actions" class="relative flex flex-wrap gap-2">
                    <button
                        data-testid="graphs-create-server"
                        aria-label="New Synced Graph"
                        onclick={() => startCreateServerGraph()}
                        aria-describedby={createBlocked
                            ? orderedServers
                                  .map((_, index) => `graphs-plan-notice-${index}`)
                                  .join(" ")
                            : undefined}
                        aria-busy={createPending}
                        class="aria-busy:cursor-progress {HEADER_BUTTON}"
                    >
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
                        {@html iconSvg("plus", { size: 12 })}
                        {@render pageIcon(SYNC_ICON)}
                        Synced Graph
                    </button>
                    {#if supported}
                        <AddFolderMenu onchoose={(intent) => void openFolder(intent)} />
                    {/if}
                    <button
                        data-testid="graphs-import"
                        onclick={() => (importDialog = true)}
                        class={HEADER_BUTTON}
                    >
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
                        {@html iconSvg("import")}
                        Import
                    </button>
                </div>
            {/if}
            {#if interruptedImports.length > 0}
                <section
                    data-testid="interrupted-imports"
                    aria-labelledby="interrupted-imports-heading"
                    class="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-400/20 dark:bg-amber-400/10"
                >
                    <h2
                        id="interrupted-imports-heading"
                        class="text-sm font-semibold text-amber-950 dark:text-amber-100"
                    >
                        Imports that did not finish
                    </h2>
                    <ul class="mt-2 space-y-3">
                        {#each interruptedImports as item (item.id)}
                            <li
                                data-testid="interrupted-import"
                                class="text-sm leading-5 text-amber-900 dark:text-amber-100"
                            >
                                <p>
                                    The import of "{item.name}" stopped partway,
                                    when its tab was closed or reloaded.
                                    {#if item.destination === "server" && item.graphId}
                                        Its partly imported graph is on {item.serverOrigin
                                            ? syncServerName(item.serverOrigin)
                                            : "the Sync Server"}, listed with
                                        that server's synced graphs as Import
                                        interrupted.
                                    {:else if item.destination === "server"}
                                        It had not uploaded anything.
                                    {:else}
                                        The folder "{item.folderName ??
                                            "you chose"}" holds part of the import:
                                        empty the folder before importing into it again,
                                        or choose another folder.
                                    {/if}
                                </p>
                                <div
                                    class="mt-2 flex flex-wrap items-center gap-2"
                                >
                                    {#if item.destination === "server" && item.graphId && confirmingPartialDelete === item.id}
                                        <span
                                            >Delete it from {item.serverOrigin
                                                ? syncServerName(item.serverOrigin)
                                                : "the Sync Server"}? This
                                            cannot be undone.</span
                                        >
                                        <button
                                            type="button"
                                            data-testid="interrupted-import-delete-confirm"
                                            disabled={deletingPartial ===
                                                item.id}
                                            onclick={() =>
                                                void deletePartialImport(item)}
                                            class="gk-button gk-button--danger disabled:cursor-progress"
                                            >{deletingPartial === item.id
                                                ? "Deleting…"
                                                : "Delete permanently"}</button
                                        >
                                        <button
                                            type="button"
                                            onclick={() =>
                                                (confirmingPartialDelete =
                                                    null)}
                                            class="gk-button"
                                            >Cancel</button
                                        >
                                    {:else if item.destination === "server" && item.graphId}
                                        <button
                                            type="button"
                                            data-testid="interrupted-import-delete"
                                            onclick={() =>
                                                (confirmingPartialDelete =
                                                    item.id)}
                                            class="gk-button"
                                            >Delete the partial graph</button
                                        >
                                        <button
                                            type="button"
                                            data-testid="interrupted-import-keep"
                                            onclick={() =>
                                                forgetInterruptedImport(item)}
                                            class="gk-button"
                                            >Keep it</button
                                        >
                                    {:else}
                                        <button
                                            type="button"
                                            data-testid="interrupted-import-dismiss"
                                            onclick={() =>
                                                forgetInterruptedImport(item)}
                                            class="gk-button"
                                            >Dismiss</button
                                        >
                                    {/if}
                                </div>
                            </li>
                        {/each}
                    </ul>
                </section>
            {/if}

            {#if recoveries.length > 0}
                <!-- Stays until dismissed: it explains a slow next open and rules out the sync server
                     as the cause, which is exactly what a person who has just lost sight of their
                     graphs wants to know before they reach for Reset (2026-09-01, 2026-09-10). -->
                <div
                    data-testid="storage-recovered"
                    role="status"
                    class="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-950/30"
                >
                    <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0 text-amber-900 dark:text-amber-100">
                            <p class="text-sm font-medium">
                                {STORAGE_RECOVERY_HEADLINE}
                            </p>
                            <p class="mt-1 text-sm">{STORAGE_RECOVERY_INTRO}</p>
                            <ul class="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                                {#each recoveredItems as item (item)}
                                    <li>{item}</li>
                                {/each}
                            </ul>
                            <p
                                class="mt-2 text-sm text-amber-800 dark:text-amber-200"
                            >
                                {STORAGE_RECOVERY_FOOTNOTE}
                            </p>
                            <div class="mt-3">
                                <InstallOffer moment="storage-cleared" text={STORAGE_RECOVERY_INSTALL_LINE} />
                            </div>
                        </div>
                        <button
                            type="button"
                            data-testid="storage-recovered-dismiss"
                            onclick={acknowledgeStorageRecoveries}
                            class="gk-button shrink-0"
                            >Dismiss</button
                        >
                    </div>
                </div>
            {/if}

            {#snippet pickerRow(graph: GraphRecord, grip: GraphGripProps | null)}
                <GraphPickerRow
                    {graph}
                    {grip}
                    message={rowMessage[graph.id] ?? null}
                    sharesFolderName={sharedAddressIds.has(graph.id)}
                    onopen={() => void openGraph(graph)}
                    onrename={() => renameGraph(graph)}
                    onsettings={() => void openLocalSettings(graph)}
                    onforget={() => askForget(graph)}
                    onreset={() => void queueHistoryWrite(() => goto("/demo?reset=1"))}
                />
            {/snippet}

            {#if !firstRunKnown}
                {#if mayBeFirstRun}
                    <!-- Most likely a first visit: wait in the panels' own shape. -->
                    <GraphChoicePanels
                        panels={null}
                        demoAvailable={false}
                        onaction={runChoice}
                        onimport={() => (importDialog = true)}
                    />
                {:else}
                    {@render loadingSkeleton("Loading your graphs…")}
                {/if}
            {:else}
                {#if servers.length === 0}
                    <!-- On an iPhone or iPad the installed app keeps storage apart from Safari's,
                         so signing in here first would mean signing in again there. Shown only
                         there, and only before this browser holds any server. -->
                    <InstallOffer
                        moment="before-sign-in"
                        text="Install EtherPK before you sign in. On an iPhone or iPad the installed app keeps its own storage, apart from Safari, so you would otherwise sign in twice."
                    />
                {/if}
                {#if firstRun}
                    <!-- A browser with nothing of its own yet (the demo does not count): a panel
                         for each kind of graph, in place of the header's buttons. -->
                    <GraphChoicePanels
                        panels={choicePanels}
                        {demoAvailable}
                        creating={createPending}
                        onaction={runChoice}
                        onimport={() => (importDialog = true)}
                    />
                {/if}

                <!-- A group per Sync Server (ADR 0111), so which server a graph lives on never needs
                     asking. On a first visit a server with nothing to say leaves it to the card. -->
                {#each orderedServers as server, index (server.origin)}
                    {@const records = recordsFor(server)}
                    {#if serverGroupVisible( { firstRun, rows: server.graphs.length + records.length, invites: server.invites.length, failed: server.error !== null, authState: server.authState, kind: server.connection.kind, planLine: server.showsPlanLine && !(firstRun && server.syncPlusRequired && choicePanels.synced.plan !== null) }, )}
                        <SyncServerGroup
                            {server}
                            planNoticeId={`graphs-plan-notice-${index}`}
                            {records}
                            {interruptedGraphIds}
                            {rowMessage}
                            {discardChecking}
                            {withdrawingInvite}
                            {removingMember}
                            {checkingInvite}
                            {decliningInvite}
                            {corporateBillingUrl}
                            {corporatePricingUrl}
                            showPending={showPlanPending.current}
                            actions={groupActions(server)}
                        />
                    {/if}
                {/each}

                {#if !firstRun && servers.length === 0}
                    <!-- A returning browser with no Sync Server: the way to one, where its graphs would be. The
                         page lists synced graphs, then Folder Graphs, then Plain Folders, on every visit. -->
                    <section
                        data-testid="synced-graphs"
                        aria-labelledby="synced-graphs-heading"
                        class="space-y-3"
                    >
                        <div>
                            <h2
                                id="synced-graphs-heading"
                                class="flex items-center gap-2 text-lg font-semibold text-neutral-950 dark:text-white"
                            >
                                Synced Graphs
                                <KindIcons kind={KINDS.synced} decorative />
                            </h2>
                            <p
                                class="mt-1 text-sm text-neutral-500 dark:text-neutral-400"
                            >
                                End-to-end encrypted: the server only ever sees
                                ciphertext.
                            </p>
                        </div>
                        <div
                            data-testid="synced-graphs-connect"
                            class="rounded-xl border border-neutral-200 bg-white p-4 dark:border-white/10 dark:bg-white/5"
                        >
                            <p class="text-sm text-neutral-700 dark:text-neutral-300">
                                {signsInToManagedSync()
                                    ? "Sign in with your EtherPK account to see and create synced graphs. Graphs of your own need Sync+. Graphs others share with you work on any plan."
                                    : "Connect this device to a Sync Server to see and create synced graphs."}
                            </p>
                            <button
                                type="button"
                                onclick={() =>
                                    signsInToManagedSync()
                                        ? connectManagedSync()
                                        : void openSyncPanel("add")}
                                class="mt-3 {SECONDARY_BUTTON}"
                                >{signsInToManagedSync()
                                    ? "Sign in"
                                    : "Connect to a Sync Server"}</button
                            >
                        </div>
                    </section>
                {/if}

                <!-- Folders on this computer, and the demo: they belong to no Sync Server, and the
                     demo shows beside the first-run card too. Below the servers' groups, which can
                     hold something waiting on the person: an invite, or a sign-in. -->
                {#if folderGraphs.length > 0 || demoGraph || registryUnreadable}
                    <section
                        data-testid="graphs-on-device"
                        aria-labelledby="folder-graphs-heading"
                        class="space-y-3"
                    >
                        <div>
                            <h2
                                id="folder-graphs-heading"
                                class="flex items-center gap-2 text-lg font-semibold text-neutral-950 dark:text-white"
                            >
                                Folder Graphs
                                <KindIcons kind={KINDS.folder} decorative />
                                <!-- Said on both groups that EtherPK does not sync, this one and Plain Folders below. -->
                                <span class={NOT_SYNCED_NOTE}>(not synced)</span>
                            </h2>
                            <p
                                class="mt-1 text-sm text-neutral-500 dark:text-neutral-400"
                            >
                                Folder Graphs on this device
                            </p>
                        </div>
                        {#if registryUnreadable}
                            <!-- "None" and "could not be read" are different sentences, and only one of
                                 them should let someone believe their graphs are gone. -->
                            <p
                                class="rounded-xl border border-red-200 px-4 py-6 text-center text-sm text-red-600 dark:border-red-500/30 dark:text-red-400"
                                data-testid="graphs-unreadable"
                            >
                                Your graphs could not be read from this
                                browser's storage. Nothing has been deleted.
                            </p>
                        {:else if folderGraphs.length > 0}
                            <GraphOrderList
                                testid="graphs-list"
                                items={folderGraphs}
                                idOf={(graph) => graph.id}
                                nameOf={(graph) => graph.name}
                                onreorder={(ids) => saveGraphOrder(null, ids)}
                            >
                                {#snippet card(graph, grip)}
                                    {@render pickerRow(graph, grip)}
                                {/snippet}
                            </GraphOrderList>
                        {/if}
                        {#if demoGraph}
                            <ul data-testid="graphs-demo-list">
                                <li>{@render pickerRow(demoGraph, null)}</li>
                            </ul>
                        {/if}
                    </section>
                {/if}

                <!-- Not graphs, so below them and in a section that says so (ADR 0194). -->
                <PlainFoldersSection folders={plainFolders} listing={plainFoldersListing} canOpen={supported} openUnderList={firstRun} message={plainFolderMessage} onopenfolder={() => void openFolder("plain")} onopen={(folder) => void openPlainFolderCard(folder)} onforget={(folder) => void forgetPlainFolder(folder)} />

                {#if !firstRun && servers.length > 0}
                    <p
                        class="text-sm text-neutral-500 dark:text-neutral-400"
                        data-testid="synced-graphs-import-hint"
                    >
                        Synced graphs are end-to-end encrypted: their servers
                        only ever see ciphertext. To move a folder graph to
                        synced storage, create a new graph with
                        <button
                            type="button"
                            class="gk-link"
                            onclick={() => (importDialog = true)}>Import</button
                        >.
                    </p>
                {/if}
                {#if !firstRun && demoAvailable}
                    <!-- The demo is for someone finding out what EtherPK does, which the home page
                         offers as a button. Here it is a line of help, as Import is above, in the
                         words the first-run panels use, and it goes once this browser holds the
                         demo, whose card then opens it. -->
                    <p
                        class="text-sm text-neutral-500 dark:text-neutral-400"
                        data-testid="graphs-try-demo-hint"
                    >
                        Just looking?
                        <a data-testid="graphs-try-demo" href="/demo" class="gk-link"
                            >Try the demo</a
                        >.
                    </p>
                {/if}
            {/if}
        </div>
    {:else if activeTab === "sync"}
        <div
            role="tabpanel"
            id="graphs-sync-settings"
            data-testid="graphs-sync-settings"
            aria-labelledby="graphs-tab-sync"
            class="space-y-6"
        >
            {#if !listReady}
                {@render loadingSkeleton("Loading your Sync Servers…")}
            {:else if syncSignInOnly}
                <!-- No account on this device yet: the sign-in, in one sentence, and nothing about
                     servers. A server of one's own, and forgetting Managed Sync where the device
                     holds it signed out, are behind one disclosure, a click away. -->
                <section
                    data-testid="sync-sign-in"
                    aria-labelledby="sync-sign-in-heading"
                    class="space-y-4"
                >
                    <div
                        class="rounded-xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-white/5"
                    >
                        <h2
                            id="sync-sign-in-heading"
                            class="text-lg font-semibold text-neutral-950 dark:text-white"
                        >
                            Sign in to sync
                        </h2>
                        <p
                            class="mt-1 text-sm leading-5 text-neutral-600 dark:text-neutral-300"
                            data-testid="sync-sign-in-gives"
                        >
                            {managedServer
                                ? "You are signed out of EtherPK on this device. Sign in to see your synced graphs again. Folder graphs are not affected."
                                : "Sign in with your EtherPK account to sync your graphs between your devices and share them, end-to-end encrypted."}
                        </p>
                        <button
                            type="button"
                            data-testid="managed-sync-connect"
                            onclick={connectManagedSync}
                            class="gk-button gk-button--primary mt-4"
                            >Sign in</button
                        >
                    </div>
                    <div>
                        <button
                            type="button"
                            data-testid="sync-own-server-toggle"
                            aria-expanded={ownServerOpen}
                            aria-controls="sync-own-server"
                            onclick={toggleOwnServer}
                            class="gk-button gk-button--quiet"
                        >
                            <svg
                                class="h-4 w-4 motion-safe:transition-transform motion-safe:duration-150 {ownServerOpen
                                    ? 'rotate-90'
                                    : ''}"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                stroke-width="1.5"
                                aria-hidden="true"
                            >
                                <path
                                    stroke-linecap="round"
                                    stroke-linejoin="round"
                                    d="m8.25 4.5 7.5 7.5-7.5 7.5"
                                />
                            </svg>
                            Use your own Sync Server
                        </button>
                        {#if ownServerOpen}
                            <div id="sync-own-server" class="mt-2 space-y-4">
                                <form
                                    id="sync-add-server-form"
                                    data-testid="sync-add-server-form"
                                    aria-label="Use your own Sync Server"
                                    onsubmit={(e) => {
                                        e.preventDefault();
                                        void saveSyncConfig();
                                    }}
                                    class="space-y-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-white/5 p-5"
                                >
                                    <p class="text-sm text-neutral-600 dark:text-neutral-300">
                                        A Sync Server you or your organisation runs keeps its own
                                        account, Encryption Keys and Recovery Code.
                                    </p>
                                    {@render customServerFields(false)}
                                </form>
                                {#if managedServer}
                                    <!-- Held and signed out: the device still remembers Managed Sync,
                                         and this is where it lets go of it. -->
                                    <div
                                        class="flex flex-wrap items-center justify-between gap-3"
                                        data-testid="sync-sign-in-forget"
                                    >
                                        <p class="text-sm text-neutral-600 dark:text-neutral-300">
                                            This device remembers {managedServer.name}.
                                        </p>
                                        <SyncServerForget
                                            name={managedServer.name}
                                            managed
                                            confirming={confirmingForget === managedServer.origin}
                                            forgetting={forgettingServer === managedServer.origin}
                                            onbegin={() => (confirmingForget = managedServer.origin)}
                                            oncancel={() => (confirmingForget = null)}
                                            onforget={() => void forgetServer(managedServer)}
                                        />
                                    </div>
                                {/if}
                            </div>
                        {/if}
                    </div>
                </section>
            {:else}
                <section
                    data-testid="sync-servers"
                    aria-labelledby="sync-servers-heading"
                    class="space-y-4"
                >
                    <div>
                        <h2
                            id="sync-servers-heading"
                            class="text-lg font-semibold text-neutral-950 dark:text-white"
                        >
                            Sync Servers
                        </h2>
                        <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                            Each Sync Server keeps its own account, Encryption
                            Keys and Recovery Code. A synced graph always syncs
                            through the server it was created on.
                        </p>
                    </div>

                    {#if servers.length > 0}
                        <!-- A sub-tab per server, so a key reset or a removal plainly acts on one
                             server; arrow keys move between them (onSyncTabKeydown). -->
                        <div
                            id="sync-server-tabs"
                            role="tablist"
                            tabindex="-1"
                            aria-label="Sync Servers"
                            onkeydown={onSyncTabKeydown}
                            class="flex flex-wrap gap-1"
                        >
                            {#each orderedServers as server, index (server.origin)}
                                {@const selected = syncPanel === server}
                                <button
                                    type="button"
                                    role="tab"
                                    id="sync-server-tab-{index}"
                                    data-testid="sync-server-tab"
                                    data-origin={server.origin}
                                    aria-selected={selected}
                                    aria-controls="sync-server-panel"
                                    tabindex={selected ? 0 : -1}
                                    onclick={() => showSyncPanel(server)}
                                    class="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium pointer-coarse:min-h-11 {selected
                                        ? 'bg-(--gk-primary-bg) text-(--gk-primary-text)'
                                        : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white'}"
                                >
                                    {@render serverIcon("h-4 w-4")}
                                    {server.name}
                                    {#if server.authState === "signed-out" || server.authState === "unavailable"}
                                        <!-- A cue that this server needs attention, named for screen readers. -->
                                        <span
                                            class="h-2 w-2 rounded-full bg-amber-500"
                                            aria-hidden="true"
                                        ></span>
                                        <span class="sr-only"
                                            >({server.authState === "signed-out"
                                                ? "signed out"
                                                : "not answering"})</span
                                        >
                                    {/if}
                                </button>
                            {/each}
                            <button
                                type="button"
                                role="tab"
                                id="sync-server-tab-add"
                                data-testid="sync-add-server"
                                aria-selected={syncPanel === "add"}
                                aria-controls="sync-server-panel"
                                tabindex={syncPanel === "add" ? 0 : -1}
                                onclick={() => void openSyncPanel("add")}
                                class="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium pointer-coarse:min-h-11 {syncPanel ===
                                'add'
                                    ? 'bg-(--gk-primary-bg) text-(--gk-primary-text)'
                                    : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-950 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white'}"
                            >
                                <svg
                                    class="h-4 w-4"
                                    viewBox="0 0 24 24"
                                    fill="none"
                                    stroke="currentColor"
                                    stroke-width="1.5"
                                    aria-hidden="true"
                                >
                                    <path
                                        stroke-linecap="round"
                                        stroke-linejoin="round"
                                        d="M12 4.5v15m7.5-7.5h-15"
                                    />
                                </svg>
                                Add a Sync Server
                            </button>
                        </div>
                    {/if}

                    <div
                        id="sync-server-panel"
                        role={servers.length > 0 ? "tabpanel" : undefined}
                        aria-labelledby={servers.length === 0
                            ? undefined
                            : syncPanel === "add"
                              ? "sync-server-tab-add"
                              : `sync-server-tab-${orderedServers.indexOf(syncPanel)}`}
                    >
                        {#if syncPanel === "add"}
                            <form
                                id="sync-add-server-form"
                                data-testid="sync-add-server-form"
                                onsubmit={(e) => {
                                    e.preventDefault();
                                    void saveSyncConfig();
                                }}
                                class="space-y-4 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-white/5 p-5"
                            >
                                <h3
                                    class="text-base font-semibold text-neutral-950 dark:text-white"
                                >
                                    Add a Sync Server
                                </h3>
                                {#if addOffersManaged}
                                    <div
                                        class="grid grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1 dark:bg-white/10"
                                        role="tablist"
                                        aria-label="Kind of Sync Server"
                                    >
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={connectionMode ===
                                                "managed"}
                                            onclick={() =>
                                                (connectionMode = "managed")}
                                            class="rounded-md px-3 py-2 text-sm font-medium {connectionMode ===
                                            'managed'
                                                ? 'bg-white text-neutral-950 shadow-sm dark:bg-(--gk-surface-2) dark:text-white'
                                                : 'text-neutral-600 dark:text-neutral-300'}"
                                            >Managed Sync</button
                                        >
                                        <button
                                            type="button"
                                            role="tab"
                                            aria-selected={connectionMode ===
                                                "custom"}
                                            onclick={() =>
                                                (connectionMode = "custom")}
                                            class="rounded-md px-3 py-2 text-sm font-medium {connectionMode ===
                                            'custom'
                                                ? 'bg-white text-neutral-950 shadow-sm dark:bg-(--gk-surface-2) dark:text-white'
                                                : 'text-neutral-600 dark:text-neutral-300'}"
                                            >Custom server</button
                                        >
                                    </div>
                                {/if}

                                {#if addOffersManaged && connectionMode === "managed"}
                                    <div
                                        class="rounded-lg border border-neutral-200 bg-neutral-50 p-4 dark:border-white/10 dark:bg-white/5"
                                    >
                                        <p
                                            class="text-sm font-medium text-neutral-950 dark:text-white"
                                        >
                                            EtherPK Managed Sync
                                        </p>
                                        <p
                                            class="mt-1 text-sm leading-5 text-neutral-600 dark:text-neutral-300"
                                        >
                                            Sign in with your EtherPK account to
                                            connect this device. There is no
                                            server address or access token to
                                            copy, and your graph content stays
                                            end-to-end encrypted. Graphs of your
                                            own need Sync+. Graphs others share
                                            with you work on any plan.
                                        </p>
                                        <div class="mt-3 flex flex-wrap gap-2">
                                            <button
                                                type="button"
                                                data-testid="managed-sync-connect"
                                                onclick={connectManagedSync}
                                                class="gk-button gk-button--primary"
                                                >Continue to secure sign in</button
                                            >
                                        </div>
                                    </div>
                                {:else}
                                    {@render customServerFields(primaryServer !== null)}
                                {/if}
                            </form>
                        {:else}
                            {@const server = syncPanel}
                            <SyncServerSettings
                                {server}
                                {corporateBillingUrl}
                                {corporatePricingUrl}
                                {corporateAccountUrl}
                                showPending={showPlanPending.current}
                                confirmingForget={confirmingForget ===
                                    server.origin}
                                forgetting={forgettingServer === server.origin}
                                actions={settingsActions(server)}
                            />
                        {/if}
                    </div>
                </section>
            {/if}
        </div>
    {:else if activeTab === "agents"}
        <!-- The two kinds of agent (ADR 0147), set up with no graph open: an Agent Chat's Model
             Connections, drawn by the extension, and the MCP Server, which is the Agents tab of
             the graph picked here, the same component its own Settings shows. -->
        <div
            role="tabpanel"
            id="graphs-agents-settings"
            data-testid="graphs-agents-settings"
            aria-labelledby="graphs-tab-agents"
            class="space-y-8"
        >
            <AgentsSettingsTabs>
                {#snippet mcp()}
                    <!-- The tab a graph's own Settings shows (AgentsMcpTab), for the graph chosen
                         here, so the two never differ. With no graph it logs an agent in and
                         offers the Agent Skill. -->
                    <section class="space-y-4" data-testid="graphs-agents-headless">
                        {#if !listReady || (servers.length > 0 && !initialRefreshDone)}
                            <!-- Until every server has answered, or taken too long: the tab then
                                 opens on its graph, not on one that a later answer replaces. -->
                            {@render loadingSkeleton("Loading your graphs…")}
                        {:else if agentsProps}
                            <AgentsMcpTab agents={agentsProps} inGraph={false} picker={agentsPicker} />
                        {/if}
                    </section>
                {/snippet}
            </AgentsSettingsTabs>
        </div>
    {:else}
        <div
            role="tabpanel"
            id="graphs-device-settings"
            data-testid="graphs-device-settings"
            aria-labelledby="graphs-tab-device"
            class="space-y-8"
        >
            {#if !listReady}
                {@render loadingSkeleton("Loading what this device holds…")}
            {:else}
                <!-- What this device holds, whichever server it came from, in sections divided by
                     rules. The Device Passcode covers every server's Encryption Keys here, and shows
                     with no server left while one is still set, so it can be turned off. -->
                {#if servers.length > 0 || devicePasscodeState() !== "off"}
                    <DevicePasscodeSection
                        ondone={() => passcodeChanged(devicePasscode.state())}
                        onforgotten={afterPasscodeForgotten}
                    />
                    <hr class={SECTION_RULE} />
                {/if}

                <!-- Signing out hides synced graphs; it does not remove this browser's readable
                     copies, which only this does. -->
                <section
                    data-testid="synced-copies"
                    aria-labelledby="synced-copies-heading"
                    class="space-y-3"
                >
                    <div>
                        <h2
                            id="synced-copies-heading"
                            class="text-lg font-semibold text-neutral-950 dark:text-white"
                        >
                            Synced graphs in {THIS_PLACE}
                        </h2>
                        <p class="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
                            {THIS_PLACE_START} keeps a readable copy of each synced
                            graph it has opened, for every account that has used
                            it. Signing out leaves the copies in place, so on a
                            shared machine, sign out, then remove them.
                            Removing them leaves the graphs on their Sync Server.
                        </p>
                    </div>
                    {#if servers.length === 0 && copyCounts.unheld === 0}
                        <p
                            class="text-sm text-neutral-500 dark:text-neutral-400"
                            data-testid="synced-copies-none"
                        >
                            No synced graphs are stored in {THIS_PLACE}.
                        </p>
                    {:else}
                        <!-- A row per Sync Server, and one for servers this device no longer holds,
                             whose copies no server's row offers. -->
                        <ul
                            class="divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white dark:divide-white/10 dark:border-white/10 dark:bg-white/5"
                        >
                            {#each orderedServers as server (server.origin)}
                                {@const held =
                                    copyCounts.perServer[server.origin] ?? 0}
                                {@const checking =
                                    removeCopiesChecking === server.origin}
                                <li
                                    data-testid="synced-copies-server"
                                    data-origin={server.origin}
                                    class="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                                >
                                    <div class="min-w-0">
                                        <p
                                            class="flex items-center gap-2 text-sm font-medium text-neutral-950 dark:text-white"
                                        >
                                            {@render serverIcon("h-4 w-4 shrink-0")}
                                            <span class="truncate"
                                                >{server.name}</span
                                            >
                                        </p>
                                        {#if held > 0}
                                            <p
                                                class="text-sm text-neutral-500 dark:text-neutral-400"
                                            >
                                                {held === 1
                                                    ? "1 synced graph"
                                                    : `${held} synced graphs`} stored
                                                in {THIS_PLACE}.
                                            </p>
                                        {:else}
                                            <p
                                                class="text-sm text-neutral-500 dark:text-neutral-400"
                                                data-testid="remove-synced-none"
                                            >
                                                No synced graphs from {server.name}
                                                are stored in {THIS_PLACE}.
                                            </p>
                                        {/if}
                                    </div>
                                    {#if held > 0}
                                        <button
                                            type="button"
                                            data-testid="remove-synced"
                                            onclick={() =>
                                                void startRemoveCopies(server)}
                                            disabled={checking}
                                            aria-busy={checking}
                                            class="{SECONDARY_BUTTON} aria-busy:cursor-progress"
                                        >
                                            {#if checking}
                                                Checking for unsent changes…
                                            {:else}
                                                Remove<span class="sr-only">
                                                    synced graphs from {server.name}</span
                                                >
                                            {/if}
                                        </button>
                                    {/if}
                                </li>
                            {/each}
                            {#if copyCounts.unheld > 0}
                                {@const checking =
                                    removeCopiesChecking === "unheld"}
                                <li
                                    data-testid="unheld-copies"
                                    class="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                                >
                                    <div class="min-w-0">
                                        <p
                                            class="text-sm font-medium text-neutral-950 dark:text-white"
                                        >
                                            Other Sync Servers
                                        </p>
                                        <p
                                            class="text-sm text-neutral-500 dark:text-neutral-400"
                                        >
                                            {copyCounts.unheld === 1
                                                ? "1 synced graph"
                                                : `${copyCounts.unheld} synced graphs`}
                                            from Sync Servers this device is no longer
                                            connected to. They stay hidden until you add
                                            the server again, but anyone who uses this
                                            browser can read them.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        data-testid="remove-unheld-copies"
                                        onclick={() => void startRemoveCopies(null)}
                                        disabled={checking}
                                        aria-busy={checking}
                                        class="{SECONDARY_BUTTON} aria-busy:cursor-progress"
                                    >
                                        {#if checking}
                                            Checking for unsent changes…
                                        {:else}
                                            Remove<span class="sr-only">
                                                synced graphs from other Sync Servers</span
                                            >
                                        {/if}
                                    </button>
                                </li>
                            {/if}
                        </ul>
                    {/if}
                </section>

                <hr class={SECTION_RULE} />

                <section
                    data-testid="device-storage"
                    aria-labelledby="device-storage-heading"
                    class="space-y-2"
                >
                    <h2
                        id="device-storage-heading"
                        class="text-lg font-semibold text-neutral-950 dark:text-white"
                    >
                        {THIS_PLACE_START}
                    </h2>
                    {#if isNativeApp()}
                        <AppUpdateStatus />
                        <DefaultAppSetting />
                    {:else if deviceStorage?.persisted === true}
                        <p
                            class="text-sm text-neutral-500 dark:text-neutral-400"
                            data-testid="device-storage-persisted"
                        >
                            {THIS_PLACE_START} has agreed to keep EtherPK's data on
                            this device rather than clear it to free up space.
                        </p>
                    {:else if deviceStorage?.persisted === false}
                        <!-- The honest version of "your data is safe here": on a phone it is not, unless the
                             browser has been given a reason to keep it. -->
                        <p
                            class="text-sm text-neutral-500 dark:text-neutral-400"
                            data-testid="device-storage-best-effort"
                        >
                            {THIS_PLACE_START} may clear EtherPK's data on this device
                            to free up space. Information about graphs and
                            passkeys in {THIS_PLACE} is also kept in local
                            storage (which survives browser data eviction),
                            though graphs will re-download from the sync server.
                            {#if !installedApp}
                                Installing EtherPK, or bookmarking it, can
                                encourage the browser to keep the data.
                            {/if}
                        </p>
                        {#if browserAsksBeforePersisting(navigator.userAgent)}
                            <button
                                type="button"
                                data-testid="device-storage-ask"
                                aria-busy={askingToKeep}
                                onclick={askToKeepData}
                                class="gk-button"
                                >Ask Firefox to keep it</button
                            >
                        {/if}
                    {:else}
                        <p
                            class="text-sm text-neutral-500 dark:text-neutral-400"
                            data-testid="device-storage-unknown"
                        >
                            {THIS_PLACE_START} does not say whether it will keep
                            EtherPK's data when space runs low. Information
                            about graphs and passkeys in {THIS_PLACE} is also
                            kept in local storage (which survives browser data
                            eviction).
                        </p>
                    {/if}
                    {#if deviceStorage?.usage !== null && deviceStorage?.usage !== undefined}
                        <p
                            class="text-sm text-neutral-500 dark:text-neutral-400"
                            data-testid="device-storage-usage"
                        >
                            EtherPK is using {formatBytes(deviceStorage.usage)} here{deviceStorage.quota !==
                            null
                                ? ` of the ${formatBytes(deviceStorage.quota)} ${STORAGE_LIMIT_OF}`
                                : ""}.
                        </p>
                    {/if}
                    <!-- The build this tab runs, the same line as at the foot of the menus: in a browser and in an app. -->
                    <BuildStampLine info={RUNNING_BUILD} testId="this-device-build-stamp" />
                </section>
            {/if}
        </div>
    {/if}
</div>

{#if syncPlusDialog}
    <!-- Keyed by the graph, so a dialog for another graph starts from its own name. -->
    {#key syncPlusDialog.graphId}
        <ImportToSyncPlusDialog
            graphName={syncPlusDialog.graphName}
            initialName={syncPlusDialog.name}
            step={syncPlusStep}
            offer={syncPlusOffer}
            readSource={readSyncPlusSource}
            start={startSyncPlusImport}
            onclose={cancelSyncPlusImport}
        />
    {/key}
{/if}

{#if folderQuestion}
    <OpenFolderDialog
        name={folderQuestion.handle.name}
        probe={folderQuestion.probe}
        choices={folderQuestion.choices}
        preferred={folderQuestion.preferred}
        graphAsked={folderQuestion.graphAsked}
        listedAsPlain={folderQuestion.listed !== null}
        busy={folderQuestionBusy}
        error={folderQuestionError}
        onchoose={(choice) => void answerFolderQuestion(choice)}
        onclose={declineFolderQuestion}
    />
{/if}

{#if graphFolderAsked}
    <!-- Open Plain Folder was given a graph's folder. A graph's files are edited as its graph, so
         the folder is not opened a second way: the question says so and offers the graph. -->
    <Modal
        open={true}
        title={`“${graphFolderAsked.name}” holds a graph`}
        busy={graphFolderBusy}
        busyReason="Opening the folder…"
        onclose={declineGraphFolder}
        onsubmit={() => void openGraphFolderAsked()}
    >
        {#snippet body()}
            <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="graph-folder-asked">
                This folder holds an EtherPK graph, so EtherPK opens it as a Folder Graph, with its journal, pages and links, and
                not as a Plain Folder.
            </p>
            {#if graphFolderError}
                <p role="alert" data-testid="graph-folder-asked-error" class="mt-3 text-sm text-red-600 dark:text-red-400">{graphFolderError}</p>
            {/if}
        {/snippet}
        {#snippet footer()}
            <button type="button" onclick={declineGraphFolder} class="gk-button">Cancel</button>
            <button type="submit" data-testid="graph-folder-asked-open" class="gk-button gk-button--primary">Open as a Folder Graph</button>
        {/snippet}
    </Modal>
{/if}

{#if mirrorFolder}
    <MirrorFolderDialog
        name={mirrorFolder.handle.name}
        marker={mirrorFolder.marker}
        onimport={importMirrorFolder}
        onclose={declineMirrorFolder}
    />
{/if}

{#if importDialog}
    <!-- Each server is offered with why it cannot take the graph, when it cannot; a background
         import finishes on the server it started on. -->
    <ImportGraphDialog
        {registry}
        syncTargets={importTargets()}
        defaultSyncOrigin={defaultServerForNewGraph(
            orderedServers
                .filter(
                    (server) =>
                        server.authState === "authenticated" &&
                        server.createBlockedReason === null,
                )
                .map((server) => server.origin),
            readLastNewGraphServer(),
            managedServer?.origin ?? null,
        )}
        syncUnavailableReason={importUnavailableReason}
        syncSetup={importSyncSetup}
        getWrapKey={unlockVaultInteractively}
        ensureVaultReady={importVaultReady}
        opfsDestination={dev && page.url.searchParams.get("fs") === "opfs"}
        sourceFolder={importSourceFolder}
        sourceFormat={importSourceFormat}
        onclose={() => {
            importDialog = false;
            importSourceFolder = null;
            importSourceFormat = null;
        }}
        onimported={onImported}
        onsettled={onImportSettled}
    />
{/if}

{#if inviteDialog}
    <InviteDialog
        api={inviteDialog.server.api}
        graphId={inviteDialog.graphId}
        graphName={inviteDialog.graphName}
        heldKey={inviteDialog.heldKey}
        ownEmail={inviteDialog.server.account?.principal.email ?? null}
        inviteeNeeds={inviteeNeedsOf(inviteDialog.server.account)}
        onclose={(result) => {
            const invitedGraphId = inviteDialog?.graphId;
            inviteDialog = null;
            if (result && invitedGraphId)
                setRowStatus(
                    invitedGraphId,
                    `Invite sent to ${result.sentTo}.`,
                );
        }}
    />
{/if}

{#if acceptCheck}
    {@const pending = acceptCheck}
    <AcceptInviteDialog
        check={pending.check}
        graphName={pending.server.inviteNames[pending.invite.id] ?? null}
        onconfirm={(confirmed) => {
            // Read before clearing: `pending` follows `acceptCheck`, so it is null afterwards.
            const { server, invite } = pending;
            acceptCheck = null;
            void acceptCheckedInvite(server, invite, confirmed);
        }}
        onclose={() => (acceptCheck = null)}
    />
{/if}

{#if verifyingMember}
    {@const pending = verifyingMember}
    <VerifyMemberDialog
        email={pending.email}
        fingerprint={pending.fingerprint}
        changed={pending.changed}
        onconfirm={() => pinVerifiedMember(pending)}
        onclose={(verified) => {
            // Read before clearing: `pending` follows `verifyingMember`, so it is null afterwards.
            const { server } = pending;
            verifyingMember = null;
            if (verified) void refreshSynced(server);
        }}
    />
{/if}

{#if storedCodeServer?.account}
    <StoredRecoveryCodeDialog
        serverOrigin={storedCodeServer.origin}
        keeper={recoveryCodeKeeper(storedCodeServer.account, storedCodeServer.name)}
        account={storedCodeServer.account.principal.email}
        read={storedCodeServer.api.getStoredRecoveryCode}
        onclose={() => {
            // The read is on record: the line under the storage choice shows its time.
            void storedCodeServer?.refreshRecoveryCodeStorage();
            storedCodeServer = null;
        }}
    />
{/if}

{#if resetServer}
    <ResetDialog
        serverOrigin={resetServer.origin}
        onclose={() => (resetServer = null)}
        oncomplete={onResetComplete}
    />
{/if}

{#if transferDialog}
    <TransferOwnershipDialog
        api={transferDialog.server.api}
        graphId={transferDialog.graph.id}
        graphName={transferDialog.graph.name}
        candidates={transferDialog.candidates}
        onclose={(result) => {
            const transferred = transferDialog;
            transferDialog = null;
            if (result && transferred) {
                setRowStatus(
                    transferred.graph.id,
                    `Ownership transferred to ${result.email}. You stay on as a player.`,
                );
                void refreshSynced(transferred.server);
            }
        }}
    />
{/if}

{#if deleteConfirm}
    {@const target = deleteConfirm.graph}
    {@const deleteServer = deleteConfirm.server}
    <Modal
        open={true}
        title="Delete graph"
        busy={deleteBusy}
        busyReason="Deleting…"
        onclose={() => {
            deleteConfirm = null;
            discardUnsent = null;
        }}
        onsubmit={executeDelete}
    >
        {#snippet body()}
            {@render unsentWarning("Deleting the graph", target.name, false)}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">
                Permanently delete <span
                    class="font-medium text-neutral-900 dark:text-neutral-200"
                    >{nameToConfirm(deleteServer, target)}</span
                >? This deletes the graph from {deleteConfirm?.server.name ??
                    "the sync server"}
                <span class="font-medium text-neutral-900 dark:text-neutral-200"
                    >for every member</span
                >
                - the encrypted notes are discarded and cannot be recovered.
                {#if deletePlayerCount > 0}
                    <span class="font-medium text-red-600">
                        {deletePlayerCount} other member{deletePlayerCount === 1
                            ? ""
                            : "s"} will lose access too.</span
                    >
                {:else}
                    You are the only member.
                {/if}
            </p>
            {@render lockedGraphDetailsNote(deleteServer, target)}
            {#if target.onDevice}
                <p
                    class="text-sm text-neutral-600 dark:text-neutral-400"
                    data-testid="delete-local-note"
                >
                    The synced copy in {THIS_PLACE}, and its search index, are
                    deleted with the graph. Files you mirrored to a local folder are
                    not deleted.
                </p>
            {:else}
                <p
                    class="text-sm text-neutral-600 dark:text-neutral-400"
                    data-testid="delete-remote-note"
                >
                    This graph is not on this device — the deletion happens on
                    the sync server, and on every member's next sync.
                </p>
            {/if}
            <p
                class="text-sm text-neutral-600 dark:text-neutral-400"
                data-testid="delete-agent-note"
            >
                Devices running the Headless Client for this graph drop their
                copy the next time it starts.
            </p>
            <div>
                <label
                    for="delete-confirm"
                    class="gk-label mb-1.5 block"
                >
                    Type <span
                        class="font-semibold text-neutral-700 dark:text-neutral-300"
                        >DELETE</span
                    > to confirm
                </label>
                <input
                    id="delete-confirm"
                    data-testid="graphs-delete-input"
                    bind:value={deleteText}
                    autocomplete="off"
                    aria-invalid={deleteError ? "true" : undefined}
                    aria-describedby={deleteError ? "delete-error" : undefined}
                    class="gk-input"
                />
            </div>
            <!-- A transient failure used to close the dialog and throw away the typed DELETE,
                 reporting into a banner some distance up the page. Retry keeps its context. -->
            {#if deleteError}
                <p
                    id="delete-error"
                    role="alert"
                    class="text-sm text-red-600"
                    data-testid="graphs-delete-error"
                >
                    {deleteError}
                </p>
            {/if}
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                onclick={() => {
                    deleteConfirm = null;
                    discardUnsent = null;
                }}
                class="gk-button"
                >Cancel</button
            >
            {#if discardUnsent?.graphId === target.id && discardUnsent.unsent.length > 0}
                <button
                    type="button"
                    data-testid="discard-unsent-download"
                    onclick={() => downloadDiscardUnsent(target.name)}
                    class="gk-button"
                    >Download unsent changes</button
                >
            {/if}
            <button
                type="submit"
                disabled={deleteBusy || deleteText !== "DELETE"}
                data-testid="graphs-delete-confirm"
                class="gk-button gk-button--danger min-w-44"
                >{deleteBusy ? "Deleting…" : "Permanently delete"}</button
            >
        {/snippet}
    </Modal>
{/if}

{#if createDialog}
    {@const chosenServer = serverFor(createOrigin)}
    <Modal
        open={true}
        title="New Synced Graph"
        busy={createBusy}
        busyReason={createStage}
        onclose={() => (createDialog = false)}
        onsubmit={() => void createServerGraph()}
    >
        {#snippet body()}
            <div>
                <label
                    for="create-graph-name"
                    class="gk-label mb-1.5 block"
                    >Graph name</label
                >
                <input
                    id="create-graph-name"
                    data-testid="create-graph-name"
                    bind:value={createName}
                    placeholder="e.g. Work Notes"
                    autocomplete="off"
                    class="gk-input"
                />
                <p
                    id="create-graph-hint"
                    class="mt-1 text-sm text-neutral-500 dark:text-neutral-400"
                >
                    {createName.trim() === ""
                        ? "Give the graph a name to create it."
                        : "Every member will see this name. You can rename it later."}
                </p>
            </div>
            {#if servers.length > 1}
                <!-- More than one server: the graph lives on the one chosen here, for good. A
                     server that cannot take it now stays listed, saying why. -->
                <fieldset data-testid="create-graph-server">
                    <legend
                        class="mb-1.5 block text-sm font-medium text-neutral-500 dark:text-neutral-400"
                        >Sync Server</legend
                    >
                    <div class="space-y-2">
                        {#each orderedServers as server, index (server.origin)}
                            {@const reason = server.createBlockedReason}
                            <label
                                class="flex items-start gap-2 text-sm text-neutral-700 dark:text-neutral-200"
                            >
                                <input
                                    type="radio"
                                    name="create-graph-server"
                                    value={server.origin}
                                    bind:group={createOrigin}
                                    disabled={createBusy || reason !== null}
                                    data-testid="create-graph-server-option"
                                    data-origin={server.origin}
                                    aria-describedby={reason
                                        ? `create-server-reason-${index}`
                                        : undefined}
                                    class="mt-0.5"
                                />
                                <!-- An unavailable choice recedes by colour, never opacity; its reason
                                     keeps full contrast. -->
                                <span class="flex min-w-0 flex-col">
                                    <span
                                        class="inline-flex items-center gap-1.5 font-medium {reason
                                            ? 'text-neutral-500 dark:text-neutral-400'
                                            : ''}"
                                    >
                                        {@render serverIcon("h-4 w-4")}
                                        {server.name}
                                    </span>
                                    {#if reason}
                                        <span
                                            id="create-server-reason-{index}"
                                            class="text-neutral-600 dark:text-neutral-300"
                                            >{reason}</span
                                        >
                                    {:else}
                                        <span
                                            class="text-neutral-500 dark:text-neutral-400"
                                        >
                                            {server.connection.kind ===
                                            "managed"
                                                ? "Managed Sync"
                                                : "Custom server"}{server.accountLabel
                                                ? `, as ${server.accountLabel}`
                                                : ""}
                                        </span>
                                    {/if}
                                </span>
                            </label>
                        {/each}
                    </div>
                    <p class="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
                        A synced graph stays on the server it is created on.
                    </p>
                </fieldset>
            {:else if chosenServer}
                <p
                    class="text-sm text-neutral-500 dark:text-neutral-400"
                    data-testid="create-graph-server-note"
                >
                    It is stored on {chosenServer.name}, end-to-end encrypted.
                </p>
            {/if}
            {#if createError}
                <p
                    role="alert"
                    data-testid="create-graph-error"
                    class="text-sm text-red-600 dark:text-red-400"
                >
                    {createError}
                </p>
            {/if}
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                onclick={() => (createDialog = false)}
                class="gk-button"
                >Cancel</button
            >
            <button
                type="submit"
                disabled={createBusy ||
                    createName.trim() === "" ||
                    !chosenServer}
                aria-describedby="create-graph-hint"
                data-testid="create-graph-confirm"
                class="gk-button gk-button--primary min-w-36"
                >{createBusy ? "Creating…" : "Create graph"}</button
            >
        {/snippet}
    </Modal>
{/if}

{#if localSettings}
    <GraphSettingsDialog
        graphId={localSettings.record.id}
        name={localSettings.record.name}
        settings={localSettings.settings}
        nameHelp="Changes the display name only - the folder on disk keeps its name."
        onsave={saveLocalSettings}
        onclose={() => (localSettings = null)}
    />
{/if}

{#if syncedSettings}
    <GraphSettingsDialog
        graphId={syncedSettings.record.id}
        name={syncedSettings.name}
        settings={syncedSettings.settings}
        storageInfo={servers
            .flatMap((server) => server.graphs)
            .find((g) => g.id === syncedSettings?.record.id)?.storage ?? null}
        onsave={saveSyncedSettings}
        onclose={() => {
            syncedSettings?.session.close();
            syncedSettings = null;
        }}
    />
{/if}

{#if renameDialog}
    <RenameGraphDialog
        name={renameDialog.name}
        help={renameDialog.backend === "server"
            ? "Changes the graph name for all members."
            : "Changes the display name only - the folder on disk retains its name."}
        onsave={(newName) => performRename(renameDialog!, newName)}
        onclose={() => (renameDialog = null)}
    />
{/if}

<!-- What Forget or Leave would delete that the server never received. -->
{#snippet unsentWarning(action: string, graphName: string, canSync = true)}
    {#if discardUnsent && discardUnsent.unsent.length > 0}
        {@const count = discardUnsent.unsent.length}
        <div
            data-testid="discard-unsent-changes"
            class="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm leading-5 text-amber-900 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-100"
        >
            <p>
                Changes to {count === 1
                    ? "1 document"
                    : `${count.toLocaleString()} documents`} in {THIS_PLACE} have
                not reached the sync server yet. {action} deletes them.
            </p>
            <p>
                {canSync
                    ? "To keep them, open the graph while online and wait until it shows Synced, or download them first."
                    : "To keep a copy, download them first: the graph and everything the server holds for it go too."}
            </p>
            {#if discardUnsent.grew}
                <p role="status" data-testid="discard-unsent-grew">
                    More changes arrived since this opened - the count is
                    current.
                </p>
            {/if}
            {#if discardUnsent.downloaded}
                <p role="status">
                    Downloaded as “{graphName} unsent changes.md”.
                </p>
            {/if}
        </div>
    {/if}
{/snippet}

{#if removeSynced}
    {@const withUnsent = removeSynced.held.filter(
        (entry) => entry.unsent.length > 0,
    )}
    {@const unsentDocuments = withUnsent.reduce(
        (sum, entry) => sum + entry.unsent.length,
        0,
    )}
    {@const where = removeSynced.server
        ? removeSynced.server.name
        : "Sync Servers this device no longer holds"}
    <Modal
        open={true}
        title={removeSynced.server
            ? `Remove synced graphs from ${removeSynced.server.name}`
            : "Remove synced graphs from other Sync Servers"}
        busy={removeSyncedBusy}
        busyReason="Removing…"
        onclose={() => (removeSynced = null)}
        onsubmit={executeRemoveSynced}
    >
        {#snippet body()}
            <div class="space-y-3">
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    This removes {THIS_PLACE}'s copy of {removeSynced!.held
                        .length === 1
                        ? "1 synced graph"
                        : `${removeSynced!.held.length} synced graphs`} from {where}:
                    the documents, search indexes and remembered tabs. The
                    graphs stay on the sync server, and opening one downloads
                    it again. Copies from other Sync Servers are not touched.
                </p>
                {#if unsentDocuments > 0}
                    <p
                        role="alert"
                        class="text-sm text-red-600"
                        data-testid="remove-synced-unsent"
                    >
                        {removeSynced!.grew
                            ? "More changes were made while this was open. "
                            : ""}Changes to {unsentDocuments === 1
                            ? "1 document"
                            : `${unsentDocuments} documents`} in
                        {withUnsent
                            .map((entry) => `"${entry.graph.name}"`)
                            .join(", ")} never reached the sync server and are lost
                        if you remove {withUnsent.length === 1 ? "it" : "them"}.
                        {removeSynced!.downloaded
                            ? "You have downloaded them."
                            : "Download them first to keep them."}
                    </p>
                {/if}
            </div>
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                data-autofocus
                onclick={() => (removeSynced = null)}
                class="gk-button"
                >Cancel</button
            >
            {#if unsentDocuments > 0}
                <button
                    type="button"
                    data-testid="remove-synced-download"
                    onclick={downloadRemoveSyncedUnsent}
                    class="gk-button"
                    >Download unsent changes</button
                >
            {/if}
            <button
                type="submit"
                disabled={removeSyncedBusy}
                data-testid="remove-synced-confirm"
                class="gk-button gk-button--danger"
                >{unsentDocuments > 0
                    ? "Discard changes and remove"
                    : "Remove"}</button
            >
        {/snippet}
    </Modal>
{/if}

{#if forgetConfirm}
    <Modal
        open={true}
        title="Forget graph"
        busy={forgetBusy}
        busyReason="Forgetting…"
        onclose={() => {
            forgetConfirm = null;
            forgetError = null;
        }}
        onsubmit={executeForget}
    >
        {#snippet body()}
            <p class="text-sm text-neutral-600 dark:text-neutral-400">
                Forget <span
                    class="font-medium text-neutral-900 dark:text-neutral-200"
                    >{forgetConfirm!.name}</span
                >? Forgetting removes the graph from this list and its
                search index from {THIS_PLACE}. Delete the files on disk
                manually if you require full deletion.
            </p>
            {#if forgetError}
                <p
                    role="alert"
                    data-testid="graphs-forget-error"
                    class="mt-3 text-sm text-red-600"
                >
                    {forgetError}
                </p>
            {/if}
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                onclick={() => {
                    forgetConfirm = null;
                    forgetError = null;
                }}
                class="gk-button"
                >Cancel</button
            >
            <button
                type="submit"
                disabled={forgetBusy}
                data-testid="graphs-forget-confirm"
                class="gk-button gk-button--primary"
                >Forget</button
            >
        {/snippet}
    </Modal>
{/if}

{#if leaveConfirm}
    {@const leaving = leaveConfirm.graph}
    {@const leavingServer = leaveConfirm.server}
    {@const unsentCount =
        discardUnsent?.graphId === leaving.id ? discardUnsent.unsent.length : 0}
    <Modal
        open={true}
        title="Leave graph"
        busy={leaveBusy}
        busyReason="Leaving…"
        onclose={() => {
            leaveConfirm = null;
            discardUnsent = null;
        }}
        onsubmit={executeLeave}
    >
        {#snippet body()}
            <div class="space-y-3">
                {@render unsentWarning("Leaving", leaving.name)}
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    Leave <span
                        class="font-medium text-neutral-900 dark:text-neutral-200"
                        >{nameToConfirm(leavingServer, leaving)}</span
                    >? You lose access until the owner invites you again. The
                    graph itself, and the other members, are untouched. The copy
                    in {THIS_PLACE}, and its search index, are deleted.
                    Devices running the Headless Client for this graph drop
                    their copy the next time it starts.
                </p>
                {@render lockedGraphDetailsNote(leavingServer, leaving)}
            </div>
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                data-autofocus={unsentCount > 0 ? "" : undefined}
                onclick={() => {
                    leaveConfirm = null;
                    discardUnsent = null;
                }}
                class="gk-button"
                >Cancel</button
            >
            {#if unsentCount > 0}
                <button
                    type="button"
                    data-testid="discard-unsent-download"
                    onclick={() => downloadDiscardUnsent(leaving.name)}
                    class="gk-button"
                    >Download unsent changes</button
                >
            {/if}
            <button
                type="submit"
                disabled={leaveBusy}
                data-testid="graphs-leave-confirm"
                class="gk-button gk-button--danger min-w-32"
                >{leaveBusy
                    ? "Leaving…"
                    : unsentCount > 0
                      ? "Discard changes and leave"
                      : "Leave graph"}</button
            >
        {/snippet}
    </Modal>
{/if}

{#if staleCopy}
    {@const count = staleCopy.unsent.length}
    {@const documents =
        count === 1 ? "1 document" : `${count.toLocaleString()} documents`}
    <Modal
        open={true}
        title="Unsent changes in {THIS_PLACE}"
        onclose={() => (staleCopy = null)}
        onsubmit={() => void confirmStaleCopyDiscard()}
    >
        {#snippet body()}
            <div data-testid="invite-unsent-changes" class="space-y-3">
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    {THIS_PLACE_START} still holds a copy of <span
                        class="font-medium text-neutral-900 dark:text-neutral-200"
                        >{staleCopy!.graphName}</span
                    >
                    with changes to {documents} that the server never received. Accepting
                    the invite replaces the copy with the server's version, and those
                    changes are lost.
                </p>
                <p class="text-sm text-neutral-600 dark:text-neutral-400">
                    Download them first to keep them. Cancel keeps everything
                    and leaves the invite waiting.
                </p>
                {#if staleCopy!.grew}
                    <p
                        role="status"
                        data-testid="invite-unsent-grew"
                        class="text-sm text-neutral-600 dark:text-neutral-400"
                    >
                        More changes arrived since this opened - the count is
                        current.
                    </p>
                {/if}
                {#if staleCopy!.downloaded}
                    <p
                        role="status"
                        class="text-sm text-neutral-600 dark:text-neutral-400"
                    >
                        Downloaded as “{staleCopy!.graphName} unsent changes.md”.
                    </p>
                {/if}
            </div>
        {/snippet}
        {#snippet footer()}
            <button
                type="button"
                onclick={() => (staleCopy = null)}
                data-testid="invite-unsent-cancel"
                class="gk-button"
                >Cancel</button
            >
            <button
                type="button"
                onclick={downloadStaleCopy}
                data-testid="invite-unsent-download"
                class="gk-button"
                >Download unsent changes</button
            >
            <button
                type="submit"
                data-testid="invite-unsent-discard"
                class="gk-button gk-button--danger"
                >Discard changes to {documents} and accept</button
            >
        {/snippet}
    </Modal>
{/if}

<!-- Last in the document so it stacks above the import and create dialogs that ask for it. -->
{#if unlockThen && unlockOrigin}
    {#if unlockWith === "passcode"}
        <DevicePasscodeDialog
            mode="unlock"
            ondone={() => passcodeChanged(devicePasscode.state())}
            onclose={cancelUnlock}
            onforgotten={afterPasscodeForgotten}
        />
    {:else}
        <UnlockDialog
            serverOrigin={unlockOrigin}
            onunlocked={runUnlockThen}
            onclose={cancelUnlock}
        />
    {/if}
{:else if passcodePrompt}
    {@const prompt = passcodePrompt}
    <DevicePasscodeDialog
        mode={prompt.mode}
        intro={prompt.intro}
        dismissLabel={prompt.dismissLabel}
        ondone={() => {
            if (prompt.mode === "unlock") {
                passcodeChanged(devicePasscode.state());
                return;
            }
            passcodePrompt = null;
            prompt.then?.();
        }}
        onclose={() => (passcodePrompt = null)}
        onforgotten={() => {
            passcodePrompt = null;
            afterPasscodeForgotten();
        }}
    />
{/if}
