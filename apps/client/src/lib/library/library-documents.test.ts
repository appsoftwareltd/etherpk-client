import { describe, expect, it } from 'vitest'

import { type LibraryDocument, listLibraryDocuments } from './library-documents'

const page = (concept: string, isProtected = false): LibraryDocument => ({ concept, kind: 'page', protected: isProtected })
const day = (concept: string): LibraryDocument => ({ concept, kind: 'journal', protected: false })

const GRAPH = [page('Watering'), day('2026-11-28'), page('compost'), page('[[Garden]] Notes'), day('2026-12-05'), page('Bank', true), page('Bed 10'), page('Bed 2')]
const names = (rows: LibraryDocument[]) => rows.map((row) => row.concept)

describe('listLibraryDocuments', () => {
    it('lists every document by name, whatever its case, with numbers in counting order', () => {
        expect(names(listLibraryDocuments(GRAPH, '', 'name'))).toEqual(['[[Garden]] Notes', '2026-11-28', '2026-12-05', 'Bank', 'Bed 2', 'Bed 10', 'compost', 'Watering'])
    })

    it('lists pages by name and then journal entries, the newest day first, when sorted by kind', () => {
        expect(names(listLibraryDocuments(GRAPH, '', 'kind'))).toEqual(['[[Garden]] Notes', 'Bank', 'Bed 2', 'Bed 10', 'compost', 'Watering', '2026-12-05', '2026-11-28'])
    })

    it('narrows by name as Search does, so a scoped concept is found by its words', () => {
        expect(names(listLibraryDocuments(GRAPH, 'garden notes', 'name'))).toEqual(['[[Garden]] Notes'])
        expect(names(listLibraryDocuments(GRAPH, 'bed', 'kind'))).toEqual(['Bed 2', 'Bed 10'])
    })

    it('answers nothing for a filter no name matches, and everything for one of spaces', () => {
        expect(listLibraryDocuments(GRAPH, 'polytunnel', 'name')).toEqual([])
        expect(listLibraryDocuments(GRAPH, '   ', 'name')).toHaveLength(GRAPH.length)
    })

    it('keeps a protected document in the list, marked', () => {
        expect(listLibraryDocuments(GRAPH, 'bank', 'name')).toEqual([page('Bank', true)])
    })

    it('leaves the list it was given as it was', () => {
        const before = names(GRAPH)
        listLibraryDocuments(GRAPH, '', 'kind')
        expect(names(GRAPH)).toEqual(before)
    })
})
