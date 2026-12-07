/**
 * A PDF's [[Reading Place]] as its reader keeps it: what counts as a move, a jump and a step, over
 * the rule both readers share (`../reading-place-visit.ts`). Plain, so that the unit tests reach it.
 *
 * A step is a page. pdf.js reports the part of the PDF in view on every scroll and zoom. The reader
 * says what brought a report about when it knows: a page turn it made (`turn`), or a jump it made,
 * as the page box and a row of the panel do (`jump`). pdf.js reports quick turns together, so two of
 * them can arrive as one report two pages on, which is still reading on. A report the reader did
 * not cause is a scroll, a page at a time, unless it skips a page: Find, a link inside the PDF, or
 * the scroll bar dragged, which are jumps.
 */
import { type PlaceKeeperHost, ReadingPlaceKeeper } from '../reading-place-keeper'
import type { Here, PlaceRules } from '../reading-place-visit'

/** Where a reader is in a PDF: 1-based page, and how far down it, from 0 to 1. */
export interface PdfPosition {
    page: number
    offset: number
}

/** Less of a page's height than this is the pages settling as they are laid out, not a person moving. */
const SETTLING_OFFSET = 0.005

/** What the reader did that a report of the part in view follows, when it did anything. */
export type PdfMoveKind = 'turn' | 'jump' | null

/** The place is on a page: anywhere on that page is where the place is. */
export const pdfPlaceRules: PlaceRules<PdfPosition> = { samePlace: (here, place) => here.page === place.page }

const hereOf = (position: PdfPosition): Here<PdfPosition> => ({ step: position.page, position })

export class PdfReadingPlace extends ReadingPlaceKeeper<PdfPosition> {
    /** The part in view last counted, which the next report is measured from. */
    private seen: PdfPosition | null = null

    constructor(host: PlaceKeeperHost<PdfPosition>) {
        super(pdfPlaceRules, host)
    }

    /** The pages are up at `position`: the place, or the start. */
    openedAt(position: PdfPosition): void {
        this.seen = position
        this.opened(hereOf(position), false)
    }

    /** A link named a page, which the reader goes to next: as the PDF opens, or in a tab that had it open. */
    link(page: number): void {
        const position = { page, offset: 0 }
        this.seen = position
        if (this.isOpen) this.linked(hereOf(position))
        else this.opened(hereOf(position), true)
    }

    /** pdf.js reports the part of the PDF in view, after `kind` when the reader's own turn or jump brought it about. */
    viewArea(position: PdfPosition, kind: PdfMoveKind = null): void {
        const seen = this.seen
        if (!seen) return
        if (seen.page === position.page && Math.abs(seen.offset - position.offset) < SETTLING_OFFSET) return
        this.seen = position
        const skipped = Math.abs(position.page - seen.page) >= 2
        this.moved(hereOf(position), kind === 'jump' || (kind === null && skipped))
    }
}
