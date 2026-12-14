<script lang="ts">
    /**
     * One of the icons a [[Node]] can carry, drawn from its path data: a line icon stroked on its
     * 24-unit grid, a brand's filled mark filled. In the colour of the text round it. The path data
     * is constant text of the Client's own (`table.generated.ts`), put into `path` elements: nothing
     * is read as markup.
     */
    import { ICON_LINE, type NodeIcon } from "./node-icons";

    const { icon, size }: { icon: NodeIcon; /** The side of the square it is drawn in, in CSS pixels. */ size: number } = $props();
    const line = $derived(icon.draw === "line");
</script>

<svg
    class="mm-icon-svg"
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill={line ? "none" : "currentColor"}
    stroke={line ? "currentColor" : "none"}
    stroke-width={line ? ICON_LINE : undefined}
    stroke-linecap={line ? "round" : undefined}
    stroke-linejoin={line ? "round" : undefined}
    aria-hidden="true"
>
    {#each icon.paths as d, at (at)}
        <path {d} fill={icon.dots?.includes(at) ? "currentColor" : undefined} />
    {/each}
</svg>

<style>
    .mm-icon-svg {
        display: block;
        flex: none;
    }
</style>
