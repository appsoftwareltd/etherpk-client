import { describe, expect, it, vi } from 'vitest'
import { sha256, toBase64Url, utf8, type ProtectionKdfParams } from '#lib/crypto/index.js'
import {
    DEVICE_PASSCODE_RECORD_KEY,
    DevicePasscodeLockedError,
    PasscodeNotKeptError,
    WrongDevicePasscodeError,
    createDevicePasscode,
    type DeviceSecretStore,
} from './device-passcode'
import { VaultLockedError } from './vault-locked'

function memoryStorage(): Storage {
    const store = new Map<string, string>()
    return {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => void store.set(key, value),
        removeItem: (key) => void store.delete(key),
        clear: () => store.clear(),
        key: (index) => [...store.keys()][index] ?? null,
        get length() {
            return store.size
        },
    }
}

/** A BroadcastChannel stand-in: every other channel made by this bus hears each message. */
function bus() {
    const channels = new Set<{ onmessage: ((event: { data: unknown }) => void) | null; postMessage(data: unknown): void }>()
    return () => {
        const channel = {
            onmessage: null as ((event: { data: unknown }) => void) | null,
            postMessage(data: unknown) {
                for (const other of channels) if (other !== channel) queueMicrotask(() => other.onmessage?.({ data }))
            },
        }
        channels.add(channel)
        return channel
    }
}

/** Secrets kept under `prefix` in `storage`, as the vault key store keeps them. */
function prefixedStore(storage: Storage, prefix = 'secret:'): DeviceSecretStore {
    return {
        entries: () =>
            [...Array(storage.length)]
                .map((_, index) => storage.key(index)!)
                .filter((key) => key.startsWith(prefix))
                .map((id) => ({ id, stored: storage.getItem(id)! })),
        write: (id, stored) => storage.setItem(id, stored),
        remove: (id) => storage.removeItem(id),
    }
}

// Argon2id is slow on purpose; these tests check what the passcode protects, not how it is stretched.
const quickStretch = async (passcode: string, kdf: ProtectionKdfParams) => sha256(utf8(`${passcode}|${kdf.salt}`))

