/**
 * For the random UI run only (`pnpm verify:ui flashcards`), on a development Client (`context.dev`):
 * a clock the run can move on, so a learning step comes due without a minute's wait, and a second
 * writer, as another tab or device would be, that answers a Flashcard over the same Personal Records.
 * Put on the window as `__flashcardsDev`, which a production build never does.
 */
import type { ExtensionContext } from '@appsoftwareltd/etherpk-extension-api'

import type { Rating } from '../scheduler/fsrs'
import { LiveFlashcardsModel } from './flashcards-model'

export interface FlashcardsDevHooks {
    /** How far ahead of the device's clock the model's clock runs, in ms. */
    readonly ahead: number
    /** Move the model's clock on, and look again at once. */
    moveClock(ms: number): void
    /** Answer a Flashcard as another writer: true when that writer could review it now and saved the answer. */
    answerElsewhere(id: string, rating: Rating): Promise<boolean>
}

type DevWindow = { __flashcardsDev?: FlashcardsDevHooks }

/**
 * The model for `context`, with the hooks on the window in a development Client. Returns the model
 * and the way to take the hooks away again.
 */
export function devModel(context: ExtensionContext): { live: LiveFlashcardsModel; stopDev: () => void } {
    if (!context.dev) return { live: new LiveFlashcardsModel(context), stopDev: () => {} }
    let ahead = 0
    const now = () => Date.now() + ahead
    const live = new LiveFlashcardsModel(context, { now })
    let other: LiveFlashcardsModel | null = null
    const hooks: FlashcardsDevHooks = {
        get ahead() {
            return ahead
        },
        moveClock(ms) {
            ahead += ms
            live.touch()
            other?.touch()
        },
        async answerElsewhere(id, rating) {
            other ??= new LiveFlashcardsModel(context, { now })
            await other.start()
            const session = other.session({ kind: 'chosen', ids: [id], name: '' })
            const card = session.current
            if (!card || card.preview) {
                session.close()
                return false
            }
            await session.answer(rating)
            const saved = session.failure === null
            session.close()
            return saved
        },
    }
    ;(globalThis as DevWindow).__flashcardsDev = hooks
    return {
        live,
        stopDev: () => {
            other?.stop()
            if ((globalThis as DevWindow).__flashcardsDev === hooks) delete (globalThis as DevWindow).__flashcardsDev
        },
    }
}
