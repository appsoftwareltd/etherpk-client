import { RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE } from '@appsoftwareltd/etherpk-shared'
import { describe, expect, it } from 'vitest'
import { bytesEqual, deriveVaultWrapKey, generateRecoveryCode, openVault } from '#lib/crypto/index.js'
import { prepareKeyReplacement } from './key-replacement'
import { createAccountKeys, ensureGraphKeys, regenerateRecoveryCode } from './keys'
import { openVaultWithRecoveryCode } from './recovery-unlock'
import { openVaultWithStoredRecoveryCode, recoveryCodeStorageOffer, signedStoredRecoveryCode, storedRecoveryCodeRequest } from './stored-recovery-code'
import { SyncApiError } from './sync-api'
import { createFakeSyncServer, seedAccount, type FakeSyncServer } from './testing/fake-sync-server'

const ACCOUNT = 'account-1'

/** An account whose keys were created with the Sync Server storing the Recovery Code. */
async function storingAccount(server: FakeSyncServer = createFakeSyncServer()) {
    const api = server.apiFor(ACCOUNT)
    const created = await createAccountKeys(api)
    await created.commit('stored')
    return { server, api, code: created.recoveryCode, deviceKey: created.deviceKey }
}

/** An account whose keys were created with the person saving the Recovery Code. */
async function savingAccount(server: FakeSyncServer = createFakeSyncServer()) {
    const code = generateRecoveryCode()
    const seed = await seedAccount(server, ACCOUNT, { wrapKey: await deriveVaultWrapKey(code) })
    return { server, api: seed.api, code, deviceKey: seed.vaultKey }
}

const opens = async (api: Parameters<typeof openVaultWithRecoveryCode>[0], code: string) =>
    openVaultWithRecoveryCode(api, code).then(
        () => true,
        () => false,
    )

describe('what a key write says about the stored code', () => {
    it('sends the code to store, null to delete, and nothing when there is no choice', () => {
        expect(storedRecoveryCodeRequest('EPK1-A', 'stored')).toBe('EPK1-A')
        expect(storedRecoveryCodeRequest('EPK1-A', 'saved')).toBeNull()
        expect(storedRecoveryCodeRequest('EPK1-A', undefined)).toBeUndefined()
    })

    it('signs a store by the hash of the code, a delete by name, and nothing as nothing', async () => {
        expect(await signedStoredRecoveryCode(undefined)).toBeNull()
        expect(await signedStoredRecoveryCode(null)).toBe('delete')
        const signed = await signedStoredRecoveryCode('EPK1-A')
        expect(signed).toMatchObject({ codeHash: expect.any(Uint8Array) })
        expect(JSON.stringify(signed)).not.toContain('EPK1-A')
    })
})

describe('creating Encryption Keys', () => {
    it('has the Sync Server store the code in the write that creates the vault', async () => {
        const { server, code } = await storingAccount()

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(code)
        expect(server.accounts.get(ACCOUNT)!.vault).not.toBeNull()
    })

    it('stores nothing when the person saves the code, or is given no choice', async () => {
        for (const storage of ['saved', undefined] as const) {
            const server = createFakeSyncServer()
            const created = await createAccountKeys(server.apiFor(ACCOUNT))

            await created.commit(storage)

            expect(server.storedRecoveryCode(ACCOUNT)).toBeNull()
            expect(server.accounts.get(ACCOUNT)!.vault).not.toBeNull()
        }
    })

    it('writes no vault when the server cannot store the code, so no account is left with a code nobody holds', async () => {
        const server = createFakeSyncServer({ recoveryCodeStorage: false })
        const created = await createAccountKeys(server.apiFor(ACCOUNT))

        const refused = await created.commit('stored').catch((error: unknown) => error)

        expect(refused).toBeInstanceOf(SyncApiError)
        expect((refused as SyncApiError).code).toBe(RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE)
        expect(server.accounts.get(ACCOUNT)!.vault).toBeNull()
        expect(server.published(ACCOUNT)).toBeNull()
    })

    it('stores the code of an account whose first keys are made with its first graph', async () => {
        const server = createFakeSyncServer()
        const result = await ensureGraphKeys(server.apiFor(ACCOUNT), 'g1', async () => {
            throw new Error('a fresh account holds no key to ask for')
        })

        await result.commit('stored')

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(result.recoveryCodeJustGenerated)
    })
})

