<script lang="ts">
    /**
     * The [[Library]]'s Deleted tab (ADR 0184): the [[Deleted Document]]s and [[Deleted Asset]]s
     * a synced graph still keeps, in one list, the most recently deleted first. Each row says when
     * it will be removed, restores, and removes for good. A name filter and a choice of documents
     * or files narrow the list, and ticked rows are restored or removed together.
     *
     * A deleted document's name is in its newest version, which has to be fetched and opened, so
     * the list is read when the tab is shown and never before. A restore is safe and asks nothing.
     * Removing for good cannot be undone, so it asks in place, naming what goes.
     *
     * Restoring several brings back each one that can come back. A document whose name another
     * document has taken since is left, with a field in its row for the name to restore it under:
     * a restore never merges two documents.
     */
    import { conceptView } from "#lib/document/open-concept.js";
    import { onMount } from "svelte";

    import FilterInput from "#lib/components/FilterInput.svelte";
    import { getActiveLayoutController } from "#lib/layout/index.js";
    import type { ViewVisibility } from "#lib/layout/view-visibility.js";
    import { tryGetActiveEventBus } from "#lib/surface/index.js";
    import { iconSvg } from "#lib/surface/icons.js";
    import { VersionApiError } from "#lib/sync/version-history/version-api.js";
    import { policyNotice, removalNotice, restoredMessage, restoreRefusal } from "#lib/sync/version-history/version-history-copy.js";
    import type { DeletedListing, VersionHistory } from "#lib/sync/version-history/version-history.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";
    import { formatBytes } from "@appsoftwareltd/etherpk-shared";

    import {
        DELETED_SHOWS,
        type DeletedActions,
        type DeletedRow,
        type DeletedShow,
        deletedRows,
        listDeleted,
        removeMany,
        removedManyMessage,
        restoreMany,
        restoredManyMessage,
    } from "./library-deleted.js";

    let { history, visibility }: { history: VersionHistory; visibility?: ViewVisibility } = $props();

    type Listing = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; listing: DeletedListing };

    let shown = $state.raw<Listing>({ kind: "loading" });
    let slow = $state(false);
    let filter = $state("");
    let show = $state<DeletedShow>("all");
    /** The ids of the ticked rows. Reassigned, never mutated, so a tick redraws. */
    let selected = $state.raw<ReadonlySet<string>>(new Set());
    /** The row whose action is running, or `many` for the ticked rows: nothing is acted on twice at once. */
    let busy = $state<string | null>(null);
    /** The row whose remove-for-good is asking, or `many` for the ticked rows. */
    let armed = $state<string | null>(null);
    /** Deleted documents whose name another document has taken: the name to restore each under. */
    let renaming = $state<Record<string, { taken: string; name: string; error: string | null }>>({});
    let outcome = $state<{ tone: "done" | "error"; text: string; open?: string } | null>(null);

    const MANY = "many";
    const dayFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

    /**
     * Rows this View has restored or removed, by id and the time they were deleted. The Sync
     * Server goes on listing a restored document until the restore reaches it, a moment after the
     * Client wrote it, so a listing read straight away still holds the row. It is left out until a
     * listing no longer has it. A document deleted again is a new deletion, with a new time.
     */
    let settled = $state.raw<ReadonlyMap<string, string | null>>(new Map());
    function settle(rows: readonly DeletedRow[]) {
        const next = new Map(settled);
        for (const row of rows) next.set(row.id, row.deletedAt);
        settled = next;
    }

    const all = $derived(shown.kind === "ready" ? deletedRows(shown.listing).filter((row) => !(settled.has(row.id) && settled.get(row.id) === row.deletedAt)) : []);
    const rows = $derived(listDeleted(all, filter, show));
    /** The ticked rows the list shows now: what a bulk action acts on, so nothing hidden by the filter is touched. */
    const chosen = $derived(rows.filter((row) => selected.has(row.id)));
    const everyShownTicked = $derived(rows.length > 0 && chosen.length === rows.length);

    /** Why a call on the Sync Server failed, as a sentence of its own. */
    function reason(error: unknown): string {
        if (error instanceof VersionApiError) {
            if (error.code === "quota_denied") return "The graph owner's plan does not allow changes at the moment.";
            if (error.status === 404) return "The Sync Server no longer holds it.";
            return error.message;
        }
        if (error instanceof Error && error.name === "VersionApiUnavailableError") return "The Sync Server could not be reached. Check the connection and try again.";
        return (error as Error)?.message ?? "An unknown error.";
    }

    /** The same, after what was being done: "Could not restore it: the Sync Server …". */
    function describe(error: unknown, doing: string): string {
        const why = reason(error);
        return `Could not ${doing}: ${why.charAt(0).toLowerCase()}${why.slice(1)}`;
    }

    /**
     * The documents that still link to each deleted file, by the file's id: they show the file as
     * missing, and a restore makes them work again (ADR 0227). Read after the list, from the index;
     * nothing is said while the index cannot answer.
     */
    let linkedFrom = $state.raw<ReadonlyMap<string, readonly string[]>>(new Map());

    async function readLinks(listing: DeletedListing): Promise<void> {
        const files = workspaceService("libraryFiles");
        if (!files || listing.assets.length === 0) {
            linkedFrom = new Map();
            return;
        }
        const usage = await files
            .usage(listing.assets.map((asset) => ({ id: asset.assetId, ref: `../assets/${asset.assetId}`, name: asset.name ?? "" })))
            .catch(() => null);
        if (!usage) return;
        linkedFrom = new Map(
            listing.assets.map((asset) => [asset.assetId, [...(usage.documents.get(asset.assetId) ?? []).map((use) => use.concept), ...(usage.quickNotes.has(asset.assetId) ? ["Quick notes"] : [])]]),
        );
    }

    let loads = 0;
    async function load(): Promise<void> {
        const load = ++loads;
        if (shown.kind !== "ready") shown = { kind: "loading" };
        slow = false;
        // Said only once the wait is long enough to notice, so a quick answer never flashes it.
        const timer = setTimeout(() => (slow = true), 300);
        try {
            const listing = await history.deleted();
            if (load !== loads) return;
            shown = { kind: "ready", listing };
            void readLinks(listing);
            // A row that has gone (restored, removed, expired) is no longer ticked or asking.
            const listed = deletedRows(listing);
            const ids = new Set(listed.filter((row) => !(settled.has(row.id) && settled.get(row.id) === row.deletedAt)).map((row) => row.id));
            // Once a listing no longer holds a settled row, it is forgotten.
            settled = new Map([...settled].filter(([id]) => listed.some((row) => row.id === id)));
            selected = new Set([...selected].filter((id) => ids.has(id)));
            for (const id of Object.keys(renaming)) if (!ids.has(id)) delete renaming[id];
        } catch (error) {
            if (load === loads) shown = { kind: "error", message: describe(error, "list what was deleted") };
        } finally {
            clearTimeout(timer);
        }
    }

    function tick(id: string, on: boolean) {
        const next = new Set(selected);
        if (on) next.add(id);
        else next.delete(id);
        selected = next;
        armed = null;
    }

    function tickEveryShown(on: boolean) {
        const next = new Set(selected);
        for (const row of rows) {
            if (on) next.add(row.id);
            else next.delete(row.id);
        }
        selected = next;
        armed = null;
    }

    /** The row whose name field takes the keyboard when it is drawn: the first one asked for. */
    let focusRename: string | null = null;

    /** The name a deleted document needs is taken: ask for another, or say the one given is taken too. */
    function askForName(id: string, taken: string): void {
        renaming[id] = renaming[id] ? { ...renaming[id], error: `"${taken}" is taken too. Choose another name.` } : { taken, name: `${taken} (restored)`, error: null };
        focusRename ??= id;
    }

    /** Move the keyboard to a name field as it appears, so the person can type the name at once. */
    function takeFocus(id: string) {
        return (node: HTMLInputElement) => {
            if (focusRename !== id) return;
            focusRename = null;
            node.focus();
            node.select();
        };
    }

    async function restoreDocument(row: DeletedRow, name?: string): Promise<void> {
        if (busy || !row.versionId) return;
        busy = row.id;
        outcome = null;
        try {
            const result = await history.restore(row.id, row.versionId, name === undefined ? undefined : { name });
            if (result.kind === "restored") {
                delete renaming[row.id];
                settle([row]);
                outcome = { tone: "done", text: restoredMessage(`Restored ${result.concept}.`, result.missingAssets.length), open: result.concept };
                await load();
            } else if (result.kind === "name-taken") {
                askForName(row.id, result.name);
            } else {
                outcome = { tone: "error", text: restoreRefusal(result.kind) };
            }
        } catch (error) {
            outcome = { tone: "error", text: describe(error, "restore it") };
        } finally {
            busy = null;
        }
    }

    function submitRename(event: SubmitEvent, row: DeletedRow): void {
        event.preventDefault();
        const asked = renaming[row.id];
        if (!asked) return;
        const name = asked.name.trim();
        if (name === "") {
            renaming[row.id] = { ...asked, error: "Enter a name for the restored page." };
            return;
        }
        void restoreDocument(row, name);
    }

    async function restoreFile(row: DeletedRow): Promise<void> {
        if (busy) return;
        busy = row.id;
        outcome = null;
        try {
            const result = await history.restoreAsset(row.id);
            settle([row]);
            outcome =
                result === "gone"
                    ? { tone: "error", text: `Could not restore ${row.name}: it has been deleted permanently.` }
                    : { tone: "done", text: `Restored ${row.name}. Documents that show it show it again.` };
            await load();
        } catch (error) {
            outcome = { tone: "error", text: describe(error, `restore ${row.name}`) };
        } finally {
            busy = null;
        }
    }

    async function removeOne(row: DeletedRow): Promise<void> {
        if (busy) return;
        busy = row.id;
        outcome = null;
        try {
            if (row.kind === "document") await history.removeHistory(row.id);
            else await history.removeAssetForGood(row.id);
            armed = null;
            settle([row]);
            outcome = { tone: "done", text: `Deleted ${row.name} permanently.` };
            await load();
        } catch (error) {
            outcome = { tone: "error", text: describe(error, `delete ${row.name} permanently`) };
        } finally {
            busy = null;
        }
    }

    /** Version History as the bulk actions ask it, each refusal a sentence of its own. */
    const actions: DeletedActions = {
        async restoreDocument(row) {
            try {
                const result = await history.restore(row.id, row.versionId ?? "");
                if (result.kind === "restored") return { kind: "restored", concept: result.concept };
                if (result.kind === "name-taken") return { kind: "name-taken", name: result.name };
                return {
                    kind: "refused",
                    why:
                        result.kind === "read-only"
                            ? "The graph owner's plan does not allow changes at the moment."
                            : "It could not be brought up to date with the Sync Server. Check the connection and try again.",
                };
            } catch (error) {
                throw new Error(reason(error), { cause: error });
            }
        },
        async restoreFile(row) {
            try {
                return (await history.restoreAsset(row.id)) === "gone" ? "gone" : "restored";
            } catch (error) {
                throw new Error(reason(error), { cause: error });
            }
        },
        async removeForGood(row) {
            try {
                if (row.kind === "document") await history.removeHistory(row.id);
                else await history.removeAssetForGood(row.id);
            } catch (error) {
                throw new Error(reason(error), { cause: error });
            }
        },
    };

    async function restoreChosen(): Promise<void> {
        if (busy || chosen.length === 0) return;
        busy = MANY;
        outcome = null;
        try {
            const result = await restoreMany(chosen, actions);
            for (const { row, taken } of result.needName) if (!renaming[row.id]) askForName(row.id, taken);
            settle(result.restored);
            outcome = { tone: result.failed.length > 0 || result.needName.length > 0 ? "error" : "done", text: restoredManyMessage(result) };
            await load();
        } finally {
            busy = null;
        }
    }

    async function removeChosen(): Promise<void> {
        if (busy || chosen.length === 0) return;
        busy = MANY;
        outcome = null;
        try {
            const result = await removeMany(chosen, actions);
            armed = null;
            settle(result.removed);
            outcome = { tone: result.failed.length > 0 ? "error" : "done", text: removedManyMessage(result) };
            await load();
        } finally {
            busy = null;
        }
    }

    function metaOf(row: DeletedRow): string {
        const what = row.kind === "file" ? formatBytes(row.size ?? 0) : row.journal ? "Journal" : "Page";
        const deleted = row.deletedAt ? `Deleted ${dayFormat.format(new Date(row.deletedAt))} · ` : "";
        return `${what} · ${deleted}${removalNotice(row.removeAt)}`;
    }

    /** The Client's monotone buttons (`controls.css`), which follow the theme and recede by colour when disabled. */
    const buttonClass = "gk-button gk-button--small";
    /** The one action that confirms a removal. */
    const confirmClass = "gk-button gk-button--small gk-button--primary";

    onMount(() => {
        void load();
        // The desktop keeps a tab mounted behind the others, and a document can be deleted from
        // anywhere: the list is read again when the tab comes back on screen and when the graph's
        // documents change, so it never shows a delete as missing. A load in flight is superseded.
        const stops = [visibility?.subscribe((onScreen) => onScreen && void load()), tryGetActiveEventBus()?.on("documents:changed", () => void load())];
        return () => stops.forEach((stop) => stop?.());
    });
