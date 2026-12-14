<script lang="ts">
    /**
     * The icons a [[Node]] of a [[Mind Map]] can carry, to choose one from: a filter box, No icon, and
     * the icons in their groups. It stands on the canvas by the selected Node, and at the canvas's
     * foot on a phone. The keyboard starts in the filter: the down arrow goes to the icons, the
     * arrows move over them, Enter chooses and Escape closes.
     *
     * Every key pressed in it is its own: the map under it takes none, so Backspace in the filter
     * deletes a letter and no Node.
     */
    import { untrack } from "svelte";

    import { externalLinkNote } from "@appsoftwareltd/etherpk-shared";
    import ExternalLinkMark from "@appsoftwareltd/etherpk-shared/external-link-mark";

    import FilterInput from "#lib/components/FilterInput.svelte";
    import { linkOpening } from "#lib/native/links.js";
    import { START_AGAIN } from "#lib/native/place.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { gridNeighbour, isGridKey } from "./icons/icon-grid";
    import NodeIconSvg from "./icons/NodeIconSvg.svelte";
    import { filterIcons, iconLabel, type NodeIconTable, PICKER_HEIGHT } from "./icons/node-icons";

    let {
        x,
        y,
        compact,
        table,
        failed,
        current,
        width = $bindable(0),
        height = $bindable(0),
        onpick,
        onclose,
    }: {
        /** Where the picker's top left corner stands in the View. */
        x: number;
        y: number;
        /** A phone's View: the picker is as wide as the canvas. */
        compact: boolean;
        /** The icons, or null while they are on their way. */
        table: NodeIconTable | null;
        /** The icons could not be loaded. */
        failed: boolean;
        /** The name of the icon the Node carries, or null. */
        current: string | null;
        width?: number;
        height?: number;
        /** An icon was chosen by its name, or null for none. */
        onpick: (name: string | null) => void;
        onclose: () => void;
    } = $props();

    /** How the licences link opens, said to a screen reader: in a new tab, or in the browser from a Native App. */
    const licencesLinkNote = externalLinkNote(linkOpening("new-tab"));

    let filter = $state("");
    let input = $state<HTMLInputElement>();
    let grid = $state<HTMLDivElement>();
    const groups = $derived(table ? filterIcons(table, filter) : []);
    const shown = $derived(groups.flatMap((group) => group.icons));
    /** The one icon the Tab key stops on: the Node's own when it is shown, else the first. */
    const tabStop = $derived(current !== null && shown.includes(current) ? current : shown[0]);

    $effect(() => {
        // The keyboard starts in the filter as the picker opens.
        input?.focus();
    });

    /**
     * What the filter held when Enter was pressed in it before the icons had come: the first icon it
     * finds is chosen once they do, as if Enter were pressed then. A person who knows the name types
     * it and presses Enter faster than the icons load the first time. Typing on gives it up. Not
     * state: nothing is drawn from it.
     */
    let awaited: string | null = null;
    $effect(() => {
        // The icons arriving is an event the picker hears of through `table`: there is no handler to choose from.
        if (table === null) return;
        untrack(() => {
            const typed = awaited;
            awaited = null;
            if (typed !== null && typed === filter && shown.length > 0) onpick(shown[0]);
        });
    });

    const choices = () => [...(grid?.querySelectorAll<HTMLButtonElement>("[data-icon-choice]") ?? [])];

    /** A key in the filter: the down arrow goes to the icons, and Enter chooses the first one the filter found. */
    function onFilterKey(event: KeyboardEvent): void {
        if (event.key === "ArrowDown") {
            event.preventDefault();
            (choices().find((each) => each.dataset.iconChoice === tabStop) ?? choices()[0])?.focus();
        } else if (event.key === "Enter" && filter.trim() !== "") {
            enterInFilter(event);
        }
    }

    /** Enter in a filter with words: the first icon found is chosen, now or once the icons have come. Where it finds none, or the icons failed, the key is left alone. */
    function enterInFilter(event: KeyboardEvent): void {
        const coming = table === null && !failed;
        if (!coming && shown.length === 0) return;
        event.preventDefault();
        if (coming) awaited = filter;
        else onpick(shown[0]);
    }

    /** An arrow key, Home or End on an icon: the keyboard moves to the icon that key leads to, by where the icons are drawn. */
    function onIconKey(event: KeyboardEvent, on: Element): void {
        if (!isGridKey(event.key) || !(on instanceof HTMLButtonElement) || on.dataset.iconChoice === undefined) return;
        event.preventDefault();
        const all = choices();
        const spots = all.map((each) => {
            const box = each.getBoundingClientRect();
            return { x: box.left, y: box.top };
        });
        all[gridNeighbour(spots, all.indexOf(on), event.key)]?.focus();
    }

    function onKey(event: KeyboardEvent): void {
        // The map under the picker takes none of its keys.
        event.stopPropagation();
        if (event.key === "Escape") {
            event.preventDefault();
            return onclose();
        }
        const on = event.target as Element;
        if (on === input) onFilterKey(event);
        else onIconKey(event, on);
    }
</script>

<!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
<!-- The dialog keeps the keys pressed in it, and a wheel turned over it, from the map under it. -->
<div
    class={["mm-icon-picker", compact && "mm-icon-picker--compact"]}
    role="dialog"
    aria-label="Node icon"
    tabindex="-1"
    data-testid="mind-map-icon-picker"
    style="transform: translate({Math.round(x)}px, {Math.round(y)}px)"
    style:--mm-picker-height="{compact ? PICKER_HEIGHT.compact : PICKER_HEIGHT.wide}px"
    bind:offsetWidth={width}
    bind:offsetHeight={height}
    onkeydown={onKey}
    onwheel={(event) => event.stopPropagation()}
