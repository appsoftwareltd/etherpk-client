<script lang="ts">
    /**
     * The [[Git View]]: what changed in the repository the open folder is in, and, with the
     * [[Git Bridge]] connected, committing, switching branch, pulling and pushing (ADR 0201).
     *
     * A message being written outlives the View, which a phone's drawer unmounts, and a reload.
     */
    import { onMount } from 'svelte'

    import ConfirmDialog from '@appsoftwareltd/etherpk-shared/confirm-dialog'
    import type { GitChange } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import type { ViewProps } from '#lib/layout/index.js'
    import { hasKeyboard } from '#lib/surface/control-help.js'
    import { iconSvg } from '#lib/surface/icons.js'
    import { isApplePlatform } from '#lib/surface/keybindings.js'

    import { CONNECT_TO_SEE, CONNECT_TO_WRITE, LIMITED_BRANCHES, NOT_A_REPOSITORY, NOTHING_STAGED, OUT_OF_REACH, READER_WORDS, READ_ONLY, canFinish, operationName, operationWords } from '../errors'
    import { ON_PHONE } from '../device'
    import { gitWorkspace } from '../git-session.svelte'
    import type { GitAction } from '../git-session-core'
    import { amendQuestion, apartWords, canDiscard, discardOf, discardQuestion, hasConflictMarkers, inFolder, inStageAll, isNamable, nameOf, pathsToStage, pathsToUnstage, sections, toPushWords } from '../model'
    import BranchDialog from './BranchDialog.svelte'
    import ChangeList from './ChangeList.svelte'
    import ConnectGitBridge from './ConnectGitBridge.svelte'
    import GitNotices from './GitNotices.svelte'

    let { view: _view }: ViewProps = $props()

    const git = $derived(gitWorkspace.current)
    const state_ = $derived(git?.state)
    const status = $derived(state_?.status ?? null)
    const lists = $derived(status === null ? { staged: [], changes: [] } : sections(status))
    const writable = $derived(state_?.bridge.kind === 'connected')
    /** Set while EtherPK has only this folder's part of the repository it is inside (ADR 0241). */
    const limit = $derived(status?.limit ?? null)
    const busy = $derived(state_?.running != null)
    /** Committing is EtherPK's to offer: nothing stopped part way has to be finished in a terminal. */
    const commits = $derived(status !== null && (status.operation === null || canFinish(status.operation, limit !== null)))

    let message = $state('')
    /** A commit was asked for and refused: why shows until it no longer holds, or the message changes. */
    let refused = $state(false)
    let messageInput = $state<HTMLTextAreaElement>()
    let branchesOpen = $state(false)
    /** What the person is asked before it is done. */
    let asking = $state.raw<{ title: string; message: string; confirm: string; destructive: boolean; run(): void } | null>(null)

    /** The chord that commits, or null: a phone has no keys to name. */
    const commitChord = hasKeyboard() ? (isApplePlatform() ? 'Cmd+Enter' : 'Ctrl+Enter') : null

    const draftKey = $derived(git ? `etherpk-git-message:${git.id}` : null)
    onMount(() => {
        try {
            if (draftKey) message = localStorage.getItem(draftKey) ?? ''
        } catch {
            // Private mode: the message lasts while the View does.
        }
    })
    function keepDraft(): void {
        try {
            if (!draftKey) return
            if (message === '') localStorage.removeItem(draftKey)
            else localStorage.setItem(draftKey, message)
        } catch {
            // The same.
        }
    }

    const RUNNING: Partial<Record<string, string>> = { fetch: 'Fetching…', pull: 'Pulling…', push: 'Pushing…', commit: 'Committing…', amend: 'Amending…', switch: 'Switching branch…', 'create-branch': 'Creating the branch…', continue: 'Continuing…', abort: 'Aborting…' }

    const operation = $derived(status?.operation ? operationWords(status.operation, limit !== null) : null)
    const apart = $derived(status === null ? null : apartWords(status))
    const toPush = $derived(status === null ? null : toPushWords(status))

    async function run(action: GitAction): Promise<boolean> {
        return git ? git.session.run(action) : false
    }

    /** The person asked for the repository to be read again, and it is being. */
    let refreshing = $state(false)
    async function refresh(): Promise<void> {
        if (!git || refreshing) return
        refreshing = true
        try {
            await git.session.refresh({ history: true })
        } finally {
            refreshing = false
        }
    }

    const stage = (changes: GitChange[]) => void run({ op: 'stage', paths: pathsToStage(changes) })
    const unstage = (changes: GitChange[]) => void run({ op: 'unstage', paths: pathsToUnstage(changes) })

    /** Whether a file in conflict still holds one, as far as its text can be read here. */
    async function stillConflicted(change: GitChange): Promise<boolean> {
        const own = change.unstaged === 'conflicted' ? inFolder(status?.prefix ?? '', change.path) : null
        return own !== null && hasConflictMarkers((await git?.readWorking(own)) ?? '')
    }
    /** Stage one file. A conflict that is still in its text would be committed as it stands, so that is asked about. */
    async function stageOne(change: GitChange): Promise<void> {
        if (!(await stillConflicted(change))) return stage([change])
        asking = {
            title: `Stage ${nameOf(change.path)} with its conflict?`,
            message: 'The file still has conflict markers, the lines that start with <<<<<<< and >>>>>>>. If you stage the file now, the conflict markers are committed.',
            confirm: 'Stage',
            destructive: false,
            run: () => stage([change]),
        }
    }

    function askDiscard(changes: GitChange[]): void {
        const paths = discardOf(changes)
        if (paths.tracked.length + paths.untracked.length === 0) return
        asking = { ...discardQuestion(changes), run: () => void run({ op: 'discard', ...paths }) }
    }

    // --- what the lists offer -------------------------------------------------------------------

    /** Less files than changed are listed, so nothing here acts on all of them. */
    const part = $derived(status?.truncated === true)
    const stageAll = $derived(part ? 'Stage listed files' : 'Stage all')
    const plural = (count: number, one: string, many: string) => (count === 1 ? one : many)
    const unnamable = (list: readonly GitChange[], what: string) => {
        const count = list.filter((change) => !isNamable(change)).length
        return count === 0 ? [] : [`${count === 1 ? '1 file has a name' : `${count} files have names`} EtherPK cannot read. ${what} ${plural(count, 'the file', 'those files')} from a terminal.`]
    }
    const changesNotes = $derived(
        !writable ? [] : [...(lists.changes.some((change) => change.unstaged === 'conflicted') ? [`${stageAll} leaves out the files in conflict. Stage each of those files by itself.`] : []), ...unnamable(lists.changes, 'Stage')],
    )
    const stagedNotes = $derived(writable ? unnamable(lists.staged, 'Unstage') : [])

    /** Why the commit cannot be asked for yet, or null. */
    function notReady(): string | null {
        if (message.trim() === '') return 'Write a commit message first.'
        // A merge or a rebase that stopped can be committed with nothing staged beside it.
        return lists.staged.length === 0 && !status?.operation ? NOTHING_STAGED : null
    }

    const messageError = $derived(refused ? notReady() : null)

    async function commit(): Promise<void> {
        if (!git || busy) return
        // The list can be older than the repository: staged a moment ago, here or in a terminal.
        if (message.trim() !== '' && notReady() !== null) await git.session.refresh()
        refused = notReady() !== null
        if (refused) return messageInput?.focus()
        const written = message
        if (!(await run({ op: 'commit', message: written }))) return
        // Anything typed since is the next message.
        if (message === written) message = ''
        keepDraft()
    }

    function askAmend(): void {
        if (!git || busy || !status?.head) return
        refused = false
        const amend = async () => {
            const written = message
            if ((await run({ op: 'amend', message: written.trim() === '' ? null : written })) && message === written) {
                message = ''
                keepDraft()
            }
        }
        // On the remote already, or it can be: a push after the amend is refused until it is put right.
        const question = amendQuestion(status)
        if (question) asking = { ...question, destructive: true, run: () => void amend() }
        else void amend()
    }

    async function sync(): Promise<void> {
        // There is nothing to pull from a branch the remote has no more.
        if (status?.upstream && !status.upstream.gone && !(await run({ op: 'pull' }))) return
        await run({ op: 'push' })
    }

    /**
     * Where the dialogs are put: in the page, not the View. A sidebar's pane is what `fixed` is measured
     * from in it, so a dialog left there covers the pane alone, and is hidden with it.
     */
    function inBody(node: HTMLElement): () => void {
        document.body.append(node)
        return () => node.remove()
    }

    function askAbort(): void {
        if (!status?.operation) return
        const name = operationName(status.operation.kind)
        asking = { title: `Abort the ${name}?`, message: `The folder goes back to how it was before the ${name}. Changes you made since the ${name} started are lost.`, confirm: 'Abort', destructive: true, run: () => void run({ op: 'abort' }) }
    }

    // --- the keyboard ---------------------------------------------------------------------------

    /** Connecting, or the Git Bridge stopping, takes what had the keyboard off the page: the View has it then. */
    let root = $state<HTMLElement>()
    let hadFocus = false
    const layout = $derived(`${state_?.phase} ${writable}`)
    $effect.pre(() => {
        void layout
        hadFocus = root?.contains(document.activeElement) ?? false
    })
    $effect(() => {
        void layout
        if (hadFocus && document.activeElement === document.body) root?.focus({ preventScroll: true })
    })
