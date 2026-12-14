import { describe, expect, it } from 'vitest'

import { panelOfTab } from './tab-context-menu'

/** A tab strip whose tabs read `labels`: as much of dockview's elements as the lookup reads, since the unit suite has no page. */
function strip(labels: string[]): HTMLElement[] {
    const tabs: HTMLElement[] = []
    const container = { querySelectorAll: () => tabs }
    for (const label of labels) {
        tabs.push({
            textContent: label,
            querySelector: () => ({ textContent: label }),
            closest: () => container,
        } as unknown as HTMLElement)
    }
    return tabs
}

describe('the panel a tab stands for', () => {
    const panels = [
        { id: 'document:Notes', title: 'Notes' },
        { id: 'mindmap:Garden', title: 'Garden' },
        { id: 'library', title: 'Library' },
        { id: 'document:Garden', title: 'Garden' },
    ]
    const labels = (panel: { id: string; title: string }) => [panel.id.split(':')[1], panel.title]

    it('is the one that reads as the tab does', () => {
        const tabs = strip(['Notes', 'Garden', 'Library', 'Garden'])
        expect(panelOfTab(tabs[0], panels, labels)?.id).toBe('document:Notes')
        expect(panelOfTab(tabs[2], panels, labels)?.id).toBe('library')
    })

    it('of two tabs that read the same, is the one in the same place', () => {
        // A page's Mind Map and the page itself, open in one Pane: each tab's menu is its own.
        const tabs = strip(['Notes', 'Garden', 'Library', 'Garden'])
        expect(panelOfTab(tabs[1], panels, labels)?.id).toBe('mindmap:Garden')
        expect(panelOfTab(tabs[3], panels, labels)?.id).toBe('document:Garden')
    })

    it('is none for a tab no panel reads as', () => {
        expect(panelOfTab(strip(['Shed'])[0], panels, labels)).toBeUndefined()
    })
})
