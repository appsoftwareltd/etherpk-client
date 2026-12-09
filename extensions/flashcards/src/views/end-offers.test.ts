import { describe, expect, it } from 'vitest'

import type { AheadOffer } from '../model/model'
import { WHOLE_GRAPH } from '../model/scope'
import { endOffers } from './end-offers'

const now = new Date(2026, 11, 7, 12, 0).getTime()
const garden = { kind: 'concept' as const, key: 'garden', name: 'Garden' }
const tomorrow: AheadOffer = { day: 0, at: new Date(2026, 11, 8, 9, 0).getTime(), count: 3 }

describe('what the end of a Review offers next', () => {
    it('is the Review of what waits elsewhere, after the offers of its own scope', () => {
        expect(endOffers({ early: 1, ahead: null, previewable: 4 }, { scope: garden, count: 3 }, now)).toEqual([
            { kind: 'early', label: 'Review it now' },
            { kind: 'preview-all', label: 'Preview all 4' },
            { kind: 'review', label: 'Review the 3 due under Garden', scope: garden },
        ])
        expect(endOffers({ early: 0, ahead: tomorrow, previewable: 0 }, { scope: WHOLE_GRAPH, count: 12 }, now)).toEqual([
            { kind: 'ahead', label: "Review tomorrow's 3 now" },
            { kind: 'review', label: 'Review the 12 due in this graph', scope: WHOLE_GRAPH },
        ])
    })

    it('says one due as a word', () => {
        expect(endOffers({ early: 0, ahead: null, previewable: 0 }, { scope: garden, count: 1 }, now).at(-1)!.label).toBe('Review the one due under Garden')
    })

    it('is Close when nothing waits anywhere, so even a Review of one Flashcard ends with a step to take', () => {
        expect(endOffers({ early: 0, ahead: null, previewable: 0 }, null, now)).toEqual([{ kind: 'close', label: 'Close' }])
    })
})
