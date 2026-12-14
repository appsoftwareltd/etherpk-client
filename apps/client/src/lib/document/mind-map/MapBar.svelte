<script lang="ts">
    /**
     * A bar of actions that stands on a [[Mind Map]]'s canvas beside what it acts on: the selected
     * [[Node]]'s, or the [[Pen Line]]s a lasso holds. It is drawn in the View's own pixels, so it stays
     * one size at every zoom.
     */
    import type { Snippet } from "svelte";

    let {
        x,
        y,
        label,
        testid,
        compact = false,
        width = $bindable(0),
        height = $bindable(0),
        children,
    }: {
        /** Where the bar's top left corner stands in the View. */
        x: number;
        y: number;
        label: string;
        testid: string;
        /** A phone's View: the bar's buttons stand with no room between them, so more of them fit across the screen. */
        compact?: boolean;
        width?: number;
        height?: number;
        children: Snippet;
    } = $props();
</script>

<div class={["mm-bar", compact && "mm-bar--compact"]} role="toolbar" aria-label={label} data-testid={testid} style="transform: translate({Math.round(x)}px, {Math.round(y)}px)" bind:offsetWidth={width} bind:offsetHeight={height}>
    {@render children()}
</div>

<style>
    .mm-bar {
        position: absolute;
        left: 0;
        top: 0;
        z-index: 4;
        display: flex;
        align-items: center;
        gap: 0.125rem;
        padding: 0.25rem;
        border: 1px solid var(--gk-menu-border);
        border-radius: 0.75rem;
        background: var(--gk-menu-bg);
        box-shadow: var(--gk-menu-shadow);
        cursor: default;
        white-space: nowrap;
    }
    .mm-bar--compact {
        gap: 0;
    }
    .mm-bar :global(.mm-bar-divider) {
        align-self: stretch;
        /* A border, as the toolbar's dividers are: drawn a whole number of screen pixels wide. */
        width: 0;
        margin-inline: 0.25rem;
        border-left: 1px solid var(--gk-surface-2);
    }
    /* A finger's press area: 44px, as the Style Guide asks of a control on a touch screen. */
    @media (pointer: coarse) {
        .mm-bar :global(.gk-icon-button) {
            width: 2.75rem;
            height: 2.75rem;
        }
    }
</style>
