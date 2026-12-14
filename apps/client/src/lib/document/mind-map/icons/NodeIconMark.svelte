<script lang="ts">
    /**
     * The icon of a [[Node]] as the map draws it: alone in a square of 48 map units, a brand's filled
     * mark a little smaller inside it, since a solid shape reads heavier than a line. A Node's colour
     * is a rounded tile behind the icon, with the icon in whichever ink reads on the colour. While
     * the table of icons is on its way the square is kept empty, so the map does not move when the
     * drawing arrives.
     */
    import { inkFor } from "#lib/contrast-ink.js";

    import NodeIconSvg from "./NodeIconSvg.svelte";
    import { FILLED_MARK, ICON_BOX, iconLabel, type NodeIcon, TILE_PAD } from "./node-icons";

    const { name, icon, fill }: { name: string; /** The drawing, or null while the table is loading. */ icon: NodeIcon | null; /** The Node's colour, when it has one. */ fill: string | undefined } = $props();
    const side = $derived(ICON_BOX + (fill ? 2 * TILE_PAD : 0));
</script>

<span
    class={["mm-icon", fill && "mm-icon--tile"]}
    style:width="{side}px"
    style:height="{side}px"
    style:background-color={fill}
    style:color={fill ? inkFor(fill) : undefined}
    role="img"
    aria-label={iconLabel(name, icon ?? undefined)}
    data-icon={name}
    data-drawn={icon ? "true" : "false"}
    data-testid="mind-map-node-icon"
>
    {#if icon}
        <NodeIconSvg {icon} size={icon.draw === "fill" ? FILLED_MARK : ICON_BOX} />
    {/if}
</span>

<style>
    .mm-icon {
        display: grid;
        flex: none;
        place-items: center;
        align-self: center;
        color: var(--gk-text-strong);
    }
    .mm-icon--tile {
        border-radius: 0.75rem;
    }
</style>
