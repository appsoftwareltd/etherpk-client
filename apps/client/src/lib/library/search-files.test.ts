import { describe, expect, it, vi } from 'vitest'

import type { GraphFile } from '#lib/storage/graph-files.js'

import { SEARCH_FILE_LIMIT, createFileNameSearch } from './search-files'

const file = (name: string, id = name): GraphFile => ({ id, ref: `../assets/${id}`, name })

describe('createFileNameSearch', () => {
    it('answers the files whose names match, best first, each with its reference and kind', async () => {
        const search = createFileNameSearch(async () => [file('seed-list.pdf'), file('bean-rows.png'), file('Seed orders 2027.csv'), file('pond.txt')])
        // Both names start with the word typed, so they tie and go by name.
        expect(await search('seed')).toEqual([
            { label: 'Seed orders 2027.csv', target: '../assets/Seed orders 2027.csv', detail: 'File', score: 300 },
            { label: 'seed-list.pdf', target: '../assets/seed-list.pdf', detail: 'PDF', score: 300 },
        ])
        expect(await search('heron')).toEqual([])
    })

    it('matches a name written with hyphens by its words, as the Library_s filter does', async () => {
        const search = createFileNameSearch(async () => [file('the-vegetable-year.epub')])
        expect((await search('vegetable year')).map((row) => row.label)).toEqual(['the-vegetable-year.epub'])
    })

    it('leaves out a file matched only by the starts of its words beside one that holds the words', async () => {
        // p, l, a and n start the words of photo-lake-at-night, so alone it still matches "plan".
        const search = createFileNameSearch(async () => [file('photo-lake-at-night.jpg'), file('garden-plan.pdf')])
        expect((await search('plan')).map((row) => row.label)).toEqual(['garden-plan.pdf'])
        const alone = createFileNameSearch(async () => [file('photo-lake-at-night.jpg')])
        expect((await alone('plan')).map((row) => row.label)).toEqual(['photo-lake-at-night.jpg'])
    })

    it('reads quote marks and minus words as Search reads them for names', async () => {
        const search = createFileNameSearch(async () => [file('garden-plan.pdf'), file('plan-of-the-garden.pdf'), file('kitchen-plan.pdf')])
        expect((await search('"garden plan"')).map((row) => row.label)).toEqual(['garden-plan.pdf'])
        expect((await search('plan -garden')).map((row) => row.label)).toEqual(['kitchen-plan.pdf'])
        expect(await search('-garden')).toEqual([])
    })

    it('leaves out a file whose name this device cannot read', async () => {
        const search = createFileNameSearch(async () => [file('', 'aaaa'), file('a-plan.pdf')])
        expect((await search('a')).map((row) => row.label)).toEqual(['a-plan.pdf'])
    })

    it('offers no more than its limit', async () => {
        const search = createFileNameSearch(async () => Array.from({ length: SEARCH_FILE_LIMIT + 9 }, (_, n) => file(`row-${n}.png`)))
        expect(await search('row')).toHaveLength(SEARCH_FILE_LIMIT)
    })

    it('lists the files once for the keystrokes of a search, and again once the listing is old', async () => {
        let clock = 1000
        const list = vi.fn(async () => [file('seed-list.pdf')])
        const search = createFileNameSearch(list, () => clock)
        await Promise.all([search('s'), search('se'), search('see')])
        expect(list).toHaveBeenCalledTimes(1)
        clock += 20_000
        await search('seed')
        expect(list).toHaveBeenCalledTimes(2)
    })

    it('asks again after a listing that failed', async () => {
        const list = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([file('seed-list.pdf')])
        const search = createFileNameSearch(list)
        await expect(search('seed')).rejects.toThrow('offline')
        expect((await search('seed')).map((row) => row.label)).toEqual(['seed-list.pdf'])
    })
})
