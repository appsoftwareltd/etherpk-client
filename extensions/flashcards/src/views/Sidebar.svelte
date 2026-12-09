<script lang="ts">
    /**
     * The Flashcards View in the Primary Sidebar, in two parts, each with its own job:
     *
     * - **Today**, a card: the Name Filter that narrows the whole View to one concept (a box like
     *   the Tasks View's, drawn by the Client), with "Filter to" the open document under it; how many wait
     *   now around a ring of how much of today is done; what kind they are; the Flashcards still to
     *   finish; one place for the button that starts a Review, which is Review while any wait, then
     *   the steps coming back today, then the next day's Flashcards (Review Ahead), and Review
     *   switched off when there is nothing to start; a row of smaller buttons for
     *   Review Ahead beside a Review and Preview all; and the next seven days. The button's place and
     *   the "Filter to" line are kept while empty, so nothing under them moves when one comes or goes.
     * - **Needs you**: the Flashcards a person has to act on (To finish, Suspended, To fix), each a
     *   list that opens and closes.
     *
     * Everything but the count on the Activity Bar's icon follows the concept chosen. Then the notes,
     * and Delete my Review History at the foot. The Sidebar draws the View's name above it, so this
     * draws none. Every state a person can meet says what it is: loading after a moment, an error with
     * Try again, no Flashcards yet with how to make one, a concept with none, and nothing due with
     * when the next come.
     */
    import type { ExtensionNameFilters, MountedNameFilter, ViewMountProps } from "@appsoftwareltd/etherpk-extension-api";

    import { untrack, type Snippet } from "svelte";

    import type { FlashcardsModel, ListedFlashcard, ScopeCounts } from "../model/model";
    import { WHOLE_GRAPH, type ReviewAsk, type ReviewScope } from "../model/scope";
    import { aheadButtonWords, earlyButtonWords, limitWords, restWords } from "./words";

    let {
        model,
        activeDocument,
        filter,
        showConcept,
        nameFilters,
        openReview,
        openAt,
        deleteHistory,
        createFlashcard,
    }: ViewMountProps & {
        model: FlashcardsModel;
        /** The document the person is working in, or null. */
        activeDocument: () => string | null;
        /** The concept the View shows, or the whole graph. */
        filter: () => ReviewScope;
        /** Show one concept's Flashcards, or every Flashcard's for null. */
        showConcept: (name: string | null) => void;
        nameFilters: ExtensionNameFilters;
        /** Open the Review tab on a scope, and ask its Review to go on with something when `start` says so. */
        openReview: (scope: ReviewScope, start?: ReviewAsk) => void;
        openAt: (document: string, line: number) => void;
        /** Ask, then delete the person's Review History in this graph. */
        deleteHistory: () => Promise<void>;
        /** Create a Flashcard for today's journal, under the concept the View shows. */
        createFlashcard: () => void;
    } = $props();

    /** Ids being resumed, so a second press does nothing while the first is saved. */
    let resuming = $state<string[]>([]);
    let resumeFailed = $state(false);
    async function resume(id: string, button: HTMLElement): Promise<void> {
        if (resuming.includes(id)) return;
        resuming = [...resuming, id];
        // The row goes once the Flashcard is resumed: the keyboard moves to the next row's button,
        // the one before it, or the list's heading, never to nowhere.
        const row = button.closest("li");
        const neighbour = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('[data-testid="flashcards-resume"]');
        const summary = button.closest("details")?.querySelector<HTMLElement>("summary");
        try {
            await model.resume(id);
            resumeFailed = false;
            queueMicrotask(() => {
                if (button.isConnected) return;
                (neighbour?.isConnected ? neighbour : summary?.isConnected ? summary : root)?.focus();
            });
        } catch (error) {
            console.error("[flashcards] could not resume a Flashcard", error);
            resumeFailed = true;
        } finally {
            resuming = resuming.filter((other) => other !== id);
        }
    }

    const scope = $derived(filter());
    /** The concept chosen, as the Name Filter shows it, or null for the whole graph. */
    const conceptName = $derived(scope.kind === "concept" ? scope.name : null);
    const counts = $derived(model.counts(scope));
    const waiting = $derived(waitingNow(counts));
    const reviewedToday = $derived(model.reviewedToday(scope));
    /** How much of today's Reviews are done, from 0 to 1, for the ring. */
    const doneShare = $derived(reviewedToday + waiting === 0 ? 0 : reviewedToday / (reviewedToday + waiting));
    const unfinished = $derived(model.unfinished(scope));
    const suspended = $derived(model.suspended(scope));
    /** Suspended Flashcards the concept chosen leaves out: said under the list, so none is lost from sight. */
    const suspendedOutside = $derived(scope.kind === "concept" ? model.suspended(WHOLE_GRAPH).length - suspended.length : 0);
    const leeches = $derived(model.leeches(scope));
    /** The graph has no Flashcard at all: the View says how to make the first. */
    const graphEmpty = $derived(model.counts(WHOLE_GRAPH).total === 0 && model.unfinished(WHOLE_GRAPH).length === 0);
    /** The concept chosen has none, finished or not. */
    const conceptEmpty = $derived(scope.kind === "concept" && counts.total === 0 && unfinished.length === 0);

    /** The open document, when the View does not show its concept already: one press filters to it. */
    const filterTo = $derived.by(() => {
        const open = activeDocument();
        if (open === null) return null;
        const own = model.conceptScope(open);
        return scope.kind === "concept" && own.kind === "concept" && own.key === scope.key ? null : open;
    });

    // The Name Filter, a box like the Tasks View's, drawn by the Client into this element. It is told the
    // concept again whenever another part of the extension chooses one (Show Flashcards, Filter to).
    let box: MountedNameFilter | null = null;
    function mountFilter(element: HTMLElement) {
        const mounted = nameFilters.mount(element, {
            value: untrack(() => conceptName),
            onChoose: (name) => showConcept(name),
            label: "Show only the Flashcards of one page, journal entry or concept",
            clearLabel: "Clear the concept and show every Flashcard",
        });
        box = mounted;
        return () => {
            box = null;
            mounted.destroy();
        };
    }
    $effect(() => {
        const name = conceptName;
        box?.set(name);
    });

    function waitingNow(scoped: ScopeCounts): number {
        return scoped.due + scoped.new + scoped.learning;
    }

    /** "3 new · 1 learning · 8 due" with the parts that are not zero, or null when nothing waits. */
    function waitingWords(scoped: ScopeCounts, separator = " · "): string | null {
        const parts = [scoped.new > 0 ? `${scoped.new} new` : "", scoped.learning > 0 ? `${scoped.learning} learning` : "", scoped.due > 0 ? `${scoped.due} due` : ""].filter(Boolean);
        return parts.length > 0 ? parts.join(separator) : null;
    }

    const upcoming = $derived(model.upcoming(scope));
    /** What Review Ahead would bring: the next day's Flashcards, or null. */
    const ahead = $derived(model.ahead(scope));
    /** How many a Preview all would show. */
    const previewable = $derived(model.previewable(scope));

    /** Why nothing waits now and when the next come, for the card once nothing does. */
    const nextWords = $derived(restWords(counts, upcoming, ahead, Date.now()));
    /** What the daily limits hold past tomorrow, said under the week. */
    const limited = $derived(limitWords(counts.limited));

    /** The next seven days as bars: how many come each day, today first, named as the person's calendar names them. */
    const week = $derived.by(() => {
        const highest = Math.max(1, ...upcoming);
        const today = new Date();
        return upcoming.map((count, index) => {
            const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index);
            const name = index === 0 ? "Today" : index === 1 ? "Tomorrow" : day.toLocaleDateString(undefined, { weekday: "long" });
            // Today's bar holds what waits now and, in a lighter tone, what comes back later today.
            const later = index === 0 ? Math.min(count, counts.later) : 0;
            const words = later > 0 ? `${name}: ${count - later} now, ${later} later today` : `${name}: ${count}`;
            return { count, later, words, height: count === 0 ? 0 : Math.max(0.12, count / highest), laterShare: count === 0 ? 0 : later / count, letter: day.toLocaleDateString(undefined, { weekday: "narrow" }), today: index === 0 };
        });
    });
    const weekWords = $derived(week.map((day) => day.words).join(", "));

    /** The lists a person asked to see whole, by their test id: a long list shows its first 50 until then. */
    let shownWhole = $state<string[]>([]);

    /** Where the Flashcards counted are: the graph, or under the concept chosen. */
    const whereWords = $derived(conceptName === null ? "in this graph" : `under ${conceptName}`);

    const attention = $derived(unfinished.length + suspended.length + suspendedOutside + leeches.length);

    let root = $state<HTMLElement | undefined>();
    /** The Flashcards to finish: one opens where it is written; more open their list below. */
    function showUnfinished(): void {
        if (unfinished.length === 1) {
            openAt(unfinished[0].document, unfinished[0].line);
            return;
        }
        const group = root?.querySelector<HTMLDetailsElement>('[data-testid="flashcards-unfinished"]');
        if (!group) return;
        group.open = true;
        group.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        group.querySelector("summary")?.focus();
    }

    // The ring's geometry: a circle of radius 30 in a 72 by 72 box, drawn from the top.
    const RING_RADIUS = 30;
    const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
