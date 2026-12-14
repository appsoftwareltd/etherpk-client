<script lang="ts">
    /**
     * One of the Git View's two lists: staged changes, or changes not staged. Pressing a row shows
     * the diff. What can be done to a row is on the row, shown on hover and on keyboard focus, and
     * always under a finger.
     */
    import type { GitChange, GitChangeKind } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import { iconSvg } from '#lib/surface/icons.js'

    import { gitWorkspace } from '../git-session.svelte'
    import { STATE_COLOURS, STATE_LETTERS, STATE_NAMES, labelIn } from '../model'

    interface Action {
        label: string
        icon: string
        run(changes: GitChange[]): void
        /** Whether it can be done to a change. One for the whole list is done to the changes it can be. */
        when: (change: GitChange) => boolean
    }

    let {
        title,
        side,
        changes,
        actions,
        all,
        busy,
        empty,
        notes = [],
    }: {
        title: string
        side: 'staged' | 'unstaged'
        changes: readonly GitChange[]
        actions: readonly Action[]
        /** What the heading offers for the whole list. */
        all: readonly Action[]
        busy: boolean
        empty?: string
        /** What to know before acting on the list. */
        notes?: readonly string[]
    } = $props()

    const git = $derived(gitWorkspace.current)
    const id = $props.id()

    /** A list longer than this draws its first rows, and the rest when asked: thousands of rows hold the page. */
    const FIRST = 200
    let showAll = $state(false)
    const shown = $derived(showAll ? changes : changes.slice(0, FIRST))

    const stateOn = (change: GitChange): GitChangeKind => (side === 'staged' ? change.staged : change.unstaged) ?? 'modified'

    function run(action: Action, list: readonly GitChange[]): void {
        if (!busy) action.run(list.filter(action.when))
    }

    // --- the keyboard ---------------------------------------------------------------------------
    // A row goes when its file is staged, unstaged or discarded. The keyboard moves to the same
    // action of the row that takes its place, else the one before, else the list's heading.

    let section = $state<HTMLElement>()
    let heading = $state<HTMLElement>()
    const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[data-testid="git-change"]')]
    let held: { row: number; action: string | undefined } | null = null
    $effect.pre(() => {
        void changes
        const at = document.activeElement
        held = null
        if (!(at instanceof HTMLElement) || !section?.contains(at)) return
        const row = at.closest<HTMLElement>('[data-testid="git-change"]')
        held = { row: row === null ? -1 : rowsOf(section).indexOf(row), action: at.dataset.action }
    })
    $effect(() => {
        void changes
        if (held === null || document.activeElement !== document.body) return
        const rows = section && held.row >= 0 ? rowsOf(section) : []
        const buttons = [...(rows[Math.min(held.row, rows.length - 1)]?.querySelectorAll<HTMLElement>('button') ?? [])]
        const next = buttons.find((button) => button.dataset.action === held?.action) ?? buttons[0] ?? heading
        next?.focus()
    })
</script>

