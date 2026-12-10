<script lang="ts">
    /**
     * The [[Quick Note Dialog]] (CONTEXT.md; ADR 0230): a box to put a thought down without first
     * choosing where it belongs. Add writes it into today's [[Journal Entry]], at the end or under
     * the block linking the concept chosen, and says where it went, with a button that shows it
     * there. Opened by Alt+N and the Activity Bar's Quick note button, over whatever is open.
     *
     * What is in the box is not this component's: `noteInProgress` holds it for the open graph, so a
     * dialog dismissed half-written opens again as it was left (ADR 0200). The note is held on this
     * device first and then delivered (`deliver`, the workspace's drain), so a journal that cannot be
     * reached loses nothing: the note waits, and the list under the box shows it until it goes.
     *
     * The box is `QuickNoteBox`, the one the Quick Note page uses (ADR 0186): it links to a page and
     * takes files. A file is stored as an [[Asset]] when the note is added, and its reference is a
     * line of the note's text.
     */
    import { onDestroy, onMount } from "svelte";
    import Dialog from "@appsoftwareltd/etherpk-shared/dialog";

    import InstallOffer from "#lib/install/InstallOffer.svelte";
    import type { NameFilterIndex } from "#lib/extensions/name-filter-box.js";
    import { iconSvg } from "#lib/surface/icons.js";

    import { tryGetActiveAssetStore } from "../active-asset-store";
    import { getActiveGraphIndex } from "../backlinks";
    import { subscribeFavourites } from "../favourites";
    import { addedWords, noteInProgress, type QuickNoteDelivery } from "../note-in-progress";
    import type { PlacedQuickNote } from "../quick-note-place";
    import { fileUnderChoices } from "../quick-note-filing";
    import { MAX_QUICK_NOTE_LENGTH, type QuickNote, subscribeQuickNotes } from "../quick-notes";
    import { defaultMaxImageDisplaySize } from "./asset-upload";
    import QuickNoteBox from "./QuickNoteBox.svelte";
    import QuickNoteConcept from "./QuickNoteConcept.svelte";
    import QuickNotePending from "./QuickNotePending.svelte";

    let {
        open,
        onclose,
        device,
        deliver,
        addFromHere,
        discard,
        shared = false,
        focusBox = true,
        onopenjournal,
    }: {
        open: boolean;
        onclose: () => void;
        /** This device's id, which a held note carries. */
        device: string;
        /** Write a held note into the journal, or say why it stays held. */
        deliver: (note: QuickNote) => Promise<QuickNoteDelivery>;
        /** Write a note another device added into the journal from this one: the person asked. */
        addFromHere: (note: QuickNote) => Promise<QuickNoteDelivery>;
        /** Delete a held note, unless a drain wrote it into the journal first. */
        discard: (note: QuickNote) => Promise<"deleted" | "added">;
        /** The graph has other members, who can read its journal. */
        shared?: boolean;
        /**
         * Whether opening puts the caret in the box. False when a [[Share Target]] share opened the
         * dialog: the caret would raise a phone's keyboard over where the note went.
         */
        focusBox?: boolean;
        /** Show a note where it went, in its journal entry. */
        onopenjournal: (placed: PlacedQuickNote) => void;
    } = $props();

    /** The note being written, kept for the graph rather than for this component. */
    const writing = noteInProgress;

    let held = $state.raw<QuickNote[]>([]);
    let box = $state<QuickNoteBox | undefined>();
    let favourites = $state.raw<string[]>([]);
    /** Ids whose delete is in flight, so a row cannot be deleted twice while its write lands. */
    let deleting = $state.raw<ReadonlySet<string>>(new Set());

    /** A graph with no store for files (the dev harness) takes none. */
    const takesFiles = $derived(open && tryGetActiveAssetStore() !== null);
    /**
     * `maxlength` cuts a long paste without a word, so the count appears as the box nears the cap:
     * "10,000 / 10,000" is what a cut paste reads, and nothing nags a short note.
     */
    const nearCap = $derived(writing.text.length >= MAX_QUICK_NOTE_LENGTH * 0.9);
    const outcome = $derived(writing.outcome);

    /** The open graph's names, which the Concept field and the box's `[[` offer. */
    const graphNames: NameFilterIndex = {
        allConcepts: () => getActiveGraphIndex()?.allConcepts() ?? [],
        onUpdated: (listener) => getActiveGraphIndex()?.onUpdated(listener) ?? (() => {}),
    };

    function clear() {
        writing.clear();
        box?.focus();
    }

    async function add() {
        if (!writing.canAdd) return;
        const added = writing.add({ assets: tryGetActiveAssetStore, imageSize: defaultMaxImageDisplaySize }, { device, deliver });
        // Back to the box, which is empty already: the next thought need not wait for the write.
        box?.focus();
        await added;
    }

    /** Enter and Ctrl+Enter add, Shift+Enter breaks a line: the outliner's own convention. */
    function onKey(event: KeyboardEvent): boolean {
        if (event.key !== "Enter" || event.shiftKey) return false;
        void add();
        return true;
    }

    /** Mark `note`'s row busy while `work` runs, so its buttons cannot be pressed twice. */
    async function busy(note: QuickNote, work: () => Promise<void>) {
        if (deleting.has(note.id)) return;
        deleting = new Set([...deleting, note.id]);
        try {
            await work();
        } finally {
            const next = new Set(deleting);
            next.delete(note.id);
            deleting = next;
        }
        box?.focus();
    }

    function remove(note: QuickNote) {
        return busy(note, async () => {
            try {
                const outcome = await discard(note);
                writing.announcement = outcome === "deleted" ? "Note deleted" : "The note was added to the journal before it could be deleted";
            } catch (err) {
                writing.announcement = `Could not delete the note: ${(err as Error).message}`;
            }
        });
    }

    function addHere(note: QuickNote) {
        return busy(note, async () => {
            const delivery = await addFromHere(note).catch((err: unknown): QuickNoteDelivery => ({ kind: "held", why: (err as Error).message }));
            if (delivery.kind === "added") writing.showDelivery(delivery);
            else writing.error = "The journal could not be reached, so the note is still waiting. Try again when this device is online.";
        });
    }

    function openInJournal(placed: PlacedQuickNote) {
        onopenjournal(placed);
    }

    const unsubscribers: (() => void)[] = [];
    onMount(() => {
        unsubscribers.push(subscribeQuickNotes((next) => (held = next)));
        unsubscribers.push(subscribeFavourites((list) => (favourites = fileUnderChoices(list))));
    });
    onDestroy(() => {
        for (const off of unsubscribers) off();
    });
