<script lang="ts">
    /** Switch to a branch, or create one from what is checked out. */
    import { onMount } from 'svelte'

    import Dialog from '@appsoftwareltd/etherpk-shared/dialog'
    import { isBranchName } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import FilterInput from '#lib/components/FilterInput.svelte'

    import { BRIDGE_NOT_CONNECTED, describeFailure } from '../errors'
    import { gitWorkspace } from '../git-session.svelte'

    let { onclose }: { onclose: () => void } = $props()

    const git = $derived(gitWorkspace.current)
    let names = $state.raw<readonly string[] | null>(null)
    let failed = $state<string | null>(null)
    let filter = $state('')
    let created = $state('')
    let createError = $state<string | null>(null)
    let createInput = $state<HTMLInputElement>()
    /** Why the branch was not switched, or not created for a reason that is not its name. */
    let refused = $state<string | null>(null)

    const connected = $derived(git?.state.bridge.kind === 'connected')
    const current = $derived(git?.state.status?.branch ?? null)
    const busy = $derived(git?.state.running != null)
    const matching = $derived((names ?? []).filter((name) => name.toLowerCase().includes(filter.trim().toLowerCase())))

    onMount(() => {
        void (async () => {
            try {
                names = (await git!.session.branches()).names
            } catch (error) {
                failed = describeFailure('branches', error)
            }
        })()
    })

    async function choose(branch: string): Promise<void> {
        if (!git || busy || branch === current) return
        refused = createError = null
        const failure = await git.session.ask({ op: 'switch', branch })
        if (failure === null) onclose()
        // The reason it was not switched is in the dialog, over the list it was chosen from.
        else refused = failure.words
    }

    /** Why the name cannot be a branch's, or null. */
    function nameProblem(branch: string): string | null {
        if (branch === '') return 'Enter a name for the new branch.'
        return isBranchName(branch) ? null : 'Git does not accept this branch name. Use letters, numbers, hyphens and slashes, with no spaces.'
    }

    async function create(): Promise<void> {
        if (!git || busy) return
        const branch = created.trim()
        refused = null
        createError = nameProblem(branch)
        if (createError) return createInput?.focus()
        const failure = await git.session.ask({ op: 'create-branch', branch })
        if (failure === null) return onclose()
        if (failure.code !== 'branch-exists') refused = failure.words
        else {
            createError = failure.words
            createInput?.focus()
        }
    }

    function typed(): void {
        refused = createError = null
    }
</script>

<!-- The dialog is the form: Enter in the new branch's name creates it. -->
<Dialog open title="Branches" testId="git-branches" size="md" placement="top" {onclose} onsubmit={() => void create()}>
    {#snippet body()}
        {#if !connected}
            <p class="gk-error" role="alert" data-testid="git-branch-stopped">{BRIDGE_NOT_CONNECTED}</p>
        {:else if refused}
            <p class="gk-error" role="alert" data-testid="git-branch-error">{refused}</p>
        {/if}
        <div class="gk-field mb-4">
            <label class="gk-label" for="git-new-branch">New branch{current === null ? '' : ` from ${current}`}</label>
            <div class="flex items-center gap-2">
                <input
                    id="git-new-branch"
                    class="gk-input"
                    data-testid="git-new-branch"
                    autocomplete="off"
                    spellcheck="false"
                    bind:value={created}
                    bind:this={createInput}
                    aria-invalid={createError ? 'true' : undefined}
                    aria-describedby={createError ? 'git-new-branch-error' : undefined}
                    oninput={typed}
                />
                <button type="submit" class="gk-button" aria-disabled={busy || !connected} data-testid="git-create-branch">Create</button>
            </div>
            {#if createError}<p class="gk-error" id="git-new-branch-error" role="alert" data-testid="git-new-branch-error">{createError}</p>{/if}
        </div>
        <FilterInput value={filter} ontext={(text) => (filter = text)} onclear={() => (filter = '')} clearLabel="Clear the filter" onkeydown={(event) => event.key === 'Enter' && event.preventDefault()} placeholder="Filter branches" aria-label="Filter branches" data-testid="git-branch-filter" />
        {#if failed}
            <p class="gk-error mt-2" role="alert" data-testid="git-branches-failed">{failed}</p>
        {:else if names === null}
            <p class="gk-hint mt-2" role="status">Reading branches…</p>
        {:else if matching.length === 0}
            <p class="gk-hint mt-2">No branches match.</p>
        {/if}
        <ul class="mt-2 max-h-80 overflow-y-auto" aria-label="Branches">
            {#each matching as name (name)}
                <li>
                    <button type="button" class="gk-menu-item w-full" data-testid="git-branch" aria-current={name === current ? 'true' : undefined} aria-disabled={busy || !connected} onclick={() => void choose(name)}>
                        <span class="truncate" class:font-semibold={name === current}>{name}</span>
                        {#if name === current}<span class="ml-auto text-(--gk-text-muted)">checked out</span>{/if}
                    </button>
                </li>
            {/each}
        </ul>
    {/snippet}
</Dialog>
