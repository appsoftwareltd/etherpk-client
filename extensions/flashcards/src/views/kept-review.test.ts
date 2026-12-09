import { describe, expect, it } from 'vitest'

import { createReviewKeeper } from './kept-review'

/** A stand-in for a Review session: it says whether it was closed. */
function fakeSession(name: string) {
    return {
        name,
        closed: 0,
        close() {
            this.closed += 1
        },
    }
}
type Fake = ReturnType<typeof fakeSession>

describe('the Review kept while its tab is out of sight', () => {
    it('gives a phone tab that comes back the same session, with the answer it showed', () => {
        const keeper = createReviewKeeper<Fake>(() => true)
        const first = keeper.open('graph', () => fakeSession('a'))
        keeper.setRevealed(first, 'card-1')
        // The phone shows the page: the tab goes, and the session waits for it.
        keeper.release(first)
        expect(first.closed).toBe(0)

        const again = keeper.open('graph', () => fakeSession('b'))
        expect(again).toBe(first)
        expect(keeper.revealed(again)).toBe('card-1')
    })

    it('closes a desktop tab’s session when the tab goes: the desktop keeps a tab mounted until it is closed', () => {
        const keeper = createReviewKeeper<Fake>(() => false)
        const first = keeper.open('graph', () => fakeSession('a'))
        keeper.release(first)
        expect(first.closed).toBe(1)

        const next = keeper.open('graph', () => fakeSession('b'))
        expect(next).not.toBe(first)
        expect(keeper.revealed(next)).toBeNull()
    })

    it('starts a new session for another scope, and closes the one kept', () => {
        const keeper = createReviewKeeper<Fake>(() => true)
        const first = keeper.open('graph', () => fakeSession('a'))
        keeper.setRevealed(first, 'card-1')
        const other = keeper.open('concept:garden', () => fakeSession('b'))
        expect(other).not.toBe(first)
        expect(first.closed).toBe(1)
        expect(keeper.revealed(other)).toBeNull()
        // The tab lets go of the first as it takes the second: closed once, never twice.
        keeper.release(first)
        expect(first.closed).toBe(1)
        expect(other.closed).toBe(0)
    })

    it('keeps the answer shown only for the session kept', () => {
        const keeper = createReviewKeeper<Fake>(() => true)
        const first = keeper.open('graph', () => fakeSession('a'))
        keeper.open('concept:garden', () => fakeSession('b'))
        keeper.setRevealed(first, 'card-1')
        expect(keeper.revealed(first)).toBeNull()
    })

    it('closes the session kept when Flashcards stop', () => {
        const keeper = createReviewKeeper<Fake>(() => true)
        const first = keeper.open('graph', () => fakeSession('a'))
        keeper.release(first)
        keeper.stop()
        expect(first.closed).toBe(1)
        expect(keeper.open('graph', () => fakeSession('b'))).not.toBe(first)
    })
})
