<script lang="ts">
    /**
     * The More menu of a [[Mind Map]]'s toolbar: print the map, save its outline as OPML, and remove
     * what makes the page a mind map. Removing is said in full before it is done, since it takes the
     * map's hand-set positions, [[Connector]]s and [[Pen Line]]s with it: one Undo puts them back.
     */
    import { iconSvg } from "#lib/surface/icons.js";

    import type { MapParts } from "./map-records";

    let {
        marked,
        parts,
        onprint,
        onexport,
        onremove,
    }: {
        /** Whether the page is marked as a Mind Map, or holds anything of one. */
        marked: boolean;
        /** What the map holds beyond its outline. */
        parts: MapParts;
        onprint: () => void;
        onexport: () => void;
        onremove: () => void;
    } = $props();

    let open = $state(false);
    let confirming = $state(false);
    let button = $state<HTMLButtonElement>();
    let menu = $state<HTMLDivElement>();
    const menuId = $props.id();

    function close(refocus = true): void {
        open = false;
        confirming = false;
        if (refocus) button?.focus();
    }

    /** A row's action runs and the menu closes. */
    function run(action: () => void): void {
        close();
        action();
    }

    /** "2 pen lines, 1 connector and 1 hand-set position", naming only what there is. */
    const held = $derived.by(() => {
        const named = [
            [parts.inks, "pen line", "pen lines"],
            [parts.links, "connector", "connectors"],
            [parts.places, "hand-set position", "hand-set positions"],
            [parts.stacks, "front or back setting", "front or back settings"],
            [parts.fills, "node colour", "node colours"],
            [parts.icons, "node icon", "node icons"],
        ] as const;
        const some = named.filter(([count]) => count > 0).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);
        return some.length <= 1 ? (some[0] ?? "") : `${some.slice(0, -1).join(", ")} and ${some.at(-1)}`;
    });
</script>

<svelte:window
    onpointerdown={(event) => {
        if (open && event.target instanceof Node && !menu?.contains(event.target) && !button?.contains(event.target)) close(false);
    }}
/>

<div class="mm-more">
    <button type="button" class="gk-icon-button" aria-label="More" data-tooltip="More" aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} bind:this={button} onclick={() => (open ? close() : (open = true))} data-testid="mind-map-more">
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
        {@html iconSvg("more", { size: 16 })}
    </button>
    {#if open}
        <div
            id={menuId}
            class="gk-menu mm-more-menu"
            role="menu"
            tabindex="-1"
            aria-label="More for this mind map"
            bind:this={menu}
            onkeydown={(event) => {
                if (event.key !== "Escape") return;
                event.stopPropagation();
                close();
            }}
            data-testid="mind-map-more-menu"
        >
            <!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {#if confirming}
                <div class="mm-more-confirm" role="alertdialog" aria-label="Remove as mind map">
                    <p>This removes {held} from the page, and keeps its blocks. Undo puts them back.</p>
                    <div class="mm-more-buttons">
                        <button type="button" class="gk-button gk-button--small" onclick={() => (confirming = false)}>Cancel</button>
                        <button type="button" class="gk-button gk-button--danger gk-button--small" onclick={() => run(onremove)} data-testid="mind-map-remove-confirm">Remove</button>
                    </div>
                </div>
            {:else}
                <button type="button" class="gk-menu-item" role="menuitem" onclick={() => run(onprint)}>{@html iconSvg("pdf-print", { size: 16 })}Print</button>
                <button type="button" class="gk-menu-item" role="menuitem" onclick={() => run(onexport)}>{@html iconSvg("download", { size: 16 })}Export as OPML</button>
                {#if marked}
                    <hr class="gk-menu-separator" />
                    <button type="button" class="gk-menu-item" role="menuitem" onclick={() => (held === "" ? run(onremove) : (confirming = true))} data-testid="mind-map-remove">{@html iconSvg("trash", { size: 16 })}Remove as mind map</button>
                {/if}
            {/if}
            <!-- eslint-enable svelte/no-at-html-tags -->
        </div>
    {/if}
</div>

<style>
    .mm-more {
        position: relative;
        flex: none;
    }
    .mm-more-menu {
        position: absolute;
        right: 0;
        top: calc(100% + 0.25rem);
        z-index: 20;
        width: max-content;
        max-width: min(20rem, 90vw);
    }
    .mm-more-confirm {
        display: grid;
        gap: 0.5rem;
        padding: 0.5rem 0.75rem;
        font-size: 0.875rem;
        color: var(--gk-text-default);
    }
    .mm-more-buttons {
        display: flex;
        justify-content: flex-end;
        gap: 0.5rem;
    }
</style>
