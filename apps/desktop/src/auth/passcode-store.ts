/**
 * Where the desktop app keeps the Device Passcode's key when the person asks it to remember the
 * passcode (`passcode.*`): one file, sealed by the operating system's own key store, as the sign-in is
 * (`token-store.ts`). On Windows that is DPAPI, tied to the person's Windows account; on Linux the
 * login keyring. A copy of the file on another machine, or under another account, opens nothing.
 *
 * Only a key is kept, never the passcode: the page stretches the passcode and hands over the result.
 */
import { mkdir, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { NativeFailure } from '../failure.ts'
import { replaceFile } from '../fs/atomic-write.ts'
import type { Sealer } from './token-store.ts'

export interface PasscodeStore {
    /** Whether the system has a store that encrypts what it keeps. */
    readonly available: boolean
    recall(): Promise<string | null>
    remember(key: string): Promise<void>
    forget(): Promise<void>
}

/** A 32-byte key as base64url is 43 characters. Anything else is not one the page made. */
const KEY_SHAPE = /^[A-Za-z0-9_-]{16,128}$/

/** For a system with no key store, or one that would write the key in plain text beside its lock. */
export function noPasscodeStore(): PasscodeStore {
    return {
        available: false,
        recall: async () => null,
        remember: async () => {
            throw new NativeFailure('NotSupportedError', 'This system has nowhere to keep the passcode encrypted.')
        },
        forget: async () => {},
    }
}

export function filePasscodeStore(file: string, sealer: Sealer, log: (message: string, error: unknown) => void): PasscodeStore {
    return {
        available: true,
        async recall() {
            const bytes = await readFile(file).catch(() => null)
            if (bytes === null) return null
            try {
                const kept = sealer.unseal(bytes)
                return KEY_SHAPE.test(kept) ? kept : null
            } catch (error) {
                // Another account's key store, or a data folder moved from another machine. The page
                // asks for the passcode, and the person may remember it again.
                log('The kept passcode could not be opened.', error)
                return null
            }
        },
        async remember(key) {
            if (!KEY_SHAPE.test(key)) throw new NativeFailure('TypeMismatchError', 'That is not a passcode key.')
            await mkdir(dirname(file), { recursive: true })
            await replaceFile(file, sealer.seal(key))
        },
        forget: () => rm(file, { force: true }),
    }
}
