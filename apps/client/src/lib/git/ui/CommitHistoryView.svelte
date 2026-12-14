<script lang="ts">
    /**
     * The [[Commit History]]: every commit, newest first, with a line drawn for each branch
     * (lanes.ts). Only the rows on screen are drawn, so a history of thousands scrolls freely. The
     * arrows move through it, and the commit chosen shows its message and files underneath.
     */
    import { tick, untrack } from 'svelte'
    import { MediaQuery } from 'svelte/reactivity'

    import type { GitChangeKind, GitCommit, GitCommitDetails, GitLog, GitRef } from '@appsoftwareltd/etherpk-shared/git-bridge'

    import type { ViewProps } from '#lib/layout/index.js'
    import { iconSvg } from '#lib/surface/icons.js'

    import { HISTORY_OUT_OF_REACH, NOT_A_REPOSITORY, describeFailure } from '../errors'
    import { type DiffTarget, gitWorkspace } from '../git-session.svelte'
    import { assignLanes } from '../lanes'
    import { STATE_COLOURS, STATE_LETTERS, STATE_NAMES, labelIn, moreOutside, sameRefs, stateOf } from '../model'

    let { view: _view }: ViewProps = $props()

    const PAGE = 5000
    const LANE = 14
    /** A picture wider than this is cut, so the words keep their room. */
    const MAX_LANES = 14
    /** Rows drawn beyond the ones on screen. */
    const SPARE = 10
    /** A commit's files are drawn up to this many, and the rest when asked: thousands of rows hold the page. */
    const FIRST_FILES = 200

    const git = $derived(gitWorkspace.current)
    let limit = $state(PAGE)
    let log = $state.raw<GitLog | null>(null)
    let failed = $state<string | null>(null)
    let loading = $state(false)
    let asked = 0

    async function read(): Promise<void> {
        const workspace = git
        if (!workspace) return
        const mine = ++asked
        loading = true
        try {
            const next = await workspace.session.source().log(limit)
            if (mine !== asked) return
            log = next
            failed = null
        } catch (error) {
            if (mine === asked) failed = describeFailure('log', error)
        } finally {
            if (mine === asked) loading = false
        }
    }

    // Each on its own: the state is a new object whenever anything of it changes.
    const epoch = $derived(git?.state.epoch)
    const phase = $derived(git?.state.phase)
    // The history may have changed, or more of it is wanted.
    $effect(() => {
        void epoch
        void limit
        if (phase === 'ready') untrack(() => void read())
    })

    /** The window is come back to: a branch or a tag can have moved elsewhere, which no status says. */
    async function glance(): Promise<void> {
        if (!git || !log || loading || phase !== 'ready') return
        const before = asked
        try {
            const now = await git.session.source().log(1)
            if (before === asked && !sameRefs(log, now)) await read()
        } catch (error) {
            // The read of the status that comes with the window says what is wrong.
            console.warn('[git] the branches could not be looked at again', error)
        }
    }

    const changed = $derived(git?.state.status?.changes.length ?? 0)
    /** The first row is the uncommitted changes, when there are any. */
    const offset = $derived(changed > 0 && log?.head != null ? 1 : 0)
    const lanes = $derived(assignLanes(log?.commits ?? [], log?.head ?? null, offset === 1))
    const refs = $derived.by(() => {
        const byOid = new Map<string, GitRef[]>()
        for (const ref of log?.refs ?? []) byOid.set(ref.oid, [...(byOid.get(ref.oid) ?? []), ref])
        return byOid
    })
    const total = $derived((log?.commits.length ?? 0) + offset)
    const laneColumns = $derived(Math.min(MAX_LANES, Math.max(1, lanes.width)))

    // --- the rows on screen ---------------------------------------------------------------------

    let scroller = $state<HTMLElement>()
    let scrollTop = $state(0)
    let height = $state(0)
    /** A finger needs 44px to land on a row. */
    const coarse = new MediaQuery('(pointer: coarse)', false)
    const rowHeight = $derived(coarse.current ? 44 : 28)
    const first = $derived(Math.max(0, Math.floor(scrollTop / rowHeight) - SPARE))
    const last = $derived(Math.min(total, Math.ceil((scrollTop + height) / rowHeight) + SPARE))
    const visible = $derived(Array.from({ length: Math.max(0, last - first) }, (_, at) => first + at))

    // --- the commit chosen ----------------------------------------------------------------------

    /** Kept by its commit, so a new commit above it does not move the choice. Empty: the uncommitted changes. */
    let chosen = $state<string | null>(null)
    let details = $state.raw<GitCommitDetails | null>(null)
    let detailsFailed = $state<string | null>(null)
    let detailsAsked = 0
    const chosenRow = $derived.by(() => {
        if (chosen === null) return -1
        if (chosen === '') return offset === 1 ? 0 : -1
        const at = log?.commits.findIndex((commit) => commit.oid === chosen) ?? -1
        return at < 0 ? -1 : at + offset
    })
    const chosenCommit = $derived(chosenRow < offset ? null : (log?.commits[chosenRow - offset] ?? null))

    async function readDetails(commit: GitCommit): Promise<void> {
        details = null
        detailsFailed = null
        const mine = ++detailsAsked
        try {
            const read = await git!.session.source().commitDetails(commit.oid, commit.parents[0] ?? null)
            if (mine === detailsAsked) details = read
        } catch (error) {
            if (mine === detailsAsked) detailsFailed = describeFailure('commit-details', error)
        }
    }

    let allFiles = $state(false)

    function choose(row: number): void {
        if (row < 0 || row >= total) return
        reveal(row)
        const commit = row < offset ? null : log!.commits[row - offset]
        if (commit !== null && commit.oid === chosen && details) return
        chosen = commit?.oid ?? ''
        allFiles = false
        if (commit === null) details = null
        else void readDetails(commit)
    }

    function reveal(row: number): void {
        if (!scroller) return
        const top = row * rowHeight
        if (top < scroller.scrollTop) scroller.scrollTop = top
        else if (top + rowHeight > scroller.scrollTop + height) scroller.scrollTop = top + rowHeight - height
    }

    // What is chosen opens under the list, which is shorter for it: the row stays in sight.
    let heightBefore = 0
    $effect(() => {
        const now = height
        untrack(() => {
            const top = chosenRow * rowHeight
            const inSight = chosenRow >= 0 && scroller !== undefined && top >= scroller.scrollTop - rowHeight && top < scroller.scrollTop + heightBefore
            heightBefore = now
            if (inSight) reveal(chosenRow)
        })
    })

    /** Close what is under the list, and give the list the keyboard. */
    async function unchoose(): Promise<void> {
        chosen = null
        details = null
        await tick()
        scroller?.focus({ preventScroll: true })
    }

    function escape(event: KeyboardEvent): void {
        if (event.key !== 'Escape' || chosen === null) return
        event.preventDefault()
        void unchoose()
    }

    function onkeydown(event: KeyboardEvent): void {
        if (event.altKey || event.ctrlKey || event.metaKey) return
        const page = Math.max(1, Math.floor(height / rowHeight) - 1)
        const at = chosenRow
        const to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: Math.min(total - 1, at + page), PageUp: Math.max(0, at - page), Home: 0, End: total - 1 }[event.key]
        if (event.key === 'Escape') return escape(event)
        if (to === undefined) return
        event.preventDefault()
        choose(Math.max(0, to))
    }

    // --- words ----------------------------------------------------------------------------------

    const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    const when = (seconds: number) => date.format(new Date(seconds * 1000))
    const x = (lane: number) => Math.min(lane, MAX_LANES - 1) * LANE + LANE / 2
    const colour = (at: number) => `var(--gk-commit-lane-${at + 1})`
    /** A line from a row's edge to its middle, or straight down past it. */
    const path = (from: number, to: number, y0: number, y1: number) => (from === to ? `M${x(from)} ${y0}V${y1}` : `M${x(from)} ${y0}C${x(from)} ${(y0 + y1) / 2} ${x(to)} ${(y0 + y1) / 2} ${x(to)} ${y1}`)
    const uncommitted = $derived(`Uncommitted changes (${changed})`)
    const option = (row: number) => `git-commit-row-${row}`
    /** A row of files under the list, of a commit or of what is not committed. */
    interface Listed {
        path: string
        kind: GitChangeKind
        target: DiffTarget
    }
    const listed = $derived.by<Listed[]>(() => {
        if (chosenCommit && details) {
            const { oid, parents } = chosenCommit
            return details.files.map((file) => ({ path: file.path, kind: file.kind, target: { side: 'commit', path: file.path, from: file.from, oid, parent: parents[0] ?? null } }))
        }
        if (chosen !== '') return []
        return (git?.state.status?.changes ?? []).map((change) => ({ path: change.path, kind: stateOf(change), target: { side: change.unstaged === null ? 'staged' : 'unstaged', path: change.path } }))
    })
    const REF_KINDS = { branch: 'branch', remote: 'remote branch', tag: 'tag' }
