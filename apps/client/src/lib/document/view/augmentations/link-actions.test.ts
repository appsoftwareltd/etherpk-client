import { history, undo } from '@codemirror/commands'
import { codeFolding, foldEffect } from '@codemirror/language'
import { EditorState, type Transaction, type TransactionSpec } from '@codemirror/state'
import type { DecorationSet, EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createContributionRegistry } from '#lib/surface/contribution-registry.js'
import { type ClientLinkAction, type ClientLinkActions, registerLinkActions } from '#lib/surface/link-actions.js'

import { editorAnalysis } from '../analysis/editor-analysis'
import { editorDocument } from '../editor-document'
import { fakeDocument, type FakeElement } from './testing/fake-cluster-dom'
import {
    buildLinkActionDecorations,
    childBulletChange,
    followLinkActions,
    indexUpdateAsksAgain,
    LINE_CHANGED_NOTICE,
    linkActionFailedNotice,
    linkActionsAugmentation,
    type LinkActionsOptions,
    linkActionsRedraw,
    LinkActionsWidget,
    lineMenuActions,
    linkMenuActions,
    MENU_LINE_CHANGED_NOTICE,
    nextLinkActionDecorations,
    onPressedLine,
    placeLinkActions,
    planChildBullet,
    pressedAction,
    pressLinkAction,
    OUTLINE_NOTICE,
    READ_ONLY_NOTICE,
} from './link-actions'
import { isProtectedDocumentFacet } from './protected-document'
import { buildWikilinkDecorations } from './wikilink'

// The buttons an extension draws after every link to one concept (Flashcards' Review button after
// `[[Flashcard]]`): which links get them, what the extension is told about each, what a press
// runs, and what a button may change in the editor.

interface StateOptions {
    protectedDocument?: boolean
    document?: string | null
    readOnly?: boolean
    /** The augmentation itself, for a test that presses a button or opens the link's menu. */
    augmentation?: LinkActionsOptions
}

function state(doc: string, options: StateOptions = {}): EditorState {
    const document = options.document === undefined ? 'Garden' : options.document
    return EditorState.create({
        doc,
        extensions: [
            editorAnalysis(),
            codeFolding(),
            history(),
            isProtectedDocumentFacet.of(() => options.protectedDocument ?? false),
            document === null ? [] : editorDocument.of({ concept: document, panelId: 'document:Garden' }),
            options.readOnly ? EditorState.readOnly.of(true) : [],
            options.augmentation ? linkActionsAugmentation(options.augmentation) : [],
        ],
    })
}

type Registration = ClientLinkActions & { asked: { line: number; text: string }[]; run: ReturnType<typeof vi.fn> }

/** A registration answering one button for every link it is asked about, and recording what it was asked. */
function registration(concept = 'Flashcard', overrides: Partial<ClientLinkActions> = {}): Registration {
    const asked: { line: number; text: string }[] = []
    const run = vi.fn()
    return {
        concept,
        extensionName: 'Flashcards',
        asked,
        run,
        actions(target) {
            asked.push(target)
            return [{ id: 'flashcards.review', icon: 'flashcards', label: 'Review this Flashcard', run }]
        },
        subscribe: () => () => {},
        ...overrides,
    }
}

/** The page a link opens, as the editor finds it: `Card` is an alias of the Flashcard page. */
const pageOf = (concept: string) => (concept.toLowerCase() === 'card' ? 'flashcard' : concept.toLowerCase())

afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

