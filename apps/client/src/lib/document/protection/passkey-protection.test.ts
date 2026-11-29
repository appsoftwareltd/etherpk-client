import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { type DeviceProtectionWrap, keyFingerprint, toBase64Url } from '#lib/crypto/index.js'

import {
    type DeviceWrapStore,
    type PasskeyCeremony,
    PasskeyUnsupportedError,
    PasskeyWithoutPrfError,
    boundPasskey,
    passkeyBindFailureMessage,
    passkeyNames,
    passkeyRpIdOf,
    decodeCredentialId,
    encodeCredentialId,
    enrolPasskey,
    indexedDbWrapStore,
    passkeyUnlockFailureMessage,
    prfEnabledOn,
    prfSalt,
    prfSecretOf,
    unbindPasskey,
    unlockWithPasskey,
} from './passkey-protection'

const KEY = new Uint8Array(32).fill(7)
const SECRET = new Uint8Array(32).fill(3)

/** A PublicKeyCredential stand-in carrying whatever extension results the test needs. */
function credential(results: unknown, rawId = new Uint8Array([1, 2, 3]).buffer): PublicKeyCredential {
    return { rawId, getClientExtensionResults: () => results } as unknown as PublicKeyCredential
}

function ceremonyYielding(secret: Uint8Array | null): PasskeyCeremony {
    return {
        create: async () => credential({ prf: { enabled: secret !== null } }),
        assert: async () =>
            credential({ prf: { results: secret ? { first: secret.buffer.slice(0) } : undefined } }),
    }
}

function memoryStore(): DeviceWrapStore & { peek: () => Map<string, DeviceProtectionWrap> } {
    const wraps = new Map<string, DeviceProtectionWrap>()
    return {
        read: async (graphId) => wraps.get(graphId) ?? null,
        write: async (graphId, wrap) => void wraps.set(graphId, wrap),
        clear: async (graphId) => void wraps.delete(graphId),
        peek: () => wraps,
    }
}

describe('the PRF salt', () => {
    it('is stable for one graph, so the same passkey derives the same secret every time', () => {
        expect(prfSalt('graph-1')).toEqual(prfSalt('graph-1'))
    })

    it('differs between graphs, so one device’s two graphs do not share a derived secret', () => {
        expect(prfSalt('graph-1')).not.toEqual(prfSalt('graph-2'))
    })
})

describe('reading the ceremony result', () => {
    it('returns the PRF output when the authenticator produced one', () => {
        const secret = prfSecretOf(credential({ prf: { results: { first: SECRET.buffer.slice(0) } } }))

        expect(toBase64Url(secret!)).toBe(toBase64Url(SECRET))
    })

    // There is no capability query for this — an authenticator without PRF announces itself only
    // by producing nothing, so a null result has to be a supported outcome rather than a crash.
    it('returns null when the authenticator has no PRF support', () => {
        expect(prfSecretOf(credential({}))).toBeNull()
        expect(prfSecretOf(null)).toBeNull()
    })

    it('reads the enabled flag from a freshly created credential', () => {
        expect(prfEnabledOn(credential({ prf: { enabled: true } }))).toBe(true)
        expect(prfEnabledOn(credential({ prf: {} }))).toBe(false)
        expect(prfEnabledOn(null)).toBe(false)
    })
})

describe('credential ids', () => {
    it('round-trip through the base64url form the wrap stores', () => {
        const raw = new Uint8Array([0, 1, 250, 255, 128]).buffer

        expect(decodeCredentialId(encodeCredentialId(raw))).toEqual(new Uint8Array(raw))
    })
})

