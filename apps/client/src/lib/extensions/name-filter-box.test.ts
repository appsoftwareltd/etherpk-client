import { describe, expect, it, vi } from 'vitest'

import type { NameFilterOptions } from '@appsoftwareltd/etherpk-extension-api'

import type { ConceptCandidate } from '#lib/document/index-db.js'

import { mountedNameFilter, nameFilterList, noNameMatch, type DrawNameFilter, type NameFilterBoxProps } from './name-filter-box'

const page = (display: string): ConceptCandidate => ({ display, key: display.toLowerCase(), kind: 'page' })
const CONCEPTS: ConceptCandidate[] = [
    page('Garden'),
    page('Garden Beds'),
    page('Kitchen'),
    { display: 'Plot', key: 'plot', kind: 'alias', canonical: 'Garden' },
    { display: 'Greenhouse', key: 'greenhouse', kind: 'pageless', references: 2 },
    { display: '2026-12-07', key: '2026-12-07', kind: 'journal' },
]

describe('a Name Filter that takes a new name (a Concept field)', () => {
    it('offers the typed words as a new name after the names that match, when no name is those words', () => {
        const list = nameFilterList(true, 'gar', CONCEPTS, { allowNew: true })
        expect(list.kind === 'names' && list.names.map((name) => name.display)).toEqual(['Garden', 'Garden Beds'])
        expect(list.kind === 'names' && list.newName).toBe('gar')
    })

    it('offers the new name alone, in place of saying none matches', () => {
        expect(nameFilterList(true, ' Orchard ', CONCEPTS, { allowNew: true })).toEqual({ kind: 'names', names: [], newName: 'Orchard' })
    })

    it('offers no new name for words that are a name already, by any case or by an alias', () => {
        for (const typed of ['garden', 'GARDEN', 'Plot', 'greenhouse', '2026-12-07']) {
            const list = nameFilterList(true, typed, CONCEPTS, { allowNew: true })
            expect(list.kind === 'names' && list.newName, typed).toBeUndefined()
        }
    })

    it('offers no new name for words with nothing to name, nor without being asked', () => {
        expect(nameFilterList(true, ' [[ ]] ', CONCEPTS, { allowNew: true })).toEqual({ kind: 'closed' })
        expect(nameFilterList(true, 'Orchard', CONCEPTS)).toEqual({ kind: 'no-match' })
    })

    it('takes the brackets off a new name typed as a link', () => {
        expect(nameFilterList(true, '[[Orchard]]', CONCEPTS, { allowNew: true })).toEqual({ kind: 'names', names: [], newName: 'Orchard' })
    })
})

describe("what a Name Filter shows under its input", () => {
    it('shows nothing until a list is asked for, by typing or the down arrow', () => {
        expect(nameFilterList(false, 'Gar', CONCEPTS)).toEqual({ kind: 'closed' })
    })

    it('shows nothing for an empty box, or one holding only spaces or brackets', () => {
        for (const typed of ['', '   ', '[[', ' [[ ]] ']) expect(nameFilterList(true, typed, CONCEPTS)).toEqual({ kind: 'closed' })
    })

    it('offers the names that match, the best first: pages, aliases, journal entries and concepts with no page', () => {
        const list = nameFilterList(true, 'gar', CONCEPTS)
        expect(list.kind).toBe('names')
        expect(list.kind === 'names' && list.names.map((name) => name.display)).toEqual(['Garden', 'Garden Beds'])
        expect(nameFilterList(true, 'plot', CONCEPTS)).toEqual({ kind: 'names', names: [CONCEPTS[3]] })
        expect(nameFilterList(true, 'greenh', CONCEPTS)).toEqual({ kind: 'names', names: [CONCEPTS[4]] })
        expect(nameFilterList(true, '2026-12', CONCEPTS)).toEqual({ kind: 'names', names: [CONCEPTS[5]] })
    })

    it('offers the exact name before a longer one that starts with it', () => {
        const list = nameFilterList(true, 'Garden', [page('Garden Beds'), page('Garden')])
        expect(list.kind === 'names' && list.names.map((name) => name.display)).toEqual(['Garden', 'Garden Beds'])
    })

    it('offers at most eight names', () => {
        const many = Array.from({ length: 20 }, (_, i) => page(`Bed ${i + 1}`))
        const list = nameFilterList(true, 'bed', many)
        expect(list.kind === 'names' && list.names).toHaveLength(8)
    })

    it('says that nothing matches, in place of a list, for text that is no name', () => {
        expect(nameFilterList(true, 'Orchard', CONCEPTS)).toEqual({ kind: 'no-match' })
        // Before the index has read any page there is nothing to match either.
        expect(nameFilterList(true, 'Garden', [])).toEqual({ kind: 'no-match' })
    })

    it('words the row with what was typed, as the other filters do', () => {
        expect(noNameMatch('  Orchard ')).toBe('No concept matches "Orchard".')
    })
})