describe('unlocking a device with the stored code', () => {
    it('opens the vault and hands back the vault key the first device holds', async () => {
        const { api, deviceKey } = await storingAccount()

        const unlock = await openVaultWithStoredRecoveryCode(api)

        expect(unlock.outcome).toBe('unlocked')
        expect(unlock.outcome === 'unlocked' && bytesEqual(unlock.vaultKey, deviceKey)).toBe(true)
    })

    it('records the read, which the account then sees', async () => {
        const { api } = await storingAccount()
        expect((await api.me()).recoveryCodeStorage).toEqual({ available: true, stored: true, lastReadAt: null })

        await openVaultWithStoredRecoveryCode(api)

        expect((await api.me()).recoveryCodeStorage?.lastReadAt).toMatch(/^\d{4}-/)
    })

    it('finds none for an account that saved its code, and none for an account with no keys', async () => {
        const { api } = await savingAccount()
        const fresh = createFakeSyncServer().apiFor(ACCOUNT)

        expect(await openVaultWithStoredRecoveryCode(api)).toEqual({ outcome: 'none' })
        expect(await openVaultWithStoredRecoveryCode(fresh)).toEqual({ outcome: 'none' })
    })

    it('finds none when the server keeps the code from this sign-in', async () => {
        const { server, api } = await storingAccount()
        server.refuseStoredRecoveryCode(ACCOUNT)

        expect(await openVaultWithStoredRecoveryCode(api)).toEqual({ outcome: 'none' })
    })

    it('says the stored code is out of date when it does not open the vault, and hands back no key', async () => {
        const { server, api } = await savingAccount()
        server.storeRecoveryCodeUnchecked(ACCOUNT, generateRecoveryCode())

        expect(await openVaultWithStoredRecoveryCode(api)).toEqual({ outcome: 'out-of-date' })
    })

    it('says storage is unavailable when the server cannot open the code it stored', async () => {
        const { server, api } = await storingAccount()
        server.loseStorageKey()

        expect(await openVaultWithStoredRecoveryCode(api)).toEqual({ outcome: 'unavailable' })
    })

    it('reads the code again when another device changed it between the two reads, and unlocks with the new one', async () => {
        const { api, deviceKey } = await storingAccount()
        const earlier = generateRecoveryCode()
        let reads = 0
        // The first read answers with the code another device has just retired.
        const racing = {
            ...api,
            getStoredRecoveryCode: async () => (reads++ === 0 ? { code: earlier, lastReadAt: null } : api.getStoredRecoveryCode()),
        }

        const unlock = await openVaultWithStoredRecoveryCode(racing)

        expect(reads).toBe(2)
        expect(unlock.outcome === 'unlocked' && bytesEqual(unlock.vaultKey, deviceKey)).toBe(true)
    })

    it('reads an out-of-date code twice and no more', async () => {
        const { server, api } = await savingAccount()
        server.storeRecoveryCodeUnchecked(ACCOUNT, generateRecoveryCode())
        let reads = 0
        const counting = { ...api, getStoredRecoveryCode: async () => (reads++, api.getStoredRecoveryCode()) }

        expect(await openVaultWithStoredRecoveryCode(counting)).toEqual({ outcome: 'out-of-date' })
        expect(reads).toBe(2)
    })

    it('rejects when the server cannot be reached, which says nothing about the code', async () => {
        const { api } = await storingAccount()
        const offline = { ...api, getStoredRecoveryCode: async () => Promise.reject(new TypeError('Failed to fetch')) }

        await expect(openVaultWithStoredRecoveryCode(offline)).rejects.toThrow('Failed to fetch')
    })
})

