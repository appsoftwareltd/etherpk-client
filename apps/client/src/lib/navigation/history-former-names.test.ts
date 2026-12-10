import { describe, expect, it } from 'vitest'

import { createLayoutController } from '#lib/layout/controller.js'
import { createStubRenderer } from '#lib/layout/testing/stub-renderer.js'
import type { ViewRef } from '#lib/layout/types.js'

import { createHistoryEngine, type VisitState } from './history'

/**
 * A history entry under a [[Former Name]]: Back, Forward or an address under the name a page had
 * before a rename that updated the links reaches the page under its name now, says so, and writes
 * the new name into the entry.
 */

const doc = (target: string): ViewRef => ({ kind: 'document', target })

function harness(renamed: Record<string, string>) {
    const pushed: { url: string; state: VisitState }[] = []
    const replaced: { url: string; state: VisitState }[] = []
    const followed: string[] = []
    const controller = createLayoutController({ renderer: createStubRenderer(), onChange: () => engine.sync() })
    const engine = createHistoryEngine({
        graph: { where: 'sync', name: 'g1' },
        controller: () => controller,
        pushUrl: (url, state) => pushed.push({ url, state }),
        replaceUrl: (url, state) => replaced.push({ url, state }),
        replaceUrlWithoutVisit: () => {},
        capture: () => null,
        restore: () => {},
        readingPosition: () => null,
        saveSnapshot: () => {},
        loadSnapshot: () => null,
        formerName: (view) => (view.kind === 'document' && renamed[view.target] ? doc(renamed[view.target]) : null),
        followedFormerName: (from, to) => followed.push(`${from.target} -> ${to.target}`),
    })
    controller.restore(null)
    engine.seed()
    return { controller, engine, pushed, replaced, followed }
}

const frontTarget = (h: ReturnType<typeof harness>) => h.controller.activeView()?.view.target

describe('history entries under a Former Name', () => {
    it('Back onto an entry under the old name opens the renamed page and rewrites the entry', () => {
        const h = harness({ Garden: 'Vegetable Garden' })
        h.controller.openView(doc('Kitchen'))

        h.engine.apply({ id: 1, panelId: 'document:Garden' })

        expect(frontTarget(h)).toBe('Vegetable Garden')
        expect(h.controller.isOpen(doc('Garden'))).toBe(false)
        expect(h.followed).toEqual(['Garden -> Vegetable Garden'])
        expect(h.replaced.at(-1)).toEqual({ url: '/graph/sync/g1/d/Vegetable%20Garden', state: { id: 1, panelId: 'document:Vegetable Garden' } })
    })

    it('an address under the old name opens the renamed page too', () => {
        const h = harness({ Garden: 'Vegetable Garden' })

        h.engine.visitFromUrl(doc('Garden'))

        expect(frontTarget(h)).toBe('Vegetable Garden')
        expect(h.followed).toEqual(['Garden -> Vegetable Garden'])
        expect(h.replaced.at(-1)?.url).toBe('/graph/sync/g1/d/Vegetable%20Garden')
    })

    it('an entry under a name no rename left behind opens as it always did', () => {
        const h = harness({ Garden: 'Vegetable Garden' })

        h.engine.apply({ id: 1, panelId: 'document:Shed' })

        expect(frontTarget(h)).toBe('Shed')
        expect(h.followed).toEqual([])
    })
})