describe('a Name Filter drawn for an extension', () => {
    /** A box that draws nothing: what it was drawn with, shown and whether it was taken away. */
    function standIn() {
        const drawn: { element: unknown; box: NameFilterBoxProps; shown: (string | null)[]; removed: number }[] = []
        const draw: DrawNameFilter = (element, box) => {
            const entry = { element, box, shown: [] as (string | null)[], removed: 0 }
            drawn.push(entry)
            return { show: (value) => void entry.shown.push(value), remove: () => void (entry.removed += 1) }
        }
        return { draw, drawn }
    }
    const options = (over: Partial<NameFilterOptions> = {}): NameFilterOptions => ({ value: 'Garden', onChoose: () => {}, label: 'Show only the beds of one concept', clearLabel: 'Show every bed', ...over })
    const element = {} as HTMLElement

    it("draws the box in the extension's element with the concept chosen and the extension's words", () => {
        const { draw, drawn } = standIn()
        mountedNameFilter(draw, element, options())
        expect(drawn).toHaveLength(1)
        expect(drawn[0].element).toBe(element)
        expect(drawn[0].box).toMatchObject({ value: 'Garden', label: 'Show only the beds of one concept', clearLabel: 'Show every bed' })
    })

    it('shows a choice in the box at once, and tells the extension', () => {
        const { draw, drawn } = standIn()
        const onChoose = vi.fn()
        mountedNameFilter(draw, element, options({ onChoose }))
        drawn[0].box.onchoose('Kitchen')
        drawn[0].box.onchoose(null)
        expect(drawn[0].shown).toEqual(['Kitchen', null])
        expect(onChoose.mock.calls).toEqual([['Kitchen'], [null]])
    })

    it('keeps the choice shown when the extension throws on hearing of it, and logs the failure', () => {
        const { draw, drawn } = standIn()
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            mountedNameFilter(
                draw,
                element,
                options({
                    onChoose: () => {
                        throw new Error('The beds could not be listed')
                    },
                }),
            )
            expect(() => drawn[0].box.onchoose('Kitchen')).not.toThrow()
            expect(drawn[0].shown).toEqual(['Kitchen'])
            expect(error).toHaveBeenCalledOnce()
        } finally {
            error.mockRestore()
        }
    })

    it('shows the concept the extension sets, without telling the extension of its own choice', () => {
        const { draw, drawn } = standIn()
        const onChoose = vi.fn()
        const mounted = mountedNameFilter(draw, element, options({ onChoose }))
        mounted.set('Kitchen')
        mounted.set(null)
        expect(drawn[0].shown).toEqual(['Kitchen', null])
        expect(onChoose).not.toHaveBeenCalled()
    })

    it('takes the box away once, and shows nothing in a box taken away', () => {
        const { draw, drawn } = standIn()
        const onChoose = vi.fn()
        const mounted = mountedNameFilter(draw, element, options({ onChoose }))
        mounted.destroy()
        mounted.destroy()
        mounted.set('Kitchen')
        // A choice that was already on its way when the box went is not told either.
        drawn[0].box.onchoose('Kitchen')
        expect(drawn[0].removed).toBe(1)
        expect(drawn[0].shown).toEqual([])
        expect(onChoose).not.toHaveBeenCalled()
    })
})
