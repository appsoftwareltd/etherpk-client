<script lang="ts">
    /**
     * The toolbar of a [[Mind Map]]: the zoom, Fit, New node, the tools (the pointer, then what draws
     * and changes [[Pen Line]]s, and the [[Connector]] tool), Undo and Redo. What stands at its right
     * end, the More menu, is the View's to give.
     */
    import type { Snippet } from "svelte";

    import { helpForKey } from "#lib/surface/control-help.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import type { MapTool } from "./pen-tools.svelte";

    const {
        compact,
        zoom,
        tool,
        locked,
        undoable,
        redoable,
        onzoom,
        onfit,
        onnew,
        ontool,
        onundo,
        children,
    }: {
        /** The View is a phone's width: the tools take a second row. */
        compact: boolean;
        /** The camera's zoom, 1 for 100%. */
        zoom: number;
        /** The tool in hand. */
        tool: MapTool;
        /** The map draws nothing of its page and writes nothing to it, so no Node can be made. */
        locked: boolean;
        undoable: boolean;
        redoable: boolean;
        /** Zoom by `factor`, about the middle of the view. */
        onzoom: (factor: number) => void;
        onfit: () => void;
        /** A new Node in the middle of the view. */
        onnew: () => void;
        ontool: (tool: MapTool) => void;
        /** Undo, or with `redo` Redo. */
        onundo: (redo?: boolean) => void;
        /** What stands at the toolbar's right end. */
        children: Snippet;
    } = $props();

    /** The tools of the toolbar, in order: the pointer, then what draws and changes Pen Lines. */
    const TOOLS: readonly { tool: MapTool; icon: string; label: string; help: string }[] = [
        { tool: "select", icon: "select", label: "Select", help: "Select and move nodes" },
        { tool: "pen", icon: "pdf-pen", label: "Pen", help: "Pen" },
        { tool: "highlighter", icon: "pdf-highlighter", label: "Highlighter", help: "Highlighter" },
        { tool: "eraser", icon: "pdf-eraser", label: "Eraser", help: "Eraser" },
        { tool: "lasso", icon: "lasso", label: "Lasso", help: "Lasso: pick nodes and pen lines to move or delete" },
        { tool: "connect", icon: "connector", label: "Connector", help: "Connector: press one node, then another" },
    ];

    const icon = (name: string, size = 16) => iconSvg(name, { size });
</script>

<div class={["mm-toolbar", compact && "mm-toolbar--compact"]} role="toolbar" aria-label="Mind map">
    <!-- eslint-disable svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
    <div class="mm-tools">
    <button type="button" class="gk-icon-button mm-zoom-step" aria-label="Zoom out" data-tooltip="Zoom out" onclick={() => onzoom(1 / 1.25)}>{@html icon("zoom-out")}</button>
    <span class="mm-zoom" aria-live="off" data-testid="mind-map-zoom">{Math.round(zoom * 100)}%</span>
    <button type="button" class="gk-icon-button mm-zoom-step" aria-label="Zoom in" data-tooltip="Zoom in" onclick={() => onzoom(1.25)}>{@html icon("zoom-in")}</button>
    <button type="button" class="gk-icon-button" aria-label="Fit the map" data-tooltip="Fit the map" onclick={onfit}>{@html icon("fit")}</button>
    <span class="mm-divider"></span>
    <button type="button" class="gk-icon-button" aria-label="New node" data-tooltip="New node in the middle of the view" aria-description="New node in the middle of the view" disabled={locked} onclick={() => onnew()} data-testid="mind-map-new-node">{@html icon("plus")}</button>
    <span class="mm-divider"></span>
    {#each TOOLS as entry (entry.tool)}
        <button type="button" class="gk-icon-button" aria-label={entry.label} data-tooltip={entry.help} aria-description={entry.help} aria-pressed={tool === entry.tool} onclick={() => ontool(entry.tool)} data-testid="mind-map-tool-{entry.tool}">{@html icon(entry.icon)}</button>
    {/each}
    <span class="mm-divider"></span>
    <button type="button" class="gk-icon-button" aria-label="Undo" {...helpForKey("Undo", "Mod+Z")} disabled={!undoable} onclick={() => onundo()}>{@html icon("undo")}</button>
    <button type="button" class="gk-icon-button" aria-label="Redo" {...helpForKey("Redo", "Mod+Shift+Z")} disabled={!redoable} onclick={() => onundo(true)}>{@html icon("redo")}</button>
    </div>
    <!-- eslint-enable svelte/no-at-html-tags -->
    {@render children()}
</div>

<style>
    .mm-toolbar {
        display: flex;
        align-items: center;
        gap: 0.125rem;
        padding: 0.375rem 0.5rem;
        border-bottom: 1px solid var(--gk-border-soft);
    }
    /* The tools scroll sideways where the toolbar is narrow. What stands at its right end stays put, and its menu opens over the canvas. */
    .mm-tools {
        display: flex;
        flex: 1;
        align-items: center;
        gap: 0.125rem;
        min-width: 0;
        overflow-x: auto;
        scrollbar-width: none;
    }
    /* On a phone the tools take a second row, so every one of them is in sight: a row that scrolled
       hid the Connector, Undo and Redo. Two fingers zoom there, so the two zoom buttons give their
       room to the tools, and the rows have no dividers, which would start or end a row. */
    .mm-toolbar--compact {
        align-items: flex-start;
    }
    .mm-toolbar--compact .mm-tools {
        flex-wrap: wrap;
        row-gap: 0.25rem;
        overflow-x: visible;
    }
    .mm-toolbar--compact .mm-zoom-step,
    .mm-toolbar--compact .mm-divider {
        display: none;
    }
    .mm-zoom {
        flex: none;
        min-width: 3.25rem;
        text-align: center;
        font-size: 0.875rem;
        color: var(--gk-text-muted);
        font-variant-numeric: tabular-nums;
    }
    /* A border, not a 1px box: a browser draws every border a whole number of the screen's own pixels
       wide, where a 1px box that starts between two of them is drawn across both, and two dividers
       of one toolbar then differ. */
    .mm-divider {
        flex: none;
        align-self: stretch;
        width: 0;
        margin-inline: 0.375rem;
        border-left: 1px solid var(--gk-surface-2);
    }
</style>
