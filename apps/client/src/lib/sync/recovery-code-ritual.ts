/**
 * The Recovery Code ritual for keys created outside the Dashboard: a workspace that opens a
 * synced graph on an account with no keys creates them, and the person must be given the code, or
 * the choice to have the Sync Server store it (ADR 0237), before anything is written (ADR 0029).
 *
 * It goes through the prompt the app shell hosts (`recovery-code-prompt.ts`), as every other
 * ritual does, so the choice, the save step and the deferred write are the same everywhere.
 */
import type { SyncAccountSummary } from '@appsoftwareltd/etherpk-shared'
import { promptRecoveryCode } from './recovery-code-prompt'
import { recoveryCodeStorageOffer, type RecoveryCodeStorage } from './stored-recovery-code'
import type { SyncApi } from './sync-api'
import { syncServerName } from './sync-connection'

/**
 * Show a first Recovery Code for the account on `serverOrigin`, and run `commit` once the person
 * has saved it or chosen to have the server store it. Resolves when the commit has succeeded, and
 * rejects with what the commit threw. A first code has no way out: nothing exists until it is
 * answered, and closing the tab leaves the account as it was.
 */
export async function runFirstRecoveryCodeRitual(
    api: Pick<SyncApi, 'me'>,
    serverOrigin: string,
    code: string,
    commit: (storage?: RecoveryCodeStorage) => Promise<void>,
): Promise<void> {
    // The account says whether this server stores codes, and names the account for the saved file.
    // When it cannot be read the person saves the code, which every server accepts, and the commit
    // that follows reports a server that cannot be reached.
    let account: SyncAccountSummary | null = null
    try {
        account = await api.me()
    } catch (error) {
        console.warn('[keys] could not read the account before showing its Recovery Code', error)
    }
    await new Promise<void>((resolve, reject) => {
        promptRecoveryCode({
            code,
            arrival: 'first',
            serverOrigin,
            account: account?.principal.email ?? null,
            storage: recoveryCodeStorageOffer(account, syncServerName(serverOrigin), false),
            commit,
            then: (error) => (error ? reject(error) : resolve()),
        })
    })
}