</script>

<div class="flex h-full flex-col gap-3 overflow-hidden p-4" data-testid="deleted-items">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FilterInput
            value={filter}
            ontext={(text) => (filter = text)}
            onclear={() => (filter = "")}
            clearTestid="library-deleted-filter-clear"
            class="min-w-40 flex-1"
            placeholder="Filter by name…"
            aria-label="Filter deleted items by name"
            data-testid="library-deleted-filter"
        />
        <div class="flex shrink-0 gap-1" role="group" aria-label="Show">
            {#each DELETED_SHOWS as entry (entry.id)}
                <button type="button" class={buttonClass} aria-pressed={show === entry.id} onclick={() => (show = entry.id)} data-testid="library-deleted-show-{entry.id}"
                    >{entry.label}</button
                >
            {/each}
        </div>
    </div>

    {#if shown.kind === "loading"}
        <p class="text-sm text-(--gk-text-muted)" aria-live="polite">{slow ? "Loading what was deleted…" : ""}</p>
    {:else if shown.kind === "error"}
        <div class="space-y-2">
            <p class="text-sm text-(--gk-text-danger)" role="alert" data-testid="deleted-items-error">{shown.message}</p>
            <button type="button" class="gk-button" onclick={() => void load()} data-testid="deleted-items-retry">Try again</button>
        </div>
    {:else}
        <p class="text-sm text-(--gk-text-muted)" data-testid="deleted-items-policy">{policyNotice(shown.listing.policy)}</p>

        <!-- One line that is either the count or what the ticked rows can do: the same place, so nothing moves when a row is ticked. -->
        <div class="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-2 text-sm">
            {#if all.length > 0}
                <label class="flex items-center gap-2 text-(--gk-text-muted)">
                    <input
                        type="checkbox"
                        class="gk-checkbox"
                        checked={everyShownTicked}
                        indeterminate={chosen.length > 0 && !everyShownTicked}
                        disabled={rows.length === 0}
                        onchange={(event) => tickEveryShown(event.currentTarget.checked)}
                        data-testid="library-deleted-select-all"
                    />
                    {#if chosen.length === 0}
                        <span class="tabular-nums" data-testid="library-count">{rows.length} of {all.length}</span>
                    {:else}
                        <span class="font-medium text-(--gk-text-strong) tabular-nums" data-testid="library-deleted-selected">{chosen.length} selected</span>
                    {/if}
                </label>
            {/if}
            {#if chosen.length > 0}
                {#if armed === MANY}
                    <div class="flex flex-1 flex-wrap items-center gap-2" role="group" aria-label="Delete the selected items permanently">
                        <p class="min-w-0 flex-1 basis-60 text-(--gk-text-default)">
                            Delete {chosen.length === 1 ? chosen[0].name : `${chosen.length} items`} permanently? Every earlier version of a document goes with the document. A permanent delete cannot be undone.
                        </p>
                        <button type="button" class={confirmClass} disabled={busy !== null} onclick={() => void removeChosen()} data-testid="library-deleted-remove-selected-submit"
                            >{busy === MANY ? "Deleting…" : "Delete permanently"}</button
                        >
                        <button type="button" class={buttonClass} disabled={busy !== null} onclick={() => (armed = null)}>Cancel</button>
                    </div>
                {:else}
                    <div class="ml-auto flex flex-wrap items-center gap-2">
                        <button type="button" class={buttonClass} disabled={busy !== null} onclick={() => void restoreChosen()} data-testid="library-deleted-restore-selected"
                            >{busy === MANY ? "Restoring…" : "Restore"}</button
                        >
                        <button type="button" class={buttonClass} disabled={busy !== null} onclick={() => (armed = MANY)} data-testid="library-deleted-remove-selected"
                            >Delete permanently…</button
                        >
                        <button type="button" class="{buttonClass} gk-button--quiet" disabled={busy !== null} onclick={() => (selected = new Set())}>Clear selection</button>
                    </div>
                {/if}
            {/if}
        </div>

        {#if outcome}
            <p class={["text-sm", outcome.tone === "error" ? "text-(--gk-text-danger)" : "text-(--gk-text-default)"]} role={outcome.tone === "error" ? "alert" : "status"} data-testid="deleted-items-outcome">
                {outcome.text}
                {#if outcome.open}
                    {@const target = outcome.open}
                    <button type="button" class="gk-link ml-1" onclick={() => getActiveLayoutController().openView(conceptView(target))} data-testid="deleted-items-open">Open it</button>
                {/if}
            </p>
        {/if}

        <ul class="min-h-0 flex-1 space-y-1 overflow-y-auto" data-testid="library-deleted-list">
            {#each rows as row (row.id)}
                {@const asked = renaming[row.id]}
                {@const testid = row.kind === "document" ? "deleted-document" : "deleted-asset"}
                <li class="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-(--gk-surface-1)" data-testid={testid}>
                    <label class="-m-1 flex shrink-0 p-1 pointer-coarse:-m-2 pointer-coarse:p-3.5">
                        <input
                            type="checkbox"
                            class="gk-checkbox mt-0.5"
                            checked={selected.has(row.id)}
                            aria-label="Select {row.name}"
                            onchange={(event) => tick(row.id, event.currentTarget.checked)}
                            data-testid="{testid}-select"
                        />
                    </label>
                    <span class="mt-0.5 inline-flex shrink-0 text-(--gk-text-subtle)" aria-hidden="true">
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                        {@html iconSvg(row.kind === "document" ? "page" : "file-text")}
                    </span>
                    <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                            <span class="min-w-0 flex-1 truncate text-sm text-(--gk-text-strong)" data-testid="{testid}-name">{row.name}</span>
                            <span class="text-sm text-(--gk-text-muted)">{metaOf(row)}</span>
                        </div>
                        {#if row.kind === "file" && (linkedFrom.get(row.id)?.length ?? 0) > 0}
                            {@const links = linkedFrom.get(row.id) ?? []}
                            <p class="mt-1 text-sm text-(--gk-text-muted)" data-testid="deleted-asset-linked">
                                Linked from {links.length === 1 ? "1 document" : `${links.length} documents`}:
                                {#each links as concept, at (concept)}{#if at > 0}, {/if}{#if concept === "Quick notes"}Quick notes{:else}<button
                                            type="button"
                                            class="gk-link"
                                            onclick={() => getActiveLayoutController().openView(conceptView(concept))}>{concept}</button
                                        >{/if}{/each}
                            </p>
                        {/if}
                        {#if asked}
                            <form class="mt-2 flex flex-wrap items-start gap-2" onsubmit={(event) => submitRename(event, row)}>
                                <label class="w-full text-sm text-(--gk-text-default)" for="deleted-rename-{row.id}">
                                    Another document is now called "{asked.taken}". Restore it as:
                                </label>
                                <input
                                    id="deleted-rename-{row.id}"
                                    class="gk-input gk-input--small min-w-40 flex-1"
                                    bind:value={renaming[row.id].name}
                                    {@attach takeFocus(row.id)}
                                    aria-invalid={asked.error !== null}
                                    aria-describedby={asked.error ? `deleted-rename-error-${row.id}` : undefined}
                                    onkeydown={(event) => {
                                        if (event.key === "Escape") delete renaming[row.id];
                                    }}
                                    data-testid="deleted-rename-input"
                                />
                                <button type="submit" class={buttonClass} disabled={busy !== null} data-testid="deleted-rename-submit">Restore</button>
                                <button type="button" class={buttonClass} onclick={() => delete renaming[row.id]}>Cancel</button>
                                {#if asked.error}
                                    <p id="deleted-rename-error-{row.id}" class="w-full text-sm text-(--gk-text-danger)" role="alert">{asked.error}</p>
                                {/if}
                            </form>
                        {:else if armed === row.id}
                            <div class="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Delete {row.name} permanently">
                                <p class="w-full text-sm text-(--gk-text-default)">
                                    {#if row.kind === "document"}
                                        Delete {row.name} and every earlier version of the document permanently? A permanent delete cannot be undone.
                                    {:else}
                                        Delete {row.name} permanently? A version that shows the file will show the file as missing. A permanent delete cannot be undone.
                                    {/if}
                                </p>
                                <button type="button" class={confirmClass} disabled={busy !== null} onclick={() => void removeOne(row)} data-testid="{testid}-remove-submit"
                                    >Delete permanently</button
                                >
                                <button type="button" class={buttonClass} onclick={() => (armed = null)}>Cancel</button>
                            </div>
                        {:else}
                            <div class="mt-1 flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    class={buttonClass}
                                    disabled={busy !== null}
                                    onclick={() => void (row.kind === "document" ? restoreDocument(row) : restoreFile(row))}
                                    data-testid="{testid}-restore">{busy === row.id ? "Restoring…" : "Restore"}</button
                                >
                                <button type="button" class={buttonClass} disabled={busy !== null} onclick={() => (armed = row.id)} data-testid="{testid}-remove">Delete permanently…</button>
                            </div>
                        {/if}
                    </div>
                </li>
            {:else}
                <li class="px-2 py-3 text-sm text-(--gk-text-muted)" data-testid="deleted-items-empty">
                    {all.length === 0 ? "Nothing deleted is being kept." : filter.trim() === "" ? "Nothing of this kind is being kept." : `Nothing matches "${filter}".`}
                </li>
            {/each}
        </ul>
    {/if}
</div>
