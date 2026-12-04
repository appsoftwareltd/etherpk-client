import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import type { Region, RegionViews } from '#lib/layout/types.js'

import { closeViewsOfLeftOut, isViewOfLeftOut } from './left-out-views'

/** A Layout's open Views by region, as the controller reports them, closing a panel on request. */
function layoutWith(open: Record<Region, { panelId: string; kind: string }[]>) {
    const regions = structuredClone(open)
    return {
        regions,
        regionViews: (region: Region): RegionViews => ({
            views: regions[region].map(({ panelId, kind }) => ({ panelId, view: { kind, target: panelId } })),
            frontPanelId: regions[region][0]?.panelId ?? null,
            collapsed: false,
        }),
        closePanel(panelId: string) {
            for (const region of Object.keys(regions) as Region[]) regions[region] = regions[region].filter((view) => view.panelId !== panelId)
        },
    }
}

describe('the Views of an extension this app leaves out', () => {
    it('are the kinds under its id, and no kind that only starts with the same letters', () => {
        expect(isViewOfLeftOut(['orchard'], 'orchard.trees')).toBe(true)
        expect(isViewOfLeftOut(['orchard'], 'orchard-notes.trees')).toBe(false)
        expect(isViewOfLeftOut(['orchard'], 'orchard')).toBe(false)
        expect(isViewOfLeftOut(['orchard'], 'document')).toBe(false)
        expect(isViewOfLeftOut([], 'orchard.trees')).toBe(false)
    })

    it('are closed in every region of a Layout saved with them, and every other View is left open', () => {
        const layout = layoutWith({
            main: [{ panelId: 'document:Garden', kind: 'document' }, { panelId: 'orchard.plan:plan', kind: 'orchard.plan' }],
            'left-sidebar': [{ panelId: 'document-tree:tree', kind: 'document-tree' }],
            'right-sidebar': [{ panelId: 'backlinks:backlinks', kind: 'backlinks' }, { panelId: 'orchard.trees:trees', kind: 'orchard.trees' }],
        })
        expect(closeViewsOfLeftOut(layout, ['orchard'])).toEqual(['orchard.plan:plan', 'orchard.trees:trees'])
        expect(layout.regions).toEqual({
            main: [{ panelId: 'document:Garden', kind: 'document' }],
            'left-sidebar': [{ panelId: 'document-tree:tree', kind: 'document-tree' }],
            'right-sidebar': [{ panelId: 'backlinks:backlinks', kind: 'backlinks' }],
        })
    })

    it('closes nothing where the app leaves no extension out', () => {
        const layout = layoutWith({ main: [], 'left-sidebar': [], 'right-sidebar': [{ panelId: 'orchard.trees:trees', kind: 'orchard.trees' }] })
        expect(closeViewsOfLeftOut(layout, [])).toEqual([])
        expect(layout.regions['right-sidebar']).toHaveLength(1)
    })

    it('for any Layout and any ids: none of their Views is left, and every other View is where it was', () => {
        const id = fc.constantFrom('orchard', 'orchard-notes', 'garden', 'shed')
        const kind = fc.oneof(fc.constantFrom('document', 'backlinks', 'tasks', 'orchard', 'garden'), fc.tuple(id, fc.constantFrom('trees', 'plan', 'list')).map(([owner, name]) => `${owner}.${name}`))
        const region = fc.array(kind, { maxLength: 6 })
        fc.assert(
            fc.property(region, region, region, fc.uniqueArray(id, { maxLength: 3 }), (main, left, right, leftOut) => {
                const panels = (kinds: string[], where: string) => kinds.map((kind, index) => ({ panelId: `${where}-${index}`, kind }))
                const before = { main: panels(main, 'm'), 'left-sidebar': panels(left, 'l'), 'right-sidebar': panels(right, 'r') }
                const layout = layoutWith(before)
                closeViewsOfLeftOut(layout, leftOut)
                const owned = (kind: string) => leftOut.some((owner) => kind.split('.').length === 2 && kind.split('.')[0] === owner)
                for (const name of Object.keys(before) as Region[]) expect(layout.regions[name]).toEqual(before[name].filter((view) => !owned(view.kind)))
            }),
            { numRuns: Number(process.env.CATALOGUE_FUZZ_RUNS ?? 300), seed: process.env.CATALOGUE_FUZZ_SEED === undefined ? 20261203 : Number(process.env.CATALOGUE_FUZZ_SEED) },
        )
    })
})
