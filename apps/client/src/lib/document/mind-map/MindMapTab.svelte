<script lang="ts">
    /**
     * A [[Mind Map]]'s tab: the map of its page (`MindMapView.svelte`), or, where the graph holds no
     * such page, a note that says so with the way out. A tab kept from another day can name a page
     * that was deleted or renamed since, on this device or another, and an address can name one that
     * never was. The map itself opens its page as it is made, so a page that is not there would stop
     * the whole arrangement from being put back, and with it the graph from opening.
     */
    import { getActiveLayoutController, type ViewProps } from "#lib/layout/index.js";
    import { untrack } from "svelte";

    import { getActiveDocumentStore } from "../active-store";
    import { DocumentNotFoundError } from "../types";
    import MindMapView from "./MindMapView.svelte";

    const { view, panelId, visibility }: ViewProps = $props();
    const target = untrack(() => view.target);

    /** Whether the graph holds the page. Any other fault of opening it is the map's own to report. */
    function pageIsThere(): boolean {
        try {
            getActiveDocumentStore().open(target);
            return true;
        } catch (error) {
            if (error instanceof DocumentNotFoundError) return false;
            throw error;
        }
    }
    let there = $state(pageIsThere());

    // A page another device made may not have arrived when the tab is put back: it is looked for
    // again while the note shows, and the map takes its place when it is there.
    $effect(() => {
        if (there) return;
        const again = setInterval(() => (there = pageIsThere()), 2000);
        return () => clearInterval(again);
    });
</script>

{#if there}
    <MindMapView {view} {panelId} {visibility} />
{:else}
    <div class="mm-gone" data-testid="mind-map-gone" role="status">
        <p>{target} is not in this graph, so there is no mind map to draw. The page may have been deleted or renamed.</p>
        <button type="button" class="gk-button gk-button--primary" onclick={() => getActiveLayoutController().closeView(view)}>Close this tab</button>
    </div>
{/if}

<style>
    .mm-gone {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.75rem;
        padding: 2rem;
        color: var(--gk-text-muted);
    }
</style>
