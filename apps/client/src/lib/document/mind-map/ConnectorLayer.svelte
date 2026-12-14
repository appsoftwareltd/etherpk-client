<script lang="ts">
    /**
     * The [[Connector]]s of a [[Mind Map]] (ADR 0238), drawn in the map's own space, each under the
     * Node nearer the front of the two it joins and over what that Node covers (`stacking.ts`):
     * dashed or solid, curved or straight, with an arrow head at the end or at both, and a label on
     * the line. Each has a wide unseen line over it to press, since a line 1.5px thin is no target. A
     * Connector being made follows the pointer from its Node. The selected Connector has a handle
     * at its middle, which is dragged to either side to bend the line that way: its label when it has
     * one, else a dot. The handles of its two ends are drawn over the Nodes (`ConnectorEnds.svelte`).
     */
    import { connectorShape, type Pin } from "./connectors";
    import type { Box } from "./layout";
    import { linkShape, type MapLink } from "./map-links";
    import { byDepth, layerOf } from "./stacking";

    let {
        links,
        boxes,
        picked,
        rubber,
        zoom = 1,
        depth,
    }: {
        /** The Connectors as they are drawn: one being bent or moved by an end has what the drag has given it so far. */
        links: readonly MapLink[];
        /** The Nodes' boxes as drawn, by line. */
        boxes: ReadonlyMap<number, Box>;
        /** The id of the Connector selected. */
        picked: string | null;
        /** A Connector being made: from a Node's box, at the pin it was pressed at, to a point on the map. */
        rubber: { from: Box; pin: Pin | null; to: { x: number; y: number } } | null;
        zoom?: number;
        /** The `z` a Connector is drawn at: that of the Node nearer the front of its two. */
        depth: (link: MapLink) => number;
    } = $props();

    // A Connector to a Node folded away is not drawn.
    const shapes = $derived(
        links.flatMap((link) => {
            const shape = linkShape(link, boxes);
            return shape ? [{ link, shape }] : [];
        }),
    );
    /** The Connectors of each `z`, from the furthest back, in the page's order within one. */
    const layers = $derived(byDepth(shapes, ({ link }) => depth(link)));
    const rubberShape = $derived(rubber ? connectorShape(rubber.from, { x: rubber.to.x, y: rubber.to.y, w: 0, h: 0 }, { fromPin: rubber.pin }) : null);
</script>

{#each layers as layer (layer.z)}
<svg class="mm-links" aria-hidden="true" style:z-index={layerOf(layer.z, "line")} data-layer={layer.z}>
    {#each layer.items as { link, shape } (link.id)}
        <g
            class={["mm-link", `mm-link--${link.line}`, picked === link.id && "mm-link--picked"]}
            data-testid="mind-map-connector"
            data-link-id={link.id}
            data-link-line={link.line}
            data-link-path={link.path}
            data-link-ends={link.ends}
            data-link-from={link.fromPin?.side ?? "free"}
            data-link-to={link.toPin?.side ?? "free"}
        >
            <path class="mm-link-line" d={shape.d} />
            {#each shape.heads as head, i (i)}
                <path class="mm-link-head" d={head} />
            {/each}
            <path class="mm-link-press" d={shape.d} data-link={link.id} />
            {#if link.label}
                <text class="mm-link-label" x={shape.label.x} y={shape.label.y} data-link={link.id}>{link.label}</text>
            {:else if picked === link.id}
                <!-- A wide, unseen press area under the dot, for a finger. Sizes stay the same on screen at every zoom. -->
                <circle class="mm-link-grab" cx={shape.label.x} cy={shape.label.y} r={18 / zoom} data-link={link.id} />
                <circle class="mm-link-bend" cx={shape.label.x} cy={shape.label.y} r={5 / zoom} stroke-width={1.5 / zoom} data-link={link.id} data-testid="mind-map-connector-bend" />
            {/if}
        </g>
    {/each}
</svg>
{/each}
<!-- A Connector being made: under the Nodes that have not been brought to the front, as a Connector between them is. -->
<svg class="mm-links" aria-hidden="true" style:z-index={layerOf(0, "line")}>
    {#if rubberShape}
        <g class="mm-link mm-link--dashed mm-link--picked">
            <path class="mm-link-line" d={rubberShape.d} />
            {#each rubberShape.heads as head, i (i)}
                <path class="mm-link-head" d={head} />
            {/each}
        </g>
    {/if}
</svg>

<style>
    .mm-links {
        position: absolute;
        left: 0;
        top: 0;
        width: 1px;
        height: 1px;
        overflow: visible;
        pointer-events: none;
    }
    .mm-link-line,
    .mm-link-head {
        fill: none;
        stroke: var(--gk-text-muted);
        stroke-width: 1.5;
        stroke-linecap: round;
        stroke-linejoin: round;
    }
    .mm-link--dashed .mm-link-line {
        stroke-dasharray: 6 5;
    }
    .mm-link--picked .mm-link-line,
    .mm-link--picked .mm-link-head {
        stroke: var(--gk-text-strong);
        stroke-width: 2;
    }
    .mm-link-press {
        fill: none;
        stroke: transparent;
        /* 18px on screen at any zoom: `--mm-zoom` is the map's zoom, set on the world the layer is in. */
        stroke-width: calc(18px / var(--mm-zoom, 1));
        pointer-events: stroke;
        /* The arrow, as on a Node: the pointer is the tool in hand. */
        cursor: default;
    }
    /* The label stands on the line, with the canvas's own colour round its letters so the line does not run through them. */
    .mm-link-label {
        fill: var(--gk-text-muted);
        font-size: 0.875rem;
        text-anchor: middle;
        dominant-baseline: central;
        paint-order: stroke;
        stroke: var(--gk-surface-0);
        stroke-width: 6px;
        stroke-linejoin: round;
        pointer-events: all;
        cursor: default;
        user-select: none;
    }
    .mm-link--picked .mm-link-label {
        fill: var(--gk-text-strong);
    }
    /* The selected Connector is dragged by its line, its label or its dot, to bend it. */
    .mm-link--picked .mm-link-press,
    .mm-link--picked .mm-link-label,
    .mm-link-grab,
    .mm-link-bend {
        cursor: grab;
    }
    .mm-link-grab {
        fill: transparent;
        pointer-events: all;
    }
    .mm-link-bend {
        fill: var(--gk-surface-0);
        stroke: var(--gk-text-strong);
        pointer-events: all;
    }
</style>
