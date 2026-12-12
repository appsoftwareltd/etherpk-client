<script lang="ts">
    /**
     * One concept's [[Backlink]]s as a list: a group per source document, headed by its name and
     * kind, and each reference in it with its outline chain and its block drawn as the editor draws
     * it (`QuotedText`), a block reference's subtree nested under the editor's guide threads.
     * Clicking a source opens it; clicking a reference's BODY opens the source at the line the
     * reference is written on, the landing a Tasks View row makes. A document scoped by this one
     * (its title names this concept, ADR 0083) is a reference too: its quoted line is the title,
     * captioned "Title" where a body reference shows its outline chain.
     *
     * A right-click on a source, or on a reference's body, raises a [[Context Menu]] with Open in
     * pane to the right and Open in pane below (ADR 0155): the source beside the document the list
     * sits beneath, or for the panel, beside the main Pane a click in it opens into. A reference
     * opens at its line. A long press raises it on a touch screen, and the Menu key and Shift+F10
     * from the keyboard. Where there is no Pane to open beside (a phone), nothing is offered and
     * the browser's own menu shows, as it does inside text selected out of a reference.
     *
     * The one rendering of a backlinks list, shared by the Backlinks panel (`BacklinksView`) and the
     * section beneath every document (`DocumentBacklinks`, ADR 0135), so the two cannot drift apart.
     * Everything here is read-only: a reference is changed in the document that holds it.
     *
     * A page many documents link to is drawn a page of groups at a time (`backlinks-window.ts`):
     * the first 50, then **Show 50 more** or **Show all**, each drawn a few groups to a frame, so a
     * page linked from a thousand journal days opens without holding the main thread for seconds.
     * The count in the header above stays every reference.
     */
    import { onDestroy, tick, untrack } from "svelte";

    import LoadingSweep from "#lib/components/LoadingSweep.svelte";

    import { BACKLINK_PAGE, type BacklinksWindowState, createBacklinksWindow, type DbBacklinkGroup, type DbBacklinkRef } from "../backlinks";
    import {
        attachContextMenu,
        type BacklinkContextMenuTarget,
        listContextMenuItems,
        openContextMenu,
        tryGetActiveContributionRegistry,
    } from "#lib/surface/index.js";

    import { openConcept, openConceptAtLine, panelToOpenBeside } from "../open-concept";
    import { lineText } from "../quote-segments";
    import { CONTENT_GUTTER, INDENT_STEP_PHONE_PX, INDENT_STEP_PX } from "./augmentations/content-clamp";
    import InlineMarkdown from "./InlineMarkdown.svelte";
    import { measureProse } from "./measure-prose";
    import QuotedOutline from "./QuotedOutline.svelte";
    import QuotedText from "./QuotedText.svelte";

    let {
        groups,
        highlight,
        matches,
        sourcePanelId,
    }: {
        groups: DbBacklinkGroup[];
        /** Dim everything in a reference except the link to the concept (`backlinks-preferences.ts`). */
        highlight: boolean;
        /** Whether a link names the concept whose backlinks these are (`linksToConcept`). */
        matches: (link: string) => boolean;
        /**
         * The panel the list is shown in, so what it opens lands in that panel's Pane: the section
         * beneath a document passes the document's. Absent, the Layout places it (the panel).
         */
        sourcePanelId?: string;
    } = $props();

    /** Emphasised only while highlighting: a reference reads best in the document's own colours. */
    const emphasis = $derived(highlight ? matches : undefined);

    let list = $state<HTMLUListElement>();
    /** How many groups are drawn and wanted, as the window last said. */
    let shown = $state.raw<BacklinksWindowState>({ drawn: 0, wanted: 0, total: 0 });
    /**
     * The first group a Show press added, while the keys were on that press's button: the keys go
     * to that group's name once it is drawn, since the button itself is gone.
     */
    let focusFrom: number | null = null;
    const listWindow = createBacklinksWindow({
        onChange(next) {
            shown = next;
            if (focusFrom === null || next.drawn <= focusFrom) return;
            const at = focusFrom;
            focusFrom = null;
            void tick().then(() => list?.querySelectorAll<HTMLElement>('[data-testid="backlinks-source"]')[at]?.focus({ preventScroll: true }));
        },
        requestFrame: (callback) => requestAnimationFrame(callback),
        cancelFrame: (handle) => cancelAnimationFrame(handle),
    });
    // The first answer is drawn in the first render; a later one (an edit elsewhere) keeps what
    // was asked for. Before the DOM updates, so the slice below never runs past the groups.
    listWindow.setGroups(untrack(() => groups));
    $effect.pre(() => listWindow.setGroups(groups));
    onDestroy(() => listWindow.destroy());

    const drawnGroups = $derived(groups.slice(0, shown.drawn));
    /** Groups not yet wanted: what Show 50 more and Show all would add. */
    const remaining = $derived(shown.total - shown.wanted);
    /** Wanted groups still being drawn, a few to a frame. */
    const drawing = $derived(shown.drawn < shown.wanted);

    /** Show 50 more, or Show all. The keys follow to the first group added when they were on the button. */
    function showMore(all: boolean, event: MouseEvent) {
        if ((event.currentTarget as HTMLElement).contains(document.activeElement)) focusFrom = shown.drawn;
        if (all) listWindow.showAll();
        else listWindow.showMore();
    }

    /**
     * A click on a reference's body opens the source at the line the reference is written on.
     * The wikilinks and other affordances inside the body stop their own clicks, so a click that
     * arrives here was on the body itself.
     *
     * Not while the user is selecting text out of the reference: a drag that ends inside the
     * body is still a click to the browser, and the selection just made would vanish under the
     * navigation. An ordinary click leaves a collapsed selection behind, so that is the tell.
     */
    function onRefClick(ref: DbBacklinkRef) {
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) return;
        openConceptAtLine(ref.sourceConcept, ref.line, sourcePanelId);
    }

    /** The keyboard half of being a button: Enter or Space on the body itself, not on a link inside it. */
    function onRefKeydown(event: KeyboardEvent, ref: DbBacklinkRef) {
        if (onMenuKey(event, ref.sourceConcept, ref.line)) return;
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        openConceptAtLine(ref.sourceConcept, ref.line, sourcePanelId);
    }

    /**
     * The menu on a source or a reference, from a right-click or a long press: `line` is the
     * reference's, absent on a source. A press inside text already selected keeps the browser's
     * menu, so Copy is still there for text selected out of a reference (`keepSelection`).
     */
    function backlinkMenu(concept: string, line?: number) {
        return (node: HTMLElement) => attachContextMenu(node, () => menuTarget(concept, line), { keepSelection: true });
    }

    /** The Menu key and Shift+F10 on a source or a reference's body: its menu, at the element. */
    function onMenuKey(event: KeyboardEvent, concept: string, line?: number): boolean {
        if (event.target !== event.currentTarget) return false;
        if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return false;
        const target = menuTarget(concept, line);
        if (target) {
            event.preventDefault();
            const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
            openContextMenu(target, rect.left + 12, rect.bottom - 4);
        }
        return true;
    }

    /**
     * What the menu on a backlink acts on, or null where none of its rows applies (a phone, a
     * workspace with nothing open in the main region), which leaves the browser's own menu.
     */
    function menuTarget(concept: string, line: number | undefined): BacklinkContextMenuTarget | null {
        const panelId = panelToOpenBeside(sourcePanelId);
        const contributions = tryGetActiveContributionRegistry();
        if (panelId === undefined || !contributions) return null;
        const target: BacklinkContextMenuTarget = { kind: "backlink", concept, panelId, ...(line !== undefined ? { line } : {}) };
        return listContextMenuItems(contributions, target).length > 0 ? target : null;
    }
