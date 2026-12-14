<script lang="ts">
    /**
     * The [[Pen Line]]s of a [[Mind Map]] (ADR 0239), drawn in the map's own space over its Nodes:
     * each in its Node's frame, so it travels with the Node, under its own move. The lines a lasso
     * holds take the selection's move as it is dragged, scaled or turned, before anything is written.
     *
     * The lines of each `z` are a layer of their own among the Nodes (`stacking.ts`): over the Nodes of
     * that `z`, under those of the next. A map with no `stack` record has one layer, over every Node.
     */
    import type { Box } from "./layout";
    import { inkOrigin, type MapInk } from "./map-inks";
    import type { Matrix } from "./pen-lines";
    import { layerOf } from "./stacking";

    let {
        inks,
        boxes,
        picked,
        fading,
        live,
        path = $bindable(),
    }: {
        /** The lines, from the one furthest back to the one in front. */
        inks: readonly MapInk[];
        /** The Nodes' boxes as drawn, by line. */
        boxes: ReadonlyMap<number, Box>;
        /** The ids of the lines a lasso holds. */
        picked: ReadonlySet<string>;
        /** The ids of the lines an eraser has touched and will take when it lifts. */
        fading: ReadonlySet<string>;
        /** The selection's move in hand, in the map's units, or null. */
        live: Matrix | null;
        /** The path a pen is drawing now, written to as its points arrive. */
        path?: SVGPathElement;
    } = $props();

    const matrix = (m: Matrix) => `matrix(${m.map((value) => Math.round(value * 1000) / 1000).join(" ")})`;

    /** The lines of each `z`, in the order they come. */
    const layers = $derived.by(() => {
        const out: { z: number; inks: MapInk[] }[] = [];
        for (const ink of inks) {
            if (out.at(-1)?.z === ink.z) out.at(-1)!.inks.push(ink);
            else out.push({ z: ink.z, inks: [ink] });
        }
        return out;
    });
</script>

{#each layers as layer (layer.z)}
<svg class="mm-ink" aria-hidden="true" style:z-index={layerOf(layer.z, "ink")} data-layer={layer.z}>
    {#each layer.inks as ink (ink.id)}
        {@const origin = inkOrigin(ink, boxes)}
        {#if origin}
            <g transform={live && picked.has(ink.id) ? matrix(live) : undefined}>
                <path
                    d={ink.path}
                    transform="translate({origin[0]} {origin[1]}) {matrix(ink.matrix)}"
                    class={["mm-ink-line", `mm-ink-line--${ink.tool}`, fading.has(ink.id) && "mm-ink-line--fading"]}
                    data-ink={ink.id}
                    fill={ink.filled ? ink.colour : "none"}
                    stroke={ink.filled ? "none" : ink.colour}
                    stroke-width={ink.filled ? undefined : ink.width}
                />
            </g>
        {/if}
    {/each}
</svg>
{/each}
<!-- The line a pen is drawing, over everything until it is written. -->
<svg class="mm-ink mm-ink--live" aria-hidden="true">
    <path class="mm-ink-line mm-ink-line--drawing" bind:this={path} fill="none" />
</svg>

<style>
    .mm-ink {
        position: absolute;
        left: 0;
        top: 0;
        width: 1px;
        height: 1px;
        overflow: visible;
        pointer-events: none;
    }
    .mm-ink--live {
        z-index: 2147483001;
    }
    .mm-ink-line {
        stroke-linecap: round;
        stroke-linejoin: round;
    }
    /* A highlighter is see-through, so the words under it still read. */
    .mm-ink-line--highlighter {
        stroke-opacity: 0.4;
        fill-opacity: 0.4;
    }
    .mm-ink-line--fading {
        stroke-opacity: 0.2;
        fill-opacity: 0.2;
    }
</style>