describe('enrolling a passkey', () => {
    it('stores a wrap that opens the same Protection Key', async () => {
        const store = memoryStore()

        const wrap = await enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(SECRET), store })

        expect(wrap.fingerprint).toBe(toBase64Url(await keyFingerprint(KEY)))
        expect(store.peek().get('graph-1')).toEqual(wrap)
    })

    // Deriving the secret from an assertion rather than from creation is deliberate: `prf.eval` at
    // creation is honoured inconsistently, and a wrap built from a secret we cannot reproduce on
    // unlock is worse than no wrap at all.
    it('reads the secret from an assertion, not from the creation result', async () => {
        const assert = vi.fn(async () => credential({ prf: { results: { first: SECRET.buffer.slice(0) } } }))

        await enrolPasskey('graph-1', KEY, {
            ceremony: { create: async () => credential({ prf: { enabled: true } }), assert },
            store: memoryStore(),
        })

        expect(assert).toHaveBeenCalled()
    })

    // Google Password Manager lists a passkey it has just made only a moment later (measured on a
    // Pixel 8: not found at 0.2 s, found at 2 s), and the Android app asks it with "only what this
    // phone has now", which answers NotFoundError rather than offering security keys.
    it('waits for a passkey just made to appear before reading its secret, and asks again on NotFoundError only', async () => {
        const waits: number[] = []
        let tries = 0
        const assert = vi.fn(async () => {
            tries += 1
            if (tries < 3) throw new DOMException('No credentials available.', 'NotFoundError')
            return credential({ prf: { results: { first: SECRET.buffer.slice(0) } } })
        })
        const wrap = await enrolPasskey('graph-1', KEY, {
            ceremony: { create: async () => credential({ prf: { enabled: true } }), assert },
            store: memoryStore(),
            sleep: async (ms) => void waits.push(ms),
        })
        expect(wrap.fingerprint).toBe(toBase64Url(await keyFingerprint(KEY)))
        expect(assert).toHaveBeenCalledTimes(3)
        expect(waits).toEqual([1000, 2000])
    })

    it('gives up after about ten seconds, and never asks again after a refusal', async () => {
        const notFound = vi.fn(async () => { throw new DOMException('No credentials available.', 'NotFoundError') })
        await expect(enrolPasskey('graph-1', KEY, {
            ceremony: { create: async () => credential({ prf: { enabled: true } }), assert: notFound },
            store: memoryStore(),
            sleep: async () => {},
        })).rejects.toMatchObject({ name: 'NotFoundError' })
        expect(notFound).toHaveBeenCalledTimes(5)

        const refused = vi.fn(async () => { throw new DOMException('declined', 'NotAllowedError') })
        await expect(enrolPasskey('graph-1', KEY, {
            ceremony: { create: async () => credential({ prf: { enabled: true } }), assert: refused },
            store: memoryStore(),
            sleep: async () => {},
        })).rejects.toMatchObject({ name: 'NotAllowedError' })
        expect(refused).toHaveBeenCalledTimes(1)
    })

    it('refuses, with a reason, when the authenticator has no PRF support', async () => {
        await expect(
            enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(null), store: memoryStore() }),
        ).rejects.toThrow(PasskeyUnsupportedError)
    })

    it('stores nothing when the ceremony cannot produce a secret', async () => {
        const store = memoryStore()

        await enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(null), store }).catch(() => {})

        expect(store.peek().size).toBe(0)
    })
})

describe('unlocking with a passkey', () => {
    it('returns the Protection Key without a passphrase', async () => {
        const store = memoryStore()
        const ceremony = ceremonyYielding(SECRET)
        await enrolPasskey('graph-1', KEY, { ceremony, store })

        const key = await unlockWithPasskey('graph-1', toBase64Url(await keyFingerprint(KEY)), { ceremony, store })

        expect(toBase64Url(key)).toBe(toBase64Url(KEY))
    })

    it('refuses when no passkey is bound on this device', async () => {
        await expect(
            unlockWithPasskey('graph-1', null, { ceremony: ceremonyYielding(SECRET), store: memoryStore() }),
        ).rejects.toThrow(PasskeyUnsupportedError)
    })
})

describe('binding again on a device that already has a passkey', () => {
    // The passkey itself lives in a password manager the person can clear. The wrap then names a
    // credential that no longer exists, and binding again is the way back.
    it('replaces the wrap with one for the new credential, which opens the same key', async () => {
        const store = memoryStore()
        await enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(SECRET), store })
        const next = new Uint8Array(32).fill(9)
        const replacement: PasskeyCeremony = {
            create: async () => credential({ prf: { enabled: true } }, new Uint8Array([4, 5, 6]).buffer),
            assert: async () => credential({ prf: { results: { first: next.buffer.slice(0) } } }),
        }

        await enrolPasskey('graph-1', KEY, { ceremony: replacement, store })

        expect(store.peek().get('graph-1')?.credentialId).toBe(encodeCredentialId(new Uint8Array([4, 5, 6]).buffer))
        const key = await unlockWithPasskey('graph-1', null, { ceremony: replacement, store })
        expect(toBase64Url(key)).toBe(toBase64Url(KEY))
    })
})

