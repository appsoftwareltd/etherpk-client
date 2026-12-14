<script lang="ts">
    /**
     * The in-app asset upload dialog: a drop zone, a "Browse files" button, and the clipboard.
     * Opened by the `asset.upload` Command (slash menu / mobile bar) via the {@link assetPicker}
     * rune store; hosted once in the app shell. On file selection it saves each file
     * through the active asset store and inserts the markdown reference at the caret
     * position captured when the dialog opened. The other upload routes - drag-and-drop and
     * paste straight onto the editor - bypass this dialog entirely.
     *
     * Two clipboard routes, because touch devices have no Ctrl+V:
     * - a `paste` event while the dialog is open (the same files-win-without-text rule as the
     *   editor, see `clipboard-assets.ts`), which can carry any copied file;
     * - a **Paste from clipboard** button over the Async Clipboard API, which browsers limit
     *   to images and text. Hidden when the API is absent; a refusal is worded in place.
     *
     * Built on the shared Dialog shell, so it inherits the focus contract and Escape rather
     * than reimplementing them; it used to be its own modal.
     *
     * While files upload the dialog shows a line for each with its percentage: below `lg` the
     * [[Activity Toast]] rail sits under the dialog's backdrop, so a bare "Uploading…" was all a
     * phone showed. The dialog can be closed meanwhile: the upload is an Activity and goes on, and
     * its toast, no longer covered, takes over.
     *
     * The **Optimise images (images only)** box at the bottom is the one place [[Image
     * Optimisation]] (ADR 0080) can be switched off, and only for the upload it is unticked for:
     * it comes back ticked every time the dialog opens. Paste and drop straight onto the editor
     * have no surface to ask on and always optimise. Files upload as soon as they are chosen, so
     * the box says it touches images only rather than appearing once an image is chosen.
     */
    import { pageReadsClipboard } from "#lib/native/clipboard.js";
    import Dialog from "@appsoftwareltd/etherpk-shared/dialog";
    import { tryGetActiveAssetStore } from "#lib/document/index.js";
    import {
        type AssetPickerState,
        closeAssetPicker,
        getAssetPickerState,
        resolveAssetPickerTarget,
        subscribeAssetPicker,
    } from "#lib/document/view/asset-picker.js";
    import {
        ClipboardAccessRefused,
        clipboardAssetFiles,
        nameClipboardFile,
        readClipboardImages,
    } from "#lib/document/view/clipboard-assets.js";
    import { startAssetUpload } from "#lib/document/view/upload-activity.js";
    import { startLibraryUpload } from "#lib/library/library-upload.js";
    import { isProtectedDocumentFacet } from "#lib/document/view/augmentations/protected-document.js";
    import { assetsNote } from "#lib/document/protection/file-notes.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";

    let picker = $state<AssetPickerState>(getAssetPickerState());
    /** The files of the last drop on the Library that this dialog took, so no drop is added twice. */
    let takenDrop: readonly File[] | undefined;
    let optimizeImages = $state(true);
    /** Each chosen file's line while the upload runs: its name and its bytes stored so far. */
    let progress = $state<{ name: string; done: number; total: number }[]>([]);
    /**
     * Counts the dialog's closes. An upload started before the last close carries on as an
     * Activity, and its outcome is its toast's to say: it neither closes nor writes into the
     * dialog opened since.
     */
    let closes = 0;
    $effect(() =>
        subscribeAssetPicker((s) => {
            // Ticked afresh on every open: the opt-out is for one upload, never remembered. A
            // failed upload keeps the dialog open, and the tick, for the retry. Reset on CLOSE
            // rather than on an open transition: the listener fires synchronously inside this
            // effect, and reading `picker` here to detect the transition would make the effect
            // depend on the state it writes - a re-run loop whenever the dialog is open at mount.
            if (!s.open) {
                optimizeImages = true;
                // Closed while uploading: the upload goes on, reported by its toast.
                closes += 1;
                uploading = false;
                progress = [];
            }
            picker = s;
            // Files dropped on the Library come with the request to open: they are added at once,
            // as files dropped on this dialog are, with Optimise images as it is on every open.
            // Once for each drop, and after this listener returns: it runs inside the effect, which
            // must not come to depend on what an upload reads.
            const dropped = s.open ? s.library?.files : undefined;
            if (dropped && dropped !== takenDrop) {
                takenDrop = dropped;
                queueMicrotask(() => void handleFiles(dropped));
            }
        }),
    );

    // Opened from a Protected Document, the dialog says before a file is chosen that the file
    // is not protected with it (ADR 0224): the padlock in front of the person covers the text
    // alone. Read from the editor the dialog was opened over, which is what the file lands in.
    const protectedNote = $derived(
        picker.open && picker.view?.state.facet(isProtectedDocumentFacet)()
            ? assetsNote(workspaceService("backend") ?? null)
            : null,
    );

    let uploading = $state(false);
    let dragOver = $state(false);
    let fileInput = $state<HTMLInputElement>();
    let error = $state("");

    // The Async Clipboard API is what the Paste button needs; without it the button is
    // noise (Firefox exposes `read` only behind a flag), so it is hidden rather than dead.
    const canReadClipboard =
        pageReadsClipboard() &&
        typeof navigator !== "undefined" &&
        typeof navigator.clipboard?.read === "function";

    /** Add `files` to the graph for the Library, which is told what was stored. The dialog stays open on a failure, with why. */
    async function addToLibrary(library: NonNullable<AssetPickerState["library"]>, store: ReturnType<typeof tryGetActiveAssetStore>, files: readonly File[]) {
        if (!store) {
            error = "This graph cannot take files just now.";
            return;
        }
        const run = begin(files);
        try {
            const { activity, saved } = await startLibraryUpload(store, files, { optimizeImages, onFileBytes: track(run) });
            // What was stored is in the graph whatever happened to the rest: the Library lists it.
            library.uploaded(saved);
            if (run !== closes) return;
            if (activity.state === "failed") error = activity.detail ?? "Upload failed.";
            else closeAssetPicker();
        } finally {
            finish(run);
        }
    }

    /** Start showing an upload of `files`, a line each. Returns the dialog's close count it belongs to. */
    function begin(files: readonly File[]): number {
        uploading = true;
        error = "";
        progress = files.map((file) => ({ name: file.name, done: 0, total: file.size }));
        return closes;
    }

    /** Each file's progress, kept while the dialog that started the upload is still open. */
    function track(run: number) {
        return (index: number, done: number, total: number) => {
            if (run === closes && progress[index]) progress[index] = { ...progress[index], done, total };
        };
    }

    function finish(run: number) {
        if (run !== closes) return;
        uploading = false;
        progress = [];
        // Reset the input so re-picking the same file after a failure fires change again.
        if (fileInput) fileInput.value = "";
    }

    /** A file's line: how much of it is stored, as a whole percentage. */
    function percent({ done, total }: { done: number; total: number }): number {
        return total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 100;
    }

    /** How files chosen for a document are uploaded: the protection note was said above the drop zone already, and a place of the caller's own takes each file where it has one. */
    function uploadOptions(run: number) {
        return { optimizeImages, notedAlready: protectedNote !== null, onFileBytes: track(run), ...(picker.place ? { place: picker.place } : {}) };
    }

    async function handleFiles(files: readonly File[] | null) {
        if (uploading) return;
        // Resolved now, not when the dialog opened: a promoting [[Draft]] may have remounted
        // its editor in between, and the view pinned then no longer exists.
        const target = resolveAssetPickerTarget();
        const store = tryGetActiveAssetStore();
        if (!files || files.length === 0) {
            // The user cancelled the OS picker: nothing was asked for, nothing to report.
            closeAssetPicker();
            return;
        }
        // Opened from the Library: the files are added to the graph and written into no document.
        if (picker.library) {
            await addToLibrary(picker.library, store, files);
            return;
        }
        if (!target || !store) {
            // Not a cancellation. Closing silently here read as success while nothing was
            // uploaded, which is the failure the comment below already guards against.
            error =
                "No open document to attach this to. Open a document, then upload.";
            return;
        }
        const run = begin(files);
        try {
            // The upload is an Activity: it reports through a toast and outlives this
            // dialog. The dialog still waits, so a failure can be shown in place - a silent
            // close reads as success while the asset never made it (the store's messages
            // name the failing piece, e.g. the storage bucket's CORS policy). Closed
            // meanwhile, the toast says how it ended instead.
            const activity = await startAssetUpload(
                target.view,
                store,
                files,
                target.pos,
                uploadOptions(run),
            );
            if (run !== closes) return;
            if (activity.state === "failed") {
                error = activity.detail ?? "Upload failed.";
                return;
            }
            closeAssetPicker();
        } finally {
            finish(run);
        }
    }

    function handleDrop(event: DragEvent) {
        event.preventDefault();
        dragOver = false;
        if (uploading) return;
        void handleFiles(Array.from(event.dataTransfer?.files ?? []));
    }

    /** Ctrl+V / ⌘V while the dialog is open: the same rule as pasting onto the editor. */
    function handlePaste(event: ClipboardEvent) {
        if (uploading) return;
        const files = clipboardAssetFiles(event.clipboardData);
        if (files.length === 0) return; // text, or nothing: not ours
        event.preventDefault();
        void handleFiles(files.map((f) => nameClipboardFile(f)));
    }

    /** The Paste button: reads images through the Async Clipboard API (touch devices). */
    async function pasteFromClipboard() {
        if (uploading) return;
        error = "";
        let files: File[];
        try {
            files = await readClipboardImages(navigator.clipboard);
        } catch (err) {
            error =
                err instanceof ClipboardAccessRefused
                    ? "Clipboard access was refused. Allow it for this site and try again, or paste with Ctrl+V (⌘V on a Mac)."
                    : `Could not read the clipboard: ${(err as Error).message}`;
            return;
        }
        if (files.length === 0) {
            error =
                "Nothing on the clipboard that can be uploaded here. Copy an image and try again - a copied file needs Ctrl+V (⌘V on a Mac) on a desktop.";
            return;
        }
        await handleFiles(files);
    }
