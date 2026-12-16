<script lang="ts" module>
    import { THIS_PLACE_START } from "#lib/native/place.js";
    import type { ServerGraphScope } from "#lib/storage/graph-registry.js";
    import type { SyncApi } from "#lib/sync/sync-api.js";

    /**
     * One Sync Server a synced import can go to (ADR 0111): every server the device holds is
     * offered, and one that cannot take a new graph now says why.
     */
    export interface ImportSyncTarget {
        /** The server's origin: names it, and is what the dialog's callbacks are told. */
        origin: string;
        /** What the run needs of the server; null while the account there is not confirmed. */
        deps: {
            api: SyncApi;
            serverBaseUrl: string;
            serverScope: ServerGraphScope;
        } | null;
        /** Why a graph cannot be imported onto this server now, or null when it can. */
        unavailableReason: string | null;
        /** The account's per-asset allowance there, when known. Drives the pre-flight. */
        assetLimits: { assetBytes: number; assetChunks: number } | null;
    }
</script>

<script lang="ts">
    /**
     * The Import wizard (plan: 2026-07-16 Import New Graph Creation.md): pick a source
     * folder, confirm the detected format and a name, choose a destination backend, run.
     * Conversion is fully in-memory before the first write; the destination folder must
     * be empty (never-in-place). Under the ?fs=opfs dev gate the folder destination
     * materialises into OPFS instead of the un-automatable FSA picker.
     *
     * The dialog does NOT run the import - it starts an [[Activity]] and closes (ADR 0035).
     * Everything it does before that point needs to be here: the destination picker needs
     * the click's user gesture, and the empty-folder check must fail while there is still
     * a dialog to show the message in. After that the [[Activity Toast]] owns the run.
     */
    import { onMount, tick } from "svelte";
    import { ActivityConflictError, isRunning } from "#lib/activity/store.js";
    import { isNativeApp } from "#lib/native/bridge.js";
    import { releaseFolder } from "#lib/storage/release-folder.js";
    import { canPickFolder, type FolderHandle, isPickerCancel, pickFolder } from "#lib/storage/index.js";
    import type { GraphRegistry } from "#lib/storage/graph-registry.js";
    import { getOpfsRoot } from "#lib/storage/fs/web-fs-adapter.js";
    import { describeSyncFailure } from "#lib/sync/sync-error-copy.js";
    import { syncServerName } from "#lib/sync/sync-connection.js";
    import { PUBLIC_DOCS_URL } from "@appsoftwareltd/etherpk-shared";
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";
    import {
        ProtectionPassphraseError,
        unlockProtectionRecord,
        type ProtectionRecord,
    } from "#lib/crypto/index.js";

    import { describeOversize, oversizeAssets } from "../asset-preflight";
    import { importDestinations } from "../import-destinations";
    import { FOLDER_UNAVAILABLE_REASON } from "#lib/workspace/graph-choice-panels.js";
    import { startImport } from "../import-activity";
    import {
        directoryHasEntries,
        prepareSource,
        type PreparedSource,
        type ServerImportResult,
    } from "../run-import";
    import { sourceFilesOf } from "../directory-handle-source";
    import { describeChosenFolderFailure } from "#lib/workspace/folder-open-copy.js";
    import { describeSource } from "../source";
    import { prepareZipSource } from "../zip-source";
    import { encryptedNotePaths } from "../asnotes-layout";
    import { protectionToUnlock } from "../source-protection";
    import type { ImportFormat } from "../types";

    let {
        registry,
        syncTargets,
        defaultSyncOrigin = null,
        syncUnavailableReason = "Connect this device to a sync server first.",
        syncSetup = [],
        getWrapKey,
        ensureVaultReady,
        opfsDestination = false,
        sourceFolder = null,
        sourceFormat = null,
        onclose,
        onimported,
        onsettled,
    }: {
        registry: GraphRegistry;
        /** Every Sync Server the device holds; empty when it holds none. */
        syncTargets: ImportSyncTarget[];
        /** The server offered first, when it can take the graph. */
        defaultSyncOrigin?: string | null;
        /** Why no server can take the graph, shown beside the synced choice and if a run is attempted. */
        syncUnavailableReason?: string;
        /**
         * The ways to a synced destination when none can be used, the first one first: buttons for
         * the dialog to show with its reasons when there is nowhere to import to. Each is a link
         * to another page, or an action the page runs once the dialog has closed.
         */
        syncSetup?: { label: string; href: string | null; run: () => void }[];
        /** The vault key for the account on `origin`, asking for it when it is locked. */
        getWrapKey: (origin: string) => Promise<Uint8Array>;
        /** Settles the account's encryption keys on `origin` before a synced run creates anything. */
        ensureVaultReady?: (origin: string) => Promise<void>;
        /** Dev/e2e gate (?fs=opfs): materialise into an OPFS folder instead of the FSA picker. */
        opfsDestination?: boolean;
        /**
         * A folder the person has already chosen, on the Dashboard, as what to import: the
         * dialog opens with it read, as if it had been picked here. The import copies from it and
         * never writes to it.
         */
        sourceFolder?: FolderHandle | null;
        /**
         * What `sourceFolder` was read as when it was chosen. The walk here leaves out the
         * directories another tool marks its folder with (`.obsidian`), so it cannot tell by itself.
         */
        sourceFormat?: ImportFormat | null;
        onclose: () => void;
        /** "Open" on the finished toast, or the fresh-account key ritual. Never fires on its own. */
        onimported: (result: { graphId: string } | ServerImportResult) => void;
        /**
         * Runs the instant the import succeeds: caches the device key, starts the code ritual.
         * `origin` is the server a synced import went to, null for a folder.
         */
        onsettled?: (result: { graphId: string } | ServerImportResult, origin: string | null) => void;
    } = $props();

    /** The servers that can take a new graph now. */
    const usableTargets = $derived(
        syncTargets.filter((target) => target.deps !== null && target.unavailableReason === null),
    );
    /** The server the person picked, once they pick one. */
    let pickedOrigin = $state<string | null>(null);
    /** The server a synced run goes to: the one picked, else the default, else the first that can. */
    const syncTarget = $derived(
        usableTargets.find((target) => target.origin === pickedOrigin) ??
            usableTargets.find((target) => target.origin === defaultSyncOrigin) ??
            usableTargets[0] ??
            null,
    );
    /** Why the synced choice is unavailable: the one server's own reason, else the page's. */
    const syncBlockedReason = $derived(
        syncTargets.length === 1 && syncTargets[0].unavailableReason
            ? syncTargets[0].unavailableReason
            : syncUnavailableReason,
    );
    const assetLimits = $derived(syncTarget?.assetLimits ?? null);

    const FORMAT_LABELS: Array<[ImportFormat, string]> = [
        ["logseq", "Logseq"],
        ["obsidian", "Obsidian"],
        ["etherpk", "EtherPK"],
        ["markdown", "Plain markdown"],
        // AS Notes is always listed last.
        ["asnotes", "AS Notes"],
    ];

    const folderAvailable = $derived(canPickFolder() || opfsDestination);
    /**
     * Which destinations can be used, read before a file is asked for. It follows the account
     * checks, so a dialog opened while one is still out moves on by itself when it answers.
     */
    const destinations = $derived(
        importDestinations({
            folderAvailable,
            syncedAvailable: syncTarget !== null,
            syncedBlockedReason: syncBlockedReason,
        }),
    );

    const SETUP_PRIMARY = "gk-button gk-button--primary";
    const SETUP_SECONDARY = "gk-button";

    let open = $state(true);
    let prepared = $state.raw<PreparedSource | null>(null);
    let format = $state<ImportFormat>("markdown");
    let name = $state("");
    let destination = $state<"folder" | "synced">("folder");
    /** Only ever true across the pre-flight awaits (the picker, the empty check). */
    let busy = $state(false);
    let error = $state<string | null>(null);
    /** The error is about the name, so the name field is where it is shown and focused. */
    let nameInvalid = $state(false);
    let sourceInput: HTMLInputElement | undefined = $state();
    let zipInput: HTMLInputElement | undefined = $state();
    let zipButton: HTMLButtonElement | undefined = $state();
    let nameInput: HTMLInputElement | undefined = $state();
    let runButton: HTMLButtonElement | undefined = $state();

    /**
     * The protection record a copy of a graph carries (ADR 0093), when it has files for its
     * protected documents to embed. A synced import gives every file a new reference, and the
     * ones sealed inside a protected document can only be updated with the key its passphrase
     * unwraps, so the passphrase is asked for here.
     */
    let sourceProtection = $state.raw<ProtectionRecord | null>(null);
    let protectionPassphrase = $state("");
    let passphraseInvalid = $state(false);
    let checkingPassphrase = $state(false);
    let passphraseInput: HTMLInputElement | undefined = $state();
    /** A folder import keeps every file's name, so only a synced one needs the passphrase. */
    const offerPassphrase = $derived(
        destination === "synced" && format === "etherpk" && sourceProtection !== null,
    );

    /**
     * Put focus where the dialog now wants it, once the change that moved it has rendered: the
     * control that had focus may have gone (the source buttons, once a source is picked) or been
     * disabled while busy, and either leaves focus behind the dialog.
     */
    async function focusAfterRender(target: () => HTMLElement | undefined): Promise<void> {
        await tick();
        target()?.focus();
    }

    /**
     * AS Notes encrypted notes are never imported (ADR 0115): the passphrase lives in VS Code, not
     * in the folder. The person is told how many before the run, not only in the report after it.
     */
    const encryptedNotes = $derived(
        format === "asnotes" && prepared ? encryptedNotePaths(prepared.files).length : 0,
    );

    /**
     * Files this account cannot store, known before anything uploads. Only meaningful for the
     * synced destination: a local folder has no allowance to exceed.
     */
    const oversize = $derived(
        destination === "synced" && prepared && assetLimits
            ? oversizeAssets(prepared.files, assetLimits)
            : [],
    );

    function close() {
        open = false;
        onclose();
    }

    /** Read a folder handed over by the Dashboard, as the source picker would have. */
    async function readSourceFolder(folder: FolderHandle) {
        busy = true;
        error = null;
        try {
            const { files, unreadable } = await sourceFilesOf(folder);
            if (files.length === 0 && unreadable.length > 0) error = "None of that folder’s files could be read. Close any program using the files, then choose the folder again.";
            else if (files.length === 0) error = "That folder holds no files.";
            else accept({ ...describeSource(files, folder.name), unreadable, ...(sourceFormat ? { format: sourceFormat } : {}) });
        } catch (e) {
            console.error("[import] the source folder could not be read", e);
            error = describeChosenFolderFailure(e);
        } finally {
            busy = false;
        }
    }
    onMount(() => {
        if (sourceFolder) void readSourceFolder(sourceFolder);
    });

    /**
     * Choose folder. In a browser the folder input needs no permission to write, which an import's
     * source never asks for. An installed app has the shell's folder dialog, and a WebView has nothing else.
     */
    function chooseSourceFolder() {
        if (isNativeApp()) void pickSourceFolder();
        else sourceInput?.click();
    }

    async function pickSourceFolder() {
        try {
            const folder = await pickFolder();
            await readSourceFolder(folder);
            // Read whole, and not a folder the app keeps.
            await releaseFolder(folder);
        } catch (e) {
            // Closing the picker is a choice, and nothing is said.
            if (!isPickerCancel(e)) error = `Could not read that folder: ${(e as Error).message}`;
        }
    }

    function onSourcePicked() {
        const files = sourceInput?.files;
        const next = files ? prepareSource(files) : null;
        if (!next) {
            error = "That folder holds no files.";
            return;
        }
        accept(next);
    }

    /**
     * A zip - an [[Export]], or any zipped folder (ADR 0092). Read through its central directory,
     * so a large one costs one read of its tail here; a deflated entry is inflated now, one at a
     * time, and a stored one stays a slice of the picked file until a converter reads it.
     */
    async function onZipPicked() {
        const file = zipInput?.files?.[0];
        if (!file) return;
        busy = true;
        error = null;
        try {
            const next = await prepareZipSource(file);
            if (!next) {
                error = "That zip holds no files.";
                return;
            }
            accept(next);
        } catch (e) {
            error = `Could not read that zip: ${(e as Error).message}`;
        } finally {
            busy = false;
            // Busy disabled the button that had focus; a refused zip goes back to it.
            if (!prepared) void focusAfterRender(() => zipButton);
        }
    }

    /** The first few paths, and how many more, for a line that stays short. */
    function unreadableList(paths: readonly string[]): string {
        const shown = paths.slice(0, 3).join(", ");
        return paths.length > 3 ? `${shown} and ${paths.length - 3} more` : shown;
    }

    function accept(next: PreparedSource) {
        error = null;
        prepared = next;
        format = next.format;
        sourceProtection = null;
        void readSourceProtection(next);
        if (!name.trim()) name = next.folderName;
        // The one that can be used when only one can; the folder when both can.
        destination = destinations.initial ?? destination;
        // The source buttons are gone; the name is the next thing to check.
        void focusAfterRender(() => nameInput);
    }

    /**
     * The source's protection record, when its protected documents could embed any of its files.
     * A record this build cannot read offers nothing: the converter reports it, and no passphrase
     * would open it.
     */
    async function readSourceProtection(source: PreparedSource) {
        const record = await protectionToUnlock(source.files);
        // Another source may have been picked while this one was read.
        if (record && prepared === source) sourceProtection = record;
    }

    /** The destination directory: the FSA picker, or a fresh OPFS dir under the dev gate. */
    async function pickDestination(): Promise<FolderHandle | null> {
        if (opfsDestination) {
            const root = await getOpfsRoot();
            return root.getDirectoryHandle(
                `graph-import-${crypto.randomUUID()}`,
                { create: true },
            );
        }
        try {
            return await pickFolder();
        } catch (err) {
            // Closing the picker is a choice, and nothing is said. A picker that failed is
            // reported by `runImport`, which keeps the dialog and everything typed into it.
            if (isPickerCancel(err)) return null;
            throw err;
        }
    }

    /**
     * Pre-flight, then hand off. Everything that can still fail *usefully in a dialog*
     * happens here; from `startImport` on, the toast is the surface and this closes.
     */
    async function runImport() {
        if (!prepared || busy) return;
        const trimmed = name.trim();
        if (!trimmed) {
            error = "Give the graph a name.";
            nameInvalid = true;
            void focusAfterRender(() => nameInput);
            return;
        }
        nameInvalid = false;
        passphraseInvalid = false;
        // At most one import at a time (per tab): two large ones double a memory footprint
        // that is already the likeliest thing to fall over on a real graph.
        if (isRunning("import")) {
            error =
                "An import is already running. Wait for it to finish, or cancel it first.";
            return;
        }
        busy = true;
        error = null;
        try {
            const reportDate = new Date().toISOString().slice(0, 10);
            const common = {
                files: prepared.files,
                format,
                name: trimmed,
                reportDate,
                onOpen: onimported,
            };

            if (destination === "folder") {
                // The picker needs the click's own user gesture, so it cannot move into the
                // Activity - by the time that runs the gesture is spent.
                const handle = await pickDestination();
                if (!handle) return;
                if (await directoryHasEntries(handle)) {
                    error =
                        "That folder is not empty. Import creates a new graph - choose or create an empty folder.";
                    return;
                }
                void startImport({
                    ...common,
                    onSettled: (result) => onsettled?.(result, null),
                    destination: { kind: "filesystem", handle, registry },
                });
            } else {
                // Fixed here: the run finishes on this server whatever the page shows afterwards.
                const target = syncTarget;
                if (!target?.deps) {
                    error = syncBlockedReason;
                    return;
                }
                const { deps, origin } = target;
                // Unwrapped here, in front of the person, so a mistyped passphrase is refused at
                // the field rather than found in the report of a finished import.
                let protectionKey: Uint8Array | null = null;
                if (offerPassphrase && sourceProtection && protectionPassphrase !== "") {
                    checkingPassphrase = true;
                    try {
                        protectionKey = await unlockProtectionRecord(sourceProtection, protectionPassphrase);
                    } catch (e) {
                        if (!(e instanceof ProtectionPassphraseError)) throw e;
                        error =
                            "That passphrase does not open this graph’s protected documents. Check it, or clear the field to import them without their images.";
                        passphraseInvalid = true;
                        void focusAfterRender(() => passphraseInput);
                        return;
                    } finally {
                        checkingPassphrase = false;
                    }
                }
                // Ask for the keys here, in front of the user, rather than failing a long
                // background run - or creating a graph server-side it can never key.
                try {
                    await ensureVaultReady?.(origin);
                } catch (e) {
                    // The run that would have overwritten the key will not start.
                    protectionKey?.fill(0);
                    throw e;
                }
                void startImport({
                    ...common,
                    onSettled: (result) => onsettled?.(result, origin),
                    destination: {
                        kind: "server",
                        deps: {
                            api: deps.api,
                            registry,
                            serverBaseUrl: deps.serverBaseUrl,
                            serverScope: deps.serverScope,
                            getWrapKey: () => getWrapKey(origin),
                            protectionKey,
                        },
                    },
                });
            }
            open = false;
            onclose();
        } catch (e) {
            // Only a conflict or a pre-flight throw lands here; the run's own failures are
            // reported by its toast, since by then this dialog is gone.
            error =
                e instanceof ActivityConflictError
                    ? e.message
                    : describeSyncFailure(e, "start the import");
        } finally {
            busy = false;
            // A refusal is announced by its alert; focus goes back to Import, which busy had
            // disabled, so a keyboard user is still in the dialog to try again. A wrong
            // passphrase has already sent it to the field.
            if (error && !passphraseInvalid) void focusAfterRender(() => runButton);
        }
    }