/** A tab of the same origin: its own memory, the storage and channels every tab shares. */
function tab(storage: Storage, channel: ReturnType<typeof bus>) {
    const passcode = createDevicePasscode({ storage: () => storage, channel, stretch: quickStretch, answerWithinMs: 50 })
    passcode.registerStore(prefixedStore(storage))
    return passcode
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the Device Passcode (ADR 0129)', () => {
    it('is off until set, and stores secrets as they are', async () => {
        const storage = memoryStorage()
        const device = tab(storage, bus())

        await device.store('secret:a', 'alpha', (stored) => storage.setItem('secret:a', stored))

        expect(device.state()).toBe('off')
        expect(storage.getItem('secret:a')).toBe('alpha')
        expect(device.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
    })

    it('seals every stored secret once set, leaving no plain copy, and keeps them readable here', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        storage.setItem('secret:b', 'beta')
        storage.setItem('other', 'untouched')
        const device = tab(storage, bus())

        await device.set('1234')

        expect(device.state()).toBe('unlocked')
        expect(storage.getItem('secret:a')).toMatch(/^pc1:/)
        expect(storage.getItem('secret:b')).toMatch(/^pc1:/)
        expect(storage.getItem('other')).toBe('untouched')
        expect(JSON.stringify(Object.fromEntries([...Array(storage.length)].map((_, i) => [storage.key(i), storage.getItem(storage.key(i)!)])))).not.toContain('alpha')
        expect(device.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
        expect(storage.getItem(DEVICE_PASSCODE_RECORD_KEY)).not.toBeNull()
    })

    it('refuses a passcode shorter than four characters', async () => {
        const device = tab(memoryStorage(), bus())

        await expect(device.set('123')).rejects.toBeInstanceOf(RangeError)
        expect(device.state()).toBe('off')
    })

    it('reveals nothing while locked, and opens every secret with the passcode', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        await tab(storage, bus()).set('1234')
        // The next page load: the same storage, nothing in memory.
        const reloaded = tab(storage, bus())

        expect(reloaded.state()).toBe('locked')
        expect(reloaded.reveal('secret:a', storage.getItem('secret:a'))).toBeNull()
        await reloaded.unlock('1234')

        expect(reloaded.state()).toBe('unlocked')
        expect(reloaded.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
    })

    it('refuses a wrong passcode and stays locked', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const reloaded = tab(storage, bus())

        await expect(reloaded.unlock('4321')).rejects.toBeInstanceOf(WrongDevicePasscodeError)
        expect(reloaded.state()).toBe('locked')
    })

    it('holds a secret written while locked in memory, and stores it sealed at the next unlock', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const reloaded = tab(storage, bus())

        await reloaded.store('secret:new', 'gamma', (stored) => storage.setItem('secret:new', stored))

        expect(storage.getItem('secret:new')).toBeNull()
        expect(reloaded.reveal('secret:new', null)).toBe('gamma')
        await reloaded.unlock('1234')
        expect(storage.getItem('secret:new')).toMatch(/^pc1:/)
        expect(reloaded.reveal('secret:new', storage.getItem('secret:new'))).toBe('gamma')
    })

    it('changes the passcode only with the current one, and re-seals every secret under the new one', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const device = tab(storage, bus())
        await device.set('1234')

        await expect(device.change('0000', 'abcdefgh')).rejects.toBeInstanceOf(WrongDevicePasscodeError)
        await device.change('1234', 'abcdefgh')

        const reloaded = tab(storage, bus())
        await expect(reloaded.unlock('1234')).rejects.toBeInstanceOf(WrongDevicePasscodeError)
        await reloaded.unlock('abcdefgh')
        expect(reloaded.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
    })

    it('turns off only with the current passcode, storing every secret as it is again', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const device = tab(storage, bus())
        await device.set('1234')

        await expect(device.turnOff('0000')).rejects.toBeInstanceOf(WrongDevicePasscodeError)
        await device.turnOff('1234')

        expect(device.state()).toBe('off')
        expect(storage.getItem('secret:a')).toBe('alpha')
        expect(storage.getItem(DEVICE_PASSCODE_RECORD_KEY)).toBeNull()
    })

    it('forgetting the passcode removes every sealed secret with it, and nothing else', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        storage.setItem('other', 'untouched')
        await tab(storage, bus()).set('1234')
        const reloaded = tab(storage, bus())

        reloaded.forgotten()

        expect(reloaded.state()).toBe('off')
        expect(storage.getItem('secret:a')).toBeNull()
        expect(storage.getItem('other')).toBe('untouched')
        expect(storage.getItem(DEVICE_PASSCODE_RECORD_KEY)).toBeNull()
    })

    it('hands a new tab the key from an open tab, so only the first tab asks', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const channels = bus()
        const first = tab(storage, channels)
        await first.set('1234')
        const second = tab(storage, channels)

        await expect(second.unlockWithoutAsking()).resolves.toBe(true)

        expect(second.state()).toBe('unlocked')
        expect(second.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
    })

    it('stays locked after the wait when no open tab answers', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const alone = tab(storage, bus())

        await expect(alone.unlockWithoutAsking()).resolves.toBe(false)
        expect(alone.state()).toBe('locked')
    })

    it('does not take a key from another tab that does not open this device’s record', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const channels = bus()
        const impostor = createDevicePasscode({ storage: () => memoryStorage(), channel: channels, stretch: quickStretch, answerWithinMs: 50 })
        await impostor.set('9999')
        // Only the impostor, whose key opens another record, is left to answer.
        const victim = createDevicePasscode({ storage: () => storage, channel: channels, stretch: quickStretch, answerWithinMs: 50 })

        await expect(victim.unlockWithoutAsking()).resolves.toBe(false)
        expect(victim.state()).toBe('locked')
    })

    it('locks every tab when one locks', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const channels = bus()
        const first = tab(storage, channels)
        await first.set('1234')
        const second = tab(storage, channels)
        await second.unlockWithoutAsking()

        first.lock()
        await settle()

        expect(second.state()).toBe('locked')
        expect(second.reveal('secret:a', storage.getItem('secret:a'))).toBeNull()
    })

    it('drops a forgotten secret from every tab’s memory', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const channels = bus()
        const first = tab(storage, channels)
        await first.set('1234')
        const second = tab(storage, channels)
        await second.unlockWithoutAsking()

        storage.removeItem('secret:a')
        first.forget('secret:a')
        await settle()

        expect(second.reveal('secret:a', null)).toBeNull()
    })

    it('tells another tab of a secret written here, so it reads the new one at once', async () => {
        const storage = memoryStorage()
        const channels = bus()
        const first = tab(storage, channels)
        await first.set('1234')
        const second = tab(storage, channels)
        await second.unlockWithoutAsking()

        await first.store('secret:a', 'fresh', (stored) => storage.setItem('secret:a', stored))
        await settle()

        expect(second.reveal('secret:a', storage.getItem('secret:a'))).toBe('fresh')
    })

    it('is a locked vault to code that only knows about vaults', () => {
        expect(new DevicePasscodeLockedError()).toBeInstanceOf(VaultLockedError)
    })

    it('stretches the passcode with Argon2id when given no other stretch', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const device = createDevicePasscode({ storage: () => storage, channel: () => null })
        device.registerStore(prefixedStore(storage))
        await device.set('slow passcode')

        const reloaded = createDevicePasscode({ storage: () => storage, channel: () => null })
        reloaded.registerStore(prefixedStore(storage))
        await reloaded.unlock('slow passcode')

        expect(reloaded.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
        expect(toBase64Url(utf8('alpha'))).not.toBe(storage.getItem('secret:a'))
    }, 30_000)
})

