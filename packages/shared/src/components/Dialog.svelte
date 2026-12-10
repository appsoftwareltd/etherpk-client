<script lang="ts">
    /**
     * The one modal dialog shell for every app.
     *
     * It replaces five near-identical implementations (the client sync Modal, a ConfirmDialog
     * copied into all three apps, the asset upload modal, and four inline dialogs on the admin
     * users page). They differed in Escape handling, busy handling, backdrop semantics and
     * header markup, so every accessibility fix had to be written five times and two of them
     * had Escape wired to an element that could never receive it.
     *
     * It owns the rule 8 dialog contract: focus enters on open and returns to the trigger on
     * close, Tab stays inside, Escape dismisses, Enter in a field runs the primary action, and
     * a busy dialog refuses dismissal and says why.
     */
    import { untrack, type Snippet } from "svelte";
    import { dialogLayer, dialogStack, type OpenDialog } from "../ui/dialog-stack";
    import { dialogFocus } from "../ui/index.svelte";

    let {
        open,
        title,
        size = "md",
        placement = "centre",
        closeOnBackdrop = true,
        busy = false,
        busyReason = "Finishing this first…",
        testId,
        onclose,
        onsubmit,
        body,
        footer,
        tools,
        icon,
        fillPhone = false,
        closeOnBack = true,
    }: {
        /**
         * Visibility is owned by the caller. Deliberately not `$bindable`: half the original
         * call sites passed a literal `true` and let `onclose` do the real work, which made
         * the shell's own assignment an ownership violation. One direction only.
         */
        open: boolean;
        title: string;
        /**
         * How wide the panel may grow on a screen that has the room. `md` (28rem) suits a
         * prompt or a short form; `lg` (42rem) is for a dialog with a tab strip or several
         * sections, which at the narrower width wrapped its tabs and stacked its rows; `xl`
         * (56rem) is for one whose tabs hold tables, commands to copy and paragraphs of help,
         * which at 42rem read cramped on a desktop. Below the panel's own maximum all three are
         * the full width of the viewport, so a phone sees no difference. `screen` (90% of the
         * viewport's width) is for a dialog that shows one thing as large as it will go: an image
         * in the Task Editor's lightbox.
         */
        size?: "md" | "lg" | "xl" | "screen";
        /**
         * Where the panel sits in the viewport. `centre` suits a prompt: its height is fixed,
         * so centring it is stable. `top` is for any dialog whose height changes while it is
         * open - a tab strip, an expanding section - because a centred panel re-centres on
         * every change and its header jumps under the pointer (Settings: General is tall,
         * Maintenance short). Top-anchored panels sit 8vh down on a desktop, proportional on
         * a tall monitor and not cramped on a laptop, and 1rem down on a phone, where the
         * panel nearly fills the viewport anyway. Both big surfaces (Settings, Keyboard
         * shortcuts) use it, so they sit in the same place.
         */
        placement?: "centre" | "top";
        closeOnBackdrop?: boolean;
        /**
         * An asynchronous action this dialog started is still running. The dialog then refuses
         * every dismissal - backdrop, Escape and the close button alike - because closing
         * discards the only place its result would be reported, and it disables every control
         * inside itself, because a form that still accepts edits invites the user to change
         * what has already been submitted.
         */
        busy?: boolean;
        /** Why dismissal is refused. Shown in place of the close button, never on hover alone. */
        busyReason?: string;
        /** Optional `data-testid` on the dialog element. */
        testId?: string;
        onclose?: () => void;
        /**
         * The primary action, invoked by Enter in any field as well as by a `type="submit"`
         * button in the footer. Omit for dialogs whose footer is navigation rather than a
         * single primary action.
         *
         * Note: inside this form a `<button>` with no `type` IS a submit button. Every button
         * in a dialog must declare `type="button"` or `type="submit"`; see
         * `apps/client/src/lib/sync/ui/dialog-button-type.test.ts`.
         */
        onsubmit?: () => void;
        body: Snippet;
        footer?: Snippet;
        /**
         * Actions that are NOT part of the form - each takes effect the moment it is pressed
         * and needs no Save - rendered below the footer, outside the form, so the primary
         * buttons sit directly under the inputs they commit and these cannot be mistaken for
         * something Save applies (Graph Settings' index rebuild and orphan scan).
         */
        tools?: Snippet;
        /**
         * A picture drawn before the title, for a dialog a button with the same picture opens
         * (Quick notes). Decoration: the title names the dialog, so the snippet's markup is
         * hidden from the accessibility tree here.
         */
        icon?: Snippet;
        /**
         * At phone width the panel fills the screen, with no margin or rounded corners: for a dialog
         * that is a whole editing surface rather than a question (the Task Editor). From the `sm`
         * breakpoint up it is the panel `size` gives. Its foot keeps clear of the bar the Client
         * draws over a dialog for an editor in it (`--gk-dialog-bar-inset`, set while that bar shows).
         */
        fillPhone?: boolean;
        /**
         * Whether the browser's Back dismisses it, as Escape does, in an app that listens for Back
         * on the dialog stack (the Client). Off for a dialog that is a place in the history with
         * an entry of its own (Settings), whose own entry takes Back.
         */
        closeOnBack?: boolean;
    } = $props();

    const dismissible = $derived(closeOnBackdrop && !busy);
    const sizeClass = $derived({ md: "max-w-md", lg: "max-w-2xl", xl: "max-w-4xl", screen: "max-w-[90vw]" }[size]);
    const uid = $props.id();
    const titleId = `${uid}-title`;
    const busyId = `${uid}-busy`;

    function close() {
        onclose?.();
    }

    /**
     * This dialog's place among the dialogs open (`../ui/dialog-stack.ts`): the one opened last takes
     * Escape and is drawn over the others, wherever each is mounted. Taken in a pre-effect, so the
     * depth is known before the layers first render and the panel never flashes under the dialog it
     * opened over.
     */
    let place = $state.raw<OpenDialog | null>(null);
    $effect.pre(() => {
        if (!open) return;
        // Back dismisses it as Escape does: not while it is busy, nor a dialog that must be answered.
        const opened = dialogStack.open(untrack(() => closeOnBack) ? { dismiss: () => dismissible && close() } : {});
        place = opened;
        return () => {
            opened.close();
            place = null;
        };
    });
    const depth = $derived(place?.depth ?? 0);

    // An Escape something inside the dialog already took (an editor's completion list closing, a
    // field clearing) is not a dismissal, and only the dialog on top is dismissed. The one on top
    // takes the key, busy or not: closing it takes it off the stack before the dialog below hears
    // the same key (Svelte flushes between two listeners of one event), which would then be on top
    // and close as well.
    function onKeydown(e: KeyboardEvent) {
        if (e.key !== "Escape" || e.defaultPrevented || !place?.isTop()) return;
        e.preventDefault();
        if (dismissible) close();
    }

    // A `click` fires on the common ancestor of mousedown and mouseup. The backdrop is a
    // sibling of the panel with no children, so a click lands on it only when the press both
    // started and ended there: dragging a text selection out of a field and releasing over
    // the backdrop does not close the dialog.
    function onBackdropClick() {
        if (dismissible) close();
    }

    // A press on the backdrop, or on the page's root past everything drawn, would move the keyboard
    // to the page under the dialog, which the dialog keeps out of reach: a press that is not a click
    // (a drag that ends on the panel or off the window) then leaves the dialog open with the keyboard
    // nowhere in it. Such a press keeps focus where it is. Only the dialog on top takes it.
    function onDocumentPress(event: MouseEvent) {
        if (!place?.isTop()) return;
        const target = event.target;
        const backdrop = target instanceof HTMLElement && target.hasAttribute("data-dialog-backdrop");
        if (backdrop || target === document.documentElement || target === document.body) event.preventDefault();
    }
