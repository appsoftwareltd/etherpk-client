<script lang="ts">
    /**
     * The dialog behind `context.dialogs.frame` (Proposed, ADR 0225): the Client's shared Dialog in
     * the frame of a dialog of editors (wide, at the top of the window, the whole screen on a phone),
     * holding a body and a foot an extension drew itself. The Kanban extension's [[Task Editor]] is
     * drawn in one. The rules that need no page are in `dialog-frame.ts`.
     *
     * The extension's elements are moved into the dialog, not copied: they keep their listeners and
     * their state, and Svelte's own events still reach them, since Svelte listens on the document for
     * nodes moved out of the root they were drawn in. They are moved in before the Dialog gives the
     * keyboard to its first control (a child's attachment runs before its parent's), so the keyboard
     * can start in the extension's body. Each goes in a wrapper of `display: contents`, so the body and
     * the foot lay out their children as the Dialog lays out its own.
     */
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";

    import { EDITORS_FRAME } from "./editors-frame";
    import type { DialogFrameProps } from "./dialog-frame";

    const { title, body, footer, busy, busyReason, testId, onclose, onsubmit }: DialogFrameProps = $props();

    /** Put the extension's element in the dialog, where the wrapper is. */
    const holding = (element: HTMLElement) => (wrapper: HTMLElement) => {
        wrapper.append(element);
    };
</script>

{#snippet bodySnippet()}
    <div class="contents" {@attach holding(body)}></div>
{/snippet}

{#snippet footerSnippet()}
    <div class="contents" {@attach holding(footer!)}></div>
{/snippet}

<Modal open {title} {...EDITORS_FRAME} {busy} {busyReason} {testId} {onclose} {onsubmit} body={bodySnippet} footer={footer ? footerSnippet : undefined} />
