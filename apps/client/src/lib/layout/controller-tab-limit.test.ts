import { describe, expect, it, vi } from 'vitest'

import { createLayoutController } from './controller'
import { createViewRegistry } from './registry'
import { LAYOUT_VERSION } from './serialization'
import { createStubRenderer } from './testing/stub-renderer'
import type { LayoutController, SerializedLayout, ViewRef } from './types'
import { viewKey } from './view-ref'

/**
 * The tab limit as the Layout controller applies it: a tab that opens over the limit closes the
 * tabs used longest ago, and nothing else: the workspace is not told, and shows no notice.
 */

const doc = (name: string): ViewRef => ({ kind: 'document', target: name })
const PAGES = ['Garden', 'Kitchen', 'Shed', 'Pond', 'Attic']

function setup(limit: number | null) {
    const renderer = createStubRenderer()
    const registry = createViewRegistry()
    registry.register({ kind: 'backlinks', component: (() => {}) as never, naturalRegion: 'right-sidebar' })
    let current = limit
    const onChange = vi.fn()
    const controller = createLayoutController({
        renderer,
        registry,
        onChange,
        tabLimit: () => current,
    })
    return { controller, renderer, onChange, setLimit: (next: number | null) => (current = next) }
}

const openNames = (controller: LayoutController) =>
    controller
        .serialize()
        .model.regions.main.panes.flatMap((pane) => pane.views)
        .map((view) => view.view.target)

describe('LayoutController - the tab limit', () => {
    it('closes the tab used longest ago when a new tab takes the Panes over the limit', () => {
        const { controller } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))
        expect(openNames(controller)).toEqual(['Garden', 'Kitchen', 'Shed'])

        controller.openView(doc('Pond'))

        expect(openNames(controller)).toEqual(['Kitchen', 'Shed', 'Pond'])
    })

    it('counts going back to a tab as using it, so the tab left alone longest is the one closed', () => {
        const { controller } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))
        controller.focusView(doc('Garden'))

        controller.openView(doc('Pond'))

        expect(openNames(controller)).toEqual(['Garden', 'Shed', 'Pond'])
    })

    it('tells the renderer to remove each closed tab', () => {
        const { controller, renderer } = setup(3)
        for (const name of PAGES.slice(0, 4)) controller.openView(doc(name))
        expect(renderer.removed).toEqual([viewKey(doc('Garden'))])
        expect(renderer.present.has(viewKey(doc('Garden')))).toBe(false)
    })

    it('closes nothing, and stops no tab opening, when the limit is off', () => {
        const { controller } = setup(null)
        for (const name of PAGES) controller.openView(doc(name))
        expect(openNames(controller)).toEqual(PAGES)
    })

    it('never closes a pinned tab', () => {
        const { controller } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))
        controller.setViewPinned(viewKey(doc('Garden')), true)

        controller.openView(doc('Pond'))

        expect(openNames(controller)).toEqual(['Garden', 'Shed', 'Pond'])
    })

    it('never closes a tab whose View guards its close, and does not ask the guard', () => {
        const { controller } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))
        const guard = vi.fn(() => false)
        controller.guardClose(doc('Garden'), guard)

        controller.openView(doc('Pond'))

        expect(openNames(controller)).toEqual(['Garden', 'Shed', 'Pond'])
        // Asking would show the View's own "save first" prompt for a close nobody asked for.
        expect(guard).not.toHaveBeenCalled()
    })

    it('never closes the tab that was just opened, even one opened behind the tab in front', () => {
        const { controller } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))

        controller.openView(doc('Pond'), { activate: false })

        expect(openNames(controller)).toEqual(['Kitchen', 'Shed', 'Pond'])
    })

    it('closes nothing when a tab that is already open is brought forward', () => {
        const { controller, setLimit } = setup(null)
        for (const name of PAGES) controller.openView(doc(name))
        setLimit(3)

        controller.openView(doc('Garden'))

        expect(openNames(controller)).toEqual(PAGES)
    })

    it('closes down to a limit that was lowered, on the next tab that opens', () => {
        const { controller, setLimit } = setup(null)
        for (const name of PAGES) controller.openView(doc(name))
        setLimit(3)

        controller.openView(doc('Cellar'))

        expect(openNames(controller)).toEqual(['Pond', 'Attic', 'Cellar'])
    })

    it('leaves a Layout restored over the limit as it was saved', () => {
        const source = setup(null)
        for (const name of PAGES) source.controller.openView(doc(name))
        const saved: SerializedLayout = { version: LAYOUT_VERSION, model: source.controller.serialize().model }

        const { controller } = setup(3)
        controller.restore(saved)

        expect(openNames(controller)).toEqual(PAGES)
    })

    it('does not count or close a Sidebar tab', () => {
        const { controller } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))

        controller.openView({ kind: 'backlinks', target: 'Garden' })

        expect(openNames(controller)).toEqual(['Garden', 'Kitchen', 'Shed'])
    })

    it('saves the Layout once for an open that closed tabs, after they are gone', () => {
        const { controller, onChange } = setup(3)
        for (const name of ['Garden', 'Kitchen', 'Shed']) controller.openView(doc(name))
        onChange.mockClear()
        let openAtChange: string[] = []
        onChange.mockImplementation(() => (openAtChange = openNames(controller)))

        controller.openView(doc('Pond'))

        expect(onChange).toHaveBeenCalledTimes(1)
        expect(openAtChange).toEqual(['Kitchen', 'Shed', 'Pond'])
    })
})