</script>

<svelte:window onpaste={picker.open ? handlePaste : undefined} />

<Dialog
    open={picker.open}
    title="Upload asset"
    testId="asset-upload-modal"
    onclose={() => closeAssetPicker()}
>
    {#snippet body()}
        {#if protectedNote}
            <!-- A neutral box, as a limit is said (Style Guide, Messages): a fact to know before
                 choosing a file, not a warning that something went wrong. -->
            <p
                class="rounded-lg border border-(--gk-border-soft) bg-(--gk-surface-1) px-3 py-2 text-sm text-(--gk-text-default)"
                data-testid="asset-upload-protected-note"
            >
                {protectedNote}
            </p>
        {/if}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
            class="flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors {dragOver
                ? 'border-(--gk-accent,#007ACC) bg-neutral-500/10'
                : 'border-neutral-300 dark:border-neutral-700'}"
            data-testid="asset-dropzone"
            ondragover={(e) => {
                e.preventDefault();
                dragOver = true;
            }}
            ondragleave={() => (dragOver = false)}
            ondrop={handleDrop}
        >
            {#if uploading}
                <!-- A line for each file. The percentages are not announced as they change: the
                     dialog's own status says that an upload is running, and the toast its outcome. -->
                <p class="sr-only" role="status" data-testid="asset-uploading">
                    Uploading {progress.length === 1 ? progress[0].name : `${progress.length} files`}
                </p>
                <ul class="w-full space-y-2 text-left" data-testid="asset-upload-progress">
                    {#each progress as file, index (index)}
                        <li data-testid="asset-upload-file">
                            <div class="flex items-baseline gap-3 text-sm">
                                <span class="min-w-0 flex-1 truncate text-(--gk-text-default)" title={file.name}>{file.name}</span>
                                <span class="shrink-0 tabular-nums text-neutral-600 dark:text-neutral-400" data-testid="asset-upload-percent">{percent(file)}%</span>
                            </div>
                            <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-white/10" aria-hidden="true">
                                <div class="h-full rounded-full bg-neutral-900 transition-[width] duration-200 dark:bg-neutral-100" style:width="{percent(file)}%"></div>
                            </div>
                        </li>
                    {/each}
                </ul>
                <p class="text-sm text-neutral-500 dark:text-neutral-400" data-testid="asset-upload-close-note">
                    You can close this dialog. The upload continues, and a notice shows when it is done.
                </p>
            {:else}
                <p
                    class="text-sm text-neutral-600 dark:text-neutral-400"
                    data-testid="asset-upload-help"
                >
                    Drag and drop files here, paste from your clipboard, or
                </p>
                <div class="flex flex-wrap items-center justify-center gap-2">
                    <button
                        type="button"
                        onclick={() => fileInput?.click()}
                        data-autofocus
                        class="gk-button gk-button--primary"
                    >
                        Browse files
                    </button>
                    {#if canReadClipboard}
                        <button
                            type="button"
                            onclick={pasteFromClipboard}
                            data-testid="asset-paste-button"
                            class="gk-button"
                        >
                            Paste from clipboard
                        </button>
                    {/if}
                </div>
                <p class="text-sm text-neutral-500 dark:text-neutral-400">
                    Ctrl+V (⌘V on a Mac) pastes any copied image or file. The
                    Paste button reads images from your clipboard, which is the
                    way to paste on a phone or tablet.
                </p>
            {/if}
            <input
                bind:this={fileInput}
                type="file"
                multiple
                class="hidden"
                data-testid="asset-file-input"
                onchange={(e) =>
                    handleFiles(
                        Array.from(
                            (e.currentTarget as HTMLInputElement).files ?? [],
                        ),
                    )}
            />
        </div>
        <!-- Help as a sibling, not inside the label, so the box's accessible name is the two
             words and the sentence is its description (the pattern in ProtectionSettingsTab). -->
        <div>
            <label
                class="flex items-start gap-2 text-sm text-neutral-700 dark:text-neutral-300"
            >
                <input
                    type="checkbox"
                    bind:checked={optimizeImages}
                    disabled={uploading}
                    data-testid="asset-optimize-images"
                    aria-describedby="asset-optimize-images-help"
                    class="gk-checkbox mt-0.5"
                />
                <span>Optimise images (images only)</span>
            </label>
            <p
                id="asset-optimize-images-help"
                class="mt-1 text-sm text-neutral-500 dark:text-neutral-400"
            >
                <!-- While files upload the box is locked: the help says why, not what to click. -->
                {#if uploading}
                    The files uploading now keep the setting they started with.
                {:else}
                    Untick to keep the originals for this upload.
                {/if}
            </p>
        </div>
        {#if error}
            <p
                role="alert"
                class="text-sm text-red-600 dark:text-red-400"
                data-testid="asset-upload-error"
            >
                {error}
            </p>
        {/if}
    {/snippet}
</Dialog>
