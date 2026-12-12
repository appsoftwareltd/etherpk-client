/**
 * The parts of a Stored Recovery Code (ADR 0237) that the Client and the Sync Server must agree
 * on: the shape of a code the server accepts, where the vault key's wrapping sits in a vault, and
 * the codes of the server's refusals.
 */

/**
 * A Recovery Code in the one form a Client writes it: `EPK1`, four groups of five and one of six,
 * in Crockford base32 (no I, L, O or U). The Sync Server stores nothing else, so a stored code
 * read back is always one the Client's own check accepts.
 */
export const RECOVERY_CODE_PATTERN = /^EPK1(?:-[0-9A-HJKMNP-TV-Z]{5}){4}-[0-9A-HJKMNP-TV-Z]{6}$/

/** Is this a Recovery Code in the form a Client writes it? */
export function isCanonicalRecoveryCode(value: unknown): value is string {
    return typeof value === 'string' && RECOVERY_CODE_PATTERN.test(value)
}

/** The server offers no Recovery Code storage, or holds stored codes that no key it has opens. */
export const RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE = 'recovery_code_storage_unavailable'

/** The credential behind the request is not one that may read a Stored Recovery Code. */
export const STORED_RECOVERY_CODE_REFUSED_CODE = 'stored_recovery_code_refused'

/** What a signed-in device learns about Recovery Code storage for its account. */
export interface RecoveryCodeStorageSummary {
    /** The server can store a Recovery Code: its storage key is set. */
    available: boolean
    /** The server holds a Recovery Code for this account. */
    stored: boolean
    /** When the stored code was last read, as an ISO 8601 timestamp, or null when it never was. */
    lastReadAt: string | null
}

const ENVELOPE_FAMILY = 1
/** Vault containers that carry the vault key wrapped apart from the content: v2 and v3. */
const VAULT_CONTAINER_KINDS: readonly number[] = [3, 5]
const VAULT_CONTAINER_HEADER = 4

/**
 * The wrapped vault key inside a vault: the bytes that change when the Recovery Code does, and
 * stay the same through every other write. The layout is the Client's (`crypto/vault.ts`): the
 * envelope family, the container kind, the wrapped key's length as a 16-bit big-endian integer,
 * then the wrapped key. Null for a vault from before containers, whose content is sealed under
 * the Recovery Code directly, and for anything this version does not know.
 *
 * The Sync Server compares this segment across a key write, and never opens it: a write that
 * changes it has changed the Recovery Code, so a code stored for the earlier one is out of date.
 */
export function vaultKeyWrapping(vault: Uint8Array): Uint8Array | null {
    if (vault.length < VAULT_CONTAINER_HEADER) return null
    if (vault[0] !== ENVELOPE_FAMILY || !VAULT_CONTAINER_KINDS.includes(vault[1])) return null
    const length = (vault[2] << 8) | vault[3]
    if (vault.length < VAULT_CONTAINER_HEADER + length) return null
    return vault.subarray(VAULT_CONTAINER_HEADER, VAULT_CONTAINER_HEADER + length)
}

/**
 * Did the Recovery Code that opens the vault change between these two vaults? True whenever the
 * answer cannot be read from both, since the caller acts on true by deleting a stored code that
 * may no longer open the vault.
 */
export function vaultKeyWrappingChanged(before: Uint8Array, after: Uint8Array): boolean {
    const was = vaultKeyWrapping(before)
    const is = vaultKeyWrapping(after)
    if (!was || !is || was.length !== is.length) return true
    for (let i = 0; i < was.length; i++) if (was[i] !== is[i]) return true
    return false
}
