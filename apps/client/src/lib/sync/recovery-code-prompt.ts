/**
 * The pending [[Recovery Code]] ritual, hoisted out of any one route (ADR 0035).
 *
 * Nothing durable exists until `commit()` runs, and `commit()` runs only from this dialog's
 * confirm (ADR 0029). On a fresh account that is the identity key and the new graph's keyring,
 * which exist only in memory until then; on a regenerate it is the re-wrap that retires the
 * current code, so until then the current code keeps working and walking away changes nothing.
 * Once an [[Import]] is a background [[Activity]], it can finish while the user is on any
 * route - so the prompt has to be answerable from any route too, exactly like the
 * device-approval prompt it sits beside in the app shell.
 *
 * On a Sync Server that stores Recovery Codes the prompt opens with a choice (ADR 0237): save
 * the code, or have the server store it. `commit` is told the choice, and makes it part of the
 * write that makes the code the working one. A person who has the server store the code is never
 * shown it here.
 *
 * A plain observable rather than a `$state` rune, matching `asset-picker.ts`: the callers
 * are module code outside any component.
 */
import type { RecoveryCodeStorage, RecoveryCodeStorageOffer } from './stored-recovery-code'

export interface PendingRecoveryCode {
    /** The code to display. */
    code: string
    /**
     * Which ritual this is. A `first` mint has no code before it; a `regenerate` is replacing a
     * code that still works, and a `replace` the keys with it (ADR 0128), which is what earns
     * both a way out. The dialog's copy follows this.
     */
    arrival: 'first' | 'regenerate' | 'replace'
    /**
     * What the person needs to know about this arrival: what confirming retires (regenerate and
     * replace, shown above the code), or one short sentence under the code (first).
     */
    reason?: string
    /** The Sync Server whose account the code unlocks: the dialog and the saved file name it. */
    serverOrigin: string
    /** That account's address, when it has one to name. */
    account?: string | null
    /**
     * The choice of where to keep the code, on a Sync Server that stores codes (ADR 0237). With
     * it the prompt opens on the choice. Without it the person saves the code, as before.
     */
    storage?: RecoveryCodeStorageOffer & {
        /**
         * What continuing does to the code and keys in use, shown once the person picks storage:
         * a regenerate and a replace say it above the code on the other path (`reason`), and this
         * path shows no code.
         */
        storedNote?: string
    }
    /**
     * Makes the code real: writes the vault (first), re-wraps it under this code (regenerate),
     * or replaces the keys (replace). `storage` is the person's choice, when one was offered.
     */
    commit: (storage?: RecoveryCodeStorage) => Promise<void>
    /** Runs after a successful commit; receives the commit's error instead if it threw. */
    then?: (error?: Error) => void
    /** Regenerate and replace only: dismiss without committing. Nothing changes. */
    cancel?: () => void
}

export type RecoveryCodePrompt = PendingRecoveryCode | { code: null }

let state: RecoveryCodePrompt = { code: null }
const listeners = new Set<(s: RecoveryCodePrompt) => void>()

function emit(): void {
    for (const listener of listeners) listener(state)
}

/** Subscribe to the pending prompt; fires immediately with the current state. Returns an unsubscribe. */
export function subscribeRecoveryCodePrompt(listener: (s: RecoveryCodePrompt) => void): () => void {
    listeners.add(listener)
    listener(state)
    return () => listeners.delete(listener)
}

export function getRecoveryCodePrompt(): RecoveryCodePrompt {
    return state
}

/** Show the code. The ritual gates `commit`, so nothing durable exists until it is acknowledged. */
export function promptRecoveryCode(prompt: PendingRecoveryCode): void {
    state = prompt
    emit()
}

/**
 * The dialog's confirm: run the deferred commit, then hand control back. Clears the prompt
 * first so a slow `putVault` cannot leave the code on screen looking unanswered. `storage` is
 * where the person chose to keep the code, when the prompt offered a choice.
 */
export async function confirmRecoveryCode(storage?: RecoveryCodeStorage): Promise<void> {
    if (state.code === null) return
    const { commit, then } = state
    state = { code: null }
    emit()
    try {
        await commit(storage)
    } catch (err) {
        then?.(err as Error)
        return
    }
    then?.()
}

/** The dialog's cancel: drop the code without committing. Only a regenerate offers this. */
export function cancelRecoveryCode(): void {
    if (state.code === null) return
    const { cancel } = state
    state = { code: null }
    emit()
    cancel?.()
}