describe('changing where the code is kept', () => {
    it('from saved to stored: the new code is stored, opens the vault, and the saved code stops working', async () => {
        const { server, api, code: saved, deviceKey } = await savingAccount()
        const prepared = await regenerateRecoveryCode(api, deviceKey)

        // Nothing changes until the commit: the saved code works and the server stores none.
        expect(server.storedRecoveryCode(ACCOUNT)).toBeNull()
        expect(await opens(api, saved)).toBe(true)

        await prepared.commit('stored')

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(prepared.code)
        expect(await opens(api, saved)).toBe(false)
        expect((await openVaultWithStoredRecoveryCode(api)).outcome).toBe('unlocked')
    })

    it('from stored to saved: the stored code works until the commit, and the server keeps none after', async () => {
        const { server, api, code: stored, deviceKey } = await storingAccount()
        const prepared = await regenerateRecoveryCode(api, deviceKey)

        // The person has not confirmed saving the new code yet. Walking away here changes nothing.
        expect(server.storedRecoveryCode(ACCOUNT)).toBe(stored)
        expect((await openVaultWithStoredRecoveryCode(api)).outcome).toBe('unlocked')

        await prepared.commit('saved')

        expect(server.storedRecoveryCode(ACCOUNT)).toBeNull()
        expect(await opens(api, prepared.code)).toBe(true)
        expect(await opens(api, stored)).toBe(false)
    })

    it('keeps every unlocked device unlocked through either change', async () => {
        const { api, deviceKey } = await savingAccount()

        await (await regenerateRecoveryCode(api, deviceKey)).commit('stored')
        await (await regenerateRecoveryCode(api, deviceKey)).commit('saved')

        const vault = (await api.getVault())!
        await expect(openVault(Buffer.from(vault.vault, 'base64url'), deviceKey)).resolves.toBeDefined()
    })

    it('a regenerate that keeps the code stored replaces the stored code with the new one', async () => {
        const { server, api, code: first, deviceKey } = await storingAccount()
        const prepared = await regenerateRecoveryCode(api, deviceKey)

        await prepared.commit('stored')

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(prepared.code)
        expect(prepared.code).not.toBe(first)
    })

    it('a regenerate from a Client that knows nothing of stored codes leaves the account with a saved code', async () => {
        const { server, api, deviceKey } = await storingAccount()
        const prepared = await regenerateRecoveryCode(api, deviceKey)

        // No choice: the write says nothing about the stored code, as every earlier Client's does.
        await prepared.commit()

        expect(server.storedRecoveryCode(ACCOUNT)).toBeNull()
        expect(await opens(api, prepared.code)).toBe(true)
    })

    it('stores the code on screen when another device writes the vault during the change', async () => {
        const { server, api, deviceKey } = await savingAccount()
        const prepared = await regenerateRecoveryCode(api, deviceKey)
        // Another device adds a graph's key while the choice screen is open.
        await ensureGraphKeys(server.apiFor(ACCOUNT), 'g-other', async () => deviceKey, { newGraph: true })

        await prepared.commit('stored')

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(prepared.code)
        const unlock = await openVaultWithStoredRecoveryCode(api)
        expect(unlock.outcome).toBe('unlocked')
        const vault = (await api.getVault())!
        expect((await openVault(Buffer.from(vault.vault, 'base64url'), deviceKey)).vault.keyrings.map((k) => k.graphId)).toContain('g-other')
    })

    it('leaves the saved code working when the server cannot store the new one', async () => {
        const { server, api, code: saved, deviceKey } = await savingAccount()
        const prepared = await regenerateRecoveryCode(api, deviceKey)
        server.setRecoveryCodeStorage(false)

        await expect(prepared.commit('stored')).rejects.toMatchObject({ code: RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE })

        expect(await opens(api, saved)).toBe(true)
        expect(await prepared.activeVaultKey()).toBeNull()
    })
})