describe('removing a device’s passkey', () => {
    it('leaves no passkey bound, so the unlock prompt offers only the passphrase', async () => {
        const store = memoryStore()
        await enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(SECRET), store })

        await unbindPasskey('graph-1', { store })

        expect(await boundPasskey('graph-1', null, { store })).toBeNull()
    })
})

describe('the domain a passkey belongs to', () => {
    it('is the page\'s own host, unless the app names another', () => {
        expect(passkeyRpIdOf(null, 'app.example.com')).toBe('app.example.com')
        expect(passkeyRpIdOf('example.com', 'installed.example.com')).toBe('example.com')
    })
})

describe('the name a password manager shows for a passkey', () => {
    // The password manager may sync it to the person's Google or Apple account, so the graph's
    // name, which can say what the notes are about, is not sent there.
    it('says it is for EtherPK protected documents and tells graphs apart by a short id, never their name', () => {
        const names = passkeyNames('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')
        expect(names.displayName).toBe('EtherPK protected documents')
        expect(names.name).toBe('EtherPK protected documents (graph 0190a1b2)')
    })
})

describe('what Settings says when binding a passkey fails', () => {
    const noPrf = new PasskeyWithoutPrfError()
    const refused = new DOMException('not allowed', 'NotAllowedError')
    const notAssociated = new DOMException('The relying party ID is not a registrable domain suffix', 'SecurityError')

    it('says a passkey without PRF cannot unlock protected documents, and that the passphrase still does', () => {
        expect(passkeyBindFailureMessage(noPrf, { inApp: false })).toBe(
            'This password manager cannot create an encryption key from a passkey, so the passkey cannot unlock protected documents. Unlock with your passphrase, or bind a passkey saved in another password manager.',
        )
    })

    it('says in the app that passkeys cannot unlock protected documents here yet, for a missing PRF or a refused domain', () => {
        for (const error of [noPrf, notAssociated]) {
            expect(passkeyBindFailureMessage(error, { inApp: true })).toBe('Passkeys cannot unlock protected documents in this app yet. Unlock with your passphrase.')
        }
    })

    it('says a passkey made but not found again in time can be tried again', () => {
        expect(passkeyBindFailureMessage(new DOMException('No credentials available.', 'NotFoundError'), { inApp: true })).toBe(
            'The passkey was made, but this device did not find it again in time. Try again, or keep unlocking with your passphrase.',
        )
    })

    it('says a cancelled prompt created nothing', () => {
        expect(passkeyBindFailureMessage(refused, { inApp: false })).toBe('The passkey was not created. Try again, or keep unlocking with your passphrase.')
    })

    it('never shows the browser\'s own words', () => {
        for (const error of [notAssociated, new Error('boom'), 'odd']) {
            const message = passkeyBindFailureMessage(error, { inApp: false })
            expect(message).not.toMatch(/registrable|boom|odd/)
            expect(message).toContain('passphrase')
        }
    })
})

describe('what the unlock prompt says when the passkey fails', () => {
    // The browser gives one answer, NotAllowedError, for a dismissed prompt and for a passkey that
    // is no longer in the password manager, so the message has to cover both.
    it('names the passphrase and where to bind a new passkey when the browser refuses', () => {
        const message = passkeyUnlockFailureMessage(new DOMException('not allowed', 'NotAllowedError'))

        expect(message).toContain('passphrase')
        expect(message).toContain('Settings > Protected Documents')
        expect(message).not.toContain('not allowed')
    })

    it('treats no passkey on this device as one no longer in the password manager', () => {
        const message = passkeyUnlockFailureMessage(new DOMException('No credentials available.', 'NotFoundError'))
        expect(message).toContain('Settings > Protected Documents')
        expect(message).not.toContain('No credentials')
    })

    it('keeps the reason for any other failure', () => {
        expect(passkeyUnlockFailureMessage(new PasskeyUnsupportedError('the passkey did not produce its encryption secret'))).toBe(
            'Could not unlock with your passkey: the passkey did not produce its encryption secret',
        )
    })
})

