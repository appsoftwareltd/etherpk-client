<script lang="ts">
    /**
     * The Review tab: one Flashcard at a time from the scope chosen in the side bar. The Question
     * first, with the bullets above it as context; Show answer (Space) draws the Answer, then
     * Again, Hard, Good and Easy (1 to 4), each with the interval it would give. Undo (U) takes back
     * every Review of the session in turn, Edit (E) opens the Flashcard Editor on it (ADR 0224), a
     * dialog over the tab, which leaves the Review as it was: the answer shown stays shown, and Undo
     * keeps what it had. Each edit is saved as it is typed, and the scan after it draws the
     * Flashcard again with its new words. Show in document (O) opens the Flashcard's page at its
     * line, as the Flashcard Editor's Open in document does, and leaves the Review as it was. Skip,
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
     * A Flashcard of a chosen bullet answered Again stays in its Review: the tab says when it comes
     * back and offers it now (Review it now), and shows it again by itself when its step comes.
     *
     * When nothing is left for now, the tab says why and offers what can come next: the steps that
     * come back later today, then the next day's Flashcards (Review Ahead, whose answers are saved),
     * and a Preview of every Flashcard (Preview all, which saves nothing); then, last, the Review of
     * what waits elsewhere, or Close when nothing waits anywhere (`end-offers.ts`). Suspend takes the
     * Flashcard out of sight, so the tab says so, with Undo beside the words, until the next action.
     * A suspended Flashcard's Preview offers Resume. When the Review History is deleted in another
     * tab or on another device, the open Review ends: the tab says so and offers a new Review or
     * Close, and shows nothing until the person chooses. A Flashcard reviewed ahead
     * or previewed says which it is above its Question, for as long as it is on screen. The side
     * bar's buttons ask this tab's own Review for the same, so its Undo is kept.
     */
    import type { ExtensionQuotes, QuotedBlock, ViewMountProps } from "@appsoftwareltd/etherpk-extension-api";

    import { untrack } from "svelte";

    import type { FlashcardsModel, ReviewCard, ReviewSession } from "../model/model";
    import { scopeTitle, type ReviewAsk, type ReviewScope } from "../model/scope";
    import type { Rating } from "../scheduler/fsrs";
    import { endOffers } from "./end-offers";
    import type { ReviewKeeper } from "./kept-review";
    import { chosenDoneWords, DELETED_ELSEWHERE_WORDS, doneWords, dueWords, limitWords, suspendedWords, UNDONE_GONE_WORDS, untilWords } from "./words";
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
        editFlashcard,
        showFlashcard,
        keeper,
        startReview,
        closeReview,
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
        /** The Flashcard Editor on the Flashcard at `line` of `document`; a paragraph's opens its document. */
        /** The Flashcard Editor on the Flashcard `ids` name, found again in its page as it is now (the line is the last scan's); a paragraph's opens its document. */
        editFlashcard: (place: { document: string; line: number; bullet: boolean; ids: readonly string[] }) => void;
        /** Open `document` at the Flashcard's body `line`, as a link click opens it: its tab where it is open, else a tab in the Pane in front. */
        showFlashcard: (place: { document: string; line: number; ids: readonly string[] }) => void;
        /** The Review kept while the tab is out of sight on a phone. */
        keeper: ReviewKeeper<ReviewSession>;
        /** Start the Review of another scope: the end screen's next step. */
        startReview: (scope: ReviewScope) => void;
        /** Close this tab: the end screen's step when nothing waits anywhere. */
        closeReview: () => void;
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
     * so a Review's Undo survives every answer. The extension keeps it (`kept-review.ts`), so on a
     * phone, which unmounts the tab while another View is shown, the tab comes back to the same
     * Review: its Flashcard, its answer and its Undo.
     */
    const ready = $derived(model.status === "ready");
    // A deleted Review History ends the Review: its Undo would reach records that are gone. Read
    // through a derived of its own, which changes only with the number, as `ready` does.
    const generation = $derived(model.generation);
    const session = $derived.by<ReviewSession | null>(() => {
        const chosen = scope();
        const key = `${generation}:${JSON.stringify(chosen)}`;
        return ready ? untrack(() => keeper.open(key, () => reactive(model.session(chosen), model))) : null;
    });
    $effect(() => {
        const open = session;
        return () => {
            if (open) keeper.release(open);
        };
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
    // A tab mounted again (a phone, back from the page) shows the answer it showed when it went.
    let revealedFor = $state.raw<{ session: ReviewSession | null; id: string } | null>(
        untrack(() => {
            const id = session ? keeper.revealed(session) : null;
            return id === null ? null : { session, id };
        }),
    );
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
        if (session) keeper.setRevealed(session, current.id);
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
                if (session) keeper.setRevealed(session, null);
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
        if (current) editFlashcard({ document: current.document, line: current.line, bullet: current.bullet, ids: [current.id] });
    }

    /**
     * Where Show in document goes: the Flashcard on screen, or on the end screens of a chosen bullet's
     * Review, which show no Flashcard, the bullet its scope names, where the last scan found it. A
     * Review of the whole graph or a concept has no one block to show when it ends, and a bullet no
     * longer in the text has none either: then there is no Show in document.
     */
    const showPlace = $derived.by<{ document: string; line: number; ids: readonly string[] } | null>(() => {
        if (current) return { document: current.document, line: current.line, ids: [current.id] };
        const chosen = scope();
        const place = session && chosen.kind === "chosen" ? model.placeOf(chosen.ids) : null;
        return place ? { ...place, ids: chosen.kind === "chosen" ? chosen.ids : [] } : null;
    });

    /**
     * Show in document (O): the Flashcard's page at its Question's line, as Open in document opens it.
     * Nothing is answered and the tab stays open behind the page, as it was.
     */
    function showInDocument(): void {
        if (showPlace) showFlashcard(showPlace);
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
        } else if (event.key === "o" || event.key === "O") {
            if (showPlace) {
                event.preventDefault();
                showInDocument();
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

    /** Why a Flashcard is a Preview, under the line that says it is one. A suspended one's banner offers Resume beside it. */
    function previewWords(preview: NonNullable<ReviewCard["preview"]>): string {
        if (preview.kind === "suspended") return "This Flashcard is suspended.";
        if (preview.kind === "all") return "Every Flashcard here that is not suspended, due or not.";
        return `This Flashcard is not due until ${untilWords(preview.due, Date.now())}.`;
    }

    /** The Flashcard being resumed from its Preview's banner, so a second press does nothing, and whether that failed. */
    let resuming = $state<string | null>(null);
    let resumeFailed = $state(false);
    async function resume(id: string): Promise<void> {
        if (resuming !== null) return;
        resuming = id;
        try {
            await model.resume(id);
            resumeFailed = false;
            // The Preview becomes a Review of the same Flashcard: the keyboard goes to Show answer.
            queueMicrotask(() => (showAnswerButton ?? root)?.focus());
        } catch (error) {
            console.error("[flashcards] could not resume a Flashcard", error);
            resumeFailed = true;
        } finally {
            resuming = null;
        }
    }

    /** The Flashcards to finish in the scope, which a Review never shows: listed where it ends. */
    const unfinished = $derived(session && !current ? model.unfinished(scope()) : []);
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<!-- The tab's own element takes the keyboard (tabindex -1, never in the Tab order) so its keys work
     between Flashcards; every action is also a button. -->
<div class="review flex h-full flex-col overflow-auto" data-testid="flashcards-review-tab" data-scope-kind={scope().kind} tabindex="-1" bind:this={root} {onkeydown} role="region" aria-label="Flashcard Review">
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

    {#if session?.notice === "suspended"}
        <!-- Suspend takes the Flashcard out of sight, so the tab says what it did, with Undo beside the
             words: on a touch screen the button's tooltip is never seen. -->
        <div class="mode mx-4 mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-sm sm:mx-6" role="status" data-testid="flashcards-suspended-notice">
            <span>{suspendedWords(1, true)}</span>
            <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-notice-undo" onclick={() => void undo()}>Undo</button>
        </div>
    {:else if session?.notice === "undone-gone"}
        <!-- An Undo took back a change to a Flashcard no longer in the notes, so another is shown: say why. -->
        <p class="mode mx-4 mt-3 mb-0 rounded-lg px-3 py-2 text-sm sm:mx-6" role="status" data-testid="flashcards-undone-gone-notice">{UNDONE_GONE_WORDS}</p>
    {/if}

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
                <div class="mode m-0 flex flex-col gap-0.5 rounded-lg px-3 py-2 text-sm text-(--gk-text-default)" data-testid="flashcards-preview">
                    <span class="font-semibold text-(--gk-text-strong)">Preview · nothing is saved</span>
                    <span class="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>{previewWords(card.preview)}</span>
                        {#if card.preview.kind === "suspended"}
                            <button type="button" class="gk-button gk-button--small" data-testid="flashcards-preview-resume" onclick={() => void resume(card.id)}>Resume</button>
                        {/if}
                    </span>
                    {#if resumeFailed && card.preview.kind === "suspended"}
                        <span class="text-(--gk-text-danger)" role="alert">That Flashcard could not be resumed. Try again in a moment.</span>
                    {/if}
                </div>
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
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-edit" aria-keyshortcuts="E" data-tooltip="Edit this Flashcard (E)" aria-description="Edit this Flashcard (E)" onclick={edit}>Edit</button>
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-show-in-document" aria-keyshortcuts="O" data-tooltip="Open the page at this Flashcard (O)" aria-description="Open the page at this Flashcard (O)" onclick={showInDocument}>Show in document</button>
                    {#if !card.preview}
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-skip" data-tooltip="Show again in an hour" aria-description="Show this Flashcard again in an hour, with no answer" onclick={() => void skip()}>Skip</button>
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-suspend" data-tooltip="Hide until you resume it" aria-description="Stop showing this Flashcard until you resume it. Undo takes it back." onclick={() => void suspend()}>Suspend</button>
                    <button type="button" class="gk-button gk-button--quiet gk-button--small" data-testid="flashcards-reset" data-tooltip="Start as a new Flashcard" aria-description="Start this Flashcard's schedule again, as a new Flashcard. Undo takes it back." onclick={() => void reset()}>Reset</button>
                    {/if}
                </div>
                <p class="keys m-0 text-sm text-(--gk-text-muted)">{card.preview ? "Space shows the answer, then goes on. E edits and O shows the document." : "Space shows the answer, 1 to 4 answers, U undoes, E edits and O shows the document."}</p>
            </div>
        </article>
    {:else if session?.ended === "deleted-elsewhere"}
        <!-- The Review open here ended when the history was deleted elsewhere: said before anything
             else is shown, so a Flashcard that turned new under the person's eyes is never a surprise. -->
        <div class="flex flex-col items-start gap-3 px-4 pt-4 sm:px-6" data-testid="flashcards-ended">
            <p class="m-0 text-sm" role="status" data-testid="flashcards-ended-words">{DELETED_ELSEWHERE_WORDS}</p>
            <div class="flex flex-wrap gap-2">
                <button type="button" class="gk-button" data-testid="flashcards-start-again" onclick={() => session.startAgain()}>Start a new Review</button>
                <button type="button" class="gk-button" data-testid="flashcards-close" onclick={closeReview}>Close</button>
                {@render showInDocumentAfterOffers()}
            </div>
        </div>
    {:else if session}
        {@const counts = model.counts(scope())}
        {@const chosen = scope()}
        {@const limited = limitWords(counts.limited)}
        {@const offers = endOffers(session, model.nextReview(chosen), Date.now())}
        <div class="flex flex-col items-start gap-3 px-4 pt-4 sm:px-6" data-testid="flashcards-done">
            <!-- Said to a screen reader as the Review ends. Nothing here takes the keyboard by itself, so
                 Space pressed once too often never starts a Review Ahead and answers it. -->
            <div class="flex flex-col gap-1" role="status">
                {#if chosen.kind === "chosen"}
                    {#if session.lost}
                        <p class="m-0 text-sm" data-testid="flashcards-chosen-lost">That Flashcard was not found. Its block may have been edited or removed.</p>
                    {:else}
                        <p class="m-0 text-sm" data-testid="flashcards-chosen-done">{chosenDoneWords(chosen.ids.length, session.early, session.nextAt, Date.now())}</p>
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
            <!-- What can come next, the nearest first: the steps that come back today, then the next day's
                 Flashcards, a Preview of all; last, the Review of what waits elsewhere, or Close. -->
            <div class="flex flex-wrap gap-2" data-testid="flashcards-end-offers">
                {#each offers as offer (offer.kind)}
                    {#if offer.kind === "early"}
                        <button type="button" class="gk-button" data-testid="flashcards-review-early" onclick={() => session.reviewEarly()}>{offer.label}</button>
                    {:else if offer.kind === "ahead"}
                        <button type="button" class="gk-button" data-testid="flashcards-review-ahead" onclick={() => session.reviewAhead()}>{offer.label}</button>
                    {:else if offer.kind === "preview-all"}
                        <button type="button" class="gk-button" data-testid="flashcards-preview-all" data-tooltip="Nothing is saved" aria-description="Every Flashcard here that is not suspended, due or not. Nothing is saved." onclick={() => session.previewAll()}>{offer.label}</button>
                    {:else if offer.kind === "review"}
                        {@const next = offer.scope}
                        <button type="button" class="gk-button" data-testid="flashcards-next-review" onclick={() => startReview(next)}>{offer.label}</button>
                    {:else}
                        <button type="button" class="gk-button" data-testid="flashcards-close" onclick={closeReview}>{offer.label}</button>
                    {/if}
                {/each}
                {@render showInDocumentAfterOffers()}
            </div>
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

<!-- After the end screen's offers, a secondary step: a chosen bullet's Review names its bullet, so its
     end screens open it (2026-12-09). The offers' size, quiet, as the card's own actions are. -->
{#snippet showInDocumentAfterOffers()}
    {#if showPlace}
        <button type="button" class="gk-button gk-button--quiet" data-testid="flashcards-show-in-document" aria-keyshortcuts="O" data-tooltip="Open the page at this block (O)" aria-description="Open the page at this block (O)" onclick={showInDocument}>Show in document</button>
    {/if}
{/snippet}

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