</script>

<!-- One line of a reference, rendered as the document editor renders it: wikilinks navigate
     (dashed where the page does not exist yet), hyperlinks open a tab, an [[Asset Reference]]
     downloads or opens in its own tab, and a line holding nothing but an image shows the picture.
     Delete is absent by design - taking a reference out of a line is the editor's job. The
     reference itself is emphasised only while highlighting. -->
{#snippet line(text: string, sourceConcept: string)}<InlineMarkdown {text} matches={emphasis} {sourcePanelId} {sourceConcept} />{/snippet}
<!-- A whole block (a reference's body), drawn as the editor draws it: QuotedText. -->
{#snippet quote(text: string, sourceConcept: string)}<QuotedText {text} {sourceConcept} matches={emphasis} {sourcePanelId} />{/snippet}


<ul
    bind:this={list}
    class="groups"
    class:groups--highlight={highlight}
    aria-busy={drawing}
    {@attach measureProse}
    style:--content-gutter={CONTENT_GUTTER}
    style:--indent-step-desktop="{INDENT_STEP_PX}px"
    style:--indent-step-phone="{INDENT_STEP_PHONE_PX}px"
>
    {#each drawnGroups as group (group.sourceConcept)}
        <li class="group" data-testid="backlinks-group">
            <!-- The document's name, a step up in size, and what kind it is as quiet help text. -->
            <button
                class="source"
                data-testid="backlinks-source"
                data-kind={group.sourceKind}
                onclick={() => openConcept(group.sourceConcept, sourcePanelId)}
                {@attach backlinkMenu(group.sourceConcept)}
                onkeydown={(event) => onMenuKey(event, group.sourceConcept)}
            >
                <span class="source__name">{group.sourceConcept}</span>
                <span class="source__kind">{group.sourceKind === "journal" ? "Journal" : "Page"}</span>
            </button>
            <ul class="refs">
                {#each group.refs as ref, i (ref.line + ":" + i)}
                    <li class="mt-3">
                        {#if ref.kind === "title"}
                            <!-- Where a body reference shows its outline chain, a title reference
                                 says where it sits: in the name itself, above every line. -->
                            <div class="ref__chain ref__origin" data-testid="backlinks-title-origin">Title</div>
                        {:else if ref.breadcrumb.length > 0}
                            <div class="ref__chain" data-testid="backlinks-chain">
                                <strong>
                                    {#each ref.breadcrumb as label, j (j)}
                                        <!-- The mustache is not useless: Svelte trims a plain text node, so " › " would lose its spaces and the chain would read "A›B". -->
                                        <!-- eslint-disable-next-line svelte/no-useless-mustaches -->
                                        {#if j > 0}<span class="sep">{" › "}</span>{/if}{@render line(lineText(label), ref.sourceConcept)}
                                    {/each}
                                </strong>
                            </div>
                        {/if}
                        <!-- The body is the button that opens the source AT THIS LINE. A div in the
                             button role rather than a <button>: the line inside carries real buttons
                             and anchors of its own (InlineMarkdown), and interactive content may not
                             nest in a button. Those stop their clicks, so the body only hears its own. -->
                        <div
                            class="ref mt-3"
                            role="button"
                            tabindex="0"
                            data-testid="backlinks-ref"
                            data-kind={ref.kind}
                            onclick={() => onRefClick(ref)}
                            onkeydown={(event) => onRefKeydown(event, ref)}
                            {@attach backlinkMenu(ref.sourceConcept, ref.line)}
                        >
                            {#if ref.kind === "block"}
                                <QuotedOutline nodes={ref.subtree} sourceConcept={ref.sourceConcept} matches={emphasis} {sourcePanelId} {highlight} />
                            {:else if ref.context}
                                <div class="ref__text">{@render quote(ref.context.text, ref.sourceConcept)}</div>
                            {/if}
                        </div>
                    </li>
                {/each}
            </ul>
        </li>
    {/each}
</ul>
{#if drawing}
    <!-- Faded in only once the wait is worth explaining (a page of groups draws in a few frames). -->
    <div class="more more--drawing" data-testid="backlinks-drawing">
        <LoadingSweep label="Showing more backlinks" />
        <span>Showing more backlinks…</span>
    </div>
{:else if remaining > 0}
    <div class="more">
        <p class="more__count" data-testid="backlinks-shown" role="status">
            Showing {shown.wanted.toLocaleString()} of {shown.total.toLocaleString()} documents.
        </p>
        <div class="more__actions">
            <button type="button" class="gk-button" data-testid="backlinks-show-more" onclick={(event) => showMore(false, event)}>
                Show {Math.min(BACKLINK_PAGE, remaining).toLocaleString()} more
            </button>
            {#if remaining > BACKLINK_PAGE}
                <button type="button" class="gk-button" data-testid="backlinks-show-all" onclick={(event) => showMore(true, event)}>
                    Show all
                </button>
            {/if}
        </div>
    </div>
{/if}

<style>
    /* The quoted text is document text, so it follows the editor's font size, in the panel and
       beneath a document alike. */
    .groups {
        font-family: var(--gk-sans, "Inter", system-ui, sans-serif);
        font-size: var(--editor-font-size, 1rem);
        line-height: 1.5;
        color: var(--gk-text-default);
        /* Text with nowhere to break (an address with a long query string, in a reference's chain;
           a document named with one long word) breaks anywhere rather than running past the column.
           Past it, the text widens what a document scrolls when the list sits beneath it, and a
           finger then pans the whole document sideways onto empty space. Inherited by every part
           of the list. */
        overflow-wrap: anywhere;
    }
    .groups,
    .refs {
        list-style: none;
        margin: 0;
        padding: 0;
    }
    .group {
        margin-bottom: 0.7rem;
    }
    /* A group's heading: the document's name a step above the quoted text, then what kind of
       document it is as quiet help text (the 14px floor, muted, regular weight). */
    .source {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        column-gap: 0.5rem;
        width: 100%;
        padding: 0.15rem 0;
        border: 0;
        background: transparent;
        color: inherit;
        font: inherit;
        text-align: left;
        cursor: pointer;
    }
    .source__name {
        font-size: 1.1em;
        font-weight: 600;
    }
    .source__kind {
        font-size: 0.875rem;
        font-weight: 400;
        color: var(--gk-text-muted);
    }
    @media (hover: hover) {
        .source:hover .source__name {
            color: var(--gk-accent, #2563eb);
        }
    }
    .source:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 1px;
    }
    /* The snippet content sits in a panel that lightly contrasts the page background. The panel
       is the button that opens the source at this line, so it answers the pointer and the
       keyboard. Hover only where hover exists: a tapped element on a touch screen keeps `:hover`
       until the next tap elsewhere. A tint of the accent rather than the accent itself: the links
       inside keep the full colour, so the two targets - the body and a link in it - read as two. */
    .ref {
        /* The quoted outline inside lays its rows at the editor's pitch (QuotedOutline.svelte); the
           prose around a paragraph reference keeps the same line height, and draws each character
           as itself, as the editor does (cm-document.ts). */
        font-variant-ligatures: no-contextual;
        line-height: 1.7;
        padding: 0.4rem 0.55rem;
        background: var(--gk-surface-2);
        border-radius: 6px;
        cursor: pointer;
        transition: background 120ms ease;
    }
    @supports (line-height: round(1px, 1px)) {
        .ref {
            line-height: round(1.7em, 1px);
        }
    }
    @media (hover: hover) {
        .ref:hover {
            background: color-mix(in srgb, var(--gk-text-default) 10%, var(--gk-surface-2));
        }
    }
    .ref:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 1px;
    }
    @media (prefers-reduced-motion: reduce) {
        .ref {
            transition: none;
        }
    }
    /* Lines arrive as lines (QuotedText), so no `pre-wrap` here: it would keep the formatting
       whitespace inside what a line renders, a picture's overlay included. */
    .ref__text {
        word-break: break-word;
    }
    /* Breadcrumb: same text size as the snippet. */
    .ref__chain {
        margin: 0.1rem 0 0.2rem;
    }
    /* The "Title" caption of a title reference: a placement, not a chain, so it recedes. */
    .ref__origin {
        color: var(--gk-text-muted);
    }
    /* Below the list: how many documents are drawn, and the presses that draw more. */
    .more {
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
        margin: 0.25rem 0 0.5rem;
        font-family: var(--gk-sans, "Inter", system-ui, sans-serif);
        font-size: 0.875rem;
        line-height: 1.25rem;
        color: var(--gk-text-muted);
    }
    .more__count {
        margin: 0;
    }
    /* Side by side, wrapping on a narrow drawer. */
    .more__actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
    }
    /* The sweep and its line, as Search's wait reads (SearchModal.svelte), shown only once the
       drawing has taken long enough to notice. */
    .more--drawing {
        gap: 0.375rem;
        opacity: 0;
        animation: more-appear 150ms ease-out 200ms forwards;
    }
    @keyframes more-appear {
        to {
            opacity: 1;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .more--drawing {
            animation-duration: 1ms;
        }
    }
    /* The pointer on a row brightens its asset icons a step — the editor's `.cm-line:hover`
       tier — read by InlineMarkdown through this variable. */
    .ref__text:hover {
        --gk-asset-actions-opacity: 0.8;
    }
    /* Highlighting: everything but the reference itself recedes, the matched block least of all.
       Off by default — a reference reads best in the document's own colours — and the muted
       tones here are the whole feature when it is on. The steps are colours, each 4.5:1 or more,
       where opacity had taken the receding text under that; links keep their own colour. */
    .groups--highlight .ref__chain {
        color: var(--gk-text-subtle);
    }
    .groups--highlight .ref__text {
        color: var(--gk-text-muted);
    }
</style>
