<script lang="ts">
    /**
     * The [[Library]]'s Documents tab: every [[Document]] in the graph, narrowed by name and put
     * in order. It is the way to a document that is neither recent nor a favourite, for someone
     * who does not have its name to hand.
     *
     * A [[Protected Document]] is listed with a padlock, closed whatever the lock's state, as a
     * Favourites row draws one. A row's menu is the document's own Context Menu, so Version
     * history, rename and delete are where they are everywhere else.
     */
    import { conceptView } from "#lib/document/open-concept.js";
    import { onDestroy, onMount } from "svelte";

    import FilterInput from "#lib/components/FilterInput.svelte";
    import { getActiveGraphIndex } from "#lib/document/backlinks/active-index.js";
    import { getActiveDocumentStore } from "#lib/document/index.js";
    import { getActiveLayoutController } from "#lib/layout/index.js";
    import type { FilesystemDocumentStore } from "#lib/storage/index.js";
    import { iconSvg } from "#lib/surface/icons.js";
    import { attachContextMenu, openContextMenu, tryGetActiveEventBus, type DocumentContextMenuTarget } from "#lib/surface/index.js";

    import { oneOf, readLibraryChoices, rememberLibraryChoice } from "./library-choices.js";
    import { DOCUMENT_SORTS, type DocumentSort, type LibraryDocument, listLibraryDocuments } from "./library-documents.js";

    const store = getActiveDocumentStore() as FilesystemDocumentStore;

    let all = $state.raw<{ concept: string; kind: string }[]>([]);
    /** The identity keys the index flags as protected, as the Explorer reads them for its padlocks. */
    let protectedKeys = $state.raw<Set<string>>(new Set());
    let filter = $state("");
    let sort = $state<DocumentSort>(
        oneOf(
            readLibraryChoices().documentSort,
            DOCUMENT_SORTS.map((entry) => entry.id),
            "name",
        ),
    );

    const documents = $derived(
        all.map((doc): LibraryDocument => ({ concept: doc.concept, kind: doc.kind === "journal" ? "journal" : "page", protected: protectedKeys.has(doc.concept.toLowerCase()) })),
    );
    const rows = $derived(listLibraryDocuments(documents, filter, sort));

    function refresh() {
        all = store.listDocuments().map((doc) => ({ concept: doc.concept, kind: doc.kind }));
    }

    // Opening a graph re-verifies every document, which arrives as a long burst of index updates:
    // the padlocks are read again at most once in a while, as the Explorer reads its own.
    const PROTECTED_REFRESH_THROTTLE_MS = 250;
    let protectedTimer: ReturnType<typeof setTimeout> | undefined;
    function refreshProtected() {
        const next = new Set<string>();
        for (const candidate of getActiveGraphIndex()?.allConcepts() ?? []) {
            if (candidate.protected) next.add(candidate.key);
        }
        protectedKeys = next;
    }
    function scheduleRefreshProtected() {
        if (protectedTimer) return;
        protectedTimer = setTimeout(() => {
            protectedTimer = undefined;
            refreshProtected();
        }, PROTECTED_REFRESH_THROTTLE_MS);
    }

    function chooseSort(next: string) {
        sort = oneOf(
            next,
            DOCUMENT_SORTS.map((entry) => entry.id),
            "name",
        );
        rememberLibraryChoice("documentSort", sort);
    }

    function open(concept: string) {
        getActiveLayoutController().openView(conceptView(concept));
    }

    const menuOf = (concept: string) => ({ kind: "document-row" as DocumentContextMenuTarget["kind"], concept });

    function menuTarget(concept: string) {
        // Returns its cleanup directly: the attachment contract, not `use:action`'s.
        return (node: HTMLElement) => attachContextMenu(node, () => menuOf(concept));
    }

    /** The row's own button for the menu a right-click opens, for a finger and for someone who never right-clicks. */
    function openMenu(event: MouseEvent, concept: string) {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        openContextMenu(menuOf(concept), box.left, box.bottom + 4);
    }

    let unsubscribers: (() => void)[] = [];
    onMount(() => {
        refresh();
        const bus = tryGetActiveEventBus();
        if (bus) unsubscribers.push(bus.on("documents:changed", refresh));
        const index = getActiveGraphIndex();
        if (index) {
            refreshProtected();
            unsubscribers.push(index.onUpdated(scheduleRefreshProtected));
        }
    });
    onDestroy(() => {
        if (protectedTimer) clearTimeout(protectedTimer);
        for (const stop of unsubscribers) stop();
        unsubscribers = [];
    });
</script>

<div class="flex h-full flex-col gap-3 overflow-hidden p-4" data-testid="library-documents">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FilterInput
            value={filter}
            ontext={(text) => (filter = text)}
            onclear={() => (filter = "")}
            clearTestid="library-filter-clear"
            class="min-w-40 flex-1"
            placeholder="Filter by name…"
            aria-label="Filter documents by name"
            data-testid="library-filter"
        />
        <label class="flex shrink-0 items-center gap-2 text-sm text-(--gk-text-muted)">
            Sort
            <select class="gk-select" value={sort} onchange={(event) => chooseSort(event.currentTarget.value)} data-testid="library-documents-sort">
                {#each DOCUMENT_SORTS as entry (entry.id)}
                    <option value={entry.id}>{entry.label}</option>
                {/each}
            </select>
        </label>
        <span class="shrink-0 text-sm text-(--gk-text-subtle) tabular-nums" data-testid="library-count">
            {rows.length} of {all.length}
        </span>
    </div>

    <ul class="min-h-0 flex-1 overflow-y-auto" data-testid="library-documents-list">
        {#each rows as doc (doc.concept)}
            <li class="flex items-center rounded-md hover:bg-(--gk-surface-2)">
                <button
                    type="button"
                    data-testid="library-document-row"
                    {@attach menuTarget(doc.concept)}
                    onclick={() => open(doc.concept)}
                    class="flex min-w-0 flex-1 touch-manipulation select-none items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm pointer-coarse:min-h-11 pointer-coarse:items-center"
                >
                    <span class="min-w-0 truncate">{doc.concept}</span>
                    {#if doc.protected}
                        <span class="inline-flex shrink-0 self-center text-(--gk-text-subtle)" data-testid="library-document-protected">
                            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                            {@html iconSvg("lock", { size: 13, label: "Protected document" })}
                        </span>
                    {/if}
                    <span class="ml-auto shrink-0 pl-2 text-sm text-(--gk-text-subtle)">{doc.kind === "journal" ? "Journal" : "Page"}</span>
                </button>
                <button
                    type="button"
                    class="gk-icon-button size-7 shrink-0 pointer-coarse:size-11"
                    aria-label="Actions for {doc.concept}"
                    aria-haspopup="menu"
                    data-tooltip="Actions for {doc.concept}"
                    data-testid="library-document-menu"
                    onclick={(event) => openMenu(event, doc.concept)}
                >
                    <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                    {@html iconSvg("more")}
                </button>
            </li>
        {:else}
            <li class="px-2 py-3 text-sm text-(--gk-text-subtle)" data-testid="library-documents-empty">
                {all.length === 0 ? "This graph has no documents yet." : `Nothing matches "${filter}".`}
            </li>
        {/each}
    </ul>
</div>
