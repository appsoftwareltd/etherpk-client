import { describe, expect, it } from 'vitest'

import { createPersonSettings } from '#lib/person-settings/person-settings.js'

import { createEmptyModel, noteUsed, removePanel } from './model'
import {
    DEFAULT_TAB_LIMIT,
    MAX_TAB_LIMIT,
    MIN_TAB_LIMIT,
    TAB_AUTO_CLOSE_SETTING,
    TAB_LIMIT_SETTING,
    parseTabLimit,
    readTabLimit,
    setTabAutoClose,
    setTabLimit,
    tabLimitOf,
    tabsOverLimit,
} from './tab-limit'
import type { LayoutModel, PaneModel } from './types'

/**
 * The tab limit: with more tabs open in the editor Panes than the person's limit, the ones used
 * longest ago are closed, down to the limit. A pinned tab, the tab in front of each Pane and a tab
 * holding unsaved work are never closed.
 */

const doc = (name: string) => ({ panelId: `document:${name}`, view: { kind: 'document', target: name } })

/** A model whose main region holds one Pane per list of names; the last name of each is in front. */
function modelOf(...panes: string[][]): LayoutModel {
    const model = createEmptyModel()
    model.regions.main.panes = panes.map(
        (names, index): PaneModel => ({
            id: `pane-${index + 1}`,
            views: names.map(doc),
            activePanelId: names.length > 0 ? `document:${names[names.length - 1]}` : null,
        }),
    )
    return model
}

/** Mark the names as used, the first longest ago. */
function used(model: LayoutModel, ...names: string[]): void {
    for (const name of names) noteUsed(model, `document:${name}`)
}

const names = (panelIds: string[]) => panelIds.map((id) => id.replace('document:', ''))

describe('tabsOverLimit', () => {
    it('closes nothing at the limit or under it', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed'])
        expect(tabsOverLimit(model, 3)).toEqual([])
        expect(tabsOverLimit(model, 5)).toEqual([])
    })

    it('closes the tab used longest ago when one over', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed', 'Pond'])
        used(model, 'Kitchen', 'Garden', 'Shed', 'Pond')
        expect(names(tabsOverLimit(model, 3))).toEqual(['Kitchen'])
    })

    it('closes down to the limit in one go, oldest first', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed', 'Pond', 'Attic'])
        used(model, 'Shed', 'Garden', 'Kitchen', 'Pond', 'Attic')
        expect(names(tabsOverLimit(model, 3))).toEqual(['Shed', 'Garden'])
    })

    it('counts the tabs of every editor Pane together, and closes the oldest wherever it is', () => {
        const model = modelOf(['Garden', 'Kitchen'], ['Shed', 'Pond'])
        used(model, 'Shed', 'Garden', 'Kitchen', 'Pond')
        // Four tabs, a limit of three. Shed is the oldest and is not in front of its Pane.
        expect(names(tabsOverLimit(model, 3))).toEqual(['Shed'])
    })

    it('never closes a pinned tab, however long ago it was used', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed', 'Pond'])
        model.regions.main.panes[0].views[0].pinned = true
        used(model, 'Garden', 'Kitchen', 'Shed', 'Pond')
        expect(names(tabsOverLimit(model, 3))).toEqual(['Kitchen'])
    })

    it('never closes the tab in front of a Pane', () => {
        const model = modelOf(['Garden', 'Kitchen'], ['Shed', 'Pond'])
        // Kitchen and Pond are in front. Pond is the oldest of all, and stays.
        used(model, 'Pond', 'Kitchen', 'Garden', 'Shed')
        expect(names(tabsOverLimit(model, 3))).toEqual(['Garden'])
    })

    it('never closes a tab the caller spares', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed', 'Pond'])
        used(model, 'Garden', 'Kitchen', 'Shed', 'Pond')
        expect(names(tabsOverLimit(model, 3, (panelId) => panelId === 'document:Garden'))).toEqual(['Kitchen'])
    })

    it('closes what it can when too few tabs may be closed', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed', 'Pond'])
        for (const view of model.regions.main.panes[0].views.slice(0, 2)) view.pinned = true
        // Two pinned and Pond in front: only Shed can go, though the limit of one asks for three.
        expect(names(tabsOverLimit(model, 1))).toEqual(['Shed'])
    })

    it('takes a tab never recorded as used to be the oldest, leftmost first', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed', 'Pond', 'Attic'])
        // A Layout saved before the order was kept: only what was used since is ranked.
        used(model, 'Garden', 'Attic')
        expect(names(tabsOverLimit(model, 3))).toEqual(['Kitchen', 'Shed'])
    })

    it('leaves the Sidebars out: their tabs are not counted and not closed', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed'])
        model.regions['right-sidebar'].panes = [
            { id: 'pane-9', views: [doc('Backlinks'), doc('Tasks')], activePanelId: 'document:Tasks' },
        ]
        expect(tabsOverLimit(model, 3)).toEqual([])
    })
})

