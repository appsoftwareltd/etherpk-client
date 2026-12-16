import { describe, expect, it } from 'vitest'

import { describeConnectionCheckFailure, managedSyncAddressError } from './connection-check'
import { SyncApiError } from './sync-api'

const SERVER = 'https://sync.example.com/'

describe('describeConnectionCheckFailure', () => {
    it('puts a refused token at the token field, with where to make a new one', () => {
        expect(describeConnectionCheckFailure(new SyncApiError('Unauthorized', 401), SERVER)).toEqual({
            field: 'token',
            message: 'This server did not accept the token. It may be mistyped, expired, revoked or limited to some graphs. Create one for your whole account on the server\'s Access tokens page.',
            tokensUrl: 'https://sync.example.com/account/tokens',
        })
    })

    // The app's own address answers the account lookup with its 404 page, or a page that is not JSON.
    // A server that signs people in through an account service refuses every access token.
    it('says a server that takes no access token cannot be added, at the address field', () => {
        const refused = new SyncApiError('This Sync Server does not use access tokens.', 403, 'access_tokens_not_used')
        expect(describeConnectionCheckFailure(refused, 'https://sync.example.test')).toEqual({
            field: 'url',
            message: 'This Sync Server takes no access token, so it cannot be added here. People use it by signing in to the EtherPK app the server belongs to.',
        })
    })

    it('says an address that is not a Sync Server is not one', () => {
        const notAServer = {
            field: 'url',
            message: "That address is not an EtherPK Sync Server. Use the server's address, not the app's.",
        }
        expect(describeConnectionCheckFailure(new SyncApiError('HTTP 404', 404), SERVER)).toEqual(notAServer)
        expect(describeConnectionCheckFailure(new SyntaxError('Unexpected token <'), SERVER)).toEqual(notAServer)
    })

    it('says a server that cannot be reached could not be reached, at the address field', () => {
        expect(describeConnectionCheckFailure(new TypeError('Failed to fetch'), SERVER)).toEqual({
            field: 'url',
            message: 'Could not reach https://sync.example.com. Check the address and your connection. If both are right, ask the server\'s administrator whether it accepts connections from this app.',
        })
    })

    it('reports any other answer from the server at the address field', () => {
        const failure = describeConnectionCheckFailure(new SyncApiError('Service unavailable', 503), SERVER)
        expect(failure.field).toBe('url')
        expect(failure.message).not.toBe('')
    })
})

// Managed Sync takes no access token, so its address is refused at the field before anything is sent.
describe('managedSyncAddressError', () => {
    const MANAGED = 'https://sync.example.test'
    const MESSAGE = 'This address is Sync+, which takes no access token. Sign in to EtherPK to use Sync+.'

    it('refuses the Managed Sync address, however it is typed', () => {
        for (const typed of [MANAGED, `${MANAGED}/`, 'HTTPS://SYNC.EXAMPLE.TEST', `${MANAGED}/dashboard`, `${MANAGED}:443`]) {
            expect(managedSyncAddressError(typed, MANAGED), typed).toBe(MESSAGE)
        }
    })

    it('lets any other server through', () => {
        for (const typed of ['https://notes.example.org', 'http://localhost:5174', 'https://sync.example.test.evil.example', 'http://sync.example.test']) {
            expect(managedSyncAddressError(typed, MANAGED), typed).toBeNull()
        }
    })

    it('has nothing to refuse on a Client that offers no Managed Sync, or for an address it cannot read', () => {
        expect(managedSyncAddressError(MANAGED, null)).toBeNull()
        expect(managedSyncAddressError('not an address', MANAGED)).toBeNull()
        expect(managedSyncAddressError('', MANAGED)).toBeNull()
    })
})
