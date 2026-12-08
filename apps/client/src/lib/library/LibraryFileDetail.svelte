<script lang="ts">
    /**
     * One file of the [[Library]], beside the list: what it is, what can be done with it, and
     * every document that uses it. The panel is where a file is renamed, and where "Used in"
     * stops being a count and becomes the documents themselves, each a link.
     *
     * It draws what it is given and asks for everything through its callbacks, so the Files tab
     * owns the state (the list, the selection, the delete question) and this holds only the rename
     * field while it is open.
     */
    import { iconSvg } from "#lib/surface/icons.js";
    import { splitNameExt } from "#lib/storage/fs/asset-store.js";
    import type { GraphFile } from "#lib/storage/graph-files.js";
    import { formatBytes } from "@appsoftwareltd/etherpk-shared";

    import type { FileUse } from "./file-usage.js";
    import { hasFilePicture } from "./file-picture.js";
    import LibraryFileThumbnail from "./LibraryFileThumbnail.svelte";
    import type { Thumbnails } from "./thumbnails.js";
    import { FILE_KIND_ICONS, FILE_KIND_LABELS, fileLabel, kindOfFile } from "./library-file-list.js";

    let {
        file,
        thumbnails,
        uses,
        quickNotes,
        usageKnown,
        unchecked,
        canOpen,
        canCopyImage,
        kept,
        renaming = $bindable(false),
        onclose,
        onopen,
        onpreview,
        ondownload,
        oncopylink,
        oncopyimage,
        ondelete,
        onrename,
        onkeep,
        onopendocument,
    }: {
        file: GraphFile;
        /** The graph's thumbnails. A file of a kind with a picture shows it at the head of the panel. */
        thumbnails?: Thumbnails;
        /** The documents that use it, or none. */
        uses: readonly FileUse[];
        /** How many Quick Notes reference it. */
        quickNotes: number;
        /** False while the index is being built: where the file is used is not known. */
        usageKnown: boolean;
        /** Protected Documents that could not be read. */
        unchecked: number;
        canOpen: boolean;
        canCopyImage: boolean;
        /** Whether this device keeps the file whatever its size, or null where that does not apply (a folder graph). */
        kept: boolean | null;
        /** The name field is showing. Bound, so the list's menu can ask for it. */
        renaming?: boolean;
        onclose: () => void;
        onopen: () => void;
        /** Show the file in the Lightbox. */
        onpreview: () => void;
        ondownload: () => void;
        oncopylink: () => void;
        oncopyimage: () => void;
        ondelete: () => void;
        /** Rename to `name` (with its extension). Rejects with words to show when it cannot. */
        onrename: (name: string) => Promise<void>;
        onkeep: (keep: boolean) => void;
        onopendocument: (concept: string) => void;
    } = $props();

    const uid = $props.id();
    const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

    const kind = $derived(kindOfFile(file));
    const parts = $derived(splitNameExt(fileLabel(file)));
    const used = $derived(uses.length + (quickNotes > 0 ? 1 : 0));

    /** The stem as typed. The extension is not offered: it says what the file is, and a rename does not change that. */
    let stem = $state("");
    let renameError = $state<string | null>(null);
    let saving = $state(false);

    /** Fill the field when it opens, and take the keyboard: the person asked to type a name. */
    function startRename(node: HTMLInputElement) {
        stem = parts.stem;
        renameError = null;
        node.focus();
        node.select();
    }

    async function submitRename(event: SubmitEvent) {
        event.preventDefault();
        if (saving) return;
        const name = stem.trim();
        if (name === "") {
            renameError = "Enter a name for the file.";
            return;
        }
        if (name === parts.stem) {
            renaming = false;
            return;
        }
        saving = true;
        renameError = null;
        try {
            await onrename(parts.ext ? `${name}.${parts.ext}` : name);
            renaming = false;
        } catch (error) {
            // What was typed stays in the field, with why it was not taken.
            renameError = `${(error as Error).message.replace(/[.\s]+$/, "")}.`;
        } finally {
            saving = false;
        }
    }

    const buttonClass = "gk-button gk-button--small";
