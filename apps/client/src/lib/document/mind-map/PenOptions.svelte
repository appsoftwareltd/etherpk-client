<script lang="ts">
    /**
     * The colours and thicknesses of a [[Mind Map]]'s pen and highlighter, the eraser's two ways of
     * rubbing out, and whether a finger draws: the PDF reader's own panel (`ToolOptions.svelte`), tucked
     * against the canvas's right edge. With the lasso it changes the lines the lasso holds.
     */
    import { ANNOTATION_COLOURS, STROKE_WIDTH_NAMES } from "../pdf/annotation-palette";
    import ToolOptions from "../view/viewers/ToolOptions.svelte";
    import { type DrawTool, PEN_WIDTHS, type PenTools } from "./pen-tools.svelte";

    let {
        pen,
        /** The colour shown on the panel's tab. */
        colour,
        /** The thickness in use and the tool whose thicknesses are offered, or null to offer none. */
        widths,
    }: {
        pen: PenTools;
        colour: string;
        widths: { tool: DrawTool; width: number | null } | null;
    } = $props();

    /** How tall each thickness's sample is drawn. */
    const WIDTH_SAMPLES = [1, 2, 3, 5];
    const showsColours = $derived(pen.tool !== "eraser");
</script>

<ToolOptions open={pen.optionsOpen} {colour} label={pen.tool === "eraser" ? "Eraser options" : "Colour and thickness"} testid="mind-map" ontoggle={() => (pen.optionsOpen = !pen.optionsOpen)}>
    {#if showsColours}
        <div class="flex flex-wrap items-center justify-center gap-1" role="group" aria-label="Colour" data-testid="mind-map-colours">
            {#each ANNOTATION_COLOURS as { colour: each, label } (each)}
                {@const on = colour === each}
                <button
                    type="button"
                    class={["size-6 rounded-full border pointer-coarse:size-8", on ? "border-(--gk-text-strong) ring-2 ring-(--gk-text-strong)" : "border-neutral-400"]}
                    style:background-color={each}
                    aria-label={label}
                    data-tooltip={label}
                    aria-pressed={on}
                    onclick={() => pen.pickColour(each)}
                ></button>
            {/each}
        </div>
        {#if widths}
            {@const tool = widths.tool}
            <div class="flex items-center gap-1 sm:border-l sm:border-(--gk-surface-2) sm:pl-1" role="group" aria-label="Line thickness" data-testid="mind-map-stroke-widths">
                {#each PEN_WIDTHS[tool] as width, index (width)}
                    {@const on = widths.width === width}
                    <button
                        type="button"
                        class={["flex size-6 items-center justify-center rounded-md text-(--gk-text-default) pointer-coarse:size-8", on ? "bg-(--gk-surface-2) ring-2 ring-(--gk-text-strong)" : "hover:bg-(--gk-surface-2)"]}
                        aria-label={STROKE_WIDTH_NAMES[index]}
                        data-tooltip={STROKE_WIDTH_NAMES[index]}
                        aria-pressed={on}
                        onclick={() => pen.pickWidth(tool, width)}
                    >
                        <span class="w-4 rounded-full bg-current" style:height={`${WIDTH_SAMPLES[index]}px`}></span>
                    </button>
                {/each}
            </div>
        {/if}
    {:else}
        <div class="flex items-center gap-1" role="group" aria-label="What the eraser takes">
            <button type="button" class="gk-button gk-button--quiet gk-button--small" aria-pressed={pen.eraser === "line"} onclick={() => pen.setEraser("line")}>Whole line</button>
            <button type="button" class="gk-button gk-button--quiet gk-button--small" aria-pressed={pen.eraser === "part"} onclick={() => pen.setEraser("part")}>Part of a line</button>
        </div>
    {/if}
    {#if pen.tool !== "lasso"}
        <label class="flex items-center gap-2 px-1 text-sm text-(--gk-text-default)">
            <input type="checkbox" class="gk-checkbox" checked={pen.fingerDraws} onchange={(event) => pen.setFingerDraws(event.currentTarget.checked)} data-testid="mind-map-finger-draws" />
            <span>Draw with a finger</span>
        </label>
    {/if}
</ToolOptions>
