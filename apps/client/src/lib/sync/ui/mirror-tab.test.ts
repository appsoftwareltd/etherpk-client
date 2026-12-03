import { describe, expect, it } from 'vitest'

import { describeExcludedProtected, describeExportEstimate } from './mirror-tab'

describe('describeExportEstimate', () => {
    it('gives the size as the attachments’, which is what it measures', () => {
        expect(describeExportEstimate({ documents: 12, assets: 3, bytes: 4 * 1024 * 1024, protectedDocuments: 0 })).toBe(
            '12 documents and 3 attachments. The attachments are about 4 MiB.',
        )
        expect(describeExportEstimate({ documents: 1, assets: 1, bytes: 512, protectedDocuments: 0 })).toBe(
            '1 document and 1 attachment. The attachments are about 512 B.',
        )
    })

    it('names no size for a graph with no attachments, rather than "about 0 B"', () => {
        expect(describeExportEstimate({ documents: 3, assets: 0, bytes: 0, protectedDocuments: 0 })).toBe('3 documents and no attachments.')
    })
})

describe('an export that excludes protected documents (ADR 0216)', () => {
    const estimate = { documents: 12, assets: 3, bytes: 4 * 1024 * 1024, protectedDocuments: 2 }

    it('counts every document until the option is on', () => {
        expect(describeExportEstimate(estimate)).toBe('12 documents and 3 attachments. The attachments are about 4 MiB.')
    })

    it('counts the documents the archive will hold, and says how many are excluded', () => {
        expect(describeExportEstimate(estimate, true)).toBe(
            '10 documents and 3 attachments. The attachments are about 4 MiB. 2 protected documents are excluded.',
        )
        expect(describeExportEstimate({ documents: 2, assets: 0, bytes: 0, protectedDocuments: 1 }, true)).toBe(
            '1 document and no attachments. 1 protected document is excluded.',
        )
    })

    it('says nothing more when the graph has no protected document', () => {
        expect(describeExportEstimate({ documents: 3, assets: 0, bytes: 0, protectedDocuments: 0 }, true)).toBe(
            '3 documents and no attachments.',
        )
    })

    it('names the count and never a document', () => {
        expect(describeExcludedProtected(1)).toBe('1 protected document is excluded.')
        expect(describeExcludedProtected(4)).toBe('4 protected documents are excluded.')
    })
})
