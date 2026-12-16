/**
 * The agents signed in to one Sync Server, as the Agents tab lists them: each is an Agent Token a
 * Headless Client got from an Agent Setup Code (ADR 0132). The list is where a person cuts off an
 * agent on a device they can no longer reach, so each row says enough to tell a stale token from
 * one in use. Only a server this device is signed in to can be asked: a device that holds an
 * access token for a server may not list or revoke tokens with it.
 */
import { timeAgo } from '@appsoftwareltd/etherpk-shared'

import { SyncApiError, type AccessTokenRecord } from '../sync-api'

export type { AccessTokenRecord }

/** What the list needs from the server it is about: both reject with a `SyncApiError`. */
export interface AgentTokensAccess {
    list: () => Promise<AccessTokenRecord[]>
    revoke: (id: string) => Promise<void>
}

/** The agents' tokens among an account's tokens, newest first. */
export function agentTokensOf(tokens: readonly AccessTokenRecord[]): AccessTokenRecord[] {
    return tokens
        .filter((token) => token.kind === 'agent')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

const DAY: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' }

/** When the token was made and last used, measured from when the list was read. */
export function describeAgentTokenUse(
    token: Pick<AccessTokenRecord, 'createdAt' | 'lastUsedAt'>,
    now: Date,
    locale?: string,
): string {
    const created = new Date(token.createdAt).toLocaleDateString(locale, DAY)
    const used = token.lastUsedAt === null ? 'Never used' : `Last used ${timeAgo(new Date(token.lastUsedAt), now, locale)}`
    return `Created ${created} · ${used}`
}

/** The day an unused token stops working, or null for one that has no such day. */
export function describeAgentTokenExpiry(token: Pick<AccessTokenRecord, 'expiresAt'>, locale?: string): string | null {
    if (token.expiresAt === null) return null
    return `Expires ${new Date(token.expiresAt).toLocaleDateString(locale, DAY)} unless the agent uses it before then`
}

/**
 * The server had no such token to revoke: it was revoked from another device or tab since the list
 * was read. What was asked for has happened, so the row goes and nothing is reported as a failure.
 */
export function wasAlreadyRevoked(error: unknown): boolean {
    return error instanceof SyncApiError && error.status === 404
}

/** Why a revoke did not happen, and what to do: said on the agent's own row. */
export function revokeFailureMessage(token: Pick<AccessTokenRecord, 'name'>, error: unknown): string {
    const stillSignedIn = `"${token.name}" is still signed in because`
    if (!(error instanceof SyncApiError)) {
        return `${stillSignedIn} the Sync Server could not be reached. Check your connection and try again.`
    }
    if (error.status === 401) return `${stillSignedIn} your sign-in has ended. Sign in again, then revoke the agent.`
    return `${stillSignedIn} the request failed. Try again.`
}
