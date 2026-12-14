<script lang="ts">
    /**
     * The selected [[Node]]'s actions on a [[Mind Map]], in a bar that stands by the Node: for a finger
     * and a pen as much as a mouse, since a tablet has no Tab key. While the Node is typed in the bar
     * is the same, with Done in place of Edit: a Node just made is given a picture, a colour or an
     * icon as it is given words, in any order, and need have no words at all.
     *
     * While the Node is typed in, a press on Add under or on a colour keeps the keyboard where it is,
     * so the on-screen keyboard stays up and the caret stays in the words. Attach and Icon open
     * something that takes the keyboard, and hand it back to the words when they close.
     *
     * On a phone the bar holds eight buttons with no room between them, which is what fits across the
     * screen at a finger's size: Fold and Reset position give way to More, which raises the Node's
     * menu, where they are with every other action of the Node.
     *
     * Colour opens the ready-made colours in the bar's own place: the pastels Graph Settings offers
     * for a toolbar, and none, which gives the Node back the look its place in the tree has. Icon
     * opens the icons a Node can carry (`IconPicker.svelte`), which stand where the bar did.
     */
    import { PRESENCE_PALETTE } from "#lib/sync/presence-identity.js";
    import { helpForKey } from "#lib/surface/control-help.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import MapBar from "./MapBar.svelte";

    let {
        x,
        y,
        editing,
        parent,
        folded,
        placed,
        colour,
        colouring,
        compact,
        width = $bindable(0),
        height = $bindable(0),
        onedit,
        onunder,
        onfold,
        onconnect,
        onattach,
        onreset,
        oncolouring,
        oncolour,
        onicon,
        onmore,
        ondelete,
        ondone,
    }: {
        /** Where the bar's top left corner stands in the View. */
        x: number;
        y: number;
        /** The Node is being typed in. */
        editing: boolean;
        /** The Node has Nodes under it, so it can fold. */
        parent: boolean;
        folded: boolean;
        /** The Node was put where it is by hand. */
        placed: boolean;
        /** The colour the Node is filled with, or null when it has none of its own. */
        colour: string | null;
        /** Whether the bar shows the colours to choose from, in place of its actions. */
        colouring: boolean;
        /** A phone's View: the bar is as narrow as its buttons, and More stands for the actions that do not fit. */
        compact: boolean;
        width?: number;
        height?: number;
        onedit: () => void;
        onunder: () => void;
        onfold: () => void;
        onconnect: () => void;
        onattach: () => void;
        onreset: () => void;
        /** The colours were opened, or closed. */
        oncolouring: (open: boolean) => void;
        /** A colour was chosen: `#rrggbb`, or null for none. */
        oncolour: (colour: string | null) => void;
        /** Open the icons to choose from. */
        onicon: () => void;
        /** Raise the Node's menu at `anchor`, the button pressed. */
        onmore: (anchor: HTMLElement) => void;
        ondelete: () => void;
        ondone: () => void;
    } = $props();

    /** A press that leaves the focus, and so the on-screen keyboard, where it is. */
    const keepFocus = (event: Event) => event.preventDefault();
    /** The same, while the Node is typed in: a colour, a fold or a place changes nothing about where the caret is. On a selected Node the button takes the keyboard, as any button does. */
    const keepWords = (event: Event) => {
        if (editing) event.preventDefault();
    };
    /**
     * The colours take the keyboard when the button that opened them had it: that button is gone with
     * the bar's actions, and the keyboard would be on nothing. It goes to the colour the Node has, or
     * to No colour. A press with a pointer on a Node being typed in left the keyboard in its words,
     * and it stays there.
     */
    const takeKeyboard = (colours: HTMLElement) => {
        const on = document.activeElement;
        if (on && on !== document.body) return;
        (colours.querySelector<HTMLElement>('[aria-pressed="true"]') ?? colours.querySelector<HTMLElement>("button"))?.focus();
    };
    const icon = (name: string) => iconSvg(name, { size: 16 });
</script>

