<script lang="ts">
    /**
     * The heading of one section of the [[Explorer]]: Calendar, Favourites, the three kinds of
     * bookmarks, Recents. A filled band the width of the Sidebar, with the section's icon, its name
     * and a chevron that says whether the section is open ([[Style Guide]], "Explorer section
     * headings"). The whole band opens and closes the section.
     *
     * One component so every section's heading is the same height, fill and type, and a new section
     * cannot drift from the others. A section with an action of its own (Bookmarks' Remove all)
     * passes it as `actions`, drawn at the band's end, after the chevron.
     */
    import type { Snippet } from 'svelte'

    import { iconSvg } from '#lib/surface/icons.js'

    let {
        title,
        icon,
        open,
        ontoggle,
        testid,
        actions,
    }: {
        /** The section's name, drawn in upper case. */
        title: string
        /** The section's icon, from the icon table. */
        icon: string
        open: boolean
        ontoggle: () => void
        /** The test hook on the button that opens and closes the section. */
        testid: string
        actions?: Snippet
    } = $props()
</script>

<!-- The fill darkens while the pointer is on the toggle, as an Explorer button's does. -->
<div
    class="mb-1 flex items-center gap-1 rounded-md bg-(--gk-surface-2) has-[>button:first-child:hover]:bg-(--gk-border-strong)"
    data-testid="sidebar-section-header"
>
    <button
        type="button"
        data-testid={testid}
        onclick={ontoggle}
        aria-expanded={open}
        class="group flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-left text-sm font-semibold tracking-[0.04em] text-(--gk-text-default) uppercase pointer-coarse:min-h-11"
    >
        <span class="inline-flex shrink-0 text-(--gk-text-muted)" data-testid="sidebar-section-icon" data-icon={icon} aria-hidden="true">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- in-repo constant markup from the icon table -->
            {@html iconSvg(icon, { size: 16 })}
        </span>
        <span class="min-w-0 flex-1 truncate">{title}</span>
        <!-- On the darker fill under the pointer the muted ink falls under 4.5:1 in the dark theme, so the chevron takes the name's ink there. -->
        <span class="inline-block shrink-0 text-(--gk-text-muted) group-hover:text-(--gk-text-default) motion-safe:transition-transform {open ? 'rotate-90' : ''}" aria-hidden="true">›</span>
    </button>
    {#if actions}
        <div class="flex shrink-0 items-center pr-1">{@render actions()}</div>
    {/if}
</div>
