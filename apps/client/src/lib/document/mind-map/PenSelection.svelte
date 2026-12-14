<script lang="ts">
    /**
     * What the lasso draws on a [[Mind Map]]: its loop while it is drawn, and round what it holds a
     * box, with a handle at each corner to scale [[Pen Line]]s and one above to turn them. A hold with
     * a [[Node]] in it is moved and nothing else, so its box has no handles. Drawn in the map's own
     * space, at sizes that stay the same on screen at every zoom.
     */
    import type { Matrix } from "./pen-lines";

    let {
        bounds,
        loop,
        live,
        zoom,
        handles = true,
        grab = true,
    }: {
        /** The held lines' bounds on the map, as x1, y1, x2, y2. */
        bounds: readonly [number, number, number, number] | null;
        /** The loop being drawn, a list of x, y. */
        loop: readonly number[] | null;
        /** The move in hand, which the box follows. */
        live: Matrix | null;
        zoom: number;
        /** Whether the box has the handles that scale and turn. */
        handles?: boolean;
        /**
         * Whether a press anywhere in the box moves what is held: with the lasso. With the pointer the
         * box is an outline, and a press inside it is for what is under it: a line's box can cover Nodes.
         */
        grab?: boolean;
    } = $props();

    /** A length that is `px` on screen. */
    const px = (value: number) => value / zoom;
    const matrix = (m: Matrix) => `matrix(${m.map((value) => Math.round(value * 1000) / 1000).join(" ")})`;
    const box = $derived(bounds ? { x: bounds[0] - px(6), y: bounds[1] - px(6), w: bounds[2] - bounds[0] + px(12), h: bounds[3] - bounds[1] + px(12) } : null);
    const corners = $derived(
        box
            ? [
                  [box.x, box.y],
                  [box.x + box.w, box.y],
                  [box.x + box.w, box.y + box.h],
                  [box.x, box.y + box.h],
              ]
            : [],
    );
</script>

<svg class="mm-pick" aria-hidden="true">
    {#if loop && loop.length >= 4}
        <polyline class="mm-pick-loop" points={loop.join(" ")} stroke-width={px(1.5)} stroke-dasharray="{px(5)} {px(4)}" />
    {/if}
    {#if box}
        <g transform={live ? matrix(live) : undefined} data-testid="mind-map-pen-selection">
            <rect class={["mm-pick-box", grab && "mm-pick-box--grab"]} x={box.x} y={box.y} width={box.w} height={box.h} stroke-width={px(1.5)} stroke-dasharray="{px(5)} {px(4)}" />
            {#if handles}
                <line class="mm-pick-stem" x1={box.x + box.w / 2} y1={box.y} x2={box.x + box.w / 2} y2={box.y - px(24)} stroke-width={px(1.5)} />
                <!-- A wide, unseen press area under each handle, for a finger. -->
                <circle class="mm-pick-press" data-handle="turn" cx={box.x + box.w / 2} cy={box.y - px(24)} r={px(18)} />
                <circle class="mm-pick-handle mm-pick-handle--turn" data-handle="turn" cx={box.x + box.w / 2} cy={box.y - px(24)} r={px(6)} stroke-width={px(1.5)} />
                {#each corners as [x, y], i (i)}
                    <circle class="mm-pick-press" data-handle="scale" cx={x} cy={y} r={px(18)} />
                    <rect class="mm-pick-handle" data-handle="scale" x={x - px(5)} y={y - px(5)} width={px(10)} height={px(10)} rx={px(2)} stroke-width={px(1.5)} />
                {/each}
            {/if}
        </g>
    {/if}
</svg>

<style>
    .mm-pick {
        position: absolute;
        left: 0;
        top: 0;
        z-index: 2;
        width: 1px;
        height: 1px;
        overflow: visible;
        pointer-events: none;
    }
    .mm-pick-loop,
    .mm-pick-box {
        fill: none;
        stroke: var(--gk-text-strong);
    }
    /* With the lasso the box itself takes a press, so a drag inside it moves what it holds. */
    .mm-pick-box--grab {
        pointer-events: all;
        fill: transparent;
        cursor: move;
    }
    .mm-pick-stem {
        stroke: var(--gk-text-strong);
    }
    .mm-pick-handle {
        fill: var(--gk-surface-0);
        stroke: var(--gk-text-strong);
        pointer-events: all;
        cursor: nwse-resize;
    }
    .mm-pick-handle--turn {
        cursor: grab;
    }
    .mm-pick-press {
        fill: transparent;
        pointer-events: all;
    }
</style>
