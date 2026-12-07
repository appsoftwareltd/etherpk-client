<script lang="ts" module>
    /** A button at the toolbar's centre: an icon alone that runs one Command of the workspace. */
    export interface ToolbarAction {
        /** Stable, and the button's test id after `ws-`: `search` is `ws-search`. */
        id: string
        /** The button's name, read out and shown in its tooltip. */
        title: string
        /** An icon name from `surface/icons`. */
        icon: string
        /** The shortcut that runs it, as the tooltip names it, or null where there is none to name. */
        chord: string | null
        run: () => void
    }
</script>

<script lang="ts">
    /**
     * The desktop workspace toolbar: the two Sidebar toggles, after the left one a heading that
     * says what is open (its name, then two icons for what kind of thing it is and where it is
     * kept, workspace-heading.ts and KindIcons.svelte), and at its centre the workspace's way back
     * to where it starts (`actions`): Search and Today's journal in a graph, whose own address opens
     * today's journal, and Go to file and Search in a Plain Folder (ADR 0198, amended 2026-12-07).
     *
     * Rendered by the desktop presenter only. The mobile presenter carries its own chrome, whose top
     * bar has Search and Today's journal.
     *
     * The toolbar is three columns, the outer two the same width, so the centre buttons stand at the
     * toolbar's centre whatever the heading and the address on their left say, and never move. What
     * is on the left gives way before it reaches them: the address first, down to 8rem, and then the
     * name, which is clipped with an ellipsis. The toggles and the centre buttons keep their size.
     *
     * The toggles and the centre buttons are drawn as the Activity Bar's icons are: an icon alone,
     * with no border or fill, each toggle in the column of the Activity Bar's icons when the bar is
     * under it. With so little to press, a border round each only added weight.
     *
     * In an installed web app or a Native App, which show no address bar and no buttons for Back
     * and Forward, those two follow the heading (`history`, PageHistoryButtons.svelte), and then
     * the page's address where the workspace has one (`address`, PageAddressField.svelte): read,
     * copied and edited there. The buttons come first so that they keep their place: the address is
     * as wide as its text, and what follows it moves with every page. A rule, the Activity Bar's rule
     * stood on end, stands before each of the two, so the heading that says what is open, the buttons
     * that step through it and the address of where you are read as three parts. Each rule is drawn
     * with what it introduces, and a window that shows neither has none.
     *
     * It holds nothing else to press. Settings and Keyboard shortcuts are rows of the Activity
     * Bar's menu (sidebar-commands.ts), Tasks is an icon of the Activity Bar, and a synced
     * graph's status dot is in the app's header, beside the logo, as it is on a phone
     * (HeaderGraphStatus.svelte).
     *
     * The indexing icon is a status light, and not a control: it shows while the search index
     * takes in a change a person may be waiting on, such as a rename, so that a link or Quick
     * Find not following yet reads as "still working" rather than as a fault. It stands before the
     * right toggle, so its coming and going moves neither toggle nor the centre buttons.
     */

    import type { Snippet } from 'svelte'

    import SidebarToggleIcon from '#lib/layout/renderers/SidebarToggleIcon.svelte'
    import { withChord } from '#lib/surface/control-help.js'
    import { iconSvg } from '#lib/surface/icons.js'

    import KindIcons from './KindIcons.svelte'
    import { headingText, type WorkspaceHeading } from './workspace-heading'

    let {
        ontoggleleft,
        ontoggleright,
        heading,
        indexing = false,
        leftLabel = 'Toggle document tree',
        rightLabel = 'Toggle backlinks',
        actions = [],
        history,
        address,
    }: {
        ontoggleleft: () => void
        ontoggleright: () => void
        /** What is open: its name once that is known, and its kind. */
        heading: WorkspaceHeading
        /** The search index is busy with work worth showing (workspace/indexing-indicator.ts). */
        indexing?: boolean
        /** What the left toggle shows and hides, where it is not the graph's document tree. */
        leftLabel?: string
        /** What the right toggle shows and hides, where it is not Backlinks. */
        rightLabel?: string
        /** The buttons at the centre, in order. */
        actions?: readonly ToolbarAction[]
        /** Back and Forward, where the window has no buttons for them. Left out elsewhere: a rule is drawn before each part given. */
        history?: Snippet
        /** The page's address, where the window has no address bar to show it. Left out elsewhere, as `history` is. */
        address?: Snippet
    } = $props()