</script>

<aside class="flex h-full flex-col gap-4 overflow-y-auto p-4" aria-label="{fileLabel(file)}, details" data-testid="library-file-detail">
    <div class="flex items-start gap-2">
        <!-- Shown where the panel takes the list's place, on a narrow pane: the way back to the list. -->
        <button type="button" class="gk-icon-button @2xl/files:hidden" aria-label="Back to the files" data-tooltip="Back to the files" onclick={onclose} data-testid="library-file-back">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg("arrow-left")}
        </button>
        <span class="mt-1.5 inline-flex shrink-0 text-(--gk-text-subtle)" aria-hidden="true">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg(FILE_KIND_ICONS[kind], { size: 20 })}
        </span>
        {#if renaming}
            <!-- Escape leaves the rename from the field or from either button, and goes no further. -->
            <form
                class="grid min-w-0 flex-1 gap-1.5"
                onsubmit={submitRename}
                onkeydown={(event) => {
                    if (event.key !== "Escape") return;
                    event.stopPropagation();
                    renaming = false;
                }}
                data-testid="library-file-rename"
            >
                <label class="gk-label" for="{uid}-name">Name</label>
                <div class="flex items-center gap-2">
                    <input
                        id="{uid}-name"
                        class="gk-input min-w-0 flex-1"
                        bind:value={stem}
                        autocomplete="off"
                        aria-invalid={renameError !== null}
                        aria-describedby="{uid}-name-help"
                        {@attach startRename}
                        data-testid="library-file-rename-input"
                    />
                    {#if parts.ext}<span class="shrink-0 text-sm text-(--gk-text-muted)">.{parts.ext}</span>{/if}
                </div>
                <p id="{uid}-name-help" class={renameError ? "gk-error" : "gk-hint"} role={renameError ? "alert" : undefined}>
                    {renameError ?? (used > 0 ? "The links to this file in your documents are updated." : "No document links to this file.")}
                </p>
                <div class="flex flex-wrap justify-end gap-2">
                    <!-- Never disabled while a rename runs: a disabled button drops the keyboard's focus to the page.
                         The handlers refuse a second press instead. -->
                    <button type="button" class={buttonClass} aria-disabled={saving} onclick={() => !saving && (renaming = false)}>Cancel</button>
                    <button type="submit" class="{buttonClass} gk-button--primary" aria-disabled={saving} data-testid="library-file-rename-submit">{saving ? "Renaming…" : "Rename"}</button>
                </div>
            </form>
        {:else}
            <h2 class="min-w-0 flex-1 pt-1 text-base font-semibold wrap-anywhere text-(--gk-text-strong)" data-testid="library-file-name">{fileLabel(file)}</h2>
            <button type="button" class="gk-icon-button" aria-label="Rename" data-tooltip="Rename" onclick={() => (renaming = true)} data-testid="library-file-rename-open">
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                {@html iconSvg("rename")}
            </button>
        {/if}
    </div>

    {#if thumbnails && hasFilePicture(kind)}
        <!-- The file's picture, which opens the preview. Keyed, so each file asks for its own. -->
        <button
            type="button"
            class="block aspect-4/3 w-full shrink-0 overflow-hidden rounded-lg bg-(--gk-surface-2) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--gk-accent)"
            data-own-button-style="the picture of a file, which opens its preview"
            aria-label="Preview {fileLabel(file)}"
            onclick={onpreview}
            data-testid="library-file-picture"
        >
            {#key `${file.id}|${file.size}|${file.added}`}
                <LibraryFileThumbnail {file} {thumbnails} iconSize={40} />
            {/key}
        </button>
    {/if}

    <div class="flex flex-wrap gap-2">
        {#if canOpen}
            <button type="button" class="{buttonClass} gk-button--primary" onclick={onopen} data-testid="library-file-open">
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                {@html iconSvg("open-external")}Open
            </button>
        {/if}
        <button type="button" class={buttonClass} onclick={onpreview} data-testid="library-file-preview">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg("view-larger")}Preview
        </button>
        <button type="button" class={[buttonClass, !canOpen && "gk-button--primary"]} onclick={ondownload} data-testid="library-file-download">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg("download")}Download
        </button>
        <button type="button" class={buttonClass} onclick={oncopylink} data-testid="library-file-copy-link">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg("copy")}Copy link
        </button>
        {#if canCopyImage}
            <button type="button" class={buttonClass} onclick={oncopyimage} data-testid="library-file-copy-image">
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                {@html iconSvg("copy")}Copy image
            </button>
        {/if}
        <button type="button" class="{buttonClass} gk-button--danger" onclick={ondelete} data-testid="library-file-delete">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg("trash")}Delete…
        </button>
    </div>

    <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <dt class="text-(--gk-text-muted)">Kind</dt>
        <dd class="text-(--gk-text-strong)">{FILE_KIND_LABELS[kind].one}{parts.ext ? ` (.${parts.ext})` : ""}</dd>
        {#if file.size !== undefined}
            <dt class="text-(--gk-text-muted)">Size</dt>
            <dd class="text-(--gk-text-strong) tabular-nums">{formatBytes(file.size)}</dd>
        {/if}
        {#if file.added !== undefined}
            <dt class="text-(--gk-text-muted)">Added</dt>
            <dd class="text-(--gk-text-strong) tabular-nums">{dayFormat.format(new Date(file.added))}</dd>
        {/if}
    </dl>

    {#if kept !== null}
        <div>
            <label class="flex items-start gap-2 text-sm text-(--gk-text-default)">
                <input type="checkbox" class="gk-checkbox mt-0.5" checked={kept} aria-describedby="{uid}-keep-help" onchange={(event) => onkeep(event.currentTarget.checked)} data-testid="library-file-keep" />
                <span>Keep on this device</span>
            </label>
            <p id="{uid}-keep-help" class="gk-hint mt-1">The file then opens while this device is offline.</p>
        </div>
    {/if}

    <section class="grid gap-2" aria-labelledby="{uid}-used">
        <h3 id="{uid}-used" class="text-sm font-semibold text-(--gk-text-strong)" data-testid="library-file-used-heading">
            {#if !usageKnown}
                Used in
            {:else if used === 0}
                Not used
            {:else}
                Used in {uses.length === 0 ? "Quick notes" : `${uses.length} ${uses.length === 1 ? "document" : "documents"}${quickNotes > 0 ? " and Quick notes" : ""}`}
            {/if}
        </h3>
        {#if !usageKnown}
            <p class="gk-hint">Not known yet: this graph is still being read.</p>
        {:else if used === 0}
            <p class="gk-hint">
                No document uses this file. It stays in the graph until you delete it. To use the file in a document, select <b class="font-medium text-(--gk-text-default)">Copy link</b>
                and paste the link into the document.
            </p>
        {:else}
            <ul class="grid gap-1" data-testid="library-file-uses">
                {#each uses as use (use.concept)}
                    <li class="flex items-baseline gap-2 text-sm">
                        <button type="button" class="gk-link min-w-0 truncate text-left" onclick={() => onopendocument(use.concept)}>{use.concept}</button>
                        {#if use.protected}
                            <span class="inline-flex shrink-0 self-center text-(--gk-text-subtle)">
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                                {@html iconSvg("lock", { size: 13, label: "Protected document" })}
                            </span>
                        {/if}
                        <span class="shrink-0 text-(--gk-text-muted)">{use.kind === "journal" ? "Journal" : "Page"}</span>
                    </li>
                {/each}
                {#if quickNotes > 0}
                    <li class="text-sm text-(--gk-text-default)">Quick notes <span class="text-(--gk-text-muted)">({quickNotes} {quickNotes === 1 ? "note" : "notes"})</span></li>
                {/if}
            </ul>
        {/if}
        {#if usageKnown && unchecked > 0}
            <p class="gk-hint" data-testid="library-file-unchecked">
                {unchecked} protected {unchecked === 1 ? "document was" : "documents were"} not checked.
            </p>
        {/if}
    </section>
</aside>
