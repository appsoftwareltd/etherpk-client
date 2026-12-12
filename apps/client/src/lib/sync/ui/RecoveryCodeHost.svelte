<script lang="ts">
    /**
     * Hosts the [[Recovery Code]] ritual once, in the app shell, so it can be answered from
     * whatever route the user is on (ADR 0035). A background [[Import]] on a fresh account
     * finishes wherever they have wandered to, and until the code is acknowledged the vault
     * has not been written - so this prompt cannot belong to the page that started it.
     *
     * On a Sync Server that stores Recovery Codes the ritual opens with the choice of where to
     * keep the code (ADR 0237). A person who saves it goes on to the code. A person who has the
     * server store it is done: the commit carries the code to the server, and no code is shown.
     */
    import {
        cancelRecoveryCode,
        confirmRecoveryCode,
        getRecoveryCodePrompt,
        subscribeRecoveryCodePrompt,
        type RecoveryCodePrompt,
    } from "../recovery-code-prompt";
    import type { RecoveryCodeStorage } from "../stored-recovery-code";
    import { holdsOtherSyncServer } from "../sync-connection";
    import RecoveryCodeDialog from "./RecoveryCodeDialog.svelte";
    import RecoveryCodeStorageDialog from "./RecoveryCodeStorageDialog.svelte";

    // Raw: the prompt is replaced whole, and it carries functions that are not to be proxied.
    let prompt = $state.raw<RecoveryCodePrompt>(getRecoveryCodePrompt());
    /** True once the person chose to save the code: the code is on screen. */
    let saving = $state(false);
    $effect(() =>
        subscribeRecoveryCodePrompt((next) => {
            // Every change of prompt starts at the choice, whatever the last one ended on.
            saving = false;
            prompt = next;
        }),
    );

    function choose(storage: RecoveryCodeStorage) {
        if (storage === "saved") saving = true;
        else void confirmRecoveryCode("stored");
    }
</script>

{#if prompt.code !== null}
    <!--
        No arrival has written anything when this renders: a first mint commits on confirm, and a
        regenerate or a replace changes the vault on confirm (ADR 0029, amended 2026-09-17). Only
        those two carry a cancel, because only they have a current code worth keeping.

        The connections are read as the prompt arrives: a server cannot be added or forgotten
        while the dialog is up, since it is modal.
    -->
    {@const offered = prompt.storage !== undefined}
    {#if prompt.storage && !saving}
        <RecoveryCodeStorageDialog
            keeper={prompt.storage.keeper}
            current={prompt.storage.current}
            arrival={prompt.arrival}
            storedNote={prompt.storage.storedNote}
            onchoose={choose}
            oncancel={prompt.cancel ? cancelRecoveryCode : undefined}
        />
    {:else}
        <RecoveryCodeDialog
            code={prompt.code}
            arrival={prompt.arrival}
            reason={prompt.reason}
            serverOrigin={prompt.serverOrigin}
            account={prompt.account ?? null}
            otherServerHeld={holdsOtherSyncServer(prompt.serverOrigin)}
            onconfirm={() => void confirmRecoveryCode(offered ? "saved" : undefined)}
            oncancel={prompt.cancel ? cancelRecoveryCode : undefined}
            onback={offered ? () => (saving = false) : undefined}
        />
    {/if}
{/if}
