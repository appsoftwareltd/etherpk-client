<script lang="ts">
    /**
     * The choice of where a Recovery Code is kept (ADR 0237), shown before a code is issued on a
     * Sync Server that stores codes: the person saves the code, or the server stores it.
     *
     * It says little on purpose: a label and two sentences for each option, and one link to the
     * user docs page that has the rest. A person creating their first keys starts with neither
     * option selected, so nobody gives up privacy, or takes on the risk of losing their graphs,
     * without choosing to. A regenerate or a replace starts on what the account does now.
     *
     * Nothing is written here. Choosing to save the code leads to the Recovery Code dialog, and
     * choosing storage hands the choice to the caller, whose write stores the code with the vault.
     */
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";
    import { STORAGE_CHOICE_NEEDED, STORAGE_CHOICE_TITLE, storageChoiceCopy } from "../recovery-code-storage-copy";
    import type { RecoveryCodeStorage } from "../stored-recovery-code";
    import StoredRecoveryCodeLink from "./StoredRecoveryCodeLink.svelte";

    let {
        keeper,
        current,
        arrival,
        storedNote,
        onchoose,
        oncancel,
    }: {
        /** Who would store the code: EtherPK on Managed Sync, the server's host elsewhere. */
        keeper: string;
        /** Where the account's code is kept now, or null for an account with no code yet. */
        current: RecoveryCodeStorage | null;
        /** A first code has none before it. A regenerate or a replace retires one that still works. */
        arrival: "first" | "regenerate" | "replace";
        /** What continuing does to the code and keys in use, once the person picks storage. */
        storedNote?: string;
        onchoose: (storage: RecoveryCodeStorage) => void;
        /** Regenerate and replace only: dismiss, and nothing changes. */
        oncancel?: () => void;
    } = $props();

    let open = $state(true);
    // Opens on what the account does now, or on neither for a first code. Read once: the person's
    // own selection is what changes it afterwards.
    // svelte-ignore state_referenced_locally
    let choice = $state<RecoveryCodeStorage | null>(current);
    let missing = $state(false);
    let firstOption = $state<HTMLInputElement | null>(null);

    const copy = $derived(storageChoiceCopy(keeper));
    // Storing has no dialog after this one, so this button is where the code and keys in use
    // stop working, and it says so. Saving goes on to the dialog that shows the code.
    const continueLabel = $derived(
        choice !== "stored" || arrival === "first"
            ? "Continue"
            : arrival === "replace"
              ? "Replace Encryption Keys and store the new Recovery Code"
              : "Retire old Recovery Code and store a new one",
    );
    const cancelLabel = $derived(arrival === "replace" ? "Keep current Encryption Keys" : "Keep current Recovery Code");

    function proceed() {
        if (!choice) {
            // The button stays enabled so that pressing it says what is missing, at the options.
            missing = true;
            firstOption?.focus();
            return;
        }
        open = false;
        onchoose(choice);
    }

    function cancel() {
        open = false;
        oncancel?.();
    }
</script>

{#snippet option(storage: RecoveryCodeStorage)}
    <span>
        <span class="block font-medium text-neutral-950 dark:text-white">{copy[storage].label}</span>
        <span class="block">{copy[storage].text}</span>
    </span>
{/snippet}

<!-- A regenerate or a replace can be walked away from, by Escape or the backdrop as by the button:
     nothing has changed. A first code has nothing to go back to, so its choice has to be answered. -->
<Modal
    {open}
    title={STORAGE_CHOICE_TITLE}
    closeOnBackdrop={oncancel !== undefined}
    testId="recovery-storage-dialog"
    onsubmit={proceed}
    onclose={oncancel ? cancel : undefined}
>
    {#snippet body()}
        <fieldset aria-describedby={missing ? "recovery-storage-missing" : undefined}>
            <legend class="sr-only">{STORAGE_CHOICE_TITLE}</legend>
            <div class="space-y-3">
                <label class="flex items-start gap-2 text-sm text-neutral-700 dark:text-neutral-200">
                    <input
                        type="radio"
                        name="recovery-code-storage"
                        value="saved"
                        bind:group={choice}
                        bind:this={firstOption}
                        onchange={() => (missing = false)}
                        data-autofocus
                        data-testid="recovery-storage-saved"
                        class="mt-0.5"
                    />
                    {@render option("saved")}
                </label>
                <label class="flex items-start gap-2 text-sm text-neutral-700 dark:text-neutral-200">
                    <input
                        type="radio"
                        name="recovery-code-storage"
                        value="stored"
                        bind:group={choice}
                        onchange={() => (missing = false)}
                        data-testid="recovery-storage-stored"
                        class="mt-0.5"
                    />
                    {@render option("stored")}
                </label>
            </div>
        </fieldset>

        {#if missing}
            <p id="recovery-storage-missing" role="alert" data-testid="recovery-storage-missing" class="text-sm text-red-600 dark:text-red-400">
                {STORAGE_CHOICE_NEEDED}
            </p>
        {/if}

        {#if choice === "stored" && storedNote}
            <p data-testid="recovery-storage-note" class="text-sm text-neutral-600 dark:text-neutral-300">{storedNote}</p>
        {/if}

        <p class="text-sm"><StoredRecoveryCodeLink testId="recovery-storage-docs" /></p>
    {/snippet}

    {#snippet footer()}
        <!-- The labels say what they do to the keys, so together they can be wider than the dialog:
             the buttons wrap, as the Recovery Code dialog's do. -->
        <div class="flex min-w-0 flex-wrap justify-end gap-2">
            {#if oncancel}
                <button type="button" onclick={cancel} data-testid="recovery-storage-cancel" class="gk-button max-w-full whitespace-normal">
                    {cancelLabel}
                </button>
            {/if}
            <button
                type="submit"
                data-testid="recovery-storage-continue"
                class="gk-button gk-button--primary max-w-full whitespace-normal"
            >
                {continueLabel}
            </button>
        </div>
    {/snippet}
</Modal>
