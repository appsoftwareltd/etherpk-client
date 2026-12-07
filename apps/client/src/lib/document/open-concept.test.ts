import { describe, expect, it } from 'vitest'

import type { ConceptCandidate } from './index-db'
import type { RemoteGraphIndex } from './index-worker/client'
import { setActiveGraphIndex } from './backlinks'
import type { LayoutController, LayoutModel, SerializedLayout, ViewRef } from '#lib/layout/index.js'
import { setActiveLayoutController } from '#lib/layout/index.js'
import { canonicalConceptName, followWikilink, openConcept, openConceptAtLine, openConceptBeside, panelToOpenBeside } from './open-concept'
import { resetReveal, takeReveal } from './reveal'

function stubIndex(candidates: ConceptCandidate[]): RemoteGraphIndex {
    return {
        allConcepts: () => candidates,
    } as unknown as RemoteGraphIndex
}

/** A minimal two-pane model: `panelId` sits in `paneId`'s pane, the other pane is a decoy. */
function twoPaneModel(paneId: string, panelId: string): LayoutModel {
    return {
        activePanelId: 'document:Other',
        regions: {
            main: {
                collapsed: false,
                panes: [
                    {
                        id: paneId,
                        views: [{ panelId, view: { kind: 'document', target: 'Source' } }],
                        activePanelId: panelId,
                    },
                    {
                        id: 'pane-other',
                        views: [{ panelId: 'document:Other', view: { kind: 'document', target: 'Other' } }],
                        activePanelId: 'document:Other',
                    },
                ],
                activePaneId: 'pane-other',
            },
            'left-sidebar': { collapsed: false, panes: [] },
            'right-sidebar': { collapsed: false, panes: [] },
        },
    }
}

function stubController(model: LayoutModel, openView: LayoutController['openView']): LayoutController {
    return {
        openView,
        closeView: () => {},
        closePanel: () => {},
        focusView: () => false,
        isOpen: () => false,
        forgetClosedView: () => {},
        notePanelActivated: () => {},
        activeView: () => null,
        setViewPinned: () => {},
        isViewPinned: () => false,
        toggleSidebar: () => {},
        serialize: (): SerializedLayout => ({ version: 1, model }),
        restore: () => {},
    } as unknown as LayoutController
}

describe('canonicalConceptName', () => {
    it('resolves an alias to the canonical page it names, not the alias itself', () => {
        setActiveGraphIndex(
            stubIndex([
                { display: 'EtherPK', key: 'etherpk', kind: 'page' },
                { display: 'EPK', key: 'epk', kind: 'alias', canonical: 'EtherPK' },
            ]),
        )
        expect(canonicalConceptName('EPK')).toBe('EtherPK')
        setActiveGraphIndex(null)
    })

    it('keeps a page concept exactly as authored', () => {
        setActiveGraphIndex(stubIndex([{ display: 'EtherPK', key: 'etherpk', kind: 'page' }]))
        expect(canonicalConceptName('EtherPK')).toBe('EtherPK')
        setActiveGraphIndex(null)
    })

    it('renames a pageless concept to its majority casing', () => {
        setActiveGraphIndex(
            stubIndex([{ display: 'Kanban', key: 'kanban', kind: 'pageless', references: 12 }]),
        )
        expect(canonicalConceptName('kanban')).toBe('Kanban')
        setActiveGraphIndex(null)
    })

    it('leaves an unknown concept untouched', () => {
        setActiveGraphIndex(stubIndex([]))
        expect(canonicalConceptName('Nothing Here')).toBe('Nothing Here')
        setActiveGraphIndex(null)
    })
})

describe('openConcept', () => {
    it('opens into the source panel\'s own pane, not the region\'s active pane', () => {
        const model = twoPaneModel('pane-source', 'document:Source')
        let opts: Parameters<LayoutController['openView']>[1]
        const controller = stubController(model, (_view, o) => {
            opts = o
            return { panelId: 'document:Target', view: { kind: 'document', target: 'Target' }, region: 'main', focus: () => {}, close: () => {} }
        })
        setActiveLayoutController(controller)

        openConcept('Target', 'document:Source')

        expect(opts?.paneId).toBe('pane-source')
        setActiveLayoutController(null)
    })

    it('falls back to default placement when the source panel is not open', () => {
        const model = twoPaneModel('pane-source', 'document:Source')
        let opts: Parameters<LayoutController['openView']>[1]
        const controller = stubController(model, (_view, o) => {
            opts = o
            return { panelId: 'document:Target', view: { kind: 'document', target: 'Target' }, region: 'main', focus: () => {}, close: () => {} }
        })
        setActiveLayoutController(controller)

        openConcept('Target', 'document:not-open')

        expect(opts?.paneId).toBeUndefined()
        setActiveLayoutController(null)
    })
})

