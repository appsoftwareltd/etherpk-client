/**
 * What a PDF's and an EBook's reader hold to keep a person's [[Reading Place]]: the rule's state
 * (`reading-place-visit.ts`), the wait before a place is written, and the store it is written to.
 * Plain, with each reader keeping the reactive copies it draws from (`changed`), because this tier
 * of test does not compile runes and the rule's wiring is what needs testing.
 *
 * A reader's own keeper (`pdf/pdf-reading-place.ts`, `ebook/ebook-reading-place.ts`) says what an
 * open, a link and a move are for that reader, and this writes the place when the rule says to.
 */
import type { KeptPlace, Stamped } from '#lib/document/reading-place.js'

import { type Here, newVisitState, type PlaceOffer, placeOffer, type PlaceRules, type UndoForgetOutcome, type VisitEffect, type VisitEvent, visitStep } from './reading-place-visit'

/** How long a person stays on a place before it is written: a scroll or a run of page turns writes once, where it ends. */
export const PLACE_WRITE_DELAY_MS = 1500

/** The part of a PDF's or an EBook's store that holds the place. */
export interface PlaceStore<Q> {
    state(): KeptPlace<Q & Stamped>
    subscribe(listener: () => void): () => void
    setPlace(place: Q & Stamped): void
    forgetPlace(at: number): () => void
}

export interface PlaceKeeperHost<Q> {
    /** Show a place: the person asked for it, or it arrived from another device just after the file opened. */
    goTo(place: Q & Stamped): void
    /** What the bar offers, or whether there is a place, may have changed. */
    changed(): void
}

export class ReadingPlaceKeeper<Q> {
    private state = newVisitState<Q>()
    private store: PlaceStore<Q> | null = null
    private stopStore: (() => void) | null = null
    /** Lifts the forget this reader made last. */
    private liftForget: (() => void) | null = null
    private restTimer: ReturnType<typeof setTimeout> | undefined

    constructor(
        private readonly rules: PlaceRules<Q>,
        private readonly host: PlaceKeeperHost<Q>,
    ) {}

    /** The Reading Place in force, or null when there is none. */
    get place(): (Q & Stamped) | null {
        return this.state.place
    }

    /** What the bar offers, or null for no bar. */
    get offer(): PlaceOffer<Q> | null {
        return placeOffer(this.state)
    }

    /** Whether the file is up. */
    get isOpen(): boolean {
        return this.state.here !== null
    }

    /** Read the place from the file's store, and hear of every change to it: this reader's, another tab's, another device's. */
    attach(store: PlaceStore<Q>): void {
        this.store = store
        this.hear()
        this.stopStore = store.subscribe(() => this.hear())
    }

    private hear(): void {
        if (!this.store) return
        const { place, forgotAt } = this.store.state()
        this.dispatch({ type: 'stored', place, forgotAt, now: Date.now() })
    }

    /** The file is up at `here`: opened plainly, or by a link. */
    protected opened(here: Here<Q>, link: boolean): void {
        this.dispatch({ type: 'opened', here, link, now: Date.now() })
    }

    /** A link moved the open file to `here`. What the person had not yet rested on is not written from there. */
    protected linked(here: Here<Q>): void {
        this.cancelRest()
        this.dispatch({ type: 'linked', here })
    }

    /** The person moved to `here`, by reading on or by a jump inside the reader. The place is judged once they rest. */
    protected moved(here: Here<Q>, jump: boolean): void {
        this.dispatch({ type: 'moved', here, jump, now: Date.now() })
        this.cancelRest()
        this.restTimer = setTimeout(() => this.rest(), PLACE_WRITE_DELAY_MS)
    }

    private rest(): void {
        this.restTimer = undefined
        this.dispatch({ type: 'rested', now: Date.now() })
    }

    private cancelRest(): void {
        clearTimeout(this.restTimer)
        this.restTimer = undefined
    }

    /** **Keep my place here**. */
    keepHere(): void {
        this.cancelRest()
        this.dispatch({ type: 'keepHere', now: Date.now() })
    }

    /** **Go to …**, the place. */
    goToPlace(): void {
        this.cancelRest()
        this.dispatch({ type: 'goToPlace' })
    }

    /** **Forget my place**. Answers whether there was one to forget. */
    forget(): boolean {
        return this.dispatch({ type: 'forget', now: Date.now() }).some((effect) => effect.type === 'forget')
    }

    /** Undo the forget this reader made last. Answers what it came to, or null when there was none to undo. */
    undoForget(): UndoForgetOutcome<Q> | null {
        const undone = this.dispatch({ type: 'undoForget' }).find((effect) => effect.type === 'undone')
        if (!undone) return null
        const { type: _type, ...outcome } = undone
        return outcome
    }

    /** The tab is going: what the person reached and had not rested on is written, unless a visit holds the place. */
    destroy(): void {
        if (this.restTimer !== undefined) {
            this.cancelRest()
            this.dispatch({ type: 'closing', now: Date.now() })
        }
        this.stopStore?.()
        this.stopStore = null
        this.store = null
    }

    /**
     * One event through the rule. The state is set before anything is done about it, because a store
     * tells its listeners of a write as it is made, and that news must find the write already known.
     */
    private dispatch(event: VisitEvent<Q>): VisitEffect<Q>[] {
        const next = visitStep(this.rules, this.state, event)
        this.state = next.state
        for (const effect of next.effects) this.run(effect)
        this.host.changed()
        return next.effects
    }

    private run(effect: VisitEffect<Q>): void {
        if (effect.type === 'write') this.store?.setPlace(effect.place)
        else if (effect.type === 'goTo') this.host.goTo(effect.place)
        else if (effect.type === 'forget') this.liftForget = this.store?.forgetPlace(effect.at) ?? null
        else if (effect.type === 'unforget') {
            this.liftForget?.()
            this.liftForget = null
        }
    }
}
