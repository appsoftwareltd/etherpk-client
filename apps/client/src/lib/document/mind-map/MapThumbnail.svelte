<script lang="ts">
    /**
     * A [[Mind Map]] in small: its Nodes as boxes, its [[Branch Line]]s, [[Connector]]s and [[Pen Line]]s, drawn
     * from the page's text (`map-picture.ts`) and never stored, what is in front over what is behind. The
     * Mind Maps View shows one for each map. It has no words: at this size they could not be read, and the map's name stands under it.
     * A Node with an icon is drawn as its icon, on its tile when it has a colour.
     */
    import { inkFor } from "#lib/contrast-ink.js";

    import { FILLED_MARK, ICON_BOX, ICON_LINE, TILE_PAD, TILE_RADIUS } from "./icons/node-icons";
    import { type MapPicture, type PictureNode, stacked } from "./map-picture";

    let { picture }: { picture: MapPicture } = $props();

    /** Where a Node's icon stands in its box: the side of its square (the tile's, with a colour), and its top left corner. */
    function iconAt(node: PictureNode) {
        const side = ICON_BOX + (node.fill ? 2 * TILE_PAD : 0);
        return { side, x: node.x + node.w / 2 - side / 2, y: node.y + 4 };
    }
</script>

<svg class="mm-thumb" viewBox="{picture.x} {picture.y} {picture.width} {picture.height}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    {#each stacked(picture) as part, i (i)}
        {#if part.part === "branch"}
            <path class="mm-thumb-line" d={part.line.d} />
        {:else if part.part === "link"}
            <path class={["mm-thumb-line", part.link.dashed && "mm-thumb-line--dashed"]} d={part.link.d} />
        {:else if part.part === "ink"}
            {@const each = part.ink}
            <path d={each.d} transform={each.transform} fill={each.filled ? each.colour : "none"} stroke={each.filled ? "none" : each.colour} stroke-width={each.filled ? undefined : each.width} stroke-opacity={each.highlighter ? 0.4 : undefined} stroke-linecap="round" stroke-linejoin="round" />
        {:else if part.node.icon}
            {@const each = part.node}
            {@const icon = part.node.icon}
            {@const at = iconAt(each)}
            {@const size = icon.draw === "fill" ? FILLED_MARK : ICON_BOX}
            {#if each.fill}
                <rect x={at.x} y={at.y} width={at.side} height={at.side} rx={TILE_RADIUS} style:fill={each.fill} />
            {/if}
            <g
                class={["mm-thumb-icon", icon.draw === "fill" && "mm-thumb-icon--filled"]}
                transform="translate({at.x + (at.side - size) / 2} {at.y + (at.side - size) / 2}) scale({size / 24})"
                style:color={each.fill ? inkFor(each.fill) : undefined}
                stroke-width={ICON_LINE}
            >
                {#each icon.paths as d, at (at)}
                    <path {d} fill={icon.dots?.includes(at) ? "currentColor" : undefined} />
                {/each}
            </g>
        {:else}
            {@const each = part.node}
            <rect class="mm-thumb-node mm-thumb-node--{each.kind}" style:fill={each.fill} x={each.x} y={each.y} width={each.w} height={each.h} rx="10" />
        {/if}
    {/each}
</svg>

<style>
    .mm-thumb {
        display: block;
        width: 100%;
        height: 100%;
    }
    /* Lines keep their width on screen however far the map is shrunk, so they still show in small. */
    .mm-thumb-line {
        fill: none;
        stroke: var(--gk-text-subtle);
        stroke-width: 1px;
        stroke-linecap: round;
        vector-effect: non-scaling-stroke;
    }
    .mm-thumb-line--dashed {
        stroke-dasharray: 3 3;
    }
    .mm-thumb-node {
        fill: var(--gk-surface-0);
        stroke: var(--gk-border-strong);
        stroke-width: 1px;
        vector-effect: non-scaling-stroke;
    }
    .mm-thumb-node--main {
        fill: var(--gk-surface-2);
        stroke: none;
    }
    .mm-thumb-node--centre {
        fill: var(--gk-primary-bg);
        stroke: none;
    }
    /* A Node's icon: a line icon as a line, a brand's mark filled, in the text's colour or the ink that reads on its tile. */
    .mm-thumb-icon {
        color: var(--gk-text-default);
        fill: none;
        stroke: currentColor;
        stroke-linecap: round;
        stroke-linejoin: round;
    }
    .mm-thumb-icon--filled {
        fill: currentColor;
        stroke: none;
    }
</style>
