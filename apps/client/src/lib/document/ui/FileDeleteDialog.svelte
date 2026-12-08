<script lang="ts">
    /**
     * The one dialog that deletes a file (ADR 0227), wherever the delete starts: the trash on a
     * reference, a file's tab, the PDF and EBook readers, and the [[Library]]. What it says comes
     * whole from the question it is handed (`file-delete-question.ts`), so every surface asks in the
     * same words; this draws it and reports the person's answer.
     *
     * Three answers. **Delete** deletes the file, in the danger colour. **Remove this reference**,
     * offered only from the trash in a document, removes that one reference and leaves the file:
     * a different action with a different result, so it never shares the danger button. And
     * Cancel, Escape or the backdrop, which change nothing.
     *
     * A tick box widens a delete of several files to the ones documents link to. It starts
     * unticked, and where nothing would be deleted without it the danger button waits for it,
     * with the reason in the line above.
     */
    import Dialog from "@appsoftwareltd/etherpk-shared/dialog";

    import type { FileDeleteAnswer, FileDeleteQuestion } from "../file-delete-question";

    let {
        question,
        onanswer,
        onopendocument,
    }: {
        question: FileDeleteQuestion;
        onanswer: (answer: FileDeleteAnswer) => void;
        /** Open a document that links to the file. */
        onopendocument: (concept: string) => void;
    } = $props();

    const uid = $props.id();
    let include = $state(false);
    const waitsForTick = $derived(question.option?.required === true && !include);

    function answer(action: FileDeleteAnswer["action"]) {
        onanswer({ action, include });
    }
</script>

<Dialog
    open={true}
    title={question.title}
    testId="delete-file-dialog"
    onclose={() => answer("cancel")}
    onsubmit={question.confirm && !waitsForTick ? () => answer("delete") : undefined}
>
    {#snippet body()}
        {#each question.lines as line, at (at)}
            <p class="text-sm text-(--gk-text-default)" data-testid="delete-file-line">{line}</p>
        {/each}

        {#if question.documents.length > 0}
            <ul class="grid gap-1 text-sm" aria-label="Documents that link to the file" data-testid="delete-file-documents">
                {#each question.documents as concept (concept)}
                    <li><button type="button" class="gk-link text-left" onclick={() => onopendocument(concept)}>{concept}</button></li>
                {/each}
            </ul>
        {/if}

        {#if question.option}
            <div class="grid gap-1">
                <label class="flex items-start gap-2 text-sm text-(--gk-text-default)">
                    <input type="checkbox" class="gk-checkbox mt-0.5" bind:checked={include} aria-describedby="{uid}-option" data-testid="delete-file-include" />
                    <span>{question.option.label}</span>
                </label>
                <div id="{uid}-option" class="grid gap-1 pl-6">
                    {#each question.option.lines as line, at (at)}
                        <p class="text-sm text-(--gk-text-muted)" data-testid="delete-file-option-line">{line}</p>
                    {/each}
                </div>
            </div>
        {/if}

        {#if question.warning}
            <p class="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/20 dark:text-amber-200" data-testid="delete-file-warning">
                {question.warning}
            </p>
        {/if}
    {/snippet}

    {#snippet footer()}
        {#if question.confirm}
            <button type="button" class="gk-button" onclick={() => answer("cancel")} data-testid="delete-file-cancel">Cancel</button>
        {/if}
        {#if question.unlink}
            <button type="button" class="gk-button" onclick={() => answer("unlink")} data-testid="delete-file-unlink">Remove this reference</button>
        {/if}
        {#if question.confirm}
            <!-- aria-disabled, never disabled: a disabled button cannot be focused, and the line above says why it waits. -->
            <button type="submit" class="gk-button gk-button--danger" aria-disabled={waitsForTick} data-testid="delete-file-confirm">{question.confirm}</button>
        {:else}
            <button type="button" class="gk-button gk-button--primary" onclick={() => answer("cancel")} data-testid="delete-file-close">Close</button>
        {/if}
    {/snippet}
</Dialog>
