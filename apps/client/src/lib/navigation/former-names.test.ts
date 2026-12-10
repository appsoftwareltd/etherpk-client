import { describe, expect, it, vi } from 'vitest'

import { FORMER_NAMES_KEY_PREFIX, type FormerName, createFormerNames, followFormerName, formerNameMessage, recordFormerName } from './former-names'

/** A graph's documents by name: each page's title, and the aliases that answer to it. */
function graph(pages: Record<string, string[]>) {
    const owner = new Map<string, string>()
    for (const [title, aliases] of Object.entries(pages)) {
        for (const name of [title, ...aliases]) owner.set(name.toLowerCase(), title)
    }
    return (name: string) => owner.get(name.toLowerCase()) ?? null
}

/** Former Names, and a record that numbers itself as the store does. */
function formerNames() {
    const names = new Map<string, FormerName>()
    let clock = 0
    return {
        names,
        record: (from: string, to: string) => recordFormerName(names, from, to, clock++),
        /** A rename begun now and recorded later, as one made here is. */
        begin: () => {
            const since = clock++
            return (from: string, to: string) => recordFormerName(names, from, to, clock++, since)
        },
    }
}

describe('Former Names', () => {
    it('lead a history entry under the old name to the renamed page', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        expect(followFormerName(names, 'Garden', graph({ 'Vegetable Garden': [], Kitchen: [] }))).toBe('Vegetable Garden')
        // Names are matched as concepts are: case does not count.
        expect(followFormerName(names, 'garden', graph({ 'Vegetable Garden': [] }))).toBe('Vegetable Garden')
    })

    it('follow a page through a chain of renames to its name now', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        record('Vegetable Garden', 'Allotment')
        const now = graph({ Allotment: [] })
        expect(followFormerName(names, 'Garden', now)).toBe('Allotment')
        expect(followFormerName(names, 'Vegetable Garden', now)).toBe('Allotment')
    })

    it('lead to a page renamed back to its first name, under any of its names', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        record('Vegetable Garden', 'Garden')
        record('Garden', 'Allotment')
        const now = graph({ Allotment: [] })
        expect(followFormerName(names, 'Vegetable Garden', now)).toBe('Allotment')
        expect(followFormerName(names, 'Garden', now)).toBe('Allotment')
    })

    it('forget a name that would lead to itself', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        record('Vegetable Garden', 'Garden')
        expect([...names.keys()]).toEqual(['vegetable garden'])
    })

    it('lead to the page when a rename made here is recorded after one followed from another device', () => {
        // The rename made here is recorded once the store has finished it; the page was renamed
        // again on another device meanwhile, and Shed then took the name between.
        const { names, record, begin } = formerNames()
        const here = begin()
        record('Vegetable Garden', 'Allotment')
        here('Garden', 'Vegetable Garden')
        expect(followFormerName(names, 'Garden', graph({ Allotment: [], 'Vegetable Garden': [] }))).toBe('Allotment')
    })

    it('leave a name another page left while a rename made here waited to be recorded', () => {
        const { names, record, begin } = formerNames()
        record('Garden', 'Vegetable Garden')
        const here = begin()
        // Meanwhile, on another device, Shed took the name Garden and left it for Pantry.
        record('Garden', 'Pantry')
        here('Vegetable Garden', 'Allotment')
        // Garden's newer rename stands; the one made here leads on from Vegetable Garden.
        expect(followFormerName(names, 'Garden', graph({ Pantry: [], Allotment: [] }))).toBe('Pantry')
        expect(followFormerName(names, 'Vegetable Garden', graph({ Pantry: [], Allotment: [] }))).toBe('Allotment')
    })

    it('give way to a page created under the old name', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        expect(followFormerName(names, 'Garden', graph({ Garden: [], 'Vegetable Garden': [] }))).toBeNull()
    })

    it('give way to a page that has the old name as an alias', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        expect(followFormerName(names, 'Garden', graph({ Shed: ['Garden'], 'Vegetable Garden': [] }))).toBeNull()
    })

    it('lead nowhere once the renamed page has gone', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        expect(followFormerName(names, 'Garden', graph({ Kitchen: [] }))).toBeNull()
    })

    it('reach the page that answers to the new name, when it is now an alias', () => {
        const { names, record } = formerNames()
        record('Garden', 'Vegetable Garden')
        expect(followFormerName(names, 'Garden', graph({ Allotment: ['Vegetable Garden'] }))).toBe('Allotment')
    })

    it('record nothing for a change of case alone, which the old spelling still reaches', () => {
        const { names, record } = formerNames()
        record('Garden', 'garden')
        expect(names.size).toBe(0)
    })
})

describe('formerNameMessage', () => {
    it('says the old name is now the new one', () => {
        expect(formerNameMessage('Garden', 'Vegetable Garden')).toBe('Garden is now Vegetable Garden.')
    })
})

describe('createFormerNames', () => {
    function memoryStorage(): Storage {
        const items = new Map<string, string>()
        return {
            get length() {
                return items.size
            },
            clear: () => items.clear(),
            getItem: (key) => items.get(key) ?? null,
            key: (index) => [...items.keys()][index] ?? null,
            removeItem: (key) => void items.delete(key),
            setItem: (key, value) => void items.set(key, value),
        }
    }

    it('keeps each graph’s Former Names on this device, apart from other graphs’', () => {
        const storage = memoryStorage()
        createFormerNames('graph-a', storage).record('Garden', 'Vegetable Garden')
        const now = graph({ 'Vegetable Garden': [] })
        expect(createFormerNames('graph-a', storage).follow('Garden', now)).toBe('Vegetable Garden')
        expect(createFormerNames('graph-b', storage).follow('Garden', now)).toBeNull()
        expect(storage.getItem(`${FORMER_NAMES_KEY_PREFIX}graph-a`)).not.toBeNull()
    })

    it('starts empty from a stored list it cannot read, and says so in the console', () => {
        const storage = memoryStorage()
        storage.setItem(`${FORMER_NAMES_KEY_PREFIX}graph-a`, '{not json')
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const names = createFormerNames('graph-a', storage)
        expect(names.follow('Garden', graph({ 'Vegetable Garden': [] }))).toBeNull()
        expect(warn).toHaveBeenCalled()
        warn.mockRestore()
    })

    it('keeps the most recent renames when the list is full', () => {
        const storage = memoryStorage()
        const names = createFormerNames('graph-a', storage)
        for (let i = 0; i < 600; i++) names.record(`Page ${i}`, `Page ${i} renamed`)
        const again = createFormerNames('graph-a', storage)
        expect(again.follow('Page 599', graph({ 'Page 599 renamed': [] }))).toBe('Page 599 renamed')
        expect(again.follow('Page 0', graph({ 'Page 0 renamed': [] }))).toBeNull()
    })
})
