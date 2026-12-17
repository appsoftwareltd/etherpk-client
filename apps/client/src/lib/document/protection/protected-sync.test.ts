/**
 * A [[Protected Document]] on two devices of one synced graph (ADR 0028, ADR 0246): what each
 * leaves in the shared text when it writes before hearing of the other, and what each then shows.
 */
import { describe, expect, it } from 'vitest'

import { CIPHER_FENCE_INFO, documentProtection } from './cipher-fence'
import { exchange, settled, syncRig, type SyncDevice } from './protected-sync-fixture'

const FRONTMATTER = '---\ntitle: Garden\n---\n'
const kindOf = (device: SyncDevice) => documentProtection(device.stored()).kind

async function twoUnlocked(initial: { frontmatter?: string; body: string }) {
    const rig = await syncRig(initial)
    const laptop = await rig.device('laptop')
    const phone = await rig.device('phone')
    await laptop.unlock()
    await phone.unlock()
    return { rig, laptop, phone }
}

describe('two devices that each write before hearing of the other', () => {
    for (const frontmatter of ['', FRONTMATTER]) {
        const where = frontmatter ? 'with frontmatter' : 'with no frontmatter'

        it(`leave a Protected Document holding both envelopes, ${where}`, async () => {
            const { laptop, phone } = await twoUnlocked({ frontmatter, body: '- water the beans' })
            laptop.type('\n- from the laptop')
            phone.type('\n- from the phone')
            await laptop.commit()
            await phone.commit()

            await exchange([laptop, phone])

            expect(laptop.stored()).toBe(phone.stored())
            expect(kindOf(laptop)).toBe('document')
            // One opener and one frontmatter, never a second copy of either.
            expect(laptop.stored().split(CIPHER_FENCE_INFO)).toHaveLength(2)
            expect(laptop.stored().startsWith(frontmatter)).toBe(true)
        })

        it(`leave both envelopes in the fence for a locked device to hear, ${where}`, async () => {
            const rig = await syncRig({ frontmatter, body: '- water the beans' })
            const [laptop, phone, tablet] = [await rig.device('laptop'), await rig.device('phone'), await rig.device('tablet')]
            await laptop.unlock()
            await phone.unlock()
            laptop.type('\n- from the laptop')
            phone.type('\n- from the phone')
            await laptop.commit()
            await phone.commit()

            await tablet.hear(laptop)
            await tablet.hear(phone)

            expect(kindOf(tablet)).toBe('document')
            expect(documentProtection(tablet.stored()).fences[0].envelopes).toHaveLength(2)
        })

        it(`both show the body typed last, ${where}`, async () => {
            const { laptop, phone } = await twoUnlocked({ frontmatter, body: '- water the beans' })
            laptop.type('\n- from the laptop')
            phone.type('\n- from the phone')
            await laptop.commit()
            await phone.commit()

            await exchange([laptop, phone])

            const shown = `${frontmatter}- water the beans\n- from the phone`
            expect(phone.screen()).toBe(shown)
            expect(laptop.screen()).toBe(shown)
        })
    }

    it('keep one frontmatter when each also changed the title', async () => {
        const { laptop, phone } = await twoUnlocked({ frontmatter: FRONTMATTER, body: '- water the beans' })
        laptop.retitle('Garden Beds')
        phone.type('\n- from the phone')
        await laptop.commit()
        await phone.commit()

        await exchange([laptop, phone])

        expect(kindOf(laptop)).toBe('document')
        expect(laptop.stored().startsWith('---\ntitle: Garden Beds\n---\n```')).toBe(true)
        expect(laptop.stored()).toBe(phone.stored())
    })

    it('the envelope that wins is the one whose text was typed last, whichever was sealed last', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        // The laptop's lid closes on what was just typed: nothing is sealed until it wakes.
        laptop.type('\n- typed before the lid closed')
        phone.type('\n- typed an hour later')
        await phone.commit()
        await laptop.commit()

        await exchange([laptop, phone])

        expect(laptop.screen()).toBe('- water the beans\n- typed an hour later')
        expect(phone.screen()).toBe('- water the beans\n- typed an hour later')
    })

    it('a locked device keeps showing a Protected Document', async () => {
        const rig = await syncRig({ frontmatter: FRONTMATTER, body: '- water the beans' })
        const [laptop, phone, tablet] = [await rig.device('laptop'), await rig.device('phone'), await rig.device('tablet')]
        await laptop.unlock()
        await phone.unlock()
        laptop.type('\n- from the laptop')
        phone.type('\n- from the phone')
        await laptop.commit()
        await phone.commit()

        await exchange([laptop, phone, tablet])

        expect(kindOf(tablet)).toBe('document')
        expect(tablet.screen()).toBe(tablet.stored())
        await tablet.unlock()
        expect(tablet.screen()).toBe(`${FRONTMATTER}- water the beans\n- from the phone`)
    })

    it('the envelope that lost is taken out once a device has kept it', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        laptop.type('\n- from the laptop')
        phone.type('\n- from the phone')
        await laptop.commit()
        await phone.commit()

        await exchange([laptop, phone])

        expect(documentProtection(phone.stored()).fences[0].envelopes).toHaveLength(1)
        expect(laptop.stored()).toBe(phone.stored())
        expect(phone.screen()).toBe('- water the beans\n- from the phone')
    })

    it('an envelope that arrives while a body is being sealed is not taken out unread', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        phone.type('\n- from the phone')
        await phone.commit()
        laptop.type('\n- from the laptop')

        // The laptop's seal is under way when the phone's write lands.
        const sealing = laptop.commit()
        await laptop.hear(phone)
        await sealing
        await exchange([laptop, phone])

        // Typed last, so the laptop's text is the document's, and the phone's was reported.
        expect(laptop.screen()).toBe('- water the beans\n- from the laptop')
        expect(phone.screen()).toBe('- water the beans\n- from the laptop')
        expect([...laptop.replaced, ...phone.replaced]).toContain('- water the beans\n- from the phone')
    })
})