describe('the Device Passcode’s guards and the messages between tabs (ADR 0129)', () => {
    it('reads a record outside the key-stretching bounds as unreadable, without stretching anything', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const record = JSON.parse(storage.getItem(DEVICE_PASSCODE_RECORD_KEY)!)
        // A record that would make the stretch take gigabytes: tampered with, or not ours.
        storage.setItem(DEVICE_PASSCODE_RECORD_KEY, JSON.stringify({ ...record, kdf: { ...record.kdf, m: 2 ** 30 } }))
        let stretched = 0
        const reloaded = createDevicePasscode({
            storage: () => storage,
            channel: bus(),
            stretch: async (passcode, kdf) => { stretched += 1; return quickStretch(passcode, kdf) },
        })

        await expect(reloaded.unlock('1234')).rejects.toBeInstanceOf(WrongDevicePasscodeError)
        expect(stretched).toBe(0)
        expect(reloaded.state()).toBe('locked')
    })

    it.each([
        ['not JSON', 'not json'],
        ['another version', JSON.stringify({ v: 2, kdf: {}, check: 'x' })],
        ['no key-stretching settings', JSON.stringify({ v: 1, check: 'x' })],
        ['no check value', JSON.stringify({ v: 1, kdf: {} })],
    ])('treats a record that is %s as no passcode', (_label, raw) => {
        const storage = memoryStorage()
        storage.setItem(DEVICE_PASSCODE_RECORD_KEY, raw)

        expect(tab(storage, bus()).state()).toBe('off')
    })

    it('refuses to set a second passcode, or to change one that is not there', async () => {
        const storage = memoryStorage()
        const device = tab(storage, bus())

        await expect(device.change('1234', '5678')).rejects.toThrow('This device has no passcode to change')
        await device.set('1234')
        await expect(device.set('5678')).rejects.toThrow('This device already has a passcode')
        await device.unlock('1234')
    })

    it('unlocks the other locked tabs when one tab unlocks, and they read the secrets', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        await tab(storage, bus()).set('1234')
        const channels = bus()
        const [first, second] = [tab(storage, channels), tab(storage, channels)]
        const heard: string[] = []
        second.onChange((state) => heard.push(state))

        await first.unlock('1234')
        await vi.waitFor(() => expect(second.state()).toBe('unlocked'))

        expect(second.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
        expect(heard).toContain('unlocked')
    })

    it('ignores another tab’s unlock when its key does not open this device’s record', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const channels = bus()
        const impostor = createDevicePasscode({ storage: () => memoryStorage(), channel: channels, stretch: quickStretch })
        const victim = tab(storage, channels)
        victim.onChange(() => {})

        await impostor.set('9999')
        await settle()

        expect(victim.state()).toBe('locked')
    })

    it('stops telling a listener of changes once it unsubscribes', async () => {
        const storage = memoryStorage()
        const device = tab(storage, bus())
        const heard: string[] = []
        const stop = device.onChange((state) => heard.push(state))

        await device.set('1234')
        stop()
        device.lock()

        expect(heard).toEqual(['unlocked'])
    })

    it('stores a secret written while locked as it is, when the passcode is turned off', async () => {
        const storage = memoryStorage()
        await tab(storage, bus()).set('1234')
        const reloaded = tab(storage, bus())
        await reloaded.store('secret:new', 'gamma', (stored) => storage.setItem('secret:new', stored))

        await reloaded.turnOff('1234')

        expect(storage.getItem('secret:new')).toBe('gamma')
        expect(reloaded.state()).toBe('off')
    })

    it('keeps a secret written while locked over the older copy in storage when it unlocks', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'old')
        await tab(storage, bus()).set('1234')
        const reloaded = tab(storage, bus())
        await reloaded.store('secret:a', 'new', (stored) => storage.setItem('secret:a', stored))

        await reloaded.unlock('1234')

        expect(reloaded.reveal('secret:a', storage.getItem('secret:a'))).toBe('new')
        // And it is the new value that was stored, sealed.
        const fresh = tab(storage, bus())
        await fresh.unlock('1234')
        expect(fresh.reveal('secret:a', storage.getItem('secret:a'))).toBe('new')
    })

    it('re-seals on a change what a crash left plain, and leaves out what no key opens', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const device = tab(storage, bus())
        await device.set('1234')
        storage.setItem('secret:plain', 'left by a crash')
        storage.setItem('secret:lost', 'pc1:AAAA')

        await device.change('1234', '5678')

        const reloaded = tab(storage, bus())
        await reloaded.unlock('5678')
        expect(storage.getItem('secret:plain')).toMatch(/^pc1:/)
        expect(reloaded.reveal('secret:plain', storage.getItem('secret:plain'))).toBe('left by a crash')
        expect(reloaded.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
        expect(storage.getItem('secret:lost')).toBe('pc1:AAAA')
    })

    it('leaves what no key opens, and what a crash left plain, as they are when the passcode goes', async () => {
        const storage = memoryStorage()
        const device = tab(storage, bus())
        await device.set('1234')
        storage.setItem('secret:lost', 'pc1:AAAA')
        storage.setItem('secret:plain', 'left by a crash')

        await device.turnOff('1234')

        expect(storage.getItem('secret:lost')).toBe('pc1:AAAA')
        expect(storage.getItem('secret:plain')).toBe('left by a crash')
    })

    it('removes only the sealed secrets when the passcode is forgotten', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const device = tab(storage, bus())
        await device.set('1234')
        storage.setItem('secret:plain', 'left by a crash')

        device.forgotten()

        expect(storage.getItem('secret:a')).toBeNull()
        expect(storage.getItem('secret:plain')).toBe('left by a crash')
    })

    it('answers at once that a tab with no passcode, or already unlocked, is open', async () => {
        const storage = memoryStorage()
        const device = tab(storage, bus())
        await expect(device.unlockWithoutAsking()).resolves.toBe(true)

        await device.set('1234')
        await expect(device.unlockWithoutAsking()).resolves.toBe(true)
    })
})

