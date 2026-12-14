<script lang="ts">
    /**
     * What went wrong, over whatever the Git View shows: the last operation's refusal, why the
     * repository could not be read, and that the Git Bridge stopped. Drawn in every phase, because
     * a refusal is often the reason there is nothing else to show.
     */
    import { iconSvg } from '#lib/surface/icons.js'

    import { STOPPED_OUT_OF_REACH, STOPPED_READ_ONLY } from '../errors'
    import type { GitWorkspace } from '../git-session.svelte'

    let { git, refreshing, onrefresh }: { git: GitWorkspace; refreshing: boolean; onrefresh: () => void } = $props()
</script>

{#if git.state.error}
    <div class="problem" role="alert" data-testid="git-error">
        <p class="gk-error">{git.state.error}</p>
        <button type="button" class="gk-icon-button size-7" aria-label="Dismiss" data-tooltip="Dismiss" data-testid="git-error-dismiss" onclick={() => git.session.dismissError()}>
            <!-- eslint-disable-next-line svelte/no-at-html-tags -- the icon table's own constant markup -->
            {@html iconSvg('close')}
        </button>
    </div>
{/if}
{#if git.state.readError}
    <div class="problem read" role="alert" data-testid="git-read-error">
        <p class="gk-error">{git.state.readError}</p>
        <button type="button" class="gk-button gk-button--small" aria-busy={refreshing} aria-disabled={refreshing} data-testid="git-read-again" onclick={onrefresh}>{refreshing ? 'Reading…' : 'Try again'}</button>
    </div>
{/if}
{#if git.state.bridge.kind === 'stopped'}
    <p class="note" role="status" data-testid="git-stopped">{git.state.phase === 'ready' ? STOPPED_READ_ONLY : STOPPED_OUT_OF_REACH}</p>
{/if}

<style>
    .note {
        margin: 0;
        padding: 0.25rem 0.375rem;
        color: var(--gk-text-muted);
    }
    .problem {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        margin: 0 0.375rem 0.5rem;
        padding: 0.5rem;
        border-radius: 0.5rem;
        background: var(--gk-danger-surface);
    }
    .problem.read {
        flex-direction: column;
    }
    .problem .gk-error {
        flex: 1;
        min-width: 0;
        margin: 0;
        overflow-wrap: anywhere;
    }
    @media (pointer: coarse) {
        .problem .gk-icon-button {
            width: 2.75rem;
            height: 2.75rem;
        }
    }
</style>
