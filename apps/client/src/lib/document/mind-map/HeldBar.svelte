<script lang="ts">
    /**
     * The actions of what the lasso holds on a [[Mind Map]], in a bar that stands over it: to the
     * front or the back, a copy of the [[Pen Line]]s held, and Delete. With a [[Node]] held the bar is
     * the selection's, and Delete takes the Nodes with what is under them.
     */
    import { helpForKey } from "#lib/surface/control-help.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import MapBar from "./MapBar.svelte";

    let {
        x,
        y,
        nodes,
        lines,
        width = $bindable(0),
        height = $bindable(0),
        onstack,
        onduplicate,
        ondelete,
    }: {
        /** Where the bar's top left corner stands in the View. */
        x: number;
        y: number;
        /** Whether a Node is held. */
        nodes: boolean;
        /** Whether a Pen Line is held. */
        lines: boolean;
        width?: number;
        height?: number;
        /** What is held put in front of everything else on the map, or behind it. */
        onstack: (to: "front" | "back") => void;
        /** A copy of the Pen Lines held. */
        onduplicate: () => void;
        ondelete: () => void;
    } = $props();

    const icon = (name: string, size = 16) => iconSvg(name, { size });
</script>

<MapBar {x} {y} label={nodes ? "Selection" : "Pen lines"} testid="mind-map-ink-actions" bind:width bind:height>
    <!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
    <button type="button" class="gk-icon-button" aria-label="Bring to front" data-tooltip="Bring to the front" aria-description="Draw this in front of everything else on the map" onclick={() => onstack("front")}>{@html icon("to-front")}</button>
    <button type="button" class="gk-icon-button" aria-label="Send to back" data-tooltip="Send to the back" aria-description="Draw this behind everything else on the map" onclick={() => onstack("back")}>{@html icon("to-back")}</button>
    {#if lines}
        <button type="button" class="gk-icon-button" aria-label="Duplicate" data-tooltip={nodes ? "Duplicate the pen lines" : "Duplicate"} aria-description={nodes ? "Duplicate the pen lines" : undefined} onclick={() => onduplicate()}>{@html icon("duplicate")}</button>
        <span class="mm-bar-divider"></span>
    {/if}
    <button type="button" class="gk-icon-button" aria-label="Delete" {...helpForKey(nodes ? "Delete these nodes, the nodes under them and these pen lines" : "Delete these pen lines", "Backspace")} onclick={ondelete}>{@html icon("trash")}</button>
    <!-- eslint-enable svelte/no-at-html-tags -->
</MapBar>
