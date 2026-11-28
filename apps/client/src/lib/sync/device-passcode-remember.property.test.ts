import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { sha256, utf8, type ProtectionKdfParams } from '#lib/crypto/index.js'
import { createDevicePasscode, PasscodeNotKeptError, WrongDevicePasscodeError } from './device-passcode'

/**
 * Remembering the Device Passcode in the desktop app, over any order of what a person can do: the
 * key kept on the device is only ever one that opens this device's passcode now, it is never the
 * passcode, and a new session unlocks without asking exactly when one is kept. `PASSCODE_FUZZ_RUNS`
 * sets the run count.
 */
const RUNS = Number(process.env.PASSCODE_FUZZ_RUNS ?? 300)
const SEED = 20261128

const quickStretch = async (passcode: string, kdf: ProtectionKdfParams) => sha256(utf8(`${passcode}|${kdf.salt}`))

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

type Step =
    | { kind: 'set' | 'unlock' | 'change' | 'turnOff'; passcode: string; remember: boolean }
    | { kind: 'forgotten' | 'forget' | 'lock' | 'reopen' | 'storeFails' | 'storeWorks' }

// Two passcodes, and unlocking weighted up, so a remembered unlock with the right passcode comes often.
const passcode = fc.constantFrom('1234', '5678')
const step: fc.Arbitrary<Step> = fc.oneof(
    {
        weight: 3,
        arbitrary: fc.record({
            kind: fc.constantFrom('set', 'unlock', 'unlock', 'change', 'turnOff') as fc.Arbitrary<'set' | 'unlock' | 'change' | 'turnOff'>,
            passcode,
            remember: fc.boolean(),
        }),
    },
    {
        weight: 2,
        arbitrary: fc.record({
            kind: fc.constantFrom('forgotten', 'forget', 'lock', 'reopen', 'reopen', 'storeFails', 'storeWorks') as fc.Arbitrary<
                'forgotten' | 'forget' | 'lock' | 'reopen' | 'storeFails' | 'storeWorks'
            >,
        }),
    },
)

describe('the remembered Device Passcode, over any order of actions', () => {
    it('keeps only a key that opens the current passcode, never the passcode, and a new session unlocks exactly when one is kept', async () => {
        await fc.assert(
            fc.asyncProperty(fc.array(step, { maxLength: 14 }), async (rest) => {
                // Most runs start from a passcode remembered on this device, the state the rest is about.
                const steps: Step[] = [{ kind: 'set', passcode: '1234', remember: false }, { kind: 'unlock', passcode: '1234', remember: true }, ...rest]
                const storage = memoryStorage()
                let kept: string | null = null
                let failing = false
                let current: string | null = null
                const keeper = {
                    available: () => true,
                    recall: async () => kept,
                    remember: async (key: string) => {
                        if (failing) throw new Error('store refused')
                        kept = key
                    },
                    forget: async () => void (kept = null),
                }
                const open = () => createDevicePasscode({ storage: () => storage, channel: () => null, stretch: quickStretch, answerWithinMs: 0, keeper })
                let device = open()

                for (const action of steps) {
                    try {
                        if (action.kind === 'set') {
                            await device.set(action.passcode)
                            current = action.passcode
                        } else if (action.kind === 'unlock') await device.unlock(action.passcode, { remember: action.remember })
                        else if (action.kind === 'change') {
                            await device.change(current ?? action.passcode, action.passcode)
                            current = action.passcode
                        } else if (action.kind === 'turnOff') {
                            await device.turnOff(current ?? action.passcode)
                            current = null
                        } else if (action.kind === 'forgotten') {
                            device.forgotten()
                            current = null
                        } else if (action.kind === 'forget') await device.forgetRemembered()
                        else if (action.kind === 'lock') device.lock()
                        else if (action.kind === 'storeFails') failing = true
                        else if (action.kind === 'storeWorks') failing = false
                        else {
                            device = open()
                            const unlocked = await device.unlockWithoutAsking()
                            expect(unlocked).toBe(current === null || kept !== null)
                        }
                    } catch (error) {
                        const expected = error instanceof WrongDevicePasscodeError || error instanceof PasscodeNotKeptError || error instanceof RangeError || /already has|no passcode/.test(String(error))
                        expect(expected, String(error)).toBe(true)
                    }
                    await new Promise((resolve) => setTimeout(resolve, 0))

                    if (current === null) expect(kept).toBeNull()
                    if (kept !== null) {
                        expect(kept).not.toContain(current)
                        // The kept key opens the passcode the device has now.
                        const probe = open()
                        expect(await probe.unlockWithoutAsking()).toBe(true)
                        expect(probe.state()).toBe('unlocked')
                    }
                }
            }),
            { numRuns: RUNS, seed: SEED },
        )
    }, 120_000)
})