<!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
<MapBar {x} {y} label="Node" testid="mind-map-node-actions" {compact} bind:width bind:height>
    {#if colouring}
        <div class="mm-colours" role="group" aria-label="Node colour" data-testid="mind-map-node-colours" {@attach takeKeyboard}>
            <button type="button" class="mm-swatch mm-swatch--none" aria-label="No colour" data-tooltip="No colour" aria-pressed={colour === null} onmousedown={keepWords} onclick={() => oncolour(null)}></button>
            {#each PRESENCE_PALETTE as swatch (swatch.color)}
                <button type="button" class="mm-swatch" style:background-color={swatch.color} aria-label={swatch.label} data-tooltip={swatch.label} aria-pressed={colour === swatch.color} data-color={swatch.color} onmousedown={keepWords} onclick={() => oncolour(swatch.color)}></button>
            {/each}
        </div>
        <span class="mm-bar-divider"></span>
        <button type="button" class="gk-icon-button" aria-label="Close the colours" data-tooltip="Close the colours" onmousedown={keepWords} onclick={() => oncolouring(false)}>{@html icon("close")}</button>
    {:else}
    {#if editing}
        <!-- Done stands where Edit does: the Node's words are open, and this closes them. -->
        <button type="button" class="gk-button gk-button--primary gk-button--small mm-done" {...helpForKey("Finish typing", "Escape")} onclick={ondone}>Done</button>
    {:else}
        <button type="button" class="gk-icon-button" aria-label="Edit" {...helpForKey("Edit the words", "F2")} onclick={onedit}>{@html icon("pdf-select")}</button>
    {/if}
    <button type="button" class="gk-icon-button" aria-label="Add under" {...helpForKey("Add a node under this one", "Tab")} onmousedown={keepFocus} onclick={onunder}>{@html icon("node-child")}</button>
    <button type="button" class="gk-icon-button" aria-label="Attach" data-tooltip="Attach a picture or a file" aria-description="Attach a picture or a file" onclick={onattach}>{@html icon("image")}</button>
    <button type="button" class="gk-icon-button" aria-label="Connect" data-tooltip="Connect this node to another" aria-description="Connect this node to another" onclick={onconnect}>{@html icon("connector")}</button>
    <button type="button" class="gk-icon-button" aria-label="Colour" data-tooltip="Colour this node" aria-description="Colour this node" onmousedown={keepWords} onclick={() => oncolouring(true)}><span class={["mm-swatch mm-swatch--small", colour === null && "mm-swatch--none"]} style:background-color={colour}></span></button>
    <button type="button" class="gk-icon-button" aria-label="Icon" data-tooltip="Give this node an icon" aria-description="Give this node an icon" aria-haspopup="dialog" onclick={onicon}>{@html icon("node-icon")}</button>
    {#if compact}
        <button type="button" class="gk-icon-button" aria-label="More" data-tooltip="More for this node" aria-description="More for this node" aria-haspopup="menu" onclick={(event) => onmore(event.currentTarget)}>{@html icon("more")}</button>
    {:else if parent}
        <button type="button" class="gk-icon-button" aria-label={folded ? "Unfold" : "Fold"} data-tooltip={folded ? "Show the nodes under this one" : "Hide the nodes under this one"} aria-description={folded ? "Show the nodes under this one" : "Hide the nodes under this one"} onmousedown={keepWords} onclick={onfold}>{@html icon(folded ? "tree-closed" : "fold")}</button>
    {/if}
    {#if placed && !compact}
        <button type="button" class="gk-icon-button" aria-label="Reset position" data-tooltip="Put this node back in line" aria-description="Put this node back in line" onmousedown={keepWords} onclick={onreset}>{@html icon("reset")}</button>
    {/if}
    {#if !compact}
        <span class="mm-bar-divider"></span>
    {/if}
    <button type="button" class="gk-icon-button" aria-label="Delete" {...helpForKey("Delete this node and the nodes under it", "Backspace")} onclick={ondelete}>{@html icon("trash")}</button>
    {/if}
</MapBar>

<style>
    .mm-colours {
        display: flex;
        align-items: center;
        gap: 0.375rem;
        padding-inline: 0.25rem;
    }
    /* A colour to choose: a 24px disc, and a finger's size on a touch screen. The chosen one has a ring. */
    .mm-swatch {
        flex: none;
        width: 1.5rem;
        height: 1.5rem;
        padding: 0;
        border: 1px solid var(--gk-border-strong);
        border-radius: 9999px;
        cursor: pointer;
    }
    .mm-swatch[aria-pressed="true"] {
        outline: 2px solid var(--gk-text-strong);
        outline-offset: 1px;
    }
    /* No colour: the canvas's own surface, struck through. */
    .mm-swatch--none {
        background: linear-gradient(to top right, transparent calc(50% - 1px), var(--gk-text-muted) calc(50% - 1px), var(--gk-text-muted) calc(50% + 1px), transparent calc(50% + 1px)), var(--gk-surface-0);
    }
    /* The disc on the bar's own Colour button. */
    .mm-swatch--small {
        display: block;
        width: 1rem;
        height: 1rem;
        cursor: inherit;
    }
    /* On a touch screen the nine fit a phone's width with the button that closes them: 28px discs, each with a finger's reach round it. */
    @media (pointer: coarse) {
        .mm-colours {
            gap: 0.25rem;
            padding-inline: 0;
        }
        .mm-swatch:not(.mm-swatch--small) {
            position: relative;
            width: 1.75rem;
            height: 1.75rem;
        }
        .mm-swatch:not(.mm-swatch--small)::after {
            content: "";
            position: absolute;
            inset: -0.5rem -0.125rem;
        }
    }
</style>
