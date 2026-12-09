import type { LinkActionEditor, LinkActionTarget } from '@appsoftwareltd/etherpk-extension-api'
import { describe, expect, it, vi } from 'vitest'

import type { BulletFlashcards } from '../model/model'
import { ADD_ANSWER_ACTION, EDIT_ACTION, isBulletLine, markerActions, markerLinkActions, RESUME_ACTION, REVIEW_ACTION, SUSPEND_ACTION } from './marker-actions'

const now = new Date(2026, 11, 7, 12, 0).getTime()
const target: LinkActionTarget = { document: 'Garden', line: 0, concept: 'Flashcard', text: '- What do beans climb? [[Flashcard]]' }
const editor: LinkActionEditor = { addChildBullet: () => true }

function bullet(overrides: Partial<BulletFlashcards> = {}): BulletFlashcards {
    return { ids: ['bean-id'], unfinished: false, words: 'What do beans climb?', dueNow: true, nextDue: null, suspended: false, suspendedIds: [], ...overrides }
}

function actions(here: BulletFlashcards | null) {
    const review = vi.fn()
    const addAnswer = vi.fn()
    const edit = vi.fn()
    const suspend = vi.fn()
    const resume = vi.fn()
    const all = markerActions(here, { review, addAnswer, edit, suspend, resume }, now)
    // The buttons drawn after the marker; Edit Flashcard, Suspend and Resume are rows of its menu alone.
    return { review, addAnswer, edit, suspend, resume, all, list: all.filter((action) => !action.menuOnly) }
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
        expect(markerActions(unfinished, { review: vi.fn(), addAnswer: vi.fn(), edit: vi.fn(), suspend: vi.fn(), resume: vi.fn() }, now, false)).toEqual([])
        expect(isBulletLine('  - Which bed gets the leeks? [[Flashcard]]')).toBe(true)
        expect(isBulletLine('1. Which bed gets the leeks? [[Flashcard]]')).toBe(true)
        expect(isBulletLine('Which bed gets the leeks? [[Flashcard]]')).toBe(false)
    })

    it('says the time a Flashcard due later today comes due, which stays true while it is on screen', () => {
        const due = new Date(2026, 11, 7, 12, 10)
        expect(actions(bullet({ dueNow: false, nextDue: due.getTime() })).list[0].label).toBe(`Preview this Flashcard: due at ${due.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`)
    })

    it('offers Edit Flashcard in the marker\'s menu, on a Flashcard to review and an Unfinished one, and opens the Flashcard Editor on the line pressed', () => {
        for (const here of [bullet(), bullet({ ids: [], unfinished: true, dueNow: false })]) {
            const { all, edit } = actions(here)
            const row = all.find((action) => action.id === EDIT_ACTION)!
            expect([row.icon, row.label, row.menuOnly]).toEqual(['rename', 'Edit Flashcard', true])
            row.run({ ...target, line: 4 }, editor)
            expect(edit).toHaveBeenCalledWith('Garden', 4)
        }
    })

    it('offers no Edit Flashcard on a paragraph, whose Flashcard has no blocks under it to edit', () => {
        expect(markerActions(bullet(), { review: vi.fn(), addAnswer: vi.fn(), edit: vi.fn(), suspend: vi.fn(), resume: vi.fn() }, now, false).map((action) => action.id)).toEqual([REVIEW_ACTION, SUSPEND_ACTION])
    })

    it('offers Suspend Flashcard in the menu while it is not suspended, and Resume Flashcard once it is', () => {
        const active = actions(bullet())
        expect(active.all.filter((action) => action.menuOnly).map((action) => [action.id, action.icon, action.label])).toEqual([
            [EDIT_ACTION, 'rename', 'Edit Flashcard'],
            [SUSPEND_ACTION, 'hide', 'Suspend Flashcard'],
        ])
        active.all.find((action) => action.id === SUSPEND_ACTION)!.run(target, editor)
        expect(active.suspend).toHaveBeenCalledWith(['bean-id'])

        const resting = actions(bullet({ dueNow: false, suspended: true, suspendedIds: ['bean-id'] }))
        expect(resting.all.filter((action) => action.menuOnly).map((action) => [action.id, action.label])).toEqual([
            [EDIT_ACTION, 'Edit Flashcard'],
            [RESUME_ACTION, 'Resume Flashcard'],
        ])
        resting.all.find((action) => action.id === RESUME_ACTION)!.run(target, editor)
        expect(resting.resume).toHaveBeenCalledWith(['bean-id'])
    })

    it('counts a bullet’s Flashcards in Suspend and Resume, offering both when some of its Clozes are suspended', () => {
        const { all, suspend, resume } = actions(bullet({ ids: ['a', 'b', 'c'], suspendedIds: ['b'] }))
        expect(all.filter((action) => action.menuOnly).map((action) => action.label)).toEqual(['Edit Flashcard', 'Suspend 2 Flashcards', 'Resume Flashcard'])
        all.find((action) => action.id === SUSPEND_ACTION)!.run(target, editor)
        expect(suspend).toHaveBeenCalledWith(['a', 'c'])
        all.find((action) => action.id === RESUME_ACTION)!.run(target, editor)
        expect(resume).toHaveBeenCalledWith(['b'])
    })

    it('offers neither on an Unfinished Flashcard, which is never reviewed', () => {
        expect(actions(bullet({ ids: [], unfinished: true, dueNow: false })).all.map((action) => action.id)).toEqual([ADD_ANSWER_ACTION, EDIT_ACTION])
    })
})

describe("the marker's registration", () => {
    it("is about the Flashcard's whole line: a right-click anywhere on the Question's words offers its rows", () => {
        const actions = vi.fn(() => [])
        const subscribe = vi.fn(() => () => {})
        expect(markerLinkActions(actions, subscribe)).toEqual({ concept: 'Flashcard', forLine: true, actions, subscribe })
    })
})
