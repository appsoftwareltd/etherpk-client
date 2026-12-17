import { describe, expect, it } from 'vitest'

import { keepReplacedText, type ReplacedTextKeeper } from './replaced-text'

const FRONTMATTER = '---\ntitle: Garden\n---\n'
const fence = (armoured: string) => `${FRONTMATTER}\`\`\`etherpk-cipher\n${armoured}\n\`\`\``

function keeper(options: { refuses?: string; locked?: boolean } = {}) {
    const recorded: string[] = []
    const keeps: ReplacedTextKeeper = {
        frontmatter: FRONTMATTER,
        seal: async (body) => {
            if (options.locked) throw new Error('locked')
            return `SEALED(${body})`
        },
        record: async (text) => {
            if (options.refuses && text.includes(options.refuses)) return false
            recorded.push(text)
            return true
        },
    }
    return { keeps, recorded }
}

describe('keeping text that another write replaced', () => {
    it('keeps an envelope that lost as it is, under the frontmatter, with no key', async () => {
        const { keeps, recorded } = keeper({ locked: true })

        expect(await keepReplacedText({ unsaved: null, envelopes: ['ENVELOPE'] }, keeps)).toBe(true)
        expect(recorded).toEqual([fence('ENVELOPE')])
    })

    it('seals an unsaved body first', async () => {
        const { keeps, recorded } = keeper()

        expect(await keepReplacedText({ unsaved: '- water the beans', envelopes: ['ENVELOPE'] }, keeps)).toBe(true)
        expect(recorded).toEqual([fence('ENVELOPE'), fence('SEALED(- water the beans)')])
    })

    it('answers that not everything was kept when one version could not be queued', async () => {
        const { keeps } = keeper({ refuses: 'SECOND' })

        expect(await keepReplacedText({ unsaved: null, envelopes: ['FIRST', 'SECOND'] }, keeps)).toBe(false)
    })

    it('keeps nothing on a graph with no Version History, or with nothing to keep', async () => {
        expect(await keepReplacedText({ unsaved: '- water the beans', envelopes: [] }, null)).toBe(false)
        expect(await keepReplacedText({ unsaved: null, envelopes: [] }, keeper().keeps)).toBe(false)
    })
})
