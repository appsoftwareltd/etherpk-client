import type { LinkActionEditor, LinkActionTarget } from '@appsoftwareltd/etherpk-extension-api'
import { describe, expect, it, vi } from 'vitest'

import type { BulletFlashcards } from '../model/model'
import { ADD_ANSWER_ACTION, isBulletLine, markerActions, REVIEW_ACTION } from './marker-actions'

const now = new Date(2026, 11, 7, 12, 0).getTime()
const target: LinkActionTarget = { document: 'Garden', line: 0, concept: 'Flashcard', text: '- What do beans climb? [[Flashcard]]' }
const editor: LinkActionEditor = { addChildBullet: () => true }

function bullet(overrides: Partial<BulletFlashcards> = {}): BulletFlashcards {
    return { ids: ['bean-id'], unfinished: false, words: 'What do beans climb?', dueNow: true, nextDue: null, suspended: false, ...overrides }
}

function actions(here: BulletFlashcards | null) {
    const review = vi.fn()
    const addAnswer = vi.fn()
    return { review, addAnswer, list: markerActions(here, { review, addAnswer }, now) }
}

describe('the button after a marker in the editor', () => {
    it('draws none where the bullet holds no Flashcard', () => {
        expect(actions(null).list).toEqual([])
    })

    it('reviews a bullet whose Flashcard is new or due, all of its Clozes in turn', () => {
        const { list, review } = actions(bullet({ ids: ['first', 'second'], words: 'Beans need warm soil' }))
        expect(list.map((action) => [action.id, action.icon, action.label])).toEqual([[REVIEW_ACTION, 'flashcards', 'Review these 2 Flashcards']])
        list[0].run(target, editor)
        expect(review).toHaveBeenCalledWith(['first', 'second'], 'Beans need warm soil')
    })

    it('previews a Flashcard not due, saying when it comes due', () => {
        const { list, review } = actions(bullet({ dueNow: false, nextDue: new Date(2026, 11, 8, 9, 0).getTime() }))
        expect(list[0].label).toBe('Preview this Flashcard: due tomorrow')
        list[0].run(target, editor)
        expect(review).toHaveBeenCalledWith(['bean-id'], 'What do beans climb?')
    })

    it('previews a suspended Flashcard, saying so', () => {
        expect(actions(bullet({ dueNow: false, suspended: true })).list[0].label).toBe('Preview this Flashcard: suspended')
    })

    it('offers to add the answer an Unfinished Flashcard needs, and adds it in the editor pressed', () => {
        const { list, addAnswer, review } = actions(bullet({ ids: [], unfinished: true, dueNow: false }))
        expect(list.map((action) => [action.id, action.icon])).toEqual([[ADD_ANSWER_ACTION, 'plus']])
        expect(list[0].label).toBe('Add an answer')
        list[0].run(target, editor)
        expect(addAnswer).toHaveBeenCalledWith(editor)
        expect(review).not.toHaveBeenCalled()
    })

    it('offers no answer bullet on a paragraph, which can have none under it', () => {
        const unfinished = bullet({ ids: [], unfinished: true, dueNow: false })
        expect(markerActions(unfinished, { review: vi.fn(), addAnswer: vi.fn() }, now, false)).toEqual([])
        expect(isBulletLine('  - Which bed gets the leeks? [[Flashcard]]')).toBe(true)
        expect(isBulletLine('1. Which bed gets the leeks? [[Flashcard]]')).toBe(true)
        expect(isBulletLine('Which bed gets the leeks? [[Flashcard]]')).toBe(false)
    })

    it('says the time a Flashcard due later today comes due, which stays true while it is on screen', () => {
        const due = new Date(2026, 11, 7, 12, 10)
        expect(actions(bullet({ dueNow: false, nextDue: due.getTime() })).list[0].label).toBe(`Preview this Flashcard: due at ${due.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`)
    })
})