/** The desktop app's store for the passcode key (`passcode.*` over the Native Bridge), in memory. */
function keeper() {
    let kept: string | null = null
    return {
        available: () => true,
        kept: () => kept,
        recall: async () => kept,
        remember: async (key: string) => void (kept = key),
        forget: async () => void (kept = null),
    }
}

/** A window of the desktop app, which can keep the passcode key in the system's store. */
function appWindow(storage: Storage, channel: ReturnType<typeof bus>, keep: ReturnType<typeof keeper>) {
    const passcode = createDevicePasscode({ storage: () => storage, channel, stretch: quickStretch, answerWithinMs: 50, keeper: keep })
    passcode.registerStore(prefixedStore(storage))
    return passcode
}

describe('remembering the Device Passcode on this device', () => {
    it('keeps the passcode key, never the passcode, when asked to, and the next session unlocks without asking', async () => {
        const storage = memoryStorage()
        storage.setItem('secret:a', 'alpha')
        const keep = keeper()
        const first = appWindow(storage, bus(), keep)
        await first.set('1234')
        first.lock()
        expect(first.canRemember()).toBe(true)

        await first.unlock('1234', { remember: true })
        expect(keep.kept()).not.toBeNull()
        expect(keep.kept()).not.toContain('1234')
        expect(first.remembered()).toBe(true)

        // The app closed and opened again: a new window, no other open.
        const next = appWindow(storage, bus(), keep)
        expect(next.state()).toBe('locked')
        expect(await next.unlockWithoutAsking()).toBe(true)
        expect(next.state()).toBe('unlocked')
        expect(next.reveal('secret:a', storage.getItem('secret:a'))).toBe('alpha')
        expect(next.remembered()).toBe(true)
    })

    it('keeps nothing unless asked, and the next session asks for the passcode', async () => {
        const storage = memoryStorage()
        const keep = keeper()
        const first = appWindow(storage, bus(), keep)
        await first.set('1234')
        first.lock()
        await first.unlock('1234')
        expect(keep.kept()).toBeNull()
        expect(first.remembered()).toBe(false)

        const next = appWindow(storage, bus(), keep)
        expect(await next.unlockWithoutAsking()).toBe(false)
        expect(next.state()).toBe('locked')
    })

    it('forgets the kept key when the passcode is changed, turned off or forgotten, or when asked to', async () => {
        for (const end of ['change', 'turn-off', 'forgotten', 'forget'] as const) {
            const storage = memoryStorage()
            const keep = keeper()
            const device = appWindow(storage, bus(), keep)
            await device.set('1234')
            device.lock()
            await device.unlock('1234', { remember: true })
            expect(keep.kept()).not.toBeNull()

            if (end === 'change') await device.change('1234', '5678')
            else if (end === 'turn-off') await device.turnOff('1234')
            else if (end === 'forgotten') device.forgotten()
            else await device.forgetRemembered()
            await settle()

            expect(keep.kept(), end).toBeNull()
            expect(device.remembered(), end).toBe(false)
        }
    })

    it('forgets a kept key that does not open this device’s record, and stays locked', async () => {
        const storage = memoryStorage()
        const keep = keeper()
        const device = appWindow(storage, bus(), keep)
        await device.set('1234')
        device.lock()
        await keep.remember(toBase64Url(new Uint8Array(32).fill(9)))

        expect(await device.unlockWithoutAsking()).toBe(false)
        expect(device.state()).toBe('locked')
        expect(keep.kept()).toBeNull()
    })

    it('offers nothing to remember in a browser, which has no system store to keep the key in', async () => {
        const storage = memoryStorage()
        const browser = tab(storage, bus())
        await browser.set('1234')
        browser.lock()
        expect(browser.canRemember()).toBe(false)
        await browser.unlock('1234', { remember: true })
        expect(browser.remembered()).toBe(false)
    })

    it('tells a listener when the kept key is forgotten', async () => {
        const storage = memoryStorage()
        const keep = keeper()
        const device = appWindow(storage, bus(), keep)
        await device.set('1234')
        device.lock()
        await device.unlock('1234', { remember: true })
        const heard = vi.fn()
        device.onChange(heard)
        await device.forgetRemembered()
        expect(heard).toHaveBeenCalled()
    })

    it('unlocks nothing when the system does not take the key it was asked to keep', async () => {
        const storage = memoryStorage()
        const keep = { ...keeper(), remember: async () => { throw new Error('keyring locked') } }
        const device = appWindow(storage, bus(), keep as unknown as ReturnType<typeof keeper>)
        await device.set('1234')
        device.lock()
        await expect(device.unlock('1234', { remember: true })).rejects.toBeInstanceOf(PasscodeNotKeptError)
        expect(device.state()).toBe('locked')
        expect(device.remembered()).toBe(false)
        await device.unlock('1234')
        expect(device.state()).toBe('unlocked')
    })
})
