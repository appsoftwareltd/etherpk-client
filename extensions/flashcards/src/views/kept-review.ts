/**
 * The Review tab's session, kept while the tab is out of sight on a phone.
 *
 * A desktop keeps every tab mounted until it is closed, so the Review tab's component, and the
 * session it holds, last while another tab is in front. A phone draws one View at a time and
 * unmounts the others, so Show in document, a link followed in a Question or Open in document took
 * the Review away with its Undo, the answer shown, and a Review Ahead or Preview all under way: the
 * tab came back with a new Review. The extension keeps the one session here instead, so a tab that
 * mounts again for the same scope goes on with it.
 *
 * One session at a time: a Review of another scope (or after the Review History was deleted, which
 * is in the key) closes the one kept. On a desktop a tab that goes has been closed, so its session
 * closes with it, as before. On a phone the person may have closed the tab rather than looked at
 * another; the next Review of the same scope then goes on where that one was, as pressing Review
 * again does while the tab is open.
 *
 * Framework-free, so its rules are tested without Svelte (`kept-review.test.ts`).
 */

/** What a kept session must offer: a way to stop it. */
export interface Closable {
    close(): void
}

export interface ReviewKeeper<S extends Closable> {
    /** The session for `key`: the one kept when it is for the same key, else a new one from `start`, kept from then on. */
    open(key: string, start: () => S): S
    /** The tab showing `session` went: kept for the tab's next mount where `keepWhileHidden` says so, else closed. */
    release(session: S): void
    /** The Flashcard whose answer `session` showed when the tab last drew it, or null. */
    revealed(session: S): string | null
    /** Say which Flashcard's answer `session` shows, or null; heard only for the session kept. */
    setRevealed(session: S, id: string | null): void
    /** Close the session kept: Flashcards stopped. */
    stop(): void
}

/** `keepWhileHidden`: true where a tab that goes may only be out of sight (a phone), false where it was closed. */
export function createReviewKeeper<S extends Closable>(keepWhileHidden: () => boolean): ReviewKeeper<S> {
    let kept: { key: string; session: S; revealed: string | null } | null = null
    // Each session is closed once: the tab lets go of one this keeper has already closed for a new scope.
    const closed = new WeakSet<S>()
    const close = (session: S) => {
        if (closed.has(session)) return
        closed.add(session)
        session.close()
    }

    const forget = () => {
        const session = kept?.session
        kept = null
        if (session) close(session)
    }

    return {
        open(key, start) {
            if (kept?.key === key) return kept.session
            forget()
            const session = start()
            kept = { key, session, revealed: null }
            return session
        },
        release(session) {
            if (kept?.session !== session) {
                close(session)
                return
            }
            if (!keepWhileHidden()) forget()
        },
        revealed(session) {
            return kept?.session === session ? kept.revealed : null
        },
        setRevealed(session, id) {
            if (kept?.session === session) kept.revealed = id
        },
        stop: forget,
    }
}
