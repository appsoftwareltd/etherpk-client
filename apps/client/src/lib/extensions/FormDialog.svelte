<script lang="ts">
    /**
     * The dialog behind `context.dialogs.form` and `context.dialogs.editBlock`: fields answered at
     * once, drawn like the Client's own dialogs (the shared Dialog) with a line naming the extension
     * that asks, as `PromptDialog.svelte` is. Flashcards' Create a Flashcard asks for a question and an
     * answer with a form, and its Flashcard Editor edits one with a Block Editor: one dialog for both,
     * so the two look and behave alike (ADR 0224).
     *
     * **A form.** A field is one line, a text area when the extension asks for several lines, or an
     * outline of Blocks (`blocks`) written in the Client's document editor on a draft held in memory
     * (`BlocksField.svelte`). Enter in a text area adds a line, so Ctrl+Enter or Cmd+Enter submits
     * from there, and from a `blocks` field too, and the submitting button's tooltip names that key.
     * Enter in a `blocks` field of one Block moves to the next field, and submits from the last. A
     * field's hint is drawn under it and describes it to a screen reader, before any error. A field
     * may have a button that puts words the extension gave in it: in place of what is there in a text
     * field, at the caret in a `blocks` field. Two fields may have buttons with the same words, so
     * each field and its button are a group named by the field's label.
     *
     * The form is checked when it is submitted. A required field left empty keeps the dialog open
     * with every field's text kept, the reason under that field, and the keyboard in the first such
     * field. From then on the reasons follow each change. A form that keeps what was typed
     * (`keepOnClose`) follows the Task Editor's rule for a new task: closed with every required field
     * filled it is submitted, closed with something typed it asks whether to discard it first, and
     * closed untouched it just closes.
     *
     * **A Block Editor.** Each field is the document's own editor showing one part of a Block: its
     * own lines, or the Blocks nested under it (`block-part-range.ts`). Edits are the document's as
     * they are typed, so there is nothing to submit: Done, Esc, the close button and a press outside
     * close it, and Open in document closes it and answers where the Block is, for the extension to
     * open the document there. Closing any way first takes out a nested part the dialog started and
     * left empty (an Answer pressed and left, `dropStartedEmptyPart`), then moves a link a field hides
     * to the end of the Block's first line (`hiddenLink`, `hidden-link.ts`).
     *
     * A dialog with a `blocks` field is drawn in the Task Editor's frame: wide, at the top of the
     * window, and the whole screen on a phone, its parts in boxes a person can make taller. The rules
     * that need no page are in `form-dialog.ts`.
     */
    import type { BlockEditorClosed, BlockEditorField, FormField } from "@appsoftwareltd/etherpk-extension-api";
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";
    import { onMount, tick, untrack } from "svelte";

    import NameFilterBox from "#lib/components/NameFilterBox.svelte";
    import { getActiveGraphIndex } from "#lib/document/backlinks/index.js";
    import { createHeldDocument } from "#lib/document/held-document.js";
    import { prefersMobileLayout } from "#lib/layout/breakpoint.js";
    import type { EditorDocument } from "#lib/document/types.js";
    import { blockPartNames } from "#lib/document/view/block-part-range.js";
    import { hasKeyboard, helpForKey } from "#lib/surface/control-help.js";
    import BlocksField from "./BlocksField.svelte";
    import { EDITORS_FRAME } from "./editors-frame";
    import { closeOutcome, firstFieldInError, formAnswer, formDescribedBy, type FormDialogRequest, formErrors, formFilled, formKeySubmits, formValues, isBlocksField, isConceptField } from "./form-dialog";
    import type { NameFilterIndex } from "./name-filter-box";

    const { options: request, from, onanswer }: { options: FormDialogRequest; from: string; onanswer: (value: Record<string, string> | BlockEditorClosed | undefined) => void } = $props();

    // Mounted fresh for each question, so what it was asked is the whole story.
    const asked = untrack(() => request);
    const form = asked.kind === "form" ? asked.options : null;
    const block = asked.kind === "block" ? asked.options : null;
    const formFields: FormField[] = form?.fields ?? [];
    const blockFields: BlockEditorField[] = block?.fields ?? [];
    /** Every field's id, in the order drawn: where Enter in a field of one Block moves on to. */
    const order = form ? formFields.map((field) => field.id) : blockFields.map((field) => field.id);
    const title = form?.title ?? block?.title ?? "";
    const intro = form?.intro ?? block?.intro;
    const note = form?.note ?? block?.note;
    /** A dialog of editors is drawn in the Task Editor's frame. */
    const editors = block !== null || formFields.some(isBlocksField);

    const start = formValues(formFields);
    let values = $state({ ...start });
    let open = $state(true);
    /** Whether a submit was refused once: the check then runs on every change. */
    let checked = $state(false);
    /** A form that keeps what was typed is being closed with something in it: the dialog asks first. */
    let discardAsked = $state(false);
    let keepEditingEl = $state<HTMLButtonElement>();
    const uid = $props.id();

    /** Each `blocks` field's draft, held until the form is answered. */
    const held: Record<string, EditorDocument> = Object.fromEntries(formFields.filter(isBlocksField).map((field) => [field.id, createHeldDocument(`form-${field.id}`, start[field.id])]));
    /** Each `blocks` field's editor, for the keyboard, its button's words and Add file. */
    const editorsById: Record<string, BlocksField | undefined> = $state({});

    /** How a refused edit's notice names each part: by the labels of the fields that show them. */
    const names = blockPartNames({
        own: blockFields.find((field) => field.part === "own")?.label ?? formFields.find((field) => field.oneBlock)?.label,
        nested: blockFields.find((field) => field.part === "nested")?.label,
    });
    /** A Block Editor whose Block has gone from its line, or never was a bullet: it says so above its fields. */
    let blockGone = $state(false);

    const errors = $derived(checked ? formErrors(formFields, values) : {});
    const submitLabel = $derived(form?.submitLabel ?? "OK");
    /** Whether Ctrl+Enter submits from some field, which the button then says. */
    const hasArea = formFields.some((field) => field.multiline || isBlocksField(field));

    const fieldId = (id: string) => `${uid}-${id}`;

    /** The open graph's names, which a concept field offers: read through the index as it is now. */
    const graphNames: NameFilterIndex = {
        allConcepts: () => getActiveGraphIndex()?.allConcepts() ?? [],
        onUpdated: (listener) => getActiveGraphIndex()?.onUpdated(listener) ?? (() => {}),
    };
    /** A label as a sentence reads it, for a refused edit's notice in a field of several Blocks. */
    const inSentence = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);

    /** Give a field the keyboard: its text, or its editor with the caret at the end of what it shows. */
    function focusField(id: string): void {
        const editor = editorsById[id];
        if (editor) editor.focus();
        else document.getElementById(fieldId(id))?.focus();
    }

    async function submit() {
        if (!form || !open) return;
        const refused = formErrors(formFields, values);
        const first = firstFieldInError(formFields, refused);
        if (first !== undefined) {
            checked = true;
            discardAsked = false;
            // Once the reason is drawn, so the field is announced with it.
            await tick();
            focusField(first);
            return;
        }
        open = false;
        onanswer(formAnswer(formFields, values));
    }

    /** Enter in a field of one Block: the keyboard moves to the next field, and the last submits. */
    function moveOn(id: string): void {
        const next = order[order.indexOf(id) + 1];
        // After the editor's own key handling, which runs this from inside a keystroke.
        queueMicrotask(() => {
            if (next !== undefined) focusField(next);
            else if (form) void submit();
        });
    }

    /** A text area keeps Enter for a new line, so the submitting key is its own. */
    function onAreaKeydown(event: KeyboardEvent) {
        if (!formKeySubmits(event, true)) return;
        event.preventDefault();
        void submit();
    }

    /** Ctrl/Cmd+Enter anywhere in a form with an editor submits it, the editors included. */
    function onKeydownCapture(event: KeyboardEvent): void {
        if (!form || !editors || !formKeySubmits(event, true)) return;
        event.preventDefault();
        event.stopPropagation();
        void submit();
    }

    /** A field's button: its words go in the field, and the keyboard with them, for the person to change. */
    function fill(field: FormField) {
        if (!field.fill) return;
        const editor = editorsById[field.id];
        if (editor) {
            void editor.insertWords(field.fill.value);
            return;
        }
        values = formFilled(values, field);
        document.getElementById(fieldId(field.id))?.focus();
    }

    function cancel() {
        open = false;
        onanswer(undefined);
    }

    /**
     * Close the dialog by `via`: Esc, its close button or a press outside (`close`), or Cancel. A form
     * that keeps what was typed submits it, asks before discarding it, or just closes
     * (`closeOutcome`). A Block Editor has written everything already, and closes.
     */
    async function requestClose(via: "close" | "cancel"): Promise<void> {
        if (block) {
            tidyBlock();
            open = false;
            onanswer(undefined);
            return;
        }
        if (!form?.keepOnClose) {
            cancel();
            return;
        }
        // A second Esc while the question is asked goes back to the form, as in the Task Editor.
        if (discardAsked) {
            discardAsked = false;
            return;
        }
        const outcome = closeOutcome(formFields, start, values, via);
        if (outcome === "close") cancel();
        else if (outcome === "submit") void submit();
        else {
            discardAsked = true;
            await tick();
            keepEditingEl?.focus();
        }
    }

    /**
     * A Block Editor is closing, by any route: a nested part it started and left empty is taken out,
     * then each field that hides a link moves it to the end of the Block's first line, each in one
     * change (`hidden-link.ts`). Never while the person types, whose undo it would tangle. The empty
     * part goes first: it is below the Block's first line, so taking it out moves nothing the link's
     * move reads.
     */
    function tidyBlock(): void {
        for (const field of blockFields) if (field.part === "nested") editorsById[field.id]?.dropStartedEmptyPart();
        for (const field of blockFields) if (field.hiddenLink !== undefined) editorsById[field.id]?.moveHiddenLinksToEnd();
    }

    /** Open in document: the dialog closes, and the extension opens the document where the Block is now. */
    function openInDocument(): void {
        if (!block) return;
        tidyBlock();
        const line = blockFields.map((field) => editorsById[field.id]?.blockLine()).find((at) => at !== null && at !== undefined) ?? block.line;
        open = false;
        onanswer({ openAt: line });
    }

    /** The keyboard held on the dialog itself while a Block Editor's first field waits for its text. */
    let parked: Element | null = null;
    /** Frames since the first field's text arrived with nothing for it to show. */
    let framesShowingNothing = 0;
    /** When the dialog began waiting to give the first field the keyboard. */
    let takingSince = 0;
    /**
     * How long it waits at most. A read that never settles leaves the field waiting, and its loading
     * state says so: the dialog stops looking, and the keyboard stays on the dialog.
     */
    const TAKE_LIMIT_MS = 10_000;

    /**
     * A Block Editor's first field takes the keyboard once it shows the Block, with the caret at the
     * end of it. A document opened for the first time is read after the editor is drawn, and an
     * editor given the keyboard before then refused every key as if the Block were gone, then put
     * the caret at the start of the Block when its text came (found by the random UI run,
     * 2026-12-08). Meanwhile the keyboard is on the dialog itself, where a key presses no button.
     * The person may move it elsewhere in the meantime, and then it is left where they put it. A
     * field that has its text and still shows nothing (its Block is gone, or the document could not
     * be read) says so itself, and the keyboard stays on the dialog. So does one still waiting after
     * `TAKE_LIMIT_MS`, or one whose document could not be opened.
     */
    /** Whether to stop looking: the dialog closed, the time is up, or the document could not be opened. */
    function stopTaking(field: BlocksField | undefined): boolean {
        takingSince ||= performance.now();
        return !open || performance.now() - takingSince > TAKE_LIMIT_MS || (field?.couldNotOpen() ?? false);
    }

    /** The field shows its text: give it the keyboard, unless the person put it elsewhere. True when done looking. */
    function takeShown(field: BlocksField): boolean {
        if (parked !== null && document.activeElement !== parked) return true;
        return field.focusShown() || framesShowingNothing++ > 10;
    }

    function takeWhenShown(): void {
        const field = editorsById[order[0]];
        if (stopTaking(field)) return;
        if (field && !field.waitingForText() && takeShown(field)) return;
        if (parked === null) {
            parked = document.querySelector<HTMLElement>('[data-testid="extension-block-editor"]');
            (parked as HTMLElement | null)?.focus();
        }
        requestAnimationFrame(takeWhenShown);
    }

    onMount(() => {
        // A `blocks` field's text is its draft's, read as it changes.
        const detach = Object.entries(held).map(([id, draft]) => draft.subscribe((text) => (values[id] = text)));
        // The first field takes the keyboard once its editor has drawn: the Dialog gives it to the
        // first control it finds, before the editor is there.
        let frames = 0;
        const first = order[0];
        const take = () => {
            const content = document.querySelector(`[data-dialog-field="${uid}-${first}"] .cm-content`);
            if (content || frames++ > 60) focusField(first);
            else requestAnimationFrame(take);
        };
        if (block) requestAnimationFrame(takeWhenShown);
        else if (editors) requestAnimationFrame(take);
        return () => detach.forEach((stop) => stop());
    });
