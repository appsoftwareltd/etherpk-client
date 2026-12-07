<script lang="ts">
    /**
     * The Review tab: one Flashcard at a time from the scope chosen in the side bar. The Question
     * first, with the bullets above it as context; Show answer (Space) draws the Answer, then
     * Again, Hard, Good and Easy (1 to 4), each with the interval it would give. Undo (U) takes back
     * every Review of the session in turn, Edit (E) opens the Flashcard beside the tab, and Skip,
     * Suspend and Reset are under them. The Question and Answer are drawn by the Client as the
     * Backlinks panel draws a block (`context.quotes`), so pictures, drawings, diagrams and maps
     * show as they do in the document.
     *
     * Keys work while the tab has the keyboard. After Show answer the keyboard is on Good, so Space
     * answers Good, as in Anki; after an answer it is on the next Show answer.
     *
     * A bullet chosen with the button after its marker in the editor is reviewed alone. Each of its
     * Flashcards new or due is reviewed as above; each one not due or suspended is a Preview, which
     * says so at the top and offers Done in place of the answers, so nothing is saved.
     *
     * When nothing is left for now, the tab says why and offers what can come next: the steps that
     * come back later today, then the next day's Flashcards (Review Ahead, whose answers are saved),
     * and a Preview of every Flashcard (Preview all, which saves nothing). A Flashcard reviewed ahead
     * or previewed says which it is above its Question, for as long as it is on screen. The side
     * bar's buttons ask this tab's own Review for the same, so its Undo is kept.
     */
    import type { ExtensionQuotes, QuotedBlock, ViewMountProps } from "@appsoftwareltd/etherpk-extension-api";

    import { untrack } from "svelte";

    import type { FlashcardsModel, ReviewCard, ReviewSession } from "../model/model";
    import { scopeTitle, type ReviewAsk, type ReviewScope } from "../model/scope";
    import type { Rating } from "../scheduler/fsrs";
    import { aheadButtonWords, doneWords, dueWords, earlyButtonWords, limitWords, untilWords } from "./words";
    import { reactive } from "./reactive.svelte";

    let {
        model,
        scope,
        focusAsked,
        asked,
        takeAsk,
        quotes,
        panelId,
        openAt,
    }: ViewMountProps & {
        model: FlashcardsModel;
        /** The scope chosen in the side bar, read as the tab draws. */
        scope: () => ReviewScope;
        /** Changes each time the person asks to review from the side bar. */
        focusAsked: () => number;
        /** Changes each time the side bar asks the Review to go on with something. */
        asked: () => number;
        /** What it asked for, once: null when nothing is asked or it was taken already. */
        takeAsk: () => ReviewAsk | null;
        quotes: ExtensionQuotes;
        openAt: (document: string, line: number, beside?: string) => void;
    } = $props();

    const RATINGS: { rating: Rating; label: string; key: string }[] = [
        { rating: 1, label: "Again", key: "1" },
        { rating: 2, label: "Hard", key: "2" },
        { rating: 3, label: "Good", key: "3" },
        { rating: 4, label: "Easy", key: "4" },
    ];

    /**
     * One session per scope: a new scope chosen in the side bar starts a new Review. It hangs on the
     * model being ready and the scope alone, never on what the model reads each time it changes,
     * so a Review's Undo survives every answer.
     */
    const ready = $derived(model.status === "ready");
    // A deleted Review History ends the Review: its Undo would reach records that are gone. Read
    // through a derived of its own, which changes only with the number, as `ready` does.
    const generation = $derived(model.generation);
    const session = $derived.by<ReviewSession | null>(() => {
        const chosen = scope();
        void generation;
        return ready ? untrack(() => reactive(model.session(chosen), model)) : null;
    });
    $effect(() => {
        const open = session;
        return () => open?.close();
    });

    // The side bar's buttons (Review those 2 now, Review Ahead, Preview all) ask this tab's own
    // Review, so a Review already open keeps its Undo. Taken once, as soon as there is a Review.
    $effect(() => {
        void asked();
        const open = session;
        if (!open) return;
        const what = takeAsk();
        if (what === null) return;
        untrack(() => {
            if (what === "early") open.reviewEarly();
            else if (what === "ahead") open.reviewAhead();
            else open.previewAll();
        });
    });

    const current = $derived(session?.current ?? null);
    /**
     * The Flashcard the answer is shown for, in the Review it was shown in: a new Flashcard, and
     * the same one in a new Review (its marker's button pressed again), always start hidden.
     */
    let revealedFor = $state.raw<{ session: ReviewSession | null; id: string } | null>(null);
    const shown = $derived(revealedFor !== null && revealedFor.session === session && revealedFor.id === current?.id);
    let busy = $state(false);

    let root = $state<HTMLElement | undefined>();

    // Each time the person asks to review, the tab takes the keyboard once it can: on Show answer,
    // so Space shows the answer at once, or on the tab itself when nothing waits.
    // The tab can be drawn, and moved into its Pane, a few frames after it is asked for, so the
    // keyboard is offered for a moment until the tab holds it.
    let focusedFor = 0;
    $effect(() => {
        const asked = focusAsked();
        if (asked === focusedFor) return;
        focusedFor = asked;
        let frames = 0;
        const attempt = () => {
            if (asked !== focusedFor || frames++ > 30) return;
            const target = showAnswerButton ?? root;
            if (target?.isConnected) target.focus();
            if (!target || document.activeElement !== target) requestAnimationFrame(attempt);
        };
        requestAnimationFrame(attempt);
    });
    let showAnswerButton = $state<HTMLButtonElement | undefined>();
    let goodButton = $state<HTMLButtonElement | undefined>();

    function reveal(): void {
        if (!current || shown) return;
        revealedFor = { session, id: current.id };
        queueMicrotask(() => goodButton?.focus());
    }

    async function act(run: () => Promise<void> | void): Promise<void> {
        if (busy) return;
        busy = true;
        try {
            await run();
        } finally {
            busy = false;
            // What could not be saved changed nothing: the answer stays on screen, and the keyboard
            // on the button pressed, for the person to try again.
            if (!session?.failure) {
                revealedFor = null;
                queueMicrotask(() => (showAnswerButton ?? root)?.focus());
            }
        }
    }

    const rate = (rating: Rating) => act(() => session?.answer(rating));
    const finishPreview = () => act(() => session?.finishPreview());
    const undo = () => act(() => session?.undo());
    const skip = () => act(() => session?.skip());
    const suspend = () => act(() => session?.suspend());
    const reset = () => act(() => session?.reset());

    function edit(): void {
        if (current) openAt(current.document, current.line, panelId);
    }

    /** The tab's keys, while it has the keyboard and nothing in it takes the key itself. */
    function onkeydown(event: KeyboardEvent): void {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const target = event.target as HTMLElement | null;
        if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
        const onButton = target?.closest("button") !== null && target?.closest("button") !== undefined;
        if (event.key === " " || event.key === "Enter") {
            // A button the keyboard is on presses itself: Show answer, or Good after it.
            if (onButton) return;
            if (!shown) {
                event.preventDefault();
                reveal();
            }
            return;
        }
        const rating = RATINGS.find((entry) => entry.key === event.key);
        // A Preview has no answers: its numbers do nothing.
        if (rating && shown && !current?.preview) {
            event.preventDefault();
            void rate(rating.rating);
        } else if (event.key === "u" || event.key === "U") {
            if ((session?.undoable ?? 0) > 0) {
                event.preventDefault();
                void undo();
            }
        } else if (event.key === "e" || event.key === "E") {
            if (current) {
                event.preventDefault();
                edit();
            }
        }
    }

    // When the Flashcard on screen changes and the keyboard was on a button that went with it, the
    // keyboard is given back to the tab, so its keys keep working.
    let lastCardId: string | null = null;
    $effect(() => {
        const id = current?.id ?? null;
        if (id === lastCardId) return;
        lastCardId = id;
        queueMicrotask(() => {
            if (document.activeElement === document.body && root?.isConnected) (showAnswerButton ?? root).focus();
        });
    });

    /** Draw blocks with the Client's quote, again whenever they change. */
    function quoted(blocks: () => QuotedBlock[], document: () => string, bullets: boolean) {
        return (element: HTMLElement) => {
            // Links open beside the tab, so the Review stays in view; a phone has no Pane beside it.
            const mounted = quotes.mount(element, { document: document(), blocks: blocks(), bullets, panelId, opensBeside: panelId !== undefined });
            return () => mounted.destroy();
        };
    }

    /** Why a Flashcard is a Preview, under the line that says it is one. */
    function previewWords(preview: NonNullable<ReviewCard["preview"]>): string {
        if (preview.kind === "suspended") return "This Flashcard is suspended. Resume it from the side bar to review it again.";
        if (preview.kind === "all") return "Every Flashcard here that is not suspended, due or not.";
        return `This Flashcard is not due until ${untilWords(preview.due, Date.now())}.`;
    }

    /** The Flashcards to finish in the scope, which a Review never shows: listed where it ends. */
    const unfinished = $derived(session && !current ? model.unfinished(scope()) : []);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- The tab's own element takes the keyboard (tabindex -1, never in the Tab order) so its keys work
     between Flashcards; every action is also a button. -->
