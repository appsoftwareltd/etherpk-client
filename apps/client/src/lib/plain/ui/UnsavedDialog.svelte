<script lang="ts">
    /**
     * The question before [[Unsaved Edits]] would go (ADR 0235): VS Code's words, with Save (Save All
     * for several files), Don't Save and Cancel. Save is the primary action, so Enter saves; Escape and
     * the backdrop cancel, as Cancel does.
     *
     * No history entry of its own (`closeOnBack`): stepping back out of one as it closed would follow
     * the address of a tab the answer has just closed, and open it again.
     */
    import Dialog from '@appsoftwareltd/etherpk-shared/dialog'

    import { baseName } from '../plain-path'
    import { type UnsavedEdits, unsavedQuestionText } from '../unsaved-edits.svelte'

    let { unsaved }: { unsaved: UnsavedEdits } = $props()

    const question = $derived(unsaved.question)
    const words = $derived(question ? unsavedQuestionText(question.paths, baseName) : null)
</script>

<Dialog open={question !== null} title={words?.title ?? ''} testId="unsaved-dialog" closeOnBack={false} onclose={() => unsaved.choose('cancel')} onsubmit={() => unsaved.choose('save')}>
    {#snippet body()}
        {#if question && question.paths.length > 1}
            <ul class="list-disc space-y-1 pl-5 text-sm text-(--gk-text-default)" data-testid="unsaved-dialog-files">
                {#each question.paths as path (path)}
                    <li>{path}</li>
                {/each}
            </ul>
        {/if}
        <p class="text-sm text-(--gk-text-default)">{words?.message}</p>
    {/snippet}
    {#snippet footer()}
        <button type="button" class="gk-button" data-testid="unsaved-cancel" onclick={() => unsaved.choose('cancel')}>Cancel</button>
        <button type="button" class="gk-button" data-testid="unsaved-discard" onclick={() => unsaved.choose('discard')}>Don’t Save</button>
        <button type="submit" class="gk-button gk-button--primary" data-testid="unsaved-save">{question && question.paths.length > 1 ? 'Save All' : 'Save'}</button>
    {/snippet}
</Dialog>
