import { SESSION_ENDED_MESSAGE } from '../navigation/sign-in-path'

/** The part of a Better Auth client error the Account page reads. */
export interface AccountFailure {
    status?: number
    code?: string
    message?: string
}

/**
 * Codes Better Auth answers with a 401 that refuse what the person typed, not the session behind
 * the page: a wrong authenticator or backup code. Every other 401 the page can meet means the
 * session has ended.
 */
const REFUSED_INPUT_CODES: ReadonlySet<string> = new Set(['INVALID_CODE', 'INVALID_BACKUP_CODE'])

export const WRONG_AUTHENTICATOR_CODE_MESSAGE = "That code isn't right. Enter the code your authenticator app shows now."

/**
 * The message for a failed request on the Account page. A 401 means the session behind the page has
 * ended, signed out in another tab or expired: no retry here can succeed, so the banner offers
 * sign-in instead. A 401 for a refused code is the exception, since the session is still good.
 */
export function accountFailureMessage(error: AccountFailure | null | undefined, fallback: string): string {
    if (error?.status === 401 && !REFUSED_INPUT_CODES.has(error.code ?? '')) return SESSION_ENDED_MESSAGE
    return error?.message ?? fallback
}

/**
 * Where the code step of turning on two-factor authentication says why a code was refused, and
 * what it says. A wrong code is said at the field, which keeps what was typed for the next try; an
 * ended session, a lockout or anything else goes in the step's banner.
 *
 * With the page's session gone, Better Auth looks for a sign-in waiting on its code instead and
 * answers that there is none (INVALID_TWO_FACTOR_COOKIE, a 401), so that reads as an ended session.
 */
export function authenticatorCodeFailure(error: AccountFailure | null | undefined): { at: 'field' | 'banner'; message: string } {
    if (error?.code === 'INVALID_CODE') return { at: 'field', message: WRONG_AUTHENTICATOR_CODE_MESSAGE }
    return { at: 'banner', message: accountFailureMessage(error, WRONG_AUTHENTICATOR_CODE_MESSAGE) }
}
