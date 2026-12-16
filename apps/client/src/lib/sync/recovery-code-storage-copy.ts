/**
 * The words for the choice of where a Recovery Code is kept (ADR 0237), in one place: the choice
 * screen, Sync settings and the dialog that shows a stored code all say the same thing the same way.
 *
 * `keeper` is who stores the code (`recoveryCodeKeeper`): EtherPK on Managed Sync, the server's
 * name anywhere else. The app says little here on purpose. The user docs page behind
 * `STORED_RECOVERY_CODE_URL` has the rest.
 */
import type { RecoveryCodeStorage } from './stored-recovery-code'

export const STORAGE_CHOICE_TITLE = 'Where to keep your Recovery Code'

/** Shown when the person continues without choosing. */
export const STORAGE_CHOICE_NEEDED = 'Choose where to keep your Recovery Code.'

/** Whose administrators could read the graphs: EtherPK's, or the named server's. */
function administratorsOf(keeper: string): string {
    return keeper === 'EtherPK' ? 'EtherPK administrators' : 'its administrators'
}

/** The label and the two sentences of each option. */
export function storageChoiceCopy(keeper: string): Record<RecoveryCodeStorage, { label: string; text: string }> {
    return {
        saved: {
            label: 'Keep the Recovery Code myself',
            // copy-exempt: the owner's wording, capitals included (2026-12-12).
            text: `You save the Recovery Code, and ${keeper} does NOT keep a copy. IMPORTANT: If you lose the Recovery Code and every unlocked device, nobody can open your synced graphs for you.`,
        },
        stored: {
            label: `${keeper} stores the Recovery Code`,
            // copy-exempt: the owner's wording (2026-12-12), "if required to do so" included.
            text: `Every new device opens your synced graphs on sign in. ${keeper} keeps the Recovery Code, so ${administratorsOf(keeper)} could read synced graph data if required to do so.`,
        },
    }
}

/** Where the code is kept now, as Sync settings says it. */
export function storageStateCopy(storage: RecoveryCodeStorage, keeper: string): string {
    return storage === 'stored' ? `${keeper} stores your Recovery Code.` : 'You keep your Recovery Code yourself.'
}

/** When the stored code was last read, as Sync settings says it. `lastReadAt` is an ISO 8601 timestamp. */
export function storedCodeReadCopy(lastReadAt: string | null, locale?: string): string {
    if (!lastReadAt) return 'The stored Recovery Code has not been read yet.'
    const when = new Date(lastReadAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
    return `The stored Recovery Code was last read on ${when}.`
}

/** Why the stored code did not unlock this device, for the unlock dialog that opens instead. */
export function storedCodeProblemCopy(problem: 'out-of-date' | 'unavailable', serverName: string): string {
    return problem === 'out-of-date'
        ? `The Recovery Code that ${serverName} stores no longer unlocks your Encryption Keys. Unlock from another device, or with the Recovery Code you saved last.`
        : `${serverName} cannot open the Recovery Code it stores. Unlock from another device, or with a Recovery Code you saved.`
}
