import { describe, expect, it } from 'vitest'

import { createLayoutController } from './controller'
import { createStubRenderer } from './testing/stub-renderer'
import type { ViewRef } from './types'
import { viewKey } from './view-ref'

/**
 * `replaceView`: a View re-keyed in place, as a rename re-keys a document's tab (ADR 0065). The
 * tab keeps its seat in the strip, its pin, its place in front and the keyboard.
 */

const doc = (target: string): ViewRef => ({ kind: 'document', target })

function setup(names: string[]) {
    const renderer = createStubRenderer()
    const controller = createLayoutController({ renderer })
    for (const name of names) controller.openView(doc(name))
    return { controller, renderer }
}

const strip = (controller: ReturnType<typeof setup>['controller']) =>
    controller.serialize().model.regions.main.panes[0].views.map((v) => v.panelId)

describe('LayoutController.replaceView', () => {
    it('keeps a background tab in its seat, behind the tab in front', () => {
        const { controller, renderer } = setup(['Kitchen', 'Pizza Oven', 'Garden', 'Pantry', 'Shed'])
        controller.focusView(doc('Pantry'))

        controller.replaceView(doc('Garden'), doc('Orchard'))

        expect(strip(controller)).toEqual(['Kitchen', 'Pizza Oven', 'Orchard', 'Pantry', 'Shed'].map((n) => viewKey(doc(n))))
        expect(controller.activeView()?.panelId).toBe(viewKey(doc('Pantry')))
        // The renderer is told where: in the Garden tab's group, at its seat, without coming forward.
        const add = renderer.added.at(-1)!
        expect(add.instance.panelId).toBe(viewKey(doc('Orchard')))
        expect(add.placement).toMatchObject({ siblingPanelId: viewKey(doc('Garden')), index: 2, activate: false })
        expect(renderer.removed.at(-1)).toBe(viewKey(doc('Garden')))
    })

    it('keeps the active tab active and in front, at its seat', () => {
        const { controller, renderer } = setup(['Kitchen', 'Garden', 'Shed'])
        controller.focusView(doc('Garden'))

        controller.replaceView(doc('Garden'), doc('Orchard'))

        expect(strip(controller)).toEqual(['Kitchen', 'Orchard', 'Shed'].map((n) => viewKey(doc(n))))
        expect(controller.activeView()?.panelId).toBe(viewKey(doc('Orchard')))
        expect(controller.serialize().model.regions.main.panes[0].activePanelId).toBe(viewKey(doc('Orchard')))
        expect(renderer.focused.at(-1)).toBe(viewKey(doc('Orchard')))
    })

    it('keeps a pinned tab pinned, in its seat in the pinned block', () => {
        const { controller } = setup(['Kitchen', 'Garden', 'Shed'])
        controller.setViewPinned(viewKey(doc('Kitchen')), true)
        controller.setViewPinned(viewKey(doc('Garden')), true)

        controller.replaceView(doc('Kitchen'), doc('Larder'))

        expect(strip(controller)).toEqual(['Larder', 'Garden', 'Shed'].map((n) => viewKey(doc(n))))
        expect(controller.isViewPinned(viewKey(doc('Larder')))).toBe(true)
    })

    it('closes the old tab and fronts the one already open under the new name', () => {
        const { controller } = setup(['Kitchen', 'Garden', 'Orchard'])
        controller.focusView(doc('Garden'))

        controller.replaceView(doc('Garden'), doc('Orchard'))

        expect(strip(controller)).toEqual(['Kitchen', 'Orchard'].map((n) => viewKey(doc(n))))
        expect(controller.activeView()?.panelId).toBe(viewKey(doc('Orchard')))
    })

    it('does nothing for a View that is not open', () => {
        const { controller, renderer } = setup(['Kitchen'])
        const added = renderer.added.length

        controller.replaceView(doc('Garden'), doc('Orchard'))

        expect(strip(controller)).toEqual([viewKey(doc('Kitchen'))])
        expect(renderer.added.length).toBe(added)
    })
})
