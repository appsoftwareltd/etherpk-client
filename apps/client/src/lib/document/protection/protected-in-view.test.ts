import { describe, expect, it } from 'vitest'

import { attentionStep, createProtectedViews } from './protected-in-view'

describe('which protected documents are on screen', () => {
    it('answers from the Views watching, as each is asked', () => {
        const views = createProtectedViews()
        let garden = false
        const watch = views.watch(() => garden)
        expect(views.any).toBe(false)

        garden = true
        watch.changed()

        expect(views.any).toBe(true)
    })

    it('tells its listener only when the answer changes', () => {
        const heard: boolean[] = []
        const views = createProtectedViews()
        views.listen((any) => heard.push(any))
        let garden = true
        let shed = true

        const first = views.watch(() => garden)
        const second = views.watch(() => shed)
        // One of two goes behind another tab: a protected document is still on screen.
        garden = false
        first.changed()
        expect(heard).toEqual([true])

        shed = false
        second.changed()
        expect(heard).toEqual([true, false])
    })

    it('forgets a View that has gone', () => {
        const heard: boolean[] = []
        const views = createProtectedViews()
        views.listen((any) => heard.push(any))
        const watch = views.watch(() => true)

        watch.gone()

        expect(views.any).toBe(false)
        expect(heard).toEqual([true, false])
    })

    it('stops telling a listener that has let go', () => {
        const heard: boolean[] = []
        const views = createProtectedViews()
        const release = views.listen((any) => heard.push(any))

        release()
        views.watch(() => true)

        expect(heard).toEqual([])
    })
})

describe('what moving between documents does to a graph whose key is held (ADR 0246)', () => {
    it('shows the graph while a protected document is on screen, whichever document is active', () => {
        expect(attentionStep({ protectedOnScreen: true, active: 'protected' })).toBe('show')
        // The bug this pins: a protected document in one Pane, the caret in another.
        expect(attentionStep({ protectedOnScreen: true, active: 'unprotected' })).toBe('show')
        expect(attentionStep({ protectedOnScreen: true, active: 'unknown' })).toBe('show')
    })

    it('masks once no protected document is on screen and an ordinary document is active', () => {
        expect(attentionStep({ protectedOnScreen: false, active: 'unprotected' })).toBe('mask')
    })

    it('does nothing while it cannot tell: a View still mounting, or a View that is not a document', () => {
        expect(attentionStep({ protectedOnScreen: false, active: 'unknown' })).toBeNull()
        expect(attentionStep({ protectedOnScreen: false, active: 'protected' })).toBeNull()
    })
})
