<script lang="ts">
    /**
     * "Waiting to be added": the person's [[Held Quick Note]]s (ADR 0230), the notes that have not
     * reached the journal yet. Each shows its words, the day whose entry it goes into and its
     * concept, so a person who does not see a note on one device finds it on the device that added
     * it. Nothing is drawn while nothing waits.
     *
     * A note's files are named rather than drawn: on the Quick Note page the graph is not open, so
     * there is nothing to draw a picture from. Delete is offered where the owner can remove a note
     * (the workspace), and nowhere else.
     *
     * Only the device that added a note moves it (ADR 0230). A note another device added says so,
     * and the workspace offers "Add from this device" on it: the device that added it may be gone for
     * good (its storage cleared, a private window closed), and then nothing else would add it.
     */
    import { quickNoteParts, quickNoteTask } from "../quick-note-files";
    import { formatISODate } from "../calendar/month-grid-core";
    import type { QuickNote } from "../quick-notes";

    let {
        notes,
        testid,
        ondelete,
        deleting = new Set<string>(),
        device,
        onaddhere,
    }: {
        /** The held notes, newest first. */
        notes: readonly QuickNote[];
        testid: string;
        ondelete?: (note: QuickNote) => void;
        /** Ids whose delete, or add from this device, is in flight. */
        deleting?: ReadonlySet<string>;
        /** This device's id: a note naming another device was added there. */
        device?: string;
        /** Add a note another device added, from this one. */
        onaddhere?: (note: QuickNote) => void;
    } = $props();

    /** Whether another device added `note`, and only that device moves it unless asked here. */
    const fromElsewhere = (note: QuickNote) => device !== undefined && note.device !== undefined && note.device !== device;

    const headingId = $derived(`${testid}-heading`);
    /** The local day a note was written: the entry it goes into, as `localDayOf` names it. */
    const dayOf = (createdAt: number) => formatISODate(new Date(createdAt));
</script>

{#if notes.length > 0}
    <section class="flex flex-col gap-2" aria-labelledby={headingId} data-testid={testid}>
        <div>
            <h3 id={headingId} class="m-0 text-sm font-semibold text-(--gk-text-strong)">Waiting to be added</h3>
            <p class="gk-hint m-0">
                Kept on the device that added each note. EtherPK adds each note to the journal of its day when the graph can be reached.
            </p>
        </div>
        <ul class="m-0 flex list-none flex-col gap-1 p-0">
            {#each notes as note (note.id)}
                {@const task = quickNoteTask(note.text)}
                <li
                    class={[
                        "relative rounded-md border border-(--gk-border-soft) bg-(--gk-surface-1) py-1.5 pl-2",
                        ondelete ? "pr-9 pointer-coarse:pr-12" : "pr-2",
                    ]}
                    data-testid="{testid}-row"
                    data-note-id={note.id}
                >
                    <div class="flex min-w-0 flex-col gap-0.5">
                        {#each quickNoteParts(task ? task.text : note.text) as part, index (index)}
                            {#if part.kind === "text"}
                                <p class="m-0 text-sm whitespace-pre-wrap break-words text-(--gk-text-strong)" data-testid="{testid}-text">
                                    {#if task && index === 0}<span class="text-(--gk-text-muted)">{task.done ? "Done task: " : "Task: "}</span>{/if}{part.text}
                                </p>
                            {:else}
                                <p class="m-0 truncate text-sm text-(--gk-text-default)">{part.kind === "image" ? part.alt || "Picture" : part.name}</p>
                            {/if}
                        {/each}
                    </div>
                    <p class="m-0 mt-1 text-sm text-(--gk-text-muted)" data-testid="{testid}-where">
                        <time datetime={dayOf(note.createdAt)}>{dayOf(note.createdAt)}</time>{#if note.under}, under <span class="font-medium text-(--gk-text-default)">{note.under}</span>{/if}
                    </p>
                    {#if fromElsewhere(note)}
                        <p class="m-0 mt-1 text-sm text-(--gk-text-muted)" data-testid="{testid}-elsewhere">
                            Waiting for the device that added this note.
                        </p>
                        {#if onaddhere}
                            <button
                                type="button"
                                class="gk-button gk-button--small mt-1.5"
                                data-testid="{testid}-add-here"
                                disabled={deleting.has(note.id)}
                                onclick={() => onaddhere(note)}
                            >
                                Add from this device
                            </button>
                        {/if}
                    {/if}
                    {#if ondelete}
                        <!-- In the row's top right corner, after the words, so a screen reader hears the
                             note before its delete. Always drawn: a touch screen has no hover. -->
                        <button
                            type="button"
                            data-testid="{testid}-delete"
                            onclick={() => ondelete(note)}
                            disabled={deleting.has(note.id)}
                            aria-label="Delete note"
                            data-tooltip="Delete note"
                            class="gk-icon-button absolute top-1 right-1 pointer-coarse:top-0 pointer-coarse:right-0"
                        >
                            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M6 6l12 12M6 18L18 6" />
                            </svg>
                        </button>
                    {/if}
                </li>
            {/each}
        </ul>
    </section>
{/if}