describe('which links get the buttons', () => {
    it('draws them just after each link to the concept or one of its aliases, and tells the extension where each is', () => {
        const doc = '- What do beans climb? [[Flashcard]]\n  - Poles\n- Basil likes ==sun== [[card]] [[Kitchen]]'
        const s = state(doc)
        const placed = placeLinkActions(s, [registration()], pageOf)
        expect(placed.map((one) => one.pos)).toEqual([doc.indexOf('[[Flashcard]]') + '[[Flashcard]]'.length, doc.indexOf('[[card]]') + '[[card]]'.length])
        expect(placed[1].target).toEqual({ document: 'Garden', line: 2, concept: 'card', text: '- Basil likes ==sun== [[card]] [[Kitchen]]', panelId: 'document:Garden' })
    })

    it('draws them after every link to the page when the registration names the page by an alias', () => {
        const doc = '- Why? [[Flashcard]] and [[card]]'
        expect(placeLinkActions(state(doc), [registration('Card')], pageOf)).toHaveLength(2)
    })

    it('counts lines in the body, the frontmatter left out, as the index counts them', () => {
        const s = state('---\ntitle: Garden\n---\n- Which bed gets the leeks? [[Flashcard]]')
        expect(placeLinkActions(s, [registration()], pageOf)[0].target.line).toBe(0)
    })

    it('leaves out a link inside another, in code, or in the frontmatter', () => {
        const s = state('---\ntags: [[Flashcard]]\n---\n- [[[[Flashcard]] Tips]]\n- `[[Flashcard]]`\n```\n[[Flashcard]]\n```')
        expect(placeLinkActions(s, [registration()], pageOf)).toEqual([])
    })

    it('draws a row after each of two links that touch, each asked about once', () => {
        const doc = '- Two [[Flashcard]][[Flashcard]]'
        const flashcards = registration()
        const first = doc.indexOf(']]') + 2
        expect(placeLinkActions(state(doc), [flashcards], pageOf).map((one) => one.pos)).toEqual([first, doc.length])
        expect(flashcards.asked).toHaveLength(2)
    })

    it('asks nothing in a Protected Document, so an extension never learns of one', () => {
        const flashcards = registration()
        expect(placeLinkActions(state('- Why? [[Flashcard]]', { protectedDocument: true }), [flashcards], pageOf)).toEqual([])
        expect(flashcards.asked).toEqual([])
    })

    it('draws nothing in an editor that shows no document of the graph', () => {
        expect(placeLinkActions(state('- Why? [[Flashcard]]', { document: null }), [registration()], pageOf)).toEqual([])
    })

    it('draws them in a document that cannot be edited, where a button may still open something', () => {
        expect(placeLinkActions(state('- Why? [[Flashcard]]', { readOnly: true }), [registration()], pageOf)).toHaveLength(1)
    })

    describe('a link nobody can see', () => {
        /** The links drawn, and whether the extension was asked about any other. */
        function seen(s: EditorState): { lines: number[]; asked: number } {
            const flashcards = registration()
            const lines = placeLinkActions(s, [flashcards], pageOf).map((one) => one.target.line)
            return { lines, asked: flashcards.asked.length }
        }

        it('has none at the end of a fold, so no button names a bullet nobody can see', () => {
            const doc = '- Beans\n  - What do beans climb? [[Flashcard]]\n- Peas'
            let s = state(doc)
            expect(seen(s).lines).toEqual([1])
            // Beans folded: its child's line, the link's end with it, is hidden.
            s = s.update({ effects: foldEffect.of({ from: s.doc.line(1).to, to: s.doc.line(2).to }) }).state
            expect(seen(s)).toEqual({ lines: [], asked: 0 })
        })

        it('has none in the middle of a fold, and the extension is not asked about it', () => {
            const doc = '- Beans [[Flashcard]]\n  - Why? [[Flashcard]] is asked\n  - Poles\n- Peas'
            let s = state(doc)
            expect(seen(s).lines).toEqual([0, 1])
            s = s.update({ effects: foldEffect.of({ from: s.doc.line(1).to, to: s.doc.line(3).to }) }).state
            // The folded bullet's own line stays on screen, with its link.
            expect(seen(s)).toEqual({ lines: [0], asked: 1 })
        })

        it('has none at the end of a table a bullet holds, which its grid stands in for', () => {
            const doc = '- | Bed | Crop\n  | --- | ---\n  | north | [[Flashcard]]\nafter [[Flashcard]]'
            expect(seen(state(doc))).toEqual({ lines: [3], asked: 1 })
        })

        it("has none in the middle of a row of a bullet's table, on its first line or a later one", () => {
            const doc = '- | Bed [[Flashcard]] | Crop\n  | --- | ---\n  | [[Flashcard]] north | beans\nafter [[Flashcard]]'
            expect(seen(state(doc))).toEqual({ lines: [3], asked: 1 })
        })

        it('has none inside inline math, which is drawn as math', () => {
            expect(seen(state('- Cost $x = [[Flashcard]] + 1$ and [[Flashcard]]'))).toEqual({ lines: [0], asked: 1 })
            // A price is no math: a `$` with no other on the line opens nothing.
            expect(seen(state('- Seeds cost $3, see [[Flashcard]]')).lines).toEqual([0])
        })
    })

    it('asks only about the links in the ranges on screen', () => {
        const doc = '- First? [[Flashcard]]\n- Second? [[Flashcard]]'
        const s = state(doc)
        const second = s.doc.line(2)
        expect(placeLinkActions(s, [registration()], pageOf, [{ from: second.from, to: second.to }]).map((one) => one.target.line)).toEqual([1])
    })

    it('draws nothing after a link the extension answers no buttons for, and one that throws draws none and says why', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const none: ClientLinkActions = { ...registration(), actions: () => [] }
        const broken: ClientLinkActions = {
            ...registration(),
            actions: () => {
                throw new Error('no answer')
            },
        }
        expect(placeLinkActions(state('- Why? [[Flashcard]]'), [none, broken], pageOf)).toEqual([])
        expect(error).toHaveBeenCalledOnce()
    })

    it("draws one extension's buttons though another's registration throws", () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const broken: ClientLinkActions = {
            ...registration(),
            extensionName: 'Kitchen',
            actions: () => {
                throw new Error('no answer')
            },
        }
        const [placed] = placeLinkActions(state('- Why? [[Flashcard]]'), [broken, registration()], pageOf)
        expect(placed.actions.map((one) => one.action.id)).toEqual(['flashcards.review'])
    })

    it("draws every registration's buttons for the concept, in the order the registrations were added, each with its own registration", () => {
        const [first, second] = [registration(), registration()]
        const [placed] = placeLinkActions(state('- Why? [[Flashcard]]'), [first, second], pageOf)
        expect(placed.actions.map((one) => one.registration)).toEqual([first, second])
    })
})

/** What a set of decorations draws: where each row of buttons stands, and the ids of its buttons. */
function rows(decorations: DecorationSet, length: number): string[] {
    const out: string[] = []
    decorations.between(0, length, (from, _to, decoration) => {
        const widget: unknown = decoration.spec.widget
        if (widget instanceof LinkActionsWidget) out.push(`${from} ${widget.actions.map((action) => `${action.id} ${action.label}`).join(', ')}`)
    })
    return out
}