</script>

<svelte:window onfocus={() => void glance()} />

{#snippet fileRows()}
    <ul>
        {#each allFiles ? listed : listed.slice(0, FIRST_FILES) as file (file.path)}
            {@const label = git ? labelIn(git.state.status, file.path, git.labelOf) : { title: file.path, detail: '' }}
            <li>
                <button type="button" class="file" data-own-button-style="a row of a list" data-testid="commit-file" data-path={file.path} onclick={() => git?.openDiff(file.target)}>
                    <span class="letter" style:color={STATE_COLOURS[file.kind]} role="img" aria-label={STATE_NAMES[file.kind]}>{STATE_LETTERS[file.kind]}</span>
                    <span class="file-name">{label.title}</span>
                    {#if label.detail}<span class="file-detail">{label.detail}</span>{/if}
                </button>
            </li>
        {/each}
    </ul>
    {#if !allFiles && listed.length > FIRST_FILES}
        <button type="button" class="gk-button gk-button--small" data-testid="commit-show-all" onclick={() => (allFiles = true)}>Show all {listed.length}</button>
    {/if}
{/snippet}

{#snippet close()}
    <button type="button" class="gk-icon-button size-7 ml-auto" aria-label="Close" data-tooltip="Close" data-testid="commit-details-close" onclick={() => void unchoose()}>
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- the icon table's own constant markup -->
        {@html iconSvg('close')}
    </button>
{/snippet}

{#snippet tryAgain()}
    <div class="failed" role="alert" data-testid="commit-history-failed">
        <p class="gk-error">{failed}</p>
        <button type="button" class="gk-button gk-button--small" aria-busy={loading} aria-disabled={loading} data-testid="commit-history-again" onclick={() => !loading && void read()}>{loading ? 'Reading…' : 'Try again'}</button>
    </div>
{/snippet}

<div class="history" data-testid="commit-history">
    {#if !git || phase === 'none'}
        <p class="note">{NOT_A_REPOSITORY}</p>
    {:else if phase === 'unavailable' || phase === 'out-of-reach'}
        <p class="note" data-testid="commit-history-unavailable">{git.state.readError ?? HISTORY_OUT_OF_REACH}</p>
    {:else if failed && !log}
        {@render tryAgain()}
    {:else if !log}
        <p class="note" role="status">Reading history…</p>
    {:else if log.commits.length === 0}
        {#if failed}{@render tryAgain()}{/if}
        <p class="note" data-testid="commit-history-empty">{git.state.status?.limit ? 'No commits have changed this folder yet.' : 'No commits yet.'}</p>
    {:else}
        {#if failed}{@render tryAgain()}{/if}
        <div class="columns" aria-hidden="true" style:--lanes="{laneColumns * LANE}px">
            <span></span><span>Description</span><span class="date">Date</span><span class="author">Author</span><span class="oid">Commit</span>
        </div>
        <div
            class="rows"
            role="listbox"
            aria-label="Commits"
            tabindex="0"
            aria-activedescendant={chosenRow >= first && chosenRow < last ? option(chosenRow) : undefined}
            data-testid="commit-rows"
            bind:this={scroller}
            bind:clientHeight={height}
            onscroll={() => (scrollTop = scroller?.scrollTop ?? 0)}
            {onkeydown}
            style:--lanes="{laneColumns * LANE}px"
            style:--row="{rowHeight}px"
        >
            <div class="all" style:height="{total * rowHeight}px">
                {#each visible as row (row)}
                    {@const commit = row < offset ? null : log.commits[row - offset]}
                    {@const lane = commit ? lanes.rows[row - offset] : null}
                    <!-- svelte-ignore a11y_click_events_have_key_events (the list has the keyboard: its rows are reached with the arrows) -->
                    <div
                        id={option(row)}
                        class="row"
                        role="option"
                        tabindex="-1"
                        aria-selected={row === chosenRow}
                        aria-setsize={total}
                        aria-posinset={row + 1}
                        data-testid="commit-row"
                        data-oid={commit?.oid ?? ''}
                        style:top="{row * rowHeight}px"
                        onmousedown={(event) => {
                            // The list keeps the keyboard: its rows are reached with the arrows.
                            event.preventDefault()
                            scroller?.focus({ preventScroll: true })
                        }}
                        onclick={() => choose(row)}
                    >
                        <svg class="lanes" width={laneColumns * LANE} height={rowHeight} aria-hidden="true">
                            {#if lane}
                                {#each lane.above as line, at (at)}<path d={path(line.from, line.to, 0, rowHeight / 2)} stroke={colour(line.colour)} />{/each}
                                {#each lane.below as line, at (at)}<path d={path(line.from, line.to, rowHeight / 2, rowHeight)} stroke={colour(line.colour)} />{/each}
                                <circle cx={x(lane.lane)} cy={rowHeight / 2} r={commit!.oid === log.head ? 4.5 : 3.5} fill={commit!.oid === log.head ? 'var(--gk-surface-0)' : colour(lane.colour)} stroke={colour(lane.colour)} />
                            {:else}
                                <path d={path(0, 0, rowHeight / 2, rowHeight)} stroke={colour(0)} stroke-dasharray="2 2" />
                                <circle cx={x(0)} cy={rowHeight / 2} r="4.5" fill="var(--gk-surface-0)" stroke={colour(0)} stroke-dasharray="2 2" />
                            {/if}
                        </svg>
                        <span class="subject">
                            {#if commit && lane}
                                {#each refs.get(commit.oid) ?? [] as ref (`${ref.kind}:${ref.name}`)}
                                    <span class="ref" class:here={ref.kind === 'branch' && ref.name === log.branch} style:border-color={colour(lane.colour)} data-kind={ref.kind}>
                                        <span class="sr-only">{REF_KINDS[ref.kind]} </span>{ref.name}
                                    </span>
                                {/each}
                                {commit.subject || 'No message'}
                            {:else}
                                <strong>{uncommitted}</strong>
                            {/if}
                        </span>
                        <span class="date">{commit ? when(commit.time) : ''}</span>
                        <span class="author">{commit?.author ?? ''}</span>
                        <span class="oid">{commit?.oid.slice(0, 8) ?? ''}</span>
                    </div>
                {/each}
            </div>
        </div>
        {#if log.more}
            <div class="more">
                <span class="note">Showing the latest {log.commits.length.toLocaleString()} commits.</span>
                <button type="button" class="gk-button gk-button--small" aria-busy={loading} aria-disabled={loading} data-testid="commit-more" onclick={() => !loading && (limit += PAGE)}>{loading ? 'Loading…' : 'Load more'}</button>
            </div>
        {/if}
        {#if chosenCommit}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions (Escape closes it from any control in it, and Close is one of them) -->
            <section class="details" aria-label="Commit {chosenCommit.oid.slice(0, 8)}" data-testid="commit-details" onkeydown={escape}>
                <p class="meta"><span class="oid" data-testid="commit-oid">{chosenCommit.oid}</span><span>{chosenCommit.author}, {when(chosenCommit.time)}</span>{@render close()}</p>
                {#if detailsFailed}
                    <p class="gk-error" role="alert" data-testid="commit-details-failed">{detailsFailed}</p>
                {:else if details}
                    <pre data-testid="commit-message">{details.message}</pre>
                    {#if details.files.length === 0 && details.outside === 0}
                        <p class="note">No files changed.</p>
                    {/if}
                    {@render fileRows()}
                    {#if moreOutside(details.outside)}<p class="outside" data-testid="commit-outside">{moreOutside(details.outside)}</p>{/if}
                {:else}
                    <p class="note" role="status">Reading the commit…</p>
                {/if}
            </section>
        {:else if chosenRow === 0 && offset === 1}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the same) -->
            <section class="details" aria-label={uncommitted} data-testid="uncommitted-details" onkeydown={escape}>
                <p class="meta"><span>{uncommitted}</span>{@render close()}</p>
                {@render fileRows()}
            </section>
        {/if}
    {/if}
</div>

<style>
    .history {
        container-type: inline-size;
        display: flex;
        flex-direction: column;
        height: 100%;
        color: var(--gk-text-default);
        font-size: 0.875rem;
        line-height: 1.25rem;
    }
    .note {
        margin: 0;
        padding: 0.5rem 0.75rem;
        color: var(--gk-text-muted);
    }
    .failed {
        display: flex;
        flex: none;
        align-items: flex-start;
        gap: 0.5rem;
        padding: 0.5rem 0.75rem;
        background: var(--gk-danger-surface);
    }
    .failed p {
        flex: 1;
        min-width: 0;
        margin: 0;
        overflow-wrap: anywhere;
    }
    .columns,
    .row {
        display: grid;
        grid-template-columns: var(--lanes) minmax(0, 1fr) 11.5rem 9rem 5.5rem;
        align-items: center;
        gap: 0.75rem;
        padding: 0 0.75rem;
    }
    .columns {
        flex: none;
        height: 2rem;
        border-bottom: 1px solid var(--gk-border-soft);
        color: var(--gk-text-muted);
        font-weight: 500;
    }
    .rows {
        position: relative;
        flex: 1;
        min-height: 8rem;
        overflow: auto;
    }
    .rows:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: -2px;
    }
    .all {
        position: relative;
    }
    .row {
        position: absolute;
        right: 0;
        left: 0;
        height: var(--row);
        white-space: nowrap;
        cursor: pointer;
    }
    .row:hover {
        background: var(--gk-menu-hover);
    }
    .row[aria-selected='true'] {
        background: var(--gk-surface-2);
        color: var(--gk-text-strong);
    }
    .lanes path {
        fill: none;
        stroke-width: 2;
    }
    .lanes circle {
        stroke-width: 2;
    }
    .subject,
    .author,
    .date {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .subject strong {
        font-weight: 500;
    }
    .date,
    .author,
    .row .oid {
        color: var(--gk-text-muted);
    }
    .row .oid,
    .meta .oid {
        font-family: var(--gk-mono, ui-monospace, monospace);
    }
    .ref {
        display: inline-block;
        max-width: 14rem;
        margin-right: 0.375rem;
        padding: 0 0.375rem;
        overflow: hidden;
        border: 1px solid;
        border-radius: 0.25rem;
        color: var(--gk-text-default);
        line-height: 1.25rem;
        text-overflow: ellipsis;
        vertical-align: middle;
    }
    .ref.here {
        color: var(--gk-text-strong);
        font-weight: 500;
    }
    .more {
        display: flex;
        flex: none;
        align-items: center;
        justify-content: space-between;
        padding: 0.25rem 0.75rem 0.25rem 0;
        border-top: 1px solid var(--gk-border-soft);
    }
    .details {
        flex: none;
        max-height: 45%;
        overflow: auto;
        padding: 0.75rem;
        border-top: 1px solid var(--gk-border-soft);
    }
    .meta {
        display: flex;
        flex-wrap: wrap;
        gap: 0.25rem 0.75rem;
        margin: 0 0 0.5rem;
        color: var(--gk-text-muted);
        overflow-wrap: anywhere;
    }
    pre {
        margin: 0 0 0.75rem;
        color: var(--gk-text-strong);
        font: inherit;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
    }
    ul {
        margin: 0;
        padding: 0;
        list-style: none;
    }
    .file {
        display: flex;
        align-items: center;
        gap: 0.375rem;
        width: 100%;
        min-height: 1.75rem;
        padding: 0 0.375rem;
        border: 0;
        border-radius: 0.25rem;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        white-space: nowrap;
        cursor: pointer;
    }
    .file:hover {
        background: var(--gk-menu-hover);
    }
    .file:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: -2px;
    }
    .letter {
        flex: none;
        width: 1rem;
        text-align: center;
    }
    .outside {
        margin: 0.25rem 0 0;
        padding: 0 0.375rem;
        color: var(--gk-text-muted);
    }
    .file-detail {
        overflow: hidden;
        color: var(--gk-text-muted);
        text-overflow: ellipsis;
    }
    /* Narrow: one column of words, with who and when left to the details. */
    @container (max-width: 44rem) {
        .columns {
            display: none;
        }
        .row {
            grid-template-columns: var(--lanes) minmax(0, 1fr);
        }
        .row .date,
        .row .author,
        .row .oid {
            display: none;
        }
    }
    @media (pointer: coarse) {
        .file {
            min-height: 2.75rem;
        }
        .details .gk-icon-button {
            width: 2.75rem;
            height: 2.75rem;
        }
    }
</style>
