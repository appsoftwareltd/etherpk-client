/**
 * What the end of a Review offers next, in order: the steps that come back later today (Review it
 * now), else the next day's Flashcards (Review Ahead); a Preview of every Flashcard; then the Review
 * of what waits elsewhere, or Close when nothing waits anywhere. So every end screen, a Review of
 * one Flashcard's too, has a step to take, and the last offer is always one of those two.
 */
import type { AheadOffer, NextReview } from '../model/model'
import type { ReviewScope } from '../model/scope'
import { aheadButtonWords, earlyButtonWords, nextReviewWords } from './words'

export type EndOffer = { kind: 'early' | 'ahead' | 'preview-all' | 'close'; label: string } | { kind: 'review'; label: string; scope: ReviewScope }

/** What the ending Review can still do itself: as `ReviewSession` says it. */
export interface EndingReview {
    early: number
    ahead: AheadOffer | null
    previewable: number
}

export function endOffers(review: EndingReview, next: NextReview | null, now: number): EndOffer[] {
    const offers: EndOffer[] = []
    if (review.early > 0) offers.push({ kind: 'early', label: earlyButtonWords(review.early) })
    else if (review.ahead) offers.push({ kind: 'ahead', label: aheadButtonWords(review.ahead, now, false) })
    if (review.previewable > 0) offers.push({ kind: 'preview-all', label: `Preview all ${review.previewable}` })
    offers.push(next ? { kind: 'review', label: nextReviewWords(next), scope: next.scope } : { kind: 'close', label: 'Close' })
    return offers
}
