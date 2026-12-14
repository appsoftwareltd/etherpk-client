<script lang="ts">
    /**
     * What a [[Mind Map]] says on its canvas: at its head, what the tool in hand waits for, and at its
     * foot (its head on a phone, where the bars stand at the foot), what went wrong, how many Nodes a deletion took (with Undo), and what of its block it
     * cannot draw or read, each with the way out beside it.
     */
    const {
        compact,
        hint,
        trouble,
        deleted,
        lostInks,
        lostLinks,
        damaged,
        ondismiss,
        onundo,
        onforget,
        onremoveinks,
        onremovelinks,
        onopen,
    }: {
        /** The canvas is a phone's: the bars stand at its foot, so the notices stand at its head. */
        compact: boolean;
        /** What the tool in hand waits for, or null when it waits for nothing said here. */
        hint: string | null;
        /** What went wrong with a print, an export or a copy, or null. */
        trouble: string | null;
        /** How many Nodes the last deletion took, while it is still the last change, or null. */
        deleted: number | null;
        /** How many Pen Lines belong to a Node that is no longer on the page. */
        lostInks: number;
        /** How many Connectors join a Node that is no longer on the page. */
        lostLinks: number;
        /** How many lines of the map's block cannot be read. */
        damaged: number;
        /** What went wrong was read. */
        ondismiss: () => void;
        /** Undo the deletion. */
        onundo: () => void;
        /** The deletion's notice was read. */
        onforget: () => void;
        onremoveinks: () => void;
        onremovelinks: () => void;
        /** Open the page as a document. */
        onopen: () => void;
    } = $props();
</script>

{#if hint !== null}
    <p class="mm-hint" role="status" data-testid="mind-map-hint">{hint}</p>
{/if}
{#if lostInks > 0 || lostLinks > 0 || damaged > 0 || trouble || deleted !== null}
    <div class={["mm-notice", compact && "mm-notice--compact", compact && hint !== null && "mm-notice--under-hint"]} role="status" data-testid="mind-map-notice">
        {#if trouble}
            <p class="gk-error">
                {trouble}
                <button type="button" class="gk-link" onclick={ondismiss}>Dismiss</button>
            </p>
        {/if}
        {#if deleted !== null}
            <p data-testid="mind-map-deleted">
                Deleted {deleted} nodes.
                <button type="button" class="gk-link" onclick={onundo}>Undo</button>
                <button type="button" class="gk-link" onclick={onforget}>Dismiss</button>
            </p>
        {/if}
        {#if lostInks > 0}
            <p>
                {lostInks === 1 ? "1 pen line belongs" : `${lostInks} pen lines belong`} to a node that is no longer on this page, so the map cannot draw {lostInks === 1 ? "that line" : "those lines"}.
                <button type="button" class="gk-link" onclick={onremoveinks}>{lostInks === 1 ? "Remove the line" : "Remove the lines"}</button>
            </p>
        {/if}
        {#if lostLinks > 0}
            <p>
                {lostLinks === 1 ? "1 connector joins" : `${lostLinks} connectors join`} a node that is no longer on this page, so the map cannot draw {lostLinks === 1 ? "that connector" : "those connectors"}.
                <button type="button" class="gk-link" onclick={onremovelinks}>{lostLinks === 1 ? "Remove the connector" : "Remove the connectors"}</button>
            </p>
        {/if}
        {#if damaged > 0}
            <p>
                {damaged === 1 ? "1 line" : `${damaged} lines`} of this map's block cannot be read, so the map leaves {damaged === 1 ? "that line" : "those lines"} as written.
                <button type="button" class="gk-link" onclick={onopen}>Open as document</button>
            </p>
        {/if}
    </div>
{/if}

<style>
    /* What the tool in hand waits for, said at the canvas's head. */
    .mm-hint {
        position: absolute;
        left: 50%;
        top: 0.75rem;
        z-index: 4;
        translate: -50% 0;
        max-width: calc(100% - 1.5rem);
        padding: 0.375rem 0.75rem;
        border: 1px solid var(--gk-border-strong);
        border-radius: 999px;
        background: var(--gk-surface-1);
        color: var(--gk-text-default);
        font-size: 0.875rem;
        cursor: default;
    }

    /* What the map cannot draw, said at the canvas's foot, out of the way of the map. */
    .mm-notice {
        position: absolute;
        left: 0.75rem;
        bottom: 0.75rem;
        z-index: 4;
        max-width: min(32rem, calc(100% - 1.5rem));
        padding: 0.5rem 0.75rem;
        border: 1px solid var(--gk-border-strong);
        border-radius: 0.5rem;
        background: var(--gk-surface-1);
        color: var(--gk-text-default);
        font-size: 0.875rem;
        cursor: default;
        user-select: text;
    }
    /* On a phone the bar of what is selected stands at the canvas's foot: the notices stand at its head, under the tool's hint. */
    .mm-notice--compact {
        top: 0.75rem;
        bottom: auto;
    }
    .mm-notice--under-hint {
        top: 3.5rem;
    }
    .mm-notice p + p {
        margin-top: 0.375rem;
    }
</style>
