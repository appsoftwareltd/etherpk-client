<script lang="ts">
    /**
     * The [[Backlink]]s beneath a document's text (ADR 0135): what links to the journal entry,
     * page or [[Draft]] in front of you, read only, without opening the Backlinks panel. Opening a
     * name that other notes link to shows those notes under its empty first line, so a Draft reads
     * as "what you know about this so far" rather than a blank page.
     *
     * The list is `BacklinksList` and the loading is `backlinks-loader.ts`, both shared with the
     * panel, so the two show the same references. Nothing is drawn until the first answer, and
     * nothing when there are none (the editor then looks exactly as it did before), so
     * `ondrawnchange` tells DocumentView when to make room for it. An answer slower than
     * {@link SLOW_ANSWER_MS} (a page linked from thousands of documents, or one asked for while
     * the index is rebuilt) is waited for under a loading line, so the wait is seen. A failure is
     * one line with **Try again**.
     *
     * **Collapsed** is one setting for every document, per graph on this device
     * (`backlinks-preferences.ts`): a person who wants a clean editor sets it once. Collapsed, the
     * header line stays, with the count, so the references are still known to be there.
     *
     * DocumentView mounts this inside the editor's scroller, after its content, so it scrolls with
     * the text without being part of it: not in the editable text box, not in the height map.
     */
    import { onDestroy, onMount, untrack } from "svelte";

    import LoadingSweep from "#lib/components/LoadingSweep.svelte";
    import type { ViewVisibility } from "#lib/layout/index.js";
    import { workspaceService } from "#lib/workspace/workspace-services.js";

    import { type BacklinksState, createBacklinksLoader, getActiveGraphIndex, linksToConcept } from "../backlinks";
    import type { BacklinksPreferences } from "../backlinks-preferences";
    import BacklinksList from "./BacklinksList.svelte";
    import { CONTENT_PAD_X } from "./cm-document";
    import HighlightReferenceSwitch from "./HighlightReferenceSwitch.svelte";

    let {
        concept,
        visibility: visibilityProp,
        sourcePanelId,
        ondrawnchange,
    }: {
        /** The document's concept: whose backlinks these are. */
        concept: string;
        /** Whether the document's View is on screen; behind another tab nothing is fetched. */
        visibility?: ViewVisibility;
        /** The document's panel, so a reference opens in its Pane. */
        sourcePanelId?: string;
        /** Told when the section starts or stops being drawn. */
        ondrawnchange?: (drawn: boolean) => void;
    } = $props();

    /** Fixed for the View's life: a presenter hands a View one visibility object. */
    const visibility = untrack(() => visibilityProp);
    // Absent outside a graph workspace (the /dev harnesses), where both settings simply default.
    const preferences = workspaceService("backlinksPreferences");
    let highlight = $state(preferences?.get().highlight ?? false);
    let collapsed = $state(preferences?.get().collapsedBelowDocuments ?? false);

    const index = getActiveGraphIndex();
    /** How long an answer may take before the section shows that it is waiting for one. */
    const SLOW_ANSWER_MS = 400;
    /** Whether the section is drawn now, as last told to DocumentView. */
    let drawn = false;
    /** The answer being waited for has taken longer than `SLOW_ANSWER_MS`. */
    let slow = $state(false);
    let slowTimer: ReturnType<typeof setTimeout> | undefined;
    const loader = createBacklinksLoader({
        index,
        onScreen: visibility?.onScreen ?? true,
        onChange(next) {
            if (next.status !== "loading") keysWaiting = waitingLine?.contains(document.activeElement) ?? false;
            backlinks = next;
            if (next.status !== "loading") {
                clearTimeout(slowTimer);
                slowTimer = undefined;
                slow = false;
            } else if (slowTimer === undefined && !slow) {
                slowTimer = setTimeout(() => {
                    slowTimer = undefined;
                    slow = true;
                    tellDrawn();
                }, SLOW_ANSWER_MS);
            }
            tellDrawn();
        },
    });

    /** The loading line, drawn while the answer is slow. */
    let waitingLine: HTMLElement | undefined = $state();
    /**
     * The keys were on the loading line when the answer came (Go to backlinks while it was slow),
     * read before the line goes: the heading takes them, as Go to backlinks would have given them
     * to it. Not when they had moved elsewhere meanwhile.
     */
    let keysWaiting = false;
    function takeWaitingKeys(toggle: HTMLElement) {
        if (!keysWaiting) return;
        keysWaiting = false;
        toggle.focus({ preventScroll: true });
    }

    /** Tell DocumentView when the section starts or stops being drawn. */
    function tellDrawn() {
        const nowDrawn = (backlinks.status === "ready" && backlinks.count > 0) || backlinks.status === "failed" || (backlinks.status === "loading" && slow);
        if (nowDrawn === drawn) return;
        drawn = nowDrawn;
        ondrawnchange?.(nowDrawn);
    }
    let backlinks = $state.raw<BacklinksState>(loader.state());
    /** A link to this document, by its name or an alias: emphasised while highlighting. */
    const matches = $derived(linksToConcept(concept, index?.candidate));
    const listId = $props.id();

    $effect(() => loader.show(concept));
    // On screen and off: the loader asks for what it missed when the tab comes back to the front.
    $effect(() => visibility?.subscribe((onScreen) => loader.setOnScreen(onScreen)));

    /** The store's state, whoever wrote it: this header, the panel's switch, or a Command. */
    function apply(next: BacklinksPreferences) {
        highlight = next.highlight;
        collapsed = next.collapsedBelowDocuments;
    }

    /** Through the store where there is one, which answers through the subscription; else directly (a harness). */
    function setPreferences(next: Partial<BacklinksPreferences>) {
        if (preferences) preferences.set(next);
        else apply({ highlight, collapsedBelowDocuments: collapsed, pinned: null, shown: null, ...next });
    }

    let unsubPreferences: (() => void) | undefined;
    onMount(() => {
        unsubPreferences = preferences?.subscribe(apply);
    });
    onDestroy(() => {
        unsubPreferences?.();
        clearTimeout(slowTimer);
        loader.destroy();
    });
