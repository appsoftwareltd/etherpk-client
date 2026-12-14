<script lang="ts">
    /**
     * The [[Mind Maps View]] (ADR 0238): every page marked `mindmap: true`, narrowed by name, and the
     * way to create one or to make one from an OPML file. A View of its own in a [[Pane]], opened from
     * the [[Activity Bar]]'s shortcut before the Library's (`mind-maps-view.ts`). Each is a card with the map drawn in small from its page's text
     * (`MapThumbnail.svelte`), read when the card comes into view and never stored. A card opens the
     * map; its menu is the page's own Context Menu, which has Open as document.
     */
    import { onDestroy, onMount } from "svelte";

    import FilterInput from "#lib/components/FilterInput.svelte";
    import { getActiveGraphIndex } from "#lib/document/backlinks/active-index.js";
    import { getActiveDocumentStore } from "#lib/document/index.js";
    import { mapPicture, pictureIcons, type MapPicture } from "./map-picture.js";
    import MapThumbnail from "./MapThumbnail.svelte";
    import { MIND_MAP_KIND } from "./mind-map-kind.js";
    import { createMindMap, mindMapPages } from "./mind-map-pages.js";
    import { fromOpml } from "./opml.js";
    import { getActiveLayoutController } from "#lib/layout/index.js";
    import { iconSvg } from "#lib/surface/icons.js";
    import { attachContextMenu, openContextMenu, type DocumentContextMenuTarget } from "#lib/surface/index.js";

    import { listLibraryDocuments } from "#lib/library/library-documents.js";

    import type { ViewProps } from "#lib/layout/index.js";

    // A View of the Layout takes its props; this one lists the whole graph and reads none of them.
    const _props: ViewProps = $props();
    const uid = $props.id();

    /** The maps' names, or null until the index has answered. */
    let names = $state.raw<string[] | null>(null);
    let failed = $state(false);
    let filter = $state("");
    const rows = $derived(
        listLibraryDocuments(
            (names ?? []).map((concept) => ({ concept, kind: "page" as const, protected: false })),
            filter,
            "name",
        ),
    );

    let newName = $state("");
    let creating = $state(false);
    let createError = $state<string | null>(null);
    let nameField = $state<HTMLInputElement>();

    async function refresh() {
        const index = getActiveGraphIndex();
        if (!index) return;
        try {
            names = await mindMapPages(index);
            failed = false;
            // A map edited since it was drawn is drawn again.
            for (const concept of pictures.keys()) void draw(concept);
        } catch (error) {
            console.error("[mind maps] could not list the graph's mind maps", error);
            failed = true;
        }
    }

    function open(concept: string) {
        getActiveLayoutController().openView({ kind: MIND_MAP_KIND, target: concept });
    }

    async function create(event: SubmitEvent) {
        event.preventDefault();
        if (creating) return;
        const name = newName.trim();
        if (name === "") {
            createError = "Type a name for the mind map first.";
            nameField?.focus();
            return;
        }
        if (await make(name)) newName = "";
    }

    /** Create the map `name`, with `outline` as its blocks when it is imported, and open it. Whether it was made. */
    async function make(name: string, outline?: string): Promise<boolean> {
        creating = true;
        createError = null;
        try {
            const concept = await createMindMap(getActiveDocumentStore(), name, outline);
            names = [...(names ?? []), concept];
            open(concept);
            return true;
        } catch (error) {
            console.error("[mind maps] could not create a mind map", error);
            createError = /exists/i.test(String(error))
                ? `A page called ${name} already exists. Choose another name, or open that page and use Open as mind map from its tab's menu.`
                : "The mind map could not be created. Try again in a moment.";
            nameField?.focus();
            return false;
        } finally {
            creating = false;
        }
    }

    let opmlInput = $state<HTMLInputElement>();

    /** An OPML file chosen: a mind map is made from its outline, named as the box says, else as the file's title or name says. */
    async function importOpml(file: File | undefined) {
        if (!file || creating) return;
        const outline = fromOpml(await file.text());
        if (!outline) {
            createError = `${file.name} is not an OPML file, so nothing was imported. Choose a file another outliner or mind map tool exported as OPML.`;
            return;
        }
        if (outline.count === 0) {
            createError = `${file.name} holds no outline, so nothing was imported.`;
            return;
        }
        const name = newName.trim() || outline.title || file.name.replace(/\.(opml|xml)$/i, "");
        if (await make(name, outline.body)) newName = "";
    }

    /** Each map's picture, by its page: null for a page with nothing to draw, absent until its card has come into view. */
    let pictures = $state.raw<ReadonlyMap<string, MapPicture | null>>(new Map());

    /** Read `concept`'s page and draw it. A page that cannot be read gets no picture, and keeps its icon. */
    async function draw(concept: string): Promise<void> {
        const store = getActiveDocumentStore();
        try {
            await store.whenReady?.(concept);
            const text = store.open(concept).getText();
            // The table of icons is loaded for the first map that has one.
            const picture = mapPicture(text, new Map(), await pictureIcons([text]));
            pictures = new Map(pictures).set(concept, picture);
        } catch (error) {
            console.error("[mind maps] could not read a mind map to draw its thumbnail", error);
            pictures = new Map(pictures).set(concept, null);
        }
    }

    /** A card's map is read when the card first comes into view, so a long list reads only what is looked at. */
    function drawnWhenSeen(concept: string) {
        return (card: HTMLElement) => {
            const observer = new IntersectionObserver((entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                observer.disconnect();
                void draw(concept);
            });
            observer.observe(card);
            return () => observer.disconnect();
        };
    }

    const menuOf = (concept: string) => ({ kind: "document-row" as DocumentContextMenuTarget["kind"], concept });
    const menuTarget = (concept: string) => (node: HTMLElement) => attachContextMenu(node, () => menuOf(concept));
    function openMenu(event: MouseEvent, concept: string) {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        openContextMenu(menuOf(concept), box.left, box.bottom + 4);
    }

    let stopWatching = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    onMount(() => {
        void refresh();
        // A page marked or unmarked elsewhere shows here once the index has read it.
        stopWatching =
            getActiveGraphIndex()?.onUpdated(() => {
                clearTimeout(timer);
                timer = setTimeout(() => void refresh(), 300);
            }) ?? (() => {});
    });
    onDestroy(() => {
        clearTimeout(timer);
        stopWatching();
    });
