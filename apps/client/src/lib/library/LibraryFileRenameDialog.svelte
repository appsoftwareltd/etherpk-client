<script lang="ts">
    /**
     * The dialog that renames a file of the [[Library]], from the pencil in the file's panel and
     * from **Rename…** in a row's menu. A document is renamed in a dialog too
     * (`RenameDocumentDialog.svelte`), so the two read alike.
     *
     * A dialog and not a field in the panel, because the panel has what is left of the tab under
     * its controls: on a phone with the keyboard up that is nothing, and a field there was drawn
     * off the screen or over the line under the list. A dialog is placed in the window, whatever
     * the tab behind it has room for. It is opened on the page's body (`open-file-rename.ts`).
     *
     * The field holds the name without its extension (`library-file-rename.ts`). States: a name of
     * no characters (said at the field), the rename running (busy: dismissal refused), and a rename
     * the graph refused (why, at the field, with what was typed kept and the keyboard back in it).
     * A rename that completes closes the dialog. The name the file already has closes it too:
     * there is nothing to do.
     */
    import { tick } from "svelte";

    import { splitNameExt } from "#lib/storage/fs/asset-store.js";
    import Dialog from "@appsoftwareltd/etherpk-shared/dialog";

    import { fileRenameAnswer, fileRenameHint } from "./library-file-rename.js";

    let {
        label,
        used,
        onrename,
        onclose,
    }: {
        /** The file's name as the Library shows it, with its extension. */
        label: string;
        /** How many documents (Quick notes counted as one) link to the file, or null while that is not known. */
        used: number | null;
        /** Rename to `name` (with its extension). Rejects with words to show when it cannot. */
        onrename: (name: string) => Promise<void>;
        onclose: () => void;
    } = $props();

    const uid = $props.id();
    const parts = $derived(splitNameExt(label));

    // Mounted afresh for each rename, so the name the file has when it opens is the whole story.
    // svelte-ignore state_referenced_locally
    let stem = $state(splitNameExt(label).stem);
    let error = $state<string | null>(null);
    let saving = $state(false);
    let field = $state<HTMLInputElement>();

    /** Why the name was not taken, at the field, with the keyboard back in it (the busy dialog had disabled it). */
    async function refuse(why: string) {
        error = why;
        await tick();
        field?.focus();
    }

    async function submit() {
        if (saving) return;
        const answer = fileRenameAnswer(label, stem);
        if (answer.kind === "empty") return refuse("Enter a name for the file.");
        if (answer.kind === "unchanged") return onclose();
        saving = true;
        error = null;
        try {
            await onrename(answer.name);
        } catch (failure) {
            saving = false;
            // What was typed stays in the field, with why it was not taken.
            return refuse(`${(failure as Error).message.replace(/[.\s]+$/, "")}.`);
        }
        saving = false;
        onclose();
    }
</script>

<Dialog open={true} title="Rename" testId="library-file-rename-dialog" busy={saving} busyReason="Renaming…" {onclose} onsubmit={() => void submit()}>
    {#snippet body()}
        <div class="grid gap-1.5">
            <label class="gk-label" for="{uid}-name">Name</label>
            <div class="flex items-center gap-2">
                <!-- The dialog puts the keyboard here as it opens. The name is selected, so typing replaces it. -->
                <input
                    bind:this={field}
                    id="{uid}-name"
                    class="gk-input min-w-0 flex-1"
                    bind:value={stem}
                    autocomplete="off"
                    aria-invalid={error !== null}
                    aria-describedby="{uid}-name-help"
                    {@attach (node) => node.select()}
                    data-testid="library-file-rename-input"
                />
                {#if parts.ext}<span class="shrink-0 text-sm text-(--gk-text-muted)" data-testid="library-file-rename-extension">.{parts.ext}</span>{/if}
            </div>
            <p id="{uid}-name-help" class={error ? "gk-error" : "gk-hint"} role={error ? "alert" : undefined} data-testid="library-file-rename-hint">
                {error ?? fileRenameHint(used)}
            </p>
        </div>
    {/snippet}

    {#snippet footer()}
        <button type="button" class="gk-button" onclick={onclose} data-testid="library-file-rename-cancel">Cancel</button>
        <button type="submit" class="gk-button gk-button--primary min-w-28" data-testid="library-file-rename-submit">{saving ? "Renaming…" : "Rename"}</button>
    {/snippet}
</Dialog>
