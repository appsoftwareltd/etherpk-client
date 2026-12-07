import { afterEach, describe, expect, it, vi } from 'vitest'

import { sanitizedIconMarkup, trustedIconMarkup } from '#lib/security/trusted-types.js'
import { clientIconNames, iconSvg, registerIcons } from './icons'

// Spies on the two ways an icon becomes trusted markup, each still doing its real work.
vi.mock('#lib/security/trusted-types.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('#lib/security/trusted-types.js')>()
    return {
        ...actual,
        trustedIconMarkup: vi.fn(actual.trustedIconMarkup),
        sanitizedIconMarkup: vi.fn(actual.sanitizedIconMarkup),
    }
})

afterEach(() => vi.clearAllMocks())

describe('extension icons under Trusted Types (ADR 0130)', () => {
    it("sends an extension's icon through DOMPurify, never through the Client's pass-through icon policy", () => {
        const undo = registerIcons({ 'kanban.lanes': '<rect x="1" y="1" width="3" height="9"/>' })
        iconSvg('kanban.lanes')
        expect(sanitizedIconMarkup).toHaveBeenCalledWith(expect.stringContaining('<rect x="1" y="1" width="3" height="9"/>'))
        expect(trustedIconMarkup).not.toHaveBeenCalled()
        undo()
    })

    it("keeps the Client's own icons, constant text in this repository, on the pass-through policy", () => {
        iconSvg('task')
        iconSvg('backlinks')
        iconSvg('no-such-icon')
        expect(trustedIconMarkup).toHaveBeenCalledTimes(3)
        expect(sanitizedIconMarkup).not.toHaveBeenCalled()
    })
})

describe('extension icons', () => {
    it("draws an icon an extension's manifest added, under its own name, on the 16-unit grid", () => {
        const undo = registerIcons({ 'kanban.lanes': '<rect x="1" y="1" width="3" height="9"/>' })
        expect(iconSvg('kanban.lanes')).toContain('<rect x="1" y="1" width="3" height="9"/>')
        expect(iconSvg('kanban.lanes')).toContain('viewBox="0 0 16 16"')
        undo()
        expect(iconSvg('kanban.lanes')).toContain('<circle cx="8" cy="8" r="2"')
    })

    it("never lets an extension's icon replace one of the Client's", () => {
        expect(() => registerIcons({ close: '<path d="M1 1"/>' })).toThrow('The icon "close" is the Client\'s own.')
    })
})

describe('iconSvg', () => {
    it('has a box with a lid for Archive, on the 16-unit grid', () => {
        expect(clientIconNames()).toContain('archive')
        expect(String(iconSvg('archive'))).toContain('viewBox="0 0 16 16"')
    })

    it('draws the table’s own icons on its 16-unit grid', () => {
        const svg = iconSvg('task')
        expect(svg).toContain('viewBox="0 0 16 16"')
        expect(svg).toContain('stroke-width="1.4"')
    })

    it('draws a Heroicon on its 24-unit grid with the stroke scaled, so it weighs the same beside the others', () => {
        // Heroicons 2.2.0 outline `link`, verbatim.
        const svg = iconSvg('backlinks')
        expect(svg).toContain('viewBox="0 0 24 24"')
        expect(svg).toContain('stroke-width="2.1"')
        expect(svg).toContain('d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244"')
        // A caller's own stroke width is scaled the same way.
        expect(iconSvg('backlinks', { strokeWidth: 1.2 })).toContain('stroke-width="1.8"')
    })

    it("draws Today's journal as the Heroicons calendar with a house in its corner, where a graph opens", () => {
        // Heroicons 2.2.0 outline `calendar` with its bottom right corner left open, and in the gap a
        // house adapted from Heroicons' `home`, drawn in the calendar's own line as `calendar-events`
        // draws its clock. One picture on the Explorer's button, the toolbar, the phone's top bar and
        // the slash menu's Today row.
        const svg = String(iconSvg('todays-journal', { strokeWidth: 1 }))
        expect(svg).toContain('viewBox="0 0 24 24"')
        expect(svg).toContain('stroke-width="1.5"')
        const [calendar, house] = [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1])
        // The pins and the top of the calendar are Heroicons' own; its outline stops short of the corner.
        expect(calendar).toContain('M6.75 3v2.25M17.25 3v2.25')
        expect(calendar).toContain('M21 11.25V7.5')
        expect(calendar).not.toContain('21 18.75')
        // The house: a roof and two walls on a floor, in the corner the calendar leaves open.
        expect(house).toBe('M12.75 16.5 17.625 11.625 22.5 16.5M14.25 15v6.75h6.75V15')
    })

    it("draws the old calendar with today's dot under its own name still, for an extension that names it", () => {
        // `today` is Stable (ADR 0120); the Client itself draws `todays-journal` for today now.
        expect(String(iconSvg('today'))).toContain('<circle cx="8" cy="10" r="1.3"')
        expect(String(iconSvg('today'))).not.toBe(String(iconSvg('todays-journal')))
    })

    it('escapes the label, the one value in the markup that is not a number or a table entry', () => {
        expect(String(iconSvg('lock', { label: 'A "quoted" <b>name</b> & more' }))).toContain(
            'aria-label="A &quot;quoted&quot; &lt;b&gt;name&lt;/b&gt; &amp; more"',
        )
    })
})