</script>

<div class="toolbar" data-testid="ws-toolbar">
    <div class="start" data-testid="ws-start">
        <button
            type="button"
            class="gk-icon-button toggle"
            data-testid="ws-toggle-left"
            onclick={ontoggleleft}
            aria-label={leftLabel}
        >
            <SidebarToggleIcon side="left" />
        </button>
        <!-- The name on one line, clipped where the window is too narrow for it. The whole of it is
             the heading's text, so a screen reader and a search of the page have the name in full.
             While the name is not known the heading is the kind in words. The icons are never clipped. -->
        <h1 class="heading" data-testid="ws-heading" data-named={heading.name !== null}>{headingText(heading)}</h1>
        <span class="kind"><KindIcons kind={heading.kind} coloured /></span>
        {#if history}
            <span class="rule" role="separator" aria-orientation="vertical" data-testid="ws-rule-history"></span>
            {@render history()}
        {/if}
        {#if address}
            <span class="rule before-address" role="separator" aria-orientation="vertical" data-testid="ws-rule-address"></span>
            <!-- The address gives way before the name does (see the slot's style). -->
            <span class="address-slot">{@render address()}</span>
        {/if}
    </div>
    <div class="actions" data-testid="ws-actions">
        {#each actions as action (action.id)}
            <button
                type="button"
                class="gk-icon-button action"
                data-testid="ws-{action.id}"
                aria-label={action.title}
                data-tooltip={withChord(action.title, action.chord)}
                aria-description={action.chord ? `Shortcut: ${action.chord}` : undefined}
                onclick={action.run}
            >
                <!-- In-repo constant markup from the icon table. -->
                <!-- eslint-disable-next-line svelte/no-at-html-tags -->
                {@html iconSvg(action.icon, { size: 20 })}
            </button>
        {/each}
    </div>
    <div class="end">
        {#if indexing}
            <!-- Not a live region: indexing comes and goes with every rename, and announcing each
                 would be noise. The label names it for anyone who reaches it with a screen reader. -->
            <span
                class="indexing"
                role="img"
                aria-label="Updating the search index"
                data-tooltip="Updating the search index. Search, links and backlinks catch up when it finishes."
                data-testid="ws-indexing"
            >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <circle cx="12" cy="12" r="8.25" opacity="0.25" />
                    <path stroke-linecap="round" d="M20.25 12A8.25 8.25 0 0 0 12 3.75" />
                </svg>
            </span>
        {/if}
        <button
            type="button"
            class="gk-icon-button toggle"
            data-testid="ws-toggle-right"
            onclick={ontoggleright}
            aria-label={rightLabel}
        >
            <SidebarToggleIcon side="right" />
        </button>
    </div>
</div>

<style>
    /* It has no surface of its own, so it takes the ink that reads on the graph's toolbar colour
       when one is set (toolbar-accent.ts), and otherwise the theme's strong text. It gives way
       before the buttons do: a long name is clipped, and the toggles keep their place. */
    .heading {
        flex: 0 1 auto;
        min-width: 0;
        margin: 0;
        overflow: hidden;
        color: var(--gk-toolbar-ink, var(--gk-text-strong));
        font-size: 0.875rem;
        font-weight: 600;
        line-height: 1.25rem;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* The same box as a button beside it, without the border and fill that invite a click. It has no
       surface of its own, so it is drawn in the ink that reads on the graph's toolbar colour when one
       is set (toolbar-accent.ts), and otherwise in the theme's muted grey: grey on a light toolbar,
       light on a dark one. */
    /* The icons sit 6px after the name, as they do on a Graphs page card: the toolbar's 8px gap,
       less 2. They take the heading's ink a step quieter, where the theme has a quieter one. */
    .kind {
        display: inline-flex;
        flex: none;
        margin-left: -0.125rem;
        color: var(--gk-toolbar-ink, var(--gk-text-muted));
    }
    /* The Activity Bar's rule stood on end: 1px by 24px, in the theme's strong border colour, or on a
       graph's toolbar colour in a mix of the ink that reads on it (toolbar-accent.ts).
       Each stands midway between what is drawn on either side of it, 14px from each. Back and Forward
       hold 10px of room round their arrows, so a rule is 4px from either button's box (the toolbar's
       8px gap less 4), which is how far apart two icon buttons are. The heading's icons hold 2px, so
       the rule after them stands 12px on (the gap and 4 more). The address holds 9px before its text,
       so the rule before it stands 5px off (the gap less 3). */
    .rule {
        flex: none;
        width: 1px;
        height: 1.5rem;
        margin: 0 -0.25rem;
        background: var(--gk-toolbar-rule, var(--gk-border-strong));
    }
    .kind + .rule {
        margin-left: 0.25rem;
    }
    .rule.before-address {
        margin-right: -0.1875rem;
    }
    /* The address takes nearly all of any shrinking the left column needs (a shrink factor a thousand
       times the name's), so it gives way first. At 8rem it stops, and the name gives way after it. An
       address shorter than 8rem leaves the rest of the slot empty, after its copy button, where
       nothing follows it. */
    .address-slot {
        display: flex;
        flex: 0 1000 auto;
        align-items: center;
        min-width: 8rem;
    }
    .indexing {
        display: inline-flex;
        justify-content: center;
        align-items: center;
        /* A 20px ring in a 32px box. */
        padding: 0.375rem;
        color: var(--gk-toolbar-ink, var(--gk-text-muted));
    }
    .indexing > svg {
        width: 1.25rem;
        height: 1.25rem;
        display: block;
        animation: indexing-spin 0.9s linear infinite;
    }
    @keyframes indexing-spin {
        to {
            transform: rotate(360deg);
        }
    }
    /* Still, the ring with its brighter arc reads as "in progress" without the turn. */
    @media (prefers-reduced-motion: reduce) {
        .indexing > svg {
            animation: none;
        }
    }

    /* Three columns, the outer two of one width, so the centre's buttons stand at the toolbar's centre.
       16px between the columns keeps what the left one draws clear of them. */
    .toolbar {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
        align-items: center;
        column-gap: 1rem;
        padding: 0.25rem 0.5rem;
        border-bottom: 1px solid var(--gk-border-soft);
        /* The graph's own colour when one is set (Graph Settings → Toolbar colour, ADR 0071),
           set as a custom property on the workspace root; the theme surface otherwise. What is
           drawn on it has no surface of its own, and takes the ink that reads on the colour. */
        background: var(--gk-toolbar-accent, var(--gk-surface-0));
    }
    .start,
    .end {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-width: 0;
    }
    .end {
        grid-column: 3;
        justify-content: flex-end;
    }
    /* 4px apart, as two icon buttons are. */
    .actions {
        grid-column: 2;
        display: flex;
        align-items: center;
        gap: 0.25rem;
    }
    /* A Sidebar toggle is an icon button with no border or fill, as an icon of the Activity Bar is:
       a 32px square, 8px in from the toolbar's end, so it stands in the column of the bar's icons.
       The centre's buttons are drawn the same way. Each icon is muted until the pointer is over it.
       On a graph's toolbar colour it takes the ink that reads on that colour, and the pointer lights
       it with a wash of the same ink. */
    .toolbar .toggle,
    .toolbar .action {
        flex: none;
        color: var(--gk-toolbar-ink, var(--gk-text-muted));
    }
    .toolbar .toggle:hover,
    .toolbar .action:hover {
        background: var(--gk-toolbar-hover, var(--gk-menu-hover));
        color: var(--gk-toolbar-ink, var(--gk-text-strong));
    }
    /* An icon that stands away from text is 20px, the size of the Activity Bar's icons. */
    .toolbar :global(.gk-icon-button > svg) {
        width: 1.25rem;
        height: 1.25rem;
        display: block;
    }
</style>
