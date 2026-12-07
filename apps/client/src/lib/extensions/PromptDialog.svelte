<script lang="ts">
    /**
     * The dialog behind `context.dialogs.prompt`: one question with text for an answer, drawn like
     * the Client's own dialogs (the shared Modal), so an extension's question looks and behaves like
     * the rest of the app, with a line naming the extension that asks, so the person never takes it
     * for the Client's own question. Enter answers and Esc cancels, the keyboard stays inside while
     * it is open and returns to where it was when it closes (the Modal's `dialogFocus`).
     *
     * The field is one line, or a text area when the extension asks for several lines
     * (`multiline`). Enter in a text area adds a line, so Ctrl+Enter or Cmd+Enter answers there, and
     * the answering button's tooltip names that key. The extension's `hint` is drawn under the field
     * and describes it to a screen reader, before any error. The rules that need no page are in
     * `prompt-dialog.ts`.
     *
     * The answer is checked when it is given, by the extension's `validate`. A wrong one keeps the
     * dialog open with the text kept and the reason under the field, and from then on the reason
     * follows each change, so it clears as soon as the text is right.
     */
    import type { PromptOptions } from "@appsoftwareltd/etherpk-extension-api";
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";

    import { hasKeyboard, helpForKey } from "#lib/surface/control-help.js";
    import { promptAnswer, promptDescribedBy, promptKeyAnswers } from "./prompt-dialog";

    const { options, from, onanswer }: { options: PromptOptions; from: string; onanswer: (value: string | undefined) => void } = $props();

    // Mounted fresh for each question, so the first value is the whole story.
    // svelte-ignore state_referenced_locally
    let value = $state(options.value ?? "");
    let open = $state(true);
    /** Whether an answer was refused once: the check then runs on every change. */
    let checked = $state(false);
    const uid = $props.id();

    function check(text: string): string | undefined {
        try {
            return options.validate?.(text.trim());
        } catch (error) {
            console.error("[extensions] a prompt's validate threw", error);
            return "This answer could not be checked.";
        }
    }

    const error = $derived(checked ? check(value) : undefined);
    const submitLabel = $derived(options.submitLabel ?? "OK");
    const describedBy = $derived(promptDescribedBy(uid, { hint: options.hint !== undefined, error: error !== undefined }));

    function answer() {
        const message = check(value);
        if (message !== undefined) {
            checked = true;
            return;
        }
        open = false;
        onanswer(promptAnswer(value));
    }

    /** A text area keeps Enter for a new line, so the answering key is its own. */
    function onAreaKeydown(event: KeyboardEvent) {
        if (!promptKeyAnswers(event, true)) return;
        event.preventDefault();
        answer();
    }

    function cancel() {
        open = false;
        onanswer(undefined);
    }
</script>

<Modal {open} title={options.title} onclose={cancel} onsubmit={answer} testId="extension-prompt">
    {#snippet body()}
        <div>
            <p class="mb-3 text-sm text-neutral-500 dark:text-neutral-400" data-testid="extension-prompt-from">Asked by {from}, an extension.</p>
            <label for="{uid}-field" class="gk-label mb-1.5 block">{options.label}</label>
            {#if options.multiline}
                <textarea
                    id="{uid}-field"
                    data-testid="extension-prompt-input"
                    bind:value
                    rows="4"
                    placeholder={options.placeholder}
                    autocomplete="off"
                    aria-invalid={error !== undefined}
                    aria-describedby={describedBy}
                    onkeydown={onAreaKeydown}
                    class="gk-input"
                ></textarea>
            {:else}
                <input
                    id="{uid}-field"
                    data-testid="extension-prompt-input"
                    bind:value
                    placeholder={options.placeholder}
                    autocomplete="off"
                    spellcheck="false"
                    aria-invalid={error !== undefined}
                    aria-describedby={describedBy}
                    class="gk-input"
                />
            {/if}
            {#if options.hint !== undefined}
                <p id="{uid}-hint" class="gk-hint mt-1.5" data-testid="extension-prompt-hint">{options.hint}</p>
            {/if}
            {#if error !== undefined}
                <p id="{uid}-error" class="mt-1.5 text-sm text-red-600 dark:text-red-400" data-testid="extension-prompt-error">{error}</p>
            {/if}
        </div>
    {/snippet}

    {#snippet footer()}
        <button
            type="button"
            onclick={cancel}
            class="gk-button">Cancel</button
        >
        <!-- In a text area the answering key is not the plain Enter a person expects, so the button
             names it, where there is a keyboard to press it on. -->
        <button
            type="submit"
            data-testid="extension-prompt-submit"
            class="gk-button gk-button--primary"
            {...options.multiline && hasKeyboard() ? helpForKey(submitLabel, "Mod+Enter") : {}}
            >{submitLabel}</button
        >
    {/snippet}
</Modal>
