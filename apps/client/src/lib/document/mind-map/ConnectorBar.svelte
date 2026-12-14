<script lang="ts">
    /**
     * The selected [[Connector]]'s actions on a [[Mind Map]], in a bar that stands over its label's
     * place on the line: its label, dashed or solid, curved or straight, an arrow at either end, and
     * Delete. While the label is typed the bar holds its field, and Done.
     */
    import { helpForKey } from "#lib/surface/control-help.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import MapBar from "./MapBar.svelte";
    import type { MapLink } from "./map-links";
    import type { changeLink } from "./map-records";

    let {
        x,
        y,
        link,
        draft = $bindable(),
        width = $bindable(0),
        height = $bindable(0),
        onchange,
        onarrow,
        onsave,
        onleave,
        ondelete,
    }: {
        /** Where the bar's top left corner stands in the View. */
        x: number;
        y: number;
        /** The Connector selected. */
        link: MapLink;
        /** The Connector's label being typed, or null. */
        draft: string | null;
        width?: number;
        height?: number;
        /** The Connector's line, path or ends changed. */
        onchange: (patch: Parameters<typeof changeLink>[2]) => void;
        /** The arrow at the Connector's `end` or `start` put on, or taken off. */
        onarrow: (at: "end" | "start") => void;
        /** The label typed is the Connector's. */
        onsave: () => void;
        /** The label's field was left with Escape: the keyboard goes back to the map. */
        onleave: () => void;
        ondelete: () => void;
    } = $props();

    const icon = (name: string, size = 16) => iconSvg(name, { size });
</script>

<MapBar {x} {y} label="Connector" testid="mind-map-link-actions" bind:width bind:height>
    {#if draft !== null}
        <form
            class="mm-label-form"
            onsubmit={(event) => {
                event.preventDefault();
                onsave();
            }}
        >
            <!-- The field opens because its button was pressed: the keyboard goes into it. -->
            <input class="gk-input gk-input--small" aria-label="Label" placeholder="Label" bind:value={draft} {@attach (field: HTMLInputElement) => field.focus()} onkeydown={(event) => event.key === "Escape" && ((draft = null), event.stopPropagation(), onleave())} data-testid="mind-map-link-label" />
            <button type="submit" class="gk-button gk-button--primary gk-button--small">Done</button>
        </form>
    {:else}
        <!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
        <button type="button" class="gk-icon-button" aria-label="Label" data-tooltip={link.label ? "Change the label" : "Add a label"} aria-description={link.label ? "Change the label" : "Add a label"} onclick={() => (draft = link.label)}>{@html icon("pdf-select")}</button>
        <button type="button" class="gk-icon-button" aria-label="Dashed" data-tooltip="Dashed line" aria-description="Dashed line" aria-pressed={link.line === "dashed"} onclick={() => onchange({ line: link.line === "dashed" ? "solid" : "dashed" })}>{@html icon("line-dashed")}</button>
        <button type="button" class="gk-icon-button" aria-label="Curved" data-tooltip="Curved line" aria-description="Curved line" aria-pressed={link.path === "curved"} onclick={() => onchange({ path: link.path === "curved" ? "straight" : "curved" })}>{@html icon("line-curved")}</button>
        <button type="button" class="gk-icon-button" aria-label="Arrow at the end" data-tooltip="Arrow at the end" aria-pressed={link.ends === "end" || link.ends === "both"} onclick={() => onarrow("end")}>{@html icon("arrow-right")}</button>
        <button type="button" class="gk-icon-button" aria-label="Arrow at the start" data-tooltip="Arrow at the start" aria-pressed={link.ends === "start" || link.ends === "both"} onclick={() => onarrow("start")}>{@html icon("arrow-left")}</button>
        <span class="mm-bar-divider"></span>
        <button type="button" class="gk-icon-button" aria-label="Delete" {...helpForKey("Delete this connector", "Backspace")} onclick={ondelete}>{@html icon("trash")}</button>
        <!-- eslint-enable svelte/no-at-html-tags -->
    {/if}
</MapBar>

<style>
    .mm-label-form {
        display: flex;
        align-items: center;
        gap: 0.375rem;
    }
    .mm-label-form input {
        width: 12rem;
    }
</style>