describe('drawing the buttons', () => {
    const whole = (s: EditorState) => [{ from: 0, to: s.doc.length }]

    it('asks about the edited line alone when a character is typed, whatever is on screen', () => {
        // Fifty Flashcards on screen: a typed character must not ask about each of them again
        // (Document Editor, "Keep ordinary edit work line-local").
        const doc = Array.from({ length: 50 }, (_, i) => `- Question ${i}? [[Flashcard]]`).join('\n')
        const before = state(doc)
        const flashcards = registration()
        const built = buildLinkActionDecorations(before, [flashcards], pageOf, whole(before))
        expect(flashcards.asked).toHaveLength(50)
        flashcards.asked.length = 0
        const at = before.doc.line(20).from + 4
        const tr = before.update({ changes: { from: at, insert: 'x' }, userEvent: 'input.type' })
        const next = nextLinkActionDecorations(built.decorations, tr.changes, tr.state, [flashcards], pageOf, whole(tr.state))
        expect(next.lineLocal).toBe(true)
        expect(flashcards.asked.map((target) => target.line)).toEqual([19])
        // The other rows moved with the text, and are what a build from nothing draws.
        expect(rows(next.decorations, tr.state.doc.length)).toEqual(rows(buildLinkActionDecorations(tr.state, [registration()], pageOf, whole(tr.state)).decorations, tr.state.doc.length))
    })

    it('asks about nothing when the edited line is not on screen', () => {
        const doc = '- First? [[Flashcard]]\n- Second? [[Flashcard]]'
        const before = state(doc)
        const flashcards = registration()
        const first = before.doc.line(1)
        const built = buildLinkActionDecorations(before, [flashcards], pageOf, [{ from: first.from, to: first.to }])
        flashcards.asked.length = 0
        const tr = before.update({ changes: { from: before.doc.length, insert: 'x' } })
        const next = nextLinkActionDecorations(built.decorations, tr.changes, tr.state, [flashcards], pageOf, [{ from: first.from, to: first.to }])
        expect(flashcards.asked).toEqual([])
        expect(rows(next.decorations, tr.state.doc.length)).toHaveLength(1)
    })

    it('builds from nothing after an edit that moves lines, and says so', () => {
        const before = state('- First? [[Flashcard]]\n- Second? [[Flashcard]]')
        const flashcards = registration()
        const built = buildLinkActionDecorations(before, [flashcards], pageOf, whole(before))
        flashcards.asked.length = 0
        const tr = before.update({ changes: { from: 0, insert: '- New\n' } })
        const next = nextLinkActionDecorations(built.decorations, tr.changes, tr.state, [flashcards], pageOf, whole(tr.state))
        expect(next.lineLocal).toBe(false)
        expect(flashcards.asked.map((target) => target.line)).toEqual([1, 2])
    })

    it('stands after the caret at the link’s end, as an asset’s or a file link’s buttons do, and after the link’s indicators', () => {
        const doc = '- Why? [[Flashcard]]'
        const before = state(doc)
        const built = buildLinkActionDecorations(before, [registration()], pageOf, whole(before))
        const sides: number[] = []
        built.decorations.between(0, doc.length, (_from, _to, decoration) => void sides.push(decoration.startSide))
        // After the caret (Style Guide, Inline action buttons): the caret at the link's end is drawn
        // between the link and its buttons, as it is before an asset's.
        expect(sides).toHaveLength(1)
        expect(sides[0]).toBeGreaterThan(0)
        // After the star and the padlock, which stand before the caret.
        const indicators: number[] = []
        buildWikilinkDecorations(before, { indicators: () => ({ favourite: true, protected: false }) }).decorations.between(doc.length, doc.length, (from, to, decoration) => {
            if (from === to) indicators.push(decoration.startSide)
        })
        expect(indicators).toHaveLength(1)
        expect(sides[0]).toBeGreaterThan(indicators[0])
        // Typed at the link's end: the line is drawn again, and the buttons stay with the link, the words
        // after them, as an asset's buttons do.
        const tr = before.update({ changes: { from: doc.length, insert: ' poles' }, userEvent: 'input.type' })
        const next = nextLinkActionDecorations(built.decorations, tr.changes, tr.state, [registration()], pageOf, whole(tr.state))
        expect(rows(next.decorations, tr.state.doc.length)).toEqual([`${doc.length} flashcards.review Review this Flashcard`])
    })

    it('reads an update as a line, the whole screen or nothing', () => {
        const quiet = { docChanged: false, viewportMoved: false, refreshed: false, folded: false }
        expect(linkActionsRedraw(quiet)).toBe('none')
        // A typed character: the visible ranges moved with the text and no further.
        expect(linkActionsRedraw({ ...quiet, docChanged: true })).toBe('line')
        expect(linkActionsRedraw({ ...quiet, docChanged: true, viewportMoved: true })).toBe('all')
        expect(linkActionsRedraw({ ...quiet, viewportMoved: true })).toBe('all')
        expect(linkActionsRedraw({ ...quiet, refreshed: true })).toBe('all')
        expect(linkActionsRedraw({ ...quiet, docChanged: true, folded: true })).toBe('all')
    })
})

describe('a row of buttons whose words change', () => {
    const button = (label: string, id = 'flashcards.review'): ClientLinkAction => ({ id, icon: 'flashcards', label, run: () => {} })

    it('is the same row when it draws the same buttons, so CodeMirror keeps its element', () => {
        expect(new LinkActionsWidget([button('Review this Flashcard')]).eq(new LinkActionsWidget([button('Review this Flashcard')]))).toBe(true)
        expect(new LinkActionsWidget([button('Review this Flashcard')]).eq(new LinkActionsWidget([button('Preview this Flashcard')]))).toBe(false)
    })

    it('keeps its element and its buttons when only a label changed, so a tooltip or the keyboard stays where it was', () => {
        vi.stubGlobal('document', fakeDocument)
        const view = { state: state('- Why? [[Flashcard]]') } as unknown as EditorView
        const dom = new LinkActionsWidget([button('Preview this Flashcard: due in 2 minutes')]).toDOM(view) as unknown as FakeElement
        const [drawn] = dom.children
        expect(new LinkActionsWidget([button('Preview this Flashcard: due in 1 minute')]).updateDOM(dom as unknown as HTMLElement)).toBe(true)
        expect(dom.children).toEqual([drawn])
        expect([drawn.dataset.tooltip, drawn.getAttribute('aria-label')]).toEqual(['Preview this Flashcard: due in 1 minute', 'Preview this Flashcard: due in 1 minute'])
    })

    it('is built again when its buttons are other buttons', () => {
        vi.stubGlobal('document', fakeDocument)
        const view = { state: state('- Why? [[Flashcard]]') } as unknown as EditorView
        const dom = new LinkActionsWidget([button('Review this Flashcard')]).toDOM(view)
        expect(new LinkActionsWidget([button('Add an answer', 'flashcards.add-answer')]).updateDOM(dom)).toBe(false)
    })
})

/**
 * An editor a button is pressed in, with no page: its state, where the pressed row stands
 * (`posAtDOM`, as `asset-actions.test.ts` stands in for it), and the edits it is given.
 */
function editor(doc: string, registrations: ClientLinkActions[], options: { readOnly?: boolean } = {}) {
    const registry = createContributionRegistry()
    registrations.forEach((one, i) => registerLinkActions(registry, `garden.link-actions-${i}`, one))
    const notify = vi.fn()
    const augmentation: LinkActionsOptions = { registry: () => registry, pageOf, notify }
    const view = {
        state: state(doc, { augmentation, readOnly: options.readOnly }),
        /** Where the pressed row is now. */
        at: doc.indexOf(']]') + 2,
        focused: 0,
        /** The editor is in the page until a test closes its tab. */
        dom: { isConnected: true },
        posAtDOM: () => view.at,
        focus: () => void (view.focused += 1),
        dispatch(spec: TransactionSpec) {
            view.state = view.state.update(spec).state
        },
    }
    const wrap = { isConnected: true } as HTMLElement
    return { view: view as unknown as EditorView, edit: view, wrap, notify, registry }
}