</script>

<Dialog {open} title="Quick note" size="lg" placement="top" testId="quick-note-dialog" {onclose}>
    {#snippet icon()}
        <!-- Markup from the Client's icon table, never user or document content. -->
        <!-- eslint-disable-next-line svelte/no-at-html-tags -->
        {@html iconSvg("quick-notes", { size: 18 })}
    {/snippet}
    {#snippet body()}
        <!-- Where the keyboard lands when a share opened the dialog (`focusBox`): on the dialog, not in the box. -->
        <div
            class="flex flex-col gap-4 break-words outline-none"
            data-testid="quick-notes"
            tabindex={focusBox ? undefined : -1}
            data-autofocus={focusBox ? undefined : ""}
        >
            <span class="sr-only" aria-live="polite" data-testid="quick-notes-announcement">{writing.announcement}</span>

            {#if shared}
                <p class="gk-hint m-0" data-testid="quick-notes-shared">Notes go in today's journal, which every member of this graph can read.</p>
            {/if}

            <div class="flex flex-col gap-2">
                <QuickNoteBox
                    bind:this={box}
                    bind:value={() => writing.text, (text) => (writing.text = text)}
                    testid="quick-notes-input"
                    label="New quick note"
                    placeholder="Create a quick note…"
                    describedBy="quick-notes-hint"
                    maxlength={MAX_QUICK_NOTE_LENGTH}
                    concepts={() => getActiveGraphIndex()?.allConcepts() ?? []}
                    files={writing.files.shown}
                    onaddfiles={takesFiles ? (files) => writing.files.add(files) : undefined}
                    onremovefile={(id) => writing.files.remove(id)}
                    onkey={onKey}
                >
                    <!-- In the box's own button row, at its right end. -->
                    {#snippet tools()}
                        <label class="flex w-fit cursor-pointer items-center gap-2 [-webkit-tap-highlight-color:transparent] pointer-coarse:min-h-11">
                            <input type="checkbox" bind:checked={() => writing.asTask, (asTask) => (writing.asTask = asTask)} data-testid="quick-notes-task" class="gk-checkbox" />
                            <span class="text-sm text-(--gk-text-default)">Add as task</span>
                        </label>
                    {/snippet}
                </QuickNoteBox>
                <span id="quick-notes-hint" class="sr-only">Enter adds the note, Shift+Enter starts a new line.</span>
                {#if nearCap}
                    <p class="gk-hint m-0" data-testid="quick-notes-length" role="status">
                        {writing.text.length.toLocaleString()} / {MAX_QUICK_NOTE_LENGTH.toLocaleString()} characters
                    </p>
                {/if}
            </div>

            <QuickNoteConcept
                bind:value={() => writing.under, (under) => (writing.under = under)}
                index={graphNames}
                {favourites}
                testid="quick-notes-concept"
                hint="The note goes in today's journal, under a block linking this concept."
            />

            {#if writing.storing > 0}
                <p class="gk-hint m-0" role="status" data-testid="quick-notes-storing">Storing files…</p>
            {/if}
            {#if writing.error}
                <p class="gk-error m-0" role="alert" data-testid="quick-notes-add-error">{writing.error}</p>
            {/if}

            <div class="flex flex-wrap items-center justify-between gap-2">
                <button type="button" data-testid="quick-notes-clear" onclick={clear} disabled={writing.isEmpty} class="gk-button gk-button--quiet">
                    Clear
                </button>
                <button type="button" data-testid="quick-notes-add" onclick={add} disabled={!writing.canAdd} class="gk-button gk-button--primary">
                    <!-- heroicons/outline plus. -->
                    <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                    </svg>
                    Add
                </button>
            </div>

            <!-- Where the last note went. In place, under the buttons, with space kept so nothing jumps. -->
            {#if outcome}
                <div
                    class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-(--gk-border-soft) px-3 py-2"
                    data-testid="quick-notes-outcome"
                    data-state={outcome.kind}
                >
                    {#if outcome.kind === "added"}
                        <p class="m-0 text-sm text-(--gk-text-strong)" data-testid="quick-notes-outcome-text">
                            {addedWords(outcome.placed)}
                        </p>
                        <button type="button" class="gk-button gk-button--small" data-testid="quick-notes-open-journal" onclick={() => openInJournal(outcome.placed)}>
                            Open in journal
                        </button>
                    {:else}
                        <p class="m-0 text-sm text-(--gk-text-strong)" data-testid="quick-notes-outcome-text">
                            Kept on this device. The note goes into the journal when the graph can be reached.
                        </p>
                    {/if}
                </div>
            {/if}

            <QuickNotePending notes={held} testid="quick-notes-pending" ondelete={remove} {deleting} {device} onaddhere={addHere} />

            <!-- Sharing from other apps lands here, and needs the installed app (Android and ChromeOS). -->
            <InstallOffer moment="quick-notes" text="Install EtherPK to share text, links and files from other apps into your journal." />
        </div>
    {/snippet}
</Dialog>
