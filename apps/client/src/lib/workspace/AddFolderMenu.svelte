<script lang="ts">
    /**
     * The Graphs tab's Folder button: a menu of the two things a folder on this device can be added
     * as, a Folder Graph or a Plain Folder. The choice is made before the folder is chosen, so a
     * folder that fits it opens with nothing asked (chosen-folder-route.ts). The plus says the
     * button adds to the lists under it: a folder already listed is opened from its row.
     *
     * A click or Enter opens the menu on its first item. The arrow keys, Home and End move between
     * the items, Escape closes it and returns the focus to the button, and a press or a focus
     * anywhere else closes it.
     */
    import { tick } from "svelte";

    import { iconSvg } from "#lib/surface/icons.js";

    import { menuStep } from "./menu-step";

    const {
        onchoose,
    }: {
        /** What the folder about to be chosen is added as. */
        onchoose: (intent: "graph" | "plain") => void;
    } = $props();

    let open = $state(false);
    let trigger = $state<HTMLButtonElement>();
    /** The button and its items: a press or a focus inside it leaves the menu open. */
    let box = $state<HTMLElement>();
    const menuId = $props.id();

    function focusOnMount(element: HTMLElement) {
        element.focus();
    }

    async function close() {
        open = false;
        await tick();
        trigger?.focus();
    }

    function choose(intent: "graph" | "plain") {
        open = false;
        trigger?.focus();
        onchoose(intent);
    }

    function onkeydown(event: KeyboardEvent) {
        if (!open) return;
        if (event.key === "Escape") {
            // Escape closes the menu alone, whatever the page it is on would do with the key.
            event.preventDefault();
            event.stopPropagation();
            void close();
            return;
        }
        const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const next = menuStep(event.key, items.indexOf(document.activeElement as HTMLElement), items.length);
        if (next === null) return;
        event.preventDefault();
        items[next].focus();
    }

    function onfocusout(event: FocusEvent) {
        const next = event.relatedTarget;
        if (next instanceof Node && !(event.currentTarget as HTMLElement).contains(next)) open = false;
    }

    /** A press anywhere but the menu and its button closes the menu. */
    function pressOutside(event: PointerEvent) {
        if (open && event.target instanceof Node && !box?.contains(event.target)) open = false;
    }
</script>

<svelte:document onpointerdown={pressOutside} />

<!-- The handlers watch the menu's own controls: the arrow keys, Escape and the focus leaving. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<!-- From 640px the menu hangs from its button. Below that it would run off the right edge, so it
     spans the row of buttons instead (`graphs-actions` is the positioned box there). -->
<div bind:this={box} class="sm:relative" {onkeydown} {onfocusout}>
    <button
        bind:this={trigger}
        type="button"
        data-testid="graphs-add-folder"
        aria-label="New folder"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onclick={() => (open = !open)}
        class="gk-button gk-button--primary"
    >
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
        {@html iconSvg("plus", { size: 12 })}
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the Client's own icon markup (icons.ts) -->
        {@html iconSvg("folder")}
        Folder
        <svg class="h-3.5 w-3.5 shrink-0 motion-safe:transition-transform {open ? 'rotate-180' : ''}" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path
                fill-rule="evenodd"
                d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                clip-rule="evenodd"
            />
        </svg>
    </button>
    {#if open}
        <div id={menuId} role="menu" tabindex="-1" aria-label="New folder" data-testid="graphs-add-folder-menu" class="gk-menu absolute left-0 right-0 top-full z-(--z-menu) mt-1 sm:right-auto sm:w-72">
            <button {@attach focusOnMount} type="button" role="menuitem" data-testid="graphs-open-folder" onclick={() => choose("graph")} class="gk-menu-item flex-col items-start gap-0.5 whitespace-normal text-left">
                <span class="font-medium">Folder Graph</span>
                <span class="text-(--gk-text-muted)">A new or existing folder as an EtherPK Graph (with Wikilinks)</span>
            </button>
            <button type="button" role="menuitem" data-testid="graphs-open-plain-folder" onclick={() => choose("plain")} class="gk-menu-item flex-col items-start gap-0.5 whitespace-normal text-left">
                <span class="font-medium">Plain Folder</span>
                <span class="text-(--gk-text-muted)">Any folder of files, with pure Markdown editing (No Wikilinks)</span>
            </button>
        </div>
    {/if}
</div>
