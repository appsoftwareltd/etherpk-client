import { describe, expect, it } from 'vitest'

import type { FileDeletePlan } from './asset-delete'
import { fileDeleteQuestion, namesSentence } from './file-delete-question'

const KEPT = 'Any member can restore it from the Library for 365 days.'
const plan = (overrides: Partial<FileDeletePlan> = {}): FileDeletePlan => ({ allowed: true, usageKnown: true, documents: [], references: 0, linked: false, ...overrides })
const docs = (...concepts: string[]) => concepts.map((concept) => ({ concept, kind: 'page' as const, references: 1 }))

describe('namesSentence', () => {
    it('names up to three, and counts the rest', () => {
        expect(namesSentence(['Garden'])).toBe('Garden')
        expect(namesSentence(['Garden', 'Watering'])).toBe('Garden and Watering')
        expect(namesSentence(['Garden', 'Watering', 'Soil'])).toBe('Garden, Watering and Soil')
        expect(namesSentence(['Garden', 'Watering', 'Soil', 'Compost'])).toBe('Garden, Watering and 2 other documents')
        expect(namesSentence(['Garden', 'Watering', 'Soil', 'Compost', 'Shed'])).toBe('Garden, Watering and 3 other documents')
    })
})

describe('fileDeleteQuestion', () => {
    it('asks about a file nothing links to', () => {
        expect(fileDeleteQuestion({ name: 'pond-notes.txt', plan: plan(), keptSentence: KEPT })).toEqual({
            title: 'Delete pond-notes.txt?',
            lines: ['No document uses this file.', KEPT],
            documents: [],
            warning: null,
            confirm: 'Delete',
            unlink: false,
        })
    })

    it('names the documents that link to the file and says their links will show it as missing', () => {
        const asked = fileDeleteQuestion({ name: 'seed-list.pdf', plan: plan({ documents: docs('Garden', 'Watering'), references: 2, linked: true }), keptSentence: KEPT })
        expect(asked.lines).toEqual(['Garden and Watering link to this file. Those links will show the file as missing.', KEPT])
        expect(asked.confirm).toBe('Delete')
        expect(asked.documents).toEqual([])
    })

    it('says "links" for one document and lists every document when more are linked than the sentence names', () => {
        expect(fileDeleteQuestion({ name: 'a.pdf', plan: plan({ documents: docs('Garden'), linked: true }), keptSentence: KEPT }).lines[0]).toBe(
            'Garden links to this file. That link will show the file as missing.',
        )
        const many = fileDeleteQuestion({ name: 'a.pdf', plan: plan({ documents: docs('Garden', 'Watering', 'Soil', 'Compost'), linked: true }), keptSentence: KEPT })
        expect(many.lines[0]).toBe('Garden, Watering and 2 other documents link to this file. Those links will show the file as missing.')
        expect(many.documents).toEqual(['Garden', 'Watering', 'Soil', 'Compost'])
    })

    it('reads a journal entry named by its day as one document, not as a count', () => {
        expect(fileDeleteQuestion({ name: 'a.pdf', plan: plan({ documents: docs('2026-12-08'), linked: true }), keptSentence: KEPT }).lines[0]).toBe(
            '2026-12-08 links to this file. That link will show the file as missing.',
        )
    })

    it('counts Quick Notes among the links', () => {
        expect(fileDeleteQuestion({ name: 'a.png', plan: plan({ documents: docs('Garden'), quickNotes: 2, linked: true }), keptSentence: KEPT }).lines[0]).toBe(
            'Garden and 2 quick notes link to this file. Those links will show the file as missing.',
        )
        expect(fileDeleteQuestion({ name: 'a.png', plan: plan({ quickNotes: 1, linked: true }), keptSentence: KEPT }).lines[0]).toBe(
            'A quick note links to this file. That link will show the file as missing.',
        )
    })

    it('from the trash in a document: offers to remove the reference, names only the other documents, and says "also"', () => {
        const only = fileDeleteQuestion({ name: 'a.png', plan: plan({ documents: docs('Garden'), references: 1 }), keptSentence: KEPT, fromDocument: 'Garden' })
        expect(only).toMatchObject({ lines: ['This is the only place the file is used.', KEPT], unlink: true, confirm: 'Delete the file' })
        const shared = fileDeleteQuestion({ name: 'a.png', plan: plan({ documents: docs('Garden', 'Watering'), references: 2, linked: true }), keptSentence: KEPT, fromDocument: 'Garden' })
        expect(shared.lines[0]).toBe('Watering also links to this file. That link will show the file as missing.')
    })

    it('says where the file is used is not known while the index builds', () => {
        expect(fileDeleteQuestion({ name: 'a.png', plan: plan({ usageKnown: false }), keptSentence: KEPT }).lines[0]).toBe(
            'Where this file is used is not known yet, because this graph is still being read. A link to it will show the file as missing.',
        )
    })

    it('offers nothing to delete while offline or while a permanent delete waits for the index, and still offers to remove the reference', () => {
        const offline = fileDeleteQuestion({ name: 'a.png', plan: plan({ allowed: false, blockedBy: 'offline' }), keptSentence: KEPT, fromDocument: 'Garden' })
        expect(offline).toMatchObject({ confirm: null, unlink: true })
        expect(offline.lines).toEqual(['a.png cannot be deleted while this device is offline. Try again once it is back online.', 'You can remove the reference from this document now.'])
        const waiting = fileDeleteQuestion({ name: 'a.png', plan: plan({ allowed: false, blockedBy: 'index-building', usageKnown: false }), keptSentence: 'This cannot be undone.' })
        expect(waiting.confirm).toBeNull()
        expect(waiting.lines[0]).toMatch(/^a\.png cannot be deleted yet\./)
    })

    it('calls an EBook_s notes highlights', () => {
        expect(fileDeleteQuestion({ name: 'notes.epub', plan: plan(), keptSentence: KEPT, holdings: { annotated: true, favourite: false } }).lines[2]).toBe(
            'Your highlights on notes.epub are removed with the file.',
        )
    })

    it('says what the person loses with the file, and warns about protected documents that went unchecked', () => {
        const asked = fileDeleteQuestion({ name: 'guide.pdf', plan: plan({ lockedProtected: 1 }), keptSentence: KEPT, holdings: { annotated: true, favourite: true } })
        expect(asked.lines[2]).toBe('Your annotations on guide.pdf and the Favourite that opens it are removed with the file.')
        expect(asked.warning).toBe('1 protected document was not checked. A link to this file there will show the file as missing.')
    })

    it('counts every protected document not checked, however it went unread', () => {
        expect(fileDeleteQuestion({ name: 'a.pdf', plan: plan({ lockedProtected: 12, unreadProtected: 1 }), keptSentence: KEPT }).warning).toBe(
            '13 protected documents were not checked. A link to this file in one of those protected documents will show the file as missing.',
        )
    })
})
