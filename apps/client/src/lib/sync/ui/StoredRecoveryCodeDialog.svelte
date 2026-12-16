<script lang="ts">
    /**
     * Shows the Recovery Code the Sync Server stores for the account (ADR 0237), on request from
     * Sync settings: to copy for a Headless Client, or to keep a copy of one's own.
     *
     * The code is read when the dialog opens and never before, and the server records each read.
     * A read that fails says why here, with a way to try again, and shows no code.
     */
    import { saveBlob } from "#lib/native/save-file.js";
    import Modal from "@appsoftwareltd/etherpk-shared/dialog";
    import { onMount } from "svelte";
    import { recoveryCodeFileName, recoveryCodeFileText } from "../recovery-code-file";
    import { describeSyncFailure } from "../sync-error-copy";
    import { syncServerName } from "../sync-connection";

    let {
        serverOrigin,
        keeper,
        account = null,
        read,
        onclose,
    }: {
        /** The Sync Server whose account the code unlocks. */
        serverOrigin: string;
        /** Who stores the code: EtherPK on Managed Sync, the server's name elsewhere. */
        keeper: string;
        /** The account's address on that server, when it has one to name. */
        account?: string | null;
        /** Reads the stored code: null when the server stores none for the account. */
        read: () => Promise<{ code: string } | null>;
        onclose: () => void;
    } = $props();

    type Shown =
        | { state: "reading" }
        | { state: "shown"; code: string }
        /** The server stores no code any more: another device changed where the Recovery Code is kept. */
        | { state: "none" }
        | { state: "failed"; message: string };

    let open = $state(true);
    let shown = $state<Shown>({ state: "reading" });
    let copied = $state(false);
    let saveError = $state<string | null>(null);
    /** Which read is the latest, so an answer to an earlier one is dropped. */
    let attempt = 0;

    const serverName = $derived(syncServerName(serverOrigin));

    async function load() {
        const mine = ++attempt;
        shown = { state: "reading" };
        try {
            const stored = await read();
            if (mine !== attempt) return;
            shown = stored ? { state: "shown", code: stored.code } : { state: "none" };
        } catch (error) {
            if (mine !== attempt) return;
            console.error("[recovery code] the stored Recovery Code could not be read", error);
            shown = { state: "failed", message: describeSyncFailure(error, "show your Recovery Code") };
        }
    }

    onMount(() => void load());

    async function copy(code: string) {
        saveError = null;
        try {
            await navigator.clipboard.writeText(code);
            copied = true;
        } catch {
            saveError = "Your browser blocked the clipboard. Select the Recovery Code above and copy it by hand, or use Download.";
        }
    }

    async function download(code: string) {
        saveError = null;
        try {
            const blob = new Blob([recoveryCodeFileText({ code, serverOrigin, account })], { type: "text/plain" });
            if ((await saveBlob(blob, recoveryCodeFileName(serverOrigin))) !== "cancelled") copied = true;
        } catch (error) {
            console.error("[recovery code] could not be saved", error);
            saveError = "The file was not saved. Copy the Recovery Code above by hand instead.";
        }
    }

    function close() {
        open = false;
        onclose();
    }
</script>

<Modal {open} title="Your Recovery Code for {serverName}" testId="stored-recovery-code-dialog" onclose={close}>
    {#snippet body()}
        {#if shown.state === "reading"}
            <p data-testid="stored-code-reading" role="status" class="text-sm text-neutral-600 dark:text-neutral-300">
                Reading your Recovery Code from {serverName}…
            </p>
        {:else if shown.state === "shown"}
            {@const code = shown.code}
            <p class="text-sm text-neutral-600 dark:text-neutral-300">
                {keeper} stores this Recovery Code. Anyone who has this Recovery Code and your sign-in can open your synced graphs on {serverName}.
            </p>
            <code
                data-testid="stored-code-value"
                class="block break-all rounded-lg bg-neutral-100 dark:bg-white/5 px-4 py-3 text-center text-base font-mono tracking-wide text-neutral-950 dark:text-neutral-100 select-all"
            >{code}</code>
            <div class="flex gap-2">
                <button type="button" onclick={() => copy(code)} data-autofocus data-testid="stored-code-copy" class="gk-button flex-1">
                    {copied ? "Copied" : "Copy"}
                </button>
                <button type="button" onclick={() => download(code)} data-testid="stored-code-download" class="gk-button flex-1">
                    Download
                </button>
            </div>
            {#if saveError}
                <p role="alert" data-testid="stored-code-save-error" class="text-sm text-red-600 dark:text-red-400">{saveError}</p>
            {/if}
        {:else if shown.state === "none"}
            <p data-testid="stored-code-none" class="text-sm text-neutral-700 dark:text-neutral-200">
                {keeper} no longer stores a Recovery Code for this account. Another of your devices changed where the Recovery Code is kept.
            </p>
        {:else}
            <p role="alert" data-testid="stored-code-error" class="text-sm text-red-600 dark:text-red-400">{shown.message}</p>
        {/if}
    {/snippet}

    {#snippet footer()}
        <div class="flex min-w-0 flex-wrap justify-end gap-2">
            {#if shown.state === "failed"}
                <button type="button" onclick={() => void load()} data-testid="stored-code-retry" class="gk-button">Try again</button>
            {/if}
            <button type="button" onclick={close} data-testid="stored-code-close" class="gk-button gk-button--primary">Close</button>
        </div>
    {/snippet}
</Modal>
