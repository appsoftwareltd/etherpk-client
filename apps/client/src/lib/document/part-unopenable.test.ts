import { describe, expect, it } from 'vitest'

import { partUnopenable } from './part-unopenable'

// What a dialog or a tab says when the document a part of it lives in cannot be opened
// (`part-unopenable.ts`): a Draft not created yet, said so with what to do, or else every reason the
// document may be missing.

describe('a part whose document cannot be opened', () => {
    it('says the document is a draft, and that typing in it creates it, when an editor shows it as one', () => {
        expect(partUnopenable('2026-12-11', 'the task', true)).toBe(
            '"2026-12-11" is a draft that has not been created yet, so the task cannot be opened here. Type in "2026-12-11" to create the document, then try again.',
        )
    })

    it('names every reason otherwise, in the owner’s words', () => {
        expect(partUnopenable('Garden', 'the task', false)).toBe('"Garden" was renamed, deleted or only exists as a draft, so the task cannot be opened here.')
        expect(partUnopenable('Garden', 'it', false)).toBe('"Garden" was renamed, deleted or only exists as a draft, so it cannot be opened here.')
    })
})