<div class="review flex h-full flex-col overflow-auto" data-testid="flashcards-review-tab" tabindex="-1" bind:this={root} {onkeydown} role="region" aria-label="Review">
    <header class="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pt-4 sm:px-6">
        <h2 class="m-0 text-base font-semibold text-(--gk-text-strong)" data-testid="flashcards-review-scope">{scopeTitle(scope())}</h2>
        {#if session && current}
            <span class="text-sm text-(--gk-text-muted)" data-testid="flashcards-remaining">{session.remaining} left</span>
        {/if}
        <span class="ml-auto flex flex-wrap gap-2">
            {#if session?.previewingAll}
                <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-preview-all-stop" onclick={() => session.stopPreviewAll()}>Stop the Preview</button>
            {/if}
            {#if (session?.undoable ?? 0) > 0}
                <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-undo" aria-keyshortcuts="U" data-tooltip="Undo (U)" aria-description="Undo (U)" onclick={() => void undo()}>Undo</button>
            {/if}
        </span>
    </header>

    {#if model.status === "loading"}
        <p class="loading m-0 px-4 pt-4 text-sm text-(--gk-text-muted) sm:px-6" aria-busy="true">Finding your Flashcards…</p>
    {:else if model.status === "error"}
        <div class="flex flex-col items-start gap-3 px-4 pt-4 sm:px-6" role="alert">
            <p class="m-0 text-sm">{model.error}</p>
            <button type="button" class="gk-button" onclick={() => model.refresh()}>Try again</button>
        </div>
    {:else if session && current}
        {@const card = current}
        <article class="flex max-w-3xl flex-1 flex-col gap-4 px-4 pt-4 pb-6 sm:px-6" data-testid="flashcards-card" data-flashcard={card.id} data-revealed={shown} data-due={card.due ?? ""} data-preview={card.preview?.kind ?? ""} data-ahead={card.ahead ? "true" : ""}>
            <!-- What kind of look this is, for as long as the Flashcard is on screen: a Review, a Preview
                 and a Review Ahead draw the same Question, and only one of them saves nothing. -->
            {#if card.preview}
                <p class="mode m-0 flex flex-col gap-0.5 rounded-lg px-3 py-2 text-sm text-(--gk-text-default)" data-testid="flashcards-preview">
                    <span class="font-semibold text-(--gk-text-strong)">Preview · nothing is saved</span>
                    <span>{previewWords(card.preview)}</span>
                </p>
            {:else if card.ahead}
                <p class="mode m-0 flex flex-col gap-0.5 rounded-lg px-3 py-2 text-sm text-(--gk-text-default)" data-testid="flashcards-ahead">
                    <span class="font-semibold text-(--gk-text-strong)">Review Ahead · answers are saved</span>
                    <span>This Flashcard is due {dueWords(card.ahead.due, Date.now())}.</span>
                </p>
            {/if}
            {#if card.context.length > 0}
                <p class="m-0 text-sm text-(--gk-text-muted)" data-testid="flashcards-context">{card.context.join(" › ")}</p>
            {/if}
            {#if shown}
                <div class="question" data-testid="flashcards-question" {@attach quoted(() => card.revealed, () => card.document, false)}></div>
            {:else}
                <div class="question" data-testid="flashcards-question" {@attach quoted(() => card.question, () => card.document, false)}></div>
            {/if}
            {#if shown && card.answer.length > 0}
                <hr class="m-0 border-0 border-t border-(--gk-border-soft)" />
                <div class="answer" data-testid="flashcards-answer" {@attach quoted(() => card.answer, () => card.document, true)}></div>
            {/if}
            {#if card.leech && shown}
                <div class="flex flex-wrap items-center gap-2 rounded-lg bg-(--gk-warning-surface) p-3 text-sm" data-testid="flashcards-leech">
                    <span>You have forgotten this Flashcard {card.lapses} times. Rewrite it?</span>
                    <button type="button" class="gk-button gk-button--small" onclick={edit}>Edit</button>
                </div>
            {/if}
            {#if session.failure}
                <p class="m-0 text-sm text-(--gk-text-danger)" role="alert">{session.failure}</p>
            {/if}

            <div class="actions mt-auto flex flex-col gap-3 pt-2">
                {#if !shown}
                    <button type="button" class="gk-button gk-button--primary self-start" data-testid="flashcards-show-answer" aria-keyshortcuts="Space" bind:this={showAnswerButton} onclick={reveal}>Show answer</button>
                {:else if card.preview}
                    <!-- A Preview has no answers: Done goes on, and saves nothing. -->
                    <button type="button" class="gk-button gk-button--primary self-start" data-testid="flashcards-preview-done" aria-keyshortcuts="Space" bind:this={goodButton} onclick={() => void finishPreview()}>Done</button>
                {:else}
                    <div class="grid grid-cols-2 items-end gap-2 min-[400px]:grid-cols-4" role="group" aria-label="How well did you remember?">
                        {#each RATINGS as entry (entry.rating)}
                            <!-- The interval each answer gives, above its button, as Anki shows it. An interval
                                 that wraps in a narrow tab grows upwards, so the four buttons stay in one line. -->
                            <div class="flex h-full min-w-0 flex-col items-stretch justify-end gap-1">
                                <span class="text-center text-sm text-(--gk-text-muted)" id="flashcards-interval-{entry.rating}" data-testid="flashcards-interval-{entry.rating}">{card.intervals[entry.rating]}</span>
                                {#if entry.rating === 3}
                                    <button type="button" class="gk-button gk-button--primary" data-testid="flashcards-rate-{entry.rating}" aria-keyshortcuts={entry.key} aria-describedby="flashcards-interval-{entry.rating}" bind:this={goodButton} onclick={() => void rate(entry.rating)}>{entry.label}</button>
                                {:else}
                                    <button type="button" class="gk-button" data-testid="flashcards-rate-{entry.rating}" aria-keyshortcuts={entry.key} aria-describedby="flashcards-interval-{entry.rating}" onclick={() => void rate(entry.rating)}>{entry.label}</button>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}
                <div class="flex flex-wrap gap-2">
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-edit" aria-keyshortcuts="E" data-tooltip="Open this Flashcard beside the Review (E)" aria-description="Open this Flashcard beside the Review (E)" onclick={edit}>Edit</button>
                    {#if !card.preview}
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-skip" data-tooltip="Show again in an hour" aria-description="Show this Flashcard again in an hour, with no answer" onclick={() => void skip()}>Skip</button>
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-suspend" data-tooltip="Hide until you resume it" aria-description="Stop showing this Flashcard until you resume it from the side bar. Undo takes it back." onclick={() => void suspend()}>Suspend</button>
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-reset" data-tooltip="Start as a new Flashcard" aria-description="Start this Flashcard's schedule again, as a new Flashcard. Undo takes it back." onclick={() => void reset()}>Reset</button>
                    {/if}
                </div>
                <p class="keys m-0 text-sm text-(--gk-text-muted)">{card.preview ? "Space shows the answer, then goes on, and E edits." : "Space shows the answer, 1 to 4 answers, U undoes and E edits."}</p>
            </div>
        </article>
    {:else if session}
        {@const counts = model.counts(scope())}
        {@const chosen = scope()}
        {@const limited = limitWords(counts.limited)}
        <div class="flex flex-col items-start gap-3 px-4 pt-4 sm:px-6" data-testid="flashcards-done">
            <!-- Said to a screen reader as the Review ends. Nothing here takes the keyboard by itself, so
                 Space pressed once too often never starts a Review Ahead and answers it. -->
            <div class="flex flex-col gap-1" role="status">
                {#if chosen.kind === "chosen"}
                    {#if session.lost}
                        <p class="m-0 text-sm" data-testid="flashcards-chosen-lost">That Flashcard was not found. Its bullet may have been edited or removed.</p>
                    {:else}
                        <p class="m-0 text-sm" data-testid="flashcards-chosen-done">{chosen.ids.length === 1 ? "Done with this Flashcard." : `Done with these ${chosen.ids.length} Flashcards.`}</p>
                    {/if}
                {:else}
                    {#if session.previewed}
                        <p class="m-0 text-sm" data-testid="flashcards-previewed">Preview finished. {session.previewed.shown === 1 ? "1 Flashcard was shown" : `${session.previewed.shown} Flashcards were shown`}, and nothing was saved.</p>
                    {/if}
                    <p class="m-0 text-sm" data-testid="flashcards-next">{doneWords(counts, model.upcoming(chosen), session.ahead, Date.now())}</p>
                    {#if limited}
                        <p class="m-0 text-sm text-(--gk-text-muted)" data-testid="flashcards-limited">{limited}</p>
                    {/if}
                {/if}
            </div>
            {#if chosen.kind !== "chosen" && (session.early > 0 || session.ahead || session.previewable > 0)}
                <!-- What can come next, the nearest first: the steps that come back today, then the next day's Flashcards. -->
                <div class="flex flex-wrap gap-2">
                    {#if session.early > 0}
                        <button type="button" class="gk-button" data-testid="flashcards-review-early" onclick={() => session.reviewEarly()}>{earlyButtonWords(session.early)}</button>
                    {:else if session.ahead}
                        <button type="button" class="gk-button" data-testid="flashcards-review-ahead" onclick={() => session.reviewAhead()}>{aheadButtonWords(session.ahead, Date.now(), false)}</button>
                    {/if}
                    {#if session.previewable > 0}
                        <button type="button" class="gk-button" data-testid="flashcards-preview-all" data-tooltip="Nothing is saved" aria-description="Every Flashcard here that is not suspended, due or not. Nothing is saved." onclick={() => session.previewAll()}>Preview all {session.previewable}</button>
                    {/if}
                </div>
            {/if}
            {#if unfinished.length > 0}
                <!-- Never reviewed, so a Review that ends says where they are. -->
                <div class="flex flex-col gap-1" data-testid="flashcards-done-unfinished">
                    <p class="m-0 text-sm text-(--gk-text-muted)">{unfinished.length === 1 ? "1 Flashcard here is" : `${unfinished.length} Flashcards here are`} not reviewed, with no answer and nothing highlighted. Add an answer under one, or highlight the words to hide:</p>
                    <ul class="m-0 flex list-none flex-col p-0">
                        {#each unfinished.slice(0, 5) as row (row.id)}
                            <li><button type="button" class="gk-link py-1 text-left text-sm pointer-coarse:min-h-11" onclick={() => openAt(row.document, row.line, panelId)}>{row.words || "(no words)"}</button></li>
                        {/each}
                    </ul>
                    {#if unfinished.length > 5}
                        <p class="m-0 text-sm text-(--gk-text-muted)">The side bar lists the other {unfinished.length - 5} under To finish.</p>
                    {/if}
                </div>
            {/if}
            {#if session.failure}
                <p class="m-0 text-sm text-(--gk-text-danger)" role="alert">{session.failure}</p>
            {/if}
        </div>
    {/if}
</div>

<style>
    /* On a phone the answers sit at the foot of the tab, under the thumb, over what scrolls. */
    @media (max-width: 639.98px) {
        .actions {
            position: sticky;
            bottom: 0;
            padding-bottom: 0.75rem;
            background: var(--gk-surface-0);
            border-top: 1px solid var(--gk-border-soft);
        }
        .keys {
            display: none;
        }
    }
    .review:focus {
        outline: none;
    }
    /* A Preview or a Review Ahead says so above its Question, on the quiet surface a notice sits on. */
    .mode {
        background: var(--gk-surface-2);
    }
    /* Wait before saying anything, so a quick look never flashes a message. */
    .loading {
        animation: review-appear 160ms ease-out 400ms both;
    }
    @keyframes review-appear {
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
    }
</style>