describe('a stale wrap', () => {
    // A wrap for a key the graph no longer uses would unwrap to something that decrypts nothing.
    // Reporting it as absent sends the user to the passphrase instead of into a silent failure.
    it('reads as no passkey bound, so the passphrase is offered instead', async () => {
        const store = memoryStore()
        await enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(SECRET), store })

        expect(await boundPasskey('graph-1', 'a-different-fingerprint', { store })).toBeNull()
    })

    it('is still returned when the caller does not know the fingerprint yet', async () => {
        const store = memoryStore()
        await enrolPasskey('graph-1', KEY, { ceremony: ceremonyYielding(SECRET), store })

        expect(await boundPasskey('graph-1', null, { store })).not.toBeNull()
    })
})

describe('the IndexedDB wrap store', () => {
    it('round-trips a wrap and settles only once the write is committed, so "bound" is never a lie', async () => {
        const wrap: DeviceProtectionWrap = { v: 1, fingerprint: 'fp', credentialId: 'cred', wrapped: 'blob' }

        await indexedDbWrapStore.write('graph-idb', wrap)
        // Read straight after the write resolves: a write that settled on the request rather than
        // the transaction could still be un-committed here.
        expect(await indexedDbWrapStore.read('graph-idb')).toEqual(wrap)

        await indexedDbWrapStore.clear('graph-idb')
        expect(await indexedDbWrapStore.read('graph-idb')).toBeNull()
    })

    it('answers null for a graph that has no wrap, which is not an error', async () => {
        expect(await indexedDbWrapStore.read('never-enrolled')).toBeNull()
    })
})

describe('the wrap store when the browser loses its IndexedDB but keeps localStorage', () => {
    function memoryStorage(): Storage {
        const map = new Map<string, string>()
        return {
            get length() {
                return map.size
            },
            clear: () => map.clear(),
            getItem: (key) => map.get(key) ?? null,
            key: (index) => [...map.keys()][index] ?? null,
            removeItem: (key) => void map.delete(key),
            setItem: (key, value) => void map.set(key, String(value)),
        }
    }

    async function deleteProtectionDatabase(): Promise<void> {
        await new Promise<void>((resolve) => {
            const request = indexedDB.deleteDatabase('etherpk-protection')
            request.onsuccess = () => resolve()
            request.onerror = () => resolve()
            request.onblocked = () => resolve()
        })
    }

    /** A fresh module, so the memoised connection and the safety copy start clean. */
    async function freshStore() {
        vi.resetModules()
        const { indexedDbWrapStore: store } = await import('./passkey-protection')
        return store
    }

    const wrap: DeviceProtectionWrap = { v: 1, fingerprint: 'fp', credentialId: 'cred', wrapped: 'sealed' }

    afterEach(async () => {
        await deleteProtectionDatabase()
        // @ts-expect-error - the node runner has no localStorage; these tests install one.
        delete globalThis.localStorage
    })

    it('reads the wrap back after the database is deleted, and re-creates its row', async () => {
        globalThis.localStorage = memoryStorage()
        await (await freshStore()).write('g1', wrap)
        await deleteProtectionDatabase()

        const store = await freshStore()
        expect(await store.read('g1')).toEqual(wrap)
        // Back in IndexedDB as well: a store opened later, with the copy gone, still finds it.
        const copyKeys = [...Array(localStorage.length)].map((_, index) => localStorage.key(index)!)
        for (const key of copyKeys) localStorage.removeItem(key)
        expect(await (await freshStore()).read('g1')).toEqual(wrap)
    })

    it('does not bring back a wrap that was cleared before the loss', async () => {
        globalThis.localStorage = memoryStorage()
        const store = await freshStore()
        await store.write('g1', wrap)
        await store.clear('g1')
        await deleteProtectionDatabase()

        expect(await (await freshStore()).read('g1')).toBeNull()
    })

    it('works with no localStorage at all, exactly as before', async () => {
        const store = await freshStore()
        await store.write('g1', wrap)
        expect(await store.read('g1')).toEqual(wrap)
        await store.clear('g1')
        expect(await store.read('g1')).toBeNull()
    })
})
