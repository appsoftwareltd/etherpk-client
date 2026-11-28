<script lang="ts">
    /**
     * The **Protected Documents** tab of the Settings modal: the per-device lock timings, what a
     * Lock Now does to the tab strip, this device's passkey, and changing the passphrase.
     *
     * Renders into someone else's dialog rather than hosting one, so every button here declares
     * `type="button"` — an untyped button inside the shell's form is a submit button, and would
     * save and close the whole modal (`dialog-button-type.test.ts`).
     *
     * The timings and the Lock Now preference are written the moment they change rather than on
     * Save. They are per-device `localStorage`, so there is nothing to reconcile and nothing to
     * lose by leaving the tab; and a Save that applied to two tabs at once would be the confusing
     * thing, not this.
     */
    import { isNativeApp } from "#lib/native/bridge.js";
    import { THIS_PLACE_START } from "#lib/native/place.js";
    import { passkeyBindFailureMessage } from "../passkey-protection";
    import { tick, untrack } from "svelte";

    import type { ProtectionTabProps } from "./protection-tab";

    let {
        isConfigured,
        isUnlocked,
        lockSettings,
        canBindPasskey,
        hasPasskey,
        onsettings,
        onsetup,
        onbindpasskey,
        onunbindpasskey,
        onchangepassphrase,
    }: ProtectionTabProps = $props();

    // Seeded once, deliberately: these are controls the user drives, and the modal mounts fresh.
    let maskGraceMs = $state(untrack(() => lockSettings.maskGraceMs));
    let idleLockMs = $state(untrack(() => lockSettings.idleLockMs));
    let closeOnLockNow = $state(untrack(() => lockSettings.closeOnLockNow));

    let passkeyBusy = $state(false);
    let passkeyMessage = $state<string | null>(null);
    let passkeyError = $state<string | null>(null);
    /** The inline "Remove it?" question. Removal can cost the only way in if the passphrase is forgotten. */
    let confirmingRemove = $state(false);
    let removeButton = $state<HTMLButtonElement | null>(null);
    let keepButton = $state<HTMLButtonElement | null>(null);

    let changing = $state(false);
    let currentPassphrase = $state("");
    let nextPassphrase = $state("");
    let confirmPassphrase = $state("");
    let changeBusy = $state(false);
    let changeError = $state<string | null>(null);
    let changeDone = $state(false);

    /** Zero is a real choice, not a typo: a hard lock the instant attention leaves. */
    const GRACE_CHOICES = [
        { ms: 0, label: "Immediately" },
        { ms: 15_000, label: "After 15 seconds" },
        { ms: 60_000, label: "After 1 minute" },
        { ms: 300_000, label: "After 5 minutes" },
    ];

    /** Zero disables idle locking, for a device the user considers physically safe. */
    const IDLE_CHOICES = [
        { ms: 60_000, label: "1 minute" },
        { ms: 300_000, label: "5 minutes" },
        { ms: 900_000, label: "15 minutes" },
        { ms: 3_600_000, label: "1 hour" },
        { ms: 0, label: "Never" },
    ];

    function persist() {
        onsettings({ maskGraceMs, idleLockMs, closeOnLockNow });
    }

    async function bindPasskey() {
        if (passkeyBusy) return;
        passkeyBusy = true;
        passkeyError = null;
        passkeyMessage = null;
        try {
            await onbindpasskey();
            passkeyMessage = "This device can now unlock with its passkey.";
        } catch (e) {
            // The browser's own words are for the console; the tab says what it means.
            console.warn("Binding a passkey failed:", e);
            passkeyError = passkeyBindFailureMessage(e, { inApp: isNativeApp() });
        } finally {
            passkeyBusy = false;
        }
    }

    async function removePasskey() {
        if (passkeyBusy) return;
        passkeyBusy = true;
        passkeyError = null;
        passkeyMessage = null;
        try {
            await onunbindpasskey();
            confirmingRemove = false;
            passkeyMessage = "This device's passkey was removed. Unlocking here now needs your passphrase.";
        } catch (e) {
            passkeyError = `The passkey could not be removed: ${(e as Error).message}`;
        } finally {
            passkeyBusy = false;
        }
    }

    /** Ask before removing, with focus on the safe answer: the question replaces the focused button. */
    async function askRemove() {
        passkeyMessage = null;
        passkeyError = null;
        confirmingRemove = true;
        await tick();
        keepButton?.focus();
    }

    /** Put focus back on the button that asked, which the confirmation replaced. */
    async function cancelRemove() {
        confirmingRemove = false;
        await tick();
        removeButton?.focus();
    }

    async function changePassphrase() {
        if (changeBusy) return;
        changeError = null;
        if (!currentPassphrase || !nextPassphrase) {
            changeError = "Enter both your current and your new passphrase.";
            return;
        }
        if (nextPassphrase !== confirmPassphrase) {
            changeError = "The new passphrase and its confirmation don't match.";
            return;
        }
        changeBusy = true;
        try {
            await onchangepassphrase(currentPassphrase, nextPassphrase);
            changeDone = true;
            changing = false;
            currentPassphrase = "";
            nextPassphrase = "";
            confirmPassphrase = "";
        } catch (e) {
            changeError = (e as Error).message;
        } finally {
            changeBusy = false;
        }
    }
