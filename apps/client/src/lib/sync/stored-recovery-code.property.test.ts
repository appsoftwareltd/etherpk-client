import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { fromBase64Url, openVault } from '#lib/crypto/index.js'
import { prepareKeyReplacement } from './key-replacement'
import { createAccountKeys, ensureGraphKeys, regenerateRecoveryCode } from './keys'
import { openVaultWithRecoveryCode } from './recovery-unlock'
import { openVaultWithStoredRecoveryCode, type RecoveryCodeStorage } from './stored-recovery-code'
import type { SyncApi } from './sync-api'
import { createFakeSyncServer } from './testing/fake-sync-server'

/**
 * How many cases the property runs, and from which seed. The seed is fixed so a run is the same
 * here and in CI. `SYNC_FUZZ_RUNS` and `SYNC_FUZZ_SEED` change them for a longer local run, or to
 * replay a failure fast-check reported.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.SYNC_FUZZ_SEED
    return { numRuns: Number(process.env.SYNC_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261211 : Number(seed) }
}

const ACCOUNT = 'account-1'

/** Where the person chose to keep a code, or no choice: a Client from before stored codes. */
const storage = fc.constantFrom<RecoveryCodeStorage | undefined>('saved', 'stored', undefined)
/** Which of the account's two devices acts. */
const device = fc.constantFrom(0, 1)

/** One thing a person, or one of their devices, does to the account's keys. */
type Step =
    /** Issue a new code. `confirm: false` is the person closing the dialog without continuing. */
    | { kind: 'regenerate'; device: number; storage: RecoveryCodeStorage | undefined; confirm: boolean }
    | { kind: 'replace'; device: number; storage: RecoveryCodeStorage | undefined; confirm: boolean }
    /** A write that leaves the code alone: a new graph's key added to the vault. */
    | { kind: 'add-graph'; device: number }
    /** A device with no keys signs in and tries the stored code. */
    | { kind: 'sign-in-new-device'; device: number }
    /** The server's administrator sets or unsets the storage key. */
    | { kind: 'storage-key'; set: boolean }

const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('regenerate' as const), device, storage, confirm: fc.boolean() }),
    fc.record({ kind: fc.constant('replace' as const), device, storage, confirm: fc.boolean() }),
    fc.record({ kind: fc.constant('add-graph' as const), device }),
    fc.record({ kind: fc.constant('sign-in-new-device' as const), device }),
    fc.record({ kind: fc.constant('storage-key' as const), set: fc.boolean() }),
)

const opens = (api: SyncApi, code: string) =>
    openVaultWithRecoveryCode(api, code).then(
        () => true,
        () => false,
    )

/**
 * The rules ADR 0237 rests on, for any order of regenerating, replacing, changing where the code
 * is kept, abandoning a change and writing the vault from two devices:
 *
 * - the latest code the person committed to opens the vault, and no earlier code does;
 * - the Sync Server stores that code exactly when the person last chose storage, and never a
 *   code that has stopped working;
 * - so there is always a way in: the person holds the working code, or the server does;
 * - a device that was unlocked stays unlocked until the keys are replaced on another device.
 */
describe('a stored Recovery Code stays true through any order of changes', () => {
    it('keeps one working code, held by the person or the server, and never an out-of-date stored code', async () => {
        await fc.assert(
            fc.asyncProperty(fc.constantFrom<RecoveryCodeStorage>('saved', 'stored'), fc.array(step, { maxLength: 12 }), async (first, steps) => {
                const server = createFakeSyncServer()
                const api = server.apiFor(ACCOUNT)
                const created = await createAccountKeys(api)
                await created.commit(first)

                /** What the test expects of the account: the model the real thing is held to. */
                let working = created.recoveryCode
                let kept: RecoveryCodeStorage = first
                const retired: string[] = []
                const keys: Array<Uint8Array | null> = [created.deviceKey, created.deviceKey]
                let storageKeySet = true
                let graphs = 0

                for (const next of steps) {
                    const held = 'device' in next ? keys[next.device] : null
                    if (next.kind === 'storage-key') {
                        server.setRecoveryCodeStorage(next.set)
                        storageKeySet = next.set
                    } else if (next.kind === 'sign-in-new-device') {
                        const unlock = await openVaultWithStoredRecoveryCode(api)
                        expect(unlock.outcome).toBe(kept === 'stored' ? 'unlocked' : 'none')
                        if (unlock.outcome === 'unlocked') keys[next.device] = unlock.vaultKey
                    } else if (!held) {
                        // A locked device can do none of the rest.
                        continue
                    } else if (next.kind === 'add-graph') {
                        await ensureGraphKeys(api, `graph-${++graphs}`, async () => held, { newGraph: true })
                    } else {
                        const prepared = next.kind === 'regenerate' ? await regenerateRecoveryCode(api, held) : await prepareKeyReplacement(api, held)
                        if (!next.confirm) continue
                        const refused = next.storage === 'stored' && !storageKeySet
                        const outcome = await prepared.commit(next.storage).then(
                            (result) => ({ ok: true as const, result }),
                            (error: unknown) => ({ ok: false as const, error }),
                        )
                        expect(outcome.ok).toBe(!refused)
                        if (!outcome.ok) continue
                        retired.push(working)
                        working = prepared.code
                        kept = next.storage === 'stored' ? 'stored' : 'saved'
                        if (next.kind === 'regenerate') {
                            keys[next.device] = outcome.result as Uint8Array
                        } else {
                            // New keys: the acting device has them, and the other must unlock again.
                            keys[next.device] = (outcome.result as { vaultKey: Uint8Array }).vaultKey
                            keys[1 - next.device] = null
                        }
                    }

                    expect(server.storedRecoveryCode(ACCOUNT)).toBe(kept === 'stored' ? working : null)
                    expect(await opens(api, working)).toBe(true)
                    for (const code of retired) expect(await opens(api, code)).toBe(false)
                    const vault = fromBase64Url((await api.getVault())!.vault)
                    for (const key of keys) if (key) await expect(openVault(vault, key)).resolves.toBeDefined()
                }
            }),
            fuzz(200),
        )
        // Every case creates keys and re-wraps a vault several times. Alone the run takes a second
        // or two; beside the rest of the suite it has passed five seconds.
    }, 60_000)
})
