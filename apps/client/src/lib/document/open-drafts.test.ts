import { afterEach, describe, expect, it } from 'vitest'

import { holdOpenDraft, isOpenDraft, resetOpenDrafts } from './open-drafts'

// Which Drafts are open in an editor now (`open-drafts.ts`): what lets a dialog that cannot open a
// part of a document say the document is a Draft, rather than that it was renamed or deleted.

afterEach(() => resetOpenDrafts())

describe('open Drafts', () => {
    it('knows a Draft while an editor shows it, by its concept in any case', () => {
        expect(isOpenDraft('2026-12-11')).toBe(false)
        const release = holdOpenDraft('Garden Notes')
        expect(isOpenDraft('garden notes')).toBe(true)
        release()
        expect(isOpenDraft('Garden Notes')).toBe(false)
    })

    it('keeps a Draft two editors show until both have let it go, and a second release does nothing', () => {
        const first = holdOpenDraft('Garden')
        const second = holdOpenDraft('Garden')
        first()
        first()
        expect(isOpenDraft('Garden')).toBe(true)
        second()
        expect(isOpenDraft('Garden')).toBe(false)
    })
})