</script>

{#if !isConfigured}
    <!-- The front door. With protection settings out of the command menu, a tab that said only
         "nothing here" would teach people the feature does not exist — and this is a calmer place
         to meet the no-recovery warning than mid-flow when you were trying to hide one line. -->
    <div class="space-y-3" data-testid="protection-tab-empty">
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            Protected documents are scrambled on disk. Their contents can only be read after you
            enter a passphrase, and they are never reachable by search.
        </p>
        <p class="text-sm text-neutral-600 dark:text-neutral-400">
            This graph has no protection passphrase yet. Setting one up takes a moment - but choose
            it carefully, because <strong>a forgotten passphrase cannot be recovered</strong>, by us
            or by your Recovery Code.
        </p>
        <p class="text-sm text-neutral-600 dark:text-neutral-400" data-testid="protection-tab-empty-passkeys">
            Once protection is set up, each device can also unlock with a passkey (fingerprint, face or
            device PIN), bound on this tab. An account passkey does not unlock protected documents.
        </p>
        <button
            type="button"
            onclick={onsetup}
            data-testid="protection-setup"
            class="gk-button gk-button--primary"
        >Set up protection…</button>
    </div>
{:else}
    <div class="space-y-4">
        <div>
            <label for="protection-grace" class="gk-label mb-1.5 block">
                Lock after I switch away
            </label>
            <select
                id="protection-grace"
                bind:value={maskGraceMs}
                onchange={persist}
                data-testid="protection-grace-select"
                class="gk-select w-full"
            >
                {#each GRACE_CHOICES as choice (choice.ms)}
                    <option value={choice.ms}>{choice.label}</option>
                {/each}
            </select>
            <p class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                Contents leave the screen the instant you switch away either way. This setting is how long
                before the key itself is discarded, so coming back needs your passphrase again.
            </p>
        </div>

        <div>
            <label for="protection-idle" class="gk-label mb-1.5 block">
                Lock after this long with no activity
            </label>
            <select
                id="protection-idle"
                bind:value={idleLockMs}
                onchange={persist}
                data-testid="protection-idle-select"
                class="gk-select w-full"
            >
                {#each IDLE_CHOICES as choice (choice.ms)}
                    <option value={choice.ms}>{choice.label}</option>
                {/each}
            </select>
            <p class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                Both apply to <strong>this device only</strong>, and save as you change them. A
                desktop at home and a laptop on a train deserve different answers.
            </p>
        </div>

        <!-- A privacy setting, not a tidiness one, so it defaults to on: a deliberate lock is the
             user saying they are leaving, and a row of padlocked tabs still names what they had
             open. Only a Lock Now closes anything - the timers above never touch the Layout. -->
        <div>
            <label class="flex items-start gap-2 text-sm text-neutral-950 dark:text-neutral-100">
                <input
                    type="checkbox"
                    bind:checked={closeOnLockNow}
                    onchange={persist}
                    data-testid="protection-close-on-lock"
                    class="gk-checkbox mt-0.5"
                />
                <span>Close protected documents when I lock now</span>
            </label>
            <p class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                Only when you lock deliberately - from the sidebar, a document's padlock or the
                command. Timeouts never close anything, so it can't take your tabs away mid-work.
            </p>
        </div>

        <div class="border-t border-neutral-100 dark:border-neutral-800 pt-4">
            <h3 class="text-sm font-medium text-neutral-950 dark:text-neutral-100">This device</h3>
            {#if hasPasskey}
                <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-400" data-testid="protection-passkey-bound">
                    A passkey is bound to this device, so you can unlock with your fingerprint, face
                    or device PIN instead of typing your passphrase. If it has stopped working, for
                    example because it was deleted from your password manager, bind a new one.
                </p>
                {#if confirmingRemove}
                    <div class="mt-2" role="group" aria-labelledby="protection-remove-passkey-question">
                        <p id="protection-remove-passkey-question" class="text-sm text-neutral-950 dark:text-neutral-100">
                            Remove this device's passkey? Unlocking here will need your passphrase,
                            which cannot be recovered if you have forgotten it.
                        </p>
                        <div class="mt-2 flex flex-wrap gap-2">
                            <button
                                type="button"
                                bind:this={keepButton}
                                onclick={() => void cancelRemove()}
                                disabled={passkeyBusy}
                                data-testid="protection-remove-passkey-cancel"
                                class="gk-button"
                            >Keep the passkey</button>
                            <button
                                type="button"
                                onclick={() => void removePasskey()}
                                disabled={passkeyBusy}
                                data-testid="protection-remove-passkey-confirm"
                                class="gk-button gk-button--danger"
                            >{passkeyBusy ? "Removing…" : "Remove the passkey"}</button>
                        </div>
                    </div>
                {:else}
                    <div class="mt-2 flex flex-wrap gap-2">
                        <button
                            type="button"
                            onclick={() => void bindPasskey()}
                            disabled={passkeyBusy || !isUnlocked}
                            data-testid="protection-replace-passkey"
                            class="gk-button"
                        >{passkeyBusy ? "Waiting…" : "Bind a new passkey"}</button>
                        <button
                            type="button"
                            bind:this={removeButton}
                            onclick={() => void askRemove()}
                            disabled={passkeyBusy}
                            data-testid="protection-remove-passkey"
                            class="gk-button"
                        >Remove this device's passkey</button>
                    </div>
                    {#if !isUnlocked}
                        <p class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                            Unlock this graph first to bind a new passkey - binding needs the key itself.
                        </p>
                    {/if}
                {/if}
            {:else if !canBindPasskey}
                <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-400" data-testid="protection-passkey-unavailable">
                    {THIS_PLACE_START} cannot use passkeys, so unlock here with your passphrase.
                </p>
            {:else}
                <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-400" data-testid="protection-tab-bind-help">
                    Bind a passkey and this device can unlock with your fingerprint, face or device
                    PIN instead of the passphrase. An account passkey does not unlock protected documents.
                </p>
                <button
                    type="button"
                    onclick={() => void bindPasskey()}
                    disabled={passkeyBusy || !isUnlocked}
                    data-testid="protection-bind-passkey"
                    class="gk-button mt-2"
                >{passkeyBusy ? "Waiting…" : "Bind a passkey to this device"}</button>
                {#if !isUnlocked}
                    <p class="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
                        Unlock this graph first - binding a passkey needs the key itself.
                    </p>
                {/if}
            {/if}
            {#if passkeyMessage}
                <p role="status" class="mt-2 text-sm text-green-700 dark:text-green-500" data-testid="protection-passkey-message">{passkeyMessage}</p>
            {/if}
            {#if passkeyError}
                <p role="alert" class="mt-2 text-sm text-red-600" data-testid="protection-passkey-error">{passkeyError}</p>
            {/if}
        </div>

        <div class="border-t border-neutral-100 dark:border-neutral-800 pt-4">
            <h3 class="text-sm font-medium text-neutral-950 dark:text-neutral-100">Passphrase</h3>
            {#if changeDone}
                <p role="status" class="mt-1 text-sm text-green-700 dark:text-green-500" data-testid="protection-change-done">
                    Your passphrase has been changed.
                </p>
            {:else if changing}
                <div class="mt-2 space-y-3">
                    <div>
                        <label for="protection-change-current" class="gk-label mb-1.5 block">Current passphrase</label>
                        <input
                            id="protection-change-current"
                            type="password"
                            bind:value={currentPassphrase}
                            autocomplete="current-password"
                            data-testid="protection-change-current"
                            class="gk-input"
                        />
                    </div>
                    <div>
                        <label for="protection-change-next" class="gk-label mb-1.5 block">New passphrase</label>
                        <input
                            id="protection-change-next"
                            type="password"
                            bind:value={nextPassphrase}
                            autocomplete="new-password"
                            data-testid="protection-change-next"
                            class="gk-input"
                        />
                    </div>
                    <div>
                        <label for="protection-change-confirm" class="gk-label mb-1.5 block">Confirm new passphrase</label>
                        <input
                            id="protection-change-confirm"
                            type="password"
                            bind:value={confirmPassphrase}
                            autocomplete="new-password"
                            data-testid="protection-change-confirm"
                            class="gk-input"
                        />
                    </div>
                    {#if changeError}
                        <p role="alert" class="text-sm text-red-600" data-testid="protection-change-error">{changeError}</p>
                    {/if}
                    <div class="flex gap-2">
                        <button
                            type="button"
                            onclick={() => void changePassphrase()}
                            disabled={changeBusy}
                            data-testid="protection-change-submit"
                            class="gk-button gk-button--primary"
                        >{changeBusy ? "Changing…" : "Change passphrase"}</button>
                        <button
                            type="button"
                            onclick={() => (changing = false)}
                            class="gk-button"
                        >Cancel</button>
                    </div>
                </div>
            {:else}
                <p class="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                    Changing it re-wraps the same key, so no note is re-encrypted and nothing becomes
                    unreadable.
                </p>
                <button
                    type="button"
                    onclick={() => (changing = true)}
                    data-testid="protection-change-open"
                    class="gk-button mt-2"
                >Change passphrase…</button>
            {/if}
        </div>
    </div>
{/if}
