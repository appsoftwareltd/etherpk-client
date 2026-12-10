import { describe, expect, it } from 'vitest'
import { SESSION_ENDED_MESSAGE } from '../navigation/sign-in-path'
import { accountFailureMessage, authenticatorCodeFailure, WRONG_AUTHENTICATOR_CODE_MESSAGE } from './account-failure'

describe('account page failures', () => {
    // Better Auth answers a request whose session has gone with a bare 401.
    it('says the session has ended for a 401 that names no refused input', () => {
        expect(accountFailureMessage({ status: 401, message: 'Unauthorized' }, 'Try again.')).toBe(SESSION_ENDED_MESSAGE)
        expect(accountFailureMessage({ status: 401, code: 'UNAUTHORIZED' }, 'Try again.')).toBe(SESSION_ENDED_MESSAGE)
    })

    // A wrong authenticator code is a 401 too (INVALID_CODE), with the session still good.
    it('does not take a refused code for an ended session', () => {
        expect(accountFailureMessage({ status: 401, code: 'INVALID_CODE', message: 'Invalid code' }, 'Try again.')).not.toBe(SESSION_ENDED_MESSAGE)
        expect(accountFailureMessage({ status: 401, code: 'INVALID_BACKUP_CODE', message: 'Invalid backup code' }, 'Try again.')).not.toBe(SESSION_ENDED_MESSAGE)
    })

    it("gives the server's message, or the fallback, for anything else", () => {
        expect(accountFailureMessage({ status: 400, message: 'Password too short' }, 'Try again.')).toBe('Password too short')
        expect(accountFailureMessage({ status: 500 }, 'Try again.')).toBe('Try again.')
        expect(accountFailureMessage(null, 'Try again.')).toBe('Try again.')
    })
})

describe('a code refused while turning on two-factor authentication', () => {
    it('asks for the code the app shows now, at the field', () => {
        expect(authenticatorCodeFailure({ status: 401, code: 'INVALID_CODE', message: 'Invalid code' })).toEqual({
            at: 'field',
            message: "That code isn't right. Enter the code your authenticator app shows now.",
        })
        expect(WRONG_AUTHENTICATOR_CODE_MESSAGE).toBe("That code isn't right. Enter the code your authenticator app shows now.")
    })

    // With the session gone Better Auth looks for a pending sign-in instead, and answers that it
    // has none (INVALID_TWO_FACTOR_COOKIE): the page's session has ended.
    it('keeps the ended-session message for an ended session', () => {
        expect(authenticatorCodeFailure({ status: 401, code: 'INVALID_TWO_FACTOR_COOKIE', message: 'Invalid two factor cookie' })).toEqual({
            at: 'banner',
            message: SESSION_ENDED_MESSAGE,
        })
        expect(authenticatorCodeFailure({ status: 401 })).toEqual({ at: 'banner', message: SESSION_ENDED_MESSAGE })
    })

    it("shows any other refusal in the step's banner", () => {
        expect(authenticatorCodeFailure({ status: 429, code: 'ACCOUNT_TEMPORARILY_LOCKED', message: 'Locked for a while' })).toEqual({
            at: 'banner',
            message: 'Locked for a while',
        })
    })
})