</script>

{#snippet fieldFoot(id: string, hint: string | undefined, error: string | undefined)}
    {#if error !== undefined}
        <p id="{uid}-{id}-error" class="mt-1.5 text-sm text-red-600 dark:text-red-400" data-testid={`extension-form-error-${id}`}>{error}</p>
    {/if}
    {#if hint !== undefined}
        <p id="{uid}-{id}-hint" class="gk-hint mt-1.5" data-testid={`extension-form-hint-${id}`}>{hint}</p>
    {/if}
{/snippet}

<Modal
    {open}
    {title}
    {...editors ? EDITORS_FRAME : { size: "md", placement: "centre", fillPhone: false }}
    onclose={() => void requestClose("close")}
    onsubmit={form ? submit : undefined}
    testId={block ? "extension-block-editor" : "extension-form"}
>
    {#snippet body()}
        <div class="flex flex-col gap-4" onkeydowncapture={onKeydownCapture} data-mode={block ? "block" : "form"} role="presentation">
            <p class="gk-hint m-0" data-testid="extension-form-from">{block ? `Opened by ${from}, an extension.` : `Asked by ${from}, an extension.`}</p>
            {#if intro !== undefined}
                <p class="m-0 text-sm break-words text-(--gk-text-default)" data-testid="extension-form-intro">{intro}</p>
            {/if}
            <!-- With editors in the dialog, what the form is about stays above them, where their height
                 cannot push it out of sight. -->
            {#if note !== undefined && editors}
                <p class="gk-hint m-0" data-testid="extension-form-note">{note}</p>
            {/if}
            {#if block}
                {#if blockGone}
                    <p role="alert" class="m-0 rounded-lg bg-(--gk-warning-surface) px-3 py-2 text-sm text-(--gk-text-warning)" data-testid="extension-block-editor-gone">
                        This block is not on the line it was opened at: it was moved, made into another kind of line or deleted. Close this, or open the document to find it.
                    </p>
                {/if}
                {#each blockFields as field (field.id)}
                    {@const describedBy = formDescribedBy(uid, field.id, { hint: field.hint !== undefined, error: false })}
                    <div role="group" aria-labelledby="{uid}-{field.id}-label" data-testid="extension-form-row" data-field={field.id} data-dialog-field="{uid}-{field.id}" class={[blockGone && "hidden"]}>
                        <span id="{uid}-{field.id}-label" class="gk-label mb-1.5 block">{field.label}</span>
                        <BlocksField
                            bind:this={editorsById[field.id]}
                            labelId="{uid}-{field.id}-label"
                            {describedBy}
                            heightKey="block-{field.id}"
                            testId={`extension-form-field-${field.id}`}
                            live={{ document: block.document, line: block.line, part: field.part }}
                            hiddenLink={field.hiddenLink}
                            names={names[field.part]}
                            placeholder={field.placeholder}
                            onenter={() => moveOn(field.id)}
                            onopenintab={openInDocument}
                            onemptychange={field.part === "own" ? (empty) => (blockGone = empty) : undefined}
                        />
                        {#if field.addFile}
                            <div class="mt-1.5 flex flex-wrap gap-2">
                                <button type="button" class="gk-button" onclick={() => void editorsById[field.id]?.addFile()} data-testid={`extension-form-add-file-${field.id}`}>Add file</button>
                            </div>
                        {/if}
                        {@render fieldFoot(field.id, field.hint, undefined)}
                    </div>
                {/each}
            {:else}
                {#each formFields as field (field.id)}
                    {@const error = errors[field.id]}
                    {@const describedBy = formDescribedBy(uid, field.id, { hint: field.hint !== undefined, error: error !== undefined })}
                    <div role="group" aria-labelledby="{uid}-{field.id}-label" data-testid="extension-form-row" data-field={field.id} data-dialog-field="{uid}-{field.id}">
                        {#if isBlocksField(field)}
                            <span id="{uid}-{field.id}-label" class="gk-label mb-1.5 block">{field.label}</span>
                            <BlocksField
                                bind:this={editorsById[field.id]}
                                labelId="{uid}-{field.id}-label"
                                {describedBy}
                                invalid={error !== undefined}
                                heightKey="form-{field.id}"
                                testId={`extension-form-field-${field.id}`}
                                source={held[field.id]}
                                names={field.oneBlock ? names.own : { field: inSentence(field.label), line: "line", above: "the line above it" }}
                                oneBlock={field.oneBlock === true}
                                onenter={() => moveOn(field.id)}
                            />
                        {:else if isConceptField(field)}
                            <label id="{uid}-{field.id}-label" for={fieldId(field.id)} class="gk-label mb-1.5 block">{field.label}</label>
                            <div class="relative" data-testid={`extension-form-field-${field.id}`}>
                                <NameFilterBox
                                    id={fieldId(field.id)}
                                    describedby={describedBy}
                                    value={values[field.id] === "" ? null : values[field.id]}
                                    onchoose={(concept) => (values[field.id] = concept ?? "")}
                                    label={field.label}
                                    clearLabel={`Clear the ${inSentence(field.label)}`}
                                    placeholder={field.placeholder ?? "No concept"}
                                    phone={prefersMobileLayout()}
                                    index={graphNames}
                                    allowNew
                                />
                            </div>
                        {:else}
                            <label id="{uid}-{field.id}-label" for={fieldId(field.id)} class="gk-label mb-1.5 block">{field.label}</label>
                            {#if field.multiline}
                                <textarea
                                    id={fieldId(field.id)}
                                    data-testid={`extension-form-field-${field.id}`}
                                    bind:value={values[field.id]}
                                    rows="3"
                                    placeholder={field.placeholder}
                                    autocomplete="off"
                                    aria-invalid={error !== undefined}
                                    aria-describedby={describedBy}
                                    onkeydown={onAreaKeydown}
                                    class="gk-input"
                                ></textarea>
                            {:else}
                                <input
                                    id={fieldId(field.id)}
                                    data-testid={`extension-form-field-${field.id}`}
                                    bind:value={values[field.id]}
                                    placeholder={field.placeholder}
                                    autocomplete="off"
                                    spellcheck="false"
                                    aria-invalid={error !== undefined}
                                    aria-describedby={describedBy}
                                    class="gk-input"
                                />
                            {/if}
                        {/if}
                        {#if error !== undefined}
                            <p id="{uid}-{field.id}-error" class="mt-1.5 text-sm text-red-600 dark:text-red-400" data-testid={`extension-form-error-${field.id}`}>{error}</p>
                        {/if}
                        {#if field.fill || (isBlocksField(field) && field.addFile)}
                            <div class="mt-1.5 flex flex-wrap gap-2">
                                {#if field.fill}
                                    <!-- Full size beside Add file, as the Task Editor's Add asset is: a finger's width on a phone. -->
                                    <button type="button" class={["gk-button", !editors && "gk-button--small"]} onclick={() => fill(field)} data-testid={`extension-form-fill-${field.id}`}>{field.fill.label}</button>
                                {/if}
                                {#if isBlocksField(field) && field.addFile}
                                    <button type="button" class="gk-button" onclick={() => void editorsById[field.id]?.addFile()} data-testid={`extension-form-add-file-${field.id}`}>Add file</button>
                                {/if}
                            </div>
                        {/if}
                        {@render fieldFoot(field.id, field.hint, undefined)}
                    </div>
                {/each}
            {/if}
            {#if note !== undefined && !editors}
                <p class="gk-hint m-0" data-testid="extension-form-note">{note}</p>
            {/if}
        </div>
    {/snippet}

    {#snippet footer()}
        {#if discardAsked}
            <!-- The Task Editor's question before a new task is discarded, in the same words and place. -->
            <div role="alert" class="mr-auto flex flex-wrap items-center gap-2 text-sm text-(--gk-text-default)" data-testid="extension-form-discard">
                <span>{form?.discardQuestion ?? "Discard what you typed? Nothing of it has been saved."}</span>
                <button type="button" bind:this={keepEditingEl} class="gk-button" onclick={() => (discardAsked = false)} data-testid="extension-form-keep-editing">Keep editing</button>
                <button type="button" class="gk-button gk-button--danger" onclick={cancel} data-testid="extension-form-discard-confirm">Discard</button>
            </div>
        {:else if block}
            <!-- A link, since it goes somewhere rather than changing the Block. -->
            <button
                type="button"
                class="gk-link mr-auto inline-flex min-h-8 items-center self-center rounded focus-visible:outline-2 focus-visible:outline-(--gk-accent)"
                onclick={openInDocument}
                data-testid="extension-block-editor-open"
            >
                Open in document
            </button>
            <button type="button" class="gk-button gk-button--primary" onclick={() => void requestClose("close")} data-testid="extension-block-editor-done">Done</button>
        {:else}
            <button type="button" onclick={() => void requestClose("cancel")} class="gk-button" data-testid="extension-form-cancel">Cancel</button>
            <!-- From a text area or an editor the submitting key is not the plain Enter a person expects, so
                 the button names it, where there is a keyboard to press it on. -->
            <button type="submit" data-testid="extension-form-submit" class="gk-button gk-button--primary" {...hasArea && hasKeyboard() ? helpForKey(submitLabel, "Mod+Enter") : {}}>{submitLabel}</button>
        {/if}
    {/snippet}
</Modal>