describe('what was typed and not yet written, when another device writes', () => {
    it('is replaced by the other device’s body, and the device is told what was replaced', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        phone.type('\n- from the phone')
        await phone.commit()
        laptop.type('\n- not yet written')

        await laptop.hear(phone)

        expect(laptop.screen()).toBe('- water the beans\n- from the phone')
        expect(laptop.replaced).toEqual(['- water the beans\n- not yet written'])
    })

    it('is kept when an envelope that lost is taken out beside the one on screen', async () => {
        const rig = await syncRig({ body: '- water the beans' })
        const [laptop, phone, tablet] = [await rig.device('laptop'), await rig.device('phone'), await rig.device('tablet')]
        for (const device of [laptop, phone, tablet]) await device.unlock()
        laptop.type('\n- from the laptop')
        phone.type('\n- from the phone')
        await laptop.commit()
        await phone.commit()
        // The tablet reads both, shows the phone's, and starts typing; it has not sent its collapse.
        await tablet.hear(laptop)
        await tablet.hear(phone)
        // The phone reads both too and takes the laptop's envelope out.
        await phone.hear(laptop)
        tablet.type('\n- typed on the tablet')

        await tablet.hear(phone)

        expect(tablet.screen()).toBe('- water the beans\n- from the phone\n- typed on the tablet')
        expect(tablet.replaced).toEqual(['- water the beans\n- from the laptop'])
    })

    it('is not reported twice when the same change is heard again under a rename', async () => {
        const { laptop, phone } = await twoUnlocked({ frontmatter: FRONTMATTER, body: '- water the beans' })
        phone.type('\n- from the phone')
        await phone.commit()
        laptop.type('\n- not yet written')
        await laptop.hear(phone)

        phone.retitle('Garden Beds')
        await laptop.hear(phone)

        expect(laptop.replaced).toHaveLength(1)
    })

    it('says nothing when nothing was typed', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        phone.type('\n- from the phone')
        await phone.commit()

        await laptop.hear(phone)

        expect(laptop.replaced).toEqual([])
    })

    it('is kept when the other device’s write lost to this device’s own', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        phone.type('\n- from the phone')
        laptop.type('\n- from the laptop')
        await phone.commit()
        await laptop.commit()
        laptop.type('\n- and typed since')

        await exchange([laptop, phone])

        expect(laptop.screen()).toBe('- water the beans\n- from the laptop\n- and typed since')
        // What the phone wrote lost, and is reported: nothing typed on the laptop was replaced.
        expect(laptop.replaced).toEqual(['- water the beans\n- from the phone'])
        await laptop.commit()
        await exchange([laptop, phone])
        expect(phone.screen()).toBe('- water the beans\n- from the laptop\n- and typed since')
    })

    it('is told of a body it wrote that lost to one typed later', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        laptop.type('\n- from the laptop')
        phone.type('\n- from the phone')
        await laptop.commit()
        await phone.commit()

        await exchange([laptop, phone])

        expect(laptop.replaced).toEqual(['- water the beans\n- from the laptop'])
    })
})

describe('masking, across devices', () => {
    it('a body that finishes decrypting after the mask is not shown', async () => {
        const rig = await syncRig({ body: '- water the beans' })
        const laptop = await rig.device('laptop')
        const unlocking = laptop.unlock()

        await laptop.mask()
        await unlocking
        await settled()

        expect(laptop.screen()).toBe(laptop.stored())
        expect(laptop.wrapped.getText()).toBe(laptop.stored())
        await laptop.show()
        expect(laptop.screen()).toBe('- water the beans')
    })

    it('the editor holds the text the mask’s own write left', async () => {
        const { laptop } = await twoUnlocked({ body: '- water the beans' })
        laptop.type('\n- typed, then the window lost focus')

        await laptop.mask()

        expect(laptop.screen()).toBe(laptop.stored())
    })

    it('a masked device whose own write survives shows the fence as another envelope arrives beside it', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        phone.type('\n- from the phone')
        await phone.commit()
        laptop.type('\n- from the laptop')
        await laptop.mask()

        await laptop.hear(phone)

        expect(laptop.screen()).toBe(laptop.stored())
        await laptop.show()
        expect(laptop.screen()).toBe('- water the beans\n- from the laptop')
    })

    it('a masked device that hears another device’s write shows it once attention returns', async () => {
        const { laptop, phone } = await twoUnlocked({ body: '- water the beans' })
        await laptop.mask()
        phone.type('\n- from the phone')
        await phone.commit()

        await laptop.hear(phone)
        expect(laptop.screen()).toBe(laptop.stored())
        await laptop.show()

        expect(laptop.screen()).toBe('- water the beans\n- from the phone')
    })
})
