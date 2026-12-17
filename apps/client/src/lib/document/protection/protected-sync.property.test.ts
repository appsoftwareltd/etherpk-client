/**
 * A [[Protected Document]] on three devices of one synced graph, under any order of typing,
 * retitling, sealing, locking, masking and hearing of each other (ADR 0028, ADR 0246). Nothing a
 * device writes reaches another until the run says so, so every write may be made without having
 * heard the others: a device offline, or asleep with its lid closed.
 *
 * The rules, after every step and on every device:
 *
 *   - the shared text is a Protected Document: one frontmatter, one fence, whole envelopes;
 *   - its editor holds the text its document answers with;
 *   - a device that is locked or masked shows the stored text and no word of the body;
 *   - an unlocked device with nothing typed shows the body of the envelope that survives.
 *
 * And once every device has heard everything: they hold the same text and show the same body,
 * and every word typed is in that body, or in a body some device was told another device's write
 * replaced: what was typed and unsaved there, or an envelope that lost and was taken out.
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { documentProtection, frontmatterPrefix } from './cipher-fence'
import { exchange, settled, syncRig, type SyncDevice } from './protected-sync-fixture'

function runs(count: number) {
    const seed = process.env.PROTECTED_SYNC_FUZZ_SEED
    return { numRuns: Number(process.env.PROTECTED_SYNC_FUZZ_RUNS ?? count), seed: seed === undefined ? 20261217 : Number(seed) }
}

/** Room for a hunt with thousands of runs (`PROTECTED_SYNC_FUZZ_RUNS`); the 150 of a normal run take under a second. */
const RUN_LIMIT_MS = 120_000

const DEVICES = ['laptop', 'phone', 'tablet'] as const
const TITLES = ['Garden', 'Shed', 'Kitchen', 'Pantry']

type Step =
    | { kind: 'type' | 'commit' | 'lock' | 'unlock' | 'mask' | 'show'; on: number }
    | { kind: 'retitle'; on: number; title: string }
    | { kind: 'hear'; on: number; from: number }

const on = fc.nat({ max: DEVICES.length - 1 })
const act = (kind: 'type' | 'commit' | 'lock' | 'unlock' | 'mask' | 'show') => fc.record({ kind: fc.constant(kind), on })
const hear = fc.record({ kind: fc.constant('hear' as const), on, from: on })
const retitle = fc.record({ kind: fc.constant('retitle' as const), on, title: fc.constantFrom(...TITLES) })

/** Typing, sealing and hearing most often; a lock or a mask now and then. */
const stepsWith = (extra: fc.WeightedArbitrary<Step>[]) =>
    fc.array(
        fc.oneof(
            { weight: 6, arbitrary: act('type') },
            { weight: 4, arbitrary: act('commit') },
            { weight: 6, arbitrary: hear },
            { weight: 1, arbitrary: act('lock') },
            { weight: 2, arbitrary: act('unlock') },
            { weight: 1, arbitrary: act('mask') },
            { weight: 2, arbitrary: act('show') },
            ...extra,
        ),
        { minLength: 1, maxLength: 30 },
    )

interface Run {
    devices: SyncDevice[]
    /** Each word typed, and the device it was typed on. */
    typed: { word: string; on: number }[]
}

async function play(steps: Step[], frontmatter: string): Promise<Run> {
    const rig = await syncRig({ frontmatter, body: '- start' })
    const devices: SyncDevice[] = []
    for (const name of DEVICES) devices.push(await rig.device(name))
    for (const device of devices) await device.unlock()
    const run: Run = { devices, typed: [] }

    for (const step of steps) {
        const device = devices[step.on]
        switch (step.kind) {
            case 'type': {
                const word = `w${run.typed.length}`
                if (device.type(`\n- ${word}`)) run.typed.push({ word, on: step.on })
                break
            }
            case 'retitle':
                device.retitle(step.title)
                break
            case 'commit':
                await device.commit()
                break
            case 'lock':
                await device.lock()
                break
            case 'unlock':
                await device.unlock()
                break
            case 'mask':
                await device.mask()
                break
            case 'show':
                await device.show()
                break
            case 'hear':
                if (step.from !== step.on) await device.hear(devices[step.from])
                break
        }
        await settled()
        await checkEvery(rig, run)
    }

    // Everyone back, everything written and heard.
    for (const device of devices) {
        if (device.status === 'masked') await device.show()
        else await device.unlock()
    }
    for (let round = 0; round < 4; round++) {
        for (const device of devices) await device.commit()
        await exchange(devices)
    }
    await settled()
    await checkEvery(rig, run)
    return run
}

/** The rules on every device. */
async function checkEvery(rig: Awaited<ReturnType<typeof syncRig>>, run: Run): Promise<void> {
    for (const device of run.devices) {
        const stored = device.stored()
        const where = `${device.name} (${device.status})`
        expect(documentProtection(stored).kind, `${where} holds a Protected Document: ${JSON.stringify(stored)}`).toBe('document')
        expect(device.screen(), `${where}: the editor holds the document's text`).toBe(device.wrapped.getText())
        if (device.status !== 'unlocked') {
            expect(device.screen(), `${where} shows the stored text`).toBe(stored)
        } else if (!device.wrapped.isDirty) {
            // No envelope at all is what a device holds when it hears an envelope taken out before
            // the write that replaced it, which the Sync Server's ordering rules out. It shows the card.
            const body = await rig.winner(stored)
            expect(device.screen(), `${where} shows the surviving body`).toBe(body === null ? stored : frontmatterPrefix(stored) + body)
        }
    }
}

function checkAgreed(run: Run): void {
    const [first, ...rest] = run.devices
    for (const device of run.devices) expect(device.stored(), `${device.name} holds what ${first.name} holds`).toBe(first.stored())
    for (const device of rest) expect(device.screen(), `${device.name} shows what ${first.name} shows`).toBe(first.screen())
}

/** Every word typed is on screen, or was reported as replaced on a device. */
function checkNothingLostUnseen(run: Run): void {
    const body = run.devices[0].screen()
    for (const { word, on: at } of run.typed) {
        const line = `- ${word}`
        // On whichever device read the envelope that held it and lost.
        const reported = run.devices.some((device) => device.replaced.some((replaced) => replaced.split('\n').includes(line)))
        expect(body.split('\n').includes(line) || reported, `${word}, typed on ${DEVICES[at]}, is shown or was reported as replaced`).toBe(true)
    }
}

describe('a Protected Document on three devices that write without hearing of each other', () => {
    for (const frontmatter of ['', '---\ntitle: Garden\n---\n']) {
        const where = frontmatter ? 'with frontmatter' : 'with no frontmatter'

        it(`stays a Protected Document, and no device shows a hidden body, ${where}`, async () => {
            await fc.assert(
                fc.asyncProperty(stepsWith(frontmatter ? [{ weight: 2, arbitrary: retitle }] : []), async (steps) => {
                    const run = await play(steps, frontmatter)
                    checkAgreed(run)
                    checkNothingLostUnseen(run)
                }),
                runs(150),
            )
        }, RUN_LIMIT_MS)
    }
})
