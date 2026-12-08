<script lang="ts">
    /**
     * The picture that stands for one file of the [[Library]]: its thumbnail (`thumbnails.ts`), or
     * the icon of its kind until the thumbnail is in, and for a file that has none.
     *
     * The thumbnail is asked for when the picture comes near the screen, so a long grid reads only
     * what a person scrolls to. The space is the caller's: this fills it, so nothing moves when the
     * picture arrives.
     *
     * One instance shows one file. A caller that reuses a place for another file keys it by the file.
     */
    import type { GraphFile } from "#lib/storage/graph-files.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { FILE_KIND_ICONS, kindOfFile } from "./library-file-list.js";
    import type { Thumbnails } from "./thumbnails.js";

    let { file, thumbnails, iconSize = 32 }: { file: GraphFile; thumbnails?: Thumbnails; iconSize?: number } = $props();

    /** The object URL of the picture, once it is in. Made here and given up when this goes. */
    let url = $state<string | null>(null);
    const kind = $derived(kindOfFile(file));

    function whenNear(node: HTMLElement) {
        let made: string | null = null;
        let gone = false;
        const wanted = file;
        const service = thumbnails;
        const observer = new IntersectionObserver(
            (entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                observer.disconnect();
                void service?.get(wanted).then((picture) => {
                    if (gone || !picture) return;
                    made = URL.createObjectURL(picture);
                    url = made;
                });
            },
            { rootMargin: "240px" },
        );
        observer.observe(node);
        return () => {
            gone = true;
            observer.disconnect();
            if (made) URL.revokeObjectURL(made);
        };
    }
</script>

<span class="relative grid size-full place-items-center overflow-hidden" data-testid="library-thumbnail" data-drawn={url ? "true" : undefined} {@attach whenNear}>
    {#if url}
        <!-- Decorative: the file's name is beside it. Placed over the box, so a tall page is fitted
             to the box's height and never sets it. -->
        <img src={url} alt="" draggable="false" class="absolute inset-0 size-full object-contain motion-safe:animate-[library-thumbnail-in_150ms_ease-out]" />
    {:else}
        <span class="inline-flex text-(--gk-text-subtle)" aria-hidden="true">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- iconSvg returns trusted markup from the Client's icon table (ADR 0130) -->
            {@html iconSvg(FILE_KIND_ICONS[kind], { size: iconSize })}
        </span>
    {/if}
</span>

<style>
    /* The picture arrives where the icon was: a short fade says it is the same thing, drawn. */
    @keyframes -global-library-thumbnail-in {
        from {
            opacity: 0;
        }
        to {
            opacity: 1;
        }
    }
</style>