describe('a press on a button', () => {
    it('runs the button of the link the row follows now, told where that link is', () => {
        const flashcards = registration()
        const { view, edit, wrap } = editor('- Why? [[Flashcard]]', [flashcards])
        // A line typed above since the row was drawn: the row has moved down with its link.
        edit.dispatch({ changes: { from: 0, insert: '- Earlier\n' } })
        edit.at += '- Earlier\n'.length
        expect(pressLinkAction(view, wrap, 'flashcards.review', 0)).toBe(true)
        expect(flashcards.run.mock.calls[0][0]).toMatchObject({ line: 1, text: '- Why? [[Flashcard]]' })
    })

    it('runs nothing when the row is no longer in the page, or no link ends where it stands', () => {
        const flashcards = registration()
        const { view, edit, wrap } = editor('- Why? [[Flashcard]]', [flashcards])
        expect(pressLinkAction(view, { isConnected: false } as HTMLElement, 'flashcards.review', 0)).toBe(false)
        edit.at = 3
        expect(pressLinkAction(view, wrap, 'flashcards.review', 0)).toBe(false)
        expect(flashcards.run).not.toHaveBeenCalled()
    })

    it('runs nothing when the registration no longer answers with the button', () => {
        const flashcards = registration()
        const { view, wrap } = editor('- Why? [[Flashcard]]', [flashcards])
        expect(pressLinkAction(view, wrap, 'flashcards.add-answer', 0)).toBe(false)
        expect(flashcards.run).not.toHaveBeenCalled()
    })

    it("runs each registration's own button when two answer one id for the concept", () => {
        const [first, second] = [registration(), registration()]
        const { view, wrap } = editor('- Why? [[Flashcard]]', [first, second])
        expect(pressLinkAction(view, wrap, 'flashcards.review', 1)).toBe(true)
        expect(second.run).toHaveBeenCalledOnce()
        expect(first.run).not.toHaveBeenCalled()
        expect(pressLinkAction(view, wrap, 'flashcards.review', 0)).toBe(true)
        expect(first.run).toHaveBeenCalledOnce()
    })

    it('finds a button by its id where the row has changed shape, and runs none where the id is no longer one button', () => {
        const button = (id: string, owner: ClientLinkActions) => ({ action: { id, icon: 'plus', label: id, run: () => {} }, registration: owner })
        const [first, second] = [registration(), registration()]
        const target = { document: 'Garden', line: 0, concept: 'Flashcard', text: '- Why? [[Flashcard]]' }
        const [add, review] = [button('flashcards.add-answer', first), button('flashcards.review', first)]
        // Drawn as [review]; the registration now answers [add, review].
        expect(pressedAction({ pos: 0, target, actions: [add, review] }, 'flashcards.review', 0)).toBe(review)
        // Drawn as [review, review]; one registration has gone, so the second button's owner cannot be told.
        expect(pressedAction({ pos: 0, target, actions: [add, review, button('flashcards.review', second)] }, 'flashcards.review', 3)).toBeNull()
        expect(pressedAction({ pos: 0, target, actions: [add] }, 'flashcards.review', 0)).toBeNull()
    })

    it('tells the person, and the console with the extension’s name, when the button throws', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const flashcards = registration()
        flashcards.run.mockImplementation(() => {
            throw new Error('no deck')
        })
        const { view, wrap, notify } = editor('- Why? [[Flashcard]]', [flashcards])
        expect(pressLinkAction(view, wrap, 'flashcards.review', 0)).toBe(false)
        expect(notify).toHaveBeenCalledExactlyOnceWith('"Review this Flashcard" could not run. Try again in a moment.', 'error')
        expect(error.mock.calls[0][0]).toContain('Flashcards')
    })

    it('tells the person when what the button started fails later', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const flashcards = registration()
        flashcards.run.mockImplementation(async () => {
            throw new Error('no deck')
        })
        const { view, wrap, notify } = editor('- Why? [[Flashcard]]', [flashcards])
        expect(pressLinkAction(view, wrap, 'flashcards.review', 0)).toBe(true)
        await Promise.resolve()
        await Promise.resolve()
        expect(notify).toHaveBeenCalledExactlyOnceWith('"Review this Flashcard" could not run. Try again in a moment.', 'error')
        expect(error.mock.calls[0][0]).toContain('"flashcards.review"')
    })

    it('names a failed button by the opening words of its label', () => {
        expect(linkActionFailedNotice('Preview this Flashcard: due tomorrow')).toBe('"Preview this Flashcard" could not run. Try again in a moment.')
        expect(linkActionFailedNotice('Add an answer. A Flashcard with no answer is not reviewed.')).toBe('"Add an answer" could not run. Try again in a moment.')
    })
})

