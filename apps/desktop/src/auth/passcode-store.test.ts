import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NativeFailure } from '../failure.ts'
import { filePasscodeStore, noPasscodeStore } from './passcode-store.ts'
import type { Sealer } from './token-store.ts'

// A stand-in for the system's sealing: reversible here, opaque on disk all the same.
const sealer: Sealer = { seal: (text) => Buffer.from(text).reverse(), unseal: (bytes) => Buffer.from(bytes).reverse().toString() }
const KEY = 'a2V5LW9mLXRoZS1wYXNzY29kZQ'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'etherpk-passcode-')) })
afterEach(() => rm(dir, { recursive: true, force: true }))

describe("the desktop app's store for the Device Passcode's key", () => {
    it('keeps the key sealed by the system, gives it back after a restart, and forgets it', async () => {
        const logged: string[] = []
        const file = join(dir, 'passcode.bin')
        const first = filePasscodeStore(file, sealer, (message) => logged.push(message))
        expect(first.available).toBe(true)
        expect(await first.recall()).toBeNull()

        await first.remember(KEY)
        expect((await readFile(file)).toString()).not.toContain(KEY)

        const restarted = filePasscodeStore(file, sealer, (message) => logged.push(message))
        expect(await restarted.recall()).toBe(KEY)
        await restarted.forget()
        expect(await restarted.recall()).toBeNull()
        await restarted.forget()
        expect(logged).toEqual([])
    })

    it('reads a file another key store sealed as nothing kept, and says so in the log', async () => {
        const logged: string[] = []
        const file = join(dir, 'passcode.bin')
        await writeFile(file, 'sealed elsewhere')
        const store = filePasscodeStore(file, { ...sealer, unseal: () => { throw new Error('wrong key') } }, (message) => logged.push(message))
        expect(await store.recall()).toBeNull()
        expect(logged).toEqual(['The kept passcode could not be opened.'])
    })

    it('refuses anything but a key, so the page cannot keep other things there', async () => {
        const store = filePasscodeStore(join(dir, 'passcode.bin'), sealer, () => {})
        for (const wrong of ['', 'not base64url!', 'x'.repeat(200)]) {
            await expect(store.remember(wrong)).rejects.toBeInstanceOf(NativeFailure)
        }
    })

    it('has nowhere to keep it where the system would keep it unencrypted, and says so', async () => {
        const store = noPasscodeStore()
        expect(store.available).toBe(false)
        expect(await store.recall()).toBeNull()
        await expect(store.remember(KEY)).rejects.toMatchObject({ failure: 'NotSupportedError' })
        await store.forget()
    })
})
