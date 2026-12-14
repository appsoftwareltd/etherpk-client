<script lang="ts">
    /**
     * What a [[Mind Map]] draws over its Nodes for the ends of its [[Connector]]s (ADR 0238). The
     * Connectors themselves are drawn under the Nodes (`ConnectorLayer.svelte`), and an end meets its
     * Node at the Node's edge, so what marks an end has to stand over the Node.
     *
     * A dot is where the Connector tool would pin an end, or has pinned the start of the Connector
     * being made. A handle is one end of a Connector that is selected or under the mouse: it is dragged
     * round its Node to pin the end somewhere else, and let go in the Node's middle to give the end
     * back to the map. With the keyboard on a handle, an arrow key pins the end to the middle of that
     * side and Enter gives it back.
     *
     * Each is the same size on screen at every zoom.
     */
    import type { LinkEnd } from "./connector-tool.svelte";
    import type { Pin } from "./connectors";
    import type { Side } from "./map-block";

    let {
        dots,
        handles,
        zoom = 1,
        onpin,
    }: {
        /** The pins the Connector tool shows, each at its point of a Node's edge, in map units. */
        dots: readonly { x: number; y: number; side: Side; at: number }[];
        /** The Connectors whose ends show their handles, with where each end meets its Node and whether it is pinned. */
        handles: readonly { id: string; start: { x: number; y: number }; end: { x: number; y: number }; pinned: Record<LinkEnd, boolean>; sides: Record<LinkEnd, Side | null> }[];
        zoom?: number;
        /** A handle's key pinned its end, or gave it back to the map with null. */
        onpin: (id: string, end: LinkEnd, pin: Pin | null) => void;
    } = $props();

    const ENDS: readonly LinkEnd[] = ["start", "end"];
    const SIDE_OF_KEY: Record<string, Side> = { ArrowUp: "top", ArrowRight: "right", ArrowDown: "bottom", ArrowLeft: "left" };
    /**
     * The mark's middle on the point `at`, at the same size on screen whatever the zoom: moved to the
     * point, sized, and then moved back by half its own box, so the sizing is about the point itself.
     */
    const place = (at: { x: number; y: number }) => `transform: translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(-50%, -50%)`;

    function onKey(event: KeyboardEvent, id: string, end: LinkEnd): void {
        const side = SIDE_OF_KEY[event.key];
        const frees = event.key === "Enter" || event.key === " ";
        if (!side && !frees) return;
        // The handle's own key: not the map's arrow to the next Node, and not a press of the handle.
        event.preventDefault();
        event.stopPropagation();
        onpin(id, end, side ? { side, at: 0.5 } : null);
    }
</script>

{#each dots as dot (`${dot.side} ${dot.x} ${dot.y}`)}
    <span class="mm-pin-dot" style={place(dot)} data-testid="mind-map-pin-dot" data-pin-side={dot.side} data-pin-at={dot.at} aria-hidden="true"></span>
{/each}
{#each handles as link (link.id)}
    {#each ENDS as end (end)}
        <button
            type="button"
            class={["mm-link-end", link.pinned[end] && "mm-link-end--pinned"]}
            style={place(link[end])}
            data-link={link.id}
            data-link-end={end}
            data-pinned={link.pinned[end]}
            data-testid="mind-map-connector-end"
            aria-label={`${end === "start" ? "Move where the connector starts" : "Move where the connector ends"}: ${link.sides[end] ? `pinned to the ${link.sides[end]}` : "placed by the map"}`}
            aria-description="Drag round the node, or press an arrow key for a side. Enter lets the map place this end."
            data-tooltip={end === "start" ? "Move the start" : "Move the end"}
            onkeydown={(event) => onKey(event, link.id, end)}
        ></button>
    {/each}
{/each}

<style>
    /* Both stand with their middle on the point they mark, whatever the zoom (`place`). */
    .mm-pin-dot,
    .mm-link-end {
        position: absolute;
        left: 0;
        top: 0;
        /* Over the Nodes and the Pen Lines, under the Node being typed in. */
        z-index: 1;
        box-sizing: border-box;
        border-radius: 999px;
        transform-origin: 0 0;
    }
    .mm-pin-dot {
        width: 0.75rem;
        height: 0.75rem;
        background: var(--gk-text-strong);
        /* A ring of the canvas's own colour, so the dot reads on a dark Node as on a pale one. */
        box-shadow: 0 0 0 2px var(--gk-surface-0);
        pointer-events: none;
    }
    .mm-link-end {
        width: 0.75rem;
        height: 0.75rem;
        margin: 0;
        padding: 0;
        border: 1.5px solid var(--gk-text-strong);
        background: var(--gk-surface-0);
        cursor: grab;
        touch-action: none;
    }
    /* An end a person pinned is filled: the map did not choose its place. */
    .mm-link-end--pinned {
        background: var(--gk-text-strong);
        box-shadow: 0 0 0 1.5px var(--gk-surface-0);
    }
    .mm-link-end:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: 2px;
    }
    /* The press area reaches past the drawn ring: for a mouse a little, for a finger as far as any control's. */
    .mm-link-end::after {
        content: "";
        position: absolute;
        inset: -0.375rem;
        border-radius: 999px;
    }
    @media (pointer: coarse) {
        .mm-link-end::after {
            inset: -1rem;
        }
    }
</style>
