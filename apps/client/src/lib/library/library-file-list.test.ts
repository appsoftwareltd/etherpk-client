import { describe, expect, it } from 'vitest'

import type { GraphFile } from '#lib/storage/graph-files.js'

import type { FileUsage } from './file-usage'
import { type FileListChoice, fileLabel, fileMatchKey, kindCounts, listFiles, totalSize, unusedCount } from './library-file-list'

const DAY = 86_400_000
const file = (name: string, size: number | undefined, day: number | undefined): GraphFile => ({ id: name, ref: `../assets/${name}`, name, ...(size === undefined ? {} : { size }), ...(day === undefined ? {} : { added: day * DAY }) })

const FILES = [file('bean-rows.webp', 400, 5), file('seed-catalogue.pdf', 18_000, 2), file('vegetable-year.epub', 7_000, 1), file('pruning.mp4', 200_000, 4), file('dawn-chorus.flac', 38_000, 3), file('harvest-log.csv', 20, 6), file('Bed 10.png', 9, undefined), file('Bed 2.png', undefined, 7)]
const USAGE: FileUsage = {
    documents: new Map([
        ['bean-rows.webp', [{ concept: 'Garden', kind: 'page' }, { concept: 'Season Guide', kind: 'page' }]],
        ['seed-catalogue.pdf', [{ concept: 'Seed Orders', kind: 'page' }]],
    ]),
    quickNotes: new Map([['harvest-log.csv', 1]]),
    unchecked: 0,
}
const choice = (over: Partial<FileListChoice> = {}): FileListChoice => ({ filter: '', kinds: new Set(), unusedOnly: false, sort: 'name', ...over })
const names = (files: GraphFile[]) => files.map((f) => f.name)

describe('listFiles', () => {
    it('lists every file by name, numbers in counting order', () => {
        expect(names(listFiles(FILES, USAGE, choice()))).toEqual(['bean-rows.webp', 'Bed 2.png', 'Bed 10.png', 'dawn-chorus.flac', 'harvest-log.csv', 'pruning.mp4', 'seed-catalogue.pdf', 'vegetable-year.epub'])
    })

    it('sorts by the day added either way, a file with no date as the oldest', () => {
        expect(names(listFiles(FILES, USAGE, choice({ sort: 'newest' }))).slice(0, 3)).toEqual(['Bed 2.png', 'harvest-log.csv', 'bean-rows.webp'])
        expect(names(listFiles(FILES, USAGE, choice({ sort: 'newest' }))).at(-1)).toBe('Bed 10.png')
        expect(names(listFiles(FILES, USAGE, choice({ sort: 'oldest' }))).slice(0, 2)).toEqual(['Bed 10.png', 'vegetable-year.epub'])
    })

    it('sorts by size, a file with no known size last, and by how much uses each', () => {
        expect(names(listFiles(FILES, USAGE, choice({ sort: 'largest' }))).slice(0, 2)).toEqual(['pruning.mp4', 'dawn-chorus.flac'])
        expect(names(listFiles(FILES, USAGE, choice({ sort: 'largest' }))).at(-1)).toBe('Bed 2.png')
        expect(names(listFiles(FILES, USAGE, choice({ sort: 'most-used' }))).slice(0, 3)).toEqual(['bean-rows.webp', 'harvest-log.csv', 'seed-catalogue.pdf'])
    })

    it('shows the kinds chosen, and every kind when none is', () => {
        expect(names(listFiles(FILES, USAGE, choice({ kinds: new Set(['image']) })))).toEqual(['bean-rows.webp', 'Bed 2.png', 'Bed 10.png'])
        expect(names(listFiles(FILES, USAGE, choice({ kinds: new Set(['pdf', 'ebook']) })))).toEqual(['seed-catalogue.pdf', 'vegetable-year.epub'])
        expect(names(listFiles(FILES, USAGE, choice({ kinds: new Set(['other']) })))).toEqual(['harvest-log.csv'])
    })

    it('shows only what nothing uses, counting a Quick Note as a use', () => {
        expect(names(listFiles(FILES, USAGE, choice({ unusedOnly: true })))).toEqual(['Bed 2.png', 'Bed 10.png', 'dawn-chorus.flac', 'pruning.mp4', 'vegetable-year.epub'])
        expect(unusedCount(FILES, USAGE)).toBe(5)
    })

    it('shows no file as not used while where files are used is not known', () => {
        expect(listFiles(FILES, null, choice({ unusedOnly: true }))).toEqual([])
        expect(unusedCount(FILES, null)).toBeNull()
        // Every file is still listed without the filter.
        expect(listFiles(FILES, null, choice({ sort: 'most-used' }))).toHaveLength(FILES.length)
    })

    it('narrows by name as Search does, the best match first whatever the sort, with the other choices applied', () => {
        expect(names(listFiles(FILES, USAGE, choice({ filter: 'bed', sort: 'largest' })))).toEqual(['Bed 2.png', 'Bed 10.png'])
        expect(names(listFiles(FILES, USAGE, choice({ filter: 'seed cat' })))).toEqual(['seed-catalogue.pdf'])
        // A file matched only by the starts of its words goes while another file holds the text.
        const plans = [file('photo-lake-at-night.jpg', 1, 1), file('garden-plan.pdf', 1, 1)]
        expect(names(listFiles(plans, USAGE, choice({ filter: 'plan' })))).toEqual(['garden-plan.pdf'])
        expect(names(listFiles(plans.slice(0, 1), USAGE, choice({ filter: 'plan' })))).toEqual(['photo-lake-at-night.jpg'])
        expect(listFiles(FILES, USAGE, choice({ filter: 'bed', kinds: new Set(['pdf']) }))).toEqual([])
    })

    it('matches the words of a name written with hyphens, underscores or dots', () => {
        expect(names(listFiles([file('seed-catalogue-2027.pdf', 1, 1), file('plot_photos.2025.zip', 1, 1)], USAGE, choice({ filter: 'catalogue 2027' })))).toEqual(['seed-catalogue-2027.pdf'])
        expect(names(listFiles([file('seed-catalogue-2027.pdf', 1, 1), file('plot_photos.2025.zip', 1, 1)], USAGE, choice({ filter: 'plot photos' })))).toEqual(['plot_photos.2025.zip'])
        expect(fileMatchKey('Seed-Catalogue_2027.PDF')).toBe(fileMatchKey('seed catalogue 2027 pdf'))
    })

    it('leaves the list it was given as it was', () => {
        const before = names(FILES)
        listFiles(FILES, USAGE, choice({ sort: 'largest' }))
        expect(names(FILES)).toEqual(before)
    })
})

describe('the Files tab_s figures', () => {
    it('counts the files of each kind and adds up the sizes that are known', () => {
        expect(kindCounts(FILES)).toEqual({ image: 3, pdf: 1, ebook: 1, video: 1, audio: 1, other: 1 })
        expect(totalSize(FILES)).toBe(400 + 18_000 + 7_000 + 200_000 + 38_000 + 20 + 9)
    })

    it('names a file whose name could not be read, and files it under Other', () => {
        const unnamed: GraphFile = { id: 'a1', ref: '../assets/a1', name: '' }
        expect(fileLabel(unnamed)).toBe('A file with no name')
        expect(kindCounts([unnamed]).other).toBe(1)
    })
})