</script>

<svelte:window onkeydown={open ? onKeydown : undefined} />
<svelte:document onmousedowncapture={open ? onDocumentPress : undefined} />

{#if open}
    <!--
        The backdrop is a pointer convenience, not a control: it used to carry `role="button"`
        with `tabindex="-1"`, which announced a close button that no keyboard user could ever
        reach. Escape and the header button are the real dismissals, so this contributes
        nothing to the accessibility tree.

        Backdrop and panel are two layers rather than one, so that an app's toasts can sit
        between them: above the backdrop, where they stay readable and clickable while a
        dialog is open (an export started from Settings reports in a toast with Settings still
        up), and under the panel, so a toast never covers the dialog's own fields or buttons.
        The layers are `--z-backdrop` and `--z-dialog`, with `--z-toast` between them
        (`../ui/layers.css`). A single fixed wrapper would be one stacking context, which
        nothing outside it can slot into. A dialog opened over another steps both layers up by
        its depth (`dialogLayer`), so its backdrop covers the dialog below and its panel is on
        top; toasts stay in their slot under the first panel.
    -->
    <div
        class="fixed inset-0 bg-neutral-950/25 dark:bg-black/50"
        style:z-index={dialogLayer("backdrop", depth)}
        aria-hidden="true"
        data-dialog-backdrop
        data-dialog-depth={depth}
        onclick={onBackdropClick}
    ></div>

    <!--
        `--dialog-top` is the panel's distance from the top of the viewport, and the panel's
        max height is the viewport less that offset and the 1rem bottom margin - the two must
        agree, or a top-anchored panel overflows a short window and its footer goes out of reach
        (the bug the max-height comment below records). Centred panels keep 1rem all round.

        The layer covers the viewport only to place the panel, so it lets the pointer through
        to the backdrop and anything above it; the panel takes the pointer back.
    -->
    <div
        class="pointer-events-none fixed inset-0 flex justify-center {fillPhone ? 'max-sm:p-0 sm:px-4 sm:pb-4' : 'px-4 pb-4'} {placement === 'top' ? 'items-start pt-[var(--dialog-top)]' : 'items-center pt-4'}"
        style:--dialog-top={placement === "top" ? "max(1rem, 8vh)" : "1rem"}
        style:z-index={dialogLayer("panel", depth)}
    >
        <div
            class="pointer-events-auto relative flex max-h-[calc(100dvh-var(--dialog-top)-1rem)] w-full flex-col rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[var(--gk-surface-0)] shadow-xl {sizeClass} {fillPhone ? 'max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:rounded-none max-sm:border-0 max-sm:pb-[var(--gk-dialog-bar-inset,0px)]' : ''}"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={busy ? busyId : undefined}
            tabindex="-1"
            data-testid={testId}
            {@attach dialogFocus}
        >
            <!--
                The panel is capped at the viewport and everything under the header scrolls as
                one, so a dialog that outgrows a short window (Graph Settings on a 720px-tall
                viewport, once its Storage section gained a third tool) keeps its buttons in
                reach. Before this the whole panel grew and the footer's buttons sat below the
                fold, where a click cannot land. The footer is not pinned: it follows the
                inputs it commits, with any `tools` after it.
            -->
            <div class="flex shrink-0 items-center justify-between gap-3 px-5 py-4 border-b border-neutral-100 dark:border-neutral-800">
                <h2 id={titleId} class="flex min-w-0 items-center gap-2 text-base font-semibold text-neutral-950 dark:text-neutral-100">
                    {#if icon}
                        <span class="inline-flex shrink-0 text-neutral-500 dark:text-neutral-400" aria-hidden="true" data-dialog-icon>{@render icon()}</span>
                    {/if}
                    {title}
                </h2>
                {#if dismissible}
                    <button
                        type="button"
                        onclick={close}
                        aria-label="Close"
                        title="Close"
                        data-dialog-dismiss
                        data-testid="modal-close"
                        class="gk-icon-button pointer-coarse:-my-1.5"
                    >
                        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
                            <path d="M6 18 18 6M6 6l12 12" stroke-linecap="round" stroke-linejoin="round" />
                        </svg>
                    </button>
                {:else if busy}
                    <!--
                        Rule 7: the close affordance disappearing with no explanation reads as a
                        broken dialog. Say why it is gone, in persistent text rather than a
                        tooltip on a control that is not there to hover.
                    -->
                    <span id={busyId} data-testid="modal-busy-reason" class="shrink-0 text-sm text-neutral-500 dark:text-neutral-400">
                        {busyReason}
                    </span>
                {/if}
            </div>

            <!--
                A real form so Enter in any field runs the primary action. Every dialog here
                used bare inputs, so Enter did nothing in all but one of them; the fix belongs
                once in the shell rather than as a keydown handler per input.
            -->
            <div class="min-h-0 overflow-y-auto">
                <form
                    onsubmit={(e) => {
                        e.preventDefault();
                        if (!busy) onsubmit?.();
                    }}
                >
                    <!-- `display: contents` keeps the layout identical; the fieldset exists only so
                         a busy dialog disables everything inside it without each dialog remembering. -->
                    <fieldset class="contents" disabled={busy} aria-busy={busy}>
                        <div class="px-5 py-4 space-y-4">
                            {@render body()}
                        </div>

                        {#if footer}
                            <div class="flex flex-wrap justify-end gap-2 border-t border-neutral-100 dark:border-neutral-800 px-5 py-3 pointer-coarse:[&_button]:min-h-11">
                                {@render footer()}
                            </div>
                        {/if}
                    </fieldset>
                </form>

                {#if tools}
                    <div class="border-t border-neutral-100 dark:border-neutral-800 px-5 py-4 space-y-4" data-testid="modal-tools">
                        {@render tools()}
                    </div>
                {/if}
            </div>
        </div>
    </div>
{/if}
