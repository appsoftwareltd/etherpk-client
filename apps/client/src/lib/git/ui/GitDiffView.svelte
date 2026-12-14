<script lang="ts">
    /**
     * What changed in one file, read only: the folder against the index, the index against the last
     * commit, or a commit against the one before it. Side by side where there is room, else in one
     * column. The text of a [[Protected Document]] is never shown.
     */
    import { onDestroy, untrack } from 'svelte'

    import { type GitBlob, GIT_BLOB_LIMIT } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import type { ViewProps } from '#lib/layout/index.js'

    import { CHANGES_OUT_OF_REACH, NOT_A_REPOSITORY, describeFailure } from '../errors'
    import { type DiffTarget, gitWorkspace, readDiffKey } from '../git-session.svelte'
    import { inFolder } from '../model'
    import { type DiffShown, readDiff, sameDiff } from '../read-diff'

    let { view }: ViewProps = $props()

    const git = $derived(gitWorkspace.current)
    const target = $derived(readDiffKey(view.target))
    let shown = $state.raw<DiffShown | null>(null)
    let failed = $state<string | null>(null)
    let host = $state<HTMLElement>()
    let width = $state(0)
    let asked = 0

    const NARROW = 720
    const unified = $derived(width > 0 && width < NARROW)

    async function working(path: string): Promise<GitBlob> {
        const own = inFolder(git!.state.status?.prefix ?? '', path)
        if (own === null) return { kind: 'missing' }
        const text = await git!.readWorking(own)
        if (text === null) return { kind: 'binary' }
        return text.length > GIT_BLOB_LIMIT ? { kind: 'too-large' } : { kind: 'text', text }
    }

    async function read(of: DiffTarget): Promise<void> {
        const mine = ++asked
        try {
            const workspace = git!
            const next = await readDiff(of, {
                source: workspace.session.source(),
                status: workspace.state.status,
                working,
                isProtected: (texts) => workspace.isProtected(inFolder(workspace.state.status?.prefix ?? '', of.path) ?? '', texts),
            })
            if (mine !== asked) return
            failed = null
            // An equal answer leaves what is drawn, and where it is scrolled to, alone.
            if (!sameDiff(shown, next)) shown = next
        } catch (error) {
            if (mine === asked) failed = describeFailure('blob', error)
        }
    }

    // A change on disk, a stage or a commit: read it again. An equal answer leaves what is drawn alone.
    // Each on its own: the state is a new object whenever anything of it changes.
    const status = $derived(git?.state.status)
    const epoch = $derived(git?.state.epoch)
    const phase = $derived(git?.state.phase)
    $effect(() => {
        void status
        void epoch
        const of = target
        if (of && phase === 'ready') untrack(() => void read(of))
    })

    let drawn: { destroy(): void } | null = null
    const clear = () => {
        drawn?.destroy()
        drawn = null
    }
    $effect(() => {
        const into = host
        const what = shown
        const narrow = unified
        if (!into || what?.kind !== 'diff' || target === null) return clear()
        let gone = false
        // Its library is loaded with the first diff.
        void import('../diff-editor').then(({ drawDiff }) => {
            if (gone) return
            clear()
            drawn = drawDiff(into, { before: what.before, after: what.after, name: target.path, unified: narrow })
        })
        return () => {
            gone = true
        }
    })
    onDestroy(() => {
        asked++
        clear()
    })

    const describe = $derived.by(() => {
        if (target === null) return ''
        if (target.side === 'commit') return `${target.path}, in commit ${target.oid.slice(0, 8)}`
        return target.side === 'staged' ? `${target.path}, the last commit and what is staged` : `${target.path}, what is staged and the file now`
    })
    const ownPath = $derived(target === null ? null : inFolder(git?.state.status?.prefix ?? '', target.path))
</script>

<div class="diff" data-testid="git-diff" bind:clientWidth={width}>
    {#if target === null}
        <p class="note">This tab does not name a file.</p>
    {:else}
        <div class="head">
            <span class="path" data-testid="git-diff-path">{describe}</span>
            {#if target.side !== 'commit' && ownPath !== null}
                <button type="button" class="gk-button gk-button--small" data-testid="git-diff-open" onclick={() => git?.openFile(ownPath)}>Open the file</button>
            {/if}
        </div>
        {#if failed}
            <p class="note gk-error" role="alert" data-testid="git-diff-failed">{failed}</p>
        {:else if phase === 'none'}
            <p class="note">{NOT_A_REPOSITORY}</p>
        {:else if phase === 'unavailable' || phase === 'out-of-reach'}
            <p class="note">{git?.state.readError ?? CHANGES_OUT_OF_REACH}</p>
        {:else if shown === null}
            <p class="note" role="status">Reading the changes…</p>
        {:else if shown.kind === 'words'}
            <p class="note" data-testid="git-diff-words">{shown.words}</p>
        {/if}
        <div class="editors" class:hidden={shown?.kind !== 'diff'} bind:this={host} data-testid="git-diff-editors"></div>
    {/if}
</div>

<style>
    .diff {
        display: flex;
        flex-direction: column;
        height: 100%;
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
    }
    .head {
        display: flex;
        flex: none;
        align-items: center;
        gap: 0.75rem;
        padding: 0.375rem 0.75rem;
        border-bottom: 1px solid var(--gk-border-soft);
    }
    .path {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        color: var(--gk-text-muted);
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .note {
        margin: 0;
        padding: 0.5rem 0.75rem;
        color: var(--gk-text-muted);
    }
    .editors {
        flex: 1;
        min-height: 0;
        overflow: auto;
    }
    .editors.hidden {
        display: none;
    }
</style>