describe('a write that leaves the code alone', () => {
    it('keeps the stored code, and the code still opens the vault it now sits beside', async () => {
        const { server, api, code, deviceKey } = await storingAccount()

        await ensureGraphKeys(api, 'g2', async () => deviceKey, { newGraph: true })

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(code)
        expect((await openVaultWithStoredRecoveryCode(api)).outcome).toBe('unlocked')
    })
})

describe('replacing Encryption Keys', () => {
    it('stores the new code with the replacement when the person chose storage', async () => {
        const { server, api, code: old, deviceKey } = await storingAccount()
        const prepared = await prepareKeyReplacement(api, deviceKey)

        const replaced = await prepared.commit('stored')

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(prepared.code)
        expect(prepared.code).not.toBe(old)
        const unlock = await openVaultWithStoredRecoveryCode(api)
        expect(unlock.outcome === 'unlocked' && bytesEqual(unlock.vaultKey, replaced.vaultKey)).toBe(true)
    })

    it('deletes the stored code when the person saves the new one, or is given no choice', async () => {
        for (const storage of ['saved', undefined] as const) {
            const { server, api, deviceKey } = await storingAccount()
            const prepared = await prepareKeyReplacement(api, deviceKey)

            await prepared.commit(storage)

            expect(server.storedRecoveryCode(ACCOUNT)).toBeNull()
            expect(await opens(api, prepared.code)).toBe(true)
        }
    })

    it('keeps the stored code and the keys when the server cannot store the new code', async () => {
        const { server, api, code, deviceKey } = await storingAccount()
        const prepared = await prepareKeyReplacement(api, deviceKey)
        server.setRecoveryCodeStorage(false)

        await expect(prepared.commit('stored')).rejects.toMatchObject({ code: RECOVERY_CODE_STORAGE_UNAVAILABLE_CODE })

        expect(server.storedRecoveryCode(ACCOUNT)).toBe(code)
        expect(await opens(api, code)).toBe(true)
    })
})

describe('the choice a person is offered', () => {
    const account = (mode: 'managed' | 'standalone', recoveryCodeStorage?: { available: boolean; stored: boolean; lastReadAt: string | null }) =>
        ({ authentication: mode === 'managed' ? { mode, method: 'oidc' as const } : { mode, method: 'pat' as const }, recoveryCodeStorage })

    it('names EtherPK as the keeper on Managed Sync and the host on a self-hosted server', () => {
        const storage = { available: true, stored: false, lastReadAt: null }

        expect(recoveryCodeStorageOffer(account('managed', storage), 'sync.etherpk.com', true)?.keeper).toBe('EtherPK')
        expect(recoveryCodeStorageOffer(account('standalone', storage), 'sync.example.com', true)?.keeper).toBe('sync.example.com')
    })

    it('says where the code is kept now, and nothing for an account with no code yet', () => {
        expect(recoveryCodeStorageOffer(account('managed', { available: true, stored: true, lastReadAt: null }), 'h', true)?.current).toBe('stored')
        expect(recoveryCodeStorageOffer(account('managed', { available: true, stored: false, lastReadAt: null }), 'h', true)?.current).toBe('saved')
        expect(recoveryCodeStorageOffer(account('managed', { available: true, stored: false, lastReadAt: null }), 'h', false)?.current).toBeNull()
    })

    it('is not made by a server that stores no codes, an older server, or before the account is known', () => {
        expect(recoveryCodeStorageOffer(account('standalone', { available: false, stored: false, lastReadAt: null }), 'h', true)).toBeUndefined()
        expect(recoveryCodeStorageOffer(account('standalone'), 'h', true)).toBeUndefined()
        expect(recoveryCodeStorageOffer(null, 'h', true)).toBeUndefined()
    })
})