<section class="list" bind:this={section} aria-labelledby="{id}-heading" data-testid="git-{side}">
    <div class="heading">
        <h3 id="{id}-heading" tabindex="-1" bind:this={heading}>{title}</h3>
        <span class="count" data-testid="git-{side}-count">{changes.length}</span>
        <span class="tools">
            {#each all.filter((each) => changes.some(each.when)) as action (action.label)}
                <button type="button" class="gk-icon-button size-7" aria-label={action.label} data-tooltip={action.label} aria-disabled={busy} onclick={() => run(action, changes)}>
                    <!-- eslint-disable-next-line svelte/no-at-html-tags -- the icon table's own constant markup -->
                    {@html iconSvg(action.icon)}
                </button>
            {/each}
        </span>
    </div>
    {#each notes as note (note)}
        <p class="note" data-testid="git-list-note">{note}</p>
    {/each}
    {#if changes.length === 0 && empty}
        <p class="note" data-testid="git-empty">{empty}</p>
    {:else}
        <ul>
            {#each shown as change (change.path)}
                {@const label = git ? labelIn(git.state.status, change.path, git.labelOf) : { title: change.path, detail: '' }}
                {@const kind = stateOn(change)}
                {@const path = change.from === null ? change.path : `${change.from} to ${change.path}`}
                <li class="row" data-testid="git-change" data-path={change.path} data-state={kind}>
                    <button
                        type="button"
                        class="name"
                        data-own-button-style="a row of a list"
                        onclick={() => git?.openDiff({ side, path: change.path })}
                        data-tooltip={path}
                        aria-description={path}
                    >
                        <span class="title" class:gone={kind === 'deleted'} style:color={STATE_COLOURS[kind]}>{label.title}</span>
                        {#if label.detail}<span class="detail">{label.detail}</span>{/if}
                    </button>
                    <span class="actions">
                        {#each actions as action (action.label)}
                            {#if action.when(change)}
                                {@const words = `${action.label}: ${label.title}`}
                                <button type="button" class="gk-icon-button size-7" data-action={action.label} aria-label={words} data-tooltip={words} aria-disabled={busy} onclick={() => run(action, [change])}>
                                    <!-- eslint-disable-next-line svelte/no-at-html-tags -- the icon table's own constant markup -->
                                    {@html iconSvg(action.icon)}
                                </button>
                            {/if}
                        {/each}
                    </span>
                    <span class="letter" style:color={STATE_COLOURS[kind]} role="img" aria-label={STATE_NAMES[kind]} title={STATE_NAMES[kind]}>{STATE_LETTERS[kind]}</span>
                </li>
            {/each}
        </ul>
        {#if changes.length > shown.length}
            <button type="button" class="gk-button gk-button--small" data-testid="git-show-all" onclick={() => (showAll = true)}>Show all {changes.length}</button>
        {/if}
    {/if}
</section>

<style>
    .heading {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-height: 1.75rem;
        padding-left: 0.375rem;
    }
    h3:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: 2px;
        border-radius: 0.25rem;
    }
    h3 {
        margin: 0;
        color: var(--gk-text-muted);
        font-size: 0.875rem;
        font-weight: 500;
        letter-spacing: 0.04em;
        text-transform: uppercase;
    }
    .count {
        flex: 1;
        color: var(--gk-text-muted);
    }
    .tools,
    .actions {
        display: flex;
        flex: none;
        gap: 0.25rem;
    }
    ul {
        margin: 0 0 0.5rem;
        padding: 0;
        list-style: none;
    }
    .row {
        display: flex;
        align-items: center;
        gap: 0.375rem;
        min-height: 1.75rem;
        padding: 0 0.375rem;
        border-radius: 0.25rem;
        content-visibility: auto;
        contain-intrinsic-size: auto 1.75rem;
    }
    .row:hover,
    .row:focus-within {
        background: var(--gk-menu-hover);
    }
    .name {
        display: flex;
        flex: 1;
        gap: 0.375rem;
        min-width: 0;
        padding: 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        white-space: nowrap;
        cursor: pointer;
    }
    .name:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: 2px;
        border-radius: 0.25rem;
    }
    .title {
        flex: 0 1 auto;
        min-width: 3rem;
        overflow: hidden;
        text-overflow: ellipsis;
    }
    .title.gone {
        text-decoration: line-through;
    }
    .detail {
        flex: 0 1000 auto;
        min-width: 0;
        overflow: hidden;
        color: var(--gk-text-muted);
        text-overflow: ellipsis;
    }
    .letter {
        flex: none;
        width: 1rem;
        text-align: center;
    }
    .note {
        margin: 0;
        padding: 0.25rem 0.375rem;
        color: var(--gk-text-muted);
    }
    /* Shown on the row in use. Under a finger there is no hover, so they are always there. */
    @media (hover: hover) and (pointer: fine) {
        .row:not(:hover):not(:focus-within) .actions {
            position: absolute;
            width: 1px;
            height: 1px;
            overflow: hidden;
            clip-path: inset(50%);
        }
    }
    @media (pointer: coarse) {
        .row {
            min-height: 2.75rem;
        }
        .gk-icon-button {
            width: 2.75rem;
            height: 2.75rem;
        }
        .name {
            min-height: 2.75rem;
            align-items: center;
        }
    }
</style>