describe('noteUsed', () => {
    it('keeps the tabs in the order they were last used, most recent first, each once', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed'])
        used(model, 'Garden', 'Kitchen', 'Garden', 'Shed')
        expect(names(model.used ?? [])).toEqual(['Shed', 'Garden', 'Kitchen'])
    })

    it('drops a tab the moment it closes, so a saved Layout never names a closed tab', () => {
        const model = modelOf(['Garden', 'Kitchen', 'Shed'])
        used(model, 'Garden', 'Kitchen', 'Shed')
        removePanel(model, 'document:Kitchen')
        expect(names(model.used ?? [])).toEqual(['Shed', 'Garden'])
    })
})

describe('the tab limit setting', () => {
    const settings = () => createPersonSettings(() => null)

    it('is on at the default limit until the person changes it', () => {
        expect(readTabLimit(settings())).toEqual({ on: true, limit: DEFAULT_TAB_LIMIT })
        expect(tabLimitOf(settings())).toBe(20)
    })

    it('keeps a limit the person sets, and clears the setting at the default', () => {
        const s = settings()
        setTabLimit(s, 35)
        expect(tabLimitOf(s)).toBe(35)
        expect(s.get(TAB_LIMIT_SETTING)).toBe('35')
        setTabLimit(s, DEFAULT_TAB_LIMIT)
        expect(s.get(TAB_LIMIT_SETTING)).toBeUndefined()
    })

    it('closes nothing when turned off, and remembers the limit for when it is turned on again', () => {
        const s = settings()
        setTabLimit(s, 12)
        setTabAutoClose(s, false)
        expect(tabLimitOf(s)).toBeNull()
        expect(readTabLimit(s)).toEqual({ on: false, limit: 12 })
        expect(s.get(TAB_AUTO_CLOSE_SETTING)).toBe('off')
        setTabAutoClose(s, true)
        expect(tabLimitOf(s)).toBe(12)
        expect(s.get(TAB_AUTO_CLOSE_SETTING)).toBeUndefined()
    })

    it('reads a kept value that is not a limit as the default', () => {
        const s = settings()
        for (const kept of ['many', '3', '900', '12.5', '-20']) {
            s.set(TAB_LIMIT_SETTING, kept)
            expect(readTabLimit(s).limit).toBe(DEFAULT_TAB_LIMIT)
        }
    })

    it('takes a whole number from the least to the most as a limit, and nothing else', () => {
        expect(parseTabLimit(String(MIN_TAB_LIMIT))).toBe(MIN_TAB_LIMIT)
        expect(parseTabLimit(String(MAX_TAB_LIMIT))).toBe(MAX_TAB_LIMIT)
        expect(parseTabLimit(' 42 ')).toBe(42)
        for (const text of ['', '4', '201', '12.5', 'twenty', '1e2', '-20']) expect(parseTabLimit(text)).toBeNull()
    })
})