</script>

{#snippet rows(list: ListedFlashcard[], resumable: boolean, testid: string)}
    {@const whole = shownWhole.includes(testid)}
    <ul class="m-0 flex list-none flex-col p-0">
        {#each whole ? list : list.slice(0, 50) as row (row.id)}
            <li class="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11">
                <button type="button" class="gk-link min-w-0 flex-1 truncate py-1 text-left text-sm pointer-coarse:min-h-11" data-tooltip={`${row.words} (${row.document})`} aria-description={row.document} onclick={() => openAt(row.document, row.line)}>
                    {row.words || "(no words)"}
                </button>
                {#if resumable}
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-resume" onclick={(event) => void resume(row.id, event.currentTarget)}>Resume</button>
                {/if}
            </li>
        {/each}
    </ul>
    {#if list.length > 50 && !whole}
        <button type="button" class="gk-link self-start py-1 text-left text-sm pointer-coarse:min-h-11" data-testid="flashcards-show-all" onclick={() => (shownWhole = [...shownWhole, testid])}>Show all {list.length}</button>
    {/if}
{/snippet}

{#snippet group(title: string, help: string, list: ListedFlashcard[], testid: string, resumable: boolean, after?: Snippet)}
    <!-- Open by itself while it is short, once: after that it is the person's to open and close, so a
         list they are reading never shuts as it grows. -->
    <details
        class="group"
        data-testid={testid}
        {@attach (element: HTMLDetailsElement) => {
            element.open = untrack(() => list.length <= 3);
        }}
    >
        <summary class="group-summary flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium text-(--gk-text-strong) pointer-coarse:min-h-11">
            <svg class="chevron size-4 shrink-0 text-(--gk-text-muted)" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
            <span class="min-w-0 flex-1">{title}</span>
            <span class="count rounded-full px-2 text-sm text-(--gk-text-default)">{list.length}</span>
        </summary>
        <div class="flex flex-col gap-1.5 pt-1.5 pb-1 pl-8">
            <p class="m-0 text-sm text-(--gk-text-muted)">{help}</p>
            {@render rows(list, resumable, testid)}
            {@render after?.()}
        </div>
    </details>
{/snippet}

{#snippet outsideConcept()}
    {#if suspendedOutside > 0 && conceptName !== null}
        <!-- The concept chosen hides these: one press clears it, and the list shows every one. -->
        <button type="button" class="gk-link self-start py-1 text-left text-sm pointer-coarse:min-h-11" data-testid="flashcards-suspended-outside" aria-description="Clear the concept to see every suspended Flashcard" onclick={() => showConcept(null)}>{suspendedOutside} more outside {conceptName}</button>
    {/if}
{/snippet}

{#snippet heading(title: string)}
    <h3 class="m-0 text-sm font-semibold tracking-[0.04em] text-(--gk-text-muted) uppercase">{title}</h3>
{/snippet}

<!-- The View scrolls itself: the Sidebar gives it its height and no scroll of its own. -->
{#snippet createRegion(dividerBelow: boolean)}
    <!-- Create a Flashcard (ADR 0229): shown whatever the scan is doing, since writing one needs none of
         it. Not part of what the side bar lists, so a region of its own between two dividers, each
         with the side bar's gap on both sides (Style Guide, Shape and spacing). Its divider below is
         its own above Needs you, and the footer's where the footer follows it. -->
    <div class={["border-t border-(--gk-border-soft) pt-5", dividerBelow && "border-b pb-5"]} data-testid="flashcards-create-region">
        <button type="button" class="gk-button gk-button--primary w-full" onclick={createFlashcard} data-testid="flashcards-create">
            <span class="min-w-0 truncate">{conceptName === null ? "Create a Flashcard" : `Create a Flashcard for ${conceptName}`}</span>
        </button>
    </div>
{/snippet}

<div class="flashcards-sidebar flex h-full min-h-0 flex-col gap-5 overflow-y-auto p-3 *:shrink-0 text-sm text-(--gk-text-default)" data-testid="flashcards-sidebar" data-status={model.status} data-concept={conceptName ?? ""} tabindex="-1" bind:this={root}>
    {#if model.status === "loading"}
        <p class="loading m-0 text-(--gk-text-muted)" aria-busy="true">Finding your Flashcards…</p>
    {:else if model.status === "error"}
        <div class="flex flex-col items-start gap-3" role="alert">
            <p class="m-0 text-(--gk-text-default)">{model.error}</p>
            <button type="button" class="gk-button" onclick={() => model.refresh()}>Try again</button>
        </div>
    {:else if graphEmpty}
        <section class="card flex flex-col gap-3 rounded-xl p-4" data-testid="flashcards-empty">
            {#if conceptName !== null}
                <!-- A concept chosen while the graph has no Flashcards is still shown, so the person can
                     see it and clear it: kept out of sight, it would narrow the first Flashcard they make. -->
                <div class="min-w-0" data-testid="flashcards-filter" {@attach mountFilter}></div>
            {/if}
            <p class="m-0 text-base font-semibold text-(--gk-text-strong)">Create your first Flashcard</p>
            <p class="m-0 text-(--gk-text-muted)">Press Create a Flashcard below, or add [[Flashcard]] to the end of a block. The block is the question, and the blocks nested under it are the answer.</p>
            <!-- The examples are drawn as the editor draws the Blocks, with the link's brackets and the
                 highlight's == showing, as they do on the line being typed: what to type, and how it looks. -->
            <ul class="example m-0 rounded-lg px-3 py-2 text-(--gk-text-default)" data-testid="flashcards-example-answer">
                <li>
                    <span class="dot" aria-hidden="true"></span>
                    <span>What do beans need? <span class="link">[[Flashcard]]</span></span>
                    <ul class="nested">
                        <li><span class="dot" aria-hidden="true"></span><span>Water and sun</span></li>
                    </ul>
                </li>
            </ul>
            <p class="m-0 text-(--gk-text-muted)">Or put == on each side of the words to hide.</p>
            <ul class="example m-0 rounded-lg px-3 py-2 text-(--gk-text-default)" data-testid="flashcards-example-cloze">
                <li>
                    <span class="dot" aria-hidden="true"></span>
                    <span>Beans need <span class="mark">==water==</span> <span class="link">[[Flashcard]]</span></span>
                </li>
            </ul>
        </section>
    {:else}
        <!-- Today: the concept the View shows, what waits now, and the button that starts the Review. -->
        <section class="card flex flex-col gap-4 rounded-xl p-4" data-testid="flashcards-today" aria-label="Today">
            <div class="flex flex-col gap-1.5">
                <div class="min-w-0" data-testid="flashcards-filter" {@attach mountFilter}></div>
                <!-- The line is kept while empty, so the card does not move as the active tab changes. -->
                <div class="flex min-h-6 pointer-coarse:min-h-11">
                    {#if filterTo !== null}
                        <!-- One press to see the Flashcards of wherever the person now is, as the Tasks View's link. -->
                        <button type="button" class="gk-link max-w-full self-start truncate text-left pointer-coarse:min-h-11" data-testid="flashcards-filter-to-active" onclick={() => showConcept(filterTo)}>↳ Filter to {filterTo}</button>
                    {/if}
                </div>
            </div>

            {#if conceptEmpty}
                <div class="flex flex-col gap-2" data-testid="flashcards-concept-empty">
                    <p class="m-0 text-base font-semibold text-(--gk-text-strong)">No Flashcards under {conceptName} yet</p>
                    <p class="m-0 text-(--gk-text-muted)">To make one, add [[Flashcard]] to a block in {conceptName}, or to a block that links to {conceptName}.</p>
                </div>
            {:else}
                <div class="flex items-center gap-4">
                    <div class="progress-ring relative size-18 shrink-0" role="img" aria-label={`${reviewedToday} reviewed today, ${waiting} to review now`}>
                        <svg class="size-full -rotate-90" viewBox="0 0 72 72" aria-hidden="true">
                            <circle class="ring-track" cx="36" cy="36" r={RING_RADIUS} fill="none" stroke-width="6" />
                            {#if doneShare > 0}
                                <circle class="ring-done" cx="36" cy="36" r={RING_RADIUS} fill="none" stroke-width="6" stroke-linecap="round" stroke-dasharray={`${doneShare * RING_LENGTH} ${RING_LENGTH}`} />
                            {/if}
                        </svg>
                        <span class="absolute inset-0 flex items-center justify-center text-2xl font-semibold text-(--gk-text-strong) tabular-nums" aria-hidden="true" data-testid="flashcards-waiting-count">
                            {#if waiting === 0 && reviewedToday > 0}
                                <!-- Done for now: a tick only when something was reviewed today. -->
                                <svg class="size-7" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                            {:else}
                                {waiting}
                            {/if}
                        </span>
                    </div>
                    <div class="flex min-w-0 flex-col gap-1">
                        {#if waiting > 0}
                            <p class="m-0 text-base font-semibold text-(--gk-text-strong)">{waiting === 1 ? "1 Flashcard to review" : `${waiting} Flashcards to review`}</p>
                            <p class="m-0 text-(--gk-text-muted)" data-testid="flashcards-waiting">{waitingWords(counts)}</p>
                        {:else}
                            <p class="m-0 text-base font-semibold text-(--gk-text-strong)" data-testid="flashcards-waiting">Nothing to review now</p>
                            <p class="m-0 text-(--gk-text-muted)" id="flashcards-rest" data-testid="flashcards-next">{nextWords}</p>
                        {/if}
                    </div>
                </div>
                {#if unfinished.length > 0}
                    <!-- Marked but with nothing to ask: never reviewed, so said where the person looks first. -->
                    <button type="button" class="gk-link self-start text-left pointer-coarse:min-h-11" data-testid="flashcards-to-finish" onclick={showUnfinished}>
                        {unfinished.length === 1 ? "1 Flashcard to finish" : `${unfinished.length} Flashcards to finish`}: no answer yet
                    </button>
                {/if}
                <!-- The one place a Review starts from, kept while empty: Review while any wait, then the
                     steps that come back today, then the next day's Flashcards. -->
                <div class="flex min-h-9 flex-col pointer-coarse:min-h-11" data-testid="flashcards-start">
                    {#if waiting > 0}
                        <button type="button" class="gk-button gk-button--primary w-full" data-testid="flashcards-review" onclick={() => openReview(scope)}>Review</button>
                    {:else if counts.later > 0}
                        <button type="button" class="gk-button w-full" data-testid="flashcards-review-early" onclick={() => openReview(scope, "early")}>{earlyButtonWords(counts.later)}</button>
                    {:else if ahead}
                        <button type="button" class="gk-button w-full" data-testid="flashcards-review-ahead" onclick={() => openReview(scope, "ahead")}>{aheadButtonWords(ahead, Date.now(), false)}</button>
                    {:else}
                        <!-- Nothing to start: Review stays in its place, switched off, and the lines above it say why. -->
                        <button type="button" class="gk-button gk-button--primary w-full" data-testid="flashcards-review" disabled aria-describedby="flashcards-rest">Review</button>
                    {/if}
                </div>
                <!-- Smaller, and kept while empty too: Review Ahead beside a Review, and Preview all. Drawn
                     as buttons at rest: a quiet one's words start in from the card's edge and read as indented. -->
                <div class="flex min-h-8 flex-wrap gap-x-2 gap-y-1 pointer-coarse:min-h-11">
                    {#if waiting > 0 && ahead}
                        <button type="button" class="gk-button gk-button--small" data-testid="flashcards-review-ahead" onclick={() => openReview(scope, "ahead")}>{aheadButtonWords(ahead, Date.now(), true)}</button>
                    {/if}
                    {#if previewable > 0}
                        <button type="button" class="gk-button gk-button--small" data-testid="flashcards-preview-all" data-tooltip="Nothing is saved" aria-description="Every Flashcard here that is not suspended, due or not. Nothing is saved." onclick={() => openReview(scope, "preview-all")}>Preview all {previewable}</button>
                    {/if}
                </div>
                <div class="flex flex-col gap-1.5">
                    <p class="m-0 text-sm font-medium text-(--gk-text-default)" id="flashcards-week-label">Coming up</p>
                    <div class="week grid grid-cols-7 items-end gap-1.5" role="img" aria-labelledby="flashcards-week-label" aria-description={weekWords} data-testid="flashcards-week">
                        {#each week as day, index (index)}
                            <div class="flex min-w-0 flex-col items-center gap-1" data-tooltip={day.words}>
                                <span class={["text-sm tabular-nums", day.count > 0 ? "text-(--gk-text-default)" : "text-(--gk-text-muted)"]}>{day.count}</span>
                                <div class="bar-track flex h-10 w-full items-end overflow-hidden rounded">
                                    <div class={["bar flex w-full flex-col overflow-hidden rounded", day.today && "bar--today"]} style:height={`${day.height * 100}%`} data-later={day.later}>
                                        <!-- What comes back later today, on top of what waits now. -->
                                        <div class="bar-later w-full shrink-0" style:height={`${day.laterShare * 100}%`}></div>
                                    </div>
                                </div>
                                <span class={["text-sm", day.today ? "font-semibold text-(--gk-text-strong)" : "text-(--gk-text-muted)"]}>{day.letter}</span>
                            </div>
                        {/each}
                    </div>
                    {#if limited}
                        <p class="m-0 text-(--gk-text-muted)" data-testid="flashcards-limited">{limited}</p>
                    {/if}
                </div>
                <p class="m-0 border-t border-(--gk-border-soft) pt-3 text-(--gk-text-muted)" data-testid="flashcards-today-count">
                    {counts.total} {counts.total === 1 ? "Flashcard" : "Flashcards"} {whereWords}. {reviewedToday} reviewed today.
                </p>
            {/if}
        </section>

        <!-- Above what needs the person, under the day's card. -->
        {@render createRegion(attention > 0)}

        {#if attention > 0}
            <section class="flex flex-col gap-1" data-testid="flashcards-attention">
                {@render heading("Needs you")}
                {#if unfinished.length > 0}
                    {@render group("To finish", "These have no answer and nothing highlighted, so they are not reviewed. Nest the answer under one, or highlight the words to hide.", unfinished, "flashcards-unfinished", false)}
                {/if}
                {#if suspended.length > 0 || suspendedOutside > 0}
                    {@render group("Suspended", "These are not reviewed until you resume them.", suspended, "flashcards-suspended", true, outsideConcept)}
                    {#if resumeFailed}
                        <p class="m-0 text-sm text-(--gk-text-danger)" role="alert">That Flashcard could not be resumed. Try again in a moment.</p>
                    {/if}
                {/if}
                {#if leeches.length > 0}
                    {@render group("To fix", "You have forgotten each of these eight times or more. Rewriting one often helps.", leeches, "flashcards-leeches", false)}
                {/if}
            </section>
        {/if}
    {/if}
    <!-- Loading, failed or with no Flashcards yet: there is no day's card, so after what shows. -->
    {#if model.status === "loading" || model.status === "error" || graphEmpty}
        {@render createRegion(false)}
    {/if}

    {#if model.notes.length > 0 || (model.hasProtected && model.status === "ready") || model.status === "ready"}
        <footer class="flex flex-col items-start gap-2 border-t border-(--gk-border-soft) pt-5">
            {#each model.notes as note (note)}
                <p class="m-0 text-(--gk-text-muted)" data-testid="flashcards-note">{note}</p>
            {/each}
            {#if model.hasProtected && model.status === "ready"}
                <p class="m-0 text-(--gk-text-muted)" data-testid="flashcards-protected">Flashcards in Protected Documents are not reviewed.</p>
            {/if}
            {#if model.status === "ready"}
                <button type="button" class="gk-button gk-button--quiet gk-button--small -ml-2 pointer-coarse:min-h-11" data-testid="flashcards-delete-history" onclick={() => void deleteHistory()}>Delete my Review History…</button>
            {/if}
        </footer>
    {/if}
</div>

<style>
    /* The Today card, raised on the panel's surface with a soft border, so it reads as the place to start. */
    .card {
        background: var(--gk-surface-0);
        border: 1px solid var(--gk-border-soft);
    }
    /* An example outline, drawn as the editor draws its Blocks: a dot in front of each, a guide down
       beside the nested ones, the link in the link colour and the highlight on its own background. */
    .example {
        list-style: none;
        border: 1px solid var(--gk-border-soft);
        line-height: 1.6;
    }
    .example ul {
        list-style: none;
        margin: 0;
        padding: 0;
    }
    .example li {
        display: grid;
        grid-template-columns: 1.1em minmax(0, 1fr);
        align-items: baseline;
        column-gap: 0.35em;
    }
    .dot {
        align-self: start;
        justify-self: center;
        width: 0.36em;
        height: 0.36em;
        margin-top: 0.62em;
        border-radius: 50%;
        background: var(--gk-text-subtle);
    }
    /* The guide runs down from under the parent's dot, as the editor's does. */
    .example .nested {
        grid-column: 2;
        margin-left: calc(0.55em - 1.45em);
        padding-left: calc(1.45em - 0.55em - 1px);
        border-left: 1px solid var(--gk-border-strong);
    }
    .link {
        color: var(--gk-accent);
        text-decoration: underline;
        overflow-wrap: anywhere;
    }
    .mark {
        background: var(--gk-highlight-bg);
        border-radius: 2px;
        padding: 0 1px;
    }
    .ring-track {
        stroke: var(--gk-surface-2);
    }
    .ring-done {
        stroke: var(--gk-text-strong);
        transition: stroke-dasharray 200ms ease-out;
    }
    .bar-track {
        background: var(--gk-surface-2);
    }
    .bar {
        background: var(--gk-text-subtle);
        transition: height 200ms ease-out;
    }
    .bar--today {
        background: var(--gk-text-strong);
    }
    /* What comes back later today: the bar's own colour, lighter. */
    .bar-later {
        background: var(--gk-text-subtle);
    }
    .flashcards-sidebar:focus {
        outline: none;
    }
    .count {
        background: var(--gk-surface-2);
    }
    .group-summary::-webkit-details-marker {
        display: none;
    }
    .group-summary:hover {
        background: var(--gk-surface-2);
    }
    .group-summary:focus-visible {
        outline: 2px solid var(--gk-accent);
        outline-offset: 2px;
    }
    .chevron {
        transition: transform 150ms ease-out;
    }
    .group[open] .chevron {
        transform: rotate(90deg);
    }
    /* Wait before saying anything, so a quick look never flashes a message. */
    .loading {
        animation: flashcards-appear 160ms ease-out 400ms both;
    }
    @keyframes flashcards-appear {
        from {
            opacity: 0;
        }
        to {
            opacity: 1;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .loading {
            animation: none;
        }
        .ring-done,
        .bar,
        .chevron {
            transition: none;
        }
    }
</style>
