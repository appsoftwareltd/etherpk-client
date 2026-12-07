<script lang="ts">
    /**
     * The bar a PDF's and an EBook's reader show across the top of the tab while the person is
     * somewhere other than their Reading Place: a link opened the file there, or the place was
     * written in another tab or on another device (`reading-place-visit.ts`). It says where the place
     * is, and offers to go back to it or to keep it here. It never takes the keyboard, and it goes when
     * a button is pressed or the place moves, so it has no button to close it.
     */
    let {
        message,
        goLabel,
        testid,
        ongo,
        onkeep,
    }: {
        /** Where the place is, as a sentence. */
        message: string;
        /** The button that goes to the place, naming it. */
        goLabel: string;
        /** The reader's prefix for the test ids: `pdf` or `ebook`. */
        testid: string;
        ongo: () => void;
        onkeep: () => void;
    } = $props();
</script>

<!-- The row's own classes, as the other rows across a reader's top have them. The two buttons keep
     together, so where the tab is narrow the words take the first line and both buttons the next. -->
<div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-(--gk-surface-2) bg-(--gk-surface-1) p-2" role="status" data-testid={`${testid}-place-offer`}>
    <p class="min-w-40 flex-1 text-sm text-(--gk-text-default)" data-testid={`${testid}-place-words`}>{message}</p>
    <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="gk-button gk-button--primary gk-button--small" onclick={ongo} data-testid={`${testid}-place-go`}>{goLabel}</button>
        <button type="button" class="gk-button gk-button--small" onclick={onkeep} data-testid={`${testid}-place-keep`}>Keep my place here</button>
    </div>
</div>