</script>

<div class="flex h-full flex-col gap-3 overflow-hidden p-4" data-testid="mind-maps-view">
    <form class="grid gap-1.5" onsubmit={create}>
        <label class="gk-label" for="{uid}-name">New mind map</label>
        <div class="flex flex-wrap items-center gap-2">
            <input
                id="{uid}-name"
                class="gk-input min-w-40 flex-1"
                placeholder="Name"
                autocomplete="off"
                bind:this={nameField}
                bind:value={newName}
                oninput={() => (createError = null)}
                aria-invalid={createError !== null}
                aria-describedby={createError ? `${uid}-error` : undefined}
                data-testid="mind-map-list-name"
            />
            <button type="submit" class="gk-button gk-button--primary" disabled={creating} data-testid="mind-map-list-create">Create</button>
            <button type="button" class="gk-button" disabled={creating} onclick={() => opmlInput?.click()} data-tooltip="Make a mind map from an OPML file another tool exported" aria-description="Make a mind map from an OPML file another tool exported">Import OPML</button>
            <input
                type="file"
                accept=".opml,.xml,text/x-opml,text/xml,application/xml"
                hidden
                bind:this={opmlInput}
                data-testid="mind-map-list-opml"
                onchange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void importOpml(file);
                }}
            />
        </div>
        {#if createError}
            <p class="gk-error" id="{uid}-error" role="alert">{createError}</p>
        {/if}
    </form>

    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <FilterInput
            value={filter}
            ontext={(text) => (filter = text)}
            onclear={() => (filter = "")}
            class="min-w-40 flex-1"
            placeholder="Filter by name…"
            aria-label="Filter mind maps by name"
            data-testid="mind-maps-filter"
        />
        {#if names}
            <span class="shrink-0 text-sm text-(--gk-text-subtle) tabular-nums">{rows.length} of {names.length}</span>
        {/if}
    </div>

    <ul class={["min-h-0 flex-1 overflow-y-auto", names && rows.length > 0 && "lib-maps-grid"]} data-testid="mind-maps-list">
        {#if failed}
            <li class="px-2 py-3 text-sm text-(--gk-text-muted)" role="alert">
                The list of mind maps could not be read.
                <button type="button" class="gk-button gk-button--small ml-2" onclick={() => void refresh()}>Try again</button>
            </li>
        {:else if names === null}
            <li class="px-2 py-3 text-sm text-(--gk-text-subtle)" aria-busy="true">Finding mind maps…</li>
        {:else}
            {#each rows as map (map.concept)}
                {@const picture = pictures.get(map.concept)}
                <li class="lib-map-card" {@attach drawnWhenSeen(map.concept)}>
                    <button type="button" data-testid="mind-map-list-row" {@attach menuTarget(map.concept)} onclick={() => open(map.concept)} class="lib-map-open">
                        <span class="lib-map-thumb" data-testid="mind-map-list-thumbnail" data-drawn={picture ? "" : undefined}>
                            {#if picture}
                                <MapThumbnail {picture} />
                            {:else}
                                <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                                {@html iconSvg("mindmap", { size: 24 })}
                            {/if}
                        </span>
                        <span class="lib-map-name">{map.concept}</span>
                    </button>
                    <button type="button" class="gk-icon-button lib-map-menu size-7 pointer-coarse:size-11" aria-label="Actions for {map.concept}" aria-haspopup="menu" data-tooltip="Actions for {map.concept}" onclick={(event) => openMenu(event, map.concept)}>
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
                        {@html iconSvg("more")}
                    </button>
                </li>
            {:else}
                <li class="px-2 py-3 text-sm text-(--gk-text-subtle)" data-testid="mind-maps-empty">
                    {names.length === 0
                        ? "No mind maps yet. Create one above, or open any page as a mind map from its tab's menu."
                        : `Nothing matches "${filter}".`}
                </li>
            {/each}
        {/if}
    </ul>
</div>

<style>
    /* Cards in as many columns as fit, each wide enough to tell one map from another. */
    .lib-maps-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
        align-content: start;
        gap: 0.75rem;
        padding: 0.125rem;
    }
    .lib-map-card {
        position: relative;
    }
    .lib-map-open {
        display: grid;
        gap: 0.375rem;
        width: 100%;
        padding: 0.5rem;
        border: 1px solid var(--gk-border-soft);
        border-radius: 0.625rem;
        background: var(--gk-surface-1);
        text-align: left;
        touch-action: manipulation;
        user-select: none;
        cursor: pointer;
    }
    .lib-map-open:hover {
        border-color: var(--gk-border-strong);
        background: var(--gk-surface-2);
    }
    .lib-map-open:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: 2px;
    }
    /* The map in small, on the canvas's own surface, in the shape of a wide screen. */
    .lib-map-thumb {
        display: grid;
        place-items: center;
        aspect-ratio: 16 / 10;
        padding: 0.5rem;
        border-radius: 0.375rem;
        background: var(--gk-surface-0);
        color: var(--gk-text-subtle);
        overflow: hidden;
    }
    .lib-map-name {
        /* Room for the card's menu button at its right. */
        padding-right: 1.75rem;
        overflow: hidden;
        font-size: 0.875rem;
        color: var(--gk-text-strong);
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .lib-map-menu {
        position: absolute;
        right: 0.25rem;
        bottom: 0.25rem;
    }
</style>
