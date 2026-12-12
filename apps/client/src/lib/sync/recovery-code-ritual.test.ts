import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelRecoveryCode, confirmRecoveryCode, getRecoveryCodePrompt, type PendingRecoveryCode } from './recovery-code-prompt'
import { runFirstRecoveryCodeRitual } from './recovery-code-ritual'
import type { SyncApi } from './sync-api'

const ORIGIN = 'https://sync.example.com'
const CODE = 'EPK1-4R9TN-0WXA2-JH6MK-P3VZE-C58DQF'

/** An account as `/me` answers, on a server that does or does not store Recovery Codes. */
const accountOn = (available: boolean | undefined) =>
    ({
        me: async () => ({
            principal: { id: '11111111-1111-4111-8111-111111111111', email: 'garden@example.com', name: null, image: null },
            authentication: { mode: 'standalone', method: 'pat' },
            ...(available === undefined ? {} : { recoveryCodeStorage: { available, stored: false, lastReadAt: null } }),
        }),
    }) as unknown as Pick<SyncApi, 'me'>

/**
 * The prompt, once the ritual has read the account and raised it. Wrapped, because the prompt has
 * a `then` of its own and an `await` would call it as a promise's.
 */
async function raised(): Promise<{ prompt: PendingRecoveryCode }> {
    await vi.waitFor(() => expect(getRecoveryCodePrompt().code).not.toBeNull())
    return { prompt: getRecoveryCodePrompt() as PendingRecoveryCode }
}

afterEach(() => cancelRecoveryCode())

describe('the Recovery Code ritual for keys a workspace creates', () => {
    it('offers the choice with nothing chosen on a server that stores codes, and writes nothing until it is answered', async () => {
        const commit = vi.fn(async () => {})
        const done = runFirstRecoveryCodeRitual(accountOn(true), ORIGIN, CODE, commit)

        const { prompt } = await raised()

        expect(prompt).toMatchObject({ code: CODE, arrival: 'first', serverOrigin: ORIGIN, account: 'garden@example.com' })
        expect(prompt.storage).toEqual({ keeper: 'sync.example.com', current: null })
        expect(prompt.cancel).toBeUndefined()
        expect(commit).not.toHaveBeenCalled()

        await confirmRecoveryCode('stored')
        await done
        expect(commit).toHaveBeenCalledWith('stored')
    })

    it.each([
        ['has no storage key', false],
        ['is from before stored codes', undefined],
    ])('offers no choice on a server that %s: the person saves the code', async (_, available) => {
        const commit = vi.fn(async () => {})
        const done = runFirstRecoveryCodeRitual(accountOn(available), ORIGIN, CODE, commit)

        expect((await raised()).prompt.storage).toBeUndefined()

        await confirmRecoveryCode()
        await done
        expect(commit).toHaveBeenCalledWith(undefined)
    })

    it('still shows the code to save when the account cannot be read', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const offline = { me: async () => Promise.reject(new TypeError('Failed to fetch')) } as unknown as Pick<SyncApi, 'me'>
        const done = runFirstRecoveryCodeRitual(offline, ORIGIN, CODE, async () => {})

        const { prompt } = await raised()

        expect(prompt.storage).toBeUndefined()
        expect(prompt.account).toBeNull()
        await confirmRecoveryCode()
        await done
        warn.mockRestore()
    })

    it('rejects with what the commit threw, so the caller reports it', async () => {
        const refused = new Error('the write was refused')
        const done = runFirstRecoveryCodeRitual(accountOn(true), ORIGIN, CODE, async () => Promise.reject(refused))
        await raised()

        await confirmRecoveryCode('saved')

        await expect(done).rejects.toBe(refused)
    })
})