</script>

{#if backlinks.status === "failed"}
    <section
        class="document-backlinks"
        style:--content-pad-x={CONTENT_PAD_X}
        aria-label="Backlinks"
        data-testid="document-backlinks"
        data-document-backlinks
    >
        <p class="error" data-testid="document-backlinks-error">
            Could not load the backlinks: the graph's index did not answer.
            <button type="button" class="gk-link ml-1" data-document-backlinks-focus onclick={() => loader.retry()}>Try again</button>
        </p>
    </section>
{:else if backlinks.status === "loading" && slow}
    <section
        class="document-backlinks"
        style:--content-pad-x={CONTENT_PAD_X}
        aria-label="Backlinks"
        aria-busy="true"
        data-testid="document-backlinks-loading"
        data-document-backlinks
    >
        <!-- Go to backlinks focuses this line while the answer is slow (document-backlinks.ts), and
             the heading takes the keys over once the backlinks arrive. -->
        <div class="waiting" tabindex="-1" data-document-backlinks-focus bind:this={waitingLine}>
            <LoadingSweep label="Loading backlinks" />
            <span>Loading backlinks to <strong>{concept}</strong>…</span>
        </div>
    </section>
{:else if backlinks.status === "ready" && backlinks.count > 0}
    <section
        class="document-backlinks"
        style:--content-pad-x={CONTENT_PAD_X}
        aria-label="Backlinks"
        data-testid="document-backlinks"
        data-collapsed={collapsed}
        data-document-backlinks
    >
        <div class="header">
            <h2 class="title">
                <!-- The sidebar's disclosure: a chevron that turns when the list is open. -->
                <button
                    type="button"
                    class="toggle"
                    aria-expanded={!collapsed}
                    aria-controls={collapsed ? undefined : listId}
                    data-tooltip={collapsed ? "Show the backlinks below every document" : "Hide the backlinks below every document"} aria-description={collapsed ? "Show the backlinks below every document" : "Hide the backlinks below every document"}
                    data-testid="document-backlinks-toggle"
                    data-document-backlinks-toggle
                    {@attach takeWaitingKeys}
                    onclick={() => setPreferences({ collapsedBelowDocuments: !collapsed })}
                >
                    <span class="chevron" class:chevron--open={!collapsed} aria-hidden="true">›</span>
                    Backlinks
                    <span class="count" data-testid="document-backlinks-count">{backlinks.count}</span>
                </button>
            </h2>
            {#if !collapsed}
                <HighlightReferenceSwitch on={highlight} onchange={(on) => setPreferences({ highlight: on })} />
            {/if}
        </div>
        {#if !collapsed}
            <div id={listId} class="list">
                <BacklinksList groups={backlinks.groups} {highlight} {matches} {sourcePanelId} />
            </div>
        {/if}
    </section>
{/if}

<style>
    /* A row of its own in the editor's scroller, which CodeMirror lays out as a flex row and
       DocumentView wraps while this is drawn. In the text's column: the rule and everything under
       it line up with the text above (CONTENT_PAD_X), and the pointer is an arrow again. */
    .document-backlinks {
        flex: 0 0 calc(100% - 2 * var(--content-pad-x) - var(--gk-fold-column, 0px));
        min-width: 0;
        box-sizing: border-box;
        margin: 0 var(--content-pad-x) 0 calc(var(--content-pad-x) + var(--gk-fold-column, 0px));
        padding: 0.75rem 0 1.5rem;
        border-top: 1px solid var(--gk-border-soft);
        font-family: var(--gk-sans, "Inter", system-ui, sans-serif);
        font-size: 0.875rem;
        line-height: 1.5;
        color: var(--gk-text-default);
        cursor: default;
    }
    .header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
    }
    .title {
        margin: 0;
        font: inherit;
    }
    /* Muted and in capitals, as the panel's and the sidebar's section headings are: chrome, not
       document text. */
    .toggle {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        padding: 0.15rem 0;
        border: 0;
        background: transparent;
        color: var(--gk-text-muted);
        font: inherit;
        font-weight: 600;
        letter-spacing: 0.04em;
        text-transform: uppercase;
        cursor: pointer;
    }
    @media (hover: hover) {
        .toggle:hover {
            color: var(--gk-text-default);
        }
    }
    .toggle:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 2px;
    }
    /* A finger needs a 44 CSS px target. */
    @media (pointer: coarse) {
        .toggle {
            min-height: 2.75rem;
        }
    }
    .chevron {
        display: inline-block;
        width: 0.75em;
        text-align: center;
        transition: transform 150ms ease-out;
    }
    .chevron--open {
        transform: rotate(90deg);
    }
    @media (prefers-reduced-motion: reduce) {
        .chevron {
            transition: none;
        }
    }
    .count {
        min-width: 1.4rem;
        padding: 0.05rem 0.45rem;
        border-radius: 999px;
        background: var(--gk-surface-2, rgba(127, 127, 127, 0.15));
        color: var(--gk-text-default);
        letter-spacing: normal;
        text-align: center;
    }
    .list {
        margin-top: 0.75rem;
    }
    .error {
        margin: 0;
        color: var(--gk-text-muted);
    }
    /* The sweep and its line, as Search's wait reads (SearchModal.svelte). */
    .waiting {
        display: flex;
        flex-direction: column;
        gap: 0.375rem;
        color: var(--gk-text-muted);
    }
    .waiting:focus-visible {
        outline: 2px solid var(--gk-accent, #2563eb);
        outline-offset: 2px;
        border-radius: 4px;
    }
</style>