>
    <div class="mm-icon-picker-head">
        <FilterInput class="mm-icon-filter" value={filter} ontext={(text) => ((filter = text), (awaited = null))} onclear={() => ((filter = ""), input?.focus())} bind:input phone={compact} placeholder="Filter icons" aria-label="Filter icons" data-testid="mind-map-icon-filter" />
        <button type="button" class="gk-button gk-button--small" aria-pressed={current === null} data-testid="mind-map-icon-none" onclick={() => onpick(null)}>No icon</button>
        <button type="button" class="gk-icon-button" aria-label="Close the icons" data-tooltip="Close the icons" onclick={onclose}>{@html iconSvg("close", { size: 16 })}</button>
    </div>
    <div class="mm-icon-picker-body" bind:this={grid}>
        {#if failed}
            <!-- A browser does not fetch a part of the app again once the fetch has failed, so there is nothing here to press: the way on is to start the app again. -->
            <p class="mm-icon-picker-note" role="alert" data-testid="mind-map-icon-failed">The icons could not be loaded. Check your connection, then {START_AGAIN.charAt(0).toLowerCase() + START_AGAIN.slice(1)}.</p>
        {:else if !table}
            <p class="mm-icon-picker-note" role="status">Loading the icons…</p>
        {:else if shown.length === 0}
            <p class="mm-icon-picker-note" role="status" data-testid="mind-map-icon-no-match">No icon matches “{filter.trim()}”.</p>
        {:else}
            {#each groups as group (group.name)}
                <div class="mm-icon-group" role="group" aria-label={group.name}>
                    <h3 class="mm-icon-group-name">{group.name}</h3>
                    <div class="mm-icon-grid">
                        {#each group.icons as name (name)}
                            {@const label = iconLabel(name, table.icons[name])}
                            <button type="button" class="mm-icon-choice" tabindex={name === tabStop ? 0 : -1} aria-label={label} data-tooltip={label} aria-pressed={name === current} data-icon-choice={name} onclick={() => onpick(name)}>
                                <NodeIconSvg icon={table.icons[name]} size={table.icons[name].draw === "fill" ? 20 : 24} />
                            </button>
                        {/each}
                    </div>
                </div>
            {/each}
            <!-- The drawings are other people's: their licences, as the app serves them. -->
            <p class="mm-icon-picker-foot">
                <a href="/third-party-notices.txt" target="_blank" rel="noopener noreferrer" aria-describedby="mind-map-icon-licences-note" class="gk-link" data-testid="mind-map-icon-licences">Icon licences<ExternalLinkMark newTab /></a>
                <span id="mind-map-icon-licences-note" hidden>{licencesLinkNote}</span>
            </p>
        {/if}
    </div>
</div>

<style>
    .mm-icon-picker {
        position: absolute;
        left: 0;
        top: 0;
        z-index: 5;
        display: flex;
        flex-direction: column;
        width: 21.5rem;
        height: min(var(--mm-picker-height), calc(100% - 1rem));
        border: 1px solid var(--gk-menu-border);
        border-radius: 0.75rem;
        background: var(--gk-menu-bg);
        box-shadow: var(--gk-menu-shadow);
        color: var(--gk-text-default);
        cursor: default;
        user-select: none;
        -webkit-user-select: none;
    }
    /* On a phone: as wide as the canvas, at its foot, where a thumb reaches it. */
    .mm-icon-picker--compact {
        width: calc(100% - 1rem);
        height: min(var(--mm-picker-height), calc(100% - 1rem));
    }
    .mm-icon-picker-head {
        display: flex;
        flex: none;
        align-items: center;
        gap: 0.5rem;
        padding: 0.5rem;
        border-bottom: 1px solid var(--gk-surface-2);
    }
    .mm-icon-picker-head :global(.mm-icon-filter) {
        flex: 1;
        min-width: 0;
    }
    .mm-icon-picker-body {
        flex: 1;
        min-height: 0;
        padding: 0.25rem 0.5rem 0.5rem;
        overflow-y: auto;
        overscroll-behavior: contain;
        /* The canvas round it takes no touch of its own: here a finger scrolls the icons. */
        touch-action: pan-y;
    }
    .mm-icon-picker-foot {
        margin: 0;
        padding: 0.75rem 0.25rem 0.5rem;
        font-size: 0.875rem;
    }
    .mm-icon-picker-note {
        margin: 0;
        padding: 0.75rem 0.25rem;
        color: var(--gk-text-muted);
        font-size: 0.875rem;
    }
    .mm-icon-group-name {
        margin: 0;
        padding: 0.5rem 0.25rem 0.25rem;
        color: var(--gk-text-muted);
        font-size: 0.875rem;
        font-weight: 600;
    }
    .mm-icon-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, 2.25rem);
        gap: 0.125rem;
    }
    /* One icon to choose: a 36px square, and a finger's 44px on a touch screen. The Node's own is ringed. */
    .mm-icon-choice {
        display: grid;
        place-items: center;
        width: 2.25rem;
        height: 2.25rem;
        padding: 0;
        border: 0;
        border-radius: 0.5rem;
        background: transparent;
        color: var(--gk-text-default);
        cursor: pointer;
    }
    .mm-icon-choice:hover {
        background: var(--gk-menu-hover);
        color: var(--gk-text-strong);
    }
    .mm-icon-choice:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: -2px;
    }
    .mm-icon-choice[aria-pressed="true"] {
        outline: 2px solid var(--gk-text-strong);
        outline-offset: -2px;
        color: var(--gk-text-strong);
    }
    @media (pointer: coarse) {
        .mm-icon-grid {
            grid-template-columns: repeat(auto-fill, 2.75rem);
        }
        .mm-icon-choice {
            width: 2.75rem;
            height: 2.75rem;
        }
    }
</style>
