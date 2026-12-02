import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createEmptyModel } from './model'
import { tabsOverLimit } from './tab-limit'
import type { LayoutModel, PaneModel, ViewInstance } from './types'

/**
 * For any Layout and any limit: the tab limit never names a pinned tab, a tab in front of its
 * Pane, a spared tab or a Sidebar tab; it names exactly as many as the editor Panes are over by,
 * or every tab it may close when those are fewer; nothing it leaves open was used longer ago than
 * something it closes; and at or under the limit it names nothing.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LAYOUT_FUZZ_SEED
    return { numRuns: Number(process.env.LAYOUT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261202 : Number(seed) }
}

interface Case {
    model: LayoutModel
    limit: number
    spared: Set<string>
}

const layout: fc.Arbitrary<Case> = fc
    .record({
        // Each Pane: how many tabs, which are pinned, which is in front, and which are spared.
        panes: fc.array(
            fc.record({
                tabs: fc.array(fc.record({ pinned: fc.boolean(), spared: fc.boolean() }), { maxLength: 14 }),
                front: fc.nat(),
            }),
            { minLength: 1, maxLength: 4 },
        ),
        sidebarTabs: fc.nat({ max: 4 }),
        limit: fc.integer({ min: 1, max: 30 }),
        // Which tabs were ever recorded as used, and in what order.
        usedOrder: fc.array(fc.nat(), { maxLength: 80 }),
        usedShare: fc.double({ min: 0, max: 1, noNaN: true }),
    })
    .map((r): Case => {
        const model = createEmptyModel()
        const spared = new Set<string>()
        let n = 0
        model.regions.main.panes = r.panes.map((pane, at): PaneModel => {
            const views = pane.tabs.map((tab): ViewInstance => {
                const panelId = `document:page-${n++}`
                if (tab.spared) spared.add(panelId)
                return { panelId, view: { kind: 'document', target: panelId }, ...(tab.pinned ? { pinned: true } : {}) }
            })
            return { id: `pane-${at}`, views, activePanelId: views.length > 0 ? views[pane.front % views.length].panelId : null }
        })
        const side = Array.from({ length: r.sidebarTabs }, (_, at): ViewInstance => ({ panelId: `tasks:${at}`, view: { kind: 'tasks', target: String(at) } }))
        if (side.length > 0) model.regions['right-sidebar'].panes = [{ id: 'side', views: side, activePanelId: side[0].panelId }]

        const all = [...model.regions.main.panes.flatMap((pane) => pane.views), ...side].map((view) => view.panelId)
        // A shuffle of some of the tabs: the order they were last used, most recent first.
        const order = all
            .map((panelId, at) => ({ panelId, key: r.usedOrder[at % Math.max(1, r.usedOrder.length)] ?? at, at }))
            .sort((a, b) => a.key - b.key || a.at - b.at)
            .map((entry) => entry.panelId)
        model.used = order.slice(0, Math.round(order.length * r.usedShare))
        return { model, limit: r.limit, spared }
    })

const mainTabs = (model: LayoutModel) => model.regions.main.panes.flatMap((pane) => pane.views)
const closable = ({ model, spared }: Case) =>
    model.regions.main.panes.flatMap((pane) => pane.views.filter((view) => !view.pinned && view.panelId !== pane.activePanelId && !spared.has(view.panelId)))
/** How long ago a tab was used: larger is longer, and never used is longest. */
const age = (model: LayoutModel, panelId: string) => {
    const at = (model.used ?? []).indexOf(panelId)
    return at === -1 ? Number.POSITIVE_INFINITY : at
}

describe('tabsOverLimit properties', () => {
    const run = (c: Case) => tabsOverLimit(c.model, c.limit, (panelId) => c.spared.has(panelId))

    it('names only tabs it may close, each once', () => {
        fc.assert(
            fc.property(layout, (c) => {
                const closed = run(c)
                const allowed = new Set(closable(c).map((view) => view.panelId))
                expect(new Set(closed).size).toBe(closed.length)
                for (const panelId of closed) expect(allowed.has(panelId)).toBe(true)
            }),
            fuzz(500),
        )
    })

    it('closes down to the limit, or every tab it may close when those are fewer', () => {
        fc.assert(
            fc.property(layout, (c) => {
                const over = Math.max(0, mainTabs(c.model).length - c.limit)
                expect(run(c)).toHaveLength(Math.min(over, closable(c).length))
            }),
            fuzz(500),
        )
    })

    it('leaves open nothing closable that was used longer ago than a tab it closes', () => {
        fc.assert(
            fc.property(layout, (c) => {
                const closed = new Set(run(c))
                const kept = closable(c).filter((view) => !closed.has(view.panelId))
                const newestClosed = Math.min(...[...closed].map((panelId) => age(c.model, panelId)))
                for (const view of kept) expect(age(c.model, view.panelId)).toBeLessThanOrEqual(newestClosed)
            }),
            fuzz(500),
        )
    })

    it('names nothing at the limit or under it', () => {
        fc.assert(
            fc.property(layout, (c) => {
                expect(tabsOverLimit(c.model, mainTabs(c.model).length + c.limit - 1)).toEqual([])
            }),
            fuzz(300),
        )
    })

    it('leaves the model as it found it', () => {
        fc.assert(
            fc.property(layout, (c) => {
                const before = structuredClone(c.model)
                run(c)
                expect(c.model).toEqual(before)
            }),
            fuzz(300),
        )
    })
})
