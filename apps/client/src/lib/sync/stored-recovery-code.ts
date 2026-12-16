/**
 * The Client's side of a Stored Recovery Code (ADR 0237): what a key write says about the code,
 * and unlocking a device with the code the Sync Server keeps.
 *
 * A person chooses, each time a Recovery Code is issued, between saving it and having the Sync
 * Server store it. The choice travels in the signed key write that makes the code the working one,
 * so the server stores or deletes its copy in the transaction that writes the vault, and a stored
 * code always opens the vault beside it.
 */
import {
    PUBLIC_DOCS_URL,
    RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE,
    type StoredRecoveryCodeSigned,
    type SyncAccountSummary,
} from '@appsoftwareltd/etherpk-shared'
import { RecoveryCodeError, sha256, utf8 } from '#lib/crypto/index.js'
import { NoVaultError, openVaultWithRecoveryCode } from './recovery-unlock'
import { SyncApiError, type SyncApi } from './sync-api'

/** Where a Recovery Code is kept: `saved` by the person, or `stored` by the Sync Server. */
export type RecoveryCodeStorage = 'saved' | 'stored'

/** The user docs page every in-app mention of a stored Recovery Code links to. */
export const STORED_RECOVERY_CODE_URL = `${PUBLIC_DOCS_URL}/stored-recovery-code`

/** The text of that link, wherever it is shown. */
export const STORED_RECOVERY_CODE_LINK = 'How storing the Recovery Code works'

/**
 * Who stores the code, as the interface names them: EtherPK on Managed Sync, and the server by
 * its name (`syncServerName`) anywhere else, where EtherPK the service holds nothing.
 */
export function recoveryCodeKeeper(account: Pick<SyncAccountSummary, 'authentication'>, serverName: string): string {
    return account.authentication.mode === 'managed' ? 'EtherPK' : serverName
}

/** The choice a person is offered when a Recovery Code is issued on a server that stores codes. */
export interface RecoveryCodeStorageOffer {
    /** Who would store the code (`recoveryCodeKeeper`). */
    keeper: string
    /** Where the account's code is kept now, or null for an account that has no code yet. */
    current: RecoveryCodeStorage | null
}

/**
 * The offer for this account, or undefined when its Sync Server stores no Recovery Codes: an older
 * server, or one whose administrator has set no storage key. Key writes then say nothing about a
 * stored code (`storedRecoveryCodeRequest`).
 */
export function recoveryCodeStorageOffer(
    account: Pick<SyncAccountSummary, 'authentication' | 'recoveryCodeStorage'> | null,
    serverName: string,
    hasCode: boolean,
): RecoveryCodeStorageOffer | undefined {
    const storage = account?.recoveryCodeStorage
    if (!account || !storage?.available) return undefined
    return { keeper: recoveryCodeKeeper(account, serverName), current: hasCode ? (storage.stored ? 'stored' : 'saved') : null }
}

/** What a key write asks the server to do with the stored code: store this one, delete it, or nothing. */
export type StoredRecoveryCodeRequest = string | null | undefined

/**
 * The stored-code part of a key write that makes `code` the working Recovery Code. `stored` sends
 * the code for the server to keep. `saved` tells the server to delete any code it keeps. With no
 * choice the write says nothing, which is what a Sync Server from before stored codes needs: it
 * refuses a signature that covers a field it does not know.
 */
export function storedRecoveryCodeRequest(code: string, storage: RecoveryCodeStorage | undefined): StoredRecoveryCodeRequest {
    if (storage === 'stored') return code
    if (storage === 'saved') return null
    return undefined
}

/** The request as the write's signature covers it (`keyWriteTranscript`, `keyReplaceTranscript`). */
export async function signedStoredRecoveryCode(request: StoredRecoveryCodeRequest): Promise<StoredRecoveryCodeSigned | null> {
    if (request === undefined) return null
    if (request === null) return 'delete'
    return { codeHash: await sha256(utf8(request)) }
}

export type StoredRecoveryCodeUnlock =
    /** The stored code opened the vault. Cache `vaultKey`, as an unlock with a typed code does. */
    | { outcome: 'unlocked'; vaultKey: Uint8Array }
    /**
     * `none`: the server keeps no code for this account, or does not give one to this sign-in.
     * `out-of-date`: it keeps one that does not open the vault. `unavailable`: it keeps one it
     * cannot open itself. The device then unlocks as it does without a stored code.
     */
    | { outcome: 'none' | 'out-of-date' | 'unavailable' }

/**
 * Open the account's vault with the Recovery Code the Sync Server stores, checked against the
 * vault as a typed code is (`openVaultWithRecoveryCode`): nothing is handed back unless the vault
 * opened. Rejects only when the server could not be reached or the sign-in was refused, which
 * says nothing about the code.
 */
export async function openVaultWithStoredRecoveryCode(api: Pick<SyncApi, 'getVault' | 'getStoredRecoveryCode'>): Promise<StoredRecoveryCodeUnlock> {
    const first = await readStoredCode(api)
    if (typeof first !== 'string') return first
    const opened = await openWith(api, first)
    if (opened.outcome !== 'out-of-date') return opened
    // The code and the vault are two reads. Another device may have changed the code between
    // them, so the code is read once more before it is called out of date.
    const second = await readStoredCode(api)
    if (typeof second !== 'string') return second
    // The same code again: it is the one on record, and it does not open the vault.
    return second === first ? opened : openWith(api, second)
}

/** The code the server stores, or why there is none to try. Rejects when the server cannot be reached. */
async function readStoredCode(api: Pick<SyncApi, 'getStoredRecoveryCode'>): Promise<string | { outcome: 'none' | 'unavailable' }> {
    try {
        return (await api.getStoredRecoveryCode())?.code ?? { outcome: 'none' }
    } catch (error) {
        if (error instanceof SyncApiError && error.code === RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE) return { outcome: 'unavailable' }
        // This sign-in is not one the server gives a stored code to. The person unlocks another way.
        if (error instanceof SyncApiError && error.status === 403) return { outcome: 'none' }
        throw error
    }
}

/** Open the vault with `code`, as a typed code is checked: unlocked, or the code is out of date, or there is no vault. */
async function openWith(api: Pick<SyncApi, 'getVault'>, code: string): Promise<StoredRecoveryCodeUnlock> {
    try {
        return { outcome: 'unlocked', vaultKey: await openVaultWithRecoveryCode(api, code) }
    } catch (error) {
        if (error instanceof RecoveryCodeError) return { outcome: 'out-of-date' }
        if (error instanceof NoVaultError) return { outcome: 'none' }
        throw error
    }
}
