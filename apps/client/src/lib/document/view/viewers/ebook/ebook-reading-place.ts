/**
 * An EBook's [[Reading Place]] as its reader keeps it: what counts as a move, a jump and a step, over
 * the rule both readers share (`../reading-place-visit.ts`). Plain, so that the unit tests reach it.
 *
 * A step is a page turn. The frame reports each place the EBook comes to (`relocated`), and after
 * it, when the person read on to that place by a turn, a swipe or a scroll that came to rest, says
 * so (`readOn`). The reader says which places it jumped to: the contents, the percent box, Find,
 * Back, or a link in the EBook. A link visit goes on from where a jump lands. A place that is
 * neither is the text settling after a change of size, which is no turn and moves no visit.
 *
 * An EBook only opened writes no place, so what counts as the person's first move matters: a turn,
 * a jump, or a place past the passage the EBook opened at. A nearer place with no turn behind it is
 * the layout settling, as when the reading font arrives.
 */
import { type PlaceKeeperHost, ReadingPlaceKeeper } from '../reading-place-keeper'
import type { Here, PlaceRules } from '../reading-place-visit'

/** Where a reader is in an EBook: the CFI of the screen in view, how far through its end is, and its chapter. */
export interface EbookPosition {
    cfi: string
    fraction: number
    chapter?: string
}

/** A place at least this far from the screen in view, as a share of the EBook, is worth offering. Nearer is the same passage. */
export const PLACE_WORTH_OFFERING = 0.005

export const ebookPlaceRules: PlaceRules<EbookPosition> = {
    samePlace: (here, place) => here.cfi === place.cfi || Math.abs(here.fraction - place.fraction) < PLACE_WORTH_OFFERING,
}

export class EbookReadingPlace extends ReadingPlaceKeeper<EbookPosition> {
    /** Page turns since the EBook opened, forward less back. */
    private turns = 0
    /** The place last counted, which the next one is measured from. */
    private seen: EbookPosition | null = null
    /** The EBook opened before the frame reported any place: the first one is where it opened. */
    private opening: { link: boolean } | null = null
    /** A link asked the open EBook to go somewhere: the next place is where it landed. */
    private linkComing = false
    /** The person has moved since the EBook opened, past its layout settling. */
    private hasMoved = false
    /** A place near where the EBook opened, which is the person's first move only if the frame says they read on to it. */
    private settling: EbookPosition | null = null
    /** The way the last place moved, until the frame says the person read on to it. 0 once it has, or for a place nobody read on to. */
    private pendingTurn = 0

    constructor(host: PlaceKeeperHost<EbookPosition>) {
        super(ebookPlaceRules, host)
    }

    private here(): Here<EbookPosition> {
        return { step: this.turns, position: this.seen! }
    }

    /** The EBook is up, at `position` when the frame has reported one: at the place, at the start, or where a link named. */
    openedAt(position: EbookPosition | null, link: boolean): void {
        if (position === null) {
            this.opening = { link }
            return
        }
        this.opening = null
        this.seen = position
        this.hasMoved = false
        this.settling = null
        this.pendingTurn = 0
        this.opened(this.here(), link)
    }

    /** A link asked the open EBook to go to a place, which the frame reports once it is there. */
    linkAsked(): void {
        this.linkComing = true
    }

    /**
     * The frame reports the place the EBook has come to, by a jump the reader knows of or not. Answers
     * whether the person moved to it.
     */
    relocated(position: EbookPosition, jump = false): boolean {
        if (this.opening) {
            this.openedAt(position, this.opening.link)
            return false
        }
        const seen = this.seen
        if (!seen) return false
        if (this.linkComing) {
            this.linkComing = false
            this.pendingTurn = 0
            this.hasMoved = true
            this.seen = position
            this.linked(this.here())
            return true
        }
        if (position.fraction === seen.fraction) return false
        // A layout settling moves the place a little, within the passage the EBook opened at, which is
        // not the person reading on unless the frame then says it was.
        if (!this.hasMoved && !jump && ebookPlaceRules.samePlace(position, seen)) {
            this.settling = position
            this.pendingTurn = Math.sign(position.fraction - seen.fraction)
            return false
        }
        this.settling = null
        this.hasMoved = true
        // Kept for a jump too: a place the frame then says was read on to was a turn after all.
        this.pendingTurn = Math.sign(position.fraction - seen.fraction)
        this.seen = position
        this.moved(this.here(), jump)
        return true
    }

    /** The frame says the person read on to the place it last reported: a page turn. */
    readOn(): void {
        if (this.pendingTurn === 0 || !this.seen) return
        // The first move of all, when it was a turn too short to tell from the layout settling.
        if (this.settling) {
            this.seen = this.settling
            this.settling = null
            this.hasMoved = true
        }
        this.turns += this.pendingTurn
        this.pendingTurn = 0
        this.moved(this.here(), false)
    }
}