</script>

<Modal
    {open}
    title="Import a graph"
    {busy}
    busyReason={checkingPassphrase ? "Checking the passphrase…" : "Starting…"}
    onclose={close}
    onsubmit={runImport}
>
    {#snippet body()}
        {#if !prepared && destinations.none}
            <!-- Nowhere to put the graph: said before a file is asked for, with what each
                 destination needs and the way to the one this browser can have. -->
            <div data-testid="import-no-destination" class="space-y-3">
                <h3 class="text-sm font-semibold text-neutral-950 dark:text-white">
                    {THIS_PLACE_START} has nowhere to put an imported graph yet
                </h3>
                <p class="text-sm text-neutral-600 dark:text-neutral-300">
                    An import creates a new graph, as a synced graph or in a local folder.
                </p>
                <ul class="list-disc space-y-1.5 pl-5 text-sm text-neutral-700 dark:text-neutral-200">
                    <li>{destinations.none.synced}</li>
                    <li>{destinations.none.folder}</li>
                </ul>
                {#if syncSetup.length > 0}
                    <div class="flex flex-wrap gap-2">
                        {#each syncSetup as setup, index (setup.label)}
                            {@const style = index === 0 ? SETUP_PRIMARY : SETUP_SECONDARY}
                            {#if setup.href}
                                <a
                                    href={setup.href}
                                    data-testid="import-sync-setup"
                                    data-autofocus={index === 0 ? "" : undefined}
                                    data-sveltekit-reload
                                    class={style}>{setup.label}</a
                                >
                            {:else}
                                <button
                                    type="button"
                                    data-testid="import-sync-setup"
                                    data-autofocus={index === 0 ? "" : undefined}
                                    onclick={() => {
                                        close();
                                        setup.run();
                                    }}
                                    class={style}>{setup.label}</button
                                >
                            {/if}
                        {/each}
                    </div>
                {/if}
            </div>
        {:else if !prepared}
            <p class="text-sm text-neutral-600 dark:text-neutral-300">
                Bring an existing EtherPK graph, Logseq graph, Obsidian vault
                export or AS Notes workspace in as a new knowledge graph, from a
                folder or from a zip of one. The source is only read - your
                original stays untouched.
                <a
                    href="{PUBLIC_DOCS_URL}/importing-a-knowledge-base"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="import-guide"
                    class="gk-link">Importing an existing knowledge base</a
                >
            </p>
            {#if destinations.notice}
                <p
                    data-testid="import-destination-notice"
                    class="text-sm text-neutral-700 dark:text-neutral-200"
                >
                    {destinations.notice}
                </p>
            {/if}
            <input
                bind:this={sourceInput}
                data-testid="import-source-input"
                type="file"
                webkitdirectory
                multiple
                class="hidden"
                onchange={onSourcePicked}
            />
            <input
                bind:this={zipInput}
                data-testid="import-zip-input"
                type="file"
                accept=".zip,application/zip"
                class="hidden"
                onchange={onZipPicked}
            />
            <div class="flex flex-wrap gap-2">
                <button
                    type="button"
                    data-testid="import-choose-source"
                    data-autofocus
                    disabled={busy}
                    onclick={chooseSourceFolder}
                    class="gk-button"
                    >Choose folder…</button
                >
                <button
                    bind:this={zipButton}
                    type="button"
                    data-testid="import-choose-zip"
                    disabled={busy}
                    onclick={() => zipInput?.click()}
                    class="gk-button"
                    >Choose a zip…</button
                >
            </div>
        {:else}
            <p
                class="text-sm text-neutral-600 dark:text-neutral-300"
                data-testid="import-summary"
            >
                <span class="font-medium"
                    >{prepared.folderName || "Selected folder"}</span
                >: {prepared.markdownCount} markdown {prepared.markdownCount ===
                1
                    ? "file"
                    : "files"}, {prepared.otherCount} other.
            </p>
            {#if prepared.unreadable?.length}
                <p
                    class="text-sm text-neutral-600 dark:text-neutral-300"
                    data-testid="import-unreadable"
                >
                    {prepared.unreadable.length === 1
                        ? "1 file could not be read and will not be imported"
                        : `${prepared.unreadable.length} files could not be read and will not be imported`}:
                    {unreadableList(prepared.unreadable)}. Close any program using
                    {prepared.unreadable.length === 1 ? "the file" : "the files"}, then
                    choose the folder again.
                </p>
            {/if}
            <div>
                <label
                    for="import-format"
                    class="gk-label mb-1.5 block"
                    >Source format (detected)</label
                >
                <select
                    id="import-format"
                    data-testid="import-format"
                    disabled={busy}
                    aria-describedby={encryptedNotes > 0 ? "import-encrypted-notes" : undefined}
                    bind:value={format}
                    class="gk-select w-full"
                >
                    {#each FORMAT_LABELS as [value, label] (value)}
                        <option {value}>{label}</option>
                    {/each}
                </select>
                {#if encryptedNotes > 0}
                    <p
                        id="import-encrypted-notes"
                        data-testid="import-encrypted-notes"
                        class="mt-1.5 text-sm text-neutral-600 dark:text-neutral-300"
                    >
                        {encryptedNotes === 1
                            ? "1 encrypted note"
                            : `${encryptedNotes} encrypted notes`} (<code>.enc.md</code>)
                        will not be imported, because EtherPK cannot open AS Notes
                        encryption. They stay in the source folder, and the Import
                        Report lists each one.
                    </p>
                {/if}
            </div>
            <div>
                <label
                    for="import-name"
                    class="gk-label mb-1.5 block"
                    >Graph name</label
                >
                <input
                    bind:this={nameInput}
                    id="import-name"
                    data-testid="import-name"
                    bind:value={name}
                    oninput={() => (nameInvalid = false)}
                    aria-invalid={nameInvalid}
                    aria-describedby={nameInvalid ? "import-error" : undefined}
                    disabled={busy}
                    autocomplete="off"
                    class="gk-input"
                />
            </div>
            <fieldset>
                <legend
                    class="mb-1.5 block text-sm font-medium text-neutral-500 dark:text-neutral-400"
                    >Where to store the new graph</legend
                >
                <div class="space-y-2">
                    <label
                        class="flex items-start gap-2 text-sm text-neutral-700 dark:text-neutral-200"
                    >
                        <input
                            type="radio"
                            bind:group={destination}
                            value="folder"
                            disabled={busy || !folderAvailable}
                            data-testid="import-dest-folder"
                            class="mt-0.5"
                        />
                        <!-- An unavailable choice recedes by colour, never opacity; its reason keeps full
                             contrast, as the synced choice below does. -->
                        <span
                            ><span class="font-medium {folderAvailable ? '' : 'text-neutral-500 dark:text-neutral-400'}">Local folder</span> -
                            plain markdown files in a new, empty folder you
                            choose.{#if !folderAvailable}
                                <span data-testid="import-dest-folder-reason" class="block text-neutral-600 dark:text-neutral-300">{FOLDER_UNAVAILABLE_REASON}</span>{/if}</span
                        >
                    </label>
                    <label
                        class="flex items-start gap-2 text-sm text-neutral-700 dark:text-neutral-200"
                    >
                        <input
                            type="radio"
                            bind:group={destination}
                            value="synced"
                            disabled={busy || !syncTarget}
                            data-testid="import-dest-synced"
                            aria-describedby={syncTarget ? undefined : "import-dest-synced-reason"}
                            class="mt-0.5"
                        />
                        <span
                            ><span class="font-medium {syncTarget ? '' : 'text-neutral-500 dark:text-neutral-400'}"
                                >Synced graph</span
                            > - end-to-end encrypted on {syncTargets.length > 1
                                ? "the Sync Server you choose"
                                : syncTarget
                                  ? syncServerName(syncTarget.origin)
                                  : "your sync server"},
                            available on all your devices.{#if !syncTarget}
                                <!-- Full contrast: the reason is what the reader needs from this line. -->
                                <span id="import-dest-synced-reason" data-testid="import-dest-synced-reason" class="block text-neutral-600 dark:text-neutral-300">{syncBlockedReason}</span>{/if}</span
                        >
                    </label>
                    {#if destination === "synced" && syncTarget && syncTargets.length > 1}
                        <!-- More than one server: the graph lives on the one chosen here, for good. A
                             server that cannot take it says why in its option. -->
                        <div class="pl-6">
                            <label
                                for="import-sync-server"
                                class="gk-label mb-1.5 block"
                                >Sync Server</label
                            >
                            <select
                                id="import-sync-server"
                                data-testid="import-sync-server"
                                disabled={busy}
                                value={syncTarget.origin}
                                onchange={(event) => (pickedOrigin = event.currentTarget.value)}
                                class="gk-select w-full"
                            >
                                {#each syncTargets as target (target.origin)}
                                    {@const reason = target.deps ? target.unavailableReason : (target.unavailableReason ?? "Not signed in")}
                                    <option value={target.origin} disabled={reason !== null}
                                        >{syncServerName(target.origin)}{reason ? ` - ${reason}` : ""}</option
                                    >
                                {/each}
                            </select>
                        </div>
                    {/if}
                </div>
            </fieldset>
            {#if offerPassphrase}
                <div data-testid="import-protection">
                    <label
                        for="import-protection-passphrase"
                        class="gk-label mb-1.5 block"
                        >Protection passphrase (optional)</label
                    >
                    <p id="import-protection-help" class="mb-1.5 text-sm text-neutral-600 dark:text-neutral-300">
                        This graph has protected documents. Enter its passphrase to bring
                        the images and files inside them across too. Without it the
                        documents still arrive, but images inside them will not display.
                    </p>
                    <input
                        bind:this={passphraseInput}
                        id="import-protection-passphrase"
                        data-testid="import-protection-passphrase"
                        type="password"
                        bind:value={protectionPassphrase}
                        oninput={() => (passphraseInvalid = false)}
                        aria-invalid={passphraseInvalid}
                        aria-describedby={passphraseInvalid
                            ? "import-protection-help import-error"
                            : "import-protection-help"}
                        disabled={busy}
                        autocomplete="current-password"
                        class="gk-input"
                    />
                </div>
            {/if}
            <p class="text-sm text-neutral-500 dark:text-neutral-400">
                Anything that can't convert losslessly is listed on an Import
                Report page inside the new graph - nothing is silently dropped.
            </p>
        {/if}
        {#if oversize.length > 0}
            <p
                data-testid="import-oversize-warning"
                class="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/30 dark:text-amber-200"
            >
                {oversize.length === 1
                    ? "1 file is"
                    : `${oversize.length} files are`} larger than your plan allows
                and cannot be uploaded: {oversize
                    .slice(0, 3)
                    .map(describeOversize)
                    .join(", ")}{oversize.length > 3
                    ? `, and ${oversize.length - 3} more`
                    : ""}. Importing continues without {oversize.length === 1
                    ? "it"
                    : "them"} - the import report lists {oversize.length === 1
                    ? "it"
                    : "them"} in the new graph.
            </p>
        {/if}
        {#if error}<p id="import-error" role="alert" class="text-sm text-red-600" data-testid="import-error">
                {error}
            </p>{/if}
    {/snippet}

    {#snippet footer()}
        <button
            type="button"
            onclick={close}
            disabled={busy}
            class="gk-button"
            >{destinations.none && !prepared ? "Close" : "Cancel"}</button
        >
        {#if prepared}
            <button
                bind:this={runButton}
                type="submit"
                disabled={busy ||
                    (destination === "synced" && !syncTarget) ||
                    (destination === "folder" && !folderAvailable)}
                data-testid="import-run"
                class="gk-button gk-button--primary"
                >{busy ? "Starting…" : "Import"}</button
            >
        {/if}
    {/snippet}
</Modal>