describe('openConceptAtLine', () => {
    it('addresses the reveal to the name the View opens AS, so an alias still lands', () => {
        // The View opens as the canonical page; a reveal addressed to the alias would wait
        // for a View that never mounts.
        setActiveGraphIndex(
            stubIndex([
                { display: 'EtherPK', key: 'etherpk', kind: 'page' },
                { display: 'EPK', key: 'epk', kind: 'alias', canonical: 'EtherPK' },
            ]),
        )
        let opened: ViewRef | undefined
        const controller = stubController(twoPaneModel('pane-source', 'document:Source'), (view) => {
            opened = view
            return { panelId: 'document:EtherPK', view, region: 'main', focus: () => {}, close: () => {} }
        })
        setActiveLayoutController(controller)
        resetReveal()

        openConceptAtLine('EPK', 7)

        expect(opened).toEqual({ kind: 'document', target: 'EtherPK' })
        expect(takeReveal('EtherPK')).toEqual({ target: 'EtherPK', line: 7 })
        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('leaves no reveal behind where nothing can open (no layout, as in the /dev harnesses)', () => {
        // A pending reveal with no View to consume it would wait for the concept to be opened
        // by some later, unrelated gesture and land it on a line nobody asked for.
        setActiveLayoutController(null)
        setActiveGraphIndex(null)
        resetReveal()

        expect(() => openConceptAtLine('Anything', 3)).not.toThrow()

        expect(takeReveal('Anything')).toBeNull()
    })
})

describe('openConceptBeside', () => {
    it('opens the name the link resolves to beside the source panel, and says which panel it opened', () => {
        setActiveGraphIndex(
            stubIndex([
                { display: 'Garden', key: 'garden', kind: 'page' },
                { display: 'Yard', key: 'yard', kind: 'alias', canonical: 'Garden' },
            ]),
        )
        const calls: { view: ViewRef; source: string }[] = []
        const controller = {
            ...stubController(twoPaneModel('pane-source', 'document:Source'), () => {
                throw new Error('an ordinary open was not asked for')
            }),
            openViewToTheRight: (view: ViewRef, source: string) => {
                calls.push({ view, source })
                return { panelId: 'document:Garden' }
            },
        } as unknown as LayoutController
        setActiveLayoutController(controller)

        expect(openConceptBeside('Yard', 'document:Source', 'right')).toBe('document:Garden')
        expect(calls).toEqual([{ view: { kind: 'document', target: 'Garden' }, source: 'document:Source' }])
        // It came forward or moved, which is what the reader sees: it lands where it was.
        expect(takeReveal('Garden')).toBeNull()

        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('shows the top of a page already in front in the Pane to the right, as Today does for a day', () => {
        setActiveGraphIndex(
            stubIndex([
                { display: 'Garden', key: 'garden', kind: 'page' },
                { display: 'Yard', key: 'yard', kind: 'alias', canonical: 'Garden' },
            ]),
        )
        resetReveal()
        const controller = {
            ...stubController(twoPaneModel('pane-source', 'document:Source'), () => {
                throw new Error('an ordinary open was not asked for')
            }),
            openViewToTheRight: () => ({ panelId: 'document:Garden', alreadyInFront: true }),
        } as unknown as LayoutController
        setActiveLayoutController(controller)

        expect(openConceptBeside('Yard', 'document:Source', 'right')).toBe('document:Garden')
        // Addressed to the name the View opens as, not the alias the link was written as.
        expect(takeReveal('Garden')).toEqual({ target: 'Garden', line: 'top' })

        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('opens it in the Pane below when asked for below', () => {
        setActiveGraphIndex(stubIndex([{ display: 'Garden', key: 'garden', kind: 'page' }]))
        const calls: { view: ViewRef; source: string }[] = []
        const controller = {
            ...stubController(twoPaneModel('pane-source', 'document:Source'), () => {
                throw new Error('an ordinary open was not asked for')
            }),
            openViewToTheRight: () => {
                throw new Error('to the right was not asked for')
            },
            openViewBelow: (view: ViewRef, source: string) => {
                calls.push({ view, source })
                return { panelId: 'document:Garden', alreadyInFront: false }
            },
        } as unknown as LayoutController
        setActiveLayoutController(controller)

        expect(openConceptBeside('Garden', 'document:Source', 'below')).toBe('document:Garden')
        expect(calls).toEqual([{ view: { kind: 'document', target: 'Garden' }, source: 'document:Source' }])

        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('lands on the line asked for, leaving the keyboard where it is, already in front or not', () => {
        setActiveGraphIndex(stubIndex([{ display: 'Garden', key: 'garden', kind: 'page' }]))
        resetReveal()
        const controller = {
            ...stubController(twoPaneModel('pane-source', 'document:Source'), () => {
                throw new Error('an ordinary open was not asked for')
            }),
            openViewToTheRight: () => ({ panelId: 'document:Garden', alreadyInFront: true }),
        } as unknown as LayoutController
        setActiveLayoutController(controller)

        openConceptBeside('Garden', 'document:Source', 'right', 4)
        expect(takeReveal('Garden')).toEqual({ target: 'Garden', line: 4, background: true })

        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('does nothing where there is no layout (the /dev harnesses)', () => {
        setActiveLayoutController(null)
        expect(openConceptBeside('Garden', 'document:Source', 'right')).toBeNull()
    })
})

describe('followWikilink', () => {
    /** A layout that records which way a link opened. */
    function recordingController() {
        const opened: { how: 'in-pane' | 'beside'; view: ViewRef; where?: string }[] = []
        const controller = {
            ...stubController(twoPaneModel('pane-source', 'document:Review'), (view, options) => {
                opened.push({ how: 'in-pane', view, where: options?.paneId })
                return { panelId: 'document:Garden', view, region: 'main', focus: () => {}, close: () => {} }
            }),
            openViewToTheRight: (view: ViewRef, source: string) => {
                opened.push({ how: 'beside', view, where: source })
                return { panelId: 'document:Garden', alreadyInFront: false }
            },
        } as unknown as LayoutController
        setActiveLayoutController(controller)
        return opened
    }

    it("opens the concept in its panel's own Pane, as a click on any quoted link does", () => {
        setActiveGraphIndex(stubIndex([{ display: 'Garden', key: 'garden', kind: 'page' }]))
        const opened = recordingController()

        followWikilink('Garden', 'document:Review')

        expect(opened).toEqual([{ how: 'in-pane', view: { kind: 'document', target: 'Garden' }, where: 'pane-source' }])
        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('opens it in the Pane to the right of its panel when the quote asks for that, so the quote stays in view', () => {
        setActiveGraphIndex(stubIndex([{ display: 'Garden', key: 'garden', kind: 'page' }, { display: 'Yard', key: 'yard', kind: 'alias', canonical: 'Garden' }]))
        const opened = recordingController()

        followWikilink('Yard', 'document:Review', true)

        expect(opened).toEqual([{ how: 'beside', view: { kind: 'document', target: 'Garden' }, where: 'document:Review' }])
        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })

    it('opens it where the Layout places it when there is no panel to open beside', () => {
        setActiveGraphIndex(stubIndex([{ display: 'Garden', key: 'garden', kind: 'page' }]))
        const opened = recordingController()

        followWikilink('Garden', undefined, true)

        expect(opened).toEqual([{ how: 'in-pane', view: { kind: 'document', target: 'Garden' }, where: undefined }])
        setActiveLayoutController(null)
        setActiveGraphIndex(null)
    })
})

describe('panelToOpenBeside', () => {
    it('is the panel a list is shown beneath, when it has one', () => {
        setActiveLayoutController(null)
        expect(panelToOpenBeside('document:Garden')).toBe('document:Garden')
    })

    it("is otherwise the front View of the main region's active Pane, where a click in the list opens", () => {
        const controller = {
            ...stubController(twoPaneModel('pane-source', 'document:Source'), () => {
                throw new Error('nothing is opened')
            }),
            frontPanelOf: (region: string) => (region === 'main' ? 'document:Kitchen' : null),
        } as unknown as LayoutController
        setActiveLayoutController(controller)

        expect(panelToOpenBeside(undefined)).toBe('document:Kitchen')

        setActiveLayoutController(null)
    })

    it('is none with no main View or no layout', () => {
        setActiveLayoutController(null)
        expect(panelToOpenBeside(undefined)).toBeUndefined()
        const controller = { ...stubController(twoPaneModel('pane-source', 'document:Source'), () => { throw new Error('nothing is opened') }), frontPanelOf: () => null } as unknown as LayoutController
        setActiveLayoutController(controller)
        expect(panelToOpenBeside(undefined)).toBeUndefined()
        setActiveLayoutController(null)
    })
})
