import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { createLayoutController } from './controller'
import { createEmptyModel } from './model'
import { LAYOUT_VERSION } from './serialization'
import { createStubRenderer } from './testing/stub-renderer'
import type { LayoutModel, PaneModel } from './types'

/**
 * For any arrangement of editor Panes and any open tab, `replaceView` changes that tab's name and
 * nothing else: every strip keeps its order with the new name in the old one's seat, every pin
 * stays, every Pane keeps its front tab and the Layout its active View. When the new name is open
 * already, the old tab goes and every other tab stays where it was.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.LAYOUT_FUZZ_SEED
    return { numRuns: Number(process.env.LAYOUT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261209 : Number(seed) }
}

interface Case {
    model: LayoutModel
    /** The panel ids open, in Pane and strip order. */
    open: string[]
    pick: number
    /** Whether the new name is one already open (a rename onto an open page). */
    ontoOpen: boolean
    other: number
}

const arrangement: fc.Arbitrary<Case> = fc
    .record({
        panes: fc.array(
            fc.record({ tabs: fc.integer({ min: 1, max: 7 }), pinned: fc.nat({ max: 7 }), front: fc.nat() }),
            { minLength: 1, maxLength: 3 },
        ),
        activePane: fc.nat(),
        pick: fc.nat(),
        ontoOpen: fc.boolean(),
        other: fc.nat(),
    })
    .map(({ panes, activePane, pick, ontoOpen, other }) => {
        const model = createEmptyModel()
        let n = 0
        const open: string[] = []
        model.regions.main.panes = panes.map((spec, p): PaneModel => {
            const views = Array.from({ length: spec.tabs }, (_, i) => {
                const panelId = `document:Page ${n++}`
                open.push(panelId)
                // Pinned tabs hold the front of their strip.
                return { panelId, view: { kind: 'document', target: panelId.slice('document:'.length) }, ...(i < spec.pinned ? { pinned: true } : {}) }
            })
            const front = views[spec.front % views.length].panelId
            return { id: `pane-${p + 1}`, views, activePanelId: front, recent: [front] }
        })
        const active = model.regions.main.panes[activePane % model.regions.main.panes.length]
        model.activePanelId = active.activePanelId
        model.regions.main.activePaneId = active.id
        return { model, open, pick, ontoOpen, other }
    })

const target = (panelId: string) => panelId.slice('document:'.length)

describe('replaceView, over any arrangement', () => {
    it('swaps one name in place and moves nothing else', () => {
        fc.assert(
            fc.property(arrangement, ({ model, open, pick, ontoOpen, other }) => {
                const renderer = createStubRenderer()
                const controller = createLayoutController({ renderer })
                controller.restore({ version: LAYOUT_VERSION, model })
                const before = controller.serialize().model

                const from = open[pick % open.length]
                const others = open.filter((id) => id !== from)
                const onto = ontoOpen && others.length > 0
                const to = onto ? others[other % others.length] : 'document:Renamed Page'

                controller.replaceView({ kind: 'document', target: target(from) }, { kind: 'document', target: target(to) })
                const after = controller.serialize().model

                const swap = (id: string | null) => (id === from ? to : id)
                if (!onto) {
                    expect(after.regions.main.panes.map((p) => p.views.map((v) => v.panelId))).toEqual(
                        before.regions.main.panes.map((p) => p.views.map((v) => swap(v.panelId))),
                    )
                    expect(after.regions.main.panes.map((p) => p.views.map((v) => v.pinned === true))).toEqual(
                        before.regions.main.panes.map((p) => p.views.map((v) => v.pinned === true)),
                    )
                    expect(after.regions.main.panes.map((p) => p.activePanelId)).toEqual(before.regions.main.panes.map((p) => swap(p.activePanelId)))
                    expect(after.activePanelId).toBe(swap(before.activePanelId))
                    return
                }
                // Onto a name that is open: the old tab goes, and the rest keep their order.
                expect(after.regions.main.panes.flatMap((p) => p.views.map((v) => v.panelId))).toEqual(others)
                if (before.activePanelId === from) expect(after.activePanelId).toBe(to)
                else expect(after.activePanelId).toBe(before.activePanelId)
            }),
            fuzz(400),
        )
    })
})
