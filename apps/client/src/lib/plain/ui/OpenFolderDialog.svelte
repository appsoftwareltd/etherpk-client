<script lang="ts">
    /**
     * The question a chosen folder raises before EtherPK does anything with it (ADR 0194).
     *
     * Two forms. A folder that came with no button pressed (dropped on the page, or handed over by
     * the system) is asked what to open it as: a [[Plain Folder]], a graph created in it, or an
     * import into a new graph, and an empty folder the first two only. A folder chosen with **New /
     * Open Folder Graph** that holds files is asked `graphAsked`: a graph was asked for, so the
     * choices are a graph here or an import, with what EtherPK will write, and a Plain Folder is a
     * link beside them.
     *
     * One dialog and no wizard. Each choice says what EtherPK will write, and nothing has been
     * written when this opens.
     */
    import Dialog from '@appsoftwareltd/etherpk-shared/dialog'

    import type { FolderChoice, FolderProbe } from '../classify-folder'
    import { folderFound, folderSentence } from '../folder-summary'

    let {
        name,
        probe,
        choices,
        preferred,
        graphAsked = false,
        listedAsPlain = false,
        busy = false,
        error = null,
        onchoose,
        onclose,
    }: {
        /** The folder's own name. */
        name: string
        /** What a look inside the folder found. */
        probe: FolderProbe
        /** What is offered, in the order shown. */
        choices: readonly FolderChoice[]
        /** The choice selected as the dialog opens. */
        preferred: FolderChoice
        /** The person pressed New / Open Folder Graph: a graph is what they asked for. */
        graphAsked?: boolean
        /** This device lists the folder as a Plain Folder, which a graph created in it replaces. */
        listedAsPlain?: boolean
        /** The choice is being carried out. */
        busy?: boolean
        error?: string | null
        onchoose: (choice: FolderChoice) => void
        onclose: () => void
    } = $props()

    // svelte-ignore state_referenced_locally (the dialog opens for one folder, with the suggested choice selected)
    let choice = $state<FolderChoice>(preferred)

    const OPTIONS: Record<FolderChoice, { title: string; emptyTitle: string; text: string; emptyText: string }> = {
        plain: {
            title: 'Open as a Plain Folder',
            emptyTitle: 'A Plain Folder',
            text: 'Edit the files where they are. EtherPK adds nothing to this folder and changes only the files you edit.',
            emptyText: 'Markdown files in folders you arrange. EtherPK adds nothing until you create a file.',
        },
        graph: {
            title: 'Create a graph in this folder',
            emptyTitle: 'A new graph',
            text: 'Adds journals, pages, assets and etherpk folders here, with an AGENTS.md and a CLAUDE.md. Your files stay where they are.',
            emptyText: 'Journal entries, pages, wikilinks and backlinks. EtherPK adds journals, pages, assets and etherpk folders.',
        },
        import: {
            title: 'Import into a new graph',
            emptyTitle: 'Import into a new graph',
            text: 'Copies the files into a new graph with wikilinks, backlinks and search. This folder stays as it is.',
            emptyText: '',
        },
    }

    /** What the folder is, under the title. A listed Plain Folder is told what a graph in it changes. */
    const sentence = $derived(
        listedAsPlain ? 'This folder is one of your Plain Folders. Creating a graph in this folder takes it off that list.' : folderSentence(probe),
    )
    const found = $derived(folderFound(probe))
    /** The button names what it does where a graph was asked for, since two different things can follow. */
    const submitLabel = $derived(!graphAsked ? 'Open' : choice === 'import' ? 'Import' : 'Create graph')
    const submit = () => {
        if (!busy) onchoose(choice)
    }
</script>

<Dialog
    open
    title={graphAsked ? `Create a graph in “${name}”` : `Open “${name}”`}
    testId="open-folder-dialog"
    {busy}
    busyReason="Opening the folder…"
    {onclose}
    onsubmit={submit}
>
    {#snippet body()}
        <p class="text-sm text-(--gk-text-default)" data-testid="open-folder-sentence">{sentence}</p>
        <fieldset class="choices">
            <legend class="sr-only">{graphAsked ? 'How to make a graph of this folder' : 'What to open this folder as'}</legend>
            {#each choices as option (option)}
                <label class="choice">
                    <input type="radio" name="open-folder-choice" value={option} bind:group={choice} data-testid={`open-folder-${option}`} />
                    <span>
                        <span class="title">{probe.empty ? OPTIONS[option].emptyTitle : OPTIONS[option].title}</span>
                        <span class="text">{probe.empty ? OPTIONS[option].emptyText : OPTIONS[option].text}</span>
                    </span>
                </label>
            {/each}
        </fieldset>
        {#if graphAsked}
            <!-- A graph was asked for, so a Plain Folder is not one of the choices: it is the way out. -->
            <p class="text-sm text-(--gk-text-muted)">
                To edit the files where they are and add nothing,
                <button type="button" class="gk-link" data-testid="open-folder-plain-instead" disabled={busy} onclick={() => !busy && onchoose('plain')}
                    >open it as a Plain Folder</button
                >.
            </p>
        {/if}
        {#if found}
            <p class="gk-hint" data-testid="open-folder-found">{found}</p>
        {/if}
        {#if error}
            <p class="gk-error" role="alert" data-testid="open-folder-error">{error}</p>
        {/if}
    {/snippet}
    {#snippet footer()}
        <button type="button" class="gk-button" onclick={onclose}>Cancel</button>
        <button type="submit" class="gk-button gk-button--primary" data-testid="open-folder-confirm">{submitLabel}</button>
    {/snippet}
</Dialog>

<style>
    .choices {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        margin: 0;
        padding: 0;
        border: 0;
    }
    .choice {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        font-size: 0.875rem;
        line-height: 1.25rem;
        cursor: pointer;
    }
    .choice input {
        flex: none;
        width: 1rem;
        height: 1rem;
        margin: 0.125rem 0 0;
        accent-color: var(--gk-primary-bg);
    }
    .title {
        display: block;
        font-weight: 500;
        color: var(--gk-text-strong);
    }
    .text {
        display: block;
        color: var(--gk-text-muted);
    }
</style>
