<script lang="ts">
    /**
     * Back and Forward, for a window with no buttons of its own for them: an installed web app, or a
     * Native App. The Workspace Toolbar shows them after the heading's icons, before the page's
     * address where it shows one, so they keep their place while the address changes under them.
     * Each runs its Command (`navigation/history-step-commands.ts`), which takes one step through
     * the window's history as the browser's own button does.
     *
     * - A step with no entry to go to is marked with `aria-disabled`, where the browser can say
     *   (the Navigation API). The button keeps its box and its place in the tab order, so the
     *   keyboard and a screen reader still find it, and a press that used the last step up does not
     *   drop the focus to the page. Pressed, it does nothing.
     * - After a step the page in front takes the keyboard, with its caret where it was, as it does
     *   after the browser's own Back (Navigation History, ADR 0023).
     * - Both are icon buttons in the toolbar's ink, as the Sidebar toggles are, 4px apart. One with
     *   nowhere to go is drawn in 45% of that ink.
     * - The tooltip names the key bound to the Command, where one is.
     */
    import { BACK, FORWARD, HISTORY_BACK, HISTORY_FORWARD } from '#lib/navigation/history-step-commands.js'
    import { currentOpenHistorySteps, type HistoryStep } from '#lib/navigation/history-steps.js'
    import { iconSvg } from '#lib/surface/icons.js'
    import { createControlHelp } from '#lib/surface/index.js'
    import type { KeybindingTable } from '#lib/surface/keybindings.js'

    let {
        onstep,
        keybindings,
    }: {
        /** Run the Command for a step. */
        onstep: (step: HistoryStep) => void
        /** The workspace's chords, for the key each tooltip names. */
        keybindings?: KeybindingTable
    } = $props()

    const open = $derived(currentOpenHistorySteps())
    // The table is the workspace's one live list, handed over once.
    // svelte-ignore state_referenced_locally
    const helpFor = createControlHelp(keybindings)

    /** Guarded here, since a button marked with `aria-disabled` still takes a press. */
    function take(step: HistoryStep): void {
        if (open[step]) onstep(step)
    }
</script>

<div class="steps" role="group" aria-label="Page history" data-testid="page-history">
    <button
        type="button"
        class="gk-icon-button"
        aria-label={BACK}
        aria-disabled={!open.back}
        data-testid="page-history-back"
        onclick={() => take('back')}
        {...helpFor(BACK, HISTORY_BACK)}
    >
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- in-repo constant markup from the icon table -->
        {@html iconSvg('arrow-left', { size: 16 })}
    </button>
    <button
        type="button"
        class="gk-icon-button"
        aria-label={FORWARD}
        aria-disabled={!open.forward}
        data-testid="page-history-forward"
        onclick={() => take('forward')}
        {...helpFor(FORWARD, HISTORY_FORWARD)}
    >
        <!-- eslint-disable-next-line svelte/no-at-html-tags -- in-repo constant markup from the icon table -->
        {@html iconSvg('arrow-right', { size: 16 })}
    </button>
</div>

<style>
    .steps {
        display: flex;
        flex: none;
        align-items: center;
        gap: 0.25rem;
    }
    /* The buttons take the toolbar's ink, as the toggles and the copy buttons do: the theme's muted
       grey, or on a graph's toolbar colour the ink that reads on it. The pointer lights one with a
       wash of the same ink. */
    .steps > .gk-icon-button {
        color: var(--gk-toolbar-ink, var(--gk-text-muted));
    }
    .steps > .gk-icon-button:hover {
        background: var(--gk-toolbar-hover, var(--gk-menu-hover));
        color: var(--gk-toolbar-ink, var(--gk-text-strong));
    }
    /* With nowhere to go the icon is 45% of the same ink, as any disabled icon button's is of its
       own (controls.css), and the pointer lights nothing. Written here as well because the ink here
       may be a graph's toolbar colour's, which the shared rule does not know. An icon is not text,
       and a disabled control is held to no contrast, so the mix is allowed where it is not for words. */
    .steps > .gk-icon-button[aria-disabled='true'],
    .steps > .gk-icon-button[aria-disabled='true']:hover {
        background: transparent;
        color: color-mix(in srgb, var(--gk-toolbar-ink, var(--gk-text-muted)) 45%, transparent);
    }
</style>