describe('a button that adds a bullet', () => {
    /** A registration whose button asks the editor for a bullet, at once or when `later` is called. */
    function adding(): Registration & { added: boolean[]; later: (() => void)[] } {
        const added: boolean[] = []
        const later: (() => void)[] = []
        const flashcards = registration()
        return Object.assign(flashcards, {
            added,
            later,
            actions: () => [
                {
                    id: 'flashcards.add-answer',
                    icon: 'plus',
                    label: 'Add an answer',
                    run: (_target: unknown, edit: { addChildBullet(): boolean }) => {
                        later.push(() => added.push(edit.addChildBullet()))
                    },
                },
            ],
        })
    }

    it('puts the bullet under the link’s line, with the caret in it, and gives the editor the keyboard', () => {
        const flashcards = adding()
        const { view, edit, wrap, notify } = editor('- Why? [[Flashcard]]\n- Next', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        flashcards.later[0]()
        expect(flashcards.added).toEqual([true])
        expect(edit.state.doc.toString()).toBe('- Why? [[Flashcard]]\n  - \n- Next')
        expect(edit.state.selection.main.head).toBe('- Why? [[Flashcard]]\n  - '.length)
        expect(edit.focused).toBe(1)
        expect(notify).not.toHaveBeenCalled()
    })

    it('puts it under the line where the link is by then, when lines were added above after the press', () => {
        const flashcards = adding()
        const { view, edit, wrap } = editor('- Why? [[Flashcard]]', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        edit.dispatch({ changes: { from: 0, insert: '- Earlier\n' } })
        edit.at += '- Earlier\n'.length
        flashcards.later[0]()
        expect(edit.state.doc.toString()).toBe('- Earlier\n- Why? [[Flashcard]]\n  - ')
    })

    it('adds nothing, answers false and tells the person when the line has changed since the press', () => {
        const flashcards = adding()
        const { view, edit, wrap, notify } = editor('- Why? [[Flashcard]]', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        // The Question reworded while a dialog was open: the row stands after the same link still.
        edit.dispatch({ changes: { from: 2, to: 5, insert: 'Which' } })
        edit.at += 2
        flashcards.later[0]()
        expect(flashcards.added).toEqual([false])
        expect(edit.state.doc.toString()).toBe('- Which? [[Flashcard]]')
        expect(notify).toHaveBeenCalledExactlyOnceWith(LINE_CHANGED_NOTICE, 'info')
    })

    it('adds nothing and tells the person when the link has gone since the press', () => {
        const flashcards = adding()
        const { view, edit, wrap, notify } = editor('- Why? [[Flashcard]]', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        edit.dispatch({ changes: { from: 0, to: edit.state.doc.length, insert: '- Why?' } })
        flashcards.later[0]()
        expect(flashcards.added).toEqual([false])
        expect(notify).toHaveBeenCalledExactlyOnceWith(LINE_CHANGED_NOTICE, 'info')
    })

    it('adds nothing and tells the person in a document that cannot be edited', () => {
        const flashcards = adding()
        const { view, edit, wrap, notify } = editor('- Why? [[Flashcard]]', [flashcards], { readOnly: true })
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        flashcards.later[0]()
        expect(flashcards.added).toEqual([false])
        expect(edit.state.doc.toString()).toBe('- Why? [[Flashcard]]')
        expect(notify).toHaveBeenCalledExactlyOnceWith(READ_ONLY_NOTICE, 'info')
    })

    it('adds nothing and tells the person where the bullet would not be the line’s child', () => {
        const flashcards = adding()
        // The prose is indented short of the bullet's content, so a bullet after it would be an orphan.
        const { view, edit, wrap, notify } = editor('- Why? [[Flashcard]]\n more words\n- Next', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        flashcards.later[0]()
        expect(flashcards.added).toEqual([false])
        expect(edit.state.doc.toString()).toBe('- Why? [[Flashcard]]\n more words\n- Next')
        expect(notify).toHaveBeenCalledExactlyOnceWith(OUTLINE_NOTICE, 'info')
    })

    it('adds nothing under a line that is no bullet, and leaves what to say to the extension', () => {
        const flashcards = adding()
        const { view, wrap, notify } = editor('Why? [[Flashcard]]', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        flashcards.later[0]()
        expect(flashcards.added).toEqual([false])
        expect(notify).not.toHaveBeenCalled()
    })

    it('adds nothing, and says nothing, once the editor has gone from the page', () => {
        const flashcards = adding()
        const { view, edit, wrap, notify } = editor('- Why? [[Flashcard]]', [flashcards])
        pressLinkAction(view, wrap, 'flashcards.add-answer', 0)
        // The tab closed while the extension's dialog was open.
        edit.dom.isConnected = false
        flashcards.later[0]()
        expect(flashcards.added).toEqual([false])
        expect(edit.state.doc.toString()).toBe('- Why? [[Flashcard]]')
        expect(notify).not.toHaveBeenCalled()
    })

    it('reads a link as on the pressed line only while the line holds the same words in the same document', () => {
        const target = { document: 'Garden', line: 0, concept: 'Flashcard', text: '- Why? [[Flashcard]]' }
        const pressed = { pos: 20, target, actions: [] }
        expect(onPressedLine(pressed, { ...pressed, pos: 31, target: { ...target, line: 1 } })).toBe(true)
        expect(onPressedLine(pressed, { ...pressed, target: { ...target, text: '- Which? [[Flashcard]]' } })).toBe(false)
        expect(onPressedLine(pressed, { ...pressed, target: { ...target, document: 'Kitchen' } })).toBe(false)
        expect(onPressedLine(pressed, null)).toBe(false)
    })
})

describe("a link's buttons as rows of its menu", () => {
    it('are the buttons of the link at the caret, in order, each with its words and icon', () => {
        const doc = '- Why? [[Flashcard]] and [[Kitchen]]'
        const { view } = editor(doc, [registration(), registration()])
        const end = doc.indexOf(']]') + 2
        // The caret inside the link, and just after it.
        for (const near of [doc.indexOf('Flash'), end]) {
            expect(linkMenuActions(view, near, 'Flashcard').map(({ id, icon, label }) => ({ id, icon, label }))).toEqual([
                { id: 'flashcards.review', icon: 'flashcards', label: 'Review this Flashcard' },
                { id: 'flashcards.review', icon: 'flashcards', label: 'Review this Flashcard' },
            ])
        }
    })

    it('are none for a link with no buttons, a place outside the link, or an editor that draws none', () => {
        const doc = '- Why? [[Flashcard]] and [[Kitchen]]'
        const { view } = editor(doc, [registration()])
        expect(linkMenuActions(view, doc.indexOf('Kitchen'), 'Kitchen')).toEqual([])
        expect(linkMenuActions(view, 3, 'Flashcard')).toEqual([])
        expect(linkMenuActions({ state: state(doc) } as unknown as EditorView, doc.indexOf('Flash'), 'Flashcard')).toEqual([])
    })

    it('are the buttons of the link named, where two links touch', () => {
        const doc = '- Two [[Flashcard]][[Kitchen]]'
        const { view } = editor(doc, [registration('Kitchen')])
        const between = doc.indexOf(']]') + 2
        expect(linkMenuActions(view, between, 'Kitchen')).toHaveLength(1)
        expect(linkMenuActions(view, between, 'Flashcard')).toEqual([])
    })

    it('run what the button runs, in the editor the menu was opened in, the second registration’s row its own button', () => {
        const [first, second] = [registration(), registration()]
        const doc = '- Why? [[Flashcard]]'
        const { view, edit } = editor(doc, [first, second])
        linkMenuActions(view, doc.length, 'Flashcard')[1].run()
        expect(second.run.mock.calls[0][0]).toMatchObject({ document: 'Garden', line: 0, text: doc })
        expect(first.run).not.toHaveBeenCalled()
        expect(edit.focused).toBe(1)
    })

    it('add the bullet under the link’s line, as the button does', () => {
        const flashcards = registration()
        const doc = '- Why? [[Flashcard]]\n- Next'
        flashcards.run.mockImplementation((_target, edit: { addChildBullet(): boolean }) => edit.addChildBullet())
        const { view, edit } = editor(doc, [flashcards])
        linkMenuActions(view, doc.indexOf(']]') + 2, 'Flashcard')[0].run()
        expect(edit.state.doc.toString()).toBe('- Why? [[Flashcard]]\n  - \n- Next')
    })

    it('do nothing once the editor the menu was opened in has gone from the page', () => {
        const flashcards = registration()
        const doc = '- Why? [[Flashcard]]'
        const { view, edit, notify } = editor(doc, [flashcards])
        const [row] = linkMenuActions(view, doc.length, 'Flashcard')
        edit.dom.isConnected = false
        row.run()
        expect(flashcards.run).not.toHaveBeenCalled()
        expect(notify).not.toHaveBeenCalled()
    })

    it('do nothing but say so when the line changed while the menu was open', () => {
        const flashcards = registration()
        const doc = '- Why? [[Flashcard]]'
        const { view, edit, notify } = editor(doc, [flashcards])
        const [row] = linkMenuActions(view, doc.length, 'Flashcard')
        edit.dispatch({ changes: { from: 0, insert: '- Earlier\n' } })
        row.run()
        expect(flashcards.run).not.toHaveBeenCalled()
        expect(notify).toHaveBeenCalledExactlyOnceWith(MENU_LINE_CHANGED_NOTICE, 'info')
    })
})

describe('what makes an editor ask its registrations again', () => {
    const pages = new Set(['flashcard'])
    const update = (...keys: string[]) => ({ full: false, changedConceptKeys: new Set(keys) })

    it('is a full index update, whatever it names', () => {
        expect(indexUpdateAsksAgain({ full: true, changedConceptKeys: new Set() }, pages, pages, new Set(), pageOf)).toBe(true)
    })

    it('is an alias added to a registered page, which the index names by the alias and never the page', () => {
        // `Card` has just become an alias of the Flashcard page.
        expect(indexUpdateAsksAgain(update('card'), pages, pages, new Set(), pageOf)).toBe(true)
    })

    it('is an alias taken away from a link that has buttons', () => {
        // `Quiz` was an alias and is a concept of its own now, so its page is no longer registered.
        expect(indexUpdateAsksAgain(update('quiz'), pages, pages, new Set(['quiz']), pageOf)).toBe(true)
    })

    it('is the registered page itself, and a registered concept that now opens another page', () => {
        expect(indexUpdateAsksAgain(update('flashcard'), pages, pages, new Set(), pageOf)).toBe(true)
        expect(indexUpdateAsksAgain(update('shed'), pages, new Set(['deck']), new Set(), pageOf)).toBe(true)
    })

    it('is not an update to a concept no button is drawn for', () => {
        expect(indexUpdateAsksAgain(update('kitchen', 'shed'), pages, pages, new Set(['flashcard']), pageOf)).toBe(false)
    })
})

describe('following what changes the buttons', () => {
    /** One editor's follower, over a registry and an index a test drives. */
    function following(registrations: ClientLinkActions[] = []) {
        const registry = createContributionRegistry()
        const stops = registrations.map((one, i) => registerLinkActions(registry, `garden.link-actions-${i}`, one))
        let index: ((update: { full: boolean; changedConceptKeys: ReadonlySet<string> }) => void) | null = null
        const indexStopped = vi.fn()
        const redraw = vi.fn()
        const drawn = new Set<string>()
        const stop = followLinkActions(
            {
                registry: () => registry,
                pageOf,
                notify: () => {},
                onIndexUpdated: (listener) => {
                    index = listener
                    return indexStopped
                },
            },
            { drawn: () => drawn, redraw },
        )
        return { registry, stops, redraw, drawn, stop, indexStopped, index: (...keys: string[]) => index?.({ full: false, changedConceptKeys: new Set(keys) }) }
    }

    /** A registration a test can make say its answers changed, counting who listens. */
    function speaking(concept = 'Flashcard') {
        const listeners = new Set<() => void>()
        const one = registration(concept, {
            subscribe: (listener) => {
                listeners.add(listener)
                return () => listeners.delete(listener)
            },
        })
        return Object.assign(one, { listeners, changed: () => listeners.forEach((listener) => listener()) })
    }

    const settled = () => new Promise<void>((resolve) => queueMicrotask(resolve))

    it('redraws once for every change asked for within one task', async () => {
        const flashcards = speaking()
        const { redraw, index } = following([flashcards])
        flashcards.changed()
        flashcards.changed()
        index('flashcard')
        expect(redraw).not.toHaveBeenCalled()
        await settled()
        expect(redraw).toHaveBeenCalledOnce()
        flashcards.changed()
        await settled()
        expect(redraw).toHaveBeenCalledTimes(2)
    })

    it('lets the page breathe between redraws when a registration says it changed each time it is asked', async () => {
        // An extension that loads what it needs as it is asked, and says so at once: each redraw asks
        // it again. The next redraw waits for a task of its own, or the tab would never answer a key.
        const flashcards = speaking()
        const { redraw } = following([flashcards])
        redraw.mockImplementation(() => {
            if (redraw.mock.calls.length < 50) flashcards.changed()
        })
        flashcards.changed()
        // A timer set now runs after every microtask, and before a timer set by the first redraw.
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        expect(redraw).toHaveBeenCalledOnce()
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        expect(redraw.mock.calls.length).toBeGreaterThan(1)
    })

    it('hears a registration added later, and lets go of one taken back', async () => {
        const { registry, redraw } = following()
        const flashcards = speaking()
        const takeBack = registerLinkActions(registry, 'flashcards.link-actions-1', flashcards)
        await settled()
        expect(redraw).toHaveBeenCalledOnce()
        expect(flashcards.listeners.size).toBe(1)
        takeBack()
        await settled()
        expect(redraw).toHaveBeenCalledTimes(2)
        expect(flashcards.listeners.size).toBe(0)
    })

    it('hears each registration once, however often the registrations are read again', async () => {
        const flashcards = speaking()
        const { registry } = following([flashcards])
        registerLinkActions(registry, 'kitchen.link-actions-1', speaking('Kitchen'))
        await settled()
        expect(flashcards.listeners.size).toBe(1)
    })

    it('redraws for an index update that names an alias of a registered page, and not for one that names another concept', async () => {
        const { redraw, index } = following([speaking()])
        index('kitchen')
        await settled()
        expect(redraw).not.toHaveBeenCalled()
        index('card')
        await settled()
        expect(redraw).toHaveBeenCalledOnce()
    })

    it('redraws for an index update that names a link with buttons', async () => {
        const { redraw, index, drawn } = following([speaking()])
        drawn.add('quiz')
        index('quiz')
        await settled()
        expect(redraw).toHaveBeenCalledOnce()
    })

    it("follows the other registrations when one's subscribe throws", async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const broken = registration('Kitchen', {
            extensionName: 'Kitchen',
            subscribe: () => {
                throw new Error('not ready')
            },
        })
        const flashcards = speaking()
        const { redraw } = following([broken, flashcards])
        expect(error.mock.calls[0][0]).toContain('Kitchen')
        flashcards.changed()
        await settled()
        expect(redraw).toHaveBeenCalledOnce()
    })

    it('stops hearing everything when the editor goes, though one registration cannot be stopped, and redraws no more', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const stuck = registration('Kitchen', {
            subscribe: () => () => {
                throw new Error('already gone')
            },
        })
        const flashcards = speaking()
        const { stop, redraw, registry, indexStopped, index } = following([stuck, flashcards])
        // A change asked for just before the editor goes is not drawn after it.
        flashcards.changed()
        expect(() => stop()).not.toThrow()
        await settled()
        expect(flashcards.listeners.size).toBe(0)
        expect(indexStopped).toHaveBeenCalledOnce()
        registerLinkActions(registry, 'shed.link-actions-1', speaking('Shed'))
        index('flashcard')
        await settled()
        expect(redraw).not.toHaveBeenCalled()
    })
})

describe('adding a bullet under a link’s bullet', () => {
    /** The document once the change is made, with `|` where the caret goes. */
    function added(doc: string, line: number): string | null {
        const s = state(doc)
        const change = childBulletChange(s, line)
        if (!change) return null
        const next = s.update(change).state
        const caret = next.selection.main.head
        const text = next.doc.toString()
        return `${text.slice(0, caret)}|${text.slice(caret)}`
    }

    it('puts an empty first child under the bullet, after its own lines, with the caret in it', () => {
        expect(added('- What do beans climb? [[Flashcard]]\n- Next', 0)).toBe('- What do beans climb? [[Flashcard]]\n  - |\n- Next')
    })

    it('puts it at the indentation of the children the bullet has, as their first', () => {
        expect(added('- Beds\n    - Which bed? [[Flashcard]]\n        - The sunny one', 1)).toBe('- Beds\n    - Which bed? [[Flashcard]]\n        - |\n        - The sunny one')
    })

    it('counts the line in the body, as the button was told it', () => {
        expect(added('---\ntitle: Garden\n---\n- Why? [[Flashcard]]', 0)).toBe('---\ntitle: Garden\n---\n- Why? [[Flashcard]]\n  - |')
    })

    it('is an undo step of its own: undone after the answer typed straight after it, it takes only the bullet', () => {
        let s = state('- Q? [[Flashcard]]\n- Next')
        const dispatch = (tr: Transaction) => {
            s = tr.state
        }
        dispatch(s.update(childBulletChange(s, 0)!))
        // Typed at once, well inside the history's window for joining changes.
        dispatch(s.update({ changes: { from: s.selection.main.head, insert: 'Poles' }, selection: { anchor: s.selection.main.head + 5 }, userEvent: 'input.type' }))
        expect(s.doc.toString()).toBe('- Q? [[Flashcard]]\n  - Poles\n- Next')
        undo({ state: s, dispatch })
        expect(s.doc.toString()).toBe('- Q? [[Flashcard]]\n  - \n- Next')
        undo({ state: s, dispatch })
        expect(s.doc.toString()).toBe('- Q? [[Flashcard]]\n- Next')
    })

    it('adds nothing where the new bullet would not be the bullet’s own child: text of the bullet short of its content column', () => {
        // The text under the Question is indented one space, so a bullet two spaces in would be a
        // child of nothing: the outline reads the line above it as the end of the Question's branch.
        expect(added('- Q? [[Flashcard]]\n more words\n- Next', 0)).toBeNull()
        expect(added('- Beds\n  - Q? [[Flashcard]]\n   more words', 1)).toBeNull()
    })

    it('indents a tab-indented bullet’s answer as its children are, and with a tab where it has none', () => {
        expect(added('\t- Q? [[Flashcard]]\n\t\t- Poles', 0)).toBe('\t- Q? [[Flashcard]]\n\t\t- |\n\t\t- Poles')
        expect(added('- Beds\n\t- Q? [[Flashcard]]\n- Next', 1)).toBe('- Beds\n\t- Q? [[Flashcard]]\n\t\t- |\n- Next')
        // A bullet at the margin in a document whose other bullets are indented with tabs.
        expect(added('- Q? [[Flashcard]]\n- Beds\n\t- north', 0)).toBe('- Q? [[Flashcard]]\n\t- |\n- Beds\n\t- north')
    })

    it('adds nothing under a paragraph, a line that is not there, or a locked Protected Document', () => {
        expect(added('Why do beans climb? [[Flashcard]]', 0)).toBeNull()
        expect(added('- Why? [[Flashcard]]', 4)).toBeNull()
        const locked = EditorState.create({ doc: '- Why? [[Flashcard]]', extensions: [editorAnalysis(), isProtectedDocumentFacet.of(() => true)] })
        expect(childBulletChange(locked, 0)).toBeNull()
    })

    it('adds nothing in an editor that takes no edit', () => {
        expect(childBulletChange(state('- Why? [[Flashcard]]', { readOnly: true }), 0)).toBeNull()
    })

    it('says why nothing can go in', () => {
        const refused = (s: EditorState, line: number) => {
            const plan = planChildBullet(s, line)
            return 'refused' in plan ? plan.refused : null
        }
        expect(refused(state('- Why? [[Flashcard]]', { readOnly: true }), 0)).toBe('read-only')
        expect(refused(state('- Why? [[Flashcard]]'), 4)).toBe('no-line')
        expect(refused(state('Why do beans climb? [[Flashcard]]'), 0)).toBe('not-a-bullet')
        // Where the bullet would rearrange the outline, or be no child of the bullet pressed on.
        expect(refused(state('- Q? [[Flashcard]]\n more words\n- Next'), 0)).toBe('outline')
        // A bullet line inside a fenced block is code: a line put in under it would be code too.
        expect(refused(state('```\n- Q? [[Flashcard]]\n```'), 1)).toBe('outline')
        expect(refused(state('- Why? [[Flashcard]]'), 0)).toBeNull()
    })
})

describe('an action offered only in the menu', () => {
    /** Answers Edit as a row of the menu alone, then Review as a button. */
    const withEdit = () => {
        const edit = vi.fn()
        const review = vi.fn()
        return {
            edit,
            review,
            registration: registration('Flashcard', {
                actions: () => [
                    { id: 'flashcards.edit', icon: 'rename', label: 'Edit Flashcard', run: edit, menuOnly: true },
                    { id: 'flashcards.review', icon: 'flashcards', label: 'Review this Flashcard', run: review },
                ],
            }),
        }
    }

    it('draws no button after the link, and is a row of its menu with the buttons', () => {
        const { registration: flashcards } = withEdit()
        const doc = '- Why? [[Flashcard]]'
        const drawn = buildLinkActionDecorations(state(doc), [flashcards], pageOf, [{ from: 0, to: doc.length }])
        const widgets: LinkActionsWidget[] = []
        drawn.decorations.between(0, doc.length, (_from, _to, value) => void widgets.push(value.spec.widget as LinkActionsWidget))
        expect(widgets.map((widget) => widget.actions.map((action) => action.id))).toEqual([['flashcards.review']])
        const { view } = editor(doc, [flashcards])
        expect(linkMenuActions(view, doc.length, 'Flashcard').map((row) => row.label)).toEqual(['Edit Flashcard', 'Review this Flashcard'])
    })

    it('leaves the line with no row of buttons when it is all the link has', () => {
        const flashcards = registration('Flashcard', { actions: () => [{ id: 'flashcards.edit', icon: 'rename', label: 'Edit Flashcard', run: () => {}, menuOnly: true }] })
        const doc = '- Why? [[Flashcard]]'
        expect(buildLinkActionDecorations(state(doc), [flashcards], pageOf, [{ from: 0, to: doc.length }]).decorations.size).toBe(0)
    })

    it('is never what a press on a drawn button runs: the first button drawn is the first that is not menu-only', () => {
        const { registration: flashcards, edit, review } = withEdit()
        const { view, wrap } = editor('- Why? [[Flashcard]]', [flashcards])
        expect(pressLinkAction(view, wrap, 'flashcards.review', 0)).toBe(true)
        expect(review).toHaveBeenCalledOnce()
        expect(edit).not.toHaveBeenCalled()
    })

    it('runs from its row of the menu', () => {
        const { registration: flashcards, edit } = withEdit()
        const doc = '- Why? [[Flashcard]]'
        const { view } = editor(doc, [flashcards])
        linkMenuActions(view, doc.length, 'Flashcard')[0].run()
        expect(edit.mock.calls[0][0]).toMatchObject({ line: 0, text: doc })
    })
})

// A registration whose buttons are about the whole line the link is on (`forLine`), as Flashcards'
// are about the Flashcard its marker makes: a right-click on the line's words, or on another link in
// it, offers them as rows of its menu too, as a task's rows are offered anywhere on its line.
describe("a link's buttons offered anywhere on its line", () => {
    const forLine = (overrides: Partial<ClientLinkActions> = {}) => registration('Flashcard', { forLine: true, ...overrides })

    it("are rows of the line's menu, from every link of the line whose registration is for the line", () => {
        const doc = '- Kitchen\n- Why do [[Garden]] beans climb? [[Flashcard]]'
        const { view } = editor(doc, [forLine(), registration('Garden')])
        expect(lineMenuActions(view, 2).map(({ id, label }) => ({ id, label }))).toEqual([{ id: 'flashcards.review', label: 'Review this Flashcard' }])
        expect(lineMenuActions(view, 1)).toEqual([])
    })

    it("are none from a registration that is about the link alone, or in an editor that draws no buttons", () => {
        const doc = '- Why? [[Flashcard]]'
        expect(lineMenuActions(editor(doc, [registration()]).view, 1)).toEqual([])
        expect(lineMenuActions({ state: state(doc) } as unknown as EditorView, 1)).toEqual([])
    })

    it('leave out the link whose own menu they are added to, whose buttons are its rows already', () => {
        const doc = '- Why? [[Flashcard]]'
        const { view } = editor(doc, [forLine()])
        expect(lineMenuActions(view, 1, doc.length)).toEqual([])
    })

    it('run what the button runs, told where its link is, and add the bullet under the line', () => {
        const flashcards = forLine()
        flashcards.run.mockImplementation((_target, edit: { addChildBullet(): boolean }) => edit.addChildBullet())
        const doc = '- Why do beans climb? [[Flashcard]]\n- Next'
        const { view, edit } = editor(doc, [flashcards])
        lineMenuActions(view, 1)[0].run()
        expect(flashcards.run.mock.calls[0][0]).toMatchObject({ document: 'Garden', line: 0, concept: 'Flashcard', text: '- Why do beans climb? [[Flashcard]]' })
        expect(edit.state.doc.toString()).toBe('- Why do beans climb? [[Flashcard]]\n  - \n- Next')
    })

    it('do nothing but say so when the line changed while the menu was open', () => {
        const flashcards = forLine()
        const doc = '- Why? [[Flashcard]]'
        const { view, edit, notify } = editor(doc, [flashcards])
        const [row] = lineMenuActions(view, 1)
        edit.dispatch({ changes: { from: 0, insert: '- Earlier\n' } })
        row.run()
        expect(flashcards.run).not.toHaveBeenCalled()
        expect(notify).toHaveBeenCalledExactlyOnceWith(MENU_LINE_CHANGED_NOTICE, 'info')
    })

    it('include an action offered only in the menu', () => {
        const doc = '- Why? [[Flashcard]]'
        const flashcards = forLine({ actions: () => [{ id: 'flashcards.edit', icon: 'rename', label: 'Edit Flashcard', run: () => {}, menuOnly: true }] })
        expect(lineMenuActions(editor(doc, [flashcards]).view, 1).map((row) => row.label)).toEqual(['Edit Flashcard'])
    })
})
