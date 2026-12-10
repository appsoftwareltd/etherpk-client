<script lang="ts">
    /**
     * The Quick Note box's Concept field (ADR 0230): optional, any [[Concept]] the graph has or a new
     * name, as the Task Editor's Concept field takes one (`NameFilterBox` with `allowNew`). The note
     * goes in the journal under a block linking the concept. The person's [[Favourite]]s are one-tap
     * chips under the field that fill it. The field starts empty for every note: nothing remembers
     * the last concept chosen.
     *
     * The names come from the owner: the open graph's index in the workspace, and the names this
     * device's copy of the graph holds on the Quick Note page. With no names to read, a typed name is
     * still taken ("Use …") and the chips still fill the field.
     */
    import NameFilterBox from "#lib/components/NameFilterBox.svelte";
    import type { NameFilterIndex } from "#lib/extensions/name-filter-box.js";
    import { prefersMobileLayout } from "#lib/layout/breakpoint.js";

    import QuickNoteFileUnder from "./QuickNoteFileUnder.svelte";

    let {
        value = $bindable(null),
        index,
        favourites,
        testid,
        hint,
        roomy = false,
    }: {
        /** The concept chosen, or null for none. */
        value?: string | null;
        index: NameFilterIndex;
        /** The person's Favourites that are concepts, in their order. */
        favourites: readonly string[];
        testid: string;
        /** Said under the field: where the note goes, or where the names come from. */
        hint: string;
        roomy?: boolean;
    } = $props();

    const uid = $props.id();
</script>

<div class="flex flex-col gap-1" data-testid={testid}>
    <label for="{uid}-concept" class="gk-label">Concept</label>
    <div class="relative">
        <NameFilterBox
            id="{uid}-concept"
            describedby="{uid}-concept-hint"
            {value}
            onchoose={(name) => (value = name)}
            label="Concept"
            clearLabel="Clear the concept"
            placeholder="No concept"
            phone={prefersMobileLayout()}
            {index}
            allowNew
        />
    </div>
    <p id="{uid}-concept-hint" class="gk-hint m-0" data-testid="{testid}-hint">{hint}</p>
    <div class="mt-1">
        <QuickNoteFileUnder choices={favourites} bind:selected={value} testid="{testid}-favourites" {roomy} />
    </div>
</div>
