<script lang="ts">
    /**
     * A map's credits: the words and links its basemap's sources ask to be shown, in one row along
     * the map's bottom edge, in place of MapLibre's credit button stacked over the
     * zoom buttons, where it covered the middle of a short map. The strip is drawn over the map,
     * inside its frame, where Mapbox's attribution guide shows its credit.
     *
     * Each credit is drawn as elements of its own (`attributionParts`), since an extension writes no
     * HTML to the page (ADR 0130). The strip says how tall it is, so the map's controls stand above it
     * however many rows a narrow map needs.
     */
    import { attributionParts } from './attribution-text'

    let { credits, height = $bindable(0) }: { credits: readonly string[]; height?: number } = $props()

    const parts = $derived(credits.map(attributionParts).filter((credit) => credit.length > 0))

    /** Keep `height` at the strip's own, and nothing once the strip has gone. */
    function measure(node: HTMLElement) {
        const observer = new ResizeObserver(() => (height = node.offsetHeight))
        observer.observe(node)
        return () => {
            observer.disconnect()
            height = 0
        }
    }
</script>

{#if parts.length > 0}
    <div class="gk-map-credit" data-testid="map-credit" {@attach measure}>
        <!-- On one line: a space between the template's tags would be a space between a credit's words. -->
        <p class="gk-map-credit-text" data-testid="map-credit-text">{#each parts as credit, i (i)}{#if i > 0}<span class="gk-map-credit-gap" aria-hidden="true"> · </span>{/if}{#each credit as part, j (j)}{#if part.href}<a href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>{:else}{part.text}{/if}{/each}{/each}</p>
    </div>
{/if}
