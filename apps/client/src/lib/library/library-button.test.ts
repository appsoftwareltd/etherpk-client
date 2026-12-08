import { describe, expect, it } from 'vitest'

import type { GraphSidebarButton } from '#lib/surface/graph-sidebar-buttons.js'

import { LIBRARY_BUTTON, withLibraryButton } from './library-button'

const button = (id: string, bundled?: boolean): GraphSidebarButton => ({ id, title: id, command: id, ...(bundled === undefined ? {} : { bundled }) })
const ids = (buttons: GraphSidebarButton[]) => buttons.map((b) => b.id)

describe('withLibraryButton', () => {
    it('puts the Library after the buttons of the extensions that come with EtherPK', () => {
        expect(ids(withLibraryButton([button('kanban', true), button('maps', true)]))).toEqual(['kanban', 'maps', 'library'])
    })

    it('puts it before the buttons of installed extensions, so installing one moves nothing', () => {
        expect(ids(withLibraryButton([button('kanban', true), button('maps', true), button('weather'), button('recipes', false)]))).toEqual(['kanban', 'maps', 'library', 'weather', 'recipes'])
    })

    it('is first when no bundled extension adds a button, and alone when none does', () => {
        expect(ids(withLibraryButton([button('weather')]))).toEqual(['library', 'weather'])
        expect(withLibraryButton([])).toEqual([LIBRARY_BUTTON])
    })
})