</script>

{#snippet connection()}
    {#if writable && git && state_?.bridge.kind === 'connected'}
        <p class="note connected" data-testid="git-connected">
            Connected to the Git Bridge for <span class="folder" data-testid="git-connected-folder">{state_.bridge.label}</span>{state_.bridge.hooks ? ', with hooks on' : ''}.
            <button type="button" class="gk-link" data-testid="git-disconnect" onclick={() => git.session.disconnect()}>Disconnect</button>
        </p>
    {:else if git}
        <ConnectGitBridge />
    {/if}
{/snippet}

<div class="git" data-testid="git-view" tabindex="-1" bind:this={root}>
    {#if git}<GitNotices {git} {refreshing} onrefresh={() => void refresh()} />{/if}
    {#if !git || state_?.phase === 'reading'}
        <p class="note" role="status" data-testid="git-reading">Reading the repository…</p>
        {#if writable}{@render connection()}{/if}
    {:else}
        {#if state_?.phase === 'none'}
            <p class="note" data-testid="git-none">{NOT_A_REPOSITORY}</p>
            {#if !writable}<p class="note">{CONNECT_TO_SEE}</p>{/if}
        {:else if state_?.phase === 'out-of-reach' || state_?.phase === 'unavailable'}
            <!-- With the Git Bridge connected, what is wrong is said above. -->
            {#if writable && !state_.readError}
                <p class="note" role="status">Reading the repository…</p>
            {:else if !writable && state_.unavailable}
                <p class="note" data-testid="git-unavailable">{READER_WORDS[state_.unavailable]}</p>
            {:else if !writable && state_.bridge.kind !== 'stopped'}
                <p class="note" data-testid="git-out-of-reach">{OUT_OF_REACH}</p>
            {/if}
        {:else if status}
            <div class="branch">
                {#if writable && !limit}
                    <button type="button" class="gk-button gk-button--small min-w-0" data-testid="git-branch-button" onclick={() => (branchesOpen = true)}>
                        <span class="truncate">{status.branch ?? 'No branch'}</span>
                    </button>
                {:else}
                    <span class="branch-name" data-testid="git-branch-name">{status.branch ?? 'No branch'}</span>
                {/if}
                <span class="tools">
                    <button type="button" class="gk-icon-button size-7" aria-label="Commit history" data-tooltip="Commit history" data-testid="git-open-history" onclick={() => git.openHistory()}>
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the icon table's own constant markup -->
                        {@html iconSvg('git-commit')}
                    </button>
                    <button type="button" class="gk-icon-button size-7" aria-label="Read the repository again" data-tooltip="Read the repository again" aria-busy={refreshing} aria-disabled={refreshing} data-testid="git-refresh" onclick={() => void refresh()}>
                        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the icon table's own constant markup -->
                        {@html iconSvg('refresh')}
                    </button>
                </span>
            </div>
            {#if limit}<p class="note" data-testid="git-limit">Limited to this folder. The repository is {limit.repository}.</p>{/if}
            {#if status.branch === null && !status.operation && !limit}
                <p class="note">No branch is checked out. Create a branch to keep the commits you create here.</p>
            {/if}
            {#if apart}<p class="note" data-testid="git-apart">{apart}</p>{/if}
            {#if toPush}<p class="note" data-testid="git-to-push">{toPush}</p>{/if}

            {#if operation}
                <div class="operation" role="status" data-testid="git-operation">
                    <p>{operation}</p>
                    {#if writable && commits}
                        <span class="buttons">
                            <button type="button" class="gk-button gk-button--small" aria-disabled={busy} data-testid="git-continue" onclick={() => void run({ op: 'continue' })}>Continue</button>
                            <button type="button" class="gk-button gk-button--small" aria-disabled={busy} data-testid="git-abort" onclick={askAbort}>Abort</button>
                        </span>
                    {/if}
                </div>
            {/if}

            {#if writable}
                <div class="buttons remote">
                    <button type="button" class="gk-button gk-button--small" aria-disabled={busy} data-testid="git-fetch" onclick={() => void run({ op: 'fetch' })}>Fetch</button>
                    {#if !limit}
                        <button type="button" class="gk-button gk-button--small" aria-disabled={busy} data-testid="git-pull" onclick={() => void run({ op: 'pull' })}>Pull</button>
                    {/if}
                    <button type="button" class="gk-button gk-button--small" aria-disabled={busy} data-testid="git-push" onclick={() => void run({ op: 'push' })}>Push</button>
                    {#if !limit}
                        <button type="button" class="gk-button gk-button--small" aria-disabled={busy} data-testid="git-sync" data-tooltip="Pull, then push" aria-description="Pull, then push" onclick={() => void sync()}>Sync</button>
                    {/if}
                </div>
                <!-- What is stopped says the same above, with the way out of it. -->
                {#if limit && !operation}<p class="note" data-testid="git-limited-branches">{LIMITED_BRANCHES}</p>{/if}
                <p class="running" role="status" data-testid="git-running">{state_?.running ? (RUNNING[state_.running] ?? '') : ''}</p>
                {#if commits}
                    <form
                        class="message"
                        onsubmit={(event) => {
                            event.preventDefault()
                            void commit()
                        }}
                    >
                        <textarea
                            class="gk-input"
                            rows="3"
                            aria-label="Commit message"
                            placeholder="Commit message"
                            data-testid="git-message"
                            bind:value={message}
                            bind:this={messageInput}
                            aria-invalid={messageError ? 'true' : undefined}
                            aria-describedby={messageError ? 'git-message-error' : commitChord ? 'git-message-hint' : undefined}
                            oninput={() => {
                                refused = false
                                keepDraft()
                            }}
                            onkeydown={(event) => {
                                if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
                                event.preventDefault()
                                void commit()
                            }}
                        ></textarea>
                        {#if messageError}
                            <p class="gk-error" id="git-message-error" role="alert" data-testid="git-message-error">{messageError}</p>
                        {:else if commitChord}
                            <p class="gk-hint" id="git-message-hint">{commitChord} commits.</p>
                        {/if}
                        <span class="buttons">
                            <button type="button" class="gk-button" aria-disabled={busy || !status.head} data-testid="git-amend" onclick={askAmend}>Amend last commit</button>
                            <button type="submit" class="gk-button gk-button--primary" aria-disabled={busy} data-testid="git-commit">Commit</button>
                        </span>
                    </form>
                {/if}
            {:else}
                <p class="note" data-testid="git-read-only">
                    {ON_PHONE ? READ_ONLY : `${READ_ONLY} ${CONNECT_TO_WRITE}`}
                </p>
            {/if}

            {#if part}
                <p class="note" data-testid="git-truncated">More files changed than are listed here.</p>
            {/if}
            <ChangeList
                title="Staged changes"
                side="staged"
                changes={lists.staged}
                {busy}
                notes={stagedNotes}
                actions={writable ? [{ label: 'Unstage', icon: 'git-unstage', run: unstage, when: isNamable }] : []}
                all={writable ? [{ label: part ? 'Unstage listed files' : 'Unstage all', icon: 'git-unstage', run: unstage, when: isNamable }] : []}
            />
            <ChangeList
                title="Changes"
                side="unstaged"
                changes={lists.changes}
                {busy}
                notes={changesNotes}
                empty={lists.staged.length === 0 && !part ? 'No changes.' : undefined}
                actions={writable
                    ? [
                          { label: 'Discard changes', icon: 'undo', run: askDiscard, when: canDiscard },
                          { label: 'Stage', icon: 'git-stage', run: ([change]) => void stageOne(change), when: isNamable },
                      ]
                    : []}
                all={writable
                    ? [
                          { label: part ? 'Discard changes to listed files' : 'Discard all changes', icon: 'undo', run: askDiscard, when: canDiscard },
                          { label: stageAll, icon: 'git-stage', run: stage, when: inStageAll },
                      ]
                    : []}
            />
        {/if}
        {@render connection()}
    {/if}

    <div {@attach inBody}>
        {#if branchesOpen && !limit}
            <BranchDialog onclose={() => (branchesOpen = false)} />
        {/if}

        {#if asking}
            <ConfirmDialog
                open={true}
                title={asking.title}
                message={asking.message}
                confirmLabel={asking.confirm}
                destructive={asking.destructive}
                onconfirm={() => {
                    const doing = asking
                    asking = null
                    doing?.run()
                }}
                oncancel={() => (asking = null)}
            />
        {/if}
    </div>
</div>

<style>
    .git {
        height: 100%;
        overflow: auto;
        padding: 0.5rem 0.5rem 1rem;
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
        overflow-wrap: break-word;
    }
    .note,
    .running {
        margin: 0;
        padding: 0.25rem 0.375rem;
        color: var(--gk-text-muted);
    }
    .running {
        min-height: 1.75rem;
    }
    .branch {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        padding-left: 0.375rem;
    }
    .branch-name {
        overflow: hidden;
        color: var(--gk-text-strong);
        font-weight: 500;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .tools {
        display: flex;
        flex: none;
        gap: 0.25rem;
        margin-left: auto;
    }
    .buttons {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
    }
    .remote {
        padding: 0.375rem;
    }
    .message {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
        padding: 0 0.375rem 0.75rem;
    }
    .message .buttons {
        justify-content: flex-end;
    }
    .message p {
        margin: 0;
    }
    .operation {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        margin: 0 0.375rem 0.5rem;
        padding: 0.5rem;
        border-radius: 0.5rem;
        background: var(--gk-warning-surface);
        color: var(--gk-text-strong);
    }
    .operation p {
        margin: 0;
    }
    .connected {
        margin-top: 0.5rem;
    }
    .folder {
        color: var(--gk-text-default);
        overflow-wrap: anywhere;
    }
    /* The keyboard rests here when what had it has gone: nothing to see, and the next Tab goes on from it. */
    .git:focus {
        outline: none;
    }
    @media (pointer: coarse) {
        .tools .gk-icon-button {
            width: 2.75rem;
            height: 2.75rem;
        }
        .connected .gk-link {
            display: inline-flex;
            align-items: center;
            min-height: 2.75rem;
        }
    }
</style>
