<script lang="ts">
    /**
     * A window filling the whole EtherPK window, over the sidebars and the tabs, with the browser's
     * own chrome left alone: a heading, a close button, and the caller's content filling the rest.
     * With `dialog` it is a smaller box in the middle of the window, the app dimmed behind it.
     * The shell of the Fence Window (`FenceWindow.svelte`) and of an extension's window
     * (`ExtensionWindow.svelte`, ADR 0147).
     *
     * The keyboard stays inside while it is open, as in a dialog: it is one, over everything else.
     * Content an extension draws sits in shadow roots, so the Tab trap and the focus it gives back
     * follow the focus down into them, which the shared `dialogFocus` does not.
     *
     * It sits on `--z-window`, under every dialog (`etherpk-shared/layers.css`), so a dialog opened
     * from inside a window, such as an extension's prompt, is drawn over it, and toasts show over it.
     */
    import type { Snippet } from "svelte";
    import type { Attachment } from "svelte/attachments";
    import { dialogStack } from "@appsoftwareltd/etherpk-shared/ui";

    import { watchKeyboardInset } from "#lib/layout/keyboard-inset.js";

    const {
        title,
        testId,
        onclose,
        closeOnEscape = false,
        focusClose = false,
        dialog = false,
        closesOnOutsideClick,
        beforeClose,
        endsAboveKeyboard = false,
        children,
    }: {
        title: string;
        /** `data-testid` of the window; its close button is `<testId>-return`. */
        testId: string;
        onclose: () => void;
        /**
         * Escape closes the window. Off for a widget that keeps Escape for itself (a drawing
         * leaves a tool with it), where the way back is the close button.
         */
        closeOnEscape?: boolean;
        /** The close button takes the keyboard as the window opens. */
        focusClose?: boolean;
        /** A smaller box in the middle of the window, not the whole of it. */
        dialog?: boolean;
        /** For a `dialog`: asked on a click outside it, and it closes when this says yes. */
        closesOnOutsideClick?: () => boolean;
        /**
         * Asked when the person closes the window: its close button, Escape, Back, a click outside.
         * False keeps it open. The content's own `close` is not asked.
         */
        beforeClose?: () => boolean;
        /**
         * The window ends above a phone's soft keyboard, so what sits at the bottom of its content stays
         * in sight. Off for a widget whose canvas should not resize each time the keyboard opens.
         */
        endsAboveKeyboard?: boolean;
        /** The content, handed the window's own close: it also gives the keyboard back. */
        children: Snippet<[close: () => void]>;
    } = $props();

    const titleId = $props.id();

    let keyboardInset = $state(0);
    /** How far the browser moved the page up under the keyboard: the window starts that far down, on the screen. */
    let viewportTop = $state(0);
    $effect(() => {
        if (!endsAboveKeyboard) return;
        return watchKeyboardInset((inset, top) => {
            keyboardInset = inset;
            viewportTop = top;
        });
    });

    /**
     * The element that has the keyboard. In a shadow root `document.activeElement` is only the
     * root's host, so the search follows the focus down into each shadow root to the element itself.
     */
    function focusedElement(): HTMLElement | null {
        let active = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        return active instanceof HTMLElement ? active : null;
    }
    /** The element that had the keyboard as the window opened, to give it back on closing. */
    const returnTo = focusedElement();

    function close() {
        onclose();
        returnTo?.focus();
    }

    /** The person asks to close the window: whoever opened it may say not yet. */
    function requestClose() {
        if (beforeClose && !beforeClose()) return;
        close();
    }

    // A Dismissable Overlay: the browser's Back closes it as its close button does, while it is on
    // top (overlay-history.ts). It is mounted only while open, so its place lasts as long as it does.
    $effect(() => {
        const place = dialogStack.open({ dismiss: requestClose });
        return () => place.close();
    });

    const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

    /**
     * What Tab can reach in `root`, in the order Tab reaches it, including what is drawn in a
     * shadow root, which `querySelectorAll` alone does not see.
     */
    function focusables(root: Element | ShadowRoot): HTMLElement[] {
        const found: HTMLElement[] = [];
        for (const candidate of root.querySelectorAll<HTMLElement>("*")) {
            if (candidate.matches(FOCUSABLE) && !candidate.hasAttribute("disabled") && candidate.offsetParent !== null) found.push(candidate);
            if (candidate.shadowRoot) found.push(...focusables(candidate.shadowRoot));
        }
        return found;
    }

    /** Keep Tab inside the window, cycling at its ends, and let Escape close it when asked to. */
    function onkeydown(event: KeyboardEvent) {
        if (closeOnEscape && event.key === "Escape" && !event.defaultPrevented) {
            event.preventDefault();
            requestClose();
            return;
        }
        if (event.key !== "Tab") return;
        const focusable = focusables(event.currentTarget as HTMLElement);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = focusedElement();
        if (event.shiftKey && active === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    }

    const focusOnOpen: Attachment<HTMLButtonElement> = (button) => {
        if (focusClose) button.focus();
    };

    /** A press outside the dialog keeps the keyboard where it is, so Escape still reaches the window. */
    function keepFocus(event: MouseEvent) {
        if (event.target === event.currentTarget) event.preventDefault();
    }

    function onOutsideClick(event: MouseEvent) {
        if (event.target === event.currentTarget && closesOnOutsideClick?.()) requestClose();
    }
</script>

{#snippet shell()}
    <div class={["full-window", dialog && "full-window--dialog", keyboardInset > 0 && "full-window--above-keyboard"]} style:bottom={keyboardInset > 0 ? `${keyboardInset}px` : undefined} style:top={viewportTop > 0 && !dialog ? `${viewportTop}px` : undefined} role="dialog" aria-modal="true" aria-labelledby={titleId} tabindex="-1" {onkeydown} data-testid={testId}>
        <header class="flex shrink-0 items-center justify-between gap-3 border-b border-(--gk-border-soft) px-4 py-2">
            <h2 id={titleId} class="m-0 truncate text-sm font-semibold text-(--gk-text-default)">{title}</h2>
            <button type="button" class="gk-icon-button" onclick={requestClose} aria-label="Close" data-tooltip="Close" data-testid="{testId}-return" {@attach focusOnOpen}><svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true" class="size-5"><path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" /></svg></button>
        </header>
        <div class="full-window__content relative min-h-0 flex-1">
            {@render children(close)}
        </div>
    </div>
{/snippet}

{#if dialog}
    <!-- The keyboard's way out is Escape and the close button: this is only a press on what is behind. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="full-window-backdrop" onmousedown={keepFocus} onclick={onOutsideClick} data-testid="{testId}-backdrop">
        {@render shell()}
    </div>
{:else}
    {@render shell()}
{/if}

<style>
    .full-window {
        position: fixed;
        inset: 0;
        z-index: var(--z-window);
        display: flex;
        flex-direction: column;
        background: var(--gk-surface-0);
        animation: full-window-in 150ms ease-out both;
    }
    /* A phone on its side has little left over the keyboard: the content keeps a usable height and the window scrolls. */
    .full-window--above-keyboard {
        overflow-y: auto;
    }
    .full-window--above-keyboard .full-window__content {
        min-height: 16rem;
    }
    .full-window-backdrop {
        position: fixed;
        inset: 0;
        z-index: var(--z-window);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
        background: rgb(0 0 0 / 0.4);
    }
    .full-window--dialog {
        position: relative;
        inset: auto;
        width: min(42rem, 100%);
        height: 70vh;
        max-height: 100%;
        overflow: hidden;
        border: 1px solid var(--gk-border-strong);
        border-radius: 0.75rem;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);
    }
    @keyframes full-window-in {
        from {
            transform: scale(0.98);
        }
        to {
            transform: none;
        }
    }
    @media (prefers-reduced-motion: reduce) {
        .full-window {
            animation: none;
        }
    }
</style>
