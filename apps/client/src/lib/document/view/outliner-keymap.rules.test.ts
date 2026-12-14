/**
 * The keyboard rule tables from Editor Content Rules.md, executable.
 *
 * Each row is one rule: the fixture before the key, the key, the fixture after, and the precedent
 * the behaviour is modelled on. The doc and this file share the fixture notation
 * (`testing/editor-state-fixture.ts`), so a rule that exists in one and not the other is a visible
 * gap, and a behaviour change edits both. Rows run in Node against a real `EditorState`; the
 * browser specs under `tests-client/outliner*` and `fenced-code*` keep the geometry and the
 * real-keyboard paths.
 *
 * Reading a row: `- a|` is a caret after "a"; `«…»` is a selection.
 *
 * Presentation rows (the `shows` tables) have no key: the fixture and what the formatting pass
 * displays for it, the caret deciding which lines reveal their source, as in the editor.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cursorGroupLeft, cursorGroupRight, cursorSyntaxLeft, cursorSyntaxRight, defaultKeymap, selectSyntaxLeft, selectSyntaxRight, toggleComment, undoDepth } from '@codemirror/commands'
import { EditorSelection, EditorState, type Extension, type StateCommand, Transaction, type TransactionSpec } from '@codemirror/state'
import { EditorView, type KeyBinding, keymap, showTooltip, type WidgetType } from '@codemirror/view'

import { createCommandRegistry, createContributionRegistry, editorLineOf, registerCommandMenuItem, setActiveCommandRegistry, setActiveContributionRegistry } from '#lib/surface/index.js'

import { hiddenSyntax, type HiddenSyntaxSpec, hiddenSyntaxPieces } from './augmentations/base-renderer'
import { caretKeptOff, editAsTextSpec, followFenceRegistrations, interactiveFenceAugmentation, widgetEditsChanges } from './augmentations/interactive-fence'
import { addInlinePanel, inlinePanelsField, inlinePanelWidgets, panelCaretBlocks, panelCloseReason, planPanelInsert, removeInlinePanel } from './augmentations/inline-panels'
import { isProtectedDocumentFacet } from './augmentations/protected-document'
import { isColumnCommand } from './code-carets'
import { endOfDocument, type EndKind, startAfterCaret, startAtEnd, takeBackIfLeft } from './end-of-document'
import { type InteractiveFence, registerInteractiveFence } from './augmentations/interactive-fence-contract'
import { APP_BAR_HEIGHT, createAppFence } from './app/app-fence'
import { createAppRunMemory } from './app/app-run-memory'
import { keepCaretAfterPaste, PasteMoment } from './augmentations/paste-caret-guard'
import { pasteAsFence } from './augmentations/paste-to-fence'
import { markdownWithCodeHighlight } from './augmentations/code-highlight'
import { inlineHtmlSpec } from './augmentations/inline-html'
import { markdownFormatSpec, RULE_LINE_CLASS } from './augmentations/markdown-format'
import { assetExtension } from '../asset-affordances'
import { assetLinkSpec } from './augmentations/asset-link'
import { childBulletChange, placeLinkActions } from './augmentations/link-actions'
import { linkClickCaret, markdownLinkSpec } from './augmentations/markdown-link'
import { imageClickCaret, imageClickSpec, imageEmbedAugmentation, imageLineGesture, imageMenuTargetAtCaret, imagePressSpec, parkedKeySpec } from './augmentations/image-embed'
import { imageTapSpec, parkedImageLine, selectedImageLine } from './augmentations/image-select'
import { endRotationSpec, pictureRotation, rotatingImageLine, startRotationSpec, turnRotationSpec } from './augmentations/image-rotate'
import { mediaEmbedAugmentation, mediaLineOfPlayer, mediaWidgetPos } from './augmentations/media-embed'
import { displayWidthChange } from './augmentations/resize-handle'
import { markdownTableAugmentation } from './augmentations/markdown-table'
import { guideThreadsFor } from './augmentations/outline-guides'
import { blockRange } from './block-actions'
import { bulletFoldRange, foldedBulletLines, foldOfBullet, hasFoldedDescendant, outlineFolds, toggleBulletFoldSpec, unfoldBranchSpec } from './augmentations/outline-folds'
import { outlineBaseIn } from './augmentations/outline-base'
import { chevronLine } from './augmentations/fold-controls'
import { type BranchSlot } from '../branch-move'
import { moveBlocksTransaction } from './block-drag-move'
import { commandMenuShown, slashCompletion } from './augmentations/slash-complete'
import { refreshOpenPopovers } from './augmentations/popover-menu'
import { learnedFreeTags, taskTagCompletion } from './augmentations/task-tag-complete'
import { wikilinkCompletion } from './augmentations/wikilink-complete'
import { refreshWikilinks, wikilinkAugmentation } from './augmentations/wikilink'
import { displayNameForRef } from '../../storage/fs/asset-store'
import { collaborative, EXTERNAL, isEdit } from './cm-document'
import { editorDefaultKeymap, withoutBackForwardKeys } from './editor-default-keymap'
import { editorDocument } from './editor-document'
import { bookmarkMarks, bookmarkedLines, syncBookmarkMarks } from './augmentations/bookmark-marks'
import { captureAnchor } from '../bookmarks/anchor'
import { outdentBranch, outlinerBindings, toggleBullet } from './outliner-keymap'
import { PLAIN_PASTE_USER_EVENT } from './paste-clamp'
import { analysisFor } from './analysis/editor-analysis'
import { bulletToggleable, taskToggleable } from './task-toggleable'
import { checkboxClick } from './augmentations/task-checkbox'
import { taskChangeSpec } from './task-change'
import { anchorLine, lineAnchor } from './line-anchor'
import { type ShownRangeEdge } from './edit-refused'
import { shownRange, shownRangeIn, showsPart } from './shown-range'
import { readOnlyFile } from './read-only-file'
import { editorWaits, endTextWait, textArriving } from './text-arriving'
import { caretPlaced, followKeyboard, requestReveal, revealCellFocus, revealedLines, revealFocus, revealOnlyWhileFocused, revealPlacedCaretOnly } from './augmentations/reveal-policy'
import { findHighlight, selectMatch, showFindMatches } from './augmentations/find-highlight'
import { deleteTableAtCaret } from './table-edit'
import { activeCell, cellBlock, editTableAsText, fromCell } from './table-cell'
import { scanInlineMath } from './augmentations/math-inline-core'
import {
    allCellsSelected,
    arrowIntoTable,
    cellAbove,
    cellAfter,
    cellBefore,
    cellBelow,
    cellBelowOrNewRow,
    clearSelectedCells,
    collapseCells,
    extendCells,
    selectCellsTo,
    leaveTable,
    nextCell,
    pasteCellsAtCaret,
    previousCell,
    selectAllCells,
} from './table-cell-keys'
import { collapsedExtensionFences, fenceIdAt, interactiveFences } from './augmentations/interactive-fence-state'
import { mapSizeEdits } from '../map-text'
import { type TaskPart, taskPartRange } from './task-part-range'
import { blockViewRange } from './block-view-range'
import { blockPartNames, blockPartRange } from './block-part-range'
import { oneBlock } from './one-block'
import { lineIndent } from '../outliner'
import { typedBeforeId, writtenIdAugmentation } from './augmentations/written-id'
import { collectRefusals, editorFixture, type FixtureOptions, type HeadlessEditor, press } from './testing/editor-state-fixture'
import { nodeEditor, pressNodeKey } from './testing/node-editor-fixture'
import { FIND_REPLACE_EVENT, FIND_SELECT_EVENT } from '../find/find-edit'
import { wikilinkButtonSpec } from './wrap-selection'
import { insertTemplate } from './template-insert'
import { renderTemplate } from '../templates/template-variables'
import { setActiveGraphSettings } from '../active-graph-settings'

interface Rule {
    rule: string
    /** Which editor the behaviour is borrowed from, so a reviewer has a reference to check against. */
    precedent: 'Logseq' | 'Obsidian' | 'VS Code' | 'CommonMark' | 'EtherPK' | 'AS Notes' | 'Pandoc'
    before: string
    key: string
    after: string
}

function table(name: string, rows: Rule[], options: FixtureOptions = {}) {
    describe(name, () => {
        for (const row of rows) {
            it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
                expect(press(row.before, row.key, options)).toBe(row.after)
            })
        }
    })
}

// The position is a state rule; wrapping and pane bounds need the browser regression in
// tests-client/wikilink-complete.test.ts (Editor Content Rules → Completion popovers).
describe('completion popovers (EtherPK)', () => {
    for (const row of [
        { rule: 'an open query anchors at the caret, including after typing', before: '- [[A long concept name|' },
        { rule: 'entering an existing link anchors at the caret', before: '- [[A long |concept name]]' },
    ]) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, {
                extensions: [wikilinkCompletion({ concepts: () => [] })],
            })
            expect(editor.state.facet(showTooltip).filter(Boolean).map((tooltip) => tooltip!.pos))
                .toEqual([editor.head()])
            editor.dispatch(editor.state.update(editor.state.replaceSelection('more ')))
            expect(editor.state.facet(showTooltip).filter(Boolean).map((tooltip) => tooltip!.pos))
                .toEqual([editor.head()])
        })
    }
})

// Which names wikilink completion offers (Editor Content Rules → Completion popovers): every typed
// word in any order, or the starts of a name's words, never letters scattered inside one word.
describe('completion offers names by their words and the starts of their words (EtherPK)', () => {
    const concepts = [
        { display: 'Quantum Mechanics', key: 'quantum mechanics', kind: 'page' as const },
        { display: 'Physics', key: 'physics', kind: 'page' as const },
    ]
    /** Type `typed` at the caret, then take the popover's top row with its own Enter. */
    function acceptTop(before: string, typed: string): string {
        const editor = editorFixture(before, { extensions: [wikilinkCompletion({ concepts: () => concepts })] })
        for (const key of typed) editor.type(key)
        const view = {
            get state() {
                return editor.state
            },
            dispatch: (spec: TransactionSpec) => editor.dispatch(editor.state.update(spec)),
        }
        const bindings = editor.state.facet(keymap).flat().filter((binding) => binding.key === 'Enter')
        expect(bindings.some((binding) => binding.run?.(view as never) ?? false)).toBe(true)
        return editor.fixture()
    }

    for (const row of [
        { rule: 'typed words find a name that holds them in another order', typed: '[[mechanics quantum', after: '- see [[Quantum Mechanics]]|' },
        { rule: 'the starts of a name_s words find it', typed: '[[qm', after: '- see [[Quantum Mechanics]]|' },
        { rule: 'letters scattered inside one word find nothing, so the typed name is new', typed: '[[pys', after: '- see [[pys]]|' },
    ]) {
        it(`Enter: ${row.rule}`, () => {
            expect(acceptTop('- see |', row.typed)).toBe(row.after)
        })
    }
})

// Find and Replace (ADR 0153) puts the selection on a match and replaces text, and neither is the
// user typing in a link: a popover either opened would sit over the text while focus is in the find
// box (Editor Content Rules → Find and Replace).
describe('find and replace open no popover (VS Code)', () => {
    const concepts = [{ display: 'Garden', key: 'garden', kind: 'page' as const }]
    const editor = () => editorFixture('- [[Garden]] notes|', { extensions: [wikilinkCompletion({ concepts: () => concepts })] })
    const tooltips = (e: ReturnType<typeof editor>) => e.state.facet(showTooltip).filter(Boolean)

    it('a selection the user makes on a link name offers completion, as it does today', () => {
        const e = editor()
        e.dispatch(e.state.update({ selection: { anchor: 4, head: 10 }, userEvent: 'select' }))
        expect(tooltips(e)).toHaveLength(1)
    })

    it('a match find selects inside a link opens no completion', () => {
        const e = editor()
        e.dispatch(e.state.update({ selection: { anchor: 4, head: 10 }, userEvent: FIND_SELECT_EVENT }))
        expect(tooltips(e)).toEqual([])
    })

    it('a replace inside a link opens no completion', () => {
        const e = editor()
        e.dispatch(e.state.update({ selection: { anchor: 10 } }))
        e.dispatch(e.state.update({ changes: { from: 4, to: 10, insert: 'Yard' }, selection: { anchor: 8 }, userEvent: FIND_REPLACE_EVENT }))
        expect(tooltips(e)).toEqual([])
    })
})

// Accepting a completion closes the link being completed and no other (Editor Content Rules →
// Completion popovers). Text alone cannot say whose a `]]` is in `[[A [[B|]]`: a link typed into A,
// or an existing B inside an A not yet closed. What decides is whether a `[` was typed inside a
// link whose `]]` it is.
describe('accepting a completion inside another link (EtherPK)', () => {
    const concepts = [
        { display: 'Quantum', key: 'quantum', kind: 'page' as const },
        { display: 'Physics', key: 'physics', kind: 'page' as const },
    ]
    /** Type `typed` a key at a time at the fixture's caret, then press the popover's Enter. */
    function accept(before: string, typed = ''): string {
        const editor = editorFixture(before, { extensions: [wikilinkCompletion({ concepts: () => concepts })] })
        for (const key of typed) editor.type(key)
        // The popover dispatches a spec, as a view takes one, and reads the state back after it.
        const view = {
            get state() {
                return editor.state
            },
            dispatch: (spec: TransactionSpec) => editor.dispatch(editor.state.update(spec)),
        }
        // The popover's own Enter, which sits above the outliner's in the keymap.
        const bindings = editor.state.facet(keymap).flat().filter((binding) => binding.key === 'Enter')
        expect(bindings.some((binding) => binding.run?.(view as never) ?? false)).toBe(true)
        return editor.fixture()
    }

    for (const row of [
        { rule: 'a link typed inside another leaves the outer link its ]]', before: '- [[Physics |]] now', typed: '[[Quan', after: '- [[Physics [[Quantum]]|]] now' },
        { rule: '…typed in the middle of its text too', before: '- [[Physics | theory]] now', typed: '[[Quan', after: '- [[Physics [[Quantum]]| theory]] now' },
        { rule: 'an existing inner link is completed over its own ]]', before: '- [[Physics [[Qu|an]]]] now', after: '- [[Physics [[Quantum]]|]] now' },
        { rule: '…and so is one inside an outer link not yet closed', before: '- [[[[Phy|sics]] Quantum', after: '- [[[[Physics]]| Quantum' },
        { rule: 'a stray [[ earlier on the line takes no ]] from the link after it', before: '- a [[ b, see [[Phy|sics]] now', after: '- a [[ b, see [[Physics]]| now' },
        { rule: 'nor does a [[ in inline code', before: '- tap the `[[` button ([[Phy|sics]]).', after: '- tap the `[[` button ([[Physics]]|).' },
        { rule: 'a link on its own is completed over its ]]', before: '- see [[Qu|an]] now', after: '- see [[Quantum]]| now' },
        { rule: 'an unclosed link is closed', before: '- see [[Quan| now', after: '- see [[Quantum]]| now' },
    ]) {
        it(`Enter: ${row.rule}`, () => {
            expect(accept(row.before, row.typed)).toBe(row.after)
        })
    }
})

/**
 * Press `key` with the caret as `before` puts it, recording each way a link opens: `opened` in
 * place (Alt+Enter), `openedRight` in the Pane to the right (Mod+Alt+Enter) and `openedBelow` in
 * the Pane below (Mod+Alt+Shift+Enter). `toTheRight: false` leaves the last two callbacks out, as a
 * host with no Layout does.
 */
function pressOnLink(key: string, before: string, options: { typeFirst?: string; toTheRight?: boolean } = {}) {
    const opened: string[] = []
    const openedRight: string[] = []
    const openedBelow: string[] = []
    const editor = editorFixture(before, {
        extensions: [
            wikilinkAugmentation({
                onOpen: (concept) => opened.push(concept),
                ...(options.toTheRight === false
                    ? {}
                    : { onOpenToTheRight: (concept: string) => openedRight.push(concept), onOpenBelow: (concept: string) => openedBelow.push(concept) }),
            }),
        ],
    })
    // Typing first takes the analysis down its incremental path, as live editing does.
    if (options.typeFirst) editor.type(options.typeFirst)
    const bindings = editor.state.facet(keymap).flat().filter((binding) => binding.key === key)
    const handled = bindings.some((binding) => binding.run?.(editor as never) ?? false)
    return { opened, openedRight, openedBelow, handled, after: editor.fixture() }
}

// Following a link is a read: the key never edits, and outside a link it is not handled, so the
// keys under it keep their meaning (Editor Content Rules → Following a link).
describe('Alt+Enter follows the link at the caret (Obsidian)', () => {
    const follow = (before: string, typeFirst?: string) => pressOnLink('Alt-Enter', before, { typeFirst })

    for (const row of [
        { rule: 'inside the link text', before: '- see [[Phys|ics]] now', opens: ['Physics'] },
        { rule: 'on its brackets', before: '- see [|[Physics]] now', opens: ['Physics'] },
        { rule: 'just before its opening brackets', before: '- see |[[Physics]] now', opens: ['Physics'] },
        { rule: 'just after its closing brackets', before: '- see [[Physics]]| now', opens: ['Physics'] },
        { rule: 'the innermost of nested links', before: '- [[Types of [[Pl|ant]]]]', opens: ['Plant'] },
        { rule: 'the outer link, outside the inner one', before: '- [[Ty|pes of [[Plant]]]]', opens: ['Types of [[Plant]]'] },
        { rule: 'nothing outside a link', before: '- se|e [[Physics]] now', opens: [] },
        { rule: 'nothing for a link inside code', before: '- `[[Phys|ics]]`', opens: [] },
        { rule: 'nothing with a selection', before: '- see [[«Phys»ics]] now', opens: [] },
        { rule: 'the link it touches from the left, between two touching links', before: '- [[A]]|[[B]]', opens: ['B'] },
    ]) {
        it(row.rule, () => {
            const result = follow(row.before)
            expect(result.opened).toEqual(row.opens)
            expect(result.openedRight).toEqual([])
            expect(result.handled).toBe(row.opens.length > 0)
            expect(result.after).toBe(row.before)
        })
    }

    it('nothing for a link in the frontmatter block, after typing on its line', () => {
        const result = follow('---\nrelated: "[[Phys|ics]]"\n---\n- body', 'x')
        expect(result.opened).toEqual([])
        expect(result.handled).toBe(false)
    })
})

// The same link, opened in the Pane to the right (ADR 0155): Obsidian's "Open link under cursor to
// the right", on its chord. The key finds the link by Alt+Enter's rule and is a read in the same way
// (Editor Content Rules → Following a link).
describe('Mod+Alt+Enter opens the link at the caret in the Pane to the right (Obsidian)', () => {
    const follow = (before: string) => pressOnLink('Mod-Alt-Enter', before)

    for (const row of [
        { rule: 'inside the link text', before: '- see [[Gar|den]] now', opens: ['Garden'] },
        { rule: 'just after its closing brackets', before: '- see [[Garden]]| now', opens: ['Garden'] },
        { rule: 'the innermost of nested links', before: '- [[Beds of [[Ro|ses]]]]', opens: ['Roses'] },
        { rule: 'nothing outside a link', before: '- se|e [[Garden]] now', opens: [] },
        { rule: 'nothing for a link inside code', before: '- `[[Gar|den]]`', opens: [] },
        { rule: 'nothing with a selection', before: '- see [[«Gar»den]] now', opens: [] },
    ]) {
        it(row.rule, () => {
            const result = follow(row.before)
            expect(result.openedRight).toEqual(row.opens)
            expect(result.opened).toEqual([])
            expect(result.handled).toBe(row.opens.length > 0)
            expect(result.after).toBe(row.before)
        })
    }

    it('nothing where the host cannot open beside the editor', () => {
        const result = pressOnLink('Mod-Alt-Enter', '- see [[Gar|den]] now', { toTheRight: false })
        expect(result.handled).toBe(false)
        expect(result.opened).toEqual([])
    })
})

// The same link, opened in the Pane below (ADR 0155, amended 2026-11-04): EtherPK's own chord,
// Mod+Alt+Enter with Shift added. Obsidian has no command to open a link below. The key finds the
// link by Alt+Enter's rule and is a read in the same way (Editor Content Rules → Following a link).
describe('Mod+Alt+Shift+Enter opens the link at the caret in the Pane below (EtherPK)', () => {
    const follow = (before: string) => pressOnLink('Mod-Alt-Shift-Enter', before)

    for (const row of [
        { rule: 'inside the link text', before: '- see [[Gar|den]] now', opens: ['Garden'] },
        { rule: 'just after its closing brackets', before: '- see [[Garden]]| now', opens: ['Garden'] },
        { rule: 'the innermost of nested links', before: '- [[Beds of [[Ro|ses]]]]', opens: ['Roses'] },
        { rule: 'nothing outside a link', before: '- se|e [[Garden]] now', opens: [] },
        { rule: 'nothing for a link inside code', before: '- `[[Gar|den]]`', opens: [] },
        { rule: 'nothing with a selection', before: '- see [[«Gar»den]] now', opens: [] },
    ]) {
        it(row.rule, () => {
            const result = follow(row.before)
            expect(result.openedBelow).toEqual(row.opens)
            expect(result.openedRight).toEqual([])
            expect(result.opened).toEqual([])
            expect(result.handled).toBe(row.opens.length > 0)
            expect(result.after).toBe(row.before)
        })
    }

    it('nothing where the host cannot open beside the editor', () => {
        const result = pressOnLink('Mod-Alt-Shift-Enter', '- see [[Gar|den]] now', { toTheRight: false })
        expect(result.handled).toBe(false)
        expect(result.opened).toEqual([])
    })
})

describe('completion over a wrapped word (EtherPK, ADR 0077)', () => {
    const physics = { display: 'Physics', key: 'physics', kind: 'page' as const }
    const tooltips = (editor: ReturnType<typeof editorFixture>) =>
        editor.state.facet(showTooltip).filter(Boolean).map((tooltip) => tooltip!.pos)

    it('opens on the word a second [ has just enclosed, with the word as the query', () => {
        const editor = editorFixture('- read [«Physics»] today', { extensions: [wikilinkCompletion({ concepts: () => [physics] })] })
        editor.type('[')
        expect(editor.fixture()).toBe('- read [[«Physics»]] today')
        expect(tooltips(editor)).toEqual([editor.head()])
    })

    it('opens on the word the Command Bar [[ button has just enclosed, and closes when ]] finishes the link', () => {
        const editor = editorFixture('- read «Physics» today', { extensions: [wikilinkCompletion({ concepts: () => [physics] })] })
        editor.dispatch(editor.state.update(wikilinkButtonSpec(editor.state, '[[')))
        expect(editor.fixture()).toBe('- read [[«Physics»]] today')
        expect(tooltips(editor)).toEqual([editor.head()])
        editor.dispatch(editor.state.update(wikilinkButtonSpec(editor.state, ']]')))
        expect(editor.fixture()).toBe('- read [[Physics]]| today')
        expect(tooltips(editor)).toEqual([])
    })

    it('stays closed for a selection that reaches past the [[', () => {
        const editor = editorFixture('- read «[[Physics»]] today', { extensions: [wikilinkCompletion({ concepts: () => [physics] })] })
        expect(tooltips(editor)).toEqual([])
    })

    it('stays closed for a selection made right to left', () => {
        const editor = editorFixture('- read [[Physics|]] today', { extensions: [wikilinkCompletion({ concepts: () => [physics] })] })
        editor.select(16, 9)
        expect(tooltips(editor)).toEqual([])
    })
})

// ── Editor Content Rules → Standard prose ────────────────────────────────────────────────────

// A table off the caret renders its cells as the editor renders a line off the caret: a link is a
// link, marks are styled, syntax is hidden (Editor Content Rules → Standard prose). Rendered with
// just enough DOM for the widget to build into; the browser suite keeps the click and the layout.
describe('a table cell renders its inline markdown (Obsidian)', () => {
    class FakeElement {
        className = ''
        style: Record<string, string> = {}
        attrs = new Map<string, string>()
        children: Array<FakeElement | { text: string }> = []
        constructor(readonly tag: string) {}
        set textContent(text: string) {
            this.children = [{ text }]
        }
        setAttribute(name: string, value: string) {
            this.attrs.set(name, value)
        }
        appendChild<T extends FakeElement | { text: string }>(child: T): T {
            this.children.push(child)
            return child
        }
    }
    const textOf = (node: FakeElement | { text: string }): string =>
        'text' in node ? node.text : node.children.map(textOf).join('')
    const all = (node: FakeElement): FakeElement[] =>
        [node, ...node.children.flatMap((child) => (child instanceof FakeElement ? all(child) : []))]
    const classes = (node: FakeElement) => all(node).map((el) => el.className).filter(Boolean)

    afterEach(() => vi.unstubAllGlobals())

    /** The table widget over the fixture, the caret being off it. */
    function tableWidget(editor: ReturnType<typeof editorFixture>): WidgetType {
        const widgets: WidgetType[] = []
        for (const set of editor.state.facet(EditorView.decorations)) {
            if (typeof set === 'function') continue
            for (const cursor = set.iter(); cursor.value; cursor.next()) {
                const widget = cursor.value.spec.widget as WidgetType | undefined
                if (widget) widgets.push(widget)
            }
        }
        return widgets[0]
    }

    function render(doc: string, options: Parameters<typeof markdownTableAugmentation>[0] = {}) {
        vi.stubGlobal('document', {
            createElement: (tag: string) => new FakeElement(tag),
            createTextNode: (text: string) => ({ text }),
        })
        const editor = editorFixture(doc, { caret: '¦', extensions: [markdownTableAugmentation(options)] })
        /** The rows of cells, header first, as the grid draws them. */
        const rows = (widget = tableWidget(editor)) => {
            const table = widget.toDOM(null as never) as unknown as FakeElement
            return all(table).filter((el) => el.tag === 'tr').map((tr) => tr.children as FakeElement[])
        }
        return { editor, rows }
    }

    const TABLE = [
        '| **Plant** | Kind | Link |',
        '| --- | --- | --- |',
        '| [[Fern]] | **leafy** and `green` | [docs](https://example.com/ferns) |',
        '| ![](../assets/pic.11111111-1111-4111-8111-111111111111.png) | $x^2$ | plain |',
        '',
        'after¦',
    ].join('\n')

    it('a wikilink in a cell is a link to its page', () => {
        const [, [fern]] = render(TABLE).rows()
        const link = all(fern).find((el) => el.className.split(' ').includes('cm-wikilink'))
        expect(link?.attrs.get('data-concept')).toBe('Fern')
        expect(textOf(link!)).toBe('[[Fern]]')
    })

    it('marks style their text and hide their syntax, in a header cell too', () => {
        const [[plant], [, kind]] = render(TABLE).rows()
        expect(textOf(plant)).toBe('Plant')
        expect(classes(plant)).toEqual(['cm-md-strong'])
        expect(textOf(kind)).toBe('leafy and green')
        expect(classes(kind)).toEqual(['cm-md-strong', 'cm-md-code'])
    })

    it('a hyperlink carries the address the link handler opens', () => {
        const [, [, , docs]] = render(TABLE).rows()
        const link = all(docs).find((el) => el.className === 'cm-md-link')
        expect(link?.attrs.get('data-href')).toBe('https://example.com/ferns')
        expect(textOf(link!)).toBe('docs')
    })

    it('an image with no alt text shows its file name, and maths its source', () => {
        const [, , [image, maths]] = render(TABLE).rows()
        expect(textOf(image)).toBe(displayNameForRef('../assets/pic.11111111-1111-4111-8111-111111111111.png'))
        expect(textOf(image)).not.toBe('')
        expect(textOf(maths)).toBe('$x^2$')
    })

    it('a link to a page that does not exist is dashed until the index says it does', () => {
        const pages = new Set<string>()
        const { editor, rows } = render(TABLE, { isMissing: (concept) => !pages.has(concept) })
        const before = tableWidget(editor)
        const fernClasses = (widget: WidgetType) => classes(rows(widget)[1][0])
        // The link in the box that keeps it whole on a row, as on a line (wikilink-whole.ts).
        expect(fernClasses(before)).toEqual(['cm-wikilink-whole', 'cm-wikilink cm-wikilink--missing'])

        pages.add('Fern')
        editor.dispatch(editor.state.update({ effects: refreshWikilinks.of(null) }))

        const after = tableWidget(editor)
        expect(after.eq(before)).toBe(false)
        expect(fernClasses(after)).toEqual(['cm-wikilink-whole', 'cm-wikilink'])
    })

    // EtherPK: the star of a favourite and the padlock of a Protected Document follow a link's
    // closing brackets in a cell as on a line (Editor Content Rules → Following a link). The
    // line's rows are in `augmentations/wikilink-indicators.test.ts`.
    it('a link wears the indicators of its page after its closing brackets, drawn again when they change', () => {
        const favourites = new Set<string>()
        const { editor, rows } = render(TABLE, { indicators: (concept) => ({ favourite: favourites.has(concept), protected: concept === 'Fern' }) })
        const before = tableWidget(editor)
        // The cell holds the link's box, and the box the link and its indicators.
        const fernCell = (widget: WidgetType) => {
            const [box, ...rest] = rows(widget)[1][0].children as FakeElement[]
            expect([box.className, rest.length]).toEqual(['cm-wikilink-whole', 0])
            return (box.children as FakeElement[]).map((el) => el.className)
        }
        const indicatorsOf = (widget: WidgetType) => all(rows(widget)[1][0]).find((el) => el.className === 'cm-wikilink-indicators')
        expect(fernCell(before)).toEqual(['cm-wikilink', 'cm-wikilink-indicators'])
        expect(indicatorsOf(before)?.attrs.get('data-concept')).toBe('Fern')
        expect(indicatorsOf(before)?.children.map((indicator) => (indicator as FakeElement).attrs.get('data-indicator'))).toEqual(['protected'])

        favourites.add('Fern')
        editor.dispatch(editor.state.update({ effects: refreshWikilinks.of(null) }))

        const after = tableWidget(editor)
        expect(after.eq(before)).toBe(false)
        expect(indicatorsOf(after)?.children.map((indicator) => (indicator as FakeElement).attrs.get('data-indicator'))).toEqual(['favourite', 'protected'])
    })

    it('a link to a page with no mark is followed by nothing', () => {
        const [, [fern]] = render(TABLE, { indicators: () => ({ favourite: false, protected: false }) }).rows()
        expect(((fern.children[0] as FakeElement).children as FakeElement[]).map((el) => el.className)).toEqual(['cm-wikilink'])
    })
})

table('prose is deliberately boring', [
    { rule: 'Enter is a plain newline', precedent: 'VS Code', before: 'text|', key: 'Enter', after: 'text\n|' },
    { rule: 'Tab makes the line a block at column 0, caret on the same character', precedent: 'EtherPK', before: 'te|xt', key: 'Tab', after: '- te|xt' },
    { rule: 'Tab on an empty line opens an empty bullet', precedent: 'EtherPK', before: '|', key: 'Tab', after: '- |' },
    { rule: 'Tab on a heading is refused', precedent: 'EtherPK', before: '# h|', key: 'Tab', after: '# h|' },
    { rule: 'Tab on a continuation makes it a child of its bullet', precedent: 'EtherPK', before: '- a\n  te|xt', key: 'Tab', after: '- a\n  - te|xt' },
    { rule: '…with a range selected inside it too, the caret kept at the range’s head', precedent: 'EtherPK', before: '- a\n  «so»ft\n  - child', key: 'Tab', after: '- a\n  - so|ft\n  - child' },
    { rule: 'Tab on an unterminated fence line is refused: as a bullet it would take the next block’s fence for its closer', precedent: 'EtherPK', before: '```py|\n- b\n  ```\n  code\n  ```', key: 'Tab', after: '```py|\n- b\n  ```\n  code\n  ```' },
    // Only a continuation nests: any other prose line enters the list at column 0, whatever its spaces.
    // Kept, they would make an indented bullet under nothing, or one off the grid.
    { rule: 'Tab on indented prose with no bullet above makes a block at column 0', precedent: 'EtherPK', before: 'para\n  te|xt', key: 'Tab', after: 'para\n- te|xt' },
    { rule: 'Tab on a line one space in under a list makes a block at column 0: it is prose', precedent: 'EtherPK', before: '- a\n te|xt', key: 'Tab', after: '- a\n- te|xt' },
    { rule: 'Tab on a line after a blank line in a list makes a block at column 0: it is in no block', precedent: 'EtherPK', before: '- a\n  - b\n\n    te|xt', key: 'Tab', after: '- a\n  - b\n\n- te|xt' },
    { rule: 'Tab heals the bullets below a prose line it joins to the list: one level under the new block at most', precedent: 'EtherPK', before: '- a\n  - b\n te|xt\n    - c', key: 'Tab', after: '- a\n  - b\n- te|xt\n  - c' },
    { rule: '…past a blank soft line, a code block after it staying the new block’s', precedent: 'EtherPK', before: 'Sho|pping\n      - eggs\n  \n  ```py\n  if x:\n      y\n  ```', key: 'Tab', after: '- Sho|pping\n  - eggs\n  \n  ```py\n  if x:\n      y\n  ```' },
    { rule: '…and under a continuation it makes a child, measured from there', precedent: 'EtherPK', before: '- a\n  te|xt\n      - c', key: 'Tab', after: '- a\n  - te|xt\n    - c' },
    { rule: 'Tab on a line nested under a soft line makes it a child of the bullet the outline gives it', precedent: 'EtherPK', before: '- a\n  cont\n    dee|per', key: 'Tab', after: '- a\n  cont\n  - dee|per' },
    { rule: 'Alt+Up is the ordinary line move', precedent: 'VS Code', before: 'one\ntwo|', key: 'Alt-ArrowUp', after: 'two|\none' },
    { rule: 'Alt+Down is the ordinary line move', precedent: 'VS Code', before: 'one|\ntwo', key: 'Alt-ArrowDown', after: 'two\none|' },
    { rule: 'a heading edits as a plain line', precedent: 'Obsidian', before: '# Title|', key: 'Enter', after: '# Title\n|' },
])

// CodeMirror's default keymap binds two chords to its comment commands, and the markdown language
// gives them `<!--` and `-->` to write. The fixture's own default handlers are a hand-kept mirror, so
// these rows press the keymap the live editor loads (editor-default-keymap.ts) instead.
// ── Editor Content Rules → Tables ────────────────────────────────────────────────────────────

// A table is edited in its grid (ADR 0205): the grid stays drawn with the caret in it, the caret's
// cell is the one being edited, and the keys move the caret from cell to cell. `¦` is the caret
// here, since a row is made of pipes. The cell's own editor, its focus and the press that puts the
// caret in a cell need a browser (tests-client/table-grid.test.ts).
describe('a table is edited in its grid', () => {
    const TABLE = ['intro', '| Crop | Sow |', '| --- | --- |', '| Beans | April |', '| Kale |  |', 'after'].join('\n')
    const grid = (doc: string, extensions: Extension[] = []) => editorFixture(doc, { caret: '¦', extensions: [markdownTableAugmentation(), ...extensions] })
    /** Where each grid stands in for its table: nothing while a table shows its markdown. */
    function grids(state: EditorState): { from: number; to: number }[] {
        const found: { from: number; to: number }[] = []
        for (const source of state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(0, state.doc.length, (from, to, deco) => {
                if (deco.spec.widget) found.push({ from, to })
            })
        }
        return found
    }
    /** The cell the caret is in, as `row:column` with the header as row -1, and the text it holds. */
    const cellOf = (doc: string) => {
        const { state } = grid(doc)
        const cell = activeCell(state)
        return cell ? `${cell.row}:${cell.column} ${JSON.stringify(state.sliceDoc(cell.from, cell.to))}` : null
    }

    describe('the caret in a table is in one of its cells (EtherPK)', () => {
        for (const row of [
            { rule: 'a caret in a cell\'s text is in that cell', doc: TABLE.replace('Beans', 'Be¦ans'), cell: '0:0 "Beans"' },
            { rule: 'the header is row -1', doc: TABLE.replace('Sow', 'Sow¦'), cell: '-1:1 "Sow"' },
            { rule: 'a caret in a cell\'s padding is in that cell', doc: TABLE.replace('| April |', '| April ¦|'), cell: '0:1 "April"' },
            { rule: 'a caret before a row\'s first pipe is in its first cell', doc: TABLE.replace('| Beans', '¦| Beans'), cell: '0:0 "Beans"' },
            { rule: 'a caret after a row\'s last pipe is in its last cell', doc: TABLE.replace('April |', 'April |¦'), cell: '0:1 "April"' },
            { rule: 'an empty cell is a point one space past its pipe', doc: TABLE.replace('| Kale |  |', '| Kale | ¦ |'), cell: '1:1 ""' },
            { rule: 'a caret on the delimiter row is in the header cell above it', doc: TABLE.replace('| --- | --- |', '| --- | -¦-- |'), cell: '-1:1 "Sow"' },
            { rule: 'a caret outside the table is in no cell', doc: TABLE.replace('intro', 'in¦tro'), cell: null },
        ]) {
            it(row.rule, () => expect(cellOf(row.doc)).toBe(row.cell))
        }

        it('a selection inside one cell is in that cell, and one that reaches another cell is the document\'s', () => {
            expect(cellOf(TABLE.replace('Beans', '«Bea»ns'))).toBe('0:0 "Beans"')
            expect(cellOf(TABLE.replace('Beans | April', 'Be«ans | Ap»ril'))).toBeNull()
            expect(cellOf(TABLE.replace('intro', 'in«tro').replace('Beans', 'Be»ans'))).toBeNull()
        })

        it('in front of a bullet\'s table the caret is on the bullet, and past its first pipe in a cell', () => {
            const bullet = ['- | Crop | Sow |', '  | --- | --- |', '  | Beans | April |'].join('\n')
            expect(cellOf(bullet.replace('- |', '- ¦|'))).toBeNull()
            expect(cellOf(bullet.replace('- | Crop', '- |¦ Crop'))).toBe('-1:0 "Crop"')
            expect(cellOf(bullet.replace('Beans', 'Beans¦'))).toBe('0:0 "Beans"')
        })
    })

    describe('the grid stays drawn while its table is edited (Obsidian)', () => {
        it('the caret in a cell leaves the grid in place', () => {
            const { state } = grid(TABLE.replace('Beans', 'Be¦ans'))
            expect(grids(state)).toEqual([{ from: 6, to: TABLE.indexOf('\nafter') }])
        })

        it('Edit as text shows the table\'s markdown until the caret leaves the table', () => {
            const editor = grid(TABLE.replace('Beans', 'Be¦ans'))
            const cell = activeCell(editor.state)!
            editor.dispatch(editor.state.update({ effects: editTableAsText.of(cell.tableFrom) }))
            expect(grids(editor.state)).toEqual([])
            expect(activeCell(editor.state)).toBeNull()
            // Still shown as the caret moves about inside it.
            editor.select(editor.state.doc.toString().indexOf('Kale'))
            expect(grids(editor.state)).toEqual([])
            editor.select(0)
            expect(grids(editor.state)).toHaveLength(1)
        })

        it('a table written by hand keeps showing its text until the caret leaves it (EtherPK)', () => {
            const editor = grid('intro\n| Crop | Sow |\n¦\nafter')
            for (const char of '| --- | --- |') editor.type(char)
            // The delimiter row makes the lines a table, with the caret still on it.
            expect(analysisFor(editor.state).tables).toHaveLength(1)
            expect(grids(editor.state)).toEqual([])
            expect(activeCell(editor.state)).toBeNull()
            editor.key('Enter')
            for (const char of '| Beans | April |') editor.type(char)
            expect(grids(editor.state)).toEqual([])
            expect(editor.state.doc.toString()).toBe('intro\n| Crop | Sow |\n| --- | --- |\n| Beans | April |\nafter')
            // A line started under it is no part of the table: the grid is drawn as the first word is typed there.
            editor.key('Enter')
            expect(grids(editor.state)).toEqual([])
            editor.type('d')
            expect(grids(editor.state)).toHaveLength(1)
            editor.type('one')
            expect(grids(editor.state)).toHaveLength(1)
        })

        it('text typed into a table that is already one stays in the grid (EtherPK)', () => {
            const editor = grid(TABLE.replace('Beans', 'Beans¦'))
            editor.type('!')
            expect(grids(editor.state)).toHaveLength(1)
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 0 })
        })

        it('a document that takes no edit keeps the caret\'s rule: the caret on the table shows its markdown', () => {
            const readOnly = [EditorState.readOnly.of(true)]
            expect(grids(grid(TABLE.replace('intro', 'in¦tro'), readOnly).state)).toHaveLength(1)
            const inTable = grid(TABLE.replace('Beans', 'Be¦ans'), readOnly).state
            expect(grids(inTable)).toEqual([])
            expect(activeCell(inTable)).toBeNull()
        })

        it('a part editor has a cell to edit only while it or the cell has the keyboard', () => {
            const editor = grid(TABLE.replace('Beans', 'Be¦ans'), [revealOnlyWhileFocused()])
            expect(activeCell(editor.state)).toBeNull()
            editor.dispatch(editor.state.update({ effects: revealFocus.of(true) }))
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 0 })
            // The keyboard goes from the part's own text into the cell's editor.
            editor.dispatch(editor.state.update({ effects: [revealCellFocus.of(true), revealFocus.of(false)] }))
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 0 })
            editor.dispatch(editor.state.update({ effects: revealCellFocus.of(false) }))
            expect(activeCell(editor.state)).toBeNull()
            expect(grids(editor.state)).toHaveLength(1)
        })
    })

    const KEYS: Record<string, StateCommand> = {
        Tab: nextCell,
        'Shift-Tab': previousCell,
        Enter: cellBelowOrNewRow,
        ArrowUp: cellAbove,
        ArrowDown: cellBelow,
        ArrowLeft: cellBefore,
        ArrowRight: cellAfter,
        Escape: leaveTable,
    }
    const SMALL = ['intro', '| Crop | Sow |', '| --- | --- |', '| Beans | April |', 'after'].join('\n')
    /** `SMALL` after a row was added: written again whole, its columns lined up. */
    const grown = (lastRow: string) => ['intro', '| Crop  | Sow   |', '| ----- | ----- |', '| Beans | April |', lastRow, 'after'].join('\n')
    const rows: (Omit<Rule, 'precedent'> & { precedent: Rule['precedent'] })[] = [
        { rule: 'the next cell, at the end of its text', precedent: 'Obsidian', key: 'Tab', before: SMALL.replace('Crop', 'Cr¦op'), after: SMALL.replace('Sow', 'Sow¦') },
        { rule: 'from a row\'s last cell, the first cell of the row below', precedent: 'Obsidian', key: 'Tab', before: SMALL.replace('Sow', 'Sow¦'), after: SMALL.replace('Beans', 'Beans¦') },
        { rule: 'from the table\'s last cell, a new row', precedent: 'Obsidian', key: 'Tab', before: SMALL.replace('April', 'April¦'), after: grown('| ¦      |       |') },
        { rule: 'the cell before', precedent: 'Obsidian', key: 'Shift-Tab', before: SMALL.replace('Sow', 'S¦ow'), after: SMALL.replace('Crop', 'Crop¦') },
        { rule: 'from a row\'s first cell, the last cell of the row above', precedent: 'Obsidian', key: 'Shift-Tab', before: SMALL.replace('Beans', 'Beans¦'), after: SMALL.replace('Sow', 'Sow¦') },
        { rule: 'nothing from the header\'s first cell', precedent: 'Obsidian', key: 'Shift-Tab', before: SMALL.replace('Crop', 'Crop¦'), after: SMALL.replace('Crop', 'Crop¦') },
        { rule: 'the cell below, in the same column', precedent: 'Obsidian', key: 'Enter', before: SMALL.replace('Sow', 'S¦ow'), after: SMALL.replace('April', 'April¦') },
        { rule: 'below the last row, a new row, in the same column', precedent: 'Obsidian', key: 'Enter', before: SMALL.replace('April', 'April¦'), after: grown('|       | ¦      |') },
        { rule: 'the cell above', precedent: 'Obsidian', key: 'ArrowUp', before: SMALL.replace('April', 'Ap¦ril'), after: SMALL.replace('Sow', 'Sow¦') },
        { rule: 'from the header, the end of the line above the table', precedent: 'Obsidian', key: 'ArrowUp', before: SMALL.replace('Sow', 'S¦ow'), after: SMALL.replace('intro', 'intro¦') },
        { rule: 'the cell below', precedent: 'Obsidian', key: 'ArrowDown', before: SMALL.replace('Crop', 'Cr¦op'), after: SMALL.replace('Beans', 'Beans¦') },
        { rule: 'from the last row, the start of the line below the table', precedent: 'Obsidian', key: 'ArrowDown', before: SMALL.replace('Beans', 'Be¦ans'), after: SMALL.replace('after', '¦after') },
        { rule: 'the end of the cell before', precedent: 'Obsidian', key: 'ArrowLeft', before: SMALL.replace('Sow', '¦Sow'), after: SMALL.replace('Crop', 'Crop¦') },
        { rule: 'from a row\'s first cell, the end of the row above', precedent: 'Obsidian', key: 'ArrowLeft', before: SMALL.replace('Beans', '¦Beans'), after: SMALL.replace('Sow', 'Sow¦') },
        { rule: 'the start of the cell after', precedent: 'Obsidian', key: 'ArrowRight', before: SMALL.replace('Crop', 'Crop¦'), after: SMALL.replace('Sow', '¦Sow') },
        { rule: 'from the table\'s last cell, the start of the line below', precedent: 'Obsidian', key: 'ArrowRight', before: SMALL.replace('April', 'April¦'), after: SMALL.replace('after', '¦after') },
        { rule: 'out of the table, onto the line after it', precedent: 'EtherPK', key: 'Escape', before: SMALL.replace('Crop', 'Cr¦op'), after: SMALL.replace('after', '¦after') },
    ]
    describe('the keys move from cell to cell', () => {
        for (const row of rows) {
            it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
                const editor = grid(row.before)
                expect(KEYS[row.key](editor)).toBe(true)
                expect(editor.fixture()).toBe(row.after)
            })
        }

        it('Escape: starts a line after a table that ends the document (EtherPK)', () => {
            const editor = grid('| Crop |\n| --- |\n| Bea¦ns |')
            leaveTable(editor)
            expect(editor.fixture()).toBe('| Crop |\n| --- |\n| Beans |\n¦')
        })

        it('ArrowDown: stays in the last row of a table that ends the document (EtherPK)', () => {
            const editor = grid('| Crop |\n| --- |\n| Bea¦ns |')
            cellBelow(editor)
            expect(editor.fixture()).toBe('| Crop |\n| --- |\n| Bea¦ns |')
        })

        it('ArrowUp: from the header of a bullet\'s table, onto the bullet in front of the grid (EtherPK)', () => {
            const editor = grid('- | Cr¦op |\n  | --- |\n  | Beans |')
            cellAbove(editor)
            expect(editor.fixture()).toBe('- ¦| Crop |\n  | --- |\n  | Beans |')
            expect(activeCell(editor.state)).toBeNull()
        })

        it('Tab: a row written short of the header has only the cells it was given (EtherPK)', () => {
            const ragged = '| Crop | Sow |\n| --- | --- |\n| Bea¦ns |\n| Kale | May |'
            const editor = grid(ragged)
            nextCell(editor)
            expect(editor.fixture()).toBe('| Crop | Sow |\n| --- | --- |\n| Beans |\n| Kale¦ | May |')
        })

        it('ArrowDown: from the line above a table, into the header\'s first cell (Obsidian)', () => {
            const editor = grid(SMALL.replace('intro', 'in¦tro'))
            expect(arrowIntoTable(1)(editor)).toBe(true)
            expect(editor.fixture()).toBe(SMALL.replace('Crop', 'Crop¦'))
        })

        it('ArrowUp: from the line below a table, into the first cell of its last row (Obsidian)', () => {
            const editor = grid(SMALL.replace('after', 'af¦ter'))
            expect(arrowIntoTable(-1)(editor)).toBe(true)
            expect(editor.fixture()).toBe(SMALL.replace('Beans', 'Beans¦'))
        })

        it('ArrowDown: above a bullet\'s table, onto the bullet in front of the grid, and from there into the header (EtherPK)', () => {
            const editor = grid('in¦tro\n- | Crop |\n  | --- |\n  | Beans |')
            expect(arrowIntoTable(1)(editor)).toBe(true)
            expect(editor.fixture()).toBe('intro\n- ¦| Crop |\n  | --- |\n  | Beans |')
            expect(arrowIntoTable(1)(editor)).toBe(true)
            expect(editor.fixture()).toBe('intro\n- | Crop¦ |\n  | --- |\n  | Beans |')
        })

        it('the arrows are the editor\'s own away from a table, and with a selection', () => {
            const away = grid(SMALL.replace('after', 'after\nla¦st'))
            expect(arrowIntoTable(1)(away)).toBe(false)
            expect(arrowIntoTable(-1)(away)).toBe(false)
            const selected = grid(SMALL.replace('intro', '«in»tro'))
            expect(arrowIntoTable(1)(selected)).toBe(false)
        })

        it('the keys are the document\'s own outside a table', () => {
            const editor = grid(SMALL.replace('intro', 'in¦tro'))
            for (const command of Object.values(KEYS)) expect(command(editor)).toBe(false)
        })
    })

    // A block of cells: from the caret's cell, the anchor, to another. The caret stays in the anchor,
    // so typing goes there and ends the block.
    describe('Delete table takes the table out of the document (Google Docs, Notion)', () => {
        it('a table on lines of its own goes with them, and the caret is left where it was', () => {
            const editor = grid(TABLE.replace('Beans', 'Beans¦'))
            expect(deleteTableAtCaret(editor)).toBe(true)
            expect(editor.fixture()).toBe('intro\n¦after')
            expect(grids(editor.state)).toEqual([])
        })

        it('a table that is a bullet\'s content leaves the bullet, empty', () => {
            const editor = grid(['- Kitchen', '  - | Jar | Shelf |', '    | --- | --- |', '    | Rice¦ | top |', '- next'].join('\n'))
            deleteTableAtCaret(editor)
            expect(editor.fixture()).toBe('- Kitchen\n  - ¦\n- next')
        })

        it('it is one change, and does nothing with the caret in no table', () => {
            const editor = grid(TABLE.replace('intro', 'intro¦'))
            expect(deleteTableAtCaret(editor)).toBe(false)
            expect(editor.fixture()).toBe(TABLE.replace('intro', 'intro¦'))
        })
    })

    describe('a block of cells is selected from the caret\'s cell (EtherPK, as a spreadsheet)', () => {
        const WIDE = ['| Crop | Sow | Rows |', '| --- | --- | --- |', '| Beans | April | 2 |', '| Kale | May | 1 |', 'after'].join('\n')
        const rect = (editor: HeadlessEditor) => cellBlock(editor.state)?.rect ?? null

        it('Shift and an arrow grows the block a cell at a time, and shrinks it back to none', () => {
            const editor = grid(WIDE.replace('Beans', 'Beans¦'))
            extendCells(0, 1)(editor)
            expect(rect(editor)).toEqual({ top: 0, bottom: 0, left: 0, right: 1 })
            extendCells(1, 0)(editor)
            expect(rect(editor)).toEqual({ top: 0, bottom: 1, left: 0, right: 1 })
            extendCells(-1, 0)(editor)
            extendCells(0, -1)(editor)
            expect(rect(editor)).toBeNull()
            // Up from a body row reaches the header, the grid's first row.
            extendCells(-1, 0)(editor)
            expect(rect(editor)).toEqual({ top: -1, bottom: 0, left: 0, right: 0 })
        })

        it('a block from a cell past the header\'s last column holds that cell: the table is as wide as its widest row', () => {
            // Found by the random UI test: the block was kept inside the header's width, without the caret's cell.
            const editor = grid(['| Crop | Sow |', '| --- | --- |', '| Beans | April | two¦ |', '| Kale | May |', 'after'].join('\n'))
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 2 })
            selectCellsTo(editor, { row: 1, column: 0 })
            expect(rect(editor)).toEqual({ top: 0, bottom: 1, left: 0, right: 2 })
            extendCells(0, 1)(editor)
            expect(rect(editor)).toEqual({ top: 0, bottom: 1, left: 1, right: 2 })
        })

        it('the block stops at the table\'s edges', () => {
            const editor = grid(WIDE.replace('| 1 |', '| 1¦ |'))
            extendCells(1, 0)(editor)
            extendCells(0, 1)(editor)
            expect(rect(editor)).toBeNull()
            extendCells(0, -1)(editor)
            extendCells(0, -1)(editor)
            extendCells(0, -1)(editor)
            expect(rect(editor)).toEqual({ top: 1, bottom: 1, left: 0, right: 2 })
        })

        it('the caret stays in the cell the block began in, and the grid stays drawn', () => {
            const editor = grid(WIDE.replace('Beans', 'Be¦ans'))
            extendCells(0, 1)(editor)
            expect(editor.fixture()).toBe(WIDE.replace('Beans', 'Be¦ans'))
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 0 })
            expect(grids(editor.state)).toHaveLength(1)
        })

        it('every cell of the table, with the caret anywhere in it', () => {
            const editor = grid(WIDE.replace('May', 'M¦ay'))
            selectAllCells(editor)
            expect(rect(editor)).toEqual({ top: -1, bottom: 1, left: 0, right: 2 })
            expect(allCellsSelected(editor.state)).toBe(true)
        })

        it('Delete empties the block\'s cells, keeps its rows and columns, and leaves it selected', () => {
            const editor = grid(WIDE.replace('April', 'April¦'))
            extendCells(1, 1)(editor)
            expect(clearSelectedCells(editor)).toBe(true)
            expect(editor.state.doc.toString()).toBe(['| Crop  | Sow | Rows |', '| ----- | --- | ---- |', '| Beans |     |      |', '| Kale  |     |      |', 'after'].join('\n'))
            expect(rect(editor)).toEqual({ top: 0, bottom: 1, left: 1, right: 2 })
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 1 })
        })

        it('typing, or the caret moving, ends the block; Escape ends it and stays in the table', () => {
            const typed = grid(WIDE.replace('Beans', 'Beans¦'))
            extendCells(0, 1)(typed)
            typed.type('!')
            expect(rect(typed)).toBeNull()
            expect(typed.state.doc.toString()).toContain('| Beans! | April |')

            const moved = grid(WIDE.replace('Beans', 'Beans¦'))
            extendCells(0, 1)(moved)
            nextCell(moved)
            expect(rect(moved)).toBeNull()

            const escaped = grid(WIDE.replace('Beans', 'Beans¦'))
            extendCells(0, 1)(escaped)
            expect(collapseCells(escaped)).toBe(true)
            expect(rect(escaped)).toBeNull()
            expect(activeCell(escaped.state)).toMatchObject({ row: 0, column: 0 })
            // With no block, Escape is the key that leaves the table.
            expect(collapseCells(escaped)).toBe(false)
        })

        it('the cell\'s own pointer drag keeps the block that the same press began', () => {
            const editor = grid(WIDE.replace('Beans', 'Beans¦'))
            extendCells(0, 1)(editor)
            editor.dispatch(editor.state.update({ selection: { anchor: editor.head() - 2, head: editor.head() }, annotations: fromCell.of(true), userEvent: 'select.pointer' }))
            expect(rect(editor)).toEqual({ top: 0, bottom: 0, left: 0, right: 1 })
            editor.dispatch(editor.state.update({ selection: { anchor: editor.head() }, annotations: fromCell.of(true), userEvent: 'select' }))
            expect(rect(editor)).toBeNull()
        })

        it('text arriving from elsewhere leaves the block selected, on the table wherever it now starts', () => {
            const editor = grid(WIDE.replace('Beans', 'Beans¦'))
            extendCells(0, 1)(editor)
            editor.dispatch(editor.state.update({ changes: { from: 0, insert: 'a line above\n' } }))
            expect(rect(editor)).toEqual({ top: 0, bottom: 0, left: 0, right: 1 })
            editor.dispatch(editor.state.update({ changes: { from: editor.state.doc.length, insert: '!' }, userEvent: 'input.type' }))
            expect(rect(editor)).toBeNull()
        })

        it('rows of cells pasted go in from the caret\'s cell, the table growing to hold them, and are left selected', () => {
            const editor = grid(WIDE.replace('May', 'May¦'))
            pasteCellsAtCaret(editor, [['June', '3', 'late'], ['July', '5', 'early']])
            expect(editor.state.doc.toString()).toBe(
                ['| Crop  | Sow   | Rows |       |', '| ----- | ----- | ---- | ----- |', '| Beans | April | 2    |       |', '| Kale  | June  | 3    | late  |', '|       | July  | 5    | early |', 'after'].join('\n'),
            )
            expect(rect(editor)).toEqual({ top: 1, bottom: 2, left: 1, right: 3 })
            expect(activeCell(editor.state)).toMatchObject({ row: 1, column: 1 })
        })

        it('one value pasted over a block fills every cell of it', () => {
            const editor = grid(WIDE.replace('| 2 |', '| 2¦ |'))
            extendCells(1, 0)(editor)
            pasteCellsAtCaret(editor, [['6']])
            expect(editor.state.doc.toString()).toContain('| Beans | April | 6    |\n| Kale  | May   | 6    |')
            expect(rect(editor)).toEqual({ top: 0, bottom: 1, left: 2, right: 2 })
        })

        it('rows pasted over a block start at its top left cell', () => {
            const editor = grid(WIDE.replace('May', 'May¦'))
            extendCells(-1, -1)(editor)
            pasteCellsAtCaret(editor, [['Peas', 'June']])
            expect(editor.state.doc.toString()).toContain('| Peas | June | 2    |\n| Kale | May  | 1    |')
            expect(activeCell(editor.state)).toMatchObject({ row: 0, column: 0 })
        })
    })
})

describe('the comment chords write nothing (EtherPK: Mod+/ belongs to the Keyboard Shortcuts card)', () => {
    const fixture = (before: string) => editorFixture(before, { extensions: [markdownWithCodeHighlight()] })
    /** Press `key` on the editor's default keymap: whether a binding handled it, and the text after. */
    const pressDefault = (before: string, key: string) => {
        const editor = fixture(before)
        const handled = editorDefaultKeymap.some((binding) => binding.key === key && binding.run?.(editor as never) === true)
        return { handled, after: editor.fixture() }
    }

    for (const row of [
        { rule: 'Mod+/ on a bullet leaves the line as it is', key: 'Mod-/', before: '- water the be|ans' },
        { rule: 'Mod+/ on a prose line leaves the line as it is', key: 'Mod-/', before: 'Gar|den' },
        { rule: 'Mod+/ over a selection leaves it as it is', key: 'Mod-/', before: '- «water» the beans' },
        // CodeMirror names Shift+Alt+A `Alt-A`.
        { rule: 'Shift+Alt+A over a selection leaves it as it is', key: 'Alt-A', before: '- «water» the beans' },
    ]) {
        it(`${row.key}: ${row.rule}`, () => {
            // Unhandled as well as unchanged: the key goes on to the window, which opens the card.
            expect(pressDefault(row.before, row.key)).toEqual({ handled: false, after: row.before })
        })
    }

    it('CodeMirror’s own comment command would change the same fixture, so the rows above can fail', () => {
        const editor = fixture('- water the be|ans')
        expect(toggleComment(editor)).toBe(true)
        expect(editor.text()).toBe('<!-- - water the beans -->')
    })
})

describe('Alt+Left and Alt+Right move no caret (a browser’s Back and Forward; VS Code on Windows)', () => {
    /** The platforms CodeMirror names keys for; `key` is the one it falls back to (a BSD, or none it knows). */
    type Platform = 'mac' | 'win' | 'linux' | 'key'
    /** A key name with its modifiers spelt one way and in one order, as CodeMirror reads `A-`, `Alt-` and any order alike. */
    const normal = (name: string) => {
        const parts = name.split('-')
        const key = parts.pop()!
        const modifiers = parts.map((part) => ({ a: 'Alt', alt: 'Alt', c: 'Ctrl', ctrl: 'Ctrl', control: 'Ctrl', s: 'Shift', shift: 'Shift', m: 'Meta', meta: 'Meta', cmd: 'Meta', mod: 'Mod' })[part.toLowerCase()] ?? part)
        return [...modifiers.sort(), key].join('-')
    }
    /** Every binding an editor loads: the default keymap, and every keymap of the outliner's stack under it. */
    const loaded = (): readonly KeyBinding[] => [...editorDefaultKeymap, ...editorFixture('- water the be|ans', { extensions: [markdownWithCodeHighlight()] }).state.facet(keymap).flat()]
    const named = (binding: KeyBinding, platform: Platform) => (platform === 'key' ? binding.key : (binding[platform] ?? binding.key))
    /** The commands `bindings` run for `key`, as `platform` names its keys. */
    const everyBound = (key: string, platform: Platform, bindings: readonly KeyBinding[] = loaded()) =>
        bindings.filter((binding) => named(binding, platform) !== undefined && normal(named(binding, platform)!) === normal(key)).map((binding) => binding.run)
    /**
     * The same, without the column keys of a Fenced Code Block (code-carets.ts). Those stand first for
     * a chord and take it only in code, with several carets or to make a rectangle; anywhere else
     * they hand it on, so what is left is what the key does in the outline.
     */
    const bound = (key: string, platform: Platform, bindings?: readonly KeyBinding[]) => everyBound(key, platform, bindings).filter((run) => !isColumnCommand(run))

    // The caret commands need a drawn editor, so the rows read what the keymaps bind; the browser
    // suite presses the keys (tests-client/page-address.test.ts).
    for (const row of [
        { rule: 'Alt+Left is left unhandled on Windows', key: 'Alt-ArrowLeft', platform: 'win' },
        { rule: 'Alt+Left is left unhandled on Linux', key: 'Alt-ArrowLeft', platform: 'linux' },
        { rule: 'Alt+Left is left unhandled on a platform CodeMirror does not know', key: 'Alt-ArrowLeft', platform: 'key' },
        { rule: 'Alt+Right is left unhandled on Windows', key: 'Alt-ArrowRight', platform: 'win' },
        { rule: 'Alt+Right is left unhandled on Linux', key: 'Alt-ArrowRight', platform: 'linux' },
        { rule: 'Alt+Right is left unhandled on a platform CodeMirror does not know', key: 'Alt-ArrowRight', platform: 'key' },
    ] satisfies Array<{ rule: string; key: string; platform: Platform }>) {
        it(`${row.key}: ${row.rule}`, () => {
            // No binding in any keymap: the key goes on to the window, which goes Back or Forward.
            expect(bound(row.key, row.platform)).toEqual([])
        })
    }

    it('a Mac keeps both caret moves on its own keys, since the window binds nothing there', () => {
        expect(bound('Ctrl-ArrowLeft', 'mac')).toEqual([cursorSyntaxLeft])
        expect(bound('Ctrl-ArrowRight', 'mac')).toEqual([cursorSyntaxRight])
        // Option with an arrow moves by word there, as in every Mac text field.
        expect(bound('Alt-ArrowLeft', 'mac')).toEqual([cursorGroupLeft])
        expect(bound('Alt-ArrowRight', 'mac')).toEqual([cursorGroupRight])
    })

    it('extending the selection by a syntax unit keeps its keys on every platform', () => {
        for (const platform of ['win', 'linux', 'key'] as const) {
            expect(bound('Shift-Alt-ArrowLeft', platform)).toEqual([selectSyntaxLeft])
            expect(bound('Shift-Alt-ArrowRight', platform)).toEqual([selectSyntaxRight])
        }
        expect(bound('Shift-Ctrl-ArrowLeft', 'mac')).toEqual([selectSyntaxLeft])
        expect(bound('Shift-Ctrl-ArrowRight', 'mac')).toEqual([selectSyntaxRight])
    })

    it('in code the same chords widen and narrow a rectangle (Notepad++)', () => {
        for (const platform of ['win', 'linux', 'key'] as const) {
            // That the column key is pressed first is the browser suite's to show (tests-client/fenced-code-carets.test.ts).
            for (const key of ['Shift-Alt-ArrowLeft', 'Shift-Alt-ArrowRight']) expect(everyBound(key, platform).filter(isColumnCommand), `${key} on ${platform}`).toHaveLength(1)
        }
        // On a Mac Option and Shift with an arrow selects by word, so the rectangle's keys add Cmd.
        expect(everyBound('Shift-Alt-Cmd-ArrowLeft', 'mac').some(isColumnCommand)).toBe(true)
        expect(everyBound('Shift-Alt-ArrowLeft', 'mac').filter(isColumnCommand)).toHaveLength(1)
    })

    it('the theme editor’s keymap, CodeMirror’s own wrapped the same way, leaves the two keys unhandled too', () => {
        const wrapped = withoutBackForwardKeys(defaultKeymap)
        for (const platform of ['win', 'linux', 'key'] as const) {
            expect(bound('Alt-ArrowLeft', platform, wrapped)).toEqual([])
            expect(bound('Alt-ArrowRight', platform, wrapped)).toEqual([])
        }
        // Nothing else is taken out or added: every other binding is the one CodeMirror wrote.
        const kept = defaultKeymap.filter((binding) => binding.run !== cursorSyntaxLeft && binding.run !== cursorSyntaxRight)
        expect(wrapped.filter((binding) => kept.includes(binding))).toEqual(kept)
        expect(wrapped.length).toBe(kept.length + 4)
    })

    it('CodeMirror’s own keymap binds the same keys to a caret move, so the rows above can fail', () => {
        expect(bound('Alt-ArrowLeft', 'linux', defaultKeymap)).toEqual([cursorSyntaxLeft])
        expect(bound('Alt-ArrowRight', 'win', defaultKeymap)).toEqual([cursorSyntaxRight])
        // And the name is matched however a keymap spells it.
        expect(bound('A-ArrowLeft', 'linux', [{ key: 'Alt-ArrowLeft', run: cursorSyntaxLeft }])).toEqual([cursorSyntaxLeft])
        expect(bound('Alt-Shift-ArrowLeft', 'linux', [{ key: 'Shift-Alt-ArrowLeft', run: selectSyntaxLeft }])).toEqual([selectSyntaxLeft])
    })
})

// A space typed at column 0 goes where it is typed. Under a list, a line short of the bullet's content
// column is still prose, so the caret stays after the space; the space that reaches the column makes
// the line the bullet's continuation. (The typed table splits its key on spaces, hence the rows.)
describe('prose is deliberately boring: leading spaces', () => {
    const spaces = (before: string, count: number) => {
        const editor = editorFixture(before)
        for (let k = 0; k < count; k++) editor.type(' ')
        return editor.fixture()
    }
    it('a space typed at column 0 of prose stays where it is typed (Obsidian)', () => {
        expect(spaces('|text', 1)).toBe(' |text')
    })
    it('…and under a list, short of the bullet’s content column (Obsidian)', () => {
        expect(spaces('- a\n|text', 1)).toBe('- a\n |text')
        expect(spaces('- a\n\n|text', 1)).toBe('- a\n\n |text')
    })
    it('the space that reaches the content column makes the line the bullet’s continuation, the caret after it (EtherPK)', () => {
        expect(spaces('- a\n|text', 2)).toBe('- a\n  |text')
    })
})

// ── Editor Content Rules → Standard prose → Rules and heading underlines ─────────────────────

/** The tag a decoration's class is shown as in {@link presented}, or null for one it leaves out. */
function shownAs(cls: string): string | null {
    const html = /cm-md-html-([a-z]+)/.exec(cls)
    if (html) return html[1]
    const heading = /cm-md-(h\d)/.exec(cls)
    if (heading) return heading[1]
    if (cls.includes('cm-md-code')) return 'code'
    if (cls.includes('cm-md-strike')) return 's'
    if (cls.includes('cm-md-highlight')) return 'mark'
    if (cls.includes('cm-md-link')) return 'a'
    return null
}

/**
 * A document as an inline augmentation presents it, in text: hidden syntax removed, a line drawn as
 * a rule shown as `────` after whatever of the line stays visible (a bullet's marker), heading text
 * wrapped in `<hN>…</hN>`, and inline code, strikethrough, highlight and links in `<code>`, `<s>`,
 * `<mark>` and `<a>`. The pieces are the ones the plugin draws (`hiddenSyntaxPieces`, which clips
 * them), from the inline formatting unless another declaration is named. The caret in the fixture
 * decides which lines reveal their source, exactly as in the editor. Presentation, not a key: rows
 * here have `shows` instead of `key`/`after`.
 */
function presented(fixture: string, caret?: string, spec: HiddenSyntaxSpec = markdownFormatSpec): string {
    const { state } = editorFixture(fixture, { extensions: [markdownWithCodeHighlight()], caret })
    const decorations = hiddenSyntaxPieces(spec, state, [{ from: 0, to: state.doc.length }])
    const hidden = decorations.filter((d) => d.value === hiddenSyntax)
    // A replace that draws a widget in place of its text (Inline HTML's `<br>`), shown as `↵`.
    const widgets = decorations.filter((d) => d.from < d.to && (d.value.spec as { widget?: unknown }).widget !== undefined)
    const classOf = (d: (typeof decorations)[number]) => (d.value.spec as { class?: string }).class ?? ''
    const ruleLines = new Set(decorations.filter((d) => d.from === d.to && classOf(d).includes(RULE_LINE_CLASS)).map((d) => state.doc.lineAt(d.from).number))
    // In decoration order, which is the tree's: an outer construct's mark before an inner one's.
    const marks = decorations.flatMap((d) => {
        const tag = d.from < d.to ? shownAs(classOf(d)) : null
        return tag ? [{ from: d.from, to: d.to, tag }] : []
    })
    const out: string[] = []
    for (let n = 1; n <= state.doc.lines; n++) {
        const line = state.doc.line(n)
        let text = ''
        let open: string[] = []
        for (let pos = line.from; pos < line.to; pos++) {
            if (widgets.some((w) => w.from === pos)) text += '↵'
            if (hidden.some((h) => h.from <= pos && pos < h.to) || widgets.some((w) => w.from <= pos && pos < w.to)) continue
            const tags = marks.filter((m) => m.from <= pos && pos < m.to).map((m) => m.tag)
            let kept = 0
            while (kept < open.length && open[kept] === tags[kept]) kept++
            for (let k = open.length - 1; k >= kept; k--) text += `</${open[k]}>`
            for (let k = kept; k < tags.length; k++) text += `<${tags[k]}>`
            open = tags
            text += state.doc.sliceString(pos, pos + 1)
        }
        for (let k = open.length - 1; k >= 0; k--) text += `</${open[k]}>`
        out.push(ruleLines.has(n) ? `${text}────` : text)
    }
    return out.join('\n')
}

interface PresentationRow {
    rule: string
    precedent: Rule['precedent']
    before: string
    shows: string
    /** Where the caret is written, when the fixture needs a `|` of its own. */
    caret?: string
    /** The declaration presented, when it is not the inline formatting. */
    spec?: HiddenSyntaxSpec
}

function presentationTable(name: string, rows: PresentationRow[]) {
    describe(name, () => {
        for (const row of rows) {
            it(`${row.rule} (${row.precedent})`, () => {
                expect(presented(row.before, row.caret, row.spec)).toBe(row.shows)
            })
        }
    })
}

presentationTable('a --- in the body is a rule, or a heading’s underline where markdown says so', [
    { rule: 'a --- on its own after a blank line is drawn as a rule', precedent: 'CommonMark', before: 'a\n\n---\n\nb|', shows: 'a\n\n────\n\nb' },
    { rule: '*** and ___ are rules too', precedent: 'CommonMark', before: '***\n\n___\n\nx|', shows: '────\n\n────\n\nx' },
    { rule: 'the caret’s line shows the rule’s source', precedent: 'Obsidian', before: 'a\n\n---|', shows: 'a\n\n---' },
    { rule: 'a --- at column 0 under a bullet is a rule, not part of the bullet', precedent: 'CommonMark', before: '- a\n---\n- b|', shows: '- a\n────\n- b' },
    { rule: 'a bullet whose text is --- keeps its marker and draws the rule after it', precedent: 'Logseq', before: '- a\n- ---\n- b|', shows: '- a\n- ────\n- b' },
    { rule: 'a nested bullet’s rule starts at its content column', precedent: 'Logseq', before: '- a\n  - ---\n- b|', shows: '- a\n  - ────\n- b' },
    { rule: 'a rule in a quote is drawn inside the quote', precedent: 'CommonMark', before: '> ---\n\nx|', shows: '────\n\nx' },
    { rule: 'a --- after an ATX heading is a rule; the heading keeps its own level', precedent: 'CommonMark', before: '# H\n---\n\nx|', shows: '<h1>H</h1>\n────\n\nx' },
    { rule: 'the frontmatter’s delimiters are never rules', precedent: 'EtherPK', before: '---\ntitle: A\n---\nbody|', shows: '---\ntitle: A\n---\nbody' },
    { rule: 'a frontmatter opener still being typed is not a rule either', precedent: 'EtherPK', before: '---\ntitle: A|', shows: '---\ntitle: A' },
    { rule: 'a --- directly under a line of text underlines it as a level-two heading', precedent: 'CommonMark', before: 'Title\n---\n\nx|', shows: '<h2>Title</h2>\n\n\nx' },
    { rule: 'a === underline makes a level-one heading', precedent: 'CommonMark', before: 'Title\n===\n\nx|', shows: '<h1>Title</h1>\n\n\nx' },
    { rule: 'the underline shows while the caret is on any line of its heading', precedent: 'EtherPK', before: 'Ti|tle\n---\n\nx', shows: '<h2>Title</h2>\n---\n\nx' },
    { rule: 'a soft line of --- under a bullet’s text makes that text a heading', precedent: 'CommonMark', before: '- a\n  ---\n- b|', shows: '- <h2>a</h2>\n  \n- b' },
    { rule: 'a quoted heading’s underline hides its > with the ---', precedent: 'EtherPK', before: '> Title\n> ---\n\nx|', shows: '<h2>Title</h2>\n\n\nx' },
    // CommonMark also reads these as underlines, but the outliner reads them otherwise: an empty
    // bullet (Tab on an empty line under prose makes one), and the first one or two keystrokes of
    // a bullet, a rule or an ==highlight==. Styling the line above would move everything below.
    { rule: 'an empty bullet under prose is a bullet, not an underline', precedent: 'EtherPK', before: 'Some text\n- |', shows: 'Some text\n- ' },
    { rule: 'with the caret elsewhere the empty bullet stays visible and the text above stays prose', precedent: 'EtherPK', before: 'x|\n\nSome text\n- ', shows: 'x\n\nSome text\n- ' },
    { rule: 'a lone - or -- typed under prose restyles nothing', precedent: 'EtherPK', before: 'Some text\n--|', shows: 'Some text\n--' },
    { rule: 'a lone = typed under prose restyles nothing: the start of ==highlight==', precedent: 'EtherPK', before: 'Some text\n=|', shows: 'Some text\n=' },
    { rule: 'a --- under a GFM table is a rule after the table, as GFM renderers draw it', precedent: 'CommonMark', before: '| a | b |\n| - | - |\n| 1 | 2 |\n---\n\nx§', caret: '§', shows: '| a | b |\n| - | - |\n| 1 | 2 |\n────\n\nx' },
    { rule: 'a rule after another list marker is kept as typed, like the marker', precedent: 'EtherPK', before: '* ---\n\n1. ---\n\nx|', shows: '* ---\n\n1. ---\n\nx' },
    { rule: 'a --- the editor’s fence scan places inside a code block stays code', precedent: 'EtherPK', before: '```\n ```\n---\n```\n\nx|', shows: '```\n ```\n---\n```\n\nx' },
    { rule: 'the body keeps its formatting while a frontmatter opener is still being typed', precedent: 'EtherPK', before: '---\ntitle: A|\n\n# H', shows: '---\ntitle: A\n\n<h1>H</h1>' },
])

// ── Editor Content Rules → Standard prose → A mark across a line break ───────────────────────

// A paragraph's later lines lose their leading whitespace (CommonMark: the paragraph's raw content
// is its lines with initial spaces removed), and a quote's `>` is its container, not its text. So a
// mark over a soft line break starts the next line at its text. Over the indent it was drawn inside
// the prefix the content clamp lifts out of the flow, painted over the start of the text.
presentationTable('a mark that runs onto the next line starts that line at its text', [
    { rule: 'inline code over a bullet’s soft line break starts the continuation at its text, not its indent', precedent: 'CommonMark', before: '- a `b\n  c` d\n- x|', shows: '- a <code>b</code>\n  <code>c</code> d\n- x' },
    { rule: 'the same for a continuation indented past the content column', precedent: 'CommonMark', before: '   - a `b\n      c` d\n- x|', shows: '   - a <code>b</code>\n      <code>c</code> d\n- x' },
    { rule: 'the same for an indented line of a prose paragraph', precedent: 'CommonMark', before: 'Some `code\n   more` text\n\nx|', shows: 'Some <code>code</code>\n   <code>more</code> text\n\nx' },
    { rule: 'a line in the middle is covered from its text to its end', precedent: 'CommonMark', before: '- a `b\n  c\n  d` e\n- x|', shows: '- a <code>b</code>\n  <code>c</code>\n  <code>d</code> e\n- x' },
    { rule: 'strikethrough does the same', precedent: 'CommonMark', before: '- a ~~b\n  c~~ d\n- x|', shows: '- a <s>b</s>\n  <s>c</s> d\n- x' },
    { rule: 'highlight does the same', precedent: 'CommonMark', before: '- a ==b\n  c== d\n- x|', shows: '- a <mark>b</mark>\n  <mark>c</mark> d\n- x' },
    { rule: 'a link’s label does the same', precedent: 'CommonMark', before: '- see [a long\n  label](https://example.com) here\n- x|', shows: '- see <a>a long</a>\n  <a>label</a> here\n- x', spec: markdownLinkSpec },
    { rule: 'a quoted line starts after its >', precedent: 'CommonMark', before: '> a `b\n> c` d|', shows: 'a <code>b</code>\n> <code>c`</code> d' },
    // Four spaces in, a `>` cannot open a quote inside a paragraph: it is the paragraph's text.
    { rule: 'a > the parser reads as text is covered as text', precedent: 'CommonMark', before: 'Some `code\n    > more` text\n\nx|', shows: 'Some <code>code</code>\n    <code>> more</code> text\n\nx' },
    // CommonMark reads the line as the paragraph's text; the outline reads a bullet, whose marker the
    // content clamp lifts with its indent, so the mark starts after the marker.
    { rule: 'a later line the outline reads as a bullet starts after its marker', precedent: 'EtherPK', before: '- a `b\n        - c` d\n- x|', shows: '- a <code>b</code>\n        - <code>c</code> d\n- x' },
])

// ── Editor Content Rules → Inline HTML ───────────────────────────────────────────────────────

// An element of the set inline-html.ts draws, written inside a line: its text drawn as the element,
// its tags hidden off the caret's line as a mark's markers are. Shown here as the element around
// its text; on the caret's line the raw tags stay, outside the element's own.
presentationTable('inline HTML is drawn as the element it describes', [
    { rule: 'a styled element draws its text and hides its tags off the caret’s line', precedent: 'Logseq', before: '- a <span style="color: red">red</span> b\n- x|', shows: '- a <span>red</span> b\n- x', spec: inlineHtmlSpec },
    { rule: 'the caret’s line shows the tags as typed, around the drawn text', precedent: 'EtherPK', before: '- a <u>under</u>|', shows: '- a <u><u>under</u></u>', spec: inlineHtmlSpec },
    { rule: 'nested elements each draw', precedent: 'Logseq', before: '<b>x <i>y</i></b>\n\nz|', shows: '<b>x <i>y</i></b>\n\nz', spec: inlineHtmlSpec },
    { rule: 'an unclosed tag stays the text it is', precedent: 'EtherPK', before: 'a <b>b\n\nx|', shows: 'a <b>b\n\nx', spec: inlineHtmlSpec },
    { rule: 'an element outside the set stays the text it is', precedent: 'EtherPK', before: '<abbr>x</abbr> y\n\nz|', shows: '<abbr>x</abbr> y\n\nz', spec: inlineHtmlSpec },
    { rule: 'a line that is only HTML stays the text it is', precedent: 'EtherPK', before: '<div>x</div>\n\ny|', shows: '<div>x</div>\n\ny', spec: inlineHtmlSpec },
    { rule: 'a tag in inline code is code', precedent: 'CommonMark', before: 'a `<b>x</b>`\n\ny|', shows: 'a `<b>x</b>`\n\ny', spec: inlineHtmlSpec },
    { rule: 'a <br> off the caret’s line breaks the line', precedent: 'Logseq', before: '- a<br>b\n- x|', shows: '- a↵b\n- x', spec: inlineHtmlSpec },
    { rule: 'a <br> on the caret’s line is shown as typed', precedent: 'EtherPK', before: '- a<br>b|', shows: '- a<br>b', spec: inlineHtmlSpec },
    { rule: 'an element over two lines hides each tag by its own line', precedent: 'EtherPK', before: '<b>a\nb|</b>\n\nx', shows: '<b>a</b>\n<b>b</b></b>\n\nx', spec: inlineHtmlSpec },
])

describe('a link to a file says what kind of file it is', () => {
    it.each([
        { rule: 'its extension, with the period', precedent: 'EtherPK', ref: '../assets/guide.a1b2c3d4.pdf', shows: '.pdf' },
        { rule: 'a link to a page of it reads the same', precedent: 'EtherPK', ref: '../assets/guide.a1b2c3d4.pdf#page=4', shows: '.pdf' },
        { rule: 'in lower case, however the file is named', precedent: 'EtherPK', ref: '../assets/GUIDE.a1b2c3d4.PDF', shows: '.pdf' },
        { rule: 'nothing when the file has no extension', precedent: 'EtherPK', ref: '../assets/notes', shows: null },
    ])('$rule ($precedent)', ({ ref, shows }) => {
        expect(assetExtension(ref)).toBe(shows)
    })

    it('ahead of its actions, whether or not the caret is on the line (EtherPK)', () => {
        const widgetsOf = (fixture: string) => {
            const { state } = editorFixture(fixture, { extensions: [markdownWithCodeHighlight()] })
            return hiddenSyntaxPieces(assetLinkSpec, state, [{ from: 0, to: state.doc.length }])
                .filter((d) => d.from === d.to)
                .sort((a, b) => a.from - b.from || a.value.startSide - b.value.startSide)
                .map((d) => (d.value.spec as { widget: object }).widget.constructor.name)
        }
        const order = ['AssetExtensionWidget', 'AssetActionsWidget']
        expect(widgetsOf('- [Guide](../assets/guide.a1b2c3d4.pdf)\n- other|')).toEqual(order)
        expect(widgetsOf('- [Gui|de](../assets/guide.a1b2c3d4.pdf)\n- other')).toEqual(order)
    })
})

// ── Editor Content Rules → Fenced Code Blocks → Presentation ─────────────────────────────────

// The markdown parser reads the text as CommonMark, the outline and the fence scan read it as EtherPK
// does (ADR 0067), and on foreign text they can disagree: a child bullet indented four columns or more
// past its parent's content column is, to CommonMark, a lazy continuation of the parent's paragraph,
// and its fences the delimiters of a code span. The editor shows the block, so the parser's inline
// reading draws nothing inside it.
// A file link reads as its label off the caret's line and shows its source on it, as a markdown link
// does. Hidden by `assetLinkSpec` (augmentations/asset-link.ts); the click rule is `assetClickCommand`.
presentationTable('a link to a file reads as its label off the caret', [
    { rule: 'off the caret: its label', precedent: 'Obsidian', spec: assetLinkSpec, before: '- [Guide](../assets/guide.a1b2c3d4.pdf)\n- other|', shows: '- Guide\n- other' },
    { rule: 'the bang an import wrote hides too', precedent: 'EtherPK', spec: assetLinkSpec, before: '- ![Guide.pdf](../assets/guide.a1b2c3d4.pdf)\n- other|', shows: '- Guide.pdf\n- other' },
    { rule: 'on the caret’s line: its source', precedent: 'Obsidian', spec: assetLinkSpec, before: '- [Gui|de](../assets/guide.a1b2c3d4.pdf)\n- other', shows: '- [Guide](../assets/guide.a1b2c3d4.pdf)\n- other' },
    { rule: 'a label with nothing to read stays as written', precedent: 'EtherPK', spec: assetLinkSpec, before: '- [](../assets/guide.a1b2c3d4.pdf)\n- [ ](../assets/guide.a1b2c3d4.pdf)\n- other|', shows: '- [](../assets/guide.a1b2c3d4.pdf)\n- [ ](../assets/guide.a1b2c3d4.pdf)\n- other' },
    { rule: 'a picture’s size hint hides with the source', precedent: 'EtherPK', spec: assetLinkSpec, caret: '¦', before: 'see ![chart|300](../assets/chart.a1b2c3d4.png) here\n\nother¦', shows: 'see chart here\n\nother' },
    { rule: 'an escaped bracket is not a link', precedent: 'CommonMark', spec: assetLinkSpec, before: '\\[Guide](../assets/guide.a1b2c3d4.pdf)\n\nother|', shows: '\\[Guide](../assets/guide.a1b2c3d4.pdf)\n\nother' },
    { rule: 'a wikilink’s brackets are not a link’s', precedent: 'EtherPK', spec: assetLinkSpec, before: '[[Garden]](../assets/guide.a1b2c3d4.pdf)\n\nother|', shows: '[[Garden]](../assets/guide.a1b2c3d4.pdf)\n\nother' },
    { rule: 'on a line of a code block the editor shows: as written', precedent: 'EtherPK', spec: assetLinkSpec, before: '- a\n        - ```\n          see [Garden](../assets/guide.a1b2c3d4.pdf)\n\n          more\n          ```\n- other|', shows: '- a\n        - ```\n          see [Garden](../assets/guide.a1b2c3d4.pdf)\n\n          more\n          ```\n- other' },
    { rule: 'in frontmatter: as written', precedent: 'EtherPK', spec: assetLinkSpec, before: '---\ncover: "[Guide](../assets/guide.a1b2c3d4.pdf)"\n---\n- other|', shows: '---\ncover: "[Guide](../assets/guide.a1b2c3d4.pdf)"\n---\n- other' },
    { rule: 'a label over a soft line break hides off the caret', precedent: 'EtherPK', spec: assetLinkSpec, before: '- [Garden\n  guide](../assets/guide.a1b2c3d4.pdf) tail\n- other|', shows: '- Garden\n  guide tail\n- other' },
    { rule: 'and shows with the caret on either of its lines', precedent: 'EtherPK', spec: assetLinkSpec, before: '- [Garden\n  gui|de](../assets/guide.a1b2c3d4.pdf) tail\n- other', shows: '- [Garden\n  guide](../assets/guide.a1b2c3d4.pdf) tail\n- other' },
])

presentationTable('a code block the editor shows takes no inline formatting from the parser', [
    { rule: 'a bullet indented past its parent’s content column keeps its code block: fences shown, nothing inline code', precedent: 'EtherPK', before: '- a\n  - b\n        - ```\n          code\n          ```\n- x|', shows: '- a\n  - b\n        - ```\n          code\n          ```\n- x' },
    // The parser pairs the opener with the run inside the line and reads what follows as prose.
    { rule: 'a mark the parser finds after a backtick run inside such a block is code too', precedent: 'EtherPK', before: '- a\n        - ```\n          x ``` ~~y~~\n          ```\n- x|', shows: '- a\n        - ```\n          x ``` ~~y~~\n          ```\n- x' },
    { rule: 'the same block on the grid, which the parser reads as a fence as well', precedent: 'CommonMark', before: '- a\n  - b\n    - ```\n      code\n      ```\n- x|', shows: '- a\n  - b\n    - ```\n      code\n      ```\n- x' },
    // The panel's reading (outliner-context.ts, visibleFencedBlocks): a bare fence under the caret in an
    // unbalanced document is a half-typed opener, so the lines after it pair among themselves.
    { rule: 'a half-typed fence under the caret is text, and the block the panel draws below it takes no marks', precedent: 'EtherPK', before: '```|\na ~~b~~ c\n```\nd ~~e~~ f\n```', shows: '```\na ~~b~~ c\n```\nd ~~e~~ f\n```' },
])

// ── Editor Content Rules → Outliner Block Groups → Guide threads ─────────────────────────────

/**
 * The guide threads for a document, as `parent→last`, 0-based lines, with ` panel` where the thread
 * runs on to the bottom of a quote's panel rather than stopping at the text of its last line, and
 * ` player` where it runs on to the bottom of the audio or video player under that line.
 */
function guides(fixture: string): string[] {
    const { state } = editorFixture(fixture, { extensions: [markdownWithCodeHighlight()] })
    return guideThreadsFor(state).map((thread) => `${thread.parent}→${thread.last}${thread.toPanel() ? ' panel' : ''}${thread.toPlayer() ? ' player' : ''}`)
}

describe('a guide thread reaches the bottom of a player that ends its tree', () => {
    const AUDIO = '![clip](../assets/clip.a1b2c3d4.m4a)'
    const VIDEO = '![clip](../assets/clip.a1b2c3d4.webm)'
    const rows: { rule: string; precedent: Rule['precedent']; before: string; threads: string[] }[] = [
        { rule: 'a tree ending in an audio recording runs its threads to the bottom of the player', precedent: 'EtherPK', before: `- Test\n  - Test\n    - ${AUDIO}|`, threads: ['0→2 player', '1→2 player'] },
        { rule: 'a video too', precedent: 'EtherPK', before: `- Test\n  - ${VIDEO}|`, threads: ['0→1 player'] },
        { rule: 'a recording in the last child’s soft lines too', precedent: 'EtherPK', before: `- a\n  - b\n    ${AUDIO}|`, threads: ['0→2 player'] },
        { rule: 'a task that is a recording too', precedent: 'EtherPK', before: `- a\n  - [ ] ${AUDIO}|`, threads: ['0→1 player'] },
        { rule: 'a recording in the middle of a tree changes nothing', precedent: 'Logseq', before: `- Test\n  - ${AUDIO}\n  - Test|`, threads: ['0→2'] },
        { rule: 'a picture is drawn in its own row, so the thread stops at that row as before', precedent: 'Logseq', before: '- Test\n  - ![pic](../assets/pic.a1b2c3d4.png)|', threads: ['0→1'] },
        { rule: 'a link to a recording among other words has no player', precedent: 'EtherPK', before: `- Test\n  - hear ${AUDIO} now|`, threads: ['0→1'] },
        { rule: 'a recording written in a code block is code', precedent: 'EtherPK', before: `- Test\n  - code\n    \`\`\`\n    ${AUDIO}\n    \`\`\`|`, threads: ['0→4'] },
        { rule: 'a top-level recording has no parent thread, and gets none of its own', precedent: 'EtherPK', before: `- Test\n- ${AUDIO}|`, threads: [] },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(guides(row.before)).toEqual(row.threads)
        })
    }
})

describe('a guide thread reaches the bottom of a quote that ends its tree', () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; threads: string[] }[] = [
        { rule: 'a tree ending in a quote bullet runs its threads to the panel’s bottom', precedent: 'Logseq', before: '- Test\n  - Test\n    - > Test|', threads: ['0→2 panel', '1→2 panel'] },
        { rule: 'a multiline quote too', precedent: 'Logseq', before: '- Test\n  - Test\n    - > one\n      > two|', threads: ['0→3 panel', '1→3 panel'] },
        { rule: 'a quote in the last child’s soft lines too', precedent: 'Logseq', before: '- a\n  - b\n    > quoted|', threads: ['0→2 panel'] },
        { rule: 'a quote in the middle of a tree changes nothing', precedent: 'Logseq', before: '- Test\n  - Test\n    - Test\n    - > Test\n    - Test\n  - Test|', threads: ['0→5', '1→4'] },
        { rule: 'a top-level quote bullet, last in its group, gets its own thread down the panel', precedent: 'EtherPK', before: '- Test\n  - Test\n- > Test\n  > Test multiline|', threads: ['0→1', '2→3 panel'] },
        { rule: 'a one-line top-level quote bullet too', precedent: 'EtherPK', before: '- Test\n  - Test\n- > Test|', threads: ['0→1', '2→2 panel'] },
        { rule: 'a top-level bullet whose soft lines end in a quote too', precedent: 'EtherPK', before: '- note\n  > quoted|', threads: ['0→1 panel'] },
        { rule: 'the last in its group, a blank line below it', precedent: 'EtherPK', before: '- a\n- > q\n\n- b|', threads: ['1→1 panel'] },
        { rule: 'a top-level quote bullet with a sibling below gets none: the thread would run to the sibling’s dot', precedent: 'EtherPK', before: '- > Test\n- next|', threads: [] },
        { rule: 'a top-level bullet ending in plain text gets none', precedent: 'Logseq', before: '- a\n  more|', threads: [] },
        { rule: 'a tree ending in a quote with a sibling tree below it still reaches the panel', precedent: 'Logseq', before: '- a\n  - > q\n- b|', threads: ['0→1 panel'] },
        { rule: 'an indented soft blank keeps the sibling below in the same group', precedent: 'EtherPK', before: '- > q\n  \n- b|', threads: [] },
        { rule: 'a quote that is not the block’s last content gets none', precedent: 'EtherPK', before: '- > q\n  \n  plain|', threads: [] },
        { rule: 'a heading below ends the group, so the quote bullet is its last', precedent: 'EtherPK', before: '- > q\n# H\n- b|', threads: ['0→0 panel'] },
        { rule: 'a quote bullet under a heading has no parent thread either, so it gets its own', precedent: 'EtherPK', before: '# Title\n- > q|', threads: ['1→1 panel'] },
        { rule: 'an indented bullet with no parent bullet (under prose) too', precedent: 'EtherPK', before: 'Para\n\n  - > q|', threads: ['2→2 panel'] },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(guides(row.before)).toEqual(row.threads)
        })
    }
})

describe('a guide thread runs beside a soft line at the end of its branch', () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; threads: string[] }[] = [
        { rule: 'Shift+Enter at the end of the last child: the parent’s thread reaches the new soft line', precedent: 'Logseq', before: '- p\n  - c1\n    |', threads: ['0→2'] },
        { rule: 'with another tree below it too', precedent: 'Logseq', before: '- p\n  - c1\n    |\n- q', threads: ['0→2'] },
        { rule: 'a Ctrl+Enter split, a bare empty line, still cuts it', precedent: 'EtherPK', before: '- p\n  - c1\n|\n- q', threads: ['0→1'] },
        { rule: 'a whitespace line short of the content column is prose and gets no thread beside it', precedent: 'EtherPK', before: '- p\n  - c1\n   |\n- q', threads: ['0→1'] },
        { rule: 'after a quote, the threads run on past its panel to the soft line', precedent: 'Logseq', before: '- Test\n  - Test\n    - > Test\n      |', threads: ['0→3', '1→3'] },
        // That thread is drawn for the panel alone: a childless bullet draws no thread beside its soft lines.
        { rule: 'a top-level quote bullet’s own thread stays beside its panel', precedent: 'EtherPK', before: '- note\n  > quoted\n  |', threads: ['0→1 panel'] },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(guides(row.before)).toEqual(row.threads)
        })
    }
})

// ── Editor Content Rules → Outliner Block Groups → Keyboard rules ─────────────────────────────

table('Enter creates, never escapes (ADR 0019)', [
    { rule: 'a sibling at the same indent', precedent: 'Logseq', before: '- a|', key: 'Enter', after: '- a\n- |' },
    { rule: 'a sibling even on an empty bullet', precedent: 'EtherPK', before: '- |', key: 'Enter', after: '- \n- |' },
    { rule: 'a sibling keeps the nesting indent', precedent: 'Logseq', before: '- a\n  - b|', key: 'Enter', after: '- a\n  - b\n  - |' },
    { rule: 'at the end of a bullet with children, a new first child', precedent: 'Logseq', before: '- a|\n  - b', key: 'Enter', after: '- a\n  - |\n  - b' },
    { rule: 'mid-line splits the text onto the new sibling', precedent: 'Logseq', before: '- a|b', key: 'Enter', after: '- a\n- |b' },
    { rule: 'a task begets an unchecked task', precedent: 'Logseq', before: '- [ ] a|', key: 'Enter', after: '- [ ] a\n- [ ] |' },
    { rule: 'a done task begets an unchecked task', precedent: 'Logseq', before: '- [x] a|', key: 'Enter', after: '- [x] a\n- [ ] |' },
])

table('Enter on a Continuation Line splits the block there', [
    { rule: 'the caret’s line and everything after it become a new sibling block', precedent: 'Logseq', before: '- a\n  so|ft', key: 'Enter', after: '- a\n  so\n- |ft' },
    { rule: 'at the start of the line the whole line becomes the new block', precedent: 'Logseq', before: '- a\n  |soft', key: 'Enter', after: '- a\n- |soft' },
    { rule: 'a blank continuation becomes a new empty block', precedent: 'EtherPK', before: '- a\n  |', key: 'Enter', after: '- a\n- |' },
    { rule: 'at the end of the last continuation a new empty sibling opens', precedent: 'Logseq', before: '- a\n  soft|', key: 'Enter', after: '- a\n  soft\n- |' },
    { rule: 'with children the split-off block is the first child (ADR 0019)', precedent: 'Logseq', before: '- a\n  so|ft\n  - c', key: 'Enter', after: '- a\n  so\n  - |ft\n  - c' },
    { rule: 'at the end of the last continuation with children, a new first child', precedent: 'Logseq', before: '- a\n  soft|\n  - c', key: 'Enter', after: '- a\n  soft\n  - |\n  - c' },
    { rule: 'trailing continuation lines travel with the new block', precedent: 'EtherPK', before: '- a\n  so|ft\n  more', key: 'Enter', after: '- a\n  so\n- |ft\n  more' },
    { rule: 'travelling lines re-clamp when the new block sits deeper, fences as a unit', precedent: 'EtherPK', before: '- a\n  so|ft\n  ```\n  x\n  ```\n  - c', key: 'Enter', after: '- a\n  so\n  - |ft\n    ```\n    x\n    ```\n  - c' },
    { rule: 'the new block inherits the kind, unchecked', precedent: 'Logseq', before: '- [x] a\n  so|ft', key: 'Enter', after: '- [x] a\n  so\n- [ ] |ft' },
    { rule: 'a nested block splits at its own depth', precedent: 'Logseq', before: '- a\n  - b\n    so|ft', key: 'Enter', after: '- a\n  - b\n    so\n  - |ft' },
    { rule: 'the first child follows the existing children’s indent, on foreign text too', precedent: 'Logseq', before: '- a\n  so|ft\n    - c', key: 'Enter', after: '- a\n  so\n    - |ft\n    - c' },
    { rule: 'a caret parked in extra indent splits the whole line off', precedent: 'EtherPK', before: '- a\n    |soft', key: 'Enter', after: '- a\n- |soft' },
    // A continuation after the block's children (a paragraph after a sublist, as CommonMark and other
    // tools write it) belongs to the block whose content column it sits at, not to the child above it.
    { rule: 'after the children, the new block is the next sibling of the owner', precedent: 'CommonMark', before: '- a\n  - b\n  trailing|', key: 'Enter', after: '- a\n  - b\n  trailing\n- |' },
    { rule: 'after the children, the split carries the rest of the branch', precedent: 'EtherPK', before: '- a\n  - b\n  trai|ling\n  more', key: 'Enter', after: '- a\n  - b\n  trai\n- |ling\n  more' },
])

table('Shift+Enter is the soft line', [
    { rule: 'on a continuation line it is another continuation at the floor, not the line’s own indent', precedent: 'Logseq', before: '- a\n    so|ft', key: 'Shift-Enter', after: '- a\n    so\n  |ft' },

    { rule: 'a continuation at the content column', precedent: 'Logseq', before: '- a|', key: 'Shift-Enter', after: '- a\n  |' },
    { rule: 'the content column follows the nesting', precedent: 'Logseq', before: '  - a|', key: 'Shift-Enter', after: '  - a\n    |' },
    { rule: 'a task continuation clamps to the fixed marker width, not the checkbox (ADR 0020)', precedent: 'EtherPK', before: '- [ ] a|', key: 'Shift-Enter', after: '- [ ] a\n  |' },
    { rule: 'a continuation after the children gets another at the owner’s floor', precedent: 'EtherPK', before: '- a\n  - b\n  trailing|', key: 'Shift-Enter', after: '- a\n  - b\n  trailing\n  |' },
])

// A line break typed over a text selection replaces it, as any typed character does, and the break is
// then the one the key makes at a caret: Enter splits the block, Shift+Enter opens a soft line. A
// plain newline over the selection put the rest of the line at the margin, outside the block.
table('Enter over a text selection deletes it, then acts as at the caret', [
    { rule: 'a word selected in a bullet goes, and the block splits there', precedent: 'Obsidian', before: '- a «wo»rd b', key: 'Enter', after: '- a\n- |rd b' },
    { rule: '…selected right to left too', precedent: 'Obsidian', before: '- a »wo«rd b', key: 'Enter', after: '- a\n- |rd b' },
    { rule: 'a selection to the line’s end leaves a new empty sibling', precedent: 'Obsidian', before: '- a word« b»', key: 'Enter', after: '- a word\n- |' },
    { rule: 'a selection of the whole content leaves the block empty, with a sibling after it', precedent: 'Obsidian', before: '- «a»', key: 'Enter', after: '- \n- |' },
    { rule: 'a nested bullet splits at its own depth', precedent: 'Obsidian', before: '- x\n  - a «wo»rd', key: 'Enter', after: '- x\n  - a\n  - |rd' },
    { rule: 'a task begets an unchecked task', precedent: 'Logseq', before: '- [x] a «wo»rd', key: 'Enter', after: '- [x] a\n- [ ] |rd' },
    { rule: 'at the end of a bullet with children, a new first child', precedent: 'Logseq', before: '- a «b»\n  - c', key: 'Enter', after: '- a\n  - |\n  - c' },
    { rule: 'on a continuation line the block splits there', precedent: 'Logseq', before: '- a\n  so«ft» x', key: 'Enter', after: '- a\n  so\n- | x' },
    { rule: 'across one block’s lines the lines join, then the block splits at the join', precedent: 'Obsidian', before: '- a «b\n  c» d', key: 'Enter', after: '- a\n- | d' },
    { rule: 'in code it is a newline at the fence column', precedent: 'VS Code', before: '- a\n  ```\n  c«od»e\n  ```', key: 'Enter', after: '- a\n  ```\n  c\n  |e\n  ```' },
    { rule: 'in prose it is the plain newline', precedent: 'VS Code', before: 'pro«se» x', key: 'Enter', after: 'pro\n|x' },
    { rule: 'Shift+Enter over a word in a bullet opens a soft line at the content column', precedent: 'Logseq', before: '- a «wo»rd', key: 'Shift-Enter', after: '- a \n  |rd' },
    { rule: 'Shift+Enter over a word on a continuation line opens another at the floor', precedent: 'Logseq', before: '- a\n  so«ft» x', key: 'Shift-Enter', after: '- a\n  so\n  | x' },
    { rule: 'Shift+Enter in code is a newline at the fence column', precedent: 'VS Code', before: '- a\n  ```\n  c«od»e\n  ```', key: 'Shift-Enter', after: '- a\n  ```\n  c\n  |e\n  ```' },
    { rule: '…across one block’s lines, selected right to left too', precedent: 'Obsidian', before: '- a »b\n  c« d', key: 'Enter', after: '- a\n- | d' },
    // On a code line the indent and a `- ` are code, so a range over them goes as any code does.
    { rule: 'in code a range over the line’s own indent goes too, and what is left of the indent is kept', precedent: 'VS Code', before: '- a\n  ```\n    «  de»ep\n  ```', key: 'Enter', after: '- a\n  ```\n  \n    |ep\n  ```' },
    { rule: 'in code a bullet-shaped range is code', precedent: 'CommonMark', before: '- a\n  ```\n  «- »x\n  ```', key: 'Enter', after: '- a\n  ```\n  \n  |x\n  ```' },
    { rule: 'a fence-like line inside a longer fence is code', precedent: 'CommonMark', before: '- a\n  ````\n  ```p«y»\n  ````', key: 'Enter', after: '- a\n  ````\n  ```p\n  |\n  ````' },
    // In the frontmatter the key is YAML's: after a bare key the value goes one level in.
    { rule: 'in the frontmatter, Enter as the frontmatter has it at the caret', precedent: 'EtherPK', before: '---\nkey: «value»\n---\n- a', key: 'Enter', after: '---\nkey: \n  |\n---\n- a' },
])

// A range from the margin over a bullet's marker and all of its text, then Enter: CodeMirror's newline
// replaces the line, and the child below is left after a blank line with no parent. Typing over the same
// range does the same. Both are open.
describe('Enter over a range that takes a bullet’s marker (known bug)', () => {
    it.fails('leaves the child with a parent', () => {
        const lines = press('«- a b»\n  - c\n- d', 'Enter').replace('|', '').split('\n')
        const child = lines.indexOf('  - c')
        expect(lines[child - 1]).toMatch(/^- /)
    })
})

describe('Enter over a text selection is one edit (EtherPK)', () => {
    it('one undo brings back the selected text and the block as it was', () => {
        const editor = editorFixture('- a «wo»rd b')
        editor.key('Enter')
        expect(editor.text()).toBe('- a\n- rd b')
        editor.key('Mod-z')
        expect(editor.text()).toBe('- a word b')
    })
})

// A line under a bullet is its continuation only once its indent reaches the bullet's content
// column, and then whether the bullet is directly above it or the outline reaches it across a soft
// line or a `*` item (continuationColumn, outliner.ts). The caret clamp, the highlight and the
// drawing read it so, and the joining, outdenting and moving keys read it the same way.
table('a line under a bullet is its continuation once it reaches the content column', [
    { rule: 'Backspace at a bullet below a line short of the column is refused, as below prose', precedent: 'EtherPK', before: '- a\n x\n- |b', key: 'Backspace', after: '- a\n x\n- |b' },
    { rule: 'Delete never pulls a line short of the column up into the bullet', precedent: 'EtherPK', before: '- a|\n x', key: 'Delete', after: '- a|\n x' },
    { rule: 'Shift+Tab on a line short of the column outdents it like prose', precedent: 'VS Code', before: '- a\n |x', key: 'Shift-Tab', after: '- a\n|x' },
    { rule: 'Alt+Up moves a prose line past a line short of the column, which is prose too', precedent: 'VS Code', before: '- a\n x\ny|', key: 'Alt-ArrowUp', after: '- a\ny|\n x' },
    { rule: 'a line nested under a soft line is the bullet’s continuation: Backspace merges onto it', precedent: 'Logseq', before: '- a\n  cont\n    deeper\n- |b', key: 'Backspace', after: '- a\n  cont\n    deeper|b' },
    { rule: '…Delete pulls it up like any continuation', precedent: 'Logseq', before: '- a\n  cont|\n    deeper', key: 'Delete', after: '- a\n  cont|deeper' },
    { rule: '…Enter splits the block there', precedent: 'Logseq', before: '- a\n  cont\n    dee|per', key: 'Enter', after: '- a\n  cont\n    dee\n- |per' },
    { rule: '…as it does under a `*` item', precedent: 'Logseq', before: '- a\n  * one\n    * t|wo', key: 'Enter', after: '- a\n  * one\n    * t\n- |wo' },
    { rule: '…Mod+Enter leaves from it as from any continuation', precedent: 'EtherPK', before: '- a\n  cont\n    dee|per', key: 'Mod-Enter', after: '- a\n  cont\n    dee\n|per' },
    { rule: '…and Alt+Up never moves a prose line in beside it', precedent: 'EtherPK', before: '- a\n  cont\n    deeper\ny|', key: 'Alt-ArrowUp', after: '- a\n  cont\n    deeper\ny|' },
])

// A block whose fence opens on the bullet line (form 1, `- ```py`) owns the lines after its closer
// exactly as a block whose fence opens below the bullet (form 2) does, and every row here is its
// form-2 twin's result. The keys measure merges, splits and moves against the form-1 bullet, which
// owns those lines, never against its parent.
table('a form-1 block owns the lines after its closer, as a form-2 block does', [
    { rule: 'Backspace at a bullet below its continuation is refused when a child would be stranded', precedent: 'EtherPK', before: '- ```py\n  code\n  ```\n    after\n  - |b\n    - c', key: 'Backspace', after: '- ```py\n  code\n  ```\n    after\n  - |b\n    - c' },
    { rule: '…at the content column too', precedent: 'EtherPK', before: '- ```py\n  code\n  ```\n  after\n  - |b\n    - c', key: 'Backspace', after: '- ```py\n  code\n  ```\n  after\n  - |b\n    - c' },
    { rule: '…and at an empty bullet with a child', precedent: 'EtherPK', before: '- ```py\n  code\n  ```\n    after\n  - |\n    - c', key: 'Backspace', after: '- ```py\n  code\n  ```\n    after\n  - |\n    - c' },
    { rule: 'Delete at the end of its soft line never splices the next bullet in', precedent: 'EtherPK', before: '- ```py\n  code\n  ```\n  after|\n  - b\n    - c', key: 'Delete', after: '- ```py\n  code\n  ```\n  after|\n  - b\n    - c' },
    { rule: 'Enter on its continuation splits the block at the form-1 bullet’s level', precedent: 'Logseq', before: '- p\n  - ```py\n    code\n    ```\n      af|ter\n  - q\n    - r', key: 'Enter', after: '- p\n  - ```py\n    code\n    ```\n      af\n  - |ter\n  - q\n    - r' },
    { rule: 'a block merged onto its continuation keeps its soft lines at the content column', precedent: 'Logseq', before: '- ```py\n  code\n  ```\n    after\n- |b\n  soft', key: 'Backspace', after: '- ```py\n  code\n  ```\n    after|b\n  soft' },
    { rule: 'Alt+Up from its soft line moves the form-1 bullet’s branch, not its parent’s', precedent: 'Logseq', before: '- o\n- p\n  - ```py\n    code\n    ```\n    after|', key: 'Alt-ArrowUp', after: '- o\n- ```py\n  code\n  ```\n  after|\n- p' },
    // The form-1 bullet is a sibling like any other: a move over it carries its whole code block.
    { rule: 'Alt+Up past a form-1 sibling jumps its whole block and never deletes it', precedent: 'Logseq', before: '- a\n- ```py\n  code\n  ```\n- |c', key: 'Alt-ArrowUp', after: '- a\n- |c\n- ```py\n  code\n  ```' },
    { rule: '…with its soft lines', precedent: 'Logseq', before: '- a\n- ```py\n  ```\n  soft\n- |c', key: 'Alt-ArrowUp', after: '- a\n- |c\n- ```py\n  ```\n  soft' },
    { rule: 'Tab nests a bullet under a form-1 sibling', precedent: 'Logseq', before: '- a\n  - ```py\n    code\n    ```\n  - |c', key: 'Tab', after: '- a\n  - ```py\n    code\n    ```\n    - |c' },
    { rule: 'deleting the blocks after it lands the caret at the end of its line, as for any previous sibling', precedent: 'Logseq', before: '- a\n- ```py\n  x\n  ```\n«- b\n- c»', key: 'Backspace', after: '- a\n- ```py|\n  x\n  ```' },
    { rule: 'Tab on the opener nests the form-1 branch under its previous sibling, fence and all', precedent: 'Logseq', before: '- a\n- |```py\n  x\n  ```', key: 'Tab', after: '- a\n  - |```py\n    x\n    ```' },
    { rule: 'Mod+Shift+Enter over a range from the opener into its code is refused too', precedent: 'EtherPK', before: '- «```py\n  co»de\n  ```', key: 'Mod-Shift-Enter', after: '- «```py\n  co»de\n  ```' },
    // A task marker moves the fence off the content column, where its closer no longer pairs with it.
    { rule: 'Mod+Shift+Enter on the form-1 opener is refused: a task’s fence cannot open on its line', precedent: 'EtherPK', before: '- |```py\n  code\n  ```', key: 'Mod-Shift-Enter', after: '- |```py\n  code\n  ```' },
    { rule: 'Mod+Shift+Enter makes its soft line a task one level under the form-1 bullet', precedent: 'Logseq', before: '- a\n  - ```py\n    code\n    ```\n    aft|er', key: 'Mod-Shift-Enter', after: '- a\n  - ```py\n    code\n    ```\n    - [ ] aft|er' },
])

// A fence written inside the frontmatter is YAML text, whatever it looks like: never a form-1 bullet
// the body's first bullets could take for a parent or a sibling.
table('a bullet-shaped fence in the frontmatter is YAML, never a bullet', [
    { rule: 'Alt+Up on the body’s first bullet is consumed: the frontmatter holds no sibling', precedent: 'EtherPK', before: '---\n- ```\n  ```\n---\n- b|', key: 'Alt-ArrowUp', after: '---\n- ```\n  ```\n---\n- b|' },
    { rule: '…and Tab is refused: nothing to nest under', precedent: 'EtherPK', before: '---\n- ```\n  ```\n---\n- b|', key: 'Tab', after: '---\n- ```\n  ```\n---\n- b|' },
])

// A fence-like line in the frontmatter is YAML text, so its indent is the YAML's to edit. A block
// scalar's `|` is the fixture's caret marker, so these rows take another.
table('a fence-like line in the frontmatter is YAML text', [
    { rule: 'Delete in its indent removes a space', precedent: 'EtherPK', before: '---\ndesc: |\n¦  ```\n  x\n  ```\n---\nbody', key: 'Delete', after: '---\ndesc: |\n¦ ```\n  x\n  ```\n---\nbody' },
    { rule: 'Delete at the end of the closing delimiter never pulls the body’s first fence up', precedent: 'EtherPK', before: '---\na: 1\n---¦\n```\nx\n```', key: 'Delete', after: '---\na: 1\n---¦\n```\nx\n```' },
], { caret: '¦' })

// A block scalar's `|` is the fixture's caret marker, so this row takes another.
it('Alt-ArrowUp: …nor when the fence sits in a block scalar (EtherPK)', () => {
    const before = '---\nsnippet: |\n  - ```js\n    x\n    ```\n---\n    - b¦'
    const editor = editorFixture(before, { caret: '¦' })
    editor.key('Alt-ArrowUp')
    expect(editor.fixture()).toBe(before)
})

// A `- item` in the frontmatter is a YAML list entry: Shift+Tab stripping its marker broke the list.
// The frontmatter's own keys take Shift+Tab there (frontmatter-keys.rules.test.ts): indentation only.
table('Shift+Tab in the frontmatter never strips a list marker', [
    { rule: 'on a flush YAML list entry it has nothing to take', precedent: 'EtherPK', before: '---\ntags:\n- fo|o\n---\nbody', key: 'Shift-Tab', after: '---\ntags:\n- fo|o\n---\nbody' },
    { rule: 'on an indented one it takes two spaces of indent, the marker kept', precedent: 'EtherPK', before: '---\naliases:\n  - fo|o\n---\nbody', key: 'Shift-Tab', after: '---\naliases:\n- fo|o\n---\nbody' },
])

// A blank line reads as the line it becomes with text typed in it. Under a prose line short of the
// bullet's column, text there is prose, nested under that line; so the blank line is prose too, and
// never the bullet's continuation that the join could merge the next bullet onto.
table('a blank line under a prose line short of the content column is prose', [
    { rule: 'Backspace at the bullet below it is refused, as below any prose', precedent: 'EtherPK', before: '- a\n p\n   \n- |b', key: 'Backspace', after: '- a\n p\n   \n- |b' },
])

table('Mod+Enter is the one deliberate exit', [
    { rule: 'a prose line at column 0 after the whole tree', precedent: 'EtherPK', before: '- a|\n  - b', key: 'Mod-Enter', after: '- a\n  - b\n|' },
    { rule: 'from a nested block the exit is after its top-level ancestor’s tree, never splitting it', precedent: 'EtherPK', before: '- a\n  - b|\n  - c', key: 'Mod-Enter', after: '- a\n  - b\n  - c\n|' },
    { rule: 'the following top-level tree stays where it is', precedent: 'EtherPK', before: '- a\n  - b\n    - c|\n  - d\n- e', key: 'Mod-Enter', after: '- a\n  - b\n    - c\n  - d\n|\n- e' },
    { rule: 'the tail rides out past the whole tree', precedent: 'EtherPK', before: '- a\n  - b|x\n  - c', key: 'Mod-Enter', after: '- a\n  - b\n  - c\n|x' },
    { rule: 'a nested continuation leaves after the whole tree too', precedent: 'EtherPK', before: '- a\n  - b\n    so|ft\n  - c', key: 'Mod-Enter', after: '- a\n  - b\n    so\n  - c\n|ft' },
    { rule: 'text right of the caret rides out to the prose line', precedent: 'EtherPK', before: '- a|b\n  - c', key: 'Mod-Enter', after: '- a\n  - c\n|b' },
    { rule: 'in prose it is the default blank line', precedent: 'VS Code', before: 'x|', key: 'Mod-Enter', after: 'x\n|' },
    { rule: 'on a continuation line it exits too, caret at column 0', precedent: 'EtherPK', before: '- a\n  soft|', key: 'Mod-Enter', after: '- a\n  soft\n|' },
    { rule: 'everything from the caret on leaves as prose after the branch', precedent: 'EtherPK', before: '- a\n  so|ft\n  more\n  - c', key: 'Mod-Enter', after: '- a\n  so\n  - c\n|ft\nmore' },
    { rule: 'at the start of a continuation the whole line leaves', precedent: 'EtherPK', before: '- a\n  |soft', key: 'Mod-Enter', after: '- a\n|soft' },
    { rule: 'a blank continuation leaves as an empty prose line', precedent: 'EtherPK', before: '- a\n  |', key: 'Mod-Enter', after: '- a\n|' },
    { rule: 'a blank continuation with children leaves after them', precedent: 'EtherPK', before: '- a\n  |\n  - c', key: 'Mod-Enter', after: '- a\n  - c\n|' },
    { rule: 'a trailing fence leaves dedented as a unit', precedent: 'EtherPK', before: '- a\n  so|ft\n  ```\n  x\n  ```', key: 'Mod-Enter', after: '- a\n  so\n|ft\n```\nx\n```' },
    { rule: 'from a continuation after the children the text leaves after the tree', precedent: 'EtherPK', before: '- a\n  - b\n  trai|ling', key: 'Mod-Enter', after: '- a\n  - b\n  trai\n|ling' },
    // The line carried out starts at its first character. Under the tree an indented line is the
    // tree's own (indent decides, ADR 0021): spaces carried out with it made a whitespace-only soft
    // line, which tidy on leave took back the moment the caret left, or turned the text into a
    // continuation of the block above.
    { rule: 'spaces right of the caret do not ride out: the new line is empty', precedent: 'EtherPK', before: '- a|  \n- c', key: 'Mod-Enter', after: '- a\n|\n- c' },
    { rule: '…from a continuation too', precedent: 'EtherPK', before: '- a\n  - b\n    so|  \n- c', key: 'Mod-Enter', after: '- a\n  - b\n    so\n|\n- c' },
    { rule: 'the text right of the caret leaves without the spaces before it', precedent: 'EtherPK', before: '- a|  b\n- c', key: 'Mod-Enter', after: '- a\n|b\n- c' },
    { rule: '…past the children when the bullet has them', precedent: 'EtherPK', before: '- a|  b\n  - c\n- d', key: 'Mod-Enter', after: '- a\n  - c\n|b\n- d' },
    { rule: '…from a continuation too', precedent: 'EtherPK', before: '- a\n  so|  ft\n- c', key: 'Mod-Enter', after: '- a\n  so\n|ft\n- c' },
    { rule: 'at the floor of an over-indented continuation the whole line leaves, at the margin', precedent: 'EtherPK', before: '- a\n  |  soft\n- c', key: 'Mod-Enter', after: '- a\n|soft\n- c' },
    { rule: 'a blank over-indented continuation leaves as an empty prose line', precedent: 'EtherPK', before: '- a\n  |  \n- c', key: 'Mod-Enter', after: '- a\n|\n- c' },
    // The text carried out is at the margin, where a fence pairs with another fence there and a `---`
    // can close a frontmatter block. The exit is refused where it would change which lines are code
    // or frontmatter, as leaving the list is.
    { rule: 'refused where the fence it carries out would pair with another fence at the margin', precedent: 'EtherPK', before: '- |```py\ntext\n```\ncode\n```', key: 'Mod-Enter', after: '- |```py\ntext\n```\ncode\n```' },
    // A block carried out whole lands as a block or not at all: under a longer fence with no closer at
    // the margin it would be that fence's content, "a shorter same-column fence is literal content".
    { rule: 'refused where the code block it carries out would land as the content of a longer fence with no closer at the margin', precedent: 'EtherPK', before: '````\n- a\n  |soft\n  ```\n  x\n  ```\n- b', key: 'Mod-Enter', after: '````\n- a\n  |soft\n  ```\n  x\n  ```\n- b' },
    { rule: '…with the block’s own length above it there is nothing to refuse: the text leaves, the block carried out whole', precedent: 'EtherPK', before: '- z\n- a\n  |soft\n  ```\n  x\n  ```', key: 'Mod-Enter', after: '- z\n- a\n|soft\n```\nx\n```' },
    // A code line's own indentation is the code's: a tab past the fence column leaves as a tab.
    { rule: 'a block carried out keeps a code line’s tab', precedent: 'CommonMark', before: '- a\n  |soft\n  ```\n  \treturn 1\n  ```', key: 'Mod-Enter', after: '- a\n|soft\n```\n\treturn 1\n```' },
    { rule: 'refused where the rule it carries out would close a frontmatter block', precedent: 'EtherPK', before: '---\ntitle: T\n- |---\nbody', key: 'Mod-Enter', after: '---\ntitle: T\n- |---\nbody' },
    { rule: '…from a continuation too', precedent: 'EtherPK', before: '---\ntitle: T\n- a\n  |---\nbody', key: 'Mod-Enter', after: '---\ntitle: T\n- a\n  |---\nbody' },
    // Spaces before the carried fence or rule are dropped, so it reaches the margin and is judged there.
    { rule: 'refused for a fence after spaces right of the caret', precedent: 'EtherPK', before: '- a|  ```\n\n```\ncode\n```', key: 'Mod-Enter', after: '- a|  ```\n\n```\ncode\n```' },
    { rule: 'refused for a rule after spaces right of the caret', precedent: 'EtherPK', before: '---\ntitle: T\n- a|  ---\nbody', key: 'Mod-Enter', after: '---\ntitle: T\n- a|  ---\nbody' },
])

table('Tab and Shift+Tab move whole branches', [
    { rule: 'nest under the previous sibling', precedent: 'Logseq', before: '- a\n- b|', key: 'Tab', after: '- a\n  - b|' },
    { rule: 'descendants and continuations travel with the block', precedent: 'Logseq', before: '- a\n- b|\n  - c\n  text', key: 'Tab', after: '- a\n  - b|\n    - c\n    text' },
    { rule: 'refused when there is no previous sibling (never an orphan)', precedent: 'Logseq', before: '- a|', key: 'Tab', after: '- a|' },
    { rule: 'refused for the first child too', precedent: 'Logseq', before: '- a\n  - b|', key: 'Tab', after: '- a\n  - b|' },
    { rule: 'Tab lands one Indent Unit under the previous sibling, on any grid: a four-space sibling’s child sits at six', precedent: 'EtherPK', before: '- a\n    - b\n    - c|', key: 'Tab', after: '- a\n    - b\n      - c|' },
    { rule: 'a foreign branch moves as a unit: its descendants keep their own offsets', precedent: 'EtherPK', before: '- a\n    - b\n    - c|\n          - d', key: 'Tab', after: '- a\n    - b\n      - c|\n            - d' },
    { rule: 'over-nested siblings share a parent: Tab nests under the deeper sibling, one unit below it', precedent: 'EtherPK', before: '- a\n      - b\n    - c|', key: 'Tab', after: '- a\n      - b\n        - c|' },
    { rule: 'on a tab-indented file the editor counts characters: Tab still nests, by two of them', precedent: 'EtherPK', before: '- a\n\t- b\n\t- c|', key: 'Tab', after: '- a\n\t- b\n  \t- c|' },
    { rule: 'a heading-looking comment inside the previous sibling’s fence is code, not a boundary', precedent: 'EtherPK', before: '- a\n  - ```\n    # comment\n    ```\n- b|\n  - c', key: 'Tab', after: '- a\n  - ```\n    # comment\n    ```\n  - b|\n    - c' },
    { rule: 'a bullet-looking line inside the previous sibling’s fence is code, not a sibling', precedent: 'EtherPK', before: '- a\n  ```\n  - x\n  ```\n- b|', key: 'Tab', after: '- a\n  ```\n  - x\n  ```\n  - b|' },
    { rule: 'outdent lifts the branch one level', precedent: 'Logseq', before: '- a\n  - b|\n    - c', key: 'Shift-Tab', after: '- a\n- b|\n  - c' },
    { rule: 'outdent past a sibling whose fence holds a heading-looking comment', precedent: 'EtherPK', before: '- a\n  - x\n    ```\n    # c\n    ```\n  - b|', key: 'Shift-Tab', after: '- a\n  - x\n    ```\n    # c\n    ```\n- b|' },
    { rule: 'Shift+Tab lands on the parent’s indent in one press, on foreign four-space text too', precedent: 'EtherPK', before: '- a\n    - b|\n        - c', key: 'Shift-Tab', after: '- a\n- b|\n    - c' },
    { rule: 'an indented group start (no parent) outdents to column 0', precedent: 'EtherPK', before: '- a\n\n    - b|', key: 'Shift-Tab', after: '- a\n\n- b|' },
    { rule: 'on a tab-indented file Shift+Tab lands on the parent’s character count', precedent: 'EtherPK', before: '- a\n\t- b\n  \t- c|', key: 'Shift-Tab', after: '- a\n\t- b\n\t- c|' },
    { rule: 'outdent past the root makes the line prose, caret on the same character', precedent: 'EtherPK', before: '- te|xt', key: 'Shift-Tab', after: 'te|xt' },
    { rule: 'a task past the root loses its checkbox too', precedent: 'EtherPK', before: '- [ ] te|xt', key: 'Shift-Tab', after: 'te|xt' },
    { rule: 'the root’s children come up one level, never left under prose', precedent: 'EtherPK', before: '- a|\n  - b\n    - c', key: 'Shift-Tab', after: 'a|\n- b\n  - c' },
    { rule: 'the root’s own continuation and fence go to column 0 with it', precedent: 'EtherPK', before: '- a|\n  soft\n  ```\n  x\n  ```\n  - b', key: 'Shift-Tab', after: 'a|\nsoft\n```\nx\n```\n- b' },
    { rule: 'the root’s children come up by their own indent, so a four-space child lands at column 0 too', precedent: 'EtherPK', before: '- a|\n    - b\n        - c', key: 'Shift-Tab', after: 'a|\n- b\n    - c' },
    { rule: 'a caret in the marker lands at the line start', precedent: 'EtherPK', before: '- |a', key: 'Shift-Tab', after: '|a' },
    { rule: 'past the root, a bullet whose text is a fence is refused where at the margin it would pair with another fence', precedent: 'EtherPK', before: '- ```py|\ntext\n```\ncode\n```', key: 'Shift-Tab', after: '- ```py|\ntext\n```\ncode\n```' },
    { rule: 'past the root, a `- ---` is refused where at the margin it would close a frontmatter block', precedent: 'EtherPK', before: '---\ntitle: x\n- ---|\nbody', key: 'Shift-Tab', after: '---\ntitle: x\n- ---|\nbody' },
    { rule: 'past the root, a form-1 bullet becomes a prose code block, its fences moving to column 0 together', precedent: 'EtherPK', before: '- |```py\n  code\n  ```', key: 'Shift-Tab', after: '|```py\ncode\n```' },
    { rule: 'past the root on a ragged grid, each child comes up by its own indent and keeps its own lines', precedent: 'EtherPK', before: '- a|\n      - b\n    - c\n      soft', key: 'Shift-Tab', after: 'a|\n- b\n- c\n  soft' },
    { rule: '…and a code block under a later, shallower child stays that child\'s', precedent: 'EtherPK', before: '- a|\n      - b\n    - c\n      ```\n      x\n      ```', key: 'Shift-Tab', after: 'a|\n- b\n- c\n  ```\n  x\n  ```' },
    { rule: 'a continuation cannot outdent past its content column', precedent: 'EtherPK', before: '- a\n    x|', key: 'Shift-Tab', after: '- a\n  x|' },
    { rule: 'a nested bullet whose text is a fence is refused where outdented it would pair with another fence', precedent: 'EtherPK', before: '- a\n  - ```|\n  ```\n  x\n  ```', key: 'Shift-Tab', after: '- a\n  - ```|\n  ```\n  x\n  ```' },
    { rule: '…where it would take another block’s fence for its closer, even with no code to tell the blocks apart', precedent: 'EtherPK', before: '- a\n  - ```|\n  ```\n  ```', key: 'Shift-Tab', after: '- a\n  - ```|\n  ```\n  ```' },
    { rule: 'a continuation at its floor stays put', precedent: 'EtherPK', before: '- a\n  x|', key: 'Shift-Tab', after: '- a\n  x|' },
])

table('Tab and Shift+Tab move every branch of a block selection together, and a range inside one block moves that block', [
    { rule: 'sibling branches nest together, each with its descendants', precedent: 'Logseq', before: '- a\n«- b\n  - c\n- d»', key: 'Tab', after: '- a\n«  - b\n    - c\n  - d»' },
    { rule: 'descendants below a selection set without the snap travel with their root, and the selection then takes them', precedent: 'Logseq', before: '- a\n«- b\n- c»\n  - d', key: 'Tab', after: '- a\n«  - b\n  - c\n    - d»' },
    { rule: 'branches at different depths each nest under their own previous sibling', precedent: 'Logseq', before: '- a\n  - b\n«  - c\n- d»', key: 'Tab', after: '- a\n  - b\n«    - c\n  - d»' },
    { rule: 'the head’s line does not decide: a first child at the head is no refusal', precedent: 'EtherPK', before: '- a\n«- b\n  - c\n- d\n  - e»', key: 'Tab', after: '- a\n«  - b\n    - c\n  - d\n    - e»' },
    { rule: 'refused as a whole when the first selected branch has no previous sibling', precedent: 'Logseq', before: '«- a\n- b»', key: 'Tab', after: '«- a\n- b»' },
    { rule: 'refused as a whole when any selected branch is a first child', precedent: 'EtherPK', before: '- a\n«  - b\n- c»', key: 'Tab', after: '- a\n«  - b\n- c»' },
    { rule: 'each selected branch lands one unit under its own previous sibling, on any grid', precedent: 'EtherPK', before: '- a\n    - x\n«    - b\n    - c»', key: 'Tab', after: '- a\n    - x\n«      - b\n      - c»' },
    { rule: 'outdent lifts every selected branch one level', precedent: 'Logseq', before: '- a\n«  - b\n    - c\n  - d»', key: 'Shift-Tab', after: '- a\n«- b\n  - c\n- d»' },
    { rule: 'outdent is refused as a whole when a selected branch is at the root', precedent: 'EtherPK', before: '«- a\n  - b\n- c»', key: 'Shift-Tab', after: '«- a\n  - b\n- c»' },
    { rule: 'a block selection whose head reached a fence is still the outliner’s, and takes the block whole', precedent: 'EtherPK', before: '- a\n«- b\n- c\n  ```\n  x»\n  ```', key: 'Tab', after: '- a\n«  - b\n  - c\n    ```\n    x\n    ```»' },
    { rule: 'a range from a block into its own code nests the block, not the code', precedent: 'Logseq', before: '- a\n- «b\n  ```\n  x»\n  ```', key: 'Tab', after: '- a\n  - «b\n    ```\n    x»\n    ```' },
    { rule: 'a range inside one block, across its continuation, nests the block and stays on its text', precedent: 'Logseq', before: '- a\n- «b\n  soft»', key: 'Tab', after: '- a\n  - «b\n    soft»' },
    { rule: 'a range across a block’s continuation lines alone still moves the block, not a line of it', precedent: 'Logseq', before: '- a\n- b\n  «soft\n  more»', key: 'Tab', after: '- a\n  - b\n    «soft\n    more»' },
    { rule: 'outdent of a range inside one block lifts the block', precedent: 'Logseq', before: '- a\n  - «b\n    soft»', key: 'Shift-Tab', after: '- a\n- «b\n  soft»' },
    { rule: 'a range from a block into its own code is refused whole when the block cannot nest', precedent: 'EtherPK', before: '- «a\n  ```\n  x»\n  ```', key: 'Tab', after: '- «a\n  ```\n  x»\n  ```' },
    { rule: 'a selection across a blank line spans two groups: the second group’s first block has no sibling, so Tab is refused whole', precedent: 'EtherPK', before: '- a\n«- b\n\n- c»', key: 'Tab', after: '- a\n«- b\n\n- c»' },
    { rule: 'across a blank line, Shift+Tab lifts the blocks of both groups and leaves the blank alone', precedent: 'EtherPK', before: '- a\n  - b\n«  - c\n\n  - d»', key: 'Shift-Tab', after: '- a\n  - b\n«- c\n\n- d»' },
    { rule: 'a selection from a nested block to a shallower one lifts each; the block after becomes the last one’s child, and is selected with it', precedent: 'Logseq', before: '- a\n  - b\n«    - c\n  - d»\n  - e', key: 'Shift-Tab', after: '- a\n  - b\n«  - c\n- d\n  - e»' },
])

// A block selection is snapped to whole branches (block-select.ts), so a press that shrinks it one line
// would land inside a selected branch and be snapped straight back. Shrinking steps by branch or block.
table('Shift+Up and Shift+Down shrink a block selection a branch or a block at a time', [
    { rule: 'Shift+Up removes the last branch', precedent: 'EtherPK', before: '«- a\n- b\n  - c\n- d»', key: 'Shift-ArrowUp', after: '«- a\n- b\n  - c»\n- d' },
    { rule: 'Shift+Up removes a last branch with children whole', precedent: 'EtherPK', before: '«- a\n- b\n- c\n  - d»', key: 'Shift-ArrowUp', after: '«- a\n- b»\n- c\n  - d' },
    { rule: 'a last block with continuation lines is removed in one press', precedent: 'EtherPK', before: '«- a\n- b\n- c\n  soft»', key: 'Shift-ArrowUp', after: '«- a\n- b»\n- c\n  soft' },
    { rule: 'blank and prose lines between groups go with the branch after them', precedent: 'EtherPK', before: '«- a\n- b\n\n- c»', key: 'Shift-ArrowUp', after: '«- a\n- b»\n\n- c' },
    { rule: 'a start block with children stays a block selection', precedent: 'EtherPK', before: '«- a\n  - b\n- c»', key: 'Shift-ArrowUp', after: '«- a\n  - b»\n- c' },
    { rule: 'with only the start branch left, the start block’s own text is selected', precedent: 'EtherPK', before: '«- a\n  - b»\n- c', key: 'Shift-ArrowUp', after: '- «a»\n  - b\n- c' },
    { rule: 'a start block’s continuation is part of its text', precedent: 'EtherPK', before: '«- a\n  soft\n- b»', key: 'Shift-ArrowUp', after: '- «a\n  soft»\n- b' },
    { rule: 'a start task’s text starts after its checkbox', precedent: 'EtherPK', before: '«- [ ] a\n- b»', key: 'Shift-ArrowUp', after: '- [ ] «a»\n- b' },
    { rule: 'Shift+Down removes the top block only, its children kept', precedent: 'Logseq', before: '»- a\n  - b\n- c«', key: 'Shift-ArrowDown', after: '- a\n«  - b\n- c»' },
    { rule: 'a top block with continuation lines is removed in one press', precedent: 'EtherPK', before: '»- a\n  soft\n- b\n- c«', key: 'Shift-ArrowDown', after: '- a\n  soft\n«- b\n- c»' },
    { rule: 'blank and prose lines between groups go with the block before them', precedent: 'EtherPK', before: '»- a\n\n- b\n- c«', key: 'Shift-ArrowDown', after: '- a\n\n«- b\n- c»' },
    { rule: 'with only the bottom block left, its own text is selected', precedent: 'EtherPK', before: '- a\n»- b\n- c«', key: 'Shift-ArrowDown', after: '- a\n- b\n- «c»' },
    { rule: 'a `- ` line in a code sample is no block for Shift+Down to stop at', precedent: 'EtherPK', before: '»- a\n```\n- x\n```\n- b«', key: 'Shift-ArrowDown', after: '- a\n```\n- x\n```\n- «b»' },
    { rule: 'a `- ` line in a code sample is no branch for Shift+Up to remove', precedent: 'EtherPK', before: '«- a\n```\n- x\n```\n- b»', key: 'Shift-ArrowUp', after: '- «a»\n```\n- x\n```\n- b' },
    { rule: 'a `- ` line in a block’s own code is no block for Shift+Down to stop at', precedent: 'EtherPK', before: '»- a\n  ```\n  - x\n  ```\n- b\n- c«', key: 'Shift-ArrowDown', after: '- a\n  ```\n  - x\n  ```\n«- b\n- c»' },
])

describe('shrinking a block selection (EtherPK)', () => {
    it('keeps the head first when Shift+Down shrinks an upward selection', () => {
        for (const before of ['»- a\n  - b\n- c«', '- a\n»- b\n- c«']) {
            const editor = editorFixture(before)
            editor.key('Shift-ArrowDown')
            expect(editor.state.selection.main.head).toBeLessThan(editor.state.selection.main.anchor)
        }
    })

    it('steps past a line that only looks like a bullet', () => {
        const nbsp = String.fromCharCode(0xa0) // a no-break space before the dash: prose to the outline walk
        const editor = editorFixture(`»- a\n${nbsp}- x\n- b«`)
        editor.key('Shift-ArrowDown')
        expect(editor.fixture()).toBe(`- a\n${nbsp}- x\n- «b»`)
    })

    it('leaves a growing press, a caret and a text range to CodeMirror', () => {
        expect(editorFixture('«- a\n- b»\n- c').key('Shift-ArrowDown')).toBe(false)
        expect(editorFixture('- a\n»- b\n- c«').key('Shift-ArrowUp')).toBe(false)
        expect(editorFixture('- a|\n- b').key('Shift-ArrowUp')).toBe(false)
        expect(editorFixture('- «a\n  soft»').key('Shift-ArrowUp')).toBe(false)
        expect(editorFixture('«prose\n- b»').key('Shift-ArrowUp')).toBe(false)
    })

    it('leaves a press from a blank or prose line after the last branch to CodeMirror, which moves one line', () => {
        // Shift+Down from «- a\n- b» reaches the blank line, and the snap keeps it there: Shift+Up comes
        // back one line at a time, as it went, rather than past the branch above.
        expect(editorFixture('«- a\n- b\n»\n- c').key('Shift-ArrowUp')).toBe(false)
        expect(editorFixture('«- a\n  - b\nprose»').key('Shift-ArrowUp')).toBe(false)
    })
})

table('Alt+Up / Alt+Down is the Logseq move (ADR 0021)', [
    { rule: 'from a continuation after the children the whole branch jumps, paragraph included', precedent: 'EtherPK', before: '- a\n  - b\n  trailing|\n- c', key: 'Alt-ArrowDown', after: '- c\n- a\n  - b\n  trailing|' },
    { rule: 'swap with the previous sibling', precedent: 'Logseq', before: '- a\n- b|', key: 'Alt-ArrowUp', after: '- b|\n- a' },
    { rule: 'jump over a sibling’s entire subtree', precedent: 'Logseq', before: '- a\n  - a1\n- b|', key: 'Alt-ArrowUp', after: '- b|\n- a\n  - a1' },
    { rule: 'the moving branch carries its own subtree', precedent: 'Logseq', before: '- a\n- b|\n  - b1', key: 'Alt-ArrowUp', after: '- b|\n  - b1\n- a' },
    { rule: 'swap with the next sibling', precedent: 'Logseq', before: '- a|\n- b', key: 'Alt-ArrowDown', after: '- b\n- a|' },
    { rule: 'with no sibling above, promote to before the parent', precedent: 'Logseq', before: '- a\n  - b|', key: 'Alt-ArrowUp', after: '- b|\n- a' },
    { rule: 'with no sibling below, promote to after the parent’s subtree', precedent: 'Logseq', before: '- a\n  - b|\n- c', key: 'Alt-ArrowDown', after: '- a\n- b|\n- c' },
    { rule: 'at the group’s top edge the key is consumed', precedent: 'Logseq', before: '- a|\n- b', key: 'Alt-ArrowUp', after: '- a|\n- b' },
    { rule: 'at the group’s bottom edge the key is consumed', precedent: 'Logseq', before: '- a\n- b|', key: 'Alt-ArrowDown', after: '- a\n- b|' },
    { rule: 'a move never crosses a blank line into another group', precedent: 'EtherPK', before: '- a\n\n- b|', key: 'Alt-ArrowUp', after: '- a\n\n- b|' },
    { rule: 'the alias chord behaves the same', precedent: 'Logseq', before: '- a\n- b|', key: 'Alt-Shift-ArrowUp', after: '- b|\n- a' },
    { rule: 'a move jumps over a sibling whose fence holds a heading-looking comment', precedent: 'EtherPK', before: '- a\n  ```\n  # c\n  ```\n- b|', key: 'Alt-ArrowUp', after: '- b|\n- a\n  ```\n  # c\n  ```' },
    // A code block at the margin between two bullets is prose to the outline: it ends the group, so the
    // bullet below has no sibling above it. Read across the block, Alt+Up dropped the block's lines.
    { rule: 'Alt+Up on a bullet below a code block at the margin moves nothing, and never deletes the block', precedent: 'EtherPK', before: '- a\n```\nx\n```\n- b|', key: 'Alt-ArrowUp', after: '- a\n```\nx\n```\n- b|' },
    { rule: '…nor does Alt+Down on the bullet above it', precedent: 'EtherPK', before: '- a|\n```\nx\n```\n- b', key: 'Alt-ArrowDown', after: '- a|\n```\nx\n```\n- b' },
    { rule: 'on a fence line the whole owning branch moves, fence included', precedent: 'EtherPK', before: '- a\n- b\n  ```|\n  x\n  ```', key: 'Alt-ArrowUp', after: '- b\n  ```|\n  x\n  ```\n- a' },
    { rule: 'inside code no line moves: a line of code is not a block (decided 2026-12-03)', precedent: 'EtherPK', before: '```\nx\ny|\n```', key: 'Alt-ArrowUp', after: '```\nx\ny|\n```' },
    { rule: '…down too, and a line shaped like a bullet is code like any other', precedent: 'EtherPK', before: '```\n- x|\n  - y\n```', key: 'Alt-ArrowDown', after: '```\n- x|\n  - y\n```' },
    { rule: 'inside code a move that would cross a fence is consumed', precedent: 'EtherPK', before: '```\nx|\ny\n```', key: 'Alt-ArrowUp', after: '```\nx|\ny\n```' },
    { rule: 'on a prose fence line the move is consumed', precedent: 'EtherPK', before: 'p\n```|\nx\n```', key: 'Alt-ArrowUp', after: 'p\n```|\nx\n```' },
    { rule: 'a prose line never moves up into the closer above it', precedent: 'EtherPK', before: '- a\n  ```\n  ```\np|', key: 'Alt-ArrowUp', after: '- a\n  ```\n  ```\np|' },
    { rule: 'a prose line never moves up into the tree above it', precedent: 'EtherPK', before: '- a\n  - b\np|', key: 'Alt-ArrowUp', after: '- a\n  - b\np|' },
    { rule: 'a prose line never moves down into the tree below it', precedent: 'EtherPK', before: 'p|\n- a\n  - b', key: 'Alt-ArrowDown', after: 'p|\n- a\n  - b' },
    { rule: 'a prose line never moves down into the opener below it', precedent: 'EtherPK', before: 'p|\n```\nx\n```', key: 'Alt-ArrowDown', after: 'p|\n```\nx\n```' },
    // CodeMirror's line move carries every line a range touches, so the line it swaps with is the one
    // beyond the range, not beside the caret.
    { rule: 'inside code a range moved up never carries its lines above the opener', precedent: 'EtherPK', before: '```\n«a\nb»\n```', key: 'Alt-ArrowUp', after: '```\n«a\nb»\n```' },
    { rule: 'a range of prose moved up never carries the closer above it below its lines', precedent: 'EtherPK', before: '```\nx\n```\n«p1\np2»', key: 'Alt-ArrowUp', after: '```\nx\n```\n«p1\np2»' },
    { rule: 'a range of prose moved up never swaps with the tree above it', precedent: 'EtherPK', before: '- a\n«p1\np2»', key: 'Alt-ArrowUp', after: '- a\n«p1\np2»' },
    { rule: 'a range that holds a fence without its partner never moves', precedent: 'EtherPK', before: '```\nx\n«```\np»\nq', key: 'Alt-ArrowDown', after: '```\nx\n«```\np»\nq' },
    { rule: 'a range from a tree down into prose never moves: the default move would leave its bullets without a parent', precedent: 'EtherPK', before: '- a\n  - b\n«    - c\np»\nq', key: 'Alt-ArrowDown', after: '- a\n  - b\n«    - c\np»\nq' },
    { rule: '…nor one dragged up from a tree into prose', precedent: 'EtherPK', before: 'r\n»p\n- a\n  - b«\n  - c', key: 'Alt-ArrowUp', after: 'r\n«p\n- a\n  - b»\n  - c' },
    { rule: '…nor one from a continuation line down into prose', precedent: 'EtherPK', before: '- a\n  «cont\np»\nq', key: 'Alt-ArrowDown', after: '- a\n  «cont\np»\nq' },
    { rule: '…nor one holding a bullet’s code block without its bullet', precedent: 'EtherPK', before: '- a\n  «```\n  x\n  ```\np»\nq', key: 'Alt-ArrowDown', after: '- a\n  «```\n  x\n  ```\np»\nq' },
    // A line short of the bullet's content column is prose, a blank one included, as it is for the caret.
    { rule: 'a range of prose short of a bullet’s content column moves, a blank line in it included', precedent: 'VS Code', before: '- a\n «p\n   \n q»\nr', key: 'Alt-ArrowDown', after: '- a\nr\n «p\n   \n q»' },
    { rule: '…and a one-space line under a bullet moves with the prose below it', precedent: 'VS Code', before: '- a\n« \np»\nq', key: 'Alt-ArrowDown', after: '- a\nq\n« \np»' },
    { rule: 'inside code a range moves no lines either', precedent: 'EtherPK', before: '```\na\n«b\nc»\n```', key: 'Alt-ArrowUp', after: '```\na\n«b\nc»\n```' },
])

table('a join is refused where the joined line would pair a fence differently', [
    // A bullet whose text is an unterminated fence, joined to the next bullet's text, becomes an opener
    // with that text for its info string, which takes the next block's opening fence for its closer.
    { rule: 'Delete at the end of a bullet whose text is a fence', precedent: 'EtherPK', before: '- ```p|\n- a\n  ```\n    - y\n  ```', key: 'Delete', after: '- ```p|\n- a\n  ```\n    - y\n  ```' },
    { rule: 'Backspace at the start of the bullet below it', precedent: 'EtherPK', before: '- ```p\n- |a\n  ```\n    - y\n  ```', key: 'Backspace', after: '- ```p\n- |a\n  ```\n    - y\n  ```' },
])

table('Backspace and Delete merge Logseq-style', [
    { rule: 'an empty bullet deletes as a block, caret at the end of the block above', precedent: 'Logseq', before: '- a\n- |', key: 'Backspace', after: '- a|' },
    { rule: 'an empty bullet at the top of the document drops its marker instead of nibbling it', precedent: 'Logseq', before: '- [x] |', key: 'Backspace', after: '|' },
    { rule: 'an empty bullet at the top of the document with a subtree removes itself and promotes the subtree', precedent: 'EtherPK', before: '- |\n  - a\n    - b\n- c', key: 'Backspace', after: '- |a\n  - b\n- c' },
    { rule: 'the promoted subtree keeps its continuation and fence', precedent: 'EtherPK', before: '- |\n  - a\n    soft\n    ```\n    x\n    ```', key: 'Backspace', after: '- |a\n  soft\n  ```\n  x\n  ```' },
    // Only the structure left of the fence column moves. A tab the code is indented with is the code's.
    { rule: '…and its code keeps a tab it is indented with', precedent: 'EtherPK', before: '- a\n- |\n  - b\n    ```\n    \tx\n    ```', key: 'Backspace', after: '- a|\n  - b\n    ```\n    \tx\n    ```' },
    { rule: '…at the top of the document too', precedent: 'EtherPK', before: '- |\n  - a\n    ```\n    \tx\n    ```', key: 'Backspace', after: '- |a\n  ```\n  \tx\n  ```' },
    { rule: 'a subtree that is only a fence becomes top-level code', precedent: 'EtherPK', before: '- |\n  ```\n  x\n  ```', key: 'Backspace', after: '|```\nx\n```' },
    { rule: 'an empty top bullet over a lone continuation line becomes that line', precedent: 'EtherPK', before: '- |\n  soft', key: 'Backspace', after: '|soft' },
    { rule: 'an empty top bullet followed by a sibling still drops its marker', precedent: 'EtherPK', before: '- |\n- a', key: 'Backspace', after: '|\n- a' },
    { rule: 'the first body line under the frontmatter is the top: an empty bullet there drops its marker rather than joining the closer', precedent: 'EtherPK', before: '---\ntitle: K\n---\n- |', key: 'Backspace', after: '---\ntitle: K\n---\n|' },
    { rule: 'an empty first body bullet under the frontmatter with a sibling below drops its marker', precedent: 'EtherPK', before: '---\ntitle: K\n---\n- [ ] |\n- a', key: 'Backspace', after: '---\ntitle: K\n---\n|\n- a' },
    { rule: 'an empty first body bullet under the frontmatter with a subtree removes itself and promotes the subtree', precedent: 'EtherPK', before: '---\ntitle: K\n---\n- |\n  - a', key: 'Backspace', after: '---\ntitle: K\n---\n- |a' },
    { rule: 'an empty bullet under a blank line with a subtree removes itself and promotes the subtree', precedent: 'EtherPK', before: 'x\n\n- |\n  - a\n  - b', key: 'Backspace', after: 'x\n\n- |a\n- b' },
    { rule: 'an empty bullet under a heading with a subtree removes itself and promotes the subtree', precedent: 'EtherPK', before: '# H\n- |\n  - a\n    - b\n- c', key: 'Backspace', after: '# H\n- |a\n  - b\n- c' },
    { rule: 'an empty bullet under prose with a subtree removes itself and promotes the subtree', precedent: 'EtherPK', before: 'p\n- |\n  - a', key: 'Backspace', after: 'p\n- |a' },
    { rule: 'an empty bullet under a fence closer with a subtree promotes the subtree beside the fence’s owner', precedent: 'EtherPK', before: '- x\n  ```\n  ```\n- |\n  - a', key: 'Backspace', after: '- x\n  ```\n  ```\n- |a' },
    { rule: 'an empty bullet under a blank line with no subtree joins the blank as before', precedent: 'EtherPK', before: 'x\n\n- |\n- a', key: 'Backspace', after: 'x\n|\n- a' },
    { rule: 'at content start, a non-empty bullet merges onto the line above', precedent: 'Logseq', before: '- a\n- |b', key: 'Backspace', after: '- a|b' },
    { rule: 'the merge target is the visually adjacent block, whatever its depth', precedent: 'Logseq', before: '- a\n  - b\n- |c', key: 'Backspace', after: '- a\n  - b|c' },
    { rule: 'a merge that would strand a child more than one unit down is refused — so a four-space child (foreign text) refuses a merge two-space text allows', precedent: 'EtherPK', before: '- a\n- |b\n    - c', key: 'Backspace', after: '- a\n- |b\n    - c' },
    { rule: 'at the group’s top boundary (a heading) the key is consumed', precedent: 'EtherPK', before: '# H\n- |a', key: 'Backspace', after: '# H\n- |a' },
    { rule: 'at the group’s top boundary (a blank line) the key is consumed', precedent: 'EtherPK', before: 'x\n\n- |a', key: 'Backspace', after: 'x\n\n- |a' },
    { rule: 'a continuation at its floor merges up rather than eating structural indent', precedent: 'EtherPK', before: '- a\n  |x', key: 'Backspace', after: '- a|x' },
    // A continuation after the block's children is the block's (ADR 0089): the joins read it so.
    { rule: 'a continuation after the children merges up onto the last child', precedent: 'EtherPK', before: '- a\n  - b\n  |trailing', key: 'Backspace', after: '- a\n  - b|trailing' },
    { rule: 'Delete at the end of a continuation after the children merges the next block in', precedent: 'EtherPK', before: '- a\n  - b\n  trailing|\n- c\n  - d', key: 'Delete', after: '- a\n  - b\n  trailing|c\n  - d' },
    { rule: 'a merge onto a continuation after the children measures against the owner, so the merged soft line stays at its floor', precedent: 'EtherPK', before: '- a\n  - b\n  trailing\n- |c\n  soft', key: 'Backspace', after: '- a\n  - b\n  trailing|c\n  soft' },
    { rule: 'within content, Backspace deletes a character as usual', precedent: 'VS Code', before: '- ab|', key: 'Backspace', after: '- a|' },
    { rule: 'Delete at the end of a bullet pulls the next block up', precedent: 'Logseq', before: '- a|\n- b', key: 'Delete', after: '- a|b' },
    { rule: 'Delete at the end of a bullet never pulls a fence opener up', precedent: 'EtherPK', before: '- a|\n  ```\n  x\n  ```', key: 'Delete', after: '- a|\n  ```\n  x\n  ```' },
    { rule: 'a merge onto a soft line measures stranding against its owning bullet', precedent: 'EtherPK', before: '- a\n  soft\n  - |b\n    - c', key: 'Backspace', after: '- a\n  soft\n  - |b\n    - c' },
    { rule: 'a merge onto a deeper sibling (foreign text) carries the block’s soft line to the new content column', precedent: 'EtherPK', before: '- a\n    - x\n  - |c\n    soft', key: 'Backspace', after: '- a\n    - x|c\n      soft' },
    { rule: 'Delete at the end of a soft line pulls the next block up too, never splicing its marker', precedent: 'Logseq', before: '- a\n  soft|\n- b', key: 'Delete', after: '- a\n  soft|b' },
    { rule: 'Delete at the group’s bottom edge is consumed', precedent: 'EtherPK', before: '- a|\n\n- b', key: 'Delete', after: '- a|\n\n- b' },
    { rule: 'deleting whole blocks lands the caret at the end of the previous sibling', precedent: 'EtherPK', before: '- a\n«- b\n- c»', key: 'Backspace', after: '- a|' },
    { rule: 'deleting from the first block line lands the caret at the new first block’s content start', precedent: 'EtherPK', before: '«- a\n- b\n»- c', key: 'Delete', after: '- |c' },
    { rule: 'deleting a middle block re-indents a level-jumped survivor', precedent: 'EtherPK', before: '- a\n«  - b\n»    - c', key: 'Backspace', after: '- a|\n  - c' },
    // The heal stays in the deletion's group (ADR 0021). A bare blank line ends every branch, so nothing
    // after one was under the deleted blocks: it is left as it was, as is everything after a heading. An
    // indented soft line is inside its block, so the heal goes on past it, and it moves with its bullet.
    { rule: 'deleting blocks that end at a bare blank line leaves the group after it as it was', precedent: 'EtherPK', before: '- a\n«- b\n  - c»\n\n  p\n    - d', key: 'Backspace', after: '- a|\n\n  p\n    - d' },
    { rule: '…with Delete too', precedent: 'EtherPK', before: '- a\n«- b\n  - c»\n\n  p\n    - d', key: 'Delete', after: '- a|\n\n  p\n    - d' },
    { rule: '…and at the top of the document, with no group left above', precedent: 'EtherPK', before: '«- a\n  - b»\n\n  p\n    - d', key: 'Backspace', after: '|\n  p\n    - d' },
    { rule: '…and the group after a heading is left as it was too', precedent: 'EtherPK', before: '- a\n«- b\n  - c»\n## H\n  - d', key: 'Backspace', after: '- a|\n## H\n  - d' },
    { rule: 'an indented soft line among the survivors does not stop the heal, and moves with its bullet', precedent: 'EtherPK', before: 'p«x\n- a\n  - b»\n    - c\n      \n      q\n    - d', key: 'Backspace', after: 'p|\n  - c\n    \n    q\n  - d' },
    { rule: '…and a code block after it stays with the bullet whose block it is in', precedent: 'EtherPK', before: '- a\n«  - p\n    - q\n»      - b\n  \n  ```\n  x\n  ```', key: 'Backspace', after: '- a|\n  - b\n  \n  ```\n  x\n  ```' },
    // A deletion that starts in a heading leaves that heading at the join, and the blocks after it were
    // under the deleted ones: they are healed as a group of their own, under the heading.
    { rule: 'deleting from the end of a heading into blocks heals the survivors after the heading', precedent: 'EtherPK', before: '# Garden«\n- water the beans\n  every morning»\n  - check the soil', key: 'Backspace', after: '# Garden|\n- check the soil' },
    { rule: '…and from inside a heading', precedent: 'EtherPK', before: '- kitchen\n## Gar«den\n- water the beans\n  - check the soil»\n    - add compost', key: 'Delete', after: '- kitchen|\n## Gar\n- add compost' },
    { rule: 'a within-line selection that takes the top bullet’s marker removes the block and promotes its subtree', precedent: 'EtherPK', before: '«- a»\n  - b\n    - c', key: 'Backspace', after: '- |b\n  - c' },
    { rule: 'a within-line selection that takes a middle bullet’s marker re-flows its children under the block above', precedent: 'EtherPK', before: '- x\n«- a»\n  - b', key: 'Delete', after: '- x\n  - |b' },
    // A selection from prose over a bullet's marker takes the bullet with it: its text joins the prose
    // line, and its children come up a level, as when the bullet button makes a bullet prose. A prose
    // line is never a parent, so they were left indented under it.
    { rule: 'a selection from prose over a bullet’s marker brings its children up a level', precedent: 'EtherPK', before: 'pro«se\n- »a\n  - b', key: 'Delete', after: 'pro|a\n- b' },
    { rule: '…with Backspace too', precedent: 'EtherPK', before: 'pro«se\n- »a\n  - b', key: 'Backspace', after: 'pro|a\n- b' },
    { rule: '…the bullet’s own continuation going to the margin with its text', precedent: 'EtherPK', before: 'pro«se\n- »a\n  cont\n  - b', key: 'Delete', after: 'pro|a\ncont\n- b' },
    { rule: '…grandchildren staying under their parent', precedent: 'EtherPK', before: 'pro«se\n- »a\n  - b\n    - c', key: 'Delete', after: 'pro|a\n- b\n  - c' },
    { rule: 'Enter over such a selection splits the prose and brings the children up a level', precedent: 'EtherPK', before: 'pro«se\n- »a\n  - b', key: 'Enter', after: 'pro\n|a\n- b' },
    { rule: '…the bullet’s own code block going to the margin with it, as the bullet button takes it', precedent: 'EtherPK', before: 'pro«se\n- »a\n  ```\n  x\n  ```\n  - b', key: 'Delete', after: 'pro|a\n```\nx\n```\n- b' },
    { rule: '…and only that bullet’s lines: a list nested under prose above keeps its place', precedent: 'EtherPK', before: 'Todo:\n  - t\npro«se\n- »a\n  - b', key: 'Enter', after: 'Todo:\n  - t\npro\n|a\n- b' },
    { rule: 'Shift+Backspace over such a selection does the same as Backspace', precedent: 'EtherPK', before: 'pro«se\n- »a\n  - b', key: 'Shift-Backspace', after: 'pro|a\n- b' },
    // The deletion that takes a form-1 bullet's marker takes its fence's backticks too, so the block is
    // already gone: its code moved to the margin would pair its old closer with a later block's opener.
    { rule: '…unless its lines at the margin would pair a fence differently: a form-1 bullet’s code stays where it was', precedent: 'EtherPK', before: 'pro«se\n- ``»`py\n  code\n  ```\n\n```\nz\n```', key: 'Delete', after: 'pro|`py\n  code\n  ```\n\n```\nz\n```' },
    { rule: 'Shift+Backspace over a range of blocks deletes them as Backspace does, the caret where Backspace leaves it', precedent: 'EtherPK', before: '- a\n«  - b\n    - c»', key: 'Shift-Backspace', after: '- a|' },
    { rule: '…and Ctrl+Backspace', precedent: 'EtherPK', before: '- a\n«  - b\n    - c»', key: 'Mod-Backspace', after: '- a|' },
    { rule: '…and Ctrl+Delete', precedent: 'EtherPK', before: '- a\n«  - b\n    - c»', key: 'Mod-Delete', after: '- a|' },
    { rule: 'Shift+Backspace over prose lines deletes them as Backspace does', precedent: 'EtherPK', before: 'p\n«q\nr»', key: 'Shift-Backspace', after: 'p|' },
    // A prose line is a node a deeper line may nest under (`Shopping:` over `  - eggs`), so a selection
    // that takes no bullet into prose leaves the lists around it as they are.
    { rule: 'a selection across prose lines leaves a list nested under the prose below as it is', precedent: 'EtherPK', before: 'te«xt\nmo»re\nShopping:\n  - eggs', key: 'Backspace', after: 'te|re\nShopping:\n  - eggs' },
    { rule: 'Enter over a selection across indented prose keeps the indent', precedent: 'VS Code', before: '  pro«se\n  mo»re', key: 'Enter', after: '  pro\n  |re' },
    { rule: 'Enter in a continuation line splits it as before, the lists around it untouched', precedent: 'EtherPK', before: 'Todo:\n  - t\n- a\n  on|e\n  two\nMore:\n  - m', key: 'Enter', after: 'Todo:\n  - t\n- a\n  on\n- |e\n  two\nMore:\n  - m' },
    { rule: 'deleting a block after a prose line nested under a bullet keeps the bullet under it', precedent: 'EtherPK', before: '- a\n p\n   - b\n«- c\n»- d', key: 'Backspace', after: '- a|\n p\n   - b\n- d' },
    { rule: 'clearing a bullet’s content within the line keeps the block (marker and children stay)', precedent: 'VS Code', before: '- «a»\n  - b', key: 'Backspace', after: '- |\n  - b' },
    { rule: 'taking the marker of the only line leaves an empty document', precedent: 'VS Code', before: '«- a»', key: 'Backspace', after: '|' },
    { rule: 'taking only the marker leaves the content as prose and re-parents the children', precedent: 'EtherPK', before: '«- »a\n  - b\n    - c', key: 'Backspace', after: '|a\n- b\n  - c' },
    { rule: 'taking a nested bullet’s marker leaves a soft line of the parent; its children become the parent’s', precedent: 'EtherPK', before: '- p\n  «- »a\n    - b\n- q', key: 'Backspace', after: '- p\n  |a\n  - b\n- q' },
    { rule: 'a bullet-shaped line inside a fence is code: the delete is the delete', precedent: 'CommonMark', before: '```\n«- x»\n```', key: 'Backspace', after: '```\n|\n```' },
    { rule: 'a bullet-shaped line inside a form-2 fence is code too', precedent: 'CommonMark', before: '- a\n  ```\n  «- x»\n  ```\n  - b', key: 'Backspace', after: '- a\n  ```\n  |\n  ```\n  - b' },
    { rule: 'a YAML list entry in the frontmatter is not a bullet', precedent: 'EtherPK', before: '---\ntags:\n  «- a»\n---\n- b', key: 'Backspace', after: '---\ntags:\n  |\n---\n- b' },
])

describe('the survivors of a block delete keep one level under the soft line’s bullet (ADR 0021)', () => {
    it('Backspace over the blocks under a soft line heals their child to the bullet’s level', () => {
        const editor = editorFixture('- a\n  soft\n  «- b\n  - c»\n    - d')
        editor.key('Backspace')
        expect(editor.text()).toBe('- a\n  soft\n  - d')
    })
})

// The Command Bar's Outdent runs the command alone; the keyboard's Shift+Tab reaches code handlers first.
describe('the outdent command on code or YAML (the Command Bar’s Outdent)', () => {
    for (const before of ['```md\n- in fen|ce\n```', '- ```md\n  - in fen|ce\n  ```', '---\ntags:\n- fo|o\n---\nbody']) {
        it(`leaves ${JSON.stringify(before)} as it is`, () => {
            const editor = editorFixture(before)
            outdentBranch(editor as never)
            expect(editor.fixture()).toBe(before)
        })
    }
})

// Past the root the line's text reaches the margin, where a fence pairs with another fence there and a
// `---` can close a frontmatter block. The Outdent button leaves those as they are, as Shift+Tab does.
describe('the outdent command past the root where the margin would re-pair a fence or form frontmatter (the Command Bar’s Outdent)', () => {
    for (const before of ['- ```py|\ntext\n```\ncode\n```', '```js\ntext\n- ```|', '---\ntitle: x\n- ---|\nbody']) {
        it(`leaves ${JSON.stringify(before)} as it is`, () => {
            const editor = editorFixture(before)
            outdentBranch(editor as never)
            expect(editor.fixture()).toBe(before)
        })
    }
})

describe('cutting blocks heals the survivors (ADR 0021)', () => {
    const cut = (before: string) => {
        const editor = editorFixture(before)
        editor.cut()
        return editor.fixture()
    }
    it('heals the survivors of a block selection that starts on a form-1 bullet, as for any bullet', () => {
        expect(cut('- a\n«- ```py\n  x\n  ```\n  - c1»\n    - c2')).toBe(cut('- a\n«- p\n  x\n  - c1»\n    - c2'))
        expect(cut('- a\n«- ```py\n  x\n  ```\n  - c1»\n    - c2')).toBe('- a\n  - |c2')
    })
    it('reads a soft line above the cut as its bullet’s, not as a parent the survivors may hang deeper under', () => {
        expect(cut('- a\n  soft\n  «- b\n  - c»\n    - d').replace('|', '')).toBe('- a\n  soft\n  - d')
    })
    it('pulls the orphaned descendants up to indent 0 when the whole top of the tree went', () => {
        expect(cut('«- a\n  - b\n  - c\n    - d\n»      - e\n    - f\n    - g')).toBe('- |e\n- f\n- g')
    })
    it('a within-line cut that takes the top bullet’s marker removes the block and promotes its subtree', () => {
        expect(cut('«- a»\n  - b\n    - c')).toBe('- |b\n  - c')
    })
    it('pulls them to one level under the nearest surviving ancestor otherwise', () => {
        expect(cut('- a\n«  - b\n    - c\n»      - d\n  - e')).toBe('- a\n  - |d\n  - e')
    })
    it('moves a fenced block with its owner, fences still paired', () => {
        expect(cut('«- a\n  - b\n»    - ```\n      x\n      ```\n    - c')).toBe('- |```\n  x\n  ```\n- c')
    })
    it('leaves a single-line cut alone', () => {
        expect(cut('- a\n  - «b»\n    - c')).toBe('- a\n  - |\n    - c')
    })
    it('stops at a bare blank line: the group after it is left as it was', () => {
        expect(cut('- a\n«- b\n  - c»\n\n  p\n    - d')).toBe('- a\n|\n  p\n    - d')
        expect(cut('- a\n«- b\n  - c»\n## H\n  - d')).toBe('- a\n|## H\n  - d')
    })
    it('leaves a paragraph after a bare blank line, and the list under it, where they were', () => {
        // A block selection runs to the end of its last branch, which a bare blank line ends. Text written
        // by another tool can have a paragraph and a list after that line, deeper than the blocks cut:
        // they were never under them, so they keep their places.
        const after = '\n        four\n          - five\n      *six*\n      - seven\n    - after'
        expect(cut(`- top\n  - head\n    - kept\n    «- one\n      - two\n        - three»\n${after}`)).toBe(`- top\n  - head\n    - kept\n|${after}`)
    })
    it('heals past an indented soft line, which moves with its bullet', () => {
        expect(cut('p«x\n- a\n  - b»\n    - c\n      \n      q\n    - d')).toBe('p|\n  - c\n    \n    q\n  - d')
    })
    it('heals the survivors after a heading the cut started in', () => {
        expect(cut('# Garden«\n- water the beans\n  - check the soil»\n    - add compost')).toBe('# Garden|\n- add compost')
    })
    it('keeps a blank line that followed whole lines cut from line start to line start', () => {
        // No line is joined, so the blank line is the one that was there, not an artifact of the join.
        expect(cut('- a\n«- b\n- c\n»\n  - x')).toBe('- a\n|\n  - x')
    })
})

table('Enter over a block selection leaves one empty block in its place', [
    { rule: 'the blocks go, and an empty block takes the first one’s place', precedent: 'EtherPK', before: '- a\n«  - b\n  - c»\n  - d', key: 'Enter', after: '- a\n  - |\n  - d' },
    { rule: 'a task stays a task, open again', precedent: 'EtherPK', before: '«- [x] a\n- b»\n- c', key: 'Enter', after: '- [ ] |\n- c' },
    // A drag that ends in a block whose last content is code has its head on the closing fence, and one
    // made upwards from a form-1 block has it in the code: the selection is the outliner's, not the code's.
    { rule: 'with the head on a closing fence', precedent: 'EtherPK', before: '«- a\n- b\n  ```\n  code\n  ```»\n- c', key: 'Enter', after: '- |\n- c' },
    { rule: 'with the head in a form-1 block’s code, made upwards', precedent: 'EtherPK', before: '»- ```js\n  x\n  ```\n- b«\n- c', key: 'Enter', after: '- |\n- c' },
    // Shift+Enter is a line break too, so over a block selection it does what Enter does, wherever the head is.
    { rule: 'Shift+Enter does the same, with the head on a bullet', precedent: 'EtherPK', before: '- a\n«  - b\n  - c»\n  - d', key: 'Shift-Enter', after: '- a\n  - |\n  - d' },
    { rule: 'Shift+Enter does the same, with the head on a continuation line', precedent: 'EtherPK', before: '- a\n«  - b\n  - c\n    more»\n  - d', key: 'Shift-Enter', after: '- a\n  - |\n  - d' },
    { rule: 'Shift+Enter does the same, with the head on a closing fence', precedent: 'EtherPK', before: '«- a\n- b\n  ```\n  code\n  ```»\n- c', key: 'Shift-Enter', after: '- |\n- c' },
])

// Logseq's cycle-todos!: every selected block cycles from its own state. Here that is every block the
// selection highlights, its children included (Editor Content Rules → Selection).
table('Mod+Shift+Enter over a block selection cycles every block in it', [
    { rule: 'each block cycles from its own state', precedent: 'Logseq', before: '«- a\n- [ ] b\n- [x] c»', key: 'Mod-Shift-Enter', after: '«- [ ] a\n- [x] b\n- c»' },
    { rule: 'a selected block’s children cycle too', precedent: 'EtherPK', before: '«- a\n  - b»\n- c', key: 'Mod-Shift-Enter', after: '«- [ ] a\n  - [ ] b»\n- c' },
    // A block selection already acts on every block nested under the ones it takes, so a tick there
    // brings nothing more with it: each block still cycles from its own state.
    { rule: '…each from its own state, a ticked parent ticking nothing under it', precedent: 'EtherPK', before: '«- [ ] a\n  - [x] b»\n- c', key: 'Mod-Shift-Enter', after: '«- [x] a\n  - b»\n- c' },
    { rule: 'an empty bullet is left as it is', precedent: 'Logseq', before: '«- a\n- \n- b»', key: 'Mod-Shift-Enter', after: '«- [ ] a\n- \n- [ ] b»' },
    { rule: 'a bullet whose code opens on its line is left as it is, and its code too', precedent: 'EtherPK', before: '«- a\n- ```md\n  - x\n  ```»', key: 'Mod-Shift-Enter', after: '«- [ ] a\n- ```md\n  - x\n  ```»' },
    { rule: 'continuation lines and prose are left as they are', precedent: 'EtherPK', before: '«- a\n  soft\n\nprose»', key: 'Mod-Shift-Enter', after: '«- [ ] a\n  soft\n\nprose»' },
])

table('Mod+Shift+Enter cycles the task state', [
    { rule: 'plain bullet becomes an open task', precedent: 'EtherPK', before: '- a|', key: 'Mod-Shift-Enter', after: '- [ ] a|' },
    { rule: 'open task becomes done', precedent: 'EtherPK', before: '- [ ] a|', key: 'Mod-Shift-Enter', after: '- [x] a|' },
    { rule: 'done task becomes a plain bullet', precedent: 'EtherPK', before: '- [x] a|', key: 'Mod-Shift-Enter', after: '- a|' },
    // Ticking a task ticks every task nested under it, at any depth and through plain bullets, which
    // stay plain (Editor Content Rules → Tasks nested under a task). The other two steps make and
    // remove a task, which is neither a tick nor an untick, so they bring nothing with them.
    { rule: 'an open task made done ticks every task nested under it', precedent: 'EtherPK', before: '- [ ] a|\n  - [ ] b\n    - c\n      - [ ] d\n- [ ] e', key: 'Mod-Shift-Enter', after: '- [x] a|\n  - [x] b\n    - c\n      - [x] d\n- [ ] e' },
    { rule: '…and nothing above it: a nested task ticked leaves its parent open', precedent: 'EtherPK', before: '- [ ] a\n  - [ ] b|\n  - [ ] c', key: 'Mod-Shift-Enter', after: '- [ ] a\n  - [x] b|\n  - [ ] c' },
    { rule: 'a done task made a plain bullet leaves its nested tasks as they are', precedent: 'EtherPK', before: '- [x] a|\n  - [x] b', key: 'Mod-Shift-Enter', after: '- a|\n  - [x] b' },
    { rule: 'a plain bullet made a task leaves its nested tasks as they are', precedent: 'EtherPK', before: '- a|\n  - [x] b', key: 'Mod-Shift-Enter', after: '- [ ] a|\n  - [x] b' },
    { rule: 'a task-shaped line in a code block under the task is code, and stays as it is', precedent: 'EtherPK', before: '- [ ] a|\n  ```md\n  - [ ] x\n  ```\n  - [ ] b', key: 'Mod-Shift-Enter', after: '- [x] a|\n  ```md\n  - [ ] x\n  ```\n  - [x] b' },
    // Fences are read as the derived index reads them: an opener with no closer is no block, so the
    // task under it is a task the Tasks View lists, and it is ticked with its parent.
    { rule: 'a task under a fence with no closer is still a task, and is ticked', precedent: 'EtherPK', before: '- [ ] a|\n  ```\n  - [ ] b', key: 'Mod-Shift-Enter', after: '- [x] a|\n  ```\n  - [x] b' },
    // A prose line enters the list as Tab makes it: at column 0, its spaces dropped (kept, they
    // would make an indented task under nothing, or one off the grid), and the bullets below are
    // healed one level under it at most.
    { rule: 'a prose line becomes a task at column 0, its spaces dropped', precedent: 'EtherPK', before: '  text|', key: 'Mod-Shift-Enter', after: '- [ ] text|' },
    { rule: '…a line one space in under a list too: it is prose', precedent: 'EtherPK', before: '- a\n te|xt', key: 'Mod-Shift-Enter', after: '- a\n- [ ] te|xt' },
    { rule: '…and the bullets below it are healed one level under the new task', precedent: 'EtherPK', before: '  te|xt\n    - c', key: 'Mod-Shift-Enter', after: '- [ ] te|xt\n  - c' },
    { rule: 'a continuation becomes a child task of its bullet', precedent: 'Logseq', before: '- a\n  text|', key: 'Mod-Shift-Enter', after: '- a\n  - [ ] text|' },
    { rule: 'an over-indented continuation still becomes a child, never an orphan', precedent: 'EtherPK', before: '- a\n      te|xt', key: 'Mod-Shift-Enter', after: '- a\n  - [ ] te|xt' },
    { rule: 'an empty indented line under a bullet becomes a child task', precedent: 'EtherPK', before: '- a\n    |', key: 'Mod-Shift-Enter', after: '- a\n  - [ ] |' },
    { rule: 'a range across one block’s lines cycles that block, as Tab nests it', precedent: 'Logseq', before: '- «a\n  so»ft', key: 'Mod-Shift-Enter', after: '- [ ] «a\n  so»ft' },
    // An unterminated fence line is prose; as a bullet or a task it would open a block that pairs with
    // the next fence at its column, taking that block's opener for its closer.
    { rule: 'an unterminated fence line is refused', precedent: 'EtherPK', before: '```py|\n- b\n  ```\n  code\n  ```', key: 'Mod-Shift-Enter', after: '```py|\n- b\n  ```\n  code\n  ```' },
    { rule: 'a heading is refused', precedent: 'EtherPK', before: '# h|', key: 'Mod-Shift-Enter', after: '# h|' },
    { rule: 'a bullet-shaped line inside a fence is code: refused', precedent: 'EtherPK', before: '- ```md\n  - |x\n  ```', key: 'Mod-Shift-Enter', after: '- ```md\n  - |x\n  ```' },
    { rule: 'a YAML list entry in the frontmatter is metadata: refused', precedent: 'EtherPK', before: '---\ntags:\n  - fo|o\n---', key: 'Mod-Shift-Enter', after: '---\ntags:\n  - fo|o\n---' },
    { rule: 'a prose line that split a group re-joins it as a task and the blocks below are healed', precedent: 'EtherPK', before: '- a\n  - b\n|\n    - c', key: 'Mod-Shift-Enter', after: '- a\n  - b\n- [ ] |\n  - c' },
    { rule: 'the heal below a new task goes on past an indented soft line, which moves with its bullet', precedent: 'EtherPK', before: '  te|xt\n    - c\n      \n    - d', key: 'Mod-Shift-Enter', after: '- [ ] te|xt\n  - c\n    \n  - d' },
    { rule: '…and a code block after it stays the new task’s', precedent: 'EtherPK', before: 'Sho|pping\n      - eggs\n  \n  ```py\n  if x:\n      y\n  ```', key: 'Mod-Shift-Enter', after: '- [ ] Sho|pping\n  - eggs\n  \n  ```py\n  if x:\n      y\n  ```' },
])

// A plain click beside a rendered link, off its text, lands outside the link's hidden syntax
// (augmentations/markdown-link.ts → linkClickCaret; Editor Content Rules → Selection). `§` is where
// the browser's hit test put the click, on the state the click was made over (the caret elsewhere,
// so the link's syntax is hidden); `|` is where the caret goes. Geometry: tests-client/markdown-link.test.ts.
describe('a click beside a rendered link lands outside its syntax (Obsidian)', () => {
    function click(fixture: string): string {
        const options = { extensions: [markdownWithCodeHighlight()], caret: '¦' }
        const hit = editorFixture(fixture, options).state.doc.toString().indexOf('§')
        const { state } = editorFixture(fixture.replace('§', ''), options)
        const pos = linkClickCaret(state, hit)
        const doc = state.doc.toString()
        return doc.slice(0, pos) + '|' + doc.slice(pos)
    }

    for (const row of [
        { rule: 'past the end of a bullet’s link: after its )', before: '- [Garden Club§](https://example.com)\n- other¦', after: '- [Garden Club](https://example.com)|\n- other' },
        { rule: 'past the end of a prose link: after its )', before: 'see [Garden§](https://example.com)\n\nother¦', after: 'see [Garden](https://example.com)|\n\nother' },
        { rule: 'past the end of a link to a file: after its )', before: '- [Guide§](../assets/guide.a1b2c3d4.pdf)\n- other¦', after: '- [Guide](../assets/guide.a1b2c3d4.pdf)|\n- other' },
        { rule: 'just before a link to a file: before its [', before: 'word [§Guide](../assets/guide.a1b2c3d4.pdf)\n\nother¦', after: 'word |[Guide](../assets/guide.a1b2c3d4.pdf)\n\nother' },
        { rule: 'just before a bullet’s link: before its [', before: '- [§Garden](https://example.com)\n- other¦', after: '- |[Garden](https://example.com)\n- other' },
        { rule: 'an autolink’s > likewise', before: '- <https://example.com§>\n- other¦', after: '- <https://example.com>|\n- other' },
        { rule: 'on the caret’s own line the syntax shows, so the click lands where aimed', before: '- [Garden§](https://example.com)¦', after: '- [Garden|](https://example.com)' },
        {
            rule: 'a link on a line of a code block is shown raw, so the click lands where aimed',
            before: '- a\n        - ```\n          see [Garden§](https://example.com)\n\n          more\n          ```\n- other¦',
            after: '- a\n        - ```\n          see [Garden|](https://example.com)\n\n          more\n          ```\n- other',
        },
    ]) {
        it(row.rule, () => {
            expect(click(row.before)).toBe(row.after)
        })
    }
})

// Edit as text on a rendered image reveals its markdown with the caret at the end of it, after the `)`
// (augmentations/image-embed.ts → imageClickCaret). Geometry, and the wrapped line's later rows:
// tests-client/image-caret.test.ts.
describe('Edit as text on a rendered image puts the caret at the end of its markdown (EtherPK)', () => {
    // `§` is the caret here, the size hint's `|` being literal.
    for (const row of [
        { rule: 'a bullet’s image', before: '- ![Garden|300](../assets/garden.png)\n- other§', after: '- ![Garden|300](../assets/garden.png)§\n- other' },
        { rule: 'a standalone image, before any trailing spaces', before: '![Garden|300](../assets/garden.png)  \n\nother§', after: '![Garden|300](../assets/garden.png)§  \n\nother' },
    ]) {
        it(row.rule, () => {
            const { state } = editorFixture(row.before, { caret: '§' })
            const pos = imageClickCaret(state, 0)
            const doc = state.doc.toString()
            expect(doc.slice(0, pos) + '§' + doc.slice(pos)).toBe(row.after)
        })
    }
})

// A media line, `![alt](../assets/clip.webm)` over a recording in the graph's files, has a player
// drawn under it (augmentations/media-embed.ts, media-line.ts). The line itself stays the asset
// link it is, so the player is there whether the caret is on the line or not, and is the same
// player before and after: a recording that is playing is not stopped by an edit to its label.
// Precedent: Obsidian and Logseq play an embedded recording in the note. The player itself, with
// real media: tests-client/media-player.test.ts.
describe('a media line has a player under it (Obsidian)', () => {
    const mediaAugmentation = mediaEmbedAugmentation({ resolveAsset: async () => null })

    /** The player widgets under line `n`, as CodeMirror holds them. */
    function playersUnder(state: EditorState, n: number): WidgetType[] {
        const line = state.doc.line(n)
        const found: WidgetType[] = []
        for (const source of state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(line.to, line.to, (from, _to, deco) => {
                if (from === line.to && deco.spec.widget && deco.spec.block) found.push(deco.spec.widget as WidgetType)
            })
        }
        return found
    }

    for (const row of [
        { rule: 'a video on its own line', text: '![Adding a clip](../assets/add-a-clip.webm)\n- other¦', players: 1 },
        { rule: 'an audio file on its own line', text: '![A voice note](../assets/voice-note.mp3)\n- other¦', players: 1 },
        { rule: 'a recording that is a bullet’s only content', text: '- ![clip](../assets/clip.mp4)\n- other¦', players: 1 },
        { rule: 'the caret on the line: its markdown shows and the player stays', text: '![clip](../assets/clip.mp4)¦\n- other', players: 1 },
        { rule: 'a link to the file is a link', text: '[clip](../assets/clip.mp4)\n- other¦', players: 0 },
        { rule: 'a recording in a sentence is a link', text: 'see ![clip](../assets/clip.mp4) here\n- other¦', players: 0 },
        { rule: 'a recording on another site is not played', text: '![clip](https://example.com/clip.mp4)\n- other¦', players: 0 },
        { rule: 'a picture is the image embed’s', text: '![chart](../assets/chart.png)\n- other¦', players: 0 },
        { rule: 'a media line inside a code fence is code', text: '```\n![clip](../assets/clip.mp4)\n```\n- other¦', players: 0, line: 2 },
    ]) {
        it(row.rule, () => {
            const editor = editorFixture(row.text, { caret: '¦', extensions: [mediaAugmentation] })
            expect(playersUnder(editor.state, row.line ?? 1)).toHaveLength(row.players)
        })
    }

    /** Where every player in the document sits, as document offsets. */
    function playerPositions(state: EditorState): number[] {
        const found: number[] = []
        for (const source of state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(0, state.doc.length, (from, _to, deco) => {
                if (deco.spec.widget && deco.spec.block && (deco.spec.widget as WidgetType).constructor.name === 'MediaWidget') found.push(from)
            })
        }
        return found
    }

    it('a media line inside a folded bullet has no player, and gets it back when the bullet is unfolded', () => {
        const editor = editorFixture('- parent¦\n  - ![clip](../assets/clip.mp4)\n- next', { caret: '¦', extensions: [mediaAugmentation, outlineFolds()] })
        expect(playerPositions(editor.state)).toEqual([editor.state.doc.line(2).to])
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        expect(playerPositions(editor.state)).toEqual([])
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        expect(playerPositions(editor.state)).toEqual([editor.state.doc.line(2).to])
    })

    it('a folded bullet that is itself a media line keeps its player, after the fold', () => {
        const editor = editorFixture('- ![clip](../assets/clip.mp4)¦\n  - child\n- next', { caret: '¦', extensions: [mediaAugmentation, outlineFolds()] })
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        expect(playerPositions(editor.state)).toEqual([editor.state.doc.line(2).to])
    })

    it('where a player goes among folds (mediaWidgetPos)', () => {
        expect(mediaWidgetPos(40, [])).toBe(40)
        expect(mediaWidgetPos(40, [{ from: 8, to: 40 }]), 'the last line of a fold').toBeNull()
        expect(mediaWidgetPos(40, [{ from: 8, to: 90 }]), 'the middle of a fold').toBeNull()
        expect(mediaWidgetPos(40, [{ from: 40, to: 60 }]), 'its own fold').toBe(60)
        expect(mediaWidgetPos(40, [{ from: 40, to: 60 }, { from: 8, to: 60 }]), 'its own fold inside an outer one').toBeNull()
        expect(mediaWidgetPos(40, [{ from: 50, to: 60 }]), 'a fold further down').toBe(40)
        expect(mediaWidgetPos(40, [{ from: 40, to: 60 }, { from: 50, to: 60 }]), 'its own fold, holding a fold that ends where it does').toBe(60)
    })

    it('a part of a document shows no player for a media line outside the part', () => {
        const doc = '- [ ] Build the shed\n  - ![clip](../assets/clip.mp4)\n![other](../assets/other.mp4)'
        const from = doc.indexOf('  - ')
        const to = doc.indexOf('\n![other]')
        const part = editorFixture(doc + '¦', { caret: '¦', extensions: [mediaAugmentation, shownRange(() => ({ from, to, nestedUnder: 1 }))] })
        expect(playerPositions(part.state)).toEqual([to])
        const nothing = editorFixture(doc + '¦', { caret: '¦', extensions: [mediaAugmentation, shownRange(() => null)] })
        expect(playerPositions(nothing.state)).toEqual([])
    })

    it('keeps the same player when the label is edited, and makes a new one for another file', () => {
        const editor = editorFixture('![clip¦](../assets/clip.mp4)\n- other', { caret: '¦', extensions: [mediaAugmentation] })
        const [before] = playersUnder(editor.state, 1)
        editor.type(' of the garden')
        expect(editor.state.doc.line(1).text).toBe('![clip of the garden](../assets/clip.mp4)')
        const [after] = playersUnder(editor.state, 1)
        expect(after.eq(before)).toBe(true)

        const other = editorFixture('![clip](../assets/walk.mp4)\n- other¦', { caret: '¦', extensions: [mediaAugmentation] })
        expect(playersUnder(other.state, 1)[0].eq(before)).toBe(false)
    })

    // `|480` at the end of the description is the video's greatest width, as it is a picture's. It
    // says nothing about an audio player, which has no picture to size.
    describe('a video’s size hint is its width (Obsidian)', () => {
        /** The width the player under line 1 is drawn at: a hint's px, or null for the whole column. */
        function widthOf(text: string): number | null | undefined {
            const editor = editorFixture(`${text}\n- other¦`, { caret: '¦', extensions: [mediaAugmentation] })
            return (playersUnder(editor.state, 1)[0] as unknown as { maxWidth: number | null }).maxWidth
        }
        for (const row of [
            { rule: 'a video with no hint fills the column', text: '![clip](../assets/clip.mp4)', width: null },
            { rule: 'a width', text: '![clip|480](../assets/clip.mp4)', width: 480 },
            { rule: 'a width, in a bullet', text: '- ![clip|480](../assets/clip.mp4)', width: 480 },
            { rule: 'a width and a height: the width', text: '![clip|640x480](../assets/clip.mp4)', width: 640 },
            { rule: 'a pipe that is no size is words', text: '![clip|wide](../assets/clip.mp4)', width: null },
            { rule: 'an audio player keeps its one width', text: '![note|480](../assets/note.mp3)', width: null },
        ]) {
            it(row.rule, () => expect(widthOf(row.text)).toBe(row.width))
        }
    })

    it('finds the line of a player from where the player stands, folded or not', () => {
        const url = '../assets/clip.mp4'
        const editor = editorFixture(`- ![clip](${url})¦\n  - child\n- next\n![again](${url})`, { caret: '¦', extensions: [mediaAugmentation, outlineFolds()] })
        const { doc } = editor.state
        expect(mediaLineOfPlayer(editor.state, doc.line(1).to, url)).toBe(0)
        expect(mediaLineOfPlayer(editor.state, doc.line(4).to, url)).toBe(doc.line(4).from)
        expect(mediaLineOfPlayer(editor.state, doc.line(1).to, '../assets/other.mp4')).toBeNull()
        expect(mediaLineOfPlayer(editor.state, doc.line(3).to, url)).toBeNull()
        // Folded, the player stands after the fold, at the end of a line that is not its own.
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        expect(mediaLineOfPlayer(editor.state, doc.line(2).to, url)).toBe(0)
    })
})

// A drag of a video's resize handle writes the width into its size hint on release, as a picture's
// does. A double click on the handle, or a drag to the column's edge, removes the hint, and the
// video fills the column again (augmentations/media-embed.ts; the gesture: tests-client/media-player.test.ts).
describe('the resize handle writes a video’s width into its hint (Logseq)', () => {
    for (const row of [
        { rule: 'a drag to 480px adds a hint', width: 480, before: '![Planting](../assets/planting.webm)\n- other§', after: '![Planting|480](../assets/planting.webm)\n- other§' },
        { rule: 'a drag replaces the hint', width: 480, before: '- ![Planting|900](../assets/planting.webm)\n- other§', after: '- ![Planting|480](../assets/planting.webm)\n- other§' },
        { rule: 'a width x height hint becomes the width', width: 480, before: '![Planting|640x360](../assets/planting.webm)\n- other§', after: '![Planting|480](../assets/planting.webm)\n- other§' },
        { rule: 'a double click removes the hint', width: null, before: '- ![Planting|480](../assets/planting.webm)\n- other§', after: '- ![Planting](../assets/planting.webm)\n- other§' },
        // The player is there while the line shows its markdown, so the caret can be in the words.
        { rule: 'a caret in the words stays where it is', width: 480, before: '![Plan§ting|900](../assets/planting.webm)', after: '![Plan§ting|480](../assets/planting.webm)' },
        { rule: 'a caret at the end of the words stays before a hint that is added', width: 480, before: '![Planting§](../assets/planting.webm)', after: '![Planting§|480](../assets/planting.webm)' },
        { rule: 'a caret in the file’s name stays in it', width: null, before: '![Planting|480](../assets/plan§ting.webm)', after: '![Planting](../assets/plan§ting.webm)' },
    ]) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { caret: '§' })
            editor.dispatch(editor.state.update(displayWidthChange(editor.state, 0, '../assets/planting.webm', row.width)!))
            const { doc, selection } = editor.state
            const text = doc.toString()
            expect(text.slice(0, selection.main.head) + '§' + text.slice(selection.main.head)).toBe(row.after)
        })
    }
})

/** Whether line `n` is drawn as its picture: a widget replaces the image's markdown. */
function pictureShown(state: EditorState, n: number): boolean {
    const line = state.doc.line(n)
    let shown = false
    for (const source of state.facet(EditorView.decorations)) {
        if (typeof source === 'function') continue
        source.between(line.from, line.to, (_from, _to, deco) => {
            if (deco.spec.widget) shown = true
        })
    }
    return shown
}

// The margin beside a bullet's picture is the picture's (augmentations/image-embed.ts, Editor Content
// Rules → "A tap on a rendered image shows its actions"): a press there is a press on the picture, a
// finger's tap selecting it and a mouse's click opening it as text with the caret at the end, never
// at the start of the line. The keyboard onto the line still opens the markdown. Which press lands
// beside a picture is the browser's to say: tests-client/image-touch.test.ts and image-mouse.test.ts.
describe('a press in the margin beside a picture is a press on the picture (EtherPK)', () => {
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })
    const nested = () => editorFixture('- Garden beds\n  - ![beds|300](../assets/beds.png)\n- Kitchen¦', { caret: '¦', extensions: [imageAugmentation] })

    it('a finger’s tap selects the picture and leaves the caret where it was', () => {
        const editor = nested()
        editor.dispatch(editor.state.update(imagePressSpec(editor.state, editor.state.doc.line(2).from, 'finger')))
        expect(selectedImageLine(editor.state)).toBe(2)
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(editor.state.doc.lineAt(editor.head()).number).toBe(3)
    })

    it('a mouse’s click opens it as text with the caret at the end of its markdown', () => {
        const editor = nested()
        editor.dispatch(editor.state.update(imagePressSpec(editor.state, editor.state.doc.line(2).from, 'mouse')))
        expect(pictureShown(editor.state, 2)).toBe(false)
        expect(editor.head()).toBe(editor.state.doc.line(2).to)
    })
})

// A clicked image shows its markdown only while the caret is on its line: however the caret leaves
// (a key, a new line under it, a click CodeMirror places, a jump from elsewhere), the picture is
// drawn again (augmentations/image-embed.ts, reveal-policy.ts). The clicks themselves, with real
// layout: tests-client/image-reveal-leave.test.ts.
describe('an image opened as text shows its picture again once the caret leaves its line (EtherPK)', () => {
    const IMAGE = '- ![Garden|800](../assets/garden.png)'
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })

    /** The image on line 2 clicked: its markdown revealed, the caret at the end of it. */
    function clicked(): HeadlessEditor {
        const editor = editorFixture(`- Garden¦\n${IMAGE}\n- Kitchen`, { caret: '¦', extensions: [imageAugmentation] })
        expect(pictureShown(editor.state, 2)).toBe(true)
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(2).from)))
        expect(pictureShown(editor.state, 2)).toBe(false)
        return editor
    }

    for (const row of [
        { rule: 'Enter at the end of its markdown, onto the new bullet', leave: (e: HeadlessEditor) => e.key('Enter') },
        {
            // A click CodeMirror places itself: below the last line, or beside a line in the content's padding.
            rule: 'a click that lands on another line',
            leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ selection: { anchor: e.state.doc.line(3).to }, userEvent: 'select.pointer' })),
        },
        { rule: 'a move from elsewhere (Find, a link jump)', leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ selection: { anchor: 0 } })) },
        { rule: 'a keyboard selection move', leave: (e: HeadlessEditor) => e.select(e.state.doc.line(3).to) },
    ]) {
        it(row.rule, () => {
            const editor = clicked()
            row.leave(editor)
            expect(editor.state.doc.lineAt(editor.head()).number).not.toBe(2)
            expect(pictureShown(editor.state, 2)).toBe(true)
        })
    }
})

// An image opened as text shows its markdown only while the editor has the keyboard: a click outside
// the document or Escape (which blurs the editor in a tab, `blurEditor`) draws the picture again,
// with the caret where it was, as Logseq renders a block once it leaves editing. The rest of the
// caret's line kind is unchanged, and Find's match on an image line still shows its markdown while
// the keyboard is in Find's box (reveal-policy.ts → followKeyboard, drawnWithoutKeyboard;
// image-embed.ts). Real focus, clicks and Escape: tests-client/image-reveal-leave.test.ts.
describe('an image opened as text shows its picture again once the editor loses the keyboard (Logseq)', () => {
    const IMAGE = '- ![Garden|800](../assets/garden.png)'
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })
    const focus = (editor: HeadlessEditor, focused: boolean) => editor.dispatch(editor.state.update({ effects: revealFocus.of(focused) }))

    /** A tab with the editor's keyboard followed, the image on line 2 clicked while it has the keyboard. */
    function clicked(extensions: Extension[] = []): HeadlessEditor {
        const editor = editorFixture(`- Garden¦\n${IMAGE}\n- **Kitchen**`, { caret: '¦', extensions: [followKeyboard(), imageAugmentation, ...extensions] })
        focus(editor, true)
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(2).from)))
        expect(pictureShown(editor.state, 2)).toBe(false)
        return editor
    }

    it('the editor losing the keyboard draws the picture again, the caret where it was', () => {
        const editor = clicked()
        const head = editor.head()
        focus(editor, false)
        expect(editor.head()).toBe(head)
        expect(pictureShown(editor.state, 2)).toBe(true)
    })

    it('given the keyboard back, the picture stays drawn, the caret parked on it, until the person goes into its text', () => {
        const editor = clicked()
        focus(editor, false)
        focus(editor, true)
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(parkedImageLine(editor.state)).toBe(2)
        // A key that writes opens it as text, as at any parked caret, and writes nothing.
        const before = editor.state.doc.toString()
        editor.dispatch(editor.state.update(parkedKeySpec(editor.state, { key: 's', ctrlKey: false, metaKey: false, altKey: false })!))
        expect(editor.state.doc.toString()).toBe(before)
        expect(pictureShown(editor.state, 2)).toBe(false)
    })

    it('the picture’s own actions, which give the keyboard back to the editor, act on the picture: Rotate shows it turned', () => {
        const editor = clicked()
        focus(editor, false)
        editor.dispatch(editor.state.update(startRotationSpec(editor.state, 2)))
        focus(editor, true)
        expect(rotatingImageLine(editor.state)).toBe(2)
        expect(pictureShown(editor.state, 2)).toBe(true)
    })

    it('a picture tapped after the editor lost the keyboard stays selected as its actions take it back', () => {
        const editor = clicked()
        focus(editor, false)
        editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(2).from)))
        focus(editor, true)
        expect(selectedImageLine(editor.state)).toBe(2)
    })

    it('the caret moved after the keyboard came back shows the line’s markdown again while it is on it', () => {
        const editor = clicked()
        focus(editor, false)
        focus(editor, true)
        editor.select(editor.state.doc.line(2).to - 1)
        expect(pictureShown(editor.state, 2)).toBe(false)
    })

    it('an image line the caret is on is drawn before the editor has the keyboard', () => {
        const editor = editorFixture(`- Garden\n${IMAGE}¦`, { caret: '¦', extensions: [followKeyboard(), imageAugmentation] })
        expect(pictureShown(editor.state, 2)).toBe(true)
    })

    it('a line of text keeps its markdown without the keyboard, as a tab always has', () => {
        const editor = clicked([markdownWithCodeHighlight()])
        editor.select(editor.state.doc.line(3).to - 3)
        focus(editor, false)
        const line = editor.state.doc.line(3)
        const hidden = hiddenSyntaxPieces(markdownFormatSpec, editor.state, [{ from: line.from, to: line.to }]).some((d) => d.value === hiddenSyntax)
        expect(hidden).toBe(false)
    })

    it('Find’s match on an image line shows its markdown while the keyboard is in Find’s box', () => {
        const editor = editorFixture(`- Garden¦\n${IMAGE}`, { caret: '¦', extensions: [followKeyboard(), imageAugmentation, findHighlight()] })
        const from = editor.state.doc.toString().indexOf('Garden|')
        const match = { from, to: from + 'Garden'.length }
        editor.dispatch(editor.state.update({ effects: showFindMatches.of({ ranges: [match], current: 0 }) }))
        editor.dispatch(editor.state.update(selectMatch(editor.state, match, 0)))
        expect(pictureShown(editor.state, 2)).toBe(false)
        // Find closed with the keyboard still outside the editor: the picture is drawn again.
        editor.dispatch(editor.state.update({ effects: showFindMatches.of(null) }))
        expect(pictureShown(editor.state, 2)).toBe(true)
    })
})

// A tap with a finger or a pen on a rendered image selects it: its actions and resize handle show,
// with Edit as text among them, and its markdown stays hidden with the caret where it was
// (augmentations/image-select.ts → imageTapSpec). With the caret on another image line showing its
// markdown, the tap parks the caret on the tapped picture, so that line is drawn again. Edit as text
// is the click of a mouse: the markdown revealed, the caret at its end. The taps themselves, on an
// emulated phone: tests-client/image-touch.test.ts.
describe('a tap on a rendered image shows its actions and leaves its markdown hidden (EtherPK)', () => {
    const DOC = '- Garden¦\n- ![Beds|800](../assets/beds.png)\n- Kitchen\n- ![Shed|800](../assets/shed.png)'
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })

    const tap = (editor: HeadlessEditor, n: number) => editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(n).from)))

    /** The image on line 2 tapped. */
    function tapped(): HeadlessEditor {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        tap(editor, 2)
        return editor
    }

    it('the tapped image is selected and still drawn as its picture, with the caret where it was', () => {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        const caret = editor.head()
        expect(selectedImageLine(editor.state)).toBeNull()
        tap(editor, 2)
        expect(selectedImageLine(editor.state)).toBe(2)
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(editor.head()).toBe(caret)
    })

    it('a second tap on it puts its actions away', () => {
        const editor = tapped()
        tap(editor, 2)
        expect(selectedImageLine(editor.state)).toBeNull()
        expect(pictureShown(editor.state, 2)).toBe(true)
    })

    it('a tap on another image moves the actions to it', () => {
        const editor = tapped()
        tap(editor, 4)
        expect(selectedImageLine(editor.state)).toBe(4)
    })

    it('Edit as text reveals its markdown with the caret at the end, as a click does', () => {
        const editor = tapped()
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(2).from)))
        expect(pictureShown(editor.state, 2)).toBe(false)
        expect(editor.head()).toBe(editor.state.doc.line(2).to)
        expect(selectedImageLine(editor.state)).toBeNull()
    })

    it('a line written above it leaves it selected, on its new line', () => {
        const editor = tapped()
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- Orchard\n' } }))
        expect(selectedImageLine(editor.state)).toBe(3)
    })

    it('its bullet indented and outdented again, by an edit made elsewhere, leaves it selected', () => {
        const editor = tapped()
        const from = editor.state.doc.line(2).from
        editor.dispatch(editor.state.update({ changes: { from, insert: '  ' } }))
        expect(selectedImageLine(editor.state)).toBe(2)
        expect(pictureShown(editor.state, 2)).toBe(true)
        editor.dispatch(editor.state.update({ changes: { from, to: from + 2 } }))
        expect(selectedImageLine(editor.state)).toBe(2)
    })

    it('the bullet above it folded over it puts its actions away', () => {
        const editor = editorFixture('- Garden¦\n  - ![Beds|800](../assets/beds.png)\n- Kitchen', { caret: '¦', extensions: [imageAugmentation, outlineFolds()] })
        tap(editor, 2)
        expect(selectedImageLine(editor.state)).toBe(2)
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        expect(selectedImageLine(editor.state)).toBeNull()
        // Unfolded, it is a picture like any other: not selected until it is tapped again.
        editor.dispatch(editor.state.update(toggleBulletFoldSpec(editor.state, 1)!))
        expect(selectedImageLine(editor.state)).toBeNull()
    })

    /** The image on line 2 opened as text, then the one on line 4 tapped. */
    function tappedWhileOpen(): HeadlessEditor {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(2).from)))
        expect(pictureShown(editor.state, 2)).toBe(false)
        tap(editor, 4)
        return editor
    }

    it('a tap on another image while one shows its markdown draws that one again, and the tapped one is selected and still drawn', () => {
        const editor = tappedWhileOpen()
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(selectedImageLine(editor.state)).toBe(4)
        expect(pictureShown(editor.state, 4)).toBe(true)
        // The caret left the line it showed, for the tapped picture's, which it does not reveal.
        expect(editor.state.doc.lineAt(editor.head()).number).toBe(4)
        expect(parkedImageLine(editor.state)).toBe(4)
    })

    it('a second tap on it puts its actions away and leaves it drawn', () => {
        const editor = tappedWhileOpen()
        tap(editor, 4)
        expect(selectedImageLine(editor.state)).toBeNull()
        expect(pictureShown(editor.state, 4)).toBe(true)
    })

    it('a tap on a third image leaves the caret where the last tap put it, and both drawn', () => {
        const editor = tappedWhileOpen()
        const caret = editor.head()
        tap(editor, 2)
        expect(selectedImageLine(editor.state)).toBe(2)
        expect(editor.head()).toBe(caret)
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(pictureShown(editor.state, 4)).toBe(true)
    })

    it('Edit as text on it shows its markdown with the caret at the end', () => {
        const editor = tappedWhileOpen()
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(4).from)))
        expect(pictureShown(editor.state, 4)).toBe(false)
        expect(editor.head()).toBe(editor.state.doc.line(4).to)
        expect(parkedImageLine(editor.state)).toBeNull()
    })

    it('the caret moved along its line shows its markdown, as any caret on an image line does', () => {
        const editor = tappedWhileOpen()
        editor.select(editor.state.doc.line(4).to)
        expect(parkedImageLine(editor.state)).toBeNull()
        expect(pictureShown(editor.state, 4)).toBe(false)
    })

    it('the caret moved off it leaves it drawn', () => {
        const editor = tappedWhileOpen()
        editor.select(editor.state.doc.line(3).to)
        expect(pictureShown(editor.state, 4)).toBe(true)
        expect(selectedImageLine(editor.state)).toBeNull()
    })

    const key = (name: string, held: { ctrlKey?: boolean } = {}) => ({ key: name, ctrlKey: held.ctrlKey ?? false, metaKey: false, altKey: false })

    for (const name of ['s', ' ', 'Enter', 'Tab', 'Backspace', 'Delete']) {
        it(`${name === ' ' ? 'Space' : name} at the parked caret opens the tapped picture as text and writes nothing`, () => {
            const editor = tappedWhileOpen()
            const doc = editor.state.doc.toString()
            const spec = parkedKeySpec(editor.state, key(name))
            expect(spec).not.toBeNull()
            editor.dispatch(editor.state.update(spec!))
            expect(editor.state.doc.toString()).toBe(doc)
            expect(pictureShown(editor.state, 4)).toBe(false)
            expect(editor.head()).toBe(editor.state.doc.line(4).to)
        })
    }

    it('an arrow, a shortcut, or any key with no caret parked, is not the parked caret’s', () => {
        const editor = tappedWhileOpen()
        expect(parkedKeySpec(editor.state, key('ArrowRight'))).toBeNull()
        expect(parkedKeySpec(editor.state, key('z', { ctrlKey: true }))).toBeNull()
        expect(parkedKeySpec(editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] }).state, key('s'))).toBeNull()
    })

    it('what an input method, a paste or a cut writes on its line opens it as text instead', () => {
        for (const userEvent of ['input.type', 'input.paste', 'delete.cut', 'delete.backward']) {
            const editor = tappedWhileOpen()
            const doc = editor.state.doc.toString()
            const at = editor.head()
            const changes = userEvent.startsWith('delete') ? { from: at - 1, to: at } : { from: at, insert: 'beans' }
            editor.dispatch(editor.state.update({ changes, userEvent }))
            expect(editor.state.doc.toString(), userEvent).toBe(doc)
            expect(pictureShown(editor.state, 4), userEvent).toBe(false)
        }
    })

    it('a peer’s edit on its line goes ahead', () => {
        const editor = tappedWhileOpen()
        editor.dispatch(editor.state.update({ changes: { from: editor.state.doc.line(4).to, insert: ' and more' } }))
        expect(editor.state.doc.line(4).text).toMatch(/ and more$/)
    })

    it('a line written above it leaves the caret parked on it, on its new line', () => {
        const editor = tappedWhileOpen()
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- Orchard\n' } }))
        expect(parkedImageLine(editor.state)).toBe(5)
        expect(pictureShown(editor.state, 5)).toBe(true)
    })

    for (const row of [
        { rule: 'the caret moving', leave: (e: HeadlessEditor) => e.select(e.state.doc.line(3).to) },
        { rule: 'a key typed', leave: (e: HeadlessEditor) => e.type('s') },
        { rule: 'its line deleted', leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ changes: { from: e.state.doc.line(2).from, to: e.state.doc.line(3).from } })) },
        {
            // The image under it moves up to its place, and is not selected in its stead.
            rule: 'its line deleted, with another image straight under it',
            leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ changes: { from: e.state.doc.line(2).from, to: e.state.doc.line(4).from } })),
        },
        {
            rule: 'its line written into something that is no image',
            leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ changes: { from: e.state.doc.line(2).to, insert: ' and more' } })),
        },
    ]) {
        it(`${row.rule} puts its actions away`, () => {
            const editor = tapped()
            row.leave(editor)
            expect(selectedImageLine(editor.state)).toBeNull()
        })
    }
})

// A click of a mouse on a rendered image shows its markdown, with the caret at the end of it, as
// Edit as text does (augmentations/image-embed.ts → imageClickSpec). The caret leaving the line of a
// picture opened as text draws that picture again, so a click on another picture does. The clicks
// themselves, in a browser: tests-client/image-mouse.test.ts.
describe('a click on a rendered image shows its markdown, and draws any other picture opened as text again (EtherPK)', () => {
    const DOC = '- Garden¦\n- ![Beds|800](../assets/beds.png)\n- Kitchen\n- ![Shed|800](../assets/shed.png)'
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })

    const click = (editor: HeadlessEditor, n: number) => editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(n).from)))
    const tap = (editor: HeadlessEditor, n: number) => editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(n).from)))

    it('the clicked image shows its markdown, with the caret at its end', () => {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        click(editor, 2)
        expect(pictureShown(editor.state, 2)).toBe(false)
        expect(editor.head()).toBe(editor.state.doc.line(2).to)
        expect(selectedImageLine(editor.state)).toBeNull()
    })

    it('a click on another image while one shows its markdown draws that one again', () => {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        click(editor, 2)
        click(editor, 4)
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(pictureShown(editor.state, 4)).toBe(false)
        expect(editor.head()).toBe(editor.state.doc.line(4).to)
    })

    it('a click on an image a tap selected puts its actions away and shows its markdown', () => {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        tap(editor, 2)
        click(editor, 2)
        expect(selectedImageLine(editor.state)).toBeNull()
        expect(pictureShown(editor.state, 2)).toBe(false)
    })

    it('a click on another image with the caret parked on a tapped one draws the tapped one and shows the clicked one’s markdown', () => {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        click(editor, 2)
        tap(editor, 4)
        expect(parkedImageLine(editor.state)).toBe(4)
        click(editor, 2)
        expect(parkedImageLine(editor.state)).toBeNull()
        expect(pictureShown(editor.state, 4)).toBe(true)
        expect(pictureShown(editor.state, 2)).toBe(false)
    })
})

// The Context Menu key and Shift+F10, with the caret on an image line over an asset, raise the
// asset's Context Menu, as a right-click on its picture does (augmentations/image-embed.ts →
// imageMenuTargetAtCaret). Anywhere else the keys are the link's, the spelling's or the line's. The
// keys and the menu, in a browser: tests-client/asset-actions.test.ts.
describe('the Context Menu key on an image line raises its asset’s menu (Windows and GTK context-menu keys)', () => {
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })
    const targetAt = (doc: string) => imageMenuTargetAtCaret(editorFixture(doc, { caret: '¦', extensions: [imageAugmentation] }).state)

    for (const row of [
        { rule: 'a bullet’s image', doc: '- Garden\n- ![Beds|800](../assets/beds.png)¦', target: { ref: '../assets/beds.png', line: 2 } },
        { rule: 'an image on its own line, the caret anywhere on it', doc: '- Garden\n\n![Be¦ds](../assets/beds.png)', target: { ref: '../assets/beds.png', line: 3 } },
        { rule: 'a task’s image', doc: '- [ ] ![Gate](../assets/gate.png)¦', target: { ref: '../assets/gate.png', line: 1 } },
        { rule: 'an image from the network has no asset menu', doc: '- ![Beds](https://example.com/beds.png)¦', target: null },
        { rule: 'a line of text', doc: '- Garden¦\n- ![Beds](../assets/beds.png)', target: null },
        { rule: 'an image written inside prose, which is a link', doc: '- see ![Beds](../assets/beds.png)¦ here', target: null },
        { rule: 'an image line inside a code fence', doc: '```\n![Beds](../assets/beds.png)¦\n```', target: null },
    ]) {
        it(row.rule, () => {
            const target = targetAt(row.doc)
            expect(target === null ? null : { ref: target.ref, line: target.line }).toEqual(row.target)
            if (target) expect(target).toMatchObject({ kind: 'asset', occurrence: 0 })
        })
    }

    it('carries the line it stands on, so the menu has the line’s rows too', () => {
        const editor = editorFixture('- Garden\n- ![Beds|800](../assets/beds.png)¦', { caret: '¦', extensions: [imageAugmentation, editorDocument.of({ concept: 'Garden', panelId: 'pane-1' })] })
        const target = imageMenuTargetAtCaret(editor.state)
        expect(target?.editorLine).toEqual({ concept: 'Garden', panelId: 'pane-1', line: 2, text: '- ![Beds|800](../assets/beds.png)' })
        expect(editorLineOf(target!)).toEqual(target?.editorLine)
    })

    it('a caret a tap parked on a picture raises that picture’s menu', () => {
        const editor = editorFixture('- Garden¦\n- ![Beds|800](../assets/beds.png)\n- ![Shed|800](../assets/shed.png)', { caret: '¦', extensions: [imageAugmentation] })
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(2).from)))
        editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(3).from)))
        expect(imageMenuTargetAtCaret(editor.state)?.ref).toBe('../assets/shed.png')
    })
})

// Rotate on a picture's actions shows it a quarter turn clockwise, still drawn, with Rotate again, Save
// and Cancel in place of its actions (augmentations/image-rotate.ts). Nothing is stored until Save,
// which tests in image-rotation.test.ts; the buttons in a browser: tests-client/image-rotate.test.ts.
describe('Rotate shows a picture turned until it is saved or cancelled (EtherPK)', () => {
    const DOC = '- Garden¦\n- ![Beds|800](../assets/beds.png)\n- Kitchen\n- ![Shed|800](../assets/shed.png)'
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })

    function rotating(): HeadlessEditor {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        editor.dispatch(editor.state.update(startRotationSpec(editor.state, 2)))
        return editor
    }

    it('shows the picture a quarter turn clockwise, still drawn, with the caret where it was', () => {
        const editor = editorFixture(DOC, { caret: '¦', extensions: [imageAugmentation] })
        const caret = editor.head()
        editor.dispatch(editor.state.update(startRotationSpec(editor.state, 2)))
        expect(rotatingImageLine(editor.state)).toBe(2)
        expect(pictureRotation(editor.state)?.turns).toBe(1)
        expect(pictureShown(editor.state, 2)).toBe(true)
        expect(editor.head()).toBe(caret)
    })

    it('Rotate again turns it a quarter turn more, and back to how it is stored after four', () => {
        const editor = rotating()
        const turns = [1, 2, 3].map(() => {
            editor.dispatch(editor.state.update(turnRotationSpec()))
            return pictureRotation(editor.state)?.turns
        })
        expect(turns).toEqual([2, 3, 0])
    })

    it('a line written above it keeps the turn, on its new line', () => {
        const editor = rotating()
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- Orchard\n' } }))
        expect(rotatingImageLine(editor.state)).toBe(3)
    })

    for (const row of [
        { rule: 'Cancel', leave: (e: HeadlessEditor) => e.dispatch(e.state.update(endRotationSpec())) },
        { rule: 'the caret moving', leave: (e: HeadlessEditor) => e.select(e.state.doc.line(3).to) },
        { rule: 'its line deleted', leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ changes: { from: e.state.doc.line(2).from, to: e.state.doc.line(3).from } })) },
        { rule: 'its line written into something that is no image', leave: (e: HeadlessEditor) => e.dispatch(e.state.update({ changes: { from: e.state.doc.line(2).to, insert: ' and more' } })) },
    ]) {
        it(`${row.rule} ends it with nothing changed`, () => {
            const editor = rotating()
            const before = editor.state.doc.toString()
            row.leave(editor)
            expect(rotatingImageLine(editor.state)).toBeNull()
            if (row.rule === 'Cancel' || row.rule === 'the caret moving') expect(editor.state.doc.toString()).toBe(before)
        })
    }
})

// A press on an image line outside its picture (the revealed markdown, or beside a bullet's
// picture) is CodeMirror's own pointer gesture, started and followed through the browser's hit test
// (augmentations/image-embed.ts → imageLineGesture). The places themselves, with real layout, and
// a press that stays a click while the line reflows under it: tests-client/image-caret.test.ts.
describe('a pointer selection on an image line selects as on any line (CodeMirror)', () => {
    // `§` and `¶` mark the selection's two ends here, the size hint's `|` being literal.
    const LINE = '![Garden beds|300](../assets/beds.png)'
    const DOC = `- Notes\n${LINE}\n- Kitchen`
    const { state } = editorFixture(`${DOC}§`, { caret: '§' })
    const at = (text: string) => DOC.indexOf(text)
    const selected = (selection: EditorSelection) => DOC.slice(selection.main.from, selection.main.to)

    for (const row of [
        { rule: 'a click puts the caret at the place', anchor: at('beds|'), head: at('beds|'), clicks: 1, text: '', headAt: at('beds|') },
        { rule: 'a drag selects from the press to the pointer', anchor: at('Garden'), head: at('|300'), clicks: 1, text: 'Garden beds', headAt: at('|300') },
        { rule: 'a drag backwards keeps the press as the anchor', anchor: at('|300'), head: at('Garden'), clicks: 1, text: 'Garden beds', headAt: at('Garden') },
        { rule: 'a double click selects the word', anchor: at('arden'), head: at('arden'), clicks: 2, text: 'Garden', headAt: at(' beds') },
        { rule: 'a double click between words selects the punctuation there', anchor: at('](..'), head: at('](..'), clicks: 2, text: '](../', headAt: at('assets') },
        { rule: 'a drag after a double click selects by whole words', anchor: at('arden'), head: at('eds|'), clicks: 2, text: 'Garden beds', headAt: at('|300') },
        { rule: 'a drag backwards after a double click keeps the word pressed', anchor: at('eds|'), head: at('arden'), clicks: 2, text: 'Garden beds', headAt: at('Garden') },
        { rule: 'a triple click selects the line with its break', anchor: at('beds|'), head: at('beds|'), clicks: 3, text: `${LINE}\n`, headAt: at('- Kitchen') },
    ]) {
        it(row.rule, () => {
            const selection = imageLineGesture(state, row.anchor, row.head, row.clicks)
            expect(selected(selection)).toBe(row.text)
            expect(selection.main.head).toBe(row.headAt)
        })
    }

    it('Shift+click extends the selection there was to the click', () => {
        const before = EditorSelection.single(at('Garden'))
        const selection = imageLineGesture(state, at('|300'), at('|300'), 1, before)
        expect(selected(selection)).toBe('Garden beds')
        expect(selection.main.anchor).toBe(at('Garden'))
    })
})

// A drag of an image's resize handle writes the width into its size hint on release, and a double
// click on the handle removes the hint (augmentations/resize-handle.ts → displayWidthChange; the
// pure rules are in resize-handle.test.ts, the gesture in tests-client/image-resize.test.ts).
describe('the resize handle writes an image’s width into its hint (Logseq)', () => {
    // `§` is the caret here, the size hint's `|` being literal.
    for (const row of [
        { rule: 'a drag to 320px replaces the hint', width: 320, before: '- ![Garden|800](../assets/garden.png)\n- other§', after: '- ![Garden|320](../assets/garden.png)\n- other§' },
        { rule: 'a drag adds a hint where there is none', width: 320, before: '![Garden](../assets/garden.png)\n\nother§', after: '![Garden|320](../assets/garden.png)\n\nother§' },
        { rule: 'a width x height hint becomes the width', width: 320, before: '- ![Garden|640x480](../assets/garden.png)\n- other§', after: '- ![Garden|320](../assets/garden.png)\n- other§' },
        { rule: 'a double click removes the hint', width: null, before: '- ![Garden|800](../assets/garden.png)\n- other§', after: '- ![Garden](../assets/garden.png)\n- other§' },
    ]) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { caret: '§' })
            editor.dispatch(editor.state.update(displayWidthChange(editor.state, 0, '../assets/garden.png', row.width)!))
            const { doc, selection } = editor.state
            const text = doc.toString()
            expect(text.slice(0, selection.main.head) + '§' + text.slice(selection.main.head)).toBe(row.after)
        })
    }
})

// A drag of a Map Block's resize handle writes its size line on release, and a double click removes
// it (map-text.ts → mapSizeEdits, through the widget's edit; the gesture is in
// tests-client/map-block.test.ts).
describe('the resize handle writes a Map Block’s size line (Logseq)', () => {
    const size = { width: 640, height: 380 }
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'map', { height: () => 320, mount: () => ({ update: () => {}, destroy: () => {} }) })
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    const garden = 'Garden @ 50.74860, -4.07890'
    for (const row of [
        { rule: 'a drag puts the line first in a map that has none', size, before: `|Intro\n\`\`\`map\n${garden}\n\`\`\``, after: `Intro\n\`\`\`map\nsize 640x380\n${garden}\n\`\`\`` },
        { rule: 'a drag changes the line where it is', size, before: `|Intro\n\`\`\`map\n${garden}\nsize x500\n\`\`\``, after: `Intro\n\`\`\`map\n${garden}\nsize 640x380\n\`\`\`` },
        { rule: 'a drag clears a second size line a merge left, and a line that does not read stays', size, before: `|Intro\n\`\`\`map\nsize 500x300\nsize 600x300\nsize 640\n\`\`\``, after: `Intro\n\`\`\`map\nsize 640x380\nsize 640\n\`\`\`` },
        { rule: 'the line goes in at a bullet’s column on a map opened on its line', size, before: `|- Intro\n- \`\`\`map\n  ${garden}\n  \`\`\``, after: `- Intro\n- \`\`\`map\n  size 640x380\n  ${garden}\n  \`\`\`` },
        { rule: 'a double click removes the line', size: null, before: `|Intro\n\`\`\`map\nsize 640x380\n${garden}\n\`\`\``, after: `Intro\n\`\`\`map\n${garden}\n\`\`\`` },
    ]) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { extensions: [interactiveFenceAugmentation()] })
            const fence = interactiveFences(editor.state)[0]
            const id = fenceIdAt(editor.state, fence.blockFrom)!
            const changes = widgetEditsChanges(editor.state, id, mapSizeEdits(fence.body, row.size))
            editor.dispatch(editor.state.update({ changes: changes!, userEvent: 'input.fence' }))
            expect(editor.state.doc.toString()).toBe(row.after)
        })
    }
})

// A click on a task's checkbox ticks or unticks it, never cycling it to a plain bullet
// (augmentations/task-checkbox.ts), and brings the tasks nested under it along as the task toggle
// does (Editor Content Rules → Tasks nested under a task).
describe('a click on a task’s checkbox (EtherPK)', () => {
    function click(before: string, line: number): string {
        const editor = editorFixture(before)
        const spec = checkboxClick(editor.state, editor.state.doc.line(line).from + lineIndent(editor.state.doc.line(line).text) + 3)
        if (spec) editor.dispatch(editor.state.update(spec))
        return editor.fixture()
    }

    it('ticks the task and every task nested under it, through a plain bullet', () => {
        expect(click('- [ ] a\n  - b\n    - [ ] c\n- [ ] d|', 1)).toBe('- [x] |a\n  - b\n    - [x] c\n- [ ] d')
    })

    it('unticks them, leaving a Cancelled one ticked', () => {
        expect(click('- [x] a\n  - [x] #C b\n  - [x] c|', 1)).toBe('- [ ] |a\n  - [x] #C b\n  - [ ] c')
    })

    it('ticks a nested task alone, its parent left open', () => {
        expect(click('- [ ] a\n  - [ ] b|', 2)).toBe('- [ ] a\n  - [x] |b')
    })

    it('is one undo step', () => {
        const editor = editorFixture('- [ ] a|\n  - [ ] b')
        editor.dispatch(editor.state.update(checkboxClick(editor.state, 3)!))
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- [ ] a|\n  - [ ] b')
    })
})

// The line menu's status and priority rows (commands/task-status-commands.ts) write a task as a
// Kanban card's menu does (ADR 0113), with the nested tasks a Done, Archive or untick brings along
// (Editor Content Rules → Tasks nested under a task).
describe('the line menu sets a task’s status and priority, as a Kanban card’s menu does (EtherPK)', () => {
    function set(before: string, line: number, changes: Parameters<typeof taskChangeSpec>[3]): string {
        const editor = editorFixture(before)
        const spec = taskChangeSpec(editor.state, line, editor.state.doc.line(line).text, changes)
        if (spec) editor.dispatch(editor.state.update(spec))
        return editor.fixture()
    }

    it('writes a status as its one state tag, the caret staying on its word', () => {
        expect(set('- [ ] #P1 #W water the be|ans', 1, { status: 'doing' })).toBe('- [ ] #P1 #D water the be|ans')
    })

    it('moves a caret in the rewritten tag run past it, never into the checkbox', () => {
        expect(set('- [ ] #D| water', 1, { status: 'done' })).toBe('- [x] |water')
    })

    it('ticks the nested tasks with a task marked Done, through a plain bullet', () => {
        expect(set('- [ ] a|\n  - b\n    - [ ] c\n- [ ] d', 1, { status: 'done' })).toBe('- [x] a|\n  - b\n    - [x] c\n- [ ] d')
    })

    it('unticks the nested Done tasks of a Done task marked Doing, but a Cancelled one', () => {
        expect(set('- [x] a|\n  - [x] #C b\n  - [x] c', 1, { status: 'doing' })).toBe('- [ ] #D a|\n  - [x] #C b\n  - [ ] c')
    })

    it('sets and removes a priority on its own line alone', () => {
        expect(set('- [x] a|\n  - [x] b', 1, { priority: 2 })).toBe('- [x] #P2 a|\n  - [x] b')
        expect(set('- [ ] #P2 #W a|', 1, { priority: null })).toBe('- [ ] #W a|')
    })

    it('is one undo step, apart from the edit before it', () => {
        const editor = editorFixture('- [ ] a|\n  - [ ] b')
        editor.type('x')
        editor.dispatch(editor.state.update(taskChangeSpec(editor.state, 1, '- [ ] ax', { status: 'done' })!))
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- [ ] ax|\n  - [ ] b')
    })

    it('writes nothing to a line that changed after the menu opened', () => {
        const editor = editorFixture('- [ ] new line|\n- [ ] a')
        expect(taskChangeSpec(editor.state, 1, '- [ ] a', { status: 'done' })).toBeNull()
    })

    it('leaves the # helper shut, wherever the write leaves the caret', () => {
        const editor = editorFixture('- [ ] #P1| water', { extensions: [taskTagCompletion()] })
        editor.dispatch(editor.state.update(taskChangeSpec(editor.state, 1, '- [ ] #P1 water', { priority: 2 })!))
        expect(editor.fixture()).toBe('- [ ] #P2| water')
        expect(editor.state.facet(showTooltip).filter(Boolean)).toEqual([])
    })
})

// A row of the `#` helper takes the typed `#query` off the line and writes the tag into the run, so
// it can only be offered where that query is the whole of the word the caret is in: from inside a
// tag, a row would leave the rest of it behind as a word of its own (`#P|2` would become `#P1 2`).
describe('the # helper opens at the end of what is typed, never inside a tag or a hash word (EtherPK)', () => {
    const rows: { rule: string; before: string; open: boolean }[] = [
        { rule: 'at the end of a tag', before: '- [ ] #P2| water', open: true },
        { rule: 'on a # typed in front of a word', before: '- [ ] #|water', open: true },
        { rule: 'not inside a tag', before: '- [ ] #P|2 water', open: false },
        { rule: 'not inside a tag in lower case', before: '- [ ] #p|2 water', open: false },
        { rule: 'not on the # of a tag', before: '- [ ] #|P2 water', open: false },
        { rule: 'not inside a dated tag', before: '- [ ] #D-2026|-09-15 water', open: false },
        { rule: 'not inside a Free Tag', before: '- [ ] #wat|er the beans', open: false },
    ]
    for (const row of rows) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { extensions: [taskTagCompletion()] })
            expect(editor.state.facet(showTooltip).filter(Boolean)).toHaveLength(row.open ? 1 : 0)
        })
    }
})

/** A key as the live keymap takes it: an open popover's binding comes first, then the stack's. */
function pressThroughMenu(editor: ReturnType<typeof editorFixture>, name: string): void {
    const view = {
        get state() {
            return editor.state
        },
        dispatch(spec: TransactionSpec | Transaction) {
            editor.dispatch('startState' in spec ? spec : editor.state.update(spec))
        },
    }
    for (const binding of editor.state.facet(keymap).flat()) {
        if (binding.key === name && binding.run?.(view as never)) return
    }
    editor.key(name)
}

// Obsidian offers the tags a vault uses as a `#` word is typed. Here they follow the Task Tag rows,
// and only once a letter is typed, so a bare `#` is the same list it always was. Nothing in these
// fixtures but `zinnia` holds a `z`, so whether the menu opens says whether a Free Tag row is there.
describe('the # helper offers the graph\'s Free Tags once a letter is typed (Obsidian)', () => {
    type Editor = ReturnType<typeof editorFixture>

    const landFreeTags = (editor: Editor, used: string[]) =>
        editor.dispatch(editor.state.update({ effects: [learnedFreeTags.of(used), refreshOpenPopovers.of(null)] }))

    const rows: { rule: string; before: string; used: string[]; open: boolean }[] = [
        { rule: 'a letter a used tag holds', before: '- [ ] water #z|', used: ['zinnia'], open: true },
        { rule: 'not a letter no used tag holds', before: '- [ ] water #z|', used: ['paint'], open: false },
        { rule: 'not on a plain bullet', before: '- water #z|', used: ['zinnia'], open: false },
        { rule: 'not in code', before: '- [ ] water `#z|`', used: ['zinnia'], open: false },
        { rule: 'not for a tag the task already has', before: '- [ ] #zinnia water #z|', used: ['zinnia'], open: false },
        { rule: 'not for the whole of a used tag, where Enter means a new line', before: '- [ ] water #zinnia|', used: ['zinnia'], open: false },
        { rule: 'a longer tag than the word typed', before: '- [ ] water #zinnia|', used: ['zinnia', 'zinnia-seeds'], open: true },
    ]
    for (const row of rows) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { extensions: [taskTagCompletion()] })
            landFreeTags(editor, row.used)
            expect(editor.state.facet(showTooltip).filter(Boolean)).toHaveLength(row.open ? 1 : 0)
        })
    }

    // A pick writes in place, because a Free Tag means nothing to the tag run. A whole tag already
    // typed has no row and leaves nothing highlighted: an open menu takes Enter and Tab otherwise, and
    // a tag often ends a line, so `#call` would become Cancelled and `#zinnia` `#zinnia-seeds`.
    const keyRows: { rule: string; before: string; used: string[]; keys: string[]; after: string; open?: boolean }[] = [
        { rule: 'a pick replaces what is typed where it stands', before: '- [ ] water #zi|', used: ['zinnia'], keys: ['Enter'], after: '- [ ] water #zinnia|', open: false },
        { rule: 'a pick among the words leaves them where they are', before: '- [ ] #zi| water', used: ['zinnia'], keys: ['Enter'], after: '- [ ] #zinnia| water', open: false },
        { rule: 'a pick writes the spelling the graph uses', before: '- [ ] water #ZI|', used: ['Zinnia'], keys: ['Enter'], after: '- [ ] water #Zinnia|' },
        { rule: 'the Enter after a pick makes a new line', before: '- [ ] water #zi|', used: ['zinnia'], keys: ['Enter', 'Enter'], after: '- [ ] water #zinnia\n- [ ] |' },
        { rule: 'one undo takes a pick back', before: '- [ ] water #zi|', used: ['zinnia'], keys: ['Enter', 'Mod-z'], after: '- [ ] water #zi|' },
        { rule: 'Enter on a whole tag makes a new line, past a longer tag', before: '- [ ] water #zinnia|', used: ['zinnia', 'zinnia-seeds'], keys: ['Enter'], after: '- [ ] water #zinnia\n- [ ] |' },
        { rule: 'Enter on a whole tag makes a new line, past a Task Tag its letters reach', before: '- [ ] water #call|', used: ['call'], keys: ['Enter'], after: '- [ ] water #call\n- [ ] |' },
        { rule: 'Tab on a whole tag indents', before: '- [ ] sow\n- [ ] water #zinnia|', used: ['zinnia', 'zinnia-seeds'], keys: ['Tab'], after: '- [ ] sow\n  - [ ] water #zinnia|' },
        { rule: 'the arrow keys still reach the rows from a whole tag', before: '- [ ] water #zinnia|', used: ['zinnia', 'zinnia-seeds'], keys: ['ArrowDown', 'Enter'], after: '- [ ] water #zinnia-seeds|' },
    ]
    for (const row of keyRows) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { extensions: [taskTagCompletion()] })
            landFreeTags(editor, row.used)
            for (const key of row.keys) pressThroughMenu(editor, key)
            expect(editor.fixture()).toBe(row.after)
            if (row.open !== undefined) expect(editor.state.facet(showTooltip).filter(Boolean)).toHaveLength(row.open ? 1 : 0)
        })
    }

    // The index answers when it can, so an answer can land after the menu was shut on purpose.
    const shutRows: { rule: string; before: string; shut: (editor: ReturnType<typeof editorFixture>) => void }[] = [
        { rule: 'an answer landing after Escape leaves the menu shut', before: '- [ ] water #t|', shut: (editor) => pressThroughMenu(editor, 'Escape') },
        { rule: 'an answer landing after a pick leaves the menu shut', before: '- [ ] water #zi|', shut: (editor) => pressThroughMenu(editor, 'Enter') },
        {
            rule: 'an answer landing after a line menu write leaves the menu shut',
            before: '- [ ] #P1| water',
            shut: (editor) => editor.dispatch(editor.state.update(taskChangeSpec(editor.state, 1, '- [ ] #P1 water', { priority: 2 })!)),
        },
    ]
    for (const row of shutRows) {
        it(row.rule, () => {
            const used = ['zinnia', 'zinnia-seeds', 'trellis', 'p2-seeds']
            const editor = editorFixture(row.before, { extensions: [taskTagCompletion()] })
            landFreeTags(editor, used)
            row.shut(editor)
            expect(editor.state.facet(showTooltip).filter(Boolean)).toEqual([])
            landFreeTags(editor, used)
            expect(editor.state.facet(showTooltip).filter(Boolean)).toEqual([])
        })
    }
})

// The Command Menu is asked for, by typing `/` or pressing the slash button. A caret that only arrives
// behind a `/` has not asked, and an open menu takes Enter, so a new line there would run a row.
describe('the Command Menu opens on a typed /, never on the caret arriving behind one (VS Code)', () => {
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerCommandMenuItem(registry, { id: 'garden.agent', title: 'Agent', command: 'garden.agent' })
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    type Editor = ReturnType<typeof editorFixture>
    const rows: { rule: string; before: string; act: (editor: Editor) => void; open: boolean }[] = [
        { rule: 'a typed / opens it', before: '- |', act: (e) => e.type('/'), open: true },
        { rule: 'it stays open as the query is typed', before: '- |', act: (e) => [...'/ag'].forEach((key) => e.type(key)), open: true },
        { rule: 'it stays open as the caret moves within the query', before: '- |', act: (e) => { [...'/ag'].forEach((key) => e.type(key)); e.select(4) }, open: true },
        { rule: 'it comes back when a key that matched nothing is deleted', before: '- |', act: (e) => { [...'/agx'].forEach((key) => e.type(key)); e.key('Backspace') }, open: true },
        { rule: 'a document opened with the caret behind a / stays shut', before: '- /|', act: () => {}, open: false },
        { rule: 'a caret placed behind a / stays shut', before: '- / water\n- a|', act: (e) => e.select(3), open: false },
        { rule: 'a caret placed behind a slash word stays shut', before: '- /ag\n- a|', act: (e) => e.select(5), open: false },
        { rule: 'Backspace onto a / stays shut', before: '- /a|', act: (e) => e.key('Backspace'), open: false },
        { rule: 'Backspace onto a slash word stays shut', before: '- /ag |', act: (e) => e.key('Backspace'), open: false },
        { rule: 'a key typed in a slash word already there stays shut', before: '- /a|', act: (e) => e.type('g'), open: false },
        { rule: 'a pasted / stays shut', before: '- |', act: (e) => e.paste('/'), open: false },
        { rule: 'an undo that brings a / back stays shut', before: '- /|', act: (e) => { e.key('Backspace'); e.key('Mod-z') }, open: false },
        { rule: 'a change from elsewhere stays shut', before: '- /|\n- a', act: (e) => e.dispatch(e.state.update({ changes: { from: 7, insert: 'b' } })), open: false },
        { rule: 'a caret that leaves the query and comes back stays shut', before: '- |', act: (e) => { [...'/ag'].forEach((key) => e.type(key)); e.select(0); e.select(5) }, open: false },
        { rule: 'an open menu closes when the caret reaches another slash word', before: '- /ag\n- |', act: (e) => { e.type('/'); e.select(5) }, open: false },
        { rule: 'it stays open through a change on a line above', before: '- a\n- |', act: (e) => { [...'/ag'].forEach((key) => e.type(key)); e.dispatch(e.state.update({ changes: { from: 0, insert: 'b' } })) }, open: true },
        { rule: 'it stays open through an indent put in front of the /', before: '|', act: (e) => { [...'/ag'].forEach((key) => e.type(key)); e.dispatch(e.state.update({ changes: { from: 0, insert: '  ' } })) }, open: true },
        { rule: 'a letter put in front of the / by someone else closes it', before: '|', act: (e) => { [...'/ag'].forEach((key) => e.type(key)); e.dispatch(e.state.update({ changes: { from: 0, insert: 'x' } })) }, open: false },
    ]
    for (const row of rows) {
        it(row.rule, () => {
            const editor = editorFixture(row.before, { extensions: [slashCompletion()] })
            row.act(editor)
            expect(editor.state.facet(showTooltip).filter(Boolean)).toHaveLength(row.open ? 1 : 0)
        })
    }

    it('a / typed in front of a drawn fence opens it, where the fence keeps its own line', () => {
        const registry = createContributionRegistry()
        registerCommandMenuItem(registry, { id: 'garden.agent', title: 'Agent', command: 'garden.agent' })
        registerInteractiveFence(registry, 'garden.plan', { height: () => 400, mount: () => ({ update: () => {}, destroy: () => {} }) })
        setActiveContributionRegistry(registry)
        const editor = editorFixture('|```garden.plan\n{"id":"k1"}\n```', { extensions: [interactiveFenceAugmentation(), slashCompletion()] })
        editor.type('/')
        expect(editor.fixture()).toBe('/|\n```garden.plan\n{"id":"k1"}\n```')
        expect(editor.state.facet(showTooltip).filter(Boolean)).toHaveLength(1)
    })
})

// The Command Menu lists its rows under three headings, as a VS Code Quick Pick lists its items under
// separators: a heading is drawn only over rows, it is never a row, and the arrow keys pass over it.
describe('the Command Menu lists its rows under Insert, Go to and Settings, and its keys pass over the headings (VS Code)', () => {
    let ran: string[]
    beforeEach(() => {
        ran = []
        const registry = createContributionRegistry()
        const commands = createCommandRegistry()
        // Registered out of the menu's order: a row carries its own group and place in it.
        const rows: { id: string; title: string; group?: string; order?: number; actsOnText?: boolean }[] = [
            { id: 'garden.spelling', title: 'Spell check', group: 'Settings', order: 10 },
            { id: 'garden.search', title: 'Search', group: 'Go to', order: 10 },
            { id: 'garden.today', title: 'Today', group: 'Insert', order: 20 },
            { id: 'garden.table', title: 'Table', group: 'Insert', order: 10 },
            // Rows from an extension written before the headings: no group, or one the menu lacks.
            { id: 'garden.board', title: 'Open board', group: 'Tasks' },
            { id: 'garden.sketch', title: 'Sketch', actsOnText: true },
        ]
        for (const row of rows) {
            registerCommandMenuItem(registry, { ...row, command: row.id })
            commands.register(row.id, () => void ran.push(row.title))
        }
        setActiveContributionRegistry(registry)
        setActiveCommandRegistry(commands)
    })
    afterEach(() => {
        setActiveContributionRegistry(null)
        setActiveCommandRegistry(null)
    })

    const typed = (text: string, extensions: Extension[] = []) => {
        const editor = editorFixture('- |', { extensions: [slashCompletion(), ...extensions] })
        for (const key of text) editor.type(key)
        return editor
    }
    const insert = { group: 'Insert', titles: ['Table', 'Today', 'Sketch'] }
    const goTo = { group: 'Go to', titles: ['Search', 'Open board'] }
    const settings = { group: 'Settings', titles: ['Spell check'] }

    const shows: { rule: string; typed: string; part?: boolean; shown: { group: string; titles: string[] }[] }[] = [
        { rule: 'a bare / lists Insert, then Go to, then Settings, each in its own order', typed: '/', shown: [insert, goTo, settings] },
        { rule: 'a row with no heading of the menu is under Insert when it acts on the text, else under Go to', typed: '/sketch', shown: [{ group: 'Insert', titles: ['Sketch'] }] },
        { rule: 'a query keeps the headings and drops one with no row left', typed: '/s', shown: [{ group: 'Insert', titles: ['Sketch'] }, { group: 'Go to', titles: ['Search'] }, settings] },
        { rule: 'the heading holding the best match comes first', typed: '/search', shown: [{ group: 'Go to', titles: ['Search'] }] },
        // Search holds the letter earliest, so Go to leads; Insert and Settings tie and keep their order.
        { rule: 'a heading whose rows match better comes before an earlier one', typed: '/e', shown: [{ group: 'Go to', titles: ['Search', 'Open board'] }, { group: 'Insert', titles: ['Sketch', 'Table'] }, settings] },
        { rule: 'an editor showing part of a document has the one heading, Insert', typed: '/', part: true, shown: [{ group: 'Insert', titles: ['Sketch'] }] },
    ]
    for (const row of shows) {
        it(row.rule, () => {
            expect(commandMenuShown(typed(row.typed, row.part ? [showsPart()] : []).state)).toEqual(row.shown)
        })
    }

    // The highlight counts rows only, so no key ever rests on a heading: Enter after each run of
    // arrow keys says which row it reached.
    const keys: { rule: string; keys: string[]; runs: string }[] = [
        { rule: 'Enter runs the first row under the first heading', keys: [], runs: 'Table' },
        { rule: 'ArrowDown from the last row under a heading goes to the first row under the next', keys: ['ArrowDown', 'ArrowDown', 'ArrowDown'], runs: 'Search' },
        { rule: 'ArrowUp from the first row under a heading goes to the last row under the one before', keys: ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp'], runs: 'Sketch' },
        { rule: 'ArrowUp from the first row wraps to the last row under the last heading', keys: ['ArrowUp'], runs: 'Spell check' },
        { rule: 'ArrowDown from the last row wraps to the first', keys: ['ArrowUp', 'ArrowDown'], runs: 'Table' },
    ]
    for (const row of keys) {
        it(row.rule, () => {
            const editor = typed('/')
            for (const key of [...row.keys, 'Enter']) pressThroughMenu(editor, key)
            expect(ran).toEqual([row.runs])
            expect(editor.fixture()).toBe('- |')
        })
    }
})

// Tidy on leave also moves a Task Tag written later in a task into its leading run, applied as the
// `#` helper applies the tag it is asked for (Editor Content Rules → Tidy on leave).
describe('a Task Tag written later in a task moves into its run as the caret leaves (EtherPK)', () => {
    type Leave = 'down' | 'up' | 'within'
    /**
     * Leave the caret's line as a headless editor can: `down` and `up` put the caret on the same
     * column of the next or previous line (ArrowDown and ArrowUp without a view's goal column),
     * `within` moves it to the start of the line's text, staying on the line.
     */
    function leave(before: string, way: Leave): ReturnType<typeof editorFixture> {
        const editor = editorFixture(before)
        const line = editor.state.doc.lineAt(editor.head())
        const column = editor.head() - line.from
        if (way === 'within') editor.select(line.from + 6)
        else {
            const to = editor.state.doc.line(line.number + (way === 'down' ? 1 : -1))
            editor.select(to.from + Math.min(column, to.length))
        }
        return editor
    }

    const rows: (Omit<Rule, 'key'> & { leave: Leave })[] = [
        { rule: 'a priority at the end of a task moves to the front', precedent: 'EtherPK', before: '- [ ] water the beans #P1|\n- [ ] weed the garden bed', leave: 'down', after: '- [ ] #P1 water the beans\n- [ ] weed the garden bed|' },
        { rule: 'a later priority replaces the one in the run, the caret below keeping its column', precedent: 'EtherPK', before: '- [ ] #P1 wa|ter #P2\n- Kitchen sink', leave: 'down', after: '- [ ] #P2 water\n- Kitchen si|nk' },
        { rule: 'a due date moves into the run', precedent: 'EtherPK', before: '- [ ] water #D-2026-09-15 the beans|\n- b', leave: 'down', after: '- [ ] #D-2026-09-15 water the beans\n- b|' },
        // A state tag sets the task's status, as a Kanban move to that lane does: one state tag, and the checkbox to match.
        { rule: 'a state tag #C cancels the task, ticking it', precedent: 'EtherPK', before: '- [ ] water the beans #C|\n- b', leave: 'down', after: '- [x] #C water the beans\n- b|' },
        { rule: 'a state tag #A archives the task, ticking it', precedent: 'EtherPK', before: '- [ ] water the beans #A|\n- b', leave: 'down', after: '- [x] #A water the beans\n- b|' },
        { rule: 'a state tag #W on a ticked task makes it Waiting, unticking it', precedent: 'EtherPK', before: '- [x] water the beans #W|\n- b', leave: 'down', after: '- [ ] #W water the beans\n- b|' },
        { rule: 'a state tag #D on an open task makes it Doing', precedent: 'EtherPK', before: '- [ ] water the beans #D|\n- b', leave: 'down', after: '- [ ] #D water the beans\n- b|' },
        { rule: 'a state tag #T replaces the state in the run, the task becoming Test', precedent: 'EtherPK', before: '- [ ] #W water the beans #T|\n- b', leave: 'down', after: '- [ ] #T water the beans\n- b|' },
        { rule: 'of several state tags the last written wins', precedent: 'EtherPK', before: '- [ ] water #C the beans #W|\n- b', leave: 'down', after: '- [ ] #W water the beans\n- b|' },
        { rule: 'a state tag keeps the priority and dates in the run', precedent: 'EtherPK', before: '- [ ] #P1 #D-2026-09-15 water the beans #C|\n- b', leave: 'down', after: '- [x] #P1 #C #D-2026-09-15 water the beans\n- b|' },
        // The tasks nested under it come along as a status menu or Kanban move brings them (task-cascade.ts).
        { rule: 'a state tag #A archives the nested tasks too', precedent: 'EtherPK', before: '- [ ] water the beans #A|\n  - [ ] weed the bed\n  - [x] dig\n- b', leave: 'down', after: '- [x] #A water the beans\n  - [x] #A weed the bed|\n  - [x] #A dig\n- b' },
        // A task list reads the tag where it was typed, so the ticked task read Archived before the caret left. Its nested tasks had not followed yet.
        { rule: 'a state tag #A on a ticked task archives the nested tasks too', precedent: 'EtherPK', before: '- [x] water the beans #A|\n  - [ ] weed the bed\n  - [x] dig\n- b', leave: 'down', after: '- [x] #A water the beans\n  - [x] #A weed the bed|\n  - [x] #A dig\n- b' },
        { rule: 'a state tag #A on a cancelled task archives the nested tasks too', precedent: 'EtherPK', before: '- [x] #C water the beans #A|\n  - [ ] weed the bed\n- b', leave: 'down', after: '- [x] #A water the beans\n  - [x] #A weed the bed|\n- b' },
        { rule: 'a state tag that unticks a task unticks the nested tasks, a cancelled one excepted', precedent: 'EtherPK', before: '- [x] water the beans #W|\n  - [x] weed the bed\n  - [x] #C dig\n- b', leave: 'down', after: '- [ ] #W water the beans\n  - [ ] weed the bed|\n  - [x] #C dig\n- b' },
        { rule: 'a state tag #C leaves the nested tasks as they are, as Mark as Cancelled does', precedent: 'EtherPK', before: '- [ ] water the beans #C|\n  - [ ] weed the bed\n- b', leave: 'down', after: '- [x] #C water the beans\n  - [ ] weed the bed|\n- b' },
        { rule: 'a state tag rewrites the run in its fixed order, a Free Tag in it after the Task Tags, as a Kanban move does', precedent: 'EtherPK', before: '- [ ] #garden #P1 water #W|\n- b', leave: 'down', after: '- [ ] #P1 #W #garden water\n- b|' },
        { rule: 'a Free Tag stays where it is written', precedent: 'EtherPK', before: '- [ ] water #garden the beans #P1|\n- b', leave: 'down', after: '- [ ] #P1 water #garden the beans\n- b|' },
        { rule: 'leaving upward moves it too, the caret where the move put it', precedent: 'EtherPK', before: '- Kitchen sink\n- [ ] water #P1 the bea|ns', leave: 'up', after: '- Kitchen sink|\n- [ ] #P1 water the beans' },
        { rule: 'a nested task’s tag moves within its own line', precedent: 'EtherPK', before: '- a\n  - [ ] water #P2 the beans|\n- b', leave: 'down', after: '- a\n  - [ ] #P2 water the beans\n- b|' },
        { rule: 'the tag moves after the whitespace is trimmed, content pulled up onto an empty task line', precedent: 'EtherPK', before: '- [ ]   \n  water the beans #P1  |\n- b', leave: 'down', after: '- [ ] #P1 water the beans\n- b|' },
        { rule: 'a tag in a code span stays', precedent: 'EtherPK', before: '- [ ] read `#P1` notes|\n- b', leave: 'down', after: '- [ ] read `#P1` notes\n- b|' },
        { rule: 'a tag in a wikilink stays', precedent: 'EtherPK', before: '- [ ] read [[Garden #P1]]|\n- b', leave: 'down', after: '- [ ] read [[Garden #P1]]\n- b|' },
        { rule: 'a tag in a URL or a markdown link stays', precedent: 'EtherPK', before: '- [ ] read https://example.com/#P1 [the #P2 notes](https://example.com)|\n- b', leave: 'down', after: '- [ ] read https://example.com/#P1 [the #P2 notes](https://example.com)\n- b|' },
        { rule: 'a tag in inline maths stays', precedent: 'EtherPK', before: '- [ ] solve $a #P1 b$|\n- b', leave: 'down', after: '- [ ] solve $a #P1 b$\n- b|' },
        { rule: 'a tag between two prices moves: the prices are not maths', precedent: 'Pandoc', before: '- [ ] seeds $5 each #P1 and the shed $10|\n- b', leave: 'down', after: '- [ ] #P1 seeds $5 each and the shed $10\n- b|' },
        { rule: 'a tag the run already carries stays set, the repeat removed', precedent: 'EtherPK', before: '- [ ] #P1 water the beans #P1|\n- b', leave: 'down', after: '- [ ] #P1 water the beans\n- b|' },
        { rule: 'a plain bullet is not a task: its tag stays', precedent: 'EtherPK', before: '- water the beans #P1|\n- b', leave: 'down', after: '- water the beans #P1\n- b|' },
        { rule: 'a caret that stays on the task changes nothing', precedent: 'EtherPK', before: '- [ ] water the beans #P1|\n- b', leave: 'within', after: '- [ ] |water the beans #P1\n- b' },
        { rule: 'a stray tag in lower case moves, written in upper case', precedent: 'EtherPK', before: '- [ ] water the beans #p1|\n- b', leave: 'down', after: '- [ ] #P1 water the beans\n- b|' },
        { rule: 'a stray state tag in lower case sets its status', precedent: 'EtherPK', before: '- [ ] water the beans #c|\n- b', leave: 'down', after: '- [x] #C water the beans\n- b|' },
        { rule: 'a tag in the run keeps the case it is written in', precedent: 'EtherPK', before: '- [ ] #p1 #d-2026-09-15 water|\n- b', leave: 'down', after: '- [ ] #p1 #d-2026-09-15 water\n- b|' },
    ]
    for (const row of rows) {
        it(`${row.leave}: ${row.rule} (${row.precedent})`, () => {
            expect(leave(row.before, row.leave).fixture()).toBe(row.after)
        })
    }

    it('moves nothing while the caret goes onto the task’s own soft line', () => {
        const editor = editorFixture('- [ ] water the beans #P1|\n  a note\n- b')
        editor.select(editor.text().indexOf('a note'))
        expect(editor.fixture()).toBe('- [ ] water the beans #P1\n  |a note\n- b')
    })

    it('moves the tag of the task Enter splits, the new task below it', () => {
        expect(press('- [ ] water the beans #P1|', 'Enter')).toBe('- [ ] #P1 water the beans\n- [ ] |')
    })

    it('leaves the new task Enter makes open when the state tag archives the tasks nested under the one left', () => {
        // The new first child is the block being typed in, not one the person archived: the cascade
        // skips the lines the leaving transaction itself wrote.
        expect(press('- [ ] water the beans #A|\n  - [ ] weed the bed', 'Enter')).toBe('- [x] #A water the beans\n  - [ ] |\n  - [x] #A weed the bed')
        expect(press('- [ ] water the beans #A\n  a note|\n  - [ ] weed the bed', 'Enter')).toBe('- [x] #A water the beans\n  a note\n  - [ ] |\n  - [x] #A weed the bed')
    })

    it('is undone with the move in one step', () => {
        const editor = leave('- [ ] water the beans #P1|\n- b', 'down')
        expect(editor.text()).toBe('- [ ] #P1 water the beans\n- b')
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- [ ] water the beans #P1|\n- b')
    })

    it('is undone in one step with the status it set and the nested tasks it brought along', () => {
        const editor = leave('- [x] water the beans #W|\n  - [x] weed the bed\n- b', 'down')
        expect(editor.text()).toBe('- [ ] #W water the beans\n  - [ ] weed the bed\n- b')
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- [x] water the beans #W|\n  - [x] weed the bed\n- b')
    })
})

// While a fence just typed on its own line is held pending, the editor shows the blocks below as they
// were, and the task toggle reads them so too: the Command Bar's gate and the key agree.
describe('Shift+Tab reads a form-1 block as the editor shows it while a fence is pending (EtherPK)', () => {
    it('outdents a nested form-1 bullet from its opener, with a fence just typed above', () => {
        const editor = editorFixture('|\n- a\n  - ```py\n    code\n    ```\n\n```\nz\n```')
        editor.type('```')
        expect(analysisFor(editor.state).pendingFence).toBe(0)
        editor.select(editor.text().indexOf('  - ```py') + 9)
        editor.key('Shift-Tab')
        expect(editor.text()).toBe('```\n- a\n- ```py\n  code\n  ```\n\n```\nz\n```')
    })
})

describe('Mod+Shift+Enter reads a form-1 block as the editor shows it while a fence is pending (EtherPK)', () => {
    it('refuses a range from a form-1 opener into its code, with a fence just typed above', () => {
        const editor = editorFixture('|\n- a\n- ```py\n  code\n  ```\n\n```\nz\n```')
        editor.type('```')
        expect(analysisFor(editor.state).pendingFence).toBe(0)
        const doc = editor.text()
        editor.select(doc.indexOf('py'), doc.indexOf('code') + 2)
        expect(taskToggleable(editor.state)).toBe(false)
        editor.key('Mod-Shift-Enter')
        expect(editor.text()).toBe(doc)
    })
})

// A code block at or left of a bullet's indent is no part of a sibling's branch: a block at the margin
// is prose that ends the group, and a parent's own block between its children closes the one above.
// The outline walk reads both so, and the boundary normaliser undid a Tab that nested across one.
table('Tab never nests a bullet across a code block at or left of its indent', [
    { rule: 'Tab on a bullet below a code block at the margin is refused: the block ends the group', precedent: 'EtherPK', before: '- a\n```\nx\n```\n- b|', key: 'Tab', after: '- a\n```\nx\n```\n- b|' },
    { rule: 'Tab on a child below its parent’s own code block is refused: the block closes the child above', precedent: 'EtherPK', before: '- p\n  - a\n  ```\n  x\n  ```\n  - b|', key: 'Tab', after: '- p\n  - a\n  ```\n  x\n  ```\n  - b|' },
    { rule: 'Tab on a bullet below its sibling’s own code block nests it, the block going with the sibling', precedent: 'Logseq', before: '- a\n  ```\n  x\n  ```\n- b|', key: 'Tab', after: '- a\n  ```\n  x\n  ```\n  - b|' },
])

// A table row cannot stand alone, because as a block it would leave the table without its header or
// its separator. Tab and the task toggle leave a row as it is, as they leave a heading. The bullet
// line a table opens on is a bullet like any other.
table('Tab and Mod+Shift+Enter leave a table row alone', [
    { rule: 'Tab on a prose table’s header row is consumed', precedent: 'EtherPK', before: '| a¦ | b |\n| --- | --- |\n| 1 | 2 |', key: 'Tab', after: '| a¦ | b |\n| --- | --- |\n| 1 | 2 |' },
    { rule: 'Tab on a body row too', precedent: 'EtherPK', before: '| a | b |\n| --- | --- |\n| 1¦ | 2 |', key: 'Tab', after: '| a | b |\n| --- | --- |\n| 1¦ | 2 |' },
    { rule: 'Tab on a row of a table on a bullet’s continuation lines', precedent: 'EtherPK', before: '- notes\n  | a | b |\n  | --- | --- |\n  | 1¦ | 2 |', key: 'Tab', after: '- notes\n  | a | b |\n  | --- | --- |\n  | 1¦ | 2 |' },
    { rule: 'Mod+Shift+Enter on a table row is refused', precedent: 'EtherPK', before: '| a | b |\n| --- | --- |\n| 1¦ | 2 |', key: 'Mod-Shift-Enter', after: '| a | b |\n| --- | --- |\n| 1¦ | 2 |' },
    { rule: 'Tab on the bullet line a table opens on nests the block, its table with it', precedent: 'Logseq', before: '- x\n- | a¦ | b |\n  | --- | --- |\n  | 1 | 2 |', key: 'Tab', after: '- x\n  - | a¦ | b |\n    | --- | --- |\n    | 1 | 2 |' },
], { caret: '¦' })

/**
 * A row for the Command Bar's bullet toggle (`editor.toggleBullet`, editor-commands.ts), which no key
 * runs: `key` is one `bullet` per tap. A one-tap row also checks the button's gate, which the bar greys
 * on: it is live exactly where the tap changes the text, so a greyed button never hides an edit and a
 * live one never does nothing.
 */
function bulletButtonTable(name: string, rows: Rule[], options: FixtureOptions = {}) {
    describe(name, () => {
        for (const row of rows) {
            it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
                const editor = editorFixture(row.before, options)
                const taps = row.key.split(' ')
                const live = bulletToggleable(editor.state)
                taps.forEach(() => toggleBullet(editor as never))
                expect(editor.fixture()).toBe(row.after)
                if (taps.length === 1) expect(live).toBe(row.after !== row.before)
            })
        }
    })
}

// Prose enters the list as Tab makes it a block, and a top-level bullet leaves it as Shift+Tab past the
// root does. Only a bullet at column 0 becomes prose: a prose line may only land between two top-level
// trees (Editor Content Rules → Splits never orphan), so a nested bullet is refused.
bulletButtonTable('the Command Bar bullet toggle', [
    { rule: 'a prose line becomes a bullet, the caret on its character', precedent: 'Obsidian', before: 'te|xt', key: 'bullet', after: '- te|xt' },
    { rule: 'an empty line becomes an empty bullet', precedent: 'Obsidian', before: '|', key: 'bullet', after: '- |' },
    { rule: 'an empty line after a group becomes its next block', precedent: 'EtherPK', before: '- a\n|', key: 'bullet', after: '- a\n- |' },
    { rule: 'a prose line becomes a bullet at column 0, its spaces dropped', precedent: 'EtherPK', before: '  te|xt', key: 'bullet', after: '- te|xt' },
    { rule: '…a line one space in under a list too: it is prose', precedent: 'EtherPK', before: '- a\n te|xt', key: 'bullet', after: '- a\n- te|xt' },
    { rule: 'a continuation becomes a child of its bullet', precedent: 'Logseq', before: '- a\n  te|xt', key: 'bullet', after: '- a\n  - te|xt' },
    { rule: 'an empty indented line under a bullet becomes an empty child', precedent: 'EtherPK', before: '- a\n    |', key: 'bullet', after: '- a\n  - |' },
    { rule: 'the bullets below a new bullet are healed one level under it', precedent: 'EtherPK', before: '  te|xt\n    - c', key: 'bullet', after: '- te|xt\n  - c' },
    { rule: 'a prose line that split a group re-joins it and the blocks below are healed', precedent: 'EtherPK', before: '- a\n  - b\n|\n    - c', key: 'bullet', after: '- a\n  - b\n- |\n  - c' },
    { rule: 'the heal below a new bullet goes on past an indented soft line, which moves with its bullet', precedent: 'EtherPK', before: '  te|xt\n    - c\n      \n    - d', key: 'bullet', after: '- te|xt\n  - c\n    \n  - d' },
    { rule: 'a top-level bullet becomes prose, the caret on its character', precedent: 'Obsidian', before: '- te|xt', key: 'bullet', after: 'te|xt' },
    { rule: 'an empty top-level bullet becomes an empty line', precedent: 'Obsidian', before: '- |', key: 'bullet', after: '|' },
    { rule: 'a top-level task becomes prose, its checkbox going with the marker', precedent: 'EtherPK', before: '- [ ] te|xt', key: 'bullet', after: 'te|xt' },
    { rule: 'the children of a bullet made prose come up a level, never left under prose', precedent: 'EtherPK', before: '- a|\n  - b\n    - c', key: 'bullet', after: 'a|\n- b\n  - c' },
    { rule: 'its own continuation and fence go to column 0 with it', precedent: 'EtherPK', before: '- a|\n  soft\n  ```\n  x\n  ```\n  - b', key: 'bullet', after: 'a|\nsoft\n```\nx\n```\n- b' },
    { rule: 'between two top-level bullets the prose line splits the group', precedent: 'EtherPK', before: '- a\n- b|\n- c', key: 'bullet', after: '- a\nb|\n- c' },
    { rule: 'on a ragged grid each child comes up by its own indent and keeps its own lines', precedent: 'EtherPK', before: '- a|\n      - b\n    - c\n      soft', key: 'bullet', after: 'a|\n- b\n- c\n  soft' },
    { rule: 'a form-1 bullet at column 0 becomes a prose code block', precedent: 'EtherPK', before: '- |```py\n  code\n  ```', key: 'bullet', after: '|```py\ncode\n```' },
    { rule: 'a top-level bullet whose text is a fence is refused where at the margin it would pair with another fence', precedent: 'EtherPK', before: '- ```py|\ntext\n```\ncode\n```', key: 'bullet', after: '- ```py|\ntext\n```\ncode\n```' },
    { rule: '…a task’s too, whose text is no fence until its marker goes', precedent: 'EtherPK', before: '- [ ] ```py|\ntext\n```\ncode\n```', key: 'bullet', after: '- [ ] ```py|\ntext\n```\ncode\n```' },
    { rule: '…and where it would close an open prose fence above, making the prose between them code', precedent: 'EtherPK', before: '```js\ntext\n- ```|', key: 'bullet', after: '```js\ntext\n- ```|' },
    { rule: 'a top-level bullet whose own code block would close an open prose fence above at the margin is refused', precedent: 'EtherPK', before: '```js\ntext\n- a|\n  ```\n  code\n  ```', key: 'bullet', after: '```js\ntext\n- a|\n  ```\n  code\n  ```' },
    { rule: 'a top-level `- ---` is refused where at the margin it would close a frontmatter block', precedent: 'EtherPK', before: '---\ntitle: x\n- ---|\nbody', key: 'bullet', after: '---\ntitle: x\n- ---|\nbody' },
    { rule: '…and at the top of the document, where it would open one', precedent: 'EtherPK', before: '- ---|\n\ntext\n\n---\nmore', key: 'bullet', after: '- ---|\n\ntext\n\n---\nmore' },
    { rule: 'a `- ---` under a closed frontmatter block toggles: at the margin it is a rule in the body', precedent: 'EtherPK', before: '---\ntitle: x\n---\n- ---|', key: 'bullet', after: '---\ntitle: x\n---\n---|' },
    { rule: 'two taps put a prose line back as it was', precedent: 'EtherPK', before: 'te|xt', key: 'bullet bullet', after: 'te|xt' },
    { rule: 'two taps put a top-level bullet back as it was', precedent: 'EtherPK', before: '- te|xt', key: 'bullet bullet', after: '- te|xt' },
    { rule: 'a nested bullet is refused: as prose it would split its tree', precedent: 'EtherPK', before: '- a\n  - b|', key: 'bullet', after: '- a\n  - b|' },
    { rule: 'a nested task is refused too', precedent: 'EtherPK', before: '- a\n  - [ ] b|', key: 'bullet', after: '- a\n  - [ ] b|' },
    { rule: 'an indented bullet with no parent is refused: only a bullet at column 0 becomes prose', precedent: 'EtherPK', before: '- a\n\n  - b|', key: 'bullet', after: '- a\n\n  - b|' },
    { rule: 'a nested form-1 bullet is refused', precedent: 'EtherPK', before: '- a\n  - |```py\n    code\n    ```', key: 'bullet', after: '- a\n  - |```py\n    code\n    ```' },
    { rule: 'a heading is refused', precedent: 'EtherPK', before: '# h|', key: 'bullet', after: '# h|' },
    { rule: 'a line of a prose fence is code: refused', precedent: 'EtherPK', before: '```\nco|de\n```', key: 'bullet', after: '```\nco|de\n```' },
    { rule: 'a bullet-shaped line inside a fence is code: refused', precedent: 'EtherPK', before: '- ```md\n  - |x\n  ```', key: 'bullet', after: '- ```md\n  - |x\n  ```' },
    { rule: '…in a code sample that holds its own fenced block too', precedent: 'EtherPK', before: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```', key: 'bullet', after: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```' },
    { rule: '…and so is a line of text there', precedent: 'EtherPK', before: '```md\nte|xt\n- b\n  ```\n  x\n  ```\n```', key: 'bullet', after: '```md\nte|xt\n- b\n  ```\n  x\n  ```\n```' },
    { rule: 'an unterminated fence line is refused: as a bullet it would take the next fence for its closer', precedent: 'EtherPK', before: '```py|\n- b\n  ```\n  code\n  ```', key: 'bullet', after: '```py|\n- b\n  ```\n  code\n  ```' },
    { rule: 'a frontmatter line is refused', precedent: 'EtherPK', before: '---\ntitle: x|\n---\nbody', key: 'bullet', after: '---\ntitle: x|\n---\nbody' },
    { rule: 'a YAML list entry in the frontmatter is metadata: refused', precedent: 'EtherPK', before: '---\ntags:\n  - fo|o\n---', key: 'bullet', after: '---\ntags:\n  - fo|o\n---' },
    { rule: 'a range across one top-level block’s lines toggles that block, as Tab nests it', precedent: 'Logseq', before: '- «a\n  so»ft', key: 'bullet', after: '«a\nso»ft' },
    { rule: '…and is refused for a nested block', precedent: 'EtherPK', before: '- a\n  - «b\n    so»ft', key: 'bullet', after: '- a\n  - «b\n    so»ft' },
    { rule: 'a range inside a top-level bullet’s own code toggles the bullet, as Mod+Shift+Enter cycles it (the Tab key indents the code there)', precedent: 'EtherPK', before: '- x\n  ```\n  «a\n  b»\n  ```', key: 'bullet', after: 'x\n```\n«a\nb»\n```' },
    { rule: 'a selection across blocks is refused: the caret is hidden, and one block made prose would split the rest from their group', precedent: 'EtherPK', before: '«- a\n- b»', key: 'bullet', after: '«- a\n- b»' },
    { rule: 'a prose range across lines acts on the line its head is on, as the task toggle does', precedent: 'EtherPK', before: '«one\ntw»o', key: 'bullet', after: 'one\n- tw|o' },
])

// A table row cannot stand alone, because as a bullet it would leave the table without its header or
// its separator. Only the bullet line a table opens on toggles, and the table travels with it.
bulletButtonTable('the Command Bar bullet toggle in a table', [
    { rule: 'a row of a prose table is refused', precedent: 'EtherPK', before: '| a | b |\n| --- | --- |\n| 1¦ | 2 |', key: 'bullet', after: '| a | b |\n| --- | --- |\n| 1¦ | 2 |' },
    { rule: 'its header row too', precedent: 'EtherPK', before: '| a¦ | b |\n| --- | --- |\n| 1 | 2 |', key: 'bullet', after: '| a¦ | b |\n| --- | --- |\n| 1 | 2 |' },
    { rule: 'a table that is a top-level bullet’s content becomes a prose table', precedent: 'EtherPK', before: '- | a¦ | b |\n  | --- | --- |\n  | 1 | 2 |', key: 'bullet', after: '| a¦ | b |\n| --- | --- |\n| 1 | 2 |' },
    { rule: 'a body row of a bullet’s table is refused', precedent: 'EtherPK', before: '- | a | b |\n  | --- | --- |\n  | 1¦ | 2 |', key: 'bullet', after: '- | a | b |\n  | --- | --- |\n  | 1¦ | 2 |' },
    { rule: 'a row of a table on a bullet’s continuation lines is refused', precedent: 'EtherPK', before: '- notes\n  | a | b |\n  | --- | --- |\n  | 1¦ | 2 |', key: 'bullet', after: '- notes\n  | a | b |\n  | --- | --- |\n  | 1¦ | 2 |' },
], { caret: '¦' })

// ── Editor Content Rules → Fenced Code Blocks ─────────────────────────────────────────────────

it('a graph’s default code language goes after the tidied opener, the caret on the middle line (EtherPK)', () => {
    setActiveGraphSettings({ defaultCodeLanguage: 'js' })
    try {
        expect(press('-  ```|  ', 'Enter')).toBe('- ```js\n  |\n  ```')
    } finally {
        setActiveGraphSettings({})
    }
})

for (const before of ['- a\n  -  ```|\n- b', '- a\n  - ```|  \n- b']) {
    it(`one undo takes back a completion that dropped spaces: ${JSON.stringify(before)} (EtherPK)`, () => {
        const editor = editorFixture(before)
        editor.key('Enter')
        editor.key('Mod-z')
        expect(editor.fixture()).toBe(before)
    })
}

table('fence creation and completion (ADR 0018)', [
    { rule: 'Enter at the end of an opener completes a balanced block, caret on the middle line', precedent: 'Obsidian', before: '```|', key: 'Enter', after: '```\n|\n```' },
    { rule: 'inside a bullet the fence is clamped to the content column', precedent: 'EtherPK', before: '- ```|', key: 'Enter', after: '- ```\n  |\n  ```' },
    { rule: 'a four-backtick opener gets a four-backtick closer', precedent: 'CommonMark', before: '````|', key: 'Enter', after: '````\n|\n````' },
    // Spaces after the marker and at the line's end show nothing, and tidy on leave removes them, so a
    // line reads as the opener it looks like.
    { rule: 'a space typed before the backticks still completes the opener, and goes', precedent: 'EtherPK', before: '- a\n  -  ```|\n- b', key: 'Enter', after: '- a\n  - ```\n    |\n    ```\n- b' },
    { rule: '…and so do several, keeping an info-string', precedent: 'EtherPK', before: '-    ```js|', key: 'Enter', after: '- ```js\n  |\n  ```' },
    { rule: 'a space right of the caret still completes the opener, and goes', precedent: 'EtherPK', before: '- ```|  \n- b', key: 'Enter', after: '- ```\n  |\n  ```\n- b' },
    { rule: 'a space typed before the backticks above a sibling’s block completes on its own', precedent: 'EtherPK', before: '-  ```|\n- ```\n  x\n  ```', key: 'Enter', after: '- ```\n  |\n  ```\n- ```\n  x\n  ```' },
    { rule: 'such a line inside a code block is code: Enter is the in-block newline', precedent: 'EtherPK', before: '```\n-  ```|\nx\n```', key: 'Enter', after: '```\n-  ```\n|\nx\n```' },
    // The fences below a line of a code sample can pair with it, and it is still the sample's code.
    { rule: '…even where the fences below it would pair with it', precedent: 'EtherPK', before: '```\n-  ```|\n  ```\n  ```\n```', key: 'Enter', after: '```\n-  ```\n|\n  ```\n  ```\n```' },
    { rule: 'a bullet fence that pairs in a code sample opens its first content line, never a second closer', precedent: 'EtherPK', before: '```\n- ```|\n  ```\n  ```\n```', key: 'Enter', after: '```\n- ```\n  |\n  ```\n  ```\n```' },
    { rule: '…and spaces right of the caret stay, as code', precedent: 'EtherPK', before: '```\n- ```|  \n  ```\n  ```\n```', key: 'Enter', after: '```\n- ```  \n  |\n  ```\n  ```\n```' },
    // Enter reads a spaced line as an opener only to complete it. One with a closer already below is no
    // fence until tidy on leave writes it as one, so here Enter is a bullet's Enter.
    { rule: 'a spaced opener with a closer below is not completed: the bullet splits', precedent: 'EtherPK', before: '-  ```|\n  x\n  ```\n- b', key: 'Enter', after: '- ```\n- |\n  x\n  ```\n- b' },
    { rule: 'text right of the caret is no opener: Enter splits the bullet', precedent: 'EtherPK', before: '- ```| x y', key: 'Enter', after: '- ```\n- | x y' },
    { rule: 'an info-string is kept on the opener', precedent: 'Obsidian', before: '```js|', key: 'Enter', after: '```js\n|\n```' },
    { rule: 'Enter inside an opener’s backticks acts as Enter at its end, never splitting the fence', precedent: 'EtherPK', before: '- ``|`\n  x\n  ```', key: 'Enter', after: '- ```\n  |\n  x\n  ```' },
    { rule: 'Enter on a real closer never generates another pair', precedent: 'EtherPK', before: '```\nx\n```|', key: 'Enter', after: '```\nx\n```\n|' },
    { rule: 'Enter at the end of the opener of a block holding content opens its first content line, never a second closer', precedent: 'EtherPK', before: '```|\nx\n```', key: 'Enter', after: '```\n|\nx\n```' },
    { rule: 'an info-string opener with content below is complete too', precedent: 'EtherPK', before: '```js|\nx\n```', key: 'Enter', after: '```js\n|\nx\n```' },
    { rule: 'a four-backtick opener with content below is complete too', precedent: 'EtherPK', before: '````|\nx\n````', key: 'Enter', after: '````\n|\nx\n````' },
    { rule: 'inside a bullet, the opener of a block holding content is complete too', precedent: 'EtherPK', before: '- ```|\n  x\n  ```', key: 'Enter', after: '- ```\n  |\n  x\n  ```' },
    { rule: 'Enter on the opener of an already-completed empty block adds a code line, not a third fence', precedent: 'EtherPK', before: '```|\n\n```', key: 'Enter', after: '```\n|\n\n```' },
    { rule: 'a new opener above an existing bare block completes on its own; the block below keeps its fences', precedent: 'EtherPK', before: '```|\n\n```\nx\n```', key: 'Enter', after: '```\n|\n```\n\n```\nx\n```' },
    { rule: 'a new info-string opener above an existing bare block completes on its own too', precedent: 'EtherPK', before: '```js|\n\n```\nx\n```', key: 'Enter', after: '```js\n|\n```\n\n```\nx\n```' },
    { rule: 'a new bullet opener above a sibling’s block completes on its own', precedent: 'EtherPK', before: '- ```|\n- ```\n  x\n  ```', key: 'Enter', after: '- ```\n  |\n  ```\n- ```\n  x\n  ```' },
    { rule: 'a stray unterminated fence above never makes a complete block’s opener look fresh', precedent: 'EtherPK', before: '```\np\n```js|\nx\n```', key: 'Enter', after: '```\np\n```js\n|\nx\n```' },
    // Three fences of one kind in a row read as an opener above a block, code between the first two or
    // not: Enter on the first completes it and does not wrap the text below (decided 2026-11-17).
    { rule: 'a stray fence below a block’s closer makes its opener an opener above a block: Enter completes it', precedent: 'EtherPK', before: '```|\nx\n```\n```', key: 'Enter', after: '```\n|\n```\nx\n```\n```' },
    { rule: '…in a bullet’s block too', precedent: 'EtherPK', before: '- a\n  ```|\n  x\n  ```\n  ```', key: 'Enter', after: '- a\n  ```\n  |\n  ```\n  x\n  ```\n  ```' },
    { rule: 'a shorter fence line inside a longer block is content: Enter is the in-block newline', precedent: 'CommonMark', before: '````\n```|\nx\n````', key: 'Enter', after: '````\n```\n|\nx\n````' },
    { rule: 'a longer fence never closes a shorter opener: the opener above a ```` block still completes on its own', precedent: 'EtherPK', before: '```|\n````\nx\n````', key: 'Enter', after: '```\n|\n```\n````\nx\n````' },
    { rule: 'Enter on the opener of a ``` block followed by a ```` block opens its first content line, never a second closer', precedent: 'EtherPK', before: '```|\nx\n```\n\n````\ny\n````', key: 'Enter', after: '```\n|\nx\n```\n\n````\ny\n````' },
    // A three-backtick sample at a four-backtick block's own column is the block's content. With the
    // opener set aside the sample pairs as a block of its own, which is no sign that the opener is fresh.
    { rule: 'Enter on the opener of a ```` block holding a ``` sample at its column opens its first content line, never a second closer', precedent: 'CommonMark', before: '````|\n```js\nreturn 1\n```\n````', key: 'Enter', after: '````\n|\n```js\nreturn 1\n```\n````' },
    { rule: '…in a bullet’s block too', precedent: 'CommonMark', before: '- a\n  ````|\n  ```js\n  return 1\n  ```\n  ````', key: 'Enter', after: '- a\n  ````\n  |\n  ```js\n  return 1\n  ```\n  ````' },
    { rule: 'a new ```` opener above such a block completes on its own; the block below keeps its fences', precedent: 'EtherPK', before: '````|\n````\n```js\nreturn 1\n```\n````', key: 'Enter', after: '````\n|\n````\n````\n```js\nreturn 1\n```\n````' },
])

// A typed opener is held as text until it pairs without taking a block's fence. The check reads the
// fences that pair, so the opener's own new closer, which pairs with the block below while the opener
// is set aside, does not keep it held, and a stray fence elsewhere says nothing about it.
describe('a completed opener is drawn as a block, a stray fence elsewhere notwithstanding (EtherPK)', () => {
    /** Type `opener` at the caret a character at a time, press Enter, and give the blocks the editor draws. */
    const completed = (before: string, opener: string) => {
        const editor = editorFixture(before)
        for (const ch of opener) editor.type(ch)
        editor.key('Enter')
        return { text: editor.fixture(), blocks: analysisFor(editor.state).fencedBlocks.map((b) => `${b.start}-${b.end}`).sort() }
    }

    it('a prose opener typed directly above a prose block, with a stray under a bullet below', () => {
        expect(completed('|\n- water the beans\n  ```\n```\n```', '```')).toEqual({ text: '```\n|\n```\n- water the beans\n  ```\n```\n```', blocks: ['0-2', '5-6'] })
    })

    it('…and above a four-backtick block that holds a three-backtick sample at its column', () => {
        expect(completed('|\n````\n```js\nreturn 1\n```\n````\n- water the beans\n  ```', '````')).toEqual({
            text: '````\n|\n````\n````\n```js\nreturn 1\n```\n````\n- water the beans\n  ```',
            blocks: ['0-2', '3-7'],
        })
    })

    it('the closer Enter writes is never the fence held: an opener typed over a stray, above a four-backtick block', () => {
        expect(completed('|\n```\n````\n```js\nreturn 1\n```\n````', '````')).toEqual({
            text: '````\n|\n````\n```\n````\n```js\nreturn 1\n```\n````',
            blocks: ['0-2', '4-8'],
        })
    })

    it('an opener that takes the fence of the block below is still held as text until Enter completes it', () => {
        const editor = editorFixture('|\n```\nx\n```\n- water the beans\n  ```')
        for (const ch of '```') editor.type(ch)
        expect(analysisFor(editor.state).pendingFence).toBe(0)
        expect(analysisFor(editor.state).fencedBlocks).toEqual([{ start: 1, end: 3, fenceColumn: 0 }])
    })
})

table('keys inside a block', [
    { rule: 'Enter in content is a newline clamped to the fence column', precedent: 'EtherPK', before: '- ```\n  foo|\n  ```', key: 'Enter', after: '- ```\n  foo\n  |\n  ```' },
    { rule: 'Enter on an empty last row stays in the block: only Mod+Enter leaves', precedent: 'Obsidian', before: '```\nfoo\n|\n```', key: 'Enter', after: '```\nfoo\n\n|\n```' },
    { rule: 'Enter at the clamp of the last code line adds a line above it, still inside', precedent: 'Obsidian', before: '- ```\n  foo\n  |bar\n  ```', key: 'Enter', after: '- ```\n  foo\n  \n  |bar\n  ```' },
    { rule: 'Enter on the empty row of a fresh block keeps adding rows', precedent: 'EtherPK', before: '```\n|\n```', key: 'Enter', after: '```\n\n|\n```' },
    { rule: 'Enter at the end of the closer opens a prose line below', precedent: 'EtherPK', before: '```\nfoo\n```|', key: 'Enter', after: '```\nfoo\n```\n|' },
    { rule: 'a prose block below a bullet is nobody’s: Enter after its closer is a prose line, not a copied bullet', precedent: 'EtherPK', before: '- x\n\np\n```\nfoo\n```|', key: 'Enter', after: '- x\n\np\n```\nfoo\n```\n|' },
    { rule: '…nor a copied task checkbox, however far above the task stands', precedent: 'EtherPK', before: '- \n  - [ ] t\n\np\n```\n\n```|', key: 'Enter', after: '- \n  - [ ] t\n\np\n```\n\n```\n|' },
    { rule: 'a deeper bullet above a form-2 fence is skipped; the fence’s own bullet is the owner', precedent: 'EtherPK', before: '- x\n  - y\n  ```\n  foo\n  ```|', key: 'Enter', after: '- x\n  - y\n  ```\n  foo\n  ```\n- |' },
    { rule: 'a nested bullet’s closer opens a sibling at the same depth', precedent: 'EtherPK', before: '- x\n  - ```\n    foo\n    ```|', key: 'Enter', after: '- x\n  - ```\n    foo\n    ```\n  - |' },
    { rule: 'Enter at the end of a bullet’s closer opens a sibling bullet', precedent: 'EtherPK', before: '- ```\n  foo\n  ```|', key: 'Enter', after: '- ```\n  foo\n  ```\n- |' },
    // The owner's request (2026-11-17): the caret before a block's backticks is where to add a block
    // above it. A fence is never split, so the line above is the only place the key can open, and the
    // caret goes there, ready to type (a plain bullet's Enter at its start leaves the caret on its text,
    // and so does an opener with no closer yet, which is text: `- |```\n  x` gives `- \n- |```\n  x`).
    { rule: 'Enter before the backticks of a bullet’s block opens a sibling bullet above it, caret in it', precedent: 'EtherPK', before: '- Test\n  - |```\n    Test\n    ```', key: 'Enter', after: '- Test\n  - |\n  - ```\n    Test\n    ```' },
    { rule: '…with an info string too', precedent: 'EtherPK', before: '- |```js\n  x\n  ```', key: 'Enter', after: '- |\n- ```js\n  x\n  ```' },
    { rule: 'before a prose block’s backticks it opens an empty line above it, caret on it', precedent: 'EtherPK', before: 'p\n|```\nx\n```', key: 'Enter', after: 'p\n|\n```\nx\n```' },
    // A line above a block under a bullet's text would be a blank soft line of that bullet, Shift+Enter's
    // job, which tidy on leave keeps: there Enter still acts as at the line end.
    { rule: 'before the backticks of a block under a bullet’s text Enter still opens the first content line', precedent: 'EtherPK', before: '- a\n  |```\n  x\n  ```', key: 'Enter', after: '- a\n  ```\n  |\n  x\n  ```' },
    { rule: '…and under its children too', precedent: 'EtherPK', before: '- a\n  - b\n  |```\n  x\n  ```', key: 'Enter', after: '- a\n  - b\n  ```\n  |\n  x\n  ```' },
    { rule: 'a selection reaching the backticks is not a caret before them: Enter acts as at the line end', precedent: 'EtherPK', before: '- «``»`\n  x\n  ```', key: 'Enter', after: '- ```\n  |\n  x\n  ```' },
    { rule: 'Enter just past the first backtick still opens the first content line', precedent: 'EtherPK', before: '- `|``\n  x\n  ```', key: 'Enter', after: '- ```\n  |\n  x\n  ```' },
    { rule: 'Shift+Enter before the backticks is unchanged: the continuation after the opener', precedent: 'EtherPK', before: '- |```\n  x\n  ```', key: 'Shift-Enter', after: '- ```\n  |\n  x\n  ```' },
    { rule: 'Shift+Enter is the continuation clamped to the fence column', precedent: 'EtherPK', before: '- ```\n  foo|\n  ```', key: 'Shift-Enter', after: '- ```\n  foo\n  |\n  ```' },
    { rule: 'Shift+Enter after the closer is a soft line of the same bullet', precedent: 'EtherPK', before: '- ```\n  foo\n  ```|', key: 'Shift-Enter', after: '- ```\n  foo\n  ```\n  |' },
    // Enter keeps the code's indentation (Editor Content Rules → Fenced Code Blocks → Keys inside a block).
    { rule: 'Enter at the end of an indented line of code opens a line at the same indentation', precedent: 'VS Code', before: '- a\n  ```\n      deep|\n  ```', key: 'Enter', after: '- a\n  ```\n      deep\n      |\n  ```' },
    { rule: '…and inside the line, the rest of it comes down at that indentation', precedent: 'VS Code', before: '- a\n  ```\n      de|ep\n  ```', key: 'Enter', after: '- a\n  ```\n      de\n      |ep\n  ```' },
    { rule: '…in a block at the margin too', precedent: 'VS Code', before: '```\n    deep|\n```', key: 'Enter', after: '```\n    deep\n    |\n```' },
    { rule: 'the indentation is kept as written: a tab stays a tab', precedent: 'VS Code', before: '```\n\tdeep|\n```', key: 'Enter', after: '```\n\tdeep\n\t|\n```' },
    { rule: 'nothing follows the language: a line ending in a brace opens no deeper level', precedent: 'EtherPK', before: '```js\n  if (x) {|\n```', key: 'Enter', after: '```js\n  if (x) {\n  |\n```' },
    { rule: 'a caret inside the indentation carries what is left of it, and the line left behind keeps no indentation alone', precedent: 'VS Code', before: '```\n  |  deep\n```', key: 'Enter', after: '```\n\n  |  deep\n```' },
    { rule: 'Enter on a line of indentation alone leaves it with the fence column’s spaces only', precedent: 'VS Code', before: '- a\n  ```\n  x\n      |\n  ```', key: 'Enter', after: '- a\n  ```\n  x\n  \n      |\n  ```' },
    { rule: '…and at the margin, with none', precedent: 'VS Code', before: '```\nx\n    |\n```', key: 'Enter', after: '```\nx\n\n    |\n```' },
    { rule: 'a line with no indentation of its own opens one at the fence column, as before', precedent: 'VS Code', before: '- a\n  ```\n  flat|\n  ```', key: 'Enter', after: '- a\n  ```\n  flat\n  |\n  ```' },
    { rule: 'a blank line written short of the fence column opens one at the fence column', precedent: 'EtherPK', before: '- a\n  ```\n  x\n|\n  ```', key: 'Enter', after: '- a\n  ```\n  x\n\n  |\n  ```' },
    { rule: 'the first line of code after the opener starts at the fence column', precedent: 'EtherPK', before: '- a\n  ```js|\n      deep\n  ```', key: 'Enter', after: '- a\n  ```js\n  |\n      deep\n  ```' },
    { rule: 'Shift+Enter in code keeps the indentation as Enter does', precedent: 'EtherPK', before: '- a\n  ```\n      de|ep\n  ```', key: 'Shift-Enter', after: '- a\n  ```\n      de\n      |ep\n  ```' },
    { rule: '…and leaves a line of indentation alone with the fence column’s spaces only', precedent: 'EtherPK', before: '```\nx\n    |\n```', key: 'Shift-Enter', after: '```\nx\n\n    |\n```' },
    { rule: 'Tab is code indentation', precedent: 'VS Code', before: '```\nfoo|\n```', key: 'Tab', after: '```\nfoo  |\n```' },
    { rule: 'Tab in the middle of a code line inserts the indent at the caret', precedent: 'VS Code', before: '```\nfo|o\n```', key: 'Tab', after: '```\nfo  |o\n```' },
    { rule: 'Tab on a fence line indents the whole block, keeping it paired', precedent: 'EtherPK', before: '|```\nfoo\n```', key: 'Tab', after: '  |```\n  foo\n  ```' },
    { rule: 'Shift+Tab on a fence line outdents the whole block, not past its owner’s content column', precedent: 'EtherPK', before: '- a\n    ```|\n    foo\n    ```', key: 'Shift-Tab', after: '- a\n  ```|\n  foo\n  ```' },
    { rule: 'Shift+Tab on a form-1 fence line outdents the bullet branch', precedent: 'EtherPK', before: '- a\n  - ```|\n    foo\n    ```', key: 'Shift-Tab', after: '- a\n- ```|\n  foo\n  ```' },
    { rule: 'Shift+Tab removes code indentation down to the fence column', precedent: 'VS Code', before: '- ```\n    foo|\n  ```', key: 'Shift-Tab', after: '- ```\n  foo|\n  ```' },
    { rule: 'Shift+Tab never crosses left of the fence column', precedent: 'EtherPK', before: '- ```\n  foo|\n  ```', key: 'Shift-Tab', after: '- ```\n  foo|\n  ```' },
    // Code pasted from a tab-indented file keeps its tabs. Shift+Tab takes the spaces Tab put in, or
    // one tab where there is no space: never a tab and a space together, nor a space of the structure.
    { rule: 'Tab after a code line’s tab puts its spaces there', precedent: 'VS Code', before: '```\n\t|return 1\n```', key: 'Tab', after: '```\n\t  |return 1\n```' },
    { rule: 'Shift+Tab takes those spaces back, never the tab with one of them', precedent: 'VS Code', before: '```\n\t  |return 1\n```', key: 'Shift-Tab', after: '```\n\t|return 1\n```' },
    { rule: 'Shift+Tab on code indented with a tab alone takes the tab, one level', precedent: 'VS Code', before: '```\n\t|return 1\n```', key: 'Shift-Tab', after: '```\n|return 1\n```' },
    { rule: '…in a bullet’s block the tab, never a space left of the fence column', precedent: 'EtherPK', before: '- a\n  ```\n  \t|return 1\n  ```', key: 'Shift-Tab', after: '- a\n  ```\n  |return 1\n  ```' },
    { rule: 'Shift+Tab over selected tab-indented lines takes the spaces Tab put before the tab', precedent: 'VS Code', before: '- a\n  ```\n    «\tx\n    \ty»\n  ```', key: 'Shift-Tab', after: '- a\n  ```\n  «\tx\n  \ty»\n  ```' },
    // A fence line of a bullet's block is the bullet's structure: a block never indents on its own, so
    // Tab and Shift+Tab there act on the owning branch, fence and all (Logseq: the block is the unit).
    { rule: 'Tab on a form-2 fence line nests the owning bullet’s branch, fence and all: a block never indents on its own', precedent: 'Logseq', before: '- z\n- a\n  ```|\n  x\n  ```', key: 'Tab', after: '- z\n  - a\n    ```|\n    x\n    ```' },
    { rule: 'Tab on a closer line is the same branch move', precedent: 'Logseq', before: '- z\n- a\n  ```\n  x\n  ```|', key: 'Tab', after: '- z\n  - a\n    ```\n    x\n    ```|' },
    { rule: 'Tab on a form-2 fence line is refused when the owner has no previous sibling', precedent: 'Logseq', before: '- a\n  ```|\n  x\n  ```', key: 'Tab', after: '- a\n  ```|\n  x\n  ```' },
    { rule: 'Tab on a form-1 opener nests the branch, children included', precedent: 'Logseq', before: '- z\n- ```|\n  x\n  ```\n  - child', key: 'Tab', after: '- z\n  - ```|\n    x\n    ```\n    - child' },
    { rule: 'Shift+Tab on a form-2 fence at its floor outdents the owning branch', precedent: 'Logseq', before: '- a\n  - b\n    ```|\n    x\n    ```', key: 'Shift-Tab', after: '- a\n- b\n  ```|\n  x\n  ```' },
    { rule: 'Shift+Tab on a form-2 fence at the floor of a top-level bullet makes the bullet prose, fence at column 0', precedent: 'EtherPK', before: '- a\n  ```|\n  x\n  ```', key: 'Shift-Tab', after: 'a\n```|\nx\n```' },
    { rule: 'Shift+Tab on the fence line of a prose block at column 0 changes nothing: the block moves only as a unit', precedent: 'EtherPK', before: '|```\n  foo\n```', key: 'Shift-Tab', after: '|```\n  foo\n```' },
    // Tab over selected code lines indents each of them, and never replaces the selection.
    { rule: 'Tab over selected code lines indents each, never replacing them', precedent: 'VS Code', before: '- a\n  ```\n  «x\n  y»\n  ```', key: 'Tab', after: '- a\n  ```\n    «x\n    y»\n  ```' },
    { rule: 'Shift+Tab over selected code lines outdents each, never left of the fence column', precedent: 'VS Code', before: '- a\n  ```\n    «x\n  y»\n  ```', key: 'Shift-Tab', after: '- a\n  ```\n  «x\n  y»\n  ```' },
    { rule: 'Tab over selected lines of a prose block indents each', precedent: 'VS Code', before: '```\n«x\ny»\n```', key: 'Tab', after: '```\n  «x\n  y»\n```' },
    { rule: 'a selection reaching a fence line of a bullet’s block is the bullet’s: Tab nests the branch', precedent: 'Logseq', before: '- z\n- a\n  «```\n  x»\n  ```', key: 'Tab', after: '- z\n  - a\n    «```\n    x»\n    ```' },
    { rule: 'a selection reaching the closer likewise', precedent: 'Logseq', before: '- z\n- a\n  ```\n  «x\n  ```»', key: 'Tab', after: '- z\n  - a\n    ```\n    «x\n    ```»' },
    { rule: 'a selection reaching a fence line of a prose block moves the block as a unit', precedent: 'EtherPK', before: '«```\nx»\n```', key: 'Tab', after: '  «```\n  x»\n  ```' },
    { rule: 'Shift+Tab on a form-1 block’s closer outdents the branch, as on its opener', precedent: 'Logseq', before: '- a\n  - ```\n    foo\n    ```|', key: 'Shift-Tab', after: '- a\n- ```\n  foo\n  ```|' },
    { rule: 'a selection ending at column 0 of the closer has not reached it: the selected lines indent', precedent: 'VS Code', before: '- z\n- a\n  ```\n  «x\n  y\n»  ```', key: 'Tab', after: '- z\n- a\n  ```\n    «x\n    y\n»  ```' },
    { rule: 'Shift+Tab with a selection reaching a top-level owner’s fence keeps the selection as the bullet becomes prose', precedent: 'EtherPK', before: '- a\n  «```\n  x»\n  ```', key: 'Shift-Tab', after: 'a\n«```\nx»\n```' },
    { rule: 'a block off the grid comes back to the owner’s content column, not to a shallower continuation', precedent: 'EtherPK', before: '- a\n  cont\n   ```|\n   y\n   ```', key: 'Shift-Tab', after: '- a\n  cont\n  ```|\n  y\n  ```' },
    // A drag from one block's code into another's is a block selection, snapped to both blocks whole (block-select.ts).
    { rule: 'a selection running from one block’s code into another’s selects both blocks, and both nest', precedent: 'Logseq', before: '- z\n«- a\n  ```\n  x\n  ```\n- b\n  ```\n  y\n  ```»', key: 'Tab', after: '- z\n«  - a\n    ```\n    x\n    ```\n  - b\n    ```\n    y\n    ```»' },
    { rule: 'a selection running from a block’s code up into prose is refused', precedent: 'EtherPK', before: 'pro«se\n- a\n  ```\n  x»\n  ```', key: 'Tab', after: 'pro«se\n- a\n  ```\n  x»\n  ```' },
    { rule: 'Backspace at the fence column merges the line up', precedent: 'EtherPK', before: '- ```\n  foo\n  |bar\n  ```', key: 'Backspace', after: '- ```\n  foo|bar\n  ```' },
    { rule: 'Backspace never merges content onto the opening fence', precedent: 'EtherPK', before: '```\n|foo\n```', key: 'Backspace', after: '```\n|foo\n```' },
    { rule: 'Backspace at the start of a closing fence is consumed', precedent: 'Logseq', before: '```\nfoo\n|```', key: 'Backspace', after: '```\nfoo\n|```' },
    { rule: 'Backspace at the content start of a form-1 fence bullet is consumed', precedent: 'Logseq', before: '- a\n- |```\n  foo\n  ```', key: 'Backspace', after: '- a\n- |```\n  foo\n  ```' },
    { rule: 'Delete at the end of a closing fence never pulls the next block into it', precedent: 'Logseq', before: '- ```\n  foo\n  ```|\n- b', key: 'Delete', after: '- ```\n  foo\n  ```|\n- b' },
    { rule: 'Delete at the end of the last code line never pulls the closer up', precedent: 'Logseq', before: '```\nfoo|\n```', key: 'Delete', after: '```\nfoo|\n```' },
    { rule: 'Delete at the end of the opener never pulls code onto the info string', precedent: 'Logseq', before: '```js|\nfoo\n```', key: 'Delete', after: '```js|\nfoo\n```' },
    { rule: 'Delete at the end of the line before an opener is consumed', precedent: 'Logseq', before: 'p|\n```\nx\n```', key: 'Delete', after: 'p|\n```\nx\n```' },
    // An indented prose block's opener clamps at column 0, so the caret can rest in its indent.
    { rule: 'Delete in the indent of a fence line is consumed, as Backspace there is: it would move that fence alone', precedent: 'EtherPK', before: '|  ```\n  x\n  ```', key: 'Delete', after: '|  ```\n  x\n  ```' },
    { rule: '…in the opener of a bullet’s block left deeper than its content column too', precedent: 'EtherPK', before: '- a\n  |  ```\n    x\n    ```', key: 'Delete', after: '- a\n  |  ```\n    x\n    ```' },
    { rule: '…and Delete over a selection of that indent', precedent: 'EtherPK', before: '- a\n  « » ```\n    x\n    ```', key: 'Delete', after: '- a\n  « » ```\n    x\n    ```' },
    { rule: '…and over a form-1 opener’s marker, whose fence it would move as well', precedent: 'EtherPK', before: '«- »```py\n  code\n  ```', key: 'Delete', after: '«- »```py\n  code\n  ```' },
    { rule: '…with Backspace too', precedent: 'EtherPK', before: '«- »```py\n  code\n  ```', key: 'Backspace', after: '«- »```py\n  code\n  ```' },
    // The word and line deletes, and a selection reaching past one line, are CodeMirror's own or the
    // range heal's, not the fence-edge keys above: the same rule holds for every delete (fence-guard.ts).
    { rule: 'Ctrl+Backspace at the clamp of a bullet’s block never deletes its fence’s indent', precedent: 'EtherPK', before: '- a\n  |```\n  x\n  ```\n- b', key: 'Mod-Backspace', after: '- a\n  |```\n  x\n  ```\n- b' },
    { rule: 'Ctrl+Delete at the end of a closer never joins the next line onto it', precedent: 'Logseq', before: '- a\n  ```\n  x\n  ```|\n- b', key: 'Mod-Delete', after: '- a\n  ```\n  x\n  ```|\n- b' },
    { rule: 'Ctrl+Delete at the end of the last code line never joins the closer up', precedent: 'Logseq', before: '```\nfoo|\n```', key: 'Mod-Delete', after: '```\nfoo|\n```' },
    // The guard takes the joined spaces off the closer again, and the caret keeps its place on it.
    { rule: 'Ctrl+Delete at the end of a closer over the empty soft line after it leaves the caret at the closer’s end', precedent: 'EtherPK', before: '- a\n  ```\n  ```|\n  ', key: 'Mod-Delete', after: '- a\n  ```\n  ```|' },
    // A sample's fence at the block's own column is a code line: its indent comes back, as any code line's does.
    { rule: 'Ctrl+Backspace at the clamp of a sample’s fence line at the block’s own column never takes its indent', precedent: 'EtherPK', before: '- a\n  ````\n  ```js\n  x\n  |```\n  ````', key: 'Mod-Backspace', after: '- a\n  ````\n  ```js\n  x\n  |```\n  ````' },
    // A range inside one block's code is a plain delete, never an outline heal.
    { rule: 'Delete over a range of code starting on an empty line written without the fence column’s spaces keeps the block', precedent: 'EtherPK', before: '- a\n  - b\n    ```\n«\n    return »1\n    ```', key: 'Delete', after: '- a\n  - b\n    ```\n    |1\n    ```' },
    { rule: '…with Ctrl+Delete too', precedent: 'EtherPK', before: '- a\n  - b\n    ```\n«\n    return »1\n    ```', key: 'Mod-Delete', after: '- a\n  - b\n    ```\n    |1\n    ```' },
    { rule: 'Ctrl+Backspace inside an info string deletes the word, as in any text', precedent: 'VS Code', before: '```js|\nx\n```', key: 'Mod-Backspace', after: '```|\nx\n```' },
    { rule: 'Ctrl+Backspace after the backticks deletes them, as a block is dissolved on purpose', precedent: 'EtherPK', before: '```|\nx\n```', key: 'Mod-Backspace', after: '|\nx\n```' },
    { rule: 'a selection from the end of a line into the next line’s fence indent is refused', precedent: 'EtherPK', before: 'p«\n » ```\n  x\n  ```', key: 'Delete', after: 'p«\n » ```\n  x\n  ```' },
    { rule: '…with Backspace too', precedent: 'EtherPK', before: 'p«\n » ```\n  x\n  ```', key: 'Backspace', after: 'p«\n » ```\n  x\n  ```' },
    { rule: 'a selection from a code line into the closer’s indent is refused, the closer kept on its own line', precedent: 'EtherPK', before: '- a\n  ```\n  x«\n » ```', key: 'Delete', after: '- a\n  ```\n  x«\n » ```' },
    { rule: 'a selection taking a whole empty line above an opener deletes it', precedent: 'VS Code', before: 'p\n«\n»```\nx\n```', key: 'Delete', after: 'p\n|```\nx\n```' },
    { rule: 'a selection from a closer’s trailing space across its line break is refused: the next line would join it', precedent: 'EtherPK', before: '```\nx\n``` « \np»q', key: 'Delete', after: '```\nx\n``` « \np»q' },
    { rule: '…while a selection reaching the backticks deletes them, as a block is dissolved on purpose', precedent: 'EtherPK', before: '«  `»``\n  x\n  ```', key: 'Delete', after: '|``\n  x\n  ```' },
    { rule: 'Backspace at the start of the line after a closer is consumed', precedent: 'Logseq', before: '```\nx\n```\n|p', key: 'Backspace', after: '```\nx\n```\n|p' },
    { rule: 'an empty bullet after a closer deletes as a block, caret at the closer’s end', precedent: 'Logseq', before: '- a\n  - ```\n    x\n    ```\n- |\n- b', key: 'Backspace', after: '- a\n  - ```\n    x\n    ```|\n- b' },
    { rule: 'Shift+Enter inside a closer’s backticks opens the soft line after it', precedent: 'EtherPK', before: '- ```\n  x\n  ``|`', key: 'Shift-Enter', after: '- ```\n  x\n  ```\n  |' },
    { rule: 'Delete inside code joins code lines as usual', precedent: 'VS Code', before: '```\nfoo|\nbar\nbaz\n```', key: 'Delete', after: '```\nfoo|bar\nbaz\n```' },
    { rule: 'Backspace in extra code indent deletes one space', precedent: 'VS Code', before: '```\n   |foo\n```', key: 'Backspace', after: '```\n  |foo\n```' },
    { rule: 'Mod+Enter in a bullet’s block leaves it as a sibling bullet below', precedent: 'EtherPK', before: '- ```\n  foo|\n  ```', key: 'Mod-Enter', after: '- ```\n  foo\n  ```\n- |' },
    { rule: 'Mod+Enter in a nested bullet’s form-2 block keeps the sibling at that depth', precedent: 'EtherPK', before: '- a\n  - b\n    ```\n    foo|\n    ```\n- c', key: 'Mod-Enter', after: '- a\n  - b\n    ```\n    foo\n    ```\n  - |\n- c' },
    { rule: 'Mod+Enter in a prose block moves to an empty line already below the closer', precedent: 'EtherPK', before: '```\nfoo|\n```\n\nnext', key: 'Mod-Enter', after: '```\nfoo\n```\n|\nnext' },
    { rule: 'Mod+Enter in a prose block inserts a line when content follows the closer', precedent: 'EtherPK', before: '```\nfoo|\n```\nnext', key: 'Mod-Enter', after: '```\nfoo\n```\n|\nnext' },
    { rule: 'Mod+Enter in a prose block at the end of the document opens a new line', precedent: 'EtherPK', before: '```\nfoo|\n```', key: 'Mod-Enter', after: '```\nfoo\n```\n|' },
    // Code never soft-wraps and a long line is clipped (ADR 0094), so the visual-line boundary the
    // default End/Home find with posAtCoords is the clip edge, not the line's end. Inside a block they
    // are the logical ends: End is the end of the line, Home its first non-space character.
    { rule: 'End in code goes to the end of the line, not the visible edge', precedent: 'VS Code', before: '```\nfo|o bar\n```', key: 'End', after: '```\nfoo bar|\n```' },
    { rule: 'Home in code goes to the first non-space character (no second-press toggle to column 0: the clamp holds the caret at the fence column anyway)', precedent: 'VS Code', before: '- ```\n      foo b|ar\n  ```', key: 'Home', after: '- ```\n      |foo bar\n  ```' },
    { rule: 'Home on an unindented code line is the fence column', precedent: 'VS Code', before: '- ```\n  foo b|ar\n  ```', key: 'Home', after: '- ```\n  |foo bar\n  ```' },
    { rule: 'Shift+End in code selects to the end of the line', precedent: 'VS Code', before: '```\nfo|o bar\n```', key: 'Shift-End', after: '```\nfo«o bar»\n```' },
    { rule: 'Shift+Home in code selects back to the first non-space character', precedent: 'VS Code', before: '- ```\n    foo b|ar\n  ```', key: 'Shift-Home', after: '- ```\n    «foo b»ar\n  ```' },
    { rule: 'End on a fence line is the end of the fence', precedent: 'VS Code', before: '```|js\nfoo\n```', key: 'End', after: '```js|\nfoo\n```' },
])

// Another tool, or an agent, writes a bullet's code block with its blank lines empty: none of the
// fence column's spaces. A character typed there lands at the fence column, where Enter starts a
// new code line: left of it, the line would end the block and dissolve it into prose.
typedTable('typing inside a block', [
    { rule: 'a character typed on an empty line of a bullet’s block lands at the fence column', precedent: 'EtherPK', before: '- ```\n  foo\n|\n  bar\n  ```', key: 'x', after: '- ```\n  foo\n  x|\n  bar\n  ```' },
    { rule: '…at any depth', precedent: 'EtherPK', before: '- a\n  - ```\n    foo\n|\n    ```', key: 'x', after: '- a\n  - ```\n    foo\n    x|\n    ```' },
    { rule: '…and on a line of fewer spaces than the fence column', precedent: 'EtherPK', before: '- ```\n  foo\n |\n  ```', key: 'x', after: '- ```\n  foo\n  x|\n  ```' },
    { rule: 'a prose block’s empty line takes the character where it is typed', precedent: 'VS Code', before: '```\nfoo\n|\n```', key: 'x', after: '```\nfoo\nx|\n```' },
    { rule: 'inside nested blocks the character lands at the innermost block’s fence column', precedent: 'EtherPK', before: '- ```md\n  text\n    ```js\n|\n    ```\n  ```', key: 'x', after: '- ```md\n  text\n    ```js\n    x|\n    ```\n  ```' },
    // The re-clamp runs on the padded text: on the unpadded text the typed line had ended the block,
    // and its closer paired with the fence above instead and was dragged to that fence's column.
    { rule: 'an unterminated fence above never takes the block’s closer', precedent: 'EtherPK', before: '```\ntext\n- ```\n  foo\n|\n  bar\n  ```', key: 'x', after: '```\ntext\n- ```\n  foo\n  x|\n  bar\n  ```' },
    { rule: 'a bullet’s block inside a prose block keeps both blocks', precedent: 'EtherPK', before: '```\n- ```\n  foo\n|\n  ```\n```', key: 'x', after: '```\n- ```\n  foo\n  x|\n  ```\n```' },
])

// A code sample can hold a fenced block of its own (a markdown sample of a list with code in it). The
// whole sample is the outer block's code, inside the inner pair or not: no line of it is outline. The
// inner pair is still a block the keys edit in: its fences are structure and its column clamps.
table('a code sample that holds its own fenced block is code throughout', [
    { rule: 'Enter on a bullet-shaped line of it is a newline in code, not a sibling bullet', precedent: 'EtherPK', before: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```', key: 'Enter', after: '```md\n- a\n|\n- b\n  ```\n  x\n  ```\n```' },
    { rule: 'Tab on one is code indentation, not nesting', precedent: 'VS Code', before: '```md\n- a\n- b|\n  ```\n  x\n  ```\n```', key: 'Tab', after: '```md\n- a\n- b  |\n  ```\n  x\n  ```\n```' },
    { rule: 'Shift+Tab on one never crosses left of the fence column, so it never leaves a list', precedent: 'EtherPK', before: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```', key: 'Shift-Tab', after: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```' },
    { rule: 'Mod+Shift+Enter on one is refused', precedent: 'EtherPK', before: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```', key: 'Mod-Shift-Enter', after: '```md\n- a|\n- b\n  ```\n  x\n  ```\n```' },
    { rule: 'Enter on a line of the inner pair is a newline at that pair’s fence column', precedent: 'EtherPK', before: '```md\n- b\n  ```\n  x|\n  ```\n```', key: 'Enter', after: '```md\n- b\n  ```\n  x\n  |\n  ```\n```' },
    { rule: 'Enter on an inner fence line acts at its end, never splitting the fence', precedent: 'EtherPK', before: '```md\n- b\n  |```js\n  x\n  ```\n```', key: 'Enter', after: '```md\n- b\n  ```js\n  |\n  x\n  ```\n```' },
    { rule: '…inside its backticks too', precedent: 'EtherPK', before: '```md\n- b\n  ``|`js\n  x\n  ```\n```', key: 'Enter', after: '```md\n- b\n  ```js\n  |\n  x\n  ```\n```' },
    { rule: 'Enter on the inner closer opens a code line after it, never a bullet', precedent: 'EtherPK', before: '```md\n- b\n  ```\n  x\n  |```\n```', key: 'Enter', after: '```md\n- b\n  ```\n  x\n  ```\n  |\n```' },
    { rule: 'Shift+Enter inside the inner closer’s backticks adds the line after it', precedent: 'EtherPK', before: '```md\n- b\n  ```\n  x\n  `|``\n```', key: 'Shift-Enter', after: '```md\n- b\n  ```\n  x\n  ```\n  |\n```' },
    { rule: 'Backspace at the clamp of the inner opener is consumed', precedent: 'Logseq', before: '```md\n- b\n  |```js\n  x\n  ```\n```', key: 'Backspace', after: '```md\n- b\n  |```js\n  x\n  ```\n```' },
    { rule: '…and of the inner closer', precedent: 'Logseq', before: '```md\n- b\n  ```\n  x\n  |```\n```', key: 'Backspace', after: '```md\n- b\n  ```\n  x\n  |```\n```' },
    // Under a line of the sample that is not bullet-shaped, an inner opener clamps at the sample's
    // column, 0, so a caret can rest in its indent (a range delete above it leaves one there).
    // Deleting a space there would move that fence alone, and it would pair with some other fence.
    { rule: 'Delete in the indent of the inner opener is consumed', precedent: 'EtherPK', before: '```md\ntext\n|  ```js\n  x\n  ```\n```', key: 'Delete', after: '```md\ntext\n|  ```js\n  x\n  ```\n```' },
    { rule: '…and so is Delete or Backspace over a selection in it', precedent: 'EtherPK', before: '```md\ntext\n«  »```js\n  x\n  ```\n```', key: 'Delete', after: '```md\ntext\n«  »```js\n  x\n  ```\n```' },
    { rule: '…Backspace too', precedent: 'EtherPK', before: '```md\ntext\n« » ```js\n  x\n  ```\n```', key: 'Backspace', after: '```md\ntext\n« » ```js\n  x\n  ```\n```' },
    // An inner opener that stops being a fence leaves its closer two columns right of the sample's
    // opener. The source guard's repair of a closer nudged right must not take it for the sample's.
    { rule: 'Ctrl+Delete from column 0 of an inner opener never deletes its indent', precedent: 'EtherPK', before: '```md\ntext\n|  ```js\n  x\n  ```\n```', key: 'Mod-Delete', after: '```md\ntext\n|  ```js\n  x\n  ```\n```' },
    { rule: 'deleting a backtick of an inner opener never closes the sample at the inner closer', precedent: 'EtherPK', before: '```md\ntext\n  |```js\n  x\n  ```\n```', key: 'Delete', after: '```md\ntext\n  |``js\n  x\n  ```\n```' },
    { rule: 'Backspace at the clamp of an inner code line joins it up, as in any block', precedent: 'EtherPK', before: '```md\n- b\n  ```\n  x\n  |y\n  ```\n```', key: 'Backspace', after: '```md\n- b\n  ```\n  x|y\n  ```\n```' },
    { rule: 'Delete at the end of the last inner code line is consumed', precedent: 'Logseq', before: '```md\n- b\n  ```\n  x|\n  ```\n```', key: 'Delete', after: '```md\n- b\n  ```\n  x|\n  ```\n```' },
    { rule: 'Mod+Enter on a line of the sample leaves the whole sample', precedent: 'EtherPK', before: '```md\n- b|\n  ```\n  x\n  ```\n```', key: 'Mod-Enter', after: '```md\n- b\n  ```\n  x\n  ```\n```\n|' },
    { rule: '…from inside the inner pair too', precedent: 'EtherPK', before: '```md\n- b\n  ```\n  x|\n  ```\n```', key: 'Mod-Enter', after: '```md\n- b\n  ```\n  x\n  ```\n```\n|' },
    // The inner pair's fences are code lines of the sample: indenting one would re-pair the fences.
    { rule: 'Shift+Tab never outdents one of the inner pair’s fences into a closer of the sample', precedent: 'EtherPK', before: '```md\n- a\n  ```|\n  x\n  ```\n```', key: 'Shift-Tab', after: '```md\n- a\n  ```|\n  x\n  ```\n```' },
    { rule: 'Tab on one of the inner pair’s fences moves the pair as a unit', precedent: 'EtherPK', before: '```md\n- a\n  ```\n  x\n  |```\n```', key: 'Tab', after: '```md\n- a\n    ```\n    x\n    |```\n```' },
    { rule: 'Shift+Tab on the sample’s opener at column 0 changes nothing: the block moves only as a unit', precedent: 'EtherPK', before: '|```md\n- a\n  ```\n  x\n  ```\n```', key: 'Shift-Tab', after: '|```md\n- a\n  ```\n  x\n  ```\n```' },
    { rule: 'Tab over a range from a line of the sample into an inner fence is refused where it would move that fence alone', precedent: 'EtherPK', before: '```md\n«- b\n  ```js»\n  x\n  ```\n- c\n```', key: 'Tab', after: '```md\n«- b\n  ```js»\n  x\n  ```\n- c\n```' },
    { rule: 'Shift+Tab over a range from an inner closer onto a line of the sample is refused likewise', precedent: 'EtherPK', before: '```md\n- b\n    ```js\n    x\n    «```\n- c»\n```', key: 'Shift-Tab', after: '```md\n- b\n    ```js\n    x\n    «```\n- c»\n```' },
    { rule: 'in a four-backtick sample Shift+Tab never takes the inner pair to the outer fence’s column, where it would be text', precedent: 'EtherPK', before: '````md\n- a\n  ```|\n  x\n  ```\n````', key: 'Shift-Tab', after: '````md\n- a\n  ```|\n  x\n  ```\n````' },
    { rule: 'Backspace on an empty bullet-shaped line of it deletes a character, never the line and its subtree', precedent: 'VS Code', before: '````md\n- |\n  ```\n  ```\n````', key: 'Backspace', after: '````md\n-|\n  ```\n  ```\n````' },
    { rule: 'Alt+Down never carries a line of the sample across an inner fence', precedent: 'EtherPK', before: '```md\n- re|\n  ```\n  kzzp\n  ```\n```', key: 'Alt-ArrowDown', after: '```md\n- re|\n  ```\n  kzzp\n  ```\n```' },
    { rule: '…nor over an inner opener with an info string', precedent: 'EtherPK', before: '```md\n- b|\n  ```js\n  x\n  ```\n- c\n```', key: 'Alt-ArrowDown', after: '```md\n- b|\n  ```js\n  x\n  ```\n- c\n```' },
    { rule: 'Alt+Up never carries one up across an inner closer', precedent: 'EtherPK', before: '```md\n- b\n  ```\n  x\n  ```\n- c|\n```', key: 'Alt-ArrowUp', after: '```md\n- b\n  ```\n  x\n  ```\n- c|\n```' },
    { rule: 'Alt+Up over a range never carries lines of the sample above its opener', precedent: 'EtherPK', before: '```md\n«- a\n  ```\n  a\n  # c»\n  ```\n```', key: 'Alt-ArrowUp', after: '```md\n«- a\n  ```\n  a\n  # c»\n  ```\n```' },
    { rule: '…nor carries an inner fence without its partner', precedent: 'EtherPK', before: '```md\n- a\n«  ```\n  x»\n  y\n  ```\n```', key: 'Alt-ArrowDown', after: '```md\n- a\n«  ```\n  x»\n  y\n  ```\n```' },
    { rule: 'in a sample under a bullet, Tab on an inner fence moves the inner pair, never the bullet', precedent: 'EtherPK', before: '- p\n- a\n  ```md\n  text\n    ```js|\n    x\n    ```\n  ```', key: 'Tab', after: '- p\n- a\n  ```md\n  text\n      ```js|\n      x\n      ```\n  ```' },
    { rule: '…Alt+Up on one moves nothing', precedent: 'EtherPK', before: '- p\n- a\n  ```md\n  text\n    ```js|\n    x\n    ```\n  ```', key: 'Alt-ArrowUp', after: '- p\n- a\n  ```md\n  text\n    ```js|\n    x\n    ```\n  ```' },
    { rule: '…and Shift+Tab over a range across an inner fence never makes the bullet prose', precedent: 'EtherPK', before: '- a\n  ```md\n  «text\n    ```js\n    x»\n    ```\n  ```', key: 'Shift-Tab', after: '- a\n  ```md\n  «text\n    ```js\n    x»\n    ```\n  ```' },
])

// Typing over a selection from prose over a bullet's marker replaces it as Delete would, and heals the same.
typedTable('typing over a selection from prose into a bullet', [
    { rule: 'the bullet’s children come up a level', precedent: 'EtherPK', before: 'pro«se\n- »a\n  - b', key: 'x', after: 'prox|a\n- b' },
    { rule: '…the caret after the typed text, a list nested under prose above kept', precedent: 'EtherPK', before: 'Todo:\n  - t\npro«se\n- »a\n  - b', key: 'x', after: 'Todo:\n  - t\nprox|a\n- b' },
    { rule: 'typing over a selection across indented prose keeps the indent and the caret', precedent: 'VS Code', before: '  a«b\n  c»d\n  e', key: 'x', after: '  ax|d\n  e' },
])

// A fence takes a one-word info string, so a second word typed after it makes the line text, and the
// inner closer, two columns right of the sample's opener, looked to the source guard like that opener's
// closer nudged right.
typedTable('typing on an inner opener of a code sample', [
    { rule: 'a second word after its info string never closes the sample at the inner closer', precedent: 'EtherPK', before: '```md\ntext\n  ```js |\n  x\n  ```\n```', key: 't', after: '```md\ntext\n  ```js t|\n  x\n  ```\n```' },
])

table('keys on an empty code line written without the fence column’s spaces', [
    // The caret clamp ran before the guard padded the joined line, on text where it was not code
    // yet; the pad carries the caret onto the fence column with it.
    { rule: 'Backspace joining a line into the empty line above leaves the caret on the fence column', precedent: 'EtherPK', before: '- ```\n  foo\n\n  |bar\n  ```', key: 'Backspace', after: '- ```\n  foo\n  |bar\n  ```' },
    { rule: 'Delete from the empty line joins the line below the same way', precedent: 'EtherPK', before: '- ```\n  foo\n|\n  bar\n  ```', key: 'Delete', after: '- ```\n  foo\n  |bar\n  ```' },
    // The pad runs before the caret clamp, so the clamp judges the joined line as code: unpadded, a
    // `- x` there is a bullet, and its clamp put the caret after the `- `.
    { rule: '…when the joined code looks like a bullet too', precedent: 'EtherPK', before: '- ```\n  foo\n\n  |- x\n  ```', key: 'Backspace', after: '- ```\n  foo\n  |- x\n  ```' },
    { rule: '…or like a task', precedent: 'EtherPK', before: '- ```\n  foo\n\n  |- [ ] x\n  ```', key: 'Backspace', after: '- ```\n  foo\n  |- [ ] x\n  ```' },
    // The line is drawn from the fence column, so the caret on it already sits at the code's start:
    // Tab indents the code from there, as it would on the padded line, and never presses dead.
    { rule: 'Tab on the empty line indents the code one level, as on a padded line', precedent: 'EtherPK', before: '- ```\n  foo\n|\n  ```', key: 'Tab', after: '- ```\n  foo\n    |\n  ```' },
    { rule: '…in a nested block too, whatever the line holds short of the column', precedent: 'EtherPK', before: '- a\n  - ```\n    foo\n  |\n    ```', key: 'Tab', after: '- a\n  - ```\n    foo\n      |\n    ```' },
    { rule: '…and from its start, where the text is empty', precedent: 'EtherPK', before: '- a\n  - ```\n    foo\n|\n    ```', key: 'Tab', after: '- a\n  - ```\n    foo\n      |\n    ```' },
])

// Rows the typed table cannot hold: its key splits on spaces, and undo is a second step.
describe('typing inside a block: a space, and undo', () => {
    it('a space typed at a closer’s fence column is taken back, the caret left on the column (EtherPK)', () => {
        // The guard snaps the nudged closer back; replacing the whole line carried the caret to column 0.
        const editor = editorFixture('- a\n  ```\n  |```')
        editor.type(' ')
        expect(editor.fixture()).toBe('- a\n  ```\n  |```')
    })

    it('a space typed on an empty line leaves it blank, so it stays as typed (EtherPK)', () => {
        const editor = editorFixture('- ```\n  foo\n|\n  ```')
        editor.type(' ')
        expect(editor.fixture()).toBe('- ```\n  foo\n |\n  ```')
    })

    it('one undo takes back the character and the padding together (EtherPK)', () => {
        const editor = editorFixture('- ```\n  foo\n|\n  ```')
        editor.type('x')
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- ```\n  foo\n|\n  ```')
    })

    it('leaves an IME composition where it was typed: a change beside the composed text can break it (EtherPK)', () => {
        const editor = editorFixture('- ```\n  foo\n|\n  ```')
        editor.dispatch(editor.state.update({ ...editor.state.replaceSelection('x'), userEvent: 'input.type.compose' }))
        expect(editor.text()).toBe('- ```\n  foo\nx\n  ```')
    })

    it('…whole: nothing re-clamps the unpadded text, where the dissolved block’s closer would pair with a fence above (EtherPK)', () => {
        const editor = editorFixture('```\ntext\n- ```\n  foo\n|\n  bar\n  ```')
        editor.dispatch(editor.state.update({ ...editor.state.replaceSelection('x'), userEvent: 'input.type.compose' }))
        expect(editor.text()).toBe('```\ntext\n- ```\n  foo\nx\n  bar\n  ```')
    })

    it('pads this user’s own typing in a shared graph (EtherPK)', () => {
        const editor = editorFixture('- ```\n  foo\n|\n  ```', { extensions: [collaborative.of(true)] })
        editor.type('x')
        expect(editor.text()).toBe('- ```\n  foo\n  x\n  ```')
    })

    it('leaves another member’s change alone in a shared graph, where a correction would never reach the shared text (EtherPK)', () => {
        // A remote member's change, or the shared undo manager's, arrives with no user event.
        const editor = editorFixture('- ```\n  foo\n|\n  ```', { extensions: [collaborative.of(true)] })
        const at = editor.head()
        editor.dispatch(editor.state.update({ changes: { from: at, insert: 'x' } }))
        expect(editor.text()).toBe('- ```\n  foo\nx\n  ```')
    })
})

table('Frontmatter keeps its edges', [
    // Joining body text onto the closing delimiter would make it not a delimiter, and the whole
    // block would then be body text - the title line included. Obsidian lets the delimiters be
    // deleted and Logseq has no such block, so the rule is our own.
    {
        rule: 'Backspace at the start of the first body line is refused: body text never joins onto the closing delimiter',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n---\n|body',
        key: 'Backspace',
        after: '---\ntitle: K\n---\n|body',
    },
    {
        rule: 'Delete at the end of the closing delimiter is refused: the same join from above',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n---|\nbody',
        key: 'Delete',
        after: '---\ntitle: K\n---|\nbody',
    },
    {
        rule: 'a selection spanning the seam is not deleted',
        precedent: 'EtherPK',
        before: '---\ntitle: «K\n---\nbo»dy',
        key: 'Backspace',
        after: '---\ntitle: «K\n---\nbo»dy',
    },
    {
        rule: 'removing the terminator after the block when nothing follows it is a plain edit',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n---\n|',
        key: 'Backspace',
        after: '---\ntitle: K\n---|',
    },
    {
        rule: 'deleting the closing delimiter line above a rule in the body is refused: the block may not swallow body text',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n«---\n»body\n---\nmore',
        key: 'Backspace',
        after: '---\ntitle: K\n«---\n»body\n---\nmore',
    },
    // The block's own edges: a delimiter joined to the line beside it inside the block is no longer a
    // delimiter either, and the block dissolves the same way.
    {
        rule: 'Backspace at the start of the first key is refused: the first line never joins onto the opening delimiter',
        precedent: 'EtherPK',
        before: '---\n|title: K\n---\nbody',
        key: 'Backspace',
        after: '---\n|title: K\n---\nbody',
    },
    {
        rule: 'Delete at the end of the opening delimiter is refused: the same join from above',
        precedent: 'EtherPK',
        before: '---|\ntitle: K\n---\nbody',
        key: 'Delete',
        after: '---|\ntitle: K\n---\nbody',
    },
    {
        rule: 'Backspace at the start of the closing delimiter is refused: it never joins onto the last key',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n|---\nbody',
        key: 'Backspace',
        after: '---\ntitle: K\n|---\nbody',
    },
    {
        rule: 'Delete at the end of the last key is refused: the same join from above',
        precedent: 'EtherPK',
        before: '---\ntitle: K|\n---\nbody',
        key: 'Delete',
        after: '---\ntitle: K|\n---\nbody',
    },
    {
        rule: 'Backspace over the closing line, taken with the line break before it, is refused: the block would dissolve as by a join',
        precedent: 'EtherPK',
        before: '---\ntitle: K«\n---»\nbody',
        key: 'Backspace',
        after: '---\ntitle: K«\n---»\nbody',
    },
    {
        rule: 'Delete over the closing line, taken with the line break after it, is refused the same way',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n«---\n»body',
        key: 'Delete',
        after: '---\ntitle: K\n«---\n»body',
    },
    {
        rule: 'a selection from inside the last key through the closing line is refused, deleted or typed over',
        precedent: 'EtherPK',
        before: '---\ntitle: K«anban\n---»\nbody',
        key: 'Backspace',
        after: '---\ntitle: K«anban\n---»\nbody',
    },
    {
        rule: 'Delete over that selection is refused the same way',
        precedent: 'EtherPK',
        before: '---\ntitle: K«anban\n---»\nbody',
        key: 'Delete',
        after: '---\ntitle: K«anban\n---»\nbody',
    },
    {
        rule: 'on a page with no body the closing line is kept too, though its line break ends the document',
        precedent: 'EtherPK',
        before: '---\ntitle: K«\n---»\n',
        key: 'Backspace',
        after: '---\ntitle: K«\n---»\n',
    },
    {
        rule: 'and the closing line with the line break after it, on that page',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n«---\n»',
        key: 'Delete',
        after: '---\ntitle: K\n«---\n»',
    },
    {
        rule: 'a delimiter’s own dashes can still be deleted, the way to dissolve the block on purpose',
        precedent: 'EtherPK',
        before: '---\ntitle: K\n---|\nbody',
        key: 'Backspace',
        after: '---\ntitle: K\n--|\nbody',
    },
])

// Select all selects the region the caret is in, the body or the frontmatter's lines, and never
// crosses into the other: typing over a whole-document selection took the title with the body.
// Neither Obsidian (whose Properties are a separate panel) nor Logseq (no such block) has the
// case, so the rule is our own. With no block the key is CodeMirror's own select-all.
table('Select all keeps to the body or the frontmatter', [
    { rule: 'in the body it selects the body, from its first line to the end', precedent: 'EtherPK', before: '---\ntitle: K\n---\n- a|\n- b', key: 'Mod-a', after: '---\ntitle: K\n---\n«- a\n- b»' },
    { rule: 'prose in the body the same', precedent: 'EtherPK', before: '---\ntitle: K\n---\nsome |text\nmore', key: 'Mod-a', after: '---\ntitle: K\n---\n«some text\nmore»' },
    { rule: 'in the frontmatter it selects the lines between the delimiters', precedent: 'EtherPK', before: '---\nti|tle: K\ntags: x\n---\n- a', key: 'Mod-a', after: '---\n«title: K\ntags: x»\n---\n- a' },
    { rule: 'on the opening delimiter too', precedent: 'EtherPK', before: '---|\ntitle: K\n---\n- a', key: 'Mod-a', after: '---\n«title: K»\n---\n- a' },
    { rule: 'on the closing delimiter too', precedent: 'EtherPK', before: '---\ntitle: K\n---|\n- a', key: 'Mod-a', after: '---\n«title: K»\n---\n- a' },
    { rule: 'pressed again it does not widen into the other region', precedent: 'EtherPK', before: '---\ntitle: K\n---\n«- a\n- b»', key: 'Mod-a', after: '---\ntitle: K\n---\n«- a\n- b»' },
    { rule: 'a selection across the seam selects the region its head is in', precedent: 'EtherPK', before: '---\ntitle: «K\n---\n- a\n- b»', key: 'Mod-a', after: '---\ntitle: K\n---\n«- a\n- b»' },
    { rule: 'a body of one bullet and no line after it selects its text, as any selection within a bullet line does', precedent: 'EtherPK', before: '---\ntitle: K\n---\n- a|', key: 'Mod-a', after: '---\ntitle: K\n---\n- «a»' },
    { rule: 'a body of one bullet ending in a line break selects the whole block, as a selection across lines does', precedent: 'EtherPK', before: '---\ntitle: K\n---\n- a|\n', key: 'Mod-a', after: '---\ntitle: K\n---\n«- a\n»' },
    { rule: 'a document with no frontmatter is selected whole', precedent: 'VS Code', before: '- a|\n- b', key: 'Mod-a', after: '«- a\n- b»' },
    { rule: 'an empty frontmatter block has nothing to select: the caret stays', precedent: 'EtherPK', before: '---|\n---\n- a', key: 'Mod-a', after: '---|\n---\n- a' },
    { rule: 'an empty body has nothing to select: the caret stays', precedent: 'EtherPK', before: '---\ntitle: K\n---\n|', key: 'Mod-a', after: '---\ntitle: K\n---\n|' },
])

// Select all is for what comes next: an edit over what it selects must change that region and
// leave the other whole, the block's delimiters included.
describe('an edit over what Select all selects changes that region alone', () => {
    function afterSelectAll(before: string, act: (editor: ReturnType<typeof editorFixture>) => void): string {
        const editor = editorFixture(before)
        editor.key('Mod-a')
        act(editor)
        return editor.fixture()
    }
    for (const body of ['- a|\n- b', '- a|\n- b\n', 'some |text\nmore\n']) {
        const before = `---\ntitle: K\n---\n${body}`
        it(`Backspace empties the body and keeps the block (${JSON.stringify(body)})`, () => {
            expect(afterSelectAll(before, (e) => e.key('Backspace'))).toBe('---\ntitle: K\n---\n|')
        })
        it(`Delete does the same (${JSON.stringify(body)})`, () => {
            expect(afterSelectAll(before, (e) => e.key('Delete'))).toBe('---\ntitle: K\n---\n|')
        })
        it(`a cut, then typing, writes below the block (${JSON.stringify(body)})`, () => {
            expect(afterSelectAll(before, (e) => (e.cut(), e.type('N')))).toBe('---\ntitle: K\n---\nN|')
        })
        it(`typing replaces the body (${JSON.stringify(body)})`, () => {
            // An outline body selected whole is a block selection: one block takes its place (Editor
            // Content Rules → Selection). A prose body is replaced as typed.
            const typed = body.startsWith('- ') ? '- N|' : 'N|'
            expect(afterSelectAll(before, (e) => e.type('N'))).toBe(`---\ntitle: K\n---\n${typed}`)
        })
    }
    it('Backspace in the block empties its lines and keeps both delimiters and the body', () => {
        expect(afterSelectAll('---\nti|tle: K\ntags: x\n---\n- a', (e) => e.key('Backspace'))).toBe('---\n|\n---\n- a')
    })
    it('typing in the block replaces its lines and keeps the body', () => {
        expect(afterSelectAll('---\nti|tle: K\ntags: x\n---\n- a', (e) => e.type('title: N'))).toBe('---\ntitle: N|\n---\n- a')
    })
})

describe('Frontmatter does not move', () => {
    // Verbatim metadata is opaque like a fence. Alt+Down used to carry `title:` past the closing
    // delimiter, leaving empty Frontmatter and a stray body line - silently changing which
    // [[Concept]] the document answers to.
    const doc = '---\ntitle: A¦\naliases: []\n---\n\n- item'

    it('refuses to move a Frontmatter line down', () => {
        const editor = editorFixture(doc, { caret: '¦' })
        editor.key('Alt-ArrowDown')
        expect(editor.text()).toBe('---\ntitle: A\naliases: []\n---\n\n- item')
    })

    it('refuses to move a Frontmatter line up', () => {
        const editor = editorFixture(doc, { caret: '¦' })
        editor.key('Alt-ArrowUp')
        expect(editor.text()).toBe('---\ntitle: A\naliases: []\n---\n\n- item')
    })

    it('consumes the key, so the default moveLine cannot do it instead', () => {
        const editor = editorFixture(doc, { caret: '¦' })
        expect(editor.key('Alt-ArrowDown')).toBe(true)
    })

    it('still moves a bullet in the body below it', () => {
        const editor = editorFixture('---\ntitle: A\n---\n\n- one¦\n- two', { caret: '¦' })
        editor.key('Alt-ArrowDown')
        expect(editor.text()).toBe('---\ntitle: A\n---\n\n- two\n- one')
    })
})

// ── Editor Content Rules → Wrapping a selection (ADR 0077) ───────────────────────────────────

/** A row where the key is a typed character, run through the input handler's decision. */
function typedTable(name: string, rows: Rule[]) {
    describe(name, () => {
        for (const row of rows) {
            it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
                const editor = editorFixture(row.before)
                for (const ch of row.key.split(' ')) editor.type(ch)
                expect(editor.fixture()).toBe(row.after)
            })
        }
    })
}

typedTable('wrapping a selection', [
    { rule: 'one press is italic', precedent: 'Logseq', before: '- the «fox» jumped', key: '*', after: '- the *«fox»* jumped' },
    { rule: 'a second press stacks to bold', precedent: 'Logseq', before: '- the *«fox»* jumped', key: '*', after: '- the **«fox»** jumped' },
    { rule: 'underscore the same', precedent: 'Logseq', before: '- the «fox»', key: '_', after: '- the _«fox»_' },
    { rule: 'two presses make a wikilink', precedent: 'Logseq', before: '- the «fox» jumped', key: '[ [', after: '- the [[«fox»]] jumped' },
    { rule: 'parentheses', precedent: 'Logseq', before: '- «fox»', key: '(', after: '- («fox»)' },
    { rule: 'two presses make strikethrough', precedent: 'Logseq', before: '- «fox»', key: '~ ~', after: '- ~~«fox»~~' },
    { rule: 'two presses make a highlight', precedent: 'Logseq', before: '- «fox»', key: '= =', after: '- ==«fox»==' },
    { rule: 'a backtick makes inline code', precedent: 'Logseq', before: '- «fox»', key: '`', after: '- `«fox»`' },
    { rule: 'works in prose too', precedent: 'Logseq', before: 'the «fox»', key: '*', after: 'the *«fox»*' },
    { rule: 'whitespace at the edges stays outside the markers', precedent: 'VS Code', before: '- the« fox »jumped', key: '*', after: '- the *«fox»* jumped' },
    { rule: 'with nothing selected the key is a plain character', precedent: 'EtherPK', before: '- the fox|', key: '[', after: '- the fox[|' },
    { rule: 'a selection across lines is the ordinary replace', precedent: 'EtherPK', before: 'one «two\nthree» four', key: '*', after: 'one *| four' },
    // The replace itself is the block selection's (Editor Content Rules → Selection): the blocks go, and one
    // block takes the first one's place with the typed text.
    { rule: 'a block selection is replaced, not wrapped: one block takes its place', precedent: 'EtherPK', before: '«- a\n- b»', key: '*', after: '- *|' },
    { rule: 'in a fence, brackets wrap', precedent: 'VS Code', before: '- ```js\n  f(«x»)\n  ```', key: '(', after: '- ```js\n  f((«x»))\n  ```' },
    { rule: 'in a fence, a backtick wraps', precedent: 'VS Code', before: '- ```js\n  «x»\n  ```', key: '`', after: '- ```js\n  `«x»`\n  ```' },
    { rule: 'in a fence, an emphasis key is a plain character', precedent: 'VS Code', before: '- ```js\n  a «x» b\n  ```', key: '*', after: '- ```js\n  a *| b\n  ```' },
    { rule: 'in the frontmatter nothing wraps', precedent: 'EtherPK', before: '---\ntitle: «x»\n---\n', key: '[', after: '---\ntitle: [|\n---\n' },
    { rule: 'a wikilink wraps towards a nested one', precedent: 'Logseq', before: '- «[[Test]]»', key: '[ [', after: '- [[«[[Test]]»]]' },
    { rule: 'two wikilinks wrap together towards a scoped one', precedent: 'Logseq', before: '- «[[One]] [[Two]]»', key: '[ [', after: '- [[«[[One]] [[Two]]»]]' },
])

/**
 * A row for the Command Bar's bracket buttons (`[[` / `]]`, editor-commands.ts): the button's own
 * decision over the fixture's selection, `key` naming which button and how many taps.
 */
function bracketButtonTable(name: string, rows: Rule[]) {
    describe(name, () => {
        for (const row of rows) {
            it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
                const editor = editorFixture(row.before)
                for (const text of row.key.split(' ') as ('[[' | ']]')[]) editor.dispatch(editor.state.update(wikilinkButtonSpec(editor.state, text)))
                expect(editor.fixture()).toBe(row.after)
            })
        }
    })
}

bracketButtonTable('the Command Bar bracket buttons over a selection', [
    { rule: 'the button makes the whole wikilink at once, the word left selected', precedent: 'Logseq', before: '- the «fox» jumped', key: '[[', after: '- the [[«fox»]] jumped' },
    { rule: 'the closing button wraps as well: a selection is never replaced by brackets', precedent: 'EtherPK', before: '- the «fox» jumped', key: ']]', after: '- the [[«fox»]] jumped' },
    { rule: 'over the word a [[ tap has just enclosed, ]] finishes the link: the caret steps out past it', precedent: 'EtherPK', before: '- the «fox» jumped', key: '[[ ]]', after: '- the [[fox]]| jumped' },
    { rule: 'the same for a link whose name was selected by hand', precedent: 'EtherPK', before: '- the [[«fox»]] jumped', key: ']]', after: '- the [[fox]]| jumped' },
    { rule: 'in prose too', precedent: 'Logseq', before: 'read «Physics» today', key: '[[', after: 'read [[«Physics»]] today' },
    { rule: 'in a heading', precedent: 'Logseq', before: '## «Physics» notes', key: '[[', after: '## [[«Physics»]] notes' },
    { rule: 'a phrase, not only a word', precedent: 'Logseq', before: '- see «Garden Shed» here', key: '[[', after: '- see [[«Garden Shed»]] here' },
    { rule: 'whitespace at the edges stays outside the brackets', precedent: 'VS Code', before: '- the« fox »jumped', key: '[[', after: '- the [[«fox»]] jumped' },
    { rule: 'a second tap adds a layer, as a third and fourth press of [ would', precedent: 'Logseq', before: '- «fox»', key: '[[ [[', after: '- [[[[«fox»]]]]' },
    { rule: 'a wikilink wraps towards a nested one', precedent: 'Logseq', before: '- «[[Test]]»', key: '[[', after: '- [[«[[Test]]»]]' },
    { rule: 'in a fence the brackets wrap', precedent: 'VS Code', before: '- ```js\n  f(«x»)\n  ```', key: '[[', after: '- ```js\n  f([[«x»]])\n  ```' },
    { rule: 'with nothing selected the button types its brackets', precedent: 'EtherPK', before: '- the fox|', key: '[[', after: '- the fox[[|' },
    { rule: 'and the closing button types its own', precedent: 'EtherPK', before: '- the [[fox|', key: ']]', after: '- the [[fox]]|' },
    { rule: 'a selection of only whitespace is the ordinary replace', precedent: 'EtherPK', before: '- the« »fox', key: '[[', after: '- the[[|fox' },
    { rule: 'a selection across lines is the ordinary replace', precedent: 'EtherPK', before: 'one «two\nthree» four', key: '[[', after: 'one [[| four' },
    { rule: 'a block selection is replaced, not wrapped: one block takes its place', precedent: 'EtherPK', before: '«- a\n- b»', key: '[[', after: '- [[|' },
    { rule: 'in the frontmatter nothing wraps', precedent: 'EtherPK', before: '---\ntitle: «x»\n---\n', key: '[[', after: '---\ntitle: [[|\n---\n' },
])

// Typing over a block selection replaces the blocks, and one block takes the first one's place, at its
// indent and with its marker, so the outline never loses a parent (Editor Content Rules → Selection).
typedTable('typing over a block selection leaves one block in its place', [
    { rule: 'the typed text is the block’s content, at the first block’s indent', precedent: 'EtherPK', before: '- a\n«  - b\n  - c»\n  - d', key: 'x', after: '- a\n  - x|\n  - d' },
    { rule: 'two stars are typed, not wrapped, into the block', precedent: 'EtherPK', before: '- a\n«  - b\n  - c»\n  - d', key: '* *', after: '- a\n  - **|\n  - d' },
    { rule: 'the selected blocks’ children go with them', precedent: 'EtherPK', before: '- a\n«  - b\n    - c\n- d\n  - e»\n- f', key: 'x', after: '- a\n  - x|\n- f' },
    { rule: 'a task stays a task, open again', precedent: 'EtherPK', before: '«- [x] a\n- b»\n- c', key: 'x', after: '- [ ] x|\n- c' },
    { rule: 'a bullet whose text is a heading leaves a plain bullet', precedent: 'EtherPK', before: '«- ## a\n- b»', key: 'x', after: '- x|' },
    { rule: 'a bullet whose code opens on its line leaves a plain bullet', precedent: 'EtherPK', before: '«- ```js\n  y\n  ```\n- b»', key: 'x', after: '- x|' },
    { rule: 'a selection on into prose is replaced the same way', precedent: 'EtherPK', before: '- a\n«  - b\n\nprose»\n- c', key: 'x', after: '- a\n  - x|\n- c' },
])

describe('after a wrap the inner text stays selected, left to right', () => {
    it('so the caret ends after the word whichever way it was selected', () => {
        const editor = editorFixture('- the fox|')
        editor.select(9, 6) // right to left: anchor after "fox", head before it
        editor.type('*')
        expect(editor.fixture()).toBe('- the *«fox»*')
        expect(editor.head()).toBe(10)
        expect(editor.state.selection.main.anchor).toBe(7)
    })
})

table('format toggles', [
    { rule: 'Mod-b wraps the selection in bold', precedent: 'Obsidian', before: '- «fox»', key: 'Mod-b', after: '- **«fox»**' },
    { rule: 'Mod-b on bold unwraps it', precedent: 'Obsidian', before: '- **«fox»**', key: 'Mod-b', after: '- «fox»' },
    { rule: 'Mod-b on a selection that includes the markers unwraps it', precedent: 'Obsidian', before: '- «**fox**»', key: 'Mod-b', after: '- «fox»' },
    { rule: 'Mod-b with nothing selected opens an empty pair', precedent: 'Obsidian', before: '- |', key: 'Mod-b', after: '- **|**' },
    { rule: 'Mod-b on the empty pair removes it', precedent: 'Obsidian', before: '- **|**', key: 'Mod-b', after: '- |' },
    { rule: 'Mod-i wraps in italic', precedent: 'Obsidian', before: '- «fox»', key: 'Mod-i', after: '- *«fox»*' },
    { rule: 'Mod-i on italic unwraps it', precedent: 'Obsidian', before: '- *«fox»*', key: 'Mod-i', after: '- «fox»' },
    { rule: 'Mod-Shift-h wraps in highlight', precedent: 'Logseq', before: '- «fox»', key: 'Mod-Shift-h', after: '- ==«fox»==' },
    { rule: 'Mod-Shift-h on a highlight unwraps it', precedent: 'Logseq', before: '- ==«fox»==', key: 'Mod-Shift-h', after: '- «fox»' },
    { rule: 'a toggle trims edge whitespace like a wrap key', precedent: 'VS Code', before: '- the« fox »ran', key: 'Mod-b', after: '- the **«fox»** ran' },
    { rule: 'at the end of a marked word the chord steps out past the closing run', precedent: 'EtherPK', before: '- **fox|**', key: 'Mod-b', after: '- **fox**|' },
    { rule: 'stepping out, for highlight', precedent: 'EtherPK', before: '- ==fox|==', key: 'Mod-Shift-h', after: '- ==fox==|' },
    { rule: 'before an opening run the chord opens a pair as usual', precedent: 'EtherPK', before: '- |**fox**', key: 'Mod-b', after: '- **|****fox**' },
    { rule: 'refused in a fence', precedent: 'VS Code', before: '- ```js\n  «x»\n  ```', key: 'Mod-b', after: '- ```js\n  «x»\n  ```' },
    { rule: 'refused in inline code', precedent: 'EtherPK', before: '- `«code»`', key: 'Mod-b', after: '- `«code»`' },
    { rule: 'refused in the frontmatter', precedent: 'EtherPK', before: '---\ntitle: «x»\n---\n', key: 'Mod-b', after: '---\ntitle: «x»\n---\n' },
    { rule: 'refused across lines', precedent: 'EtherPK', before: 'one «two\nthree» four', key: 'Mod-b', after: 'one «two\nthree» four' },
])

// Interactive fences (Editor Content Rules → Interactive fences, ADR 0118): a Map Block is a fenced
// block drawn as its widget while no selection touches it, as a rendered fence is (ADR 0022). The
// caret on its lines, or a selection reaching it, shows its text, where every fenced-code rule
// applies, and beside it the keys are a code block's. A map opened on a bullet's line is drawn after
// the marker, beside the dot.
describe('the caret at an interactive fence', () => {
    const widget: InteractiveFence = { height: () => 320, mount: () => ({ update: () => {}, destroy: () => {} }) }
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'map', widget)
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    const map = '```map\nGarden @ 50.7, -1.0\n```'
    /** The same map beneath a bullet, at its content column. */
    const nested = map.replaceAll('\n', '\n  ')
    const open = (doc: string) => editorFixture(doc, { extensions: [interactiveFenceAugmentation()] })

    /**
     * A key as the editor runs it: every binding for it in precedence order, then the default. The
     * map's arrows run ahead of the view's own vertical motion, which no headless editor has.
     */
    function pressKey(editor: ReturnType<typeof open>, key: string): void {
        for (const binding of editor.state.facet(keymap).flat()) {
            if (binding.key === key && binding.run?.(editor as never)) return
        }
        editor.key(key)
    }

    /** What each widget stands in for, `block` over whole lines or `inline` after a bullet's marker. */
    function drawn(editor: ReturnType<typeof open>): string[] {
        const out: string[] = []
        for (const source of editor.state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(0, editor.state.doc.length, (from, to, value) => {
                if (value.spec.widget) out.push(`${value.spec.block ? 'block' : 'inline'}: ${editor.state.sliceDoc(from, to)}`)
            })
        }
        return out
    }

    // A fence drawn while the caret is elsewhere and shown as text while it is in it is Obsidian's
    // Live Preview. Opened on a bullet's line, it is drawn after the marker, the form-1 convention of
    // the rendered fences (ADR 0022).
    const shows: { rule: string; precedent: Rule['precedent']; doc: string; drawn: string[] }[] = [
        { rule: 'a map is drawn as its widget while the caret is on another line', precedent: 'Obsidian', doc: `Int|ro\n${map}\nAfter`, drawn: [`block: ${map}`] },
        { rule: 'the caret at the end of the line above leaves it drawn', precedent: 'Obsidian', doc: `Intro|\n${map}\nAfter`, drawn: [`block: ${map}`] },
        { rule: 'the caret at the start of the line below leaves it drawn', precedent: 'Obsidian', doc: `Intro\n${map}\n|After`, drawn: [`block: ${map}`] },
        { rule: 'the caret on its opening fence shows its text', precedent: 'Obsidian', doc: `Intro\n|${map}\nAfter`, drawn: [] },
        { rule: 'the caret at the end of its closing fence shows its text', precedent: 'Obsidian', doc: `Intro\n${map}|\nAfter`, drawn: [] },
        { rule: 'a selection reaching into it shows its text', precedent: 'Obsidian', doc: 'In«tro\n```map\nGar»den @ 50.7, -1.0\n```\nAfter', drawn: [] },
        { rule: 'beneath a bullet it is drawn over its own lines, from the content column', precedent: 'EtherPK', doc: `- Trip|\n  ${nested}\n- After`, drawn: [`block:   ${nested}`] },
        { rule: 'a map opened on a bullet’s line is drawn after the marker, beside the dot', precedent: 'EtherPK', doc: `- Int|ro\n- ${nested}\n- After`, drawn: [`inline: ${nested}`] },
        { rule: 'the caret on that bullet’s line shows its text', precedent: 'EtherPK', doc: `- Intro\n- |${nested}\n- After`, drawn: [] },
        { rule: 'the caret at the end of the line above that bullet leaves it drawn', precedent: 'EtherPK', doc: `- Intro|\n- ${nested}\n- After`, drawn: [`inline: ${nested}`] },
    ]
    for (const row of shows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(drawn(open(row.doc))).toEqual(row.drawn)
        })
    }

    const keyRows: Rule[] = [
        { rule: 'ArrowDown from the line above a map shows its text, the caret on its opening fence', precedent: 'Obsidian', before: `Int|ro\n${map}\nAfter`, key: 'ArrowDown', after: `Intro\n|${map}\nAfter` },
        { rule: 'ArrowUp from the line below a map shows its text, the caret at the end of its closing fence', precedent: 'Obsidian', before: `Intro\n${map}\nAf|ter`, key: 'ArrowUp', after: `Intro\n${map}|\nAfter` },
        { rule: 'beneath a bullet, ArrowDown lands on the opening fence at the content column', precedent: 'Obsidian', before: `- Tr|ip\n  ${nested}\n- After`, key: 'ArrowDown', after: `- Trip\n  |${nested}\n- After` },
        { rule: 'Backspace at the start of the line after a map changes nothing, as after any code block', precedent: 'Logseq', before: `Intro\n${map}\n|After`, key: 'Backspace', after: `Intro\n${map}\n|After` },
        { rule: 'Delete at the end of the line before a map changes nothing, as before any code block', precedent: 'Logseq', before: `Intro|\n${map}\nAfter`, key: 'Delete', after: `Intro|\n${map}\nAfter` },
        // Over a form-1 map's inline widget the view's motion would land by which half of the widget
        // the caret's column is under: the same two places as a block's are given instead.
        { rule: 'ArrowDown from the bullet above a map on a bullet’s line lands on its fence column', precedent: 'EtherPK', before: `- Garden pat|h\n- ${nested}\n- After`, key: 'ArrowDown', after: `- Garden path\n- |${nested}\n- After` },
        { rule: 'ArrowUp from the bullet below a map on a bullet’s line lands at the end of its closing fence', precedent: 'EtherPK', before: `- Intro\n- ${nested}\n- Af|ter`, key: 'ArrowUp', after: `- Intro\n- ${nested}|\n- After` },
        { rule: 'Delete at the end of the bullet above a map on a bullet’s line changes nothing', precedent: 'Logseq', before: `- Intro|\n- ${nested}\n- After`, key: 'Delete', after: `- Intro|\n- ${nested}\n- After` },
        { rule: 'Backspace at the start of the bullet below a map on a bullet’s line changes nothing', precedent: 'Logseq', before: `- Intro\n- ${nested}\n- |After`, key: 'Backspace', after: `- Intro\n- ${nested}\n- |After` },
    ]
    for (const row of keyRows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            pressKey(editor, row.key)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('ArrowDown or ArrowUp further from a map is left to the view (EtherPK)', () => {
        for (const [doc, key] of [[`Fir|st\nIntro\n${map}`, 'ArrowDown'], [`${map}\nAfter\nLa|st`, 'ArrowUp']] as const) {
            const editor = open(doc)
            pressKey(editor, key)
            expect(editor.fixture()).toBe(doc)
        }
    })
})

// App Blocks (Editor Content Rules → Interactive fences, ADR 0219): an `app` fence is drawn as its
// app, in a frame, while no selection touches it, and shows its code while the caret is in it, as a
// rendered fence does. It is the Client's own block, so it needs no extension to be drawn.
describe('the caret at an App Block', () => {
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'app', createAppFence({ assets: () => null, shared: async () => false, memory: () => createAppRunMemory('garden', null) }))
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    const app = '```app\n<title>Bean counter</title>\n<p>0</p>\n```'
    const tall = '```app\n<meta name="etherpk:height" content="240">\n<p>0</p>\n```'
    const open = (doc: string, extra: Extension[] = []) => editorFixture(doc, { extensions: [interactiveFenceAugmentation(), ...extra] })

    /** Each widget drawn: what it stands in for, and the height it reserves. */
    function drawn(editor: ReturnType<typeof open>): { text: string; height: number }[] {
        const out: { text: string; height: number }[] = []
        for (const source of editor.state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(0, editor.state.doc.length, (from, to, value) => {
                const widget = value.spec.widget as (WidgetType & { height?: number }) | undefined
                if (widget) out.push({ text: editor.state.sliceDoc(from, to), height: widget.height ?? 0 })
            })
        }
        return out
    }

    const rows: { rule: string; precedent: Rule['precedent']; doc: string; extra?: Extension[]; drawn: { text: string; height: number }[] }[] = [
        { rule: 'an app is drawn in place of its code while the caret is on another line', precedent: 'Obsidian', doc: `Int|ro\n${app}\nAfter`, drawn: [{ text: app, height: 320 + APP_BAR_HEIGHT + 2 }] },
        { rule: 'the caret on a line of its code shows the code', precedent: 'Obsidian', doc: `Intro\n\`\`\`app\n<title>Bean |counter</title>\n<p>0</p>\n\`\`\`\nAfter`, drawn: [] },
        { rule: 'a selection reaching into it shows the code', precedent: 'Obsidian', doc: `In«tro\n\`\`\`app\n<tit»le>Bean counter</title>\n<p>0</p>\n\`\`\`\nAfter`, drawn: [] },
        { rule: 'an app that names its height reserves it under the bar', precedent: 'EtherPK', doc: `Int|ro\n${tall}\nAfter`, drawn: [{ text: tall, height: 240 + APP_BAR_HEIGHT + 2 }] },
        { rule: 'in a Protected Document an app is its code, and nothing runs', precedent: 'EtherPK', doc: `Int|ro\n${app}\nAfter`, extra: [isProtectedDocumentFacet.of(() => true)], drawn: [] },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(drawn(open(row.doc, row.extra))).toEqual(row.drawn)
        })
    }
})

// Extension Fences (Editor Content Rules → Extension Fences, ADR 0138): a fence named
// `<extension id>.<name>` holds an extension's data, such as a drawing. It is drawn by its widget, or
// by a placeholder where its extension is not running, and the caret alone never shows its text: the
// caret passes over it as one block, as over an embed in a block editor, and its text shows only
// through Edit as text. Beside it the keys are a code block's, as beside any interactive fence.
describe('the caret at an Extension Fence', () => {
    const widget: InteractiveFence = { height: () => 400, mount: () => ({ update: () => {}, destroy: () => {} }) }
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'garden.plan', widget)
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    const plan = '```garden.plan\n{"id":"k1"}\n{"type":"rectangle"}\n```'
    const nested = plan.replaceAll('\n', '\n  ')
    const open = (doc: string) => editorFixture(doc, { extensions: [interactiveFenceAugmentation()] })

    function pressKey(editor: ReturnType<typeof open>, key: string): void {
        for (const binding of editor.state.facet(keymap).flat()) {
            if (binding.key === key && binding.run?.(editor as never)) return
        }
        editor.key(key)
    }

    function drawn(editor: ReturnType<typeof open>): string[] {
        const out: string[] = []
        for (const source of editor.state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(0, editor.state.doc.length, (from, to, value) => {
                if (value.spec.widget) out.push(`${value.spec.block ? 'block' : 'inline'}: ${editor.state.sliceDoc(from, to)}`)
            })
        }
        return out
    }

    const shows: { rule: string; precedent: Rule['precedent']; doc: string; drawn: string[] }[] = [
        { rule: 'an Extension Fence is drawn as its widget while the caret is on another line', precedent: 'EtherPK', doc: `Int|ro\n${plan}\nAfter`, drawn: [`block: ${plan}`] },
        { rule: 'a selection reaching across it leaves it drawn, where a map’s would show its text', precedent: 'EtherPK', doc: 'In«tro\n```garden.plan\n{"id":"k1"}\n{"type":"rectangle"}\n```\nAf»ter', drawn: [`block: ${plan}`] },
        { rule: 'opened on a bullet’s line it is drawn after the marker, beside the dot', precedent: 'EtherPK', doc: `- Int|ro\n- ${nested}\n- After`, drawn: [`inline: ${nested}`] },
    ]
    for (const row of shows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(drawn(open(row.doc))).toEqual(row.drawn)
        })
    }

    const keyRows: Rule[] = [
        { rule: 'Backspace at the start of the line after an Extension Fence changes nothing, as after any code block', precedent: 'Logseq', before: `Intro\n${plan}\n|After`, key: 'Backspace', after: `Intro\n${plan}\n|After` },
        { rule: 'Delete at the end of the line before an Extension Fence changes nothing, as before any code block', precedent: 'Logseq', before: `Intro|\n${plan}\nAfter`, key: 'Delete', after: `Intro|\n${plan}\nAfter` },
    ]
    for (const row of keyRows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            pressKey(editor, row.key)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    // In a part of a task (the Task Editor, ADR 0170), which shows markdown only while it has the
    // keyboard (reveal-policy.ts → revealOnlyWhileFocused), Edit as text is still a request the
    // person made: it shows the text however the keyboard comes and goes. The button is pressed
    // before the editor has the keyboard back (interactive-fence.ts → showText).
    describe('in a part that shows markdown only while it has the keyboard (EtherPK)', () => {
        const part = () => editorFixture(`Int|ro\n${plan}\nAfter`, { extensions: [interactiveFenceAugmentation(), revealOnlyWhileFocused()] })
        const focus = (editor: HeadlessEditor, focused: boolean) => editor.dispatch(editor.state.update({ effects: revealFocus.of(focused) }))
        function editAsText(editor: HeadlessEditor): void {
            const fence = collapsedExtensionFences(editor.state)[0]
            editor.dispatch(editor.state.update({ ...editAsTextSpec(editor.state, fence), effects: requestReveal.of({ from: fence.blockFrom, to: fence.blockTo }) }))
        }
        const shownAt = `Intro\n\`\`\`garden.plan\n|{"id":"k1"}\n{"type":"rectangle"}\n\`\`\`\nAfter`

        it('Edit as text pressed before the part has the keyboard shows the text, and the keyboard arriving keeps it', () => {
            const editor = part()
            editAsText(editor)
            expect(editor.fixture()).toBe(shownAt)
            expect(drawn(editor)).toEqual([])
            focus(editor, true)
            expect(editor.fixture()).toBe(shownAt)
            expect(drawn(editor)).toEqual([])
        })

        it('the keyboard leaving and coming back leaves the caret in the text, and the text shown', () => {
            const editor = part()
            focus(editor, true)
            editAsText(editor)
            focus(editor, false)
            expect(editor.fixture()).toBe(shownAt)
            expect(drawn(editor)).toEqual([])
            focus(editor, true)
            expect(editor.fixture()).toBe(shownAt)
            expect(drawn(editor)).toEqual([])
        })
    })

    // Where a caret placed on its lines comes to rest. The arrow keys reach these places through
    // the editor's atomic ranges, which need a view (tests-client/extension-api.test.ts); every
    // other placement (a press, an undo, a command's selection) passes the caret filter, checked here
    // by moving the caret to the start of `to`.
    const placements: { rule: string; precedent: Rule['precedent']; before: string; to: string; after: string }[] = [
        { rule: 'a caret moving down onto it rests at the start of the line below', precedent: 'EtherPK', before: `Int|ro\n${plan}\nAfter`, to: '{"type"', after: `Intro\n${plan}\n|After` },
        { rule: 'a caret moving up onto it rests at the end of the line above', precedent: 'EtherPK', before: `Intro\n${plan}\nAf|ter`, to: '{"id"', after: `Intro|\n${plan}\nAfter` },
        { rule: 'on a bullet’s line, a caret moving down onto it rests at the start of the bullet below', precedent: 'EtherPK', before: `- Garden pat|h\n- ${nested}\n- After`, to: '{"id"', after: `- Garden path\n- ${nested}\n- |After` },
    ]
    for (const row of placements) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            editor.dispatch(editor.state.update({ selection: { anchor: editor.text().indexOf(row.to) }, userEvent: 'select' }))
            expect(editor.fixture()).toBe(row.after)
        })
    }

    // Where the caret meets a second wall beside the fence: the outline's margin, a second fence, the
    // frontmatter or an end of the document. Each row moves the caret as the editor would and then
    // types, which writes beside the fence and never into its lines.
    const second = '```garden.plan\n{"id":"k2"}\n```'
    const select = (to: (editor: ReturnType<typeof open>) => number) => (editor: ReturnType<typeof open>) =>
        editor.dispatch(editor.state.update({ selection: { anchor: to(editor) }, userEvent: 'select' }))
    const walls: { rule: string; precedent: Rule['precedent']; before: string; move: (editor: ReturnType<typeof open>) => void; after: string }[] = [
        {
            rule: 'ArrowLeft at the start of the bullet below a fence on a bullet’s line flows to the end of the bullet above the fence',
            precedent: 'Logseq',
            before: `- Intro\n- ${nested}\n- |After`,
            move: select((editor) => editor.head() - 1),
            after: `- Introx|\n- ${nested}\n- After`,
        },
        {
            rule: 'ArrowLeft at the start of the bullet below a fence in the bullet above flows to the end of that bullet’s line',
            precedent: 'Logseq',
            before: `- Intro\n  ${nested}\n- |After`,
            move: select((editor) => editor.head() - 1),
            after: `- Introx|\n  ${nested}\n- After`,
        },
        {
            rule: 'a caret moving down onto the first of two fences in a row goes on past both',
            precedent: 'EtherPK',
            before: `Int|ro\n${plan}\n${second}\nAfter`,
            move: select((editor) => editor.text().indexOf('{"type"')),
            after: `Intro\n${plan}\n${second}\nx|After`,
        },
        {
            rule: 'with the frontmatter above it and nothing below, Ctrl+End rests at its end, and typing starts a line below it',
            precedent: 'EtherPK',
            before: `---\ntitle: Garden\n---\n|${plan}`,
            move: select((editor) => editor.text().length),
            after: `---\ntitle: Garden\n---\n${plan}\nx|`,
        },
        {
            rule: 'with the frontmatter above it, Backspace on the empty last line takes the line, and typing then starts a line above it',
            precedent: 'EtherPK',
            before: `---\ntitle: Garden\n---\n${plan}\n|`,
            move: (editor) => void editor.key('Backspace'),
            after: `---\ntitle: Garden\n---\nx|\n${plan}`,
        },
        {
            rule: 'in a document that opens with it, typing before the caret has moved starts a line above it',
            precedent: 'EtherPK',
            before: `|${plan}\nAfter`,
            move: () => {},
            after: `x|\n${plan}\nAfter`,
        },
    ]
    for (const row of walls) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            row.move(editor)
            editor.type('x')
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('Tab over a block selection that holds a fence on a bullet’s line indents the fence with its bullet (Logseq)', () => {
        const editor = open(`- Intro\n«- ${nested}\n- After»`)
        pressKey(editor, 'Tab')
        expect(editor.text()).toBe(`- Intro\n  - ${plan.replaceAll('\n', '\n    ')}\n  - After`)
    })

    it('a paste or deletion that would change its lines with the caret at its edge changes nothing (EtherPK)', () => {
        const editor = open(`|${plan}\nAfter`)
        editor.key('Delete')
        expect(editor.fixture()).toBe(`|${plan}\nAfter`)
        editor.paste('beans\npeas')
        expect(editor.text()).toBe(`beans\npeas\n${plan}\nAfter`)
    })
})

// Where an inline panel's block lands (Editor Content Rules → Inline panels, ADR 0147, amended
// 2026-10-20): the block is the panel's line's first child, after the line's own text, and it never
// rearranges the outline around it. `line` is the 1-based line the panel opened on, `after` the text
// once the block is in, or null where the block is refused and the text stays as it was. The caret
// is on the panel's line, where `/Agent` was typed.
describe("where an inline panel's block lands", () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; line: number; block: string; after: string | null }[] = [
        {
            rule: "beneath a bullet with continuation lines it goes after them, never between the bullet's lines",
            precedent: 'EtherPK',
            before: '- Kitchen|\n  more about the kitchen\n- Shed',
            line: 1,
            block: '- Agent Chat\n  - What?',
            after: '- Kitchen\n  more about the kitchen\n  - Agent Chat\n    - What?\n- Shed',
        },
        {
            rule: "beneath a bullet whose children sit deeper than its content column it goes in at their indentation, as their sibling, as Enter makes a first child (ADR 0019)",
            precedent: 'Logseq',
            before: '- Kitchen|\n    - beans\n- Shed',
            line: 1,
            block: '- Agent Chat\n  - What?',
            after: '- Kitchen\n    - Agent Chat\n      - What?\n    - beans\n- Shed',
        },
        {
            rule: 'a blank line inside the block takes the indentation of the line after it, so the block stays one branch',
            precedent: 'EtherPK',
            before: '- Garden\n  - Kitchen|\n  - Shed',
            line: 2,
            block: '- Agent Chat\n  - 1. Dig\n\n    Then rake.',
            after: '- Garden\n  - Kitchen\n    - Agent Chat\n      - 1. Dig\n        \n        Then rake.\n  - Shed',
        },
        {
            rule: 'a block with an indented heading in it, which would end every branch around it, is refused',
            precedent: 'EtherPK',
            before: '- Garden\n  - Kitchen|\n  - Shed',
            line: 2,
            block: '- Agent Chat\n  - What?\n  ## Sowing',
            after: null,
        },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before, { extensions: [inlinePanelsField] })
            editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: editor.state.doc.line(row.line).from, mode: 'line' }) }))
            const plan = planPanelInsert(editor.state, 1, row.block)
            if (plan) editor.dispatch(editor.state.update({ changes: plan.changes, effects: plan.effects }))
            expect(plan === null ? null : editor.text()).toBe(row.after)
            if (row.after === null) expect(editor.text()).toBe(row.before.replace('|', ''))
        })
    }
})

// Inline panels (Editor Content Rules → Inline panels, ADR 0147): the empty bullet a panel is drawn
// beside is the panel's place, where its first block goes, so the caret is kept off it as it is kept
// off an Extension Fence's lines, by the same filter and atomic ranges: it passes over the line, and
// comes back to it only once the panel closes.
describe('the caret beside an inline panel', () => {
    beforeEach(() => setActiveContributionRegistry(createContributionRegistry()))
    afterEach(() => setActiveContributionRegistry(null))

    const open = (doc: string) => editorFixture(doc, { extensions: [interactiveFenceAugmentation(), inlinePanelsField, panelCaretBlocks] })
    type Fixture = ReturnType<typeof open>
    /** Open a panel at the start of 1-based `line`, as `openPanel` places one at the caret's line. */
    const openPanel = (editor: Fixture, line: number, id = 1) =>
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id, lineStart: editor.state.doc.line(line).from, mode: 'line' }) }))
    const select = (editor: Fixture, anchor: number, head = anchor) => editor.dispatch(editor.state.update({ selection: { anchor, head }, userEvent: 'select' }))

    const opening: { rule: string; precedent: Rule['precedent']; before: string; line: number; after: string }[] = [
        { rule: 'a panel opening beside the empty bullet the caret is on moves the caret to the end of the line above', precedent: 'EtherPK', before: '- Garden\n  - |\n- Kitchen', line: 2, after: '- Garden|\n  - \n- Kitchen' },
        { rule: 'with the frontmatter above it, the caret goes to the start of the bullet below instead', precedent: 'EtherPK', before: '---\ntitle: Garden\n---\n- |\n- Kitchen', line: 4, after: '---\ntitle: Garden\n---\n- \n- |Kitchen' },
        { rule: 'a panel opening beneath a line with text leaves the caret on that line', precedent: 'EtherPK', before: '- Gar|den\n- Kitchen', line: 1, after: '- Gar|den\n- Kitchen' },
    ]
    for (const row of opening) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            openPanel(editor, row.line)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('moves the caret off without a step in the undo history or a tidy of the line it leaves (EtherPK)', () => {
        const editor = open('- Garden\n  -   |\n- Kitchen')
        openPanel(editor, 2)
        expect(editor.text()).toBe('- Garden\n  -   \n- Kitchen')
        expect(editor.fixture()).toBe('- Garden|\n  -   \n- Kitchen')
    })

    const placements: { rule: string; precedent: Rule['precedent']; before: string; line: number; to: (editor: Fixture) => number; after: string }[] = [
        {
            rule: 'a caret moving down onto it (a key, a press or a tap) rests at the start of the bullet below',
            precedent: 'EtherPK',
            before: '- Gar|den\n  - \n- Kitchen',
            line: 2,
            to: (editor) => editor.state.doc.line(2).to,
            after: '- Garden\n  - \n- |Kitchen',
        },
        {
            rule: 'a caret moving up onto it rests at the end of the line above',
            precedent: 'EtherPK',
            before: '- Garden\n  - \n- Kit|chen',
            line: 2,
            to: (editor) => editor.state.doc.line(2).to,
            after: '- Garden|\n  - \n- Kitchen',
        },
        {
            rule: 'ArrowLeft at the start of the bullet below it flows to the end of the line above, past it',
            precedent: 'Logseq',
            before: '- Garden\n  - \n- |Kitchen',
            line: 2,
            to: (editor) => editor.head() - 1,
            after: '- Garden|\n  - \n- Kitchen',
        },
    ]
    for (const row of placements) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            openPanel(editor, row.line)
            select(editor, row.to(editor))
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('passes two panels in a row, as two Extension Fences in a row (EtherPK)', () => {
        const editor = open('- Gar|den\n- \n- \n- Kitchen')
        openPanel(editor, 2, 1)
        openPanel(editor, 3, 2)
        select(editor, editor.state.doc.line(2).to)
        expect(editor.fixture()).toBe('- Garden\n- \n- \n- |Kitchen')
    })

    it('leaves Select all whole with a panel on the last line (EtherPK)', () => {
        const editor = open('- Gar|den\n- Kitchen\n- ')
        openPanel(editor, 3)
        select(editor, 0, editor.state.doc.length)
        expect(editor.fixture()).toBe('«- Garden\n- Kitchen\n- »')
    })

    it('gives the line back once the panel closes (EtherPK)', () => {
        const editor = open('- Gar|den\n  - \n- Kitchen')
        openPanel(editor, 2)
        editor.dispatch(editor.state.update({ effects: removeInlinePanel.of(1) }))
        select(editor, editor.state.doc.line(2).to)
        expect(editor.fixture()).toBe('- Garden\n  - |\n- Kitchen')
    })
})

// A panel is never held in a Protected Document (Editor Content Rules → Inline panels). An editor
// shows before its document's text is read, and until the text arrives nothing says the document is
// protected, so a panel can open in that moment. It goes when the text shows what the document is.
describe('an inline panel in a document found to be protected', () => {
    const CIPHER = '---\ntitle: Diary\n---\n```etherpk-cipher\nv1:c2VjcmV0\n```\n'

    it('goes, and gives its line back to the caret, once the text that arrives is a Protected Document’s (EtherPK)', () => {
        let protectedDocument = false
        const editor = editorFixture('|', { extensions: [inlinePanelsField, panelCaretBlocks, isProtectedDocumentFacet.of(() => protectedDocument)] })
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: 0, mode: 'line' }) }))
        expect(inlinePanelWidgets(editor.state)).toHaveLength(1)
        // The read lands: the stored text is one encrypted fence, and the document says so from now on.
        protectedDocument = true
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: CIPHER } }))
        expect(editor.state.field(inlinePanelsField)).toEqual([])
        expect(inlinePanelWidgets(editor.state)).toEqual([])
        expect(editor.state.facet(caretKeptOff).flatMap((blocks) => blocks(editor.state))).toEqual([])
    })

    it('stays where the text that arrives is an ordinary document’s (EtherPK)', () => {
        const editor = editorFixture('|', { extensions: [inlinePanelsField, panelCaretBlocks, isProtectedDocumentFacet.of(() => false)] })
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: 0, mode: 'line' }) }))
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- Garden\n- Kitchen\n' } }))
        expect(inlinePanelWidgets(editor.state)).toHaveLength(1)
    })

    it('goes for a reason its opener is given, that no panel can be there, so the opener can say so (EtherPK)', () => {
        let protectedDocument = false
        const editor = editorFixture('|', { extensions: [inlinePanelsField, panelCaretBlocks, isProtectedDocumentFacet.of(() => protectedDocument)] })
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: 0, mode: 'line' }) }))
        // While the document holds the panel, closing it would be the person's or the opener's doing.
        expect(editor.state.field(inlinePanelsField)).toHaveLength(1)
        expect(panelCloseReason(editor.state)).toBe('closed')
        protectedDocument = true
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: CIPHER } }))
        // The state that dropped the panel is the one that gives the reason.
        expect(editor.state.field(inlinePanelsField)).toEqual([])
        expect(panelCloseReason(editor.state)).toBe('unavailable')
    })
})

// The two buttons after a document's text (ADR 0149, Editor Content Rules → End of document): each
// always starts on a new line at the end, the text button an empty line after a blank line, the
// bullet button a top-level bullet, and either is taken back out if the caret leaves it untouched.
describe('the end of the document', () => {
    beforeEach(() => setActiveContributionRegistry(createContributionRegistry()))
    afterEach(() => setActiveContributionRegistry(null))

    const open = (doc: string) => editorFixture(doc, { extensions: [endOfDocument(), interactiveFenceAugmentation(), inlinePanelsField, panelCaretBlocks] })
    type Fixture = ReturnType<typeof open>
    const select = (editor: Fixture, anchor: number, head = anchor) => editor.dispatch(editor.state.update({ selection: { anchor, head }, userEvent: 'select' }))

    const starts: { rule: string; precedent: Rule['precedent']; kind: EndKind; before: string; after: string }[] = [
        { rule: 'the text button starts an empty line after a blank line below the last text', precedent: 'EtherPK', kind: 'line', before: '- Gar|den\n- Kitchen', after: '- Garden\n- Kitchen\n\n|' },
        { rule: 'after a paragraph too, so what is typed starts a paragraph of its own', precedent: 'EtherPK', kind: 'line', before: 'Some no|tes', after: 'Some notes\n\n|' },
        { rule: 'a document ending in one line break gets one more', precedent: 'EtherPK', kind: 'line', before: 'Some no|tes\n', after: 'Some notes\n\n|' },
        { rule: 'a blank line already after the text is reused', precedent: 'EtherPK', kind: 'line', before: 'Some no|tes\n\n', after: 'Some notes\n\n|' },
        { rule: 'with more blank lines, the line after the first is used and the rest left alone', precedent: 'EtherPK', kind: 'line', before: 'Some no|tes\n\n\n', after: 'Some notes\n\n|\n' },
        { rule: 'below a code block at the end, after a blank line', precedent: 'EtherPK', kind: 'line', before: '```\nco|de\n```', after: '```\ncode\n```\n\n|' },
        { rule: 'a body with no text: the caret at its start, below the frontmatter', precedent: 'EtherPK', kind: 'line', before: '---\ntitle: Gar|den\n---\n', after: '---\ntitle: Garden\n---\n|' },
        { rule: 'frontmatter that ends the document gets a line after it', precedent: 'EtherPK', kind: 'line', before: '---\ntitle: Gar|den\n---', after: '---\ntitle: Garden\n---\n|' },
        { rule: 'the bullet button puts a top-level bullet straight under the last bullet, however deep', precedent: 'Logseq', kind: 'bullet', before: '- Garden\n  - wat|er', after: '- Garden\n  - water\n- |' },
        { rule: 'straight under a code block inside a bullet, which is the bullet\'s own', precedent: 'EtherPK', kind: 'bullet', before: '- Garden\n  ```\n  co|de\n  ```', after: '- Garden\n  ```\n  code\n  ```\n- |' },
        { rule: 'after a heading, a blank line first', precedent: 'EtherPK', kind: 'bullet', before: '# Gar|den', after: '# Garden\n\n- |' },
        { rule: 'after a paragraph, a blank line first, reusing one already there', precedent: 'EtherPK', kind: 'bullet', before: 'Some no|tes\n\n', after: 'Some notes\n\n- |' },
        { rule: 'after a code block at the top level, a blank line first', precedent: 'EtherPK', kind: 'bullet', before: '```\nco|de\n```', after: '```\ncode\n```\n\n- |' },
        { rule: 'a document ending in a line break gets the bullet on that empty last line', precedent: 'EtherPK', kind: 'bullet', before: '- Gar|den\n', after: '- Garden\n- |' },
        { rule: 'an empty top-level bullet already at the end is reused', precedent: 'EtherPK', kind: 'bullet', before: '- Gar|den\n- ', after: '- Garden\n- |' },
        { rule: 'an empty nested bullet at the end still gets a top-level one under it', precedent: 'EtherPK', kind: 'bullet', before: '- Gar|den\n  - ', after: '- Garden\n  - \n- |' },
        { rule: 'an empty document gets the bullet on its first line', precedent: 'EtherPK', kind: 'bullet', before: '|', after: '- |' },
        { rule: 'frontmatter that ends the document gets the bullet on a line after it', precedent: 'EtherPK', kind: 'bullet', before: '---\ntitle: Gar|den\n---', after: '---\ntitle: Garden\n---\n- |' },
    ]
    for (const row of starts) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            startAtEnd(editor, row.kind)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    const takeBacks: { rule: string; precedent: Rule['precedent']; kind: EndKind; before: string; to: number; after: string }[] = [
        { rule: 'a new line left untouched is taken back out with its blank line when the caret leaves it', precedent: 'EtherPK', kind: 'line', before: 'Some no|tes', to: 4, after: 'Some| notes' },
        { rule: 'a new bullet left untouched is taken back out when the caret leaves it', precedent: 'EtherPK', kind: 'bullet', before: '- Garden\n  - wat|er', to: 2, after: '- |Garden\n  - water' },
        { rule: 'a blank line the button reused keeps the spaces it held', precedent: 'EtherPK', kind: 'bullet', before: '- Gar|den\n  ', to: 0, after: '- |Garden\n  ' },
        { rule: 'the caret moving up onto the blank line above lands at the end of the text', precedent: 'EtherPK', kind: 'line', before: 'Some no|tes', to: 11, after: 'Some notes|' },
        { rule: 'a bullet after frontmatter that ends the document is taken back out too', precedent: 'EtherPK', kind: 'bullet', before: '---\ntitle: Gar|den\n---', to: 5, after: '---\nt|itle: Garden\n---' },
    ]
    for (const row of takeBacks) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            startAtEnd(editor, row.kind)
            select(editor, row.to)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('ArrowLeft at the new bullet\'s wall flows to the end of the line above and takes the bullet back (Logseq)', () => {
        const editor = open('- Garden\n  - wat|er')
        startAtEnd(editor, 'bullet')
        // The caret clamp turns a move into the bullet's margin into the end of the line above.
        select(editor, editor.head() - 1)
        expect(editor.fixture()).toBe('- Garden\n  - water|')
    })

    it('text put in where the line\'s added text begins is kept above it when the line is taken back (EtherPK)', () => {
        // Another device or an external write typing at the end of the last text, before the line.
        const editor = open('Some no|tes')
        startAtEnd(editor, 'line')
        editor.dispatch(editor.state.update({ changes: { from: 10, insert: 'X' } }))
        editor.dispatch(editor.state.update({ changes: { from: 11, insert: 'Y' } }))
        select(editor, 0)
        expect(editor.fixture()).toBe('|Some notesXY')
    })

    it('a bullet a panel holds is not reused: the next bullet goes under it (EtherPK)', () => {
        const editor = open('- Gar|den')
        startAtEnd(editor, 'bullet')
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: editor.state.doc.line(2).from, mode: 'line' }) }))
        startAtEnd(editor, 'bullet')
        expect(editor.fixture()).toBe('- Garden\n- \n- |')
    })

    it('an edit elsewhere leaves the line, which is taken back after it and out of its undo step (EtherPK)', () => {
        const editor = open('Some no|tes')
        startAtEnd(editor, 'line')
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: 'Big ' }, selection: { anchor: 4 }, userEvent: 'input.type' }))
        expect(editor.text()).toBe('Big Some notes\n\n')
        takeBackIfLeft(editor)
        expect(editor.fixture()).toBe('Big |Some notes')
        editor.key('Mod-z')
        expect(editor.text()).toBe('Some notes')
    })

    // The press is no step in the history, so the history maps its steps through it, and text it
    // restores at the end of the last text would land on the new line. It goes back where it was.
    const restores: { rule: string; precedent: Rule['precedent']; kind: EndKind; before: string; steps: (editor: Fixture) => void; after: string }[] = [
        {
            rule: 'Mod+Z of a deletion at the end of the text puts the text back there, not on the new line',
            precedent: 'EtherPK',
            kind: 'line',
            before: 'Some notes!|',
            steps: (editor) => editor.key('Backspace'),
            after: 'Some notes!',
        },
        {
            rule: 'and on a new bullet straight under a bullet',
            precedent: 'EtherPK',
            kind: 'bullet',
            before: '- Garden!|',
            steps: (editor) => editor.key('Backspace'),
            after: '- Garden!',
        },
    ]
    for (const row of restores) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            row.steps(editor)
            startAtEnd(editor, row.kind)
            editor.key('Mod-z')
            takeBackIfLeft(editor)
            expect(editor.text()).toBe(row.after)
        })
    }

    it('Mod+Y of typing at the end of the text puts it back there, not on the new line (EtherPK)', () => {
        const editor = open('Some notes|')
        editor.type('!')
        editor.key('Mod-z')
        startAtEnd(editor, 'line')
        editor.key('Mod-y')
        takeBackIfLeft(editor)
        expect(editor.text()).toBe('Some notes!')
    })

    it('once anything is typed on the line, it stays when the caret leaves (EtherPK)', () => {
        const editor = open('Some no|tes')
        startAtEnd(editor, 'line')
        editor.type('x')
        select(editor, 0)
        expect(editor.fixture()).toBe('|Some notes\n\nx')
    })

    it('neither the press nor taking it back is a step in the undo history (EtherPK)', () => {
        const editor = open('Some notes|')
        editor.type('!')
        const depth = undoDepth(editor.state)
        startAtEnd(editor, 'line')
        expect(undoDepth(editor.state)).toBe(depth)
        select(editor, 0)
        expect(undoDepth(editor.state)).toBe(depth)
        editor.key('Mod-z')
        expect(editor.text()).toBe('Some notes')
    })

    // The history's own transaction skips transaction filters, so the editor takes the line back in
    // the transaction after it (`takeBackIfLeft`, which a view plugin calls after every update).
    it('Mod+Z on the untouched line undoes the edit before it, and the line is taken back after it (EtherPK)', () => {
        const editor = open('Some notes|')
        editor.type('!')
        startAtEnd(editor, 'line')
        editor.key('Mod-z')
        expect(editor.text()).toBe('Some notes\n\n')
        takeBackIfLeft(editor)
        expect(editor.fixture()).toBe('Some notes|')
    })

    // With the caret in the document, the new line buttons start their line after the caret's block
    // rather than at the end (ADR 0168): the text button after the caret's whole tree, so no nested
    // line is orphaned, the bullet button as a sibling of the caret's bullet. A blank line separates
    // a new text line from what follows it.
    const afterCaret: { rule: string; precedent: Rule['precedent']; kind: EndKind; before: string; after: string }[] = [
        { rule: 'the text button splits the list after the caret\'s tree, with a blank line each side', precedent: 'EtherPK', kind: 'line', before: '- Gar|den\n  - water\n- Kitchen', after: '- Garden\n  - water\n\n|\n\n- Kitchen' },
        { rule: 'from a nested bullet, after its whole tree, as Mod+Enter leaves one', precedent: 'EtherPK', kind: 'line', before: '- Garden\n  - wa|ter\n  - weed\n- Kitchen', after: '- Garden\n  - water\n  - weed\n\n|\n\n- Kitchen' },
        { rule: 'in the last tree, after it with nothing below', precedent: 'EtherPK', kind: 'line', before: '- Gar|den\n  - water', after: '- Garden\n  - water\n\n|' },
        { rule: 'after a paragraph, keeping the blank line already below it', precedent: 'EtherPK', kind: 'line', before: 'Line o|ne\nLine two\n\nMore', after: 'Line one\nLine two\n\n|\n\nMore' },
        { rule: 'after a heading line', precedent: 'EtherPK', kind: 'line', before: '# Gar|den\nSome notes', after: '# Garden\n\n|\n\nSome notes' },
        { rule: 'after a code block the caret is in', precedent: 'EtherPK', kind: 'line', before: '```\nco|de\n```\nAfter', after: '```\ncode\n```\n\n|\n\nAfter' },
        { rule: 'from a blank line, after the text above it', precedent: 'EtherPK', kind: 'line', before: 'Some notes\n|\nMore', after: 'Some notes\n\n|\n\nMore' },
        { rule: 'the bullet button adds a sibling after the caret\'s bullet and the bullets under it', precedent: 'Logseq', kind: 'bullet', before: '- Garden\n  - wa|ter\n    - fill the can\n  - weed', after: '- Garden\n  - water\n    - fill the can\n  - |\n  - weed' },
        { rule: 'a top-level bullet after a top-level one', precedent: 'Logseq', kind: 'bullet', before: '- Gar|den\n- Kitchen', after: '- Garden\n- |\n- Kitchen' },
        { rule: 'a plain bullet after a task', precedent: 'EtherPK', kind: 'bullet', before: '- [ ] Wa|ter\n- Weed', after: '- [ ] Water\n- |\n- Weed' },
        { rule: 'after a paragraph, a top-level bullet between blank lines', precedent: 'EtherPK', kind: 'bullet', before: 'Some no|tes\n\nMore', after: 'Some notes\n\n- |\n\nMore' },
        { rule: 'after a paragraph followed by a list, a bullet that joins it', precedent: 'EtherPK', kind: 'bullet', before: 'Some no|tes\n- Garden', after: 'Some notes\n\n- |\n- Garden' },
        { rule: 'with the caret in the frontmatter, at the end as with no caret', precedent: 'EtherPK', kind: 'line', before: '---\ntitle: Gar|den\n---\nSome notes', after: '---\ntitle: Garden\n---\nSome notes\n\n|' },        { rule: 'a bullet-shaped line in a code block is code: the line goes after the block', precedent: 'EtherPK', kind: 'bullet', before: '```\n- it|em\n```\nAfter', after: '```\n- item\n```\n\n- |\n\nAfter' },
        { rule: 'and the text button too, from a blank code line under it', precedent: 'EtherPK', kind: 'line', before: '```\n- item\n|\n```\nAfter', after: '```\n- item\n\n```\n\n|\n\nAfter' },
        { rule: 'in a code block inside a bullet, the bullet button adds a sibling of that bullet', precedent: 'EtherPK', kind: 'bullet', before: '- Garden\n  ```\n  - co|de\n  ```\n- Kitchen', after: '- Garden\n  ```\n  - code\n  ```\n- |\n- Kitchen' },
        { rule: 'indented bullets after a paragraph stay with it: the line goes after them', precedent: 'EtherPK', kind: 'line', before: '- Garden\npro|se\n  - water', after: '- Garden\nprose\n  - water\n\n|' },
        { rule: 'and after an indented tree\'s following siblings, which a blank line would orphan', precedent: 'EtherPK', kind: 'line', before: '- a\n  - b\nprose\n  - c|\n  - d\n- e', after: '- a\n  - b\nprose\n  - c\n  - d\n\n|\n\n- e' },
        { rule: 'the bullet button after a paragraph goes after the indented bullets that follow it', precedent: 'EtherPK', kind: 'bullet', before: '- Garden\npro|se\n  - water', after: '- Garden\nprose\n  - water\n\n- |' },
    ]
    for (const row of afterCaret) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = open(row.before)
            startAfterCaret(editor, row.kind)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('a line started after the caret is taken back out, with the lines it added, when the caret leaves it untouched (EtherPK)', () => {
        const editor = open('- Gar|den\n- Kitchen')
        startAfterCaret(editor, 'line')
        select(editor, 0)
        expect(editor.fixture()).toBe('- |Garden\n- Kitchen')
    })

    it('a second press on the line a press at the end started stays at the end, at the same depth (EtherPK)', () => {
        const editor = open('- Garden\n  - wat|er')
        startAtEnd(editor, 'bullet')
        startAfterCaret(editor, 'bullet')
        expect(editor.fixture()).toBe('- Garden\n  - water\n- |')
    })

    it('with the caret in the frontmatter, a bullet a panel holds at the end is not reused (EtherPK)', () => {
        const editor = open('---\ntitle: Gar|den\n---\n- Kitchen\n- ')
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: editor.state.doc.line(5).from, mode: 'line' }) }))
        startAfterCaret(editor, 'bullet')
        expect(editor.fixture()).toBe('---\ntitle: Garden\n---\n- Kitchen\n- \n- |')
    })

    it('pressing again after the caret starts afresh rather than stacking lines (EtherPK)', () => {
        const editor = open('Some no|tes\n\nMore')
        startAfterCaret(editor, 'line')
        startAfterCaret(editor, 'bullet')
        expect(editor.fixture()).toBe('Some notes\n\n- |\n\nMore')
    })

    it('leaves a line the caret is still on alone when asked after an update (EtherPK)', () => {
        const editor = open('Some no|tes')
        startAtEnd(editor, 'line')
        takeBackIfLeft(editor)
        expect(editor.fixture()).toBe('Some notes\n\n|')
    })

    it('pressing again, or the other button, starts afresh rather than adding to the untouched line (EtherPK)', () => {
        const editor = open('Some no|tes')
        startAtEnd(editor, 'line')
        startAtEnd(editor, 'line')
        expect(editor.fixture()).toBe('Some notes\n\n|')
        startAtEnd(editor, 'bullet')
        expect(editor.fixture()).toBe('Some notes\n\n- |')
        select(editor, 0)
        expect(editor.fixture()).toBe('|Some notes')
    })

    it('a bullet an inline panel opens on is kept, as an Agent Chat opened there holds it (EtherPK)', () => {
        const editor = open('- Gar|den')
        startAtEnd(editor, 'bullet')
        editor.dispatch(editor.state.update({ effects: addInlinePanel.of({ id: 1, lineStart: editor.state.doc.line(2).from, mode: 'line' }) }))
        expect(editor.fixture()).toBe('- Garden|\n- ')
        select(editor, 0)
        editor.dispatch(editor.state.update({ effects: removeInlinePanel.of(1) }))
        select(editor, 4)
        expect(editor.fixture()).toBe('- Ga|rden\n- ')
    })

    it('the press and the take-back are placements, which a Draft takes in without being created (EtherPK)', () => {
        const editor = open('Some no|tes')
        const edits: boolean[] = []
        const dispatch = editor.dispatch
        editor.dispatch = (tr) => {
            if (tr.docChanged) edits.push(isEdit(tr))
            dispatch(tr)
        }
        startAtEnd(editor, 'line')
        // A caret the app places, with no user event of its own: the take-back adds none either.
        editor.dispatch(editor.state.update({ selection: { anchor: 0 } }))
        expect(editor.text()).toBe('Some notes')
        expect(edits).toEqual([false, false])
    })
})

// A paste at the end of a delimiter line (a fence's opener or closer, or a frontmatter `---`) starts on
// the line Enter there would open (Editor Content Rules → Pasting into a block). Joined onto the
// delimiter, the first pasted line was an info string: a closer with one is no longer a closer, and
// the block ran on into the text below. After a closer or a frontmatter `---` that holds for a single
// line too, since they take no text; after a fence's opener a single line is typed text, as everywhere
// else in the paste rules, so a language pasted there is still its info string.
describe('a paste at the end of a delimiter line starts on the line Enter would open', () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; text: string; plain?: boolean; after: string }[] = [
        { rule: 'after a bullet’s closer, the lines are blocks from a new sibling', precedent: 'EtherPK', before: '- a\n  ```\n  x\n  ```|\n- c', text: 'one\ntwo', after: '- a\n  ```\n  x\n  ```\n- one\n- two|\n- c' },
        { rule: '…after a form-1 closer too', precedent: 'EtherPK', before: '- ```\n  x\n  ```|\n- c', text: 'one\ntwo', after: '- ```\n  x\n  ```\n- one\n- two|\n- c' },
        { rule: '…at the closing bullet’s depth', precedent: 'EtherPK', before: '- a\n  - ```\n    x\n    ```|', text: 'one\ntwo', after: '- a\n  - ```\n    x\n    ```\n  - one\n  - two|' },
        { rule: 'pasted bullets keep their own nesting', precedent: 'EtherPK', before: '- ```\n  x\n  ```|', text: '- one\n  - two', after: '- ```\n  x\n  ```\n- one\n  - two|' },
        { rule: 'a Plain Paste keeps its lines in the new block', precedent: 'EtherPK', before: '- ```\n  x\n  ```|', text: 'one\ntwo', plain: true, after: '- ```\n  x\n  ```\n- one\n  two|' },
        { rule: 'after a prose closer, the lines are prose', precedent: 'EtherPK', before: '```\nx\n```|\nafter', text: 'one\ntwo', after: '```\nx\n```\none\ntwo|\nafter' },
        { rule: '…a copied tree starting at the top level', precedent: 'EtherPK', before: '```\nx\n```|', text: '    - one\n      - two', after: '```\nx\n```\n- one\n  - two|' },
        { rule: 'spaces after the closer are dropped with it', precedent: 'EtherPK', before: '```\nx\n``` |', text: 'one\ntwo', after: '```\nx\n```\none\ntwo|' },
        { rule: 'after an opener, the lines are the first code lines, at the fence column', precedent: 'EtherPK', before: '- ```py|\n  x\n  ```', text: 'one\ntwo', after: '- ```py\n  one\n  two|\n  x\n  ```' },
        { rule: '…after a form-2 opener too', precedent: 'EtherPK', before: '- a\n  ```py|\n  x\n  ```', text: 'one\ntwo', after: '- a\n  ```py\n  one\n  two|\n  x\n  ```' },
        { rule: '…and a prose opener, the code keeping its spaces', precedent: 'EtherPK', before: '```|\nx\n```', text: 'one  \n  two', after: '```\none  \n  two|\nx\n```' },
        { rule: 'a single line after an opener is its info string, as typed', precedent: 'CommonMark', before: '- ```py|\n  x\n  ```', text: 'thon', after: '- ```python|\n  x\n  ```' },
        { rule: 'a single line after a closer starts on the next line too: a closer cannot take text', precedent: 'EtherPK', before: '- Garden\n  - ```\n    x\n    ```|\n  - Kitchen', text: 'water the beans', after: '- Garden\n  - ```\n    x\n    ```\n  - water the beans|\n  - Kitchen' },
        { rule: '…a single bullet line too', precedent: 'EtherPK', before: '- ```\n  x\n  ```|', text: '- [ ] weed', after: '- ```\n  x\n  ```\n- [ ] weed|' },
        { rule: '…after a prose closer', precedent: 'EtherPK', before: '```\nx\n```|\nafter', text: 'beans', after: '```\nx\n```\nbeans|\nafter' },
        { rule: '…and after the frontmatter’s closer', precedent: 'EtherPK', before: '---\ntitle: T\n---|\n- a', text: 'beans', after: '---\ntitle: T\n---\nbeans|\n- a' },
        { rule: '…and its opener, which takes no info string', precedent: 'EtherPK', before: '---|\ntitle: T\n---', text: 'tags: x', after: '---\ntags: x|\ntitle: T\n---' },
        { rule: 'after the frontmatter’s closer, the lines are body text', precedent: 'EtherPK', before: '---\ntitle: T\n---|\n- a', text: 'one\ntwo', after: '---\ntitle: T\n---\none\ntwo|\n- a' },
        { rule: 'after the frontmatter’s opener, the lines are YAML', precedent: 'EtherPK', before: '---|\ntitle: T\n---', text: 'tags: x\nkind: y', after: '---\ntags: x\nkind: y|\ntitle: T\n---' },
        { rule: 'a fence line inside another block’s code is code: the paste is clamped there', precedent: 'CommonMark', before: '````\n```|\nx\n````', text: 'one\ntwo', after: '````\n```one\ntwo|\nx\n````' },
        { rule: 'after the closer of a block with children, the lines are its first children, as Enter at the end of a body makes one', precedent: 'Logseq', before: '- a\n  ```\n  x\n  ```|\n  - kid', text: 'one\ntwo', after: '- a\n  ```\n  x\n  ```\n  - one\n  - two|\n  - kid' },
        { rule: 'text that starts with a line break takes that break as the Enter', precedent: 'EtherPK', before: '- ```\n  x\n  ```|', text: '\none', after: '- ```\n  x\n  ```\n- one|' },
        { rule: '…after a prose closer too', precedent: 'EtherPK', before: '```\nx\n```|', text: '\none\ntwo', after: '```\nx\n```\none\ntwo|' },
        { rule: '…and after an opener', precedent: 'EtherPK', before: '```|\nx\n```', text: '\none', after: '```\none|\nx\n```' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before)
            editor.paste(row.text, row.plain ? PLAIN_PASTE_USER_EVENT : 'input.paste')
            expect(editor.fixture()).toBe(row.after)
        })
    }
})

// A line copied with nothing selected pastes as a whole line above the caret's line, the caret staying
// where it was (VS Code; CodeMirror's line-wise copy and paste). Inserted as typed text at the start
// of a bullet's line, its marker landed after the copied text (`c- b`). In an outline the copied line
// is a block above the caret's block, at its depth, as a pasted line is a block; in code it is code.
describe('a line copied with nothing selected pastes as a whole line above the caret’s line', () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; line: string; after: string }[] = [
        { rule: 'a copied bullet lands above the caret’s block', precedent: 'VS Code', before: '- a\n- b|', line: '- c', after: '- a\n- c\n- b|' },
        { rule: '…at the depth of the caret’s block', precedent: 'EtherPK', before: '- a\n  - b|', line: '- c', after: '- a\n  - c\n  - b|' },
        { rule: '…whatever depth it was copied at', precedent: 'EtherPK', before: '- a\n- b|', line: '    - c', after: '- a\n- c\n- b|' },
        { rule: 'from a continuation line it lands above the block, never inside it', precedent: 'EtherPK', before: '- a\n  soft|\n- b', line: '- c', after: '- c\n- a\n  soft|\n- b' },
        { rule: 'a copied task keeps its own checkbox', precedent: 'EtherPK', before: '- [ ] a\n- b|', line: '- [x] c', after: '- [ ] a\n- [x] c\n- b|' },
        { rule: 'a copied prose line becomes a block, as a pasted line does', precedent: 'EtherPK', before: '- a\n- b|', line: 'prose', after: '- a\n- prose\n- b|' },
        { rule: 'its trailing spaces are dropped', precedent: 'EtherPK', before: '- a\n- b|', line: '- c  ', after: '- a\n- c\n- b|' },
        { rule: 'on a form-1 opener it lands above the bullet', precedent: 'EtherPK', before: '- ```py|\n  x\n  ```', line: '- c', after: '- c\n- ```py|\n  x\n  ```' },
        { rule: 'in code it is a code line, as copied', precedent: 'VS Code', before: '- ```\n  x|\n  ```', line: '  y  ', after: '- ```\n  y  \n  x|\n  ```' },
        { rule: '…moved right to the fence column if it is short of it', precedent: 'EtherPK', before: '- ```\n  x|\n  ```', line: '- c', after: '- ```\n  - c\n  x|\n  ```' },
        { rule: 'on the closer it is the last code line', precedent: 'VS Code', before: '- ```\n  x\n  ```|', line: 'y', after: '- ```\n  x\n  y\n  ```|' },
        { rule: 'in prose, a copied tree starts at the top level', precedent: 'EtherPK', before: 'p\nq|', line: '    - c', after: 'p\n- c\nq|' },
        { rule: 'in the frontmatter it is YAML, as copied', precedent: 'VS Code', before: '---\ntitle: T|\n---', line: 'tags: x', after: '---\ntags: x\ntitle: T|\n---' },
        { rule: 'on the frontmatter’s opening line it is the first YAML line, so the frontmatter still opens', precedent: 'EtherPK', before: '---|\ntitle: T\n---\n- a', line: 'tags: x', after: '---|\ntags: x\ntitle: T\n---\n- a' },
        { rule: 'a tab in a copied code line is the code’s own: the spaces go before it', precedent: 'EtherPK', before: '- ```\n  x|\n  ```', line: '\tz', after: '- ```\n  \tz\n  x|\n  ```' },
        { rule: 'a copied empty line is an empty block: a bare empty line there would cut the group', precedent: 'EtherPK', before: '- a\n  - b|', line: '', after: '- a\n  - \n  - b|' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before)
            editor.pasteLine(row.line)
            expect(editor.fixture()).toBe(row.after)
        })
    }
})

// Text pasted on a line of its own becomes the fence an extension claims it for: the first Hook, a
// fence registration's `fromPaste` (Editor Content Rules → Pasting into a block). A garden link is
// claimed as its one line, trimmed, and copied beds as one line each, kept as written. A Plain Paste
// never reaches this route, so the text stays text (Logseq): the route order is asserted in
// editor-extensions.test.ts and pressed for real in tests-client/plain-paste.test.ts.
// A heading nests what follows by its level, not by indentation, so pasted bullets indented under a
// pasted heading, with no bullet above them, start their own group at the heading's indent, as the
// editor writes bullets under a heading (ADR 0067; the Formatting Scan's indentation fix does the same).
describe('pasted bullets under a pasted heading start at the heading’s indent', () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; text: string; after: string }[] = [
        { rule: 'on an empty line, with a fenced block that moves with its bullet', precedent: 'EtherPK', before: '|', text: '## Shed\n  - tools\n    ```\n    x\n    ```\n  - paint', after: '## Shed\n- tools\n  ```\n  x\n  ```\n- paint|' },
        { rule: '…after prose', precedent: 'EtherPK', before: 'intro\n|', text: '## Shed\n  - tools\n  - paint', after: 'intro\n## Shed\n- tools\n- paint|' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before)
            editor.paste(row.text, 'input.paste')
            expect(editor.fixture()).toBe(row.after)
        })
    }
})

describe('pasting text an extension claims', () => {
    const link = 'https://garden.example/plot'
    const beds = 'garden-beds: north, south'
    const fence: InteractiveFence = {
        height: () => 100,
        mount: () => ({ update: () => {}, destroy: () => {} }),
        fromPaste: (text) => {
            if (text.trim().startsWith('https://garden.example/')) return [text.trim()]
            if (!text.startsWith('garden-beds:')) return null
            return text
                .replace(/^garden-beds: ?/, '')
                .split(/\r?\n|, /)
                .filter((line) => line !== '')
        },
    }
    beforeEach(() => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'garden', fence)
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    const rows: { rule: string; precedent: Rule['precedent']; before: string; text: string; after: string }[] = [
        { rule: 'alone on an empty line, a link becomes the fence holding it, the caret on a new line under it, which stays as an empty line', precedent: 'EtherPK', before: 'Intro\n|\nAfter', text: link, after: `Intro\n\`\`\`garden\n${link}\n\`\`\`\n|\nAfter` },
        { rule: 'text the extension reads as several lines becomes a fence of those lines', precedent: 'EtherPK', before: 'Intro\n|\nAfter', text: beds, after: 'Intro\n```garden\nnorth\nsouth\n```\n|\nAfter' },
        { rule: 'on an empty bullet, the fence opens beside its dot, the caret staying in the bullet under it', precedent: 'Logseq', before: '- Intro\n- |\n- After', text: link, after: `- Intro\n- \`\`\`garden\n  ${link}\n  \`\`\`\n  |\n- After` },
        { rule: 'on its parent’s last child, the caret stays in that child, never on the parent’s next sibling or a block in it', precedent: 'EtherPK', before: '- Talk\n  - |\n- Trip\n  - ```map\n    ```', text: link, after: `- Talk\n  - \`\`\`garden\n    ${link}\n    \`\`\`\n    |\n- Trip\n  - \`\`\`map\n    \`\`\`` },
        { rule: 'inside text, it stays as pasted', precedent: 'Logseq', before: 'Intro\nSee |\nAfter', text: link, after: `Intro\nSee ${link}|\nAfter` },
        { rule: 'text no extension claims stays as pasted', precedent: 'EtherPK', before: 'Intro\n|\nAfter', text: 'https://example.com/garden', after: 'Intro\nhttps://example.com/garden|\nAfter' },
        { rule: 'on the last line, a link copied with its line break becomes the fence, the caret on a new line under it', precedent: 'EtherPK', before: 'Intro\n|', text: `${link}\n`, after: `Intro\n\`\`\`garden\n${link}\n\`\`\`\n|` },
        { rule: 'with a block below, the caret waits on a new line between the two, on neither block', precedent: 'EtherPK', before: 'Intro\n|\n```js\nx\n```', text: 'garden-beds: north\nsouth', after: 'Intro\n```garden\nnorth\nsouth\n```\n|\n```js\nx\n```' },
        { rule: 'on the last bullet, text of several lines becomes the fence beside its dot, the caret in the bullet under it', precedent: 'EtherPK', before: '- Intro\n- |', text: 'garden-beds: north\nsouth', after: '- Intro\n- ```garden\n  north\n  south\n  ```\n  |' },
        { rule: 'the lines below the caret stay as they were', precedent: 'EtherPK', before: '- |\n  - child\n  closing words\n- After', text: 'garden-beds: north\nsouth', after: '- ```garden\n  north\n  south\n  ```\n  |\n  - child\n  closing words\n- After' },
        { rule: 'on an empty bullet with text of its own under it, the caret goes to that text, with no line added', precedent: 'EtherPK', before: '- |\n  notes\n- After', text: link, after: `- \`\`\`garden\n  ${link}\n  \`\`\`\n  |notes\n- After` },
        { rule: 'on a blank soft line between a bullet’s paragraphs, the caret goes to the paragraph after, with no line added', precedent: 'EtherPK', before: '- Garden\n  |\n  notes\n- After', text: link, after: `- Garden\n  \`\`\`garden\n  ${link}\n  \`\`\`\n  |notes\n- After` },
        { rule: 'on an empty bullet with a block of its own under it, the caret gets a line between the two, never the block’s text', precedent: 'EtherPK', before: '- |\n  ```js\n  x\n  ```\n- After', text: link, after: `- \`\`\`garden\n  ${link}\n  \`\`\`\n  |\n  \`\`\`js\n  x\n  \`\`\`\n- After` },
        { rule: 'on a soft line of a bullet, the fence stays in the bullet at the line’s indentation, and so does the caret', precedent: 'EtherPK', before: '- Garden\n  |\n- After', text: link, after: `- Garden\n  \`\`\`garden\n  ${link}\n  \`\`\`\n  |\n- After` },
        { rule: 'the lines the extension gave are kept as it gave them, never reshaped as a paste is', precedent: 'EtherPK', before: 'Intro\n|\nAfter', text: 'garden-beds:\n  - north\n  - south', after: 'Intro\n```garden\n  - north\n  - south\n```\n|\nAfter' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before)
            if (!pasteAsFence(editor, row.text)) editor.paste(row.text)
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('Mod+Z straight after gives back the text that was pasted, caret and all, as an autoformat is undone (EtherPK)', () => {
        const editor = editorFixture('Intro\n|\nAfter')
        pasteAsFence(editor, beds)
        editor.key('Mod-z')
        expect(editor.fixture()).toBe(`Intro\n${beds}|\nAfter`)
        // Windows line breaks are one line break each in the editor.
        const crlf = editorFixture('Intro\n|\nAfter')
        pasteAsFence(crlf, 'garden-beds: north\r\nsouth')
        expect(crlf.text()).toBe('Intro\n```garden\nnorth\nsouth\n```\n\nAfter')
        crlf.key('Mod-z')
        expect(crlf.fixture()).toBe('Intro\ngarden-beds: north\nsouth|\nAfter')
    })

    it('typing straight after the fence goes in is its own undo step, so Mod+Z takes the typing and leaves the fence (EtherPK)', () => {
        const editor = editorFixture('- Intro\n- |\n- After')
        pasteAsFence(editor, link)
        editor.type('n')
        editor.key('Mod-z')
        expect(editor.fixture()).toBe(`- Intro\n- \`\`\`garden\n  ${link}\n  \`\`\`\n  |\n- After`)
    })

    it('Backspace on the line under a fence drawn as a widget removes the line, the caret at the end of the fence, which shows its text (Logseq: Backspace in an empty block goes to the end of the block above)', () => {
        const editor = editorFixture(`- Garden\n- \`\`\`garden\n  ${link}\n  \`\`\`\n  |\n- After`)
        editor.key('Backspace')
        expect(editor.fixture()).toBe(`- Garden\n- \`\`\`garden\n  ${link}\n  \`\`\`|\n- After`)
    })

    it('Backspace on the line under an Extension Fence removes the line, the caret resting above the fence, where it can be (EtherPK)', () => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'garden.beds', fence)
        setActiveContributionRegistry(registry)
        const editor = editorFixture('- Garden\n- ```garden.beds\n  north\n  ```\n  |\n- After', { extensions: [interactiveFenceAugmentation()] })
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- Garden|\n- ```garden.beds\n  north\n  ```\n- After')
    })

    it('the line the caret waited on under a fence in a bullet goes once the caret leaves it untyped, as Tidy on leave takes any empty soft line (EtherPK)', () => {
        const editor = editorFixture('- Talk\n  - |\n- Trip')
        pasteAsFence(editor, link)
        expect(editor.fixture()).toBe(`- Talk\n  - \`\`\`garden\n    ${link}\n    \`\`\`\n    |\n- Trip`)
        editor.select(editor.text().indexOf('Trip'))
        expect(editor.fixture()).toBe(`- Talk\n  - \`\`\`garden\n    ${link}\n    \`\`\`\n- |Trip`)
    })
})

// Straight after a paste the caret stays where the paste left it (Editor Content Rules → Pasting
// into a block): a move the page reports with no key or touch in between is not the person's. Chrome
// on Android reports one after Paste from its long-press menu (paste-caret-guard.ts).
describe('the caret after a paste stays until the person moves it', () => {
    const rows: { rule: string; precedent: Rule['precedent']; before: string; text: string; move: string; gesture: boolean; after: string }[] = [
        { rule: 'a move the page reports straight after the paste is refused', precedent: 'VS Code', before: '- Trip\n  - ```js\n    x\n    ```\n  - |', text: 'beans', move: '- Trip\n  - ', gesture: false, after: '- Trip\n  - ```js\n    x\n    ```\n  - beans|' },
        { rule: 'after a key or a touch, the page’s move is the person’s', precedent: 'VS Code', before: '- Trip\n  - garden\n  - |', text: 'beans', move: '- Trip\n  - ', gesture: true, after: '- Trip\n  - |garden\n  - beans' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const moment = new PasteMoment()
            const editor = editorFixture(row.before, { extensions: [keepCaretAfterPaste(moment, () => 0)] })
            moment.pasted(0)
            editor.paste(row.text)
            if (row.gesture) moment.gesture()
            editor.select(row.move.length)
            expect(editor.fixture()).toBe(row.after)
        })
    }
})

// Interactive fences (Editor Content Rules → Interactive fences, ADR 0121): a fence is drawn as its
// widget for as long as an extension draws its info word, so switching that extension off shows the
// fence as its text at once, and switching it on draws the widget again, with no edit in between.
describe('an interactive fence follows its widget’s registration (EtherPK)', () => {
    const widget: InteractiveFence = { height: () => 320, mount: () => ({ update: () => {}, destroy: () => {} }) }
    let registry: ReturnType<typeof createContributionRegistry>
    beforeEach(() => {
        registry = createContributionRegistry()
        setActiveContributionRegistry(registry)
    })
    afterEach(() => setActiveContributionRegistry(null))

    const map = '```map\nGarden @ 50.7, -1.0\n```'
    const doc = `Intro\n\n${map}\n\nAfter|`
    /** The transactions the registry sent an editor, to see what each carried. */
    let sent: Transaction[] = []
    /** An editor over `text` that hears the registry as an open editor does. */
    const open = (text = doc) => {
        const editor = editorFixture(text, { extensions: [interactiveFenceAugmentation()] })
        sent = []
        followFenceRegistrations(registry, {
            get state() {
                return editor.state
            },
            dispatch(tr) {
                sent.push(tr)
                editor.dispatch(tr)
            },
        })
        return editor
    }
    /** The editor is told on a microtask, once whatever registered has finished. */
    const told = () => new Promise((resolve) => setTimeout(resolve, 0))
    /** The blocks the editor draws as a widget: each block-replacing decoration, as its lines. */
    const drawn = (editor: ReturnType<typeof open>) => {
        const out: string[] = []
        for (const source of editor.state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(0, editor.state.doc.length, (from, to, value) => {
                if (value.spec.block) out.push(editor.state.sliceDoc(from, to))
            })
        }
        return out
    }

    it('draws a fence as its widget once one is registered for its word', async () => {
        const editor = open()
        expect(drawn(editor)).toEqual([])
        registerInteractiveFence(registry, 'map', widget)
        await told()
        expect(drawn(editor)).toEqual([map])
        expect(editor.fixture()).toBe(doc)
        // No caret move: nothing that follows the caret (a completion menu, the undo grouping) hears one.
        expect(sent.map((tr) => tr.selection)).toEqual([undefined])
    })

    it('shows the fence as its text once its widget is withdrawn', async () => {
        const withdraw = registerInteractiveFence(registry, 'map', widget)
        const editor = open()
        expect(drawn(editor)).toHaveLength(1)
        withdraw()
        await told()
        expect(drawn(editor)).toEqual([])
        expect(editor.fixture()).toBe(doc)
    })

    it('keeps a fence the caret is inside as its text until the caret leaves it', async () => {
        const inside = `Intro\n\n\`\`\`map\nGarden |@ 50.7, -1.0\n\`\`\`\n\nAfter`
        const editor = open(inside)
        registerInteractiveFence(registry, 'map', widget)
        await told()
        expect(drawn(editor)).toEqual([])
        editor.type('X')
        expect(editor.fixture()).toBe(`Intro\n\n\`\`\`map\nGarden X|@ 50.7, -1.0\n\`\`\`\n\nAfter`)
        editor.dispatch(editor.state.update({ selection: { anchor: editor.state.doc.length } }))
        expect(drawn(editor)).toEqual(['```map\nGarden X@ 50.7, -1.0\n```'])
    })

    it('leaves the caret where it was when a widget is registered or withdrawn', async () => {
        const nested = '- Place\n  |```map\n  Garden @ 50.7, -1.0\n  ```\n- After'
        const editor = open(nested)
        const withdraw = registerInteractiveFence(registry, 'map', widget)
        await told()
        withdraw()
        await told()
        expect(editor.fixture()).toBe(nested)
    })

    it('stops hearing the registry once the editor is taken down', async () => {
        const editor = editorFixture(doc, { extensions: [interactiveFenceAugmentation()] })
        const stop = followFenceRegistrations(registry, editor)
        stop()
        registerInteractiveFence(registry, 'map', widget)
        await told()
        // Nothing told it, so it draws nothing until a transaction of its own reads the fences again.
        expect(drawn(editor)).toEqual([])
    })
})

// A [[Template]] lands as a paste does (Editor Content Rules → Inserting a Template, ADR 0144): the
// paste rules place it, so a Template and a pasted outline land alike. `{{cursor}}` puts the caret.
describe('inserting a Template', () => {
    const context = { day: '2026-10-14', now: new Date(2026, 9, 14, 9, 30), title: 'Garden' }
    const rows: { rule: string; precedent: Rule['precedent']; before: string; body: string; after: string }[] = [
        { rule: 'on an empty bullet, the first block takes the bullet', precedent: 'Logseq', before: '- Garden\n- |', body: '- Review\n  - [ ] water the beans', after: '- Garden\n- Review\n  - [ ] water the beans|' },
        { rule: 'on a bullet with text, the Template nests under it, as a pasted outline does', precedent: 'EtherPK', before: '- Garden|', body: '- Review\n  - beans', after: '- Garden\n  - Review\n    - beans|' },
        { rule: 'a Template of one plain line is typed in at the caret', precedent: 'EtherPK', before: '- Met |today', body: 'the Kitchen team ', after: '- Met the Kitchen team |today' },
        { rule: 'on an empty prose line, an outline starts at the margin', precedent: 'EtherPK', before: 'Intro\n|', body: '- Review\n  - beans', after: 'Intro\n- Review\n  - beans|' },
        { rule: 'after prose on the same line, an outline starts on a line of its own', precedent: 'EtherPK', before: 'Intro|', body: '- Review\n  - beans', after: 'Intro\n- Review\n  - beans|' },
        { rule: 'the variables are filled in', precedent: 'Logseq', before: '- |', body: '- [[{{date}}]] in [[{{title}}]]', after: '- [[2026-10-14]] in [[Garden]]|' },
        { rule: 'a day variable links that day’s journal entry', precedent: 'Logseq', before: '- |', body: '- {{date}} after {{yesterday}}', after: '- [[2026-10-14]] after [[2026-10-13]]|' },
        { rule: '{{cursor}} puts the caret where it stood', precedent: 'AS Notes', before: '- |', body: '- Notes: {{cursor}}\n- Tasks', after: '- Notes: |\n- Tasks' },
        { rule: '{{cursor}} on an empty bullet of the Template puts the caret on it', precedent: 'EtherPK', before: '- |', body: '- Notes\n  - {{cursor}}\n- Tasks', after: '- Notes\n  - |\n- Tasks' },
        { rule: '{{cursor}} before a bullet’s marker puts the caret after it', precedent: 'EtherPK', before: '- |', body: '- Notes\n{{cursor}}- Tasks', after: '- Notes\n- |Tasks' },
        { rule: 'a Template that starts with prose lands as the next block, as Enter would put it', precedent: 'EtherPK', before: '- Garden|', body: 'Notes\n- a', after: '- Garden\n- Notes\n  - a|' },
        { rule: 'with the caret inside a line, the rest of the line follows the Template’s last line, as after a paste', precedent: 'EtherPK', before: '- Met |today', body: '- Review\n  - beans', after: '- Met\n  - Review\n    - beans|today' },
        { rule: 'a fence opened on the Template’s bullet stays a fence', precedent: 'EtherPK', before: '- Garden\n- |', body: '- ```js\n  x\n  ```', after: '- Garden\n- ```js\n  x\n  ```|' },
        { rule: 'a fence under the Template’s bullet stays a fence', precedent: 'EtherPK', before: '- Garden\n- |', body: '- Code\n  ```js\n  x\n  ```', after: '- Garden\n- Code\n  ```js\n  x\n  ```|' },
        { rule: '{{cursor}} inside a fence puts the caret on its code line', precedent: 'EtherPK', before: '- Garden\n- |', body: '- ```js\n  {{cursor}}\n  ```', after: '- Garden\n- ```js\n  |\n  ```' },
        { rule: '{{cursor}} on a fence’s opening line leaves the fence whole and the caret at the end', precedent: 'EtherPK', before: '- Garden\n- |', body: '{{cursor}}- ```js\n  x\n  ```', after: '- Garden\n- ```js\n  x\n  ```|' },
        { rule: '{{cursor}} on a fence’s closing line leaves the fence whole', precedent: 'EtherPK', before: '- Garden\n- |', body: '- ```js\n  x\n  ```{{cursor}}', after: '- Garden\n- ```js\n  x\n  ```|' },
        { rule: 'in an outline, {{cursor}} alone on a line puts the caret at the end of the line above, as a blank line is dropped', precedent: 'EtherPK', before: '- |', body: '- Notes\n{{cursor}}\n- Later', after: '- Notes|\n- Later' },
        { rule: '{{cursor}} on a line of its own in prose leaves an empty line to type on', precedent: 'EtherPK', before: '|', body: '# Notes\n{{cursor}}\n# Later', after: '# Notes\n|\n# Later' },
        { rule: 'Windows line endings are read as line breaks', precedent: 'EtherPK', before: '- Garden\n- |', body: '- a\r\n  - {{cursor}}\r\n- c', after: '- Garden\n- a\n  - |\n- c' },
        { rule: 'a private-use character the Template holds is kept, and the caret still goes to {{cursor}}', precedent: 'EtherPK', before: '- |', body: '- \uE000 icon {{cursor}}', after: '- \uE000 icon |' },
        { rule: 'after a bullet’s closing fence, the Template starts on the next block, as a paste does', precedent: 'EtherPK', before: '- a\n  ```\n  x\n  ```|\n- c', body: '- Notes:  \n- Tasks', after: '- a\n  ```\n  x\n  ```\n- Notes:  \n- Tasks|\n- c' },
        { rule: 'after an opening fence, the Template is the first code', precedent: 'EtherPK', before: '- ```py|\n  x\n  ```', body: 'one\ntwo', after: '- ```py\n  one\n  two|\n  x\n  ```' },
        { rule: 'after a prose closing fence, the Template is prose on the next line', precedent: 'EtherPK', before: '```\nx\n```|', body: 'one\ntwo', after: '```\nx\n```\none\ntwo|' },
        { rule: 'a Template that ends on an empty bullet keeps it, with the caret on it', precedent: 'Logseq', before: '- |', body: '- Garden\n  - ', after: '- Garden\n  - |' },
        { rule: 'over selected blocks, the Template replaces them', precedent: 'EtherPK', before: '«- Old\n  - child»\n- Next', body: '- Review\n  - beans', after: '- Review\n  - beans|\n- Next' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before)
            insertTemplate(editor, renderTemplate(row.body, context))
            expect(editor.fixture()).toBe(row.after)
        })
    }

    it('typing straight after a Template is an undo step of its own, and Mod+Y puts the Template back (EtherPK)', () => {
        const editor = editorFixture('- Garden\n- |')
        insertTemplate(editor, renderTemplate('- Notes: {{cursor}}\n- Tasks', context))
        editor.type('x')
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- Garden\n- Notes: |\n- Tasks')
        editor.key('Mod-z')
        expect(editor.text()).toBe('- Garden\n- ')
        editor.key('Mod-y')
        expect(editor.text()).toBe('- Garden\n- Notes: \n- Tasks')
    })

    it('Mod+Z straight after takes the whole Template out in one step (EtherPK)', () => {
        const editor = editorFixture('- Garden\n- |')
        insertTemplate(editor, renderTemplate('- Notes: {{cursor}}\n  - beans\n- Tasks', context))
        editor.key('Mod-z')
        expect(editor.fixture()).toBe('- Garden\n- |')
    })
})

describe('a bookmark follows its line (ADR 0160)', () => {
    /** The marked line's text after `key`, from a fixture whose 1-based line 2 is bookmarked. */
    function markedAfter(fixture: string, key: string): string[] {
        const editor = editorFixture(fixture, { extensions: [bookmarkMarks()] })
        const lines = editor.text().split('\n')
        const bookmark = { id: 'b', concept: 'Garden', createdAt: 1, ...captureAnchor(lines, 1)! }
        editor.dispatch(editor.state.update({ effects: syncBookmarkMarks.of([bookmark]) }))
        editor.key(key)
        return bookmarkedLines(editor.state).map(({ line }) => editor.state.doc.line(line).text)
    }
    const rows: Array<Omit<Rule, 'after'> & { marked: string[] }> = [
        { rule: 'Enter above it moves it down with its line', precedent: 'VS Code', before: '- water the beans|\n- dig the bed', key: 'Enter', marked: ['- dig the bed'] },
        { rule: 'Enter at the start of its words takes it down with them', precedent: 'VS Code', before: '- water the beans\n- |dig the bed', key: 'Enter', marked: ['- dig the bed'] },
        { rule: 'Tab on it keeps it on its line', precedent: 'VS Code', before: '- water the beans\n- dig the bed|', key: 'Tab', marked: ['  - dig the bed'] },
        { rule: 'Alt+Up carries it with its block', precedent: 'VS Code', before: '- water the beans\n- dig the bed|', key: 'Alt-ArrowUp', marked: ['- dig the bed'] },
        { rule: 'Alt+Down on the prose line above carries it with its own line', precedent: 'VS Code', before: 'water the beans|\ndig the bed\nfeed the hens', key: 'Alt-ArrowDown', marked: ['dig the bed'] },
        { rule: 'Backspace joining its line upward carries it to the joined line', precedent: 'EtherPK', before: 'water the beans\n|dig the bed', key: 'Backspace', marked: ['water the beansdig the bed'] },
        { rule: 'deleting the whole line, line break included, removes it', precedent: 'EtherPK', before: '- water the beans\n«- dig the bed\n»- feed the hens', key: 'Backspace', marked: [] },
        { rule: 'typing over its words keeps it', precedent: 'VS Code', before: '- water the beans\n- «dig the bed»', key: 'Backspace', marked: ['- '] },
    ]
    for (const row of rows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            expect(markedAfter(row.before, row.key)).toEqual(row.marked)
        })
    }
    // Two keys: the line's words cleared, then the empty line itself joined away, up or down.
    for (const key of ['Backspace', 'Delete']) {
        it(`Backspace then ${key}: a line whose words were cleared goes when it is joined away (EtherPK)`, () => {
            expect(markedAfter('water the beans\n«dig the bed»\nfeed the hens', 'Backspace')).toEqual([''])
            const editor = editorFixture('water the beans\n«dig the bed»\nfeed the hens', { extensions: [bookmarkMarks()] })
            const bookmark = { id: 'b', concept: 'Garden', createdAt: 1, ...captureAnchor(editor.text().split('\n'), 1)! }
            editor.dispatch(editor.state.update({ effects: syncBookmarkMarks.of([bookmark]) }))
            editor.key('Backspace')
            editor.key(key)
            expect(bookmarkedLines(editor.state)).toEqual([])
        })
    }
})

// An editor drawn before its document's text has been read shows an empty buffer, which is not the
// document: on a folder graph the text replaces whatever is in the buffer when it lands, so a word
// typed meanwhile showed and then went (found 2026-12-08). Until the text is there the editor takes
// none of the person's edits, says nothing about the keys, and takes the text itself; then it is an
// editor like any other, its widgets writable again (`text-arriving.ts`). Most rows run over a
// buffer with lines in it, where each key would change something were the editor not waiting.
describe('an editor whose text is still arriving (EtherPK)', () => {
    // After everything else, as the live stack registers it after `shown-range`: filters run last-registered first.
    const waiting = (before: string, extensions: Extension[] = []) => editorFixture(before, { extensions: [...extensions, textArriving(true)] })
    const KITCHEN = '- the bread bin\n- the top drawer'
    /** The text landing as the store delivers it to the editor. */
    const land = (editor: HeadlessEditor) => editor.dispatch(editor.state.update({ changes: { from: 0, insert: KITCHEN }, annotations: EXTERNAL.of(true) }))
    /** The wait ends, as the View ends it when the store says the text is there. */
    const arrive = (editor: HeadlessEditor) => editor.dispatch(editor.state.update(endTextWait()))
    /** A bullet and a child: Enter, Backspace, Delete, Tab, Shift+Tab and the line moves all change it. */
    const OUTLINE = '- one\n  - a\n  - tw|o\n- three'

    it('typing writes nothing (EtherPK)', () => {
        const editor = waiting(OUTLINE)
        editor.type('carrot')
        expect(editor.fixture()).toBe(OUTLINE)
    })
    for (const key of ['Enter', 'Backspace', 'Delete', 'Tab', 'Shift-Tab', 'Alt-ArrowUp', 'Alt-ArrowDown']) {
        it(`${key} writes nothing (EtherPK)`, () => {
            const editor = waiting(OUTLINE)
            editor.key(key)
            expect(editor.fixture()).toBe(OUTLINE)
        })
    }
    it('Tab on an empty buffer starts no bullet (EtherPK)', () => {
        const editor = waiting('|')
        editor.key('Tab')
        expect(editor.fixture()).toBe('|')
    })
    it('a paste writes nothing (EtherPK)', () => {
        const editor = waiting(OUTLINE)
        editor.paste('- carrot')
        expect(editor.fixture()).toBe(OUTLINE)
    })
    it('Mod+Z takes nothing back while it waits (EtherPK)', () => {
        // A collaborator's change is in the history of an editor bound to a shared text.
        const editor = waiting(OUTLINE, [collaborative.of(true)])
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '- zero\n' } }))
        editor.key('Mod-z')
        expect(editor.text()).toBe('- zero\n- one\n  - a\n  - two\n- three')
    })
    it('in an editor bound to a shared text, the person’s typing is dropped and a change with no user event, the text or a collaborator’s, passes (EtherPK)', () => {
        const editor = waiting('|', [collaborative.of(true)])
        editor.type('carrot')
        expect(editor.text()).toBe('')
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: KITCHEN } }))
        expect(editor.text()).toBe(KITCHEN)
    })
    it('the text arriving is taken, and the keys write once it has (EtherPK)', () => {
        const editor = waiting('|')
        land(editor)
        expect(editor.text()).toBe(KITCHEN)
        arrive(editor)
        editor.select(editor.state.doc.line(1).to)
        editor.type(' and the jar')
        expect(editor.text()).toBe('- the bread bin and the jar\n- the top drawer')
    })
    it('waits only while its document shows nothing and the store is still loading it, unless a shared text would merge what is typed, as in a synced tab (EtherPK)', () => {
        expect(editorWaits({ loading: true, empty: true, shared: false, part: false })).toBe(true)
        // A remount over text already there has nothing to wait for.
        expect(editorWaits({ loading: true, empty: false, shared: false, part: false })).toBe(false)
        expect(editorWaits({ loading: true, empty: true, shared: true, part: false })).toBe(false)
        expect(editorWaits({ loading: true, empty: true, shared: true, part: true })).toBe(true)
        expect(editorWaits({ loading: false, empty: true, shared: false, part: true })).toBe(false)
    })
    it('the editor is read-only while it waits, and only then (EtherPK)', () => {
        const editor = waiting('|')
        expect(editor.state.readOnly).toBe(true)
        arrive(editor)
        expect(editor.state.readOnly).toBe(false)
        expect(editorFixture('|', { extensions: [textArriving(false)] }).state.readOnly).toBe(false)
    })
    it('an editor opened read-only stays read-only after the wait, wherever its read-only stands (EtherPK)', () => {
        for (const extensions of [[EditorState.readOnly.of(true), textArriving(true)], [textArriving(true), EditorState.readOnly.of(true)]]) {
            const editor = editorFixture('|', { extensions })
            arrive(editor)
            expect(editor.state.readOnly).toBe(true)
        }
        expect(editorFixture('|', { extensions: [textArriving(false), EditorState.readOnly.of(true)] }).state.readOnly).toBe(true)
    })
    it('an editor showing part of a document refuses nothing while it waits: there is nothing to refuse yet (EtherPK)', () => {
        const editor = waiting('|', [lineAnchor(), shownRange(taskPartRange('description'))])
        const refusals = collectRefusals(editor)
        editor.type('carrot')
        editor.key('Enter')
        expect(editor.fixture()).toBe('|')
        expect(refusals).toEqual([])
    })
    describe('a widget drawn in the wait', () => {
        afterEach(() => setActiveContributionRegistry(null))
        /** Whether each Interactive Fence's widget is drawn writable. */
        const writable = (state: EditorState): boolean[] => {
            const found: boolean[] = []
            for (const source of state.facet(EditorView.decorations)) {
                if (typeof source === 'function') continue
                for (const each = source.iter(); each.value; each.next()) {
                    const widget = (each.value.spec as { widget?: { writable?: boolean } }).widget
                    if (widget && typeof widget.writable === 'boolean') found.push(widget.writable)
                }
            }
            return found
        }
        it('is writable once the text has arrived, as in an editor that never waited (EtherPK)', () => {
            const registry = createContributionRegistry()
            registerInteractiveFence(registry, 'map', { height: () => 320, mount: () => ({ update: () => {}, destroy: () => {} }) })
            setActiveContributionRegistry(registry)
            const editor = waiting('|', [interactiveFenceAugmentation()])
            editor.dispatch(editor.state.update({ changes: { from: 0, insert: 'Intro\n```map\nGarden @ 50.74860, -4.07890\n```' }, annotations: EXTERNAL.of(true) }))
            expect(writable(editor.state)).toEqual([false])
            arrive(editor)
            expect(writable(editor.state)).toEqual([true])
        })
        // An image's resize handle and Rotate, and a video's resize handle, are drawn only where the
        // editor can be written: drawn in the wait, they come once the text has arrived.
        for (const { name, line, augmentation } of [
            { name: 'a picture', line: '- ![Garden|800](../assets/garden.png)', augmentation: () => imageEmbedAugmentation({ resolveAsset: async () => null }) },
            { name: 'a video', line: '- ![Walk](../assets/walk.mp4)', augmentation: () => mediaEmbedAugmentation({ resolveAsset: async () => null }) },
        ]) {
            it(`${name} is drawn writable once the text has arrived (EtherPK)`, () => {
                const editor = waiting('|', [augmentation()])
                editor.dispatch(editor.state.update({ changes: { from: 0, insert: `- Garden\n${line}` }, annotations: EXTERNAL.of(true) }))
                expect(writable(editor.state)).toEqual([false])
                arrive(editor)
                expect(writable(editor.state)).toEqual([true])
            })
        }
        /** Each table's grid, as whether it is edited in place (its controls and its cells' editor), or 'text' where the table shows its markdown. */
        const tables = (state: EditorState): (boolean | 'text')[] => {
            const found: (boolean | 'text')[] = []
            for (const table of analysisFor(state).tables) {
                const from = state.doc.line(table.startLine + 1).from + table.headerStart
                let grid: boolean | null = null
                for (const source of state.facet(EditorView.decorations)) {
                    if (typeof source === 'function') continue
                    source.between(from, from, (_from, _to, deco) => {
                        const widget = (deco.spec as { widget?: { editable?: unknown; table?: unknown } }).widget
                        if (widget && typeof widget.editable === 'boolean' && widget.table) grid = widget.editable
                    })
                }
                found.push(grid ?? 'text')
            }
            return found
        }
        const GARDEN_TABLE = '| Crop | Sow |\n| --- | --- |\n| Beans | April |\n\n- water the beans'
        // The caret is on the table's first line when the text lands. Drawn as its markdown there,
        // the table turned into a grid only at the person's first press, and a grid drawn in the
        // wait kept no controls until then (found 2026-12-10).
        it('a table is drawn as a grid in the wait, without its controls, wherever the caret is (EtherPK)', () => {
            const editor = waiting('|', [markdownTableAugmentation()])
            editor.dispatch(editor.state.update({ changes: { from: 0, insert: GARDEN_TABLE }, annotations: EXTERNAL.of(true) }))
            expect(editor.state.selection.main.head).toBe(0)
            expect(tables(editor.state)).toEqual([false])
        })
        it('a table is edited in its grid once the text has arrived, as in an editor that never waited (EtherPK)', () => {
            const editor = waiting('|', [markdownTableAugmentation()])
            editor.dispatch(editor.state.update({ changes: { from: 0, insert: GARDEN_TABLE }, annotations: EXTERNAL.of(true) }))
            arrive(editor)
            expect(tables(editor.state)).toEqual([true])
            expect(tables(editorFixture(`¦${GARDEN_TABLE}`, { caret: '¦', extensions: [markdownTableAugmentation(), textArriving(false)] }).state)).toEqual([true])
        })
        // A read-only file stays read-only as the wait ends, so the wait ending is itself a reveal
        // input: the grid drawn in the wait stayed over the caret's table lines until the first press.
        it("a read-only file's table shows its text under the caret once the wait is over (EtherPK)", () => {
            const editor = waiting('|', [markdownTableAugmentation(), readOnlyFile()])
            editor.dispatch(editor.state.update({ changes: { from: 0, insert: GARDEN_TABLE }, annotations: EXTERNAL.of(true) }))
            expect(tables(editor.state)).toEqual([false])
            arrive(editor)
            expect(tables(editor.state)).toEqual(['text'])
            expect(tables(editorFixture(`¦${GARDEN_TABLE}`, { caret: '¦', extensions: [markdownTableAugmentation(), readOnlyFile(), textArriving(false)] }).state)).toEqual(['text'])
        })
    })
})

// An editor showing one part of a task, the Task Editor's description, comments or additional
// context (ADR 0170, `shown-range.ts`): the keys work as anywhere, inside the lines shown, and an edit reaching past them
// is refused, leaving the document as it was.
describe('an editor showing part of a task (ADR 0170)', () => {
    /**
     * `key` pressed in an editor showing `part` of the task on the fixture's second line: the text it
     * leaves, and what each refusal said had been kept (`edit-refused.ts`).
     */
    function pressShown(part: TaskPart, before: string, key: string): { after: string; refused: ShownRangeEdge[] } {
        const editor = editorFixture(before, { extensions: [lineAnchor(), shownRange(taskPartRange(part))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        const refusals = collectRefusals(editor)
        for (const each of key.split(' ')) editor.key(each)
        return { after: editor.fixture(), refused: refusals.map((reason) => (typeof reason === 'string' ? reason : reason.edge) as ShownRangeEdge) }
    }
    const task = (description: string, comments = '    - Comments\n      - level') => `- [[Garden]]\n  - [ ] Build the shed\n${description}\n${comments}\n- Kitchen`
    /** A task whose `additional` lines follow its Comments block: its additional context. */
    const context = (additional: string) => task('    - measure', `    - Comments\n      - level\n${additional}`)
    /** `refused`: the edge the notice names when the key is refused (`edit-refused.ts`). */
    const rows: Array<Rule & { part: TaskPart; refused?: ShownRangeEdge }> = [
        { part: 'description', rule: 'Enter at the end of the last line shown starts a line that is shown too', precedent: 'EtherPK', before: task('    - measure|'), key: 'Enter', after: task('    - measure\n    - |') },
        { part: 'description', rule: 'Backspace at the start of the first line shown never joins it onto the task', precedent: 'EtherPK', before: task('    - |measure'), key: 'Backspace', after: task('    - |measure'), refused: 'join-above' },
        { part: 'description', rule: 'Delete at the end of the last line shown never joins the Comments bullet onto it', precedent: 'EtherPK', before: task('    - measure|'), key: 'Delete', after: task('    - measure|'), refused: 'join-below' },
        { part: 'description', rule: 'Shift+Tab that would take a line out from under the task is refused', precedent: 'EtherPK', before: task('    - measure|'), key: 'Shift-Tab', after: task('    - measure|'), refused: 'move-out' },
        { part: 'description', rule: 'Alt+Up on the first line shown never moves it above the task', precedent: 'EtherPK', before: task('    - measure|'), key: 'Alt-ArrowUp', after: task('    - measure|'), refused: 'move-out' },
        { part: 'description', rule: 'Alt+Down on the last line shown never moves it past the Comments block', precedent: 'EtherPK', before: task('    - measure|'), key: 'Alt-ArrowDown', after: task('    - measure|'), refused: 'move-out' },
        { part: 'description', rule: 'Alt+Up on the last line shown moves it above an empty line, as anywhere, though the change lands on the line after', precedent: 'Logseq', before: task('    - measure\n    - \n    - |'), key: 'Alt-ArrowUp', after: task('    - measure\n    - |\n    - ') },
        { part: 'description', rule: 'Tab nests a line under the one above it, as anywhere', precedent: 'Logseq', before: task('    - measure\n    - cut|'), key: 'Tab', after: task('    - measure\n      - cut|') },
        { part: 'description', rule: 'Mod+A then Backspace deletes everything shown, and the line break with it', precedent: 'EtherPK', before: task('    - measure|\n    - cut'), key: 'Mod-a Backspace', after: task('').replace('shed\n\n', 'shed|\n') },
        { part: 'description', rule: 'Backspace on a sole empty bullet takes it out', precedent: 'EtherPK', before: task('    - |'), key: 'Backspace', after: task('').replace('shed\n\n', 'shed|\n') },
        { part: 'comments', rule: 'Enter at the end of the last comment starts another comment', precedent: 'EtherPK', before: task('    - measure', '    - Comments\n      - level|'), key: 'Enter', after: task('    - measure', '    - Comments\n      - level\n      - |') },
        { part: 'comments', rule: 'Backspace at the start of the first comment never joins it onto the Comments bullet', precedent: 'EtherPK', before: task('    - measure', '    - Comments\n      - |level'), key: 'Backspace', after: task('    - measure', '    - Comments\n      - |level'), refused: 'join-above' },
        { part: 'additionalContext', rule: 'Enter at the end of the last line shown starts a line that is shown too', precedent: 'EtherPK', before: context('    - paint it|'), key: 'Enter', after: context('    - paint it\n    - |') },
        { part: 'additionalContext', rule: 'Backspace at the start of the first line shown never joins it onto the last comment', precedent: 'EtherPK', before: context('    - |paint it'), key: 'Backspace', after: context('    - |paint it'), refused: 'join-above' },
        { part: 'additionalContext', rule: 'Tab on the first line shown never nests it under the Comments bullet', precedent: 'EtherPK', before: context('    - paint it|'), key: 'Tab', after: context('    - paint it|'), refused: 'move-out' },
        { part: 'additionalContext', rule: 'Alt+Up on the first line shown never moves it above the Comments block', precedent: 'EtherPK', before: context('    - paint it|'), key: 'Alt-ArrowUp', after: context('    - paint it|'), refused: 'move-out' },
        { part: 'additionalContext', rule: 'Shift+Tab that would take a line out from under the task is refused', precedent: 'EtherPK', before: context('    - paint it|'), key: 'Shift-Tab', after: context('    - paint it|'), refused: 'move-out' },
        { part: 'additionalContext', rule: 'Mod+A then Backspace deletes everything shown, and the line break with it', precedent: 'EtherPK', before: context('    - paint it|\n    - two coats'), key: 'Mod-a Backspace', after: task('    - measure', '    - Comments|\n      - level') },
        { part: 'additionalContext', rule: 'Backspace on a sole empty bullet takes it out', precedent: 'EtherPK', before: context('    - |'), key: 'Backspace', after: task('    - measure', '    - Comments\n      - level|') },
    ]
    /** A part's name as a test's title reads it. */
    const partName = (part: TaskPart) => (part === 'additionalContext' ? 'additional context' : part)
    for (const row of rows) {
        it(`${row.key} in the ${partName(row.part)}: ${row.rule} (${row.precedent})`, () => {
            const { after, refused } = pressShown(row.part, row.before, row.key)
            expect(after).toBe(row.after)
            // A refused key says what it kept, and a key that works says nothing.
            expect(refused).toEqual(row.refused ? [row.refused] : [])
        })
    }

    // Drawn from the part's own first level, as Logseq draws a block zoomed into: the first-level
    // bullets of the description and the additional context, and each comment, sit at the left edge as a top-level bullet does in a tab,
    // and a guide hangs only from a line the editor shows. The level is the one below the bullet the
    // part is nested under, whatever the part holds, so it never moves while typing. The text keeps its
    // real indentation; only the drawing moves (`outline-base.ts`).
    type Base = { depth: number; indent: number; shown: { first: number; last: number } }
    const description = (last: number): Base => ({ depth: 2, indent: 4, shown: { first: 2, last } })
    const drawRows: Array<{ part: TaskPart; rule: string; precedent: Rule['precedent']; before: string; threads: string[]; base: Base }> = [
        { part: 'description', rule: 'a first-level bullet with a child: one thread, from that bullet, none from the task above', precedent: 'Logseq', before: task('    - measure|\n      - twice'), threads: ['2→3'], base: description(3) },
        { part: 'description', rule: 'first-level bullets alone: no thread at all', precedent: 'Logseq', before: task('    - measure|\n    - cut'), threads: [], base: description(3) },
        { part: 'description', rule: 'a level below a child: a thread from each shown parent', precedent: 'Logseq', before: task('    - measure|\n      - twice\n        - again'), threads: ['2→4', '3→4'], base: description(4) },
        { part: 'description', rule: 'prose alone under the task: drawn from the same level, so typing a first bullet moves nothing', precedent: 'Logseq', before: task('    measure the floor|'), threads: [], base: description(2) },
        { part: 'description', rule: 'a `- item` inside a code block is code, and changes nothing', precedent: 'CommonMark', before: task('    ```yaml\n    - a\n    ```\n    - measure|'), threads: [], base: description(5) },
        { part: 'comments', rule: 'comments: none from the Comments bullet, one from a comment with a reply', precedent: 'Logseq', before: task('    - measure', '    - Comments\n      - level|\n        - deeper'), threads: ['4→5'], base: { depth: 3, indent: 6, shown: { first: 4, last: 5 } } },
        { part: 'additionalContext', rule: 'from the level below the task, as the description is: one thread, from a line with a child', precedent: 'Logseq', before: context('    - paint it|\n      - green'), threads: ['5→6'], base: { depth: 2, indent: 4, shown: { first: 5, last: 6 } } },
    ]
    for (const row of drawRows) {
        it(`the ${partName(row.part)} is drawn from its first level: ${row.rule} (${row.precedent})`, () => {
            const editor = editorFixture(row.before, { extensions: [markdownWithCodeHighlight(), lineAnchor(), shownRange(taskPartRange(row.part))] })
            editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
            expect(guideThreadsFor(editor.state).map((thread) => `${thread.parent}→${thread.last}`)).toEqual(row.threads)
            expect(outlineBaseIn(editor.state)).toEqual(row.base)
        })
    }

    it('the description keeps its level when its prose becomes a bullet (Logseq)', () => {
        const editor = editorFixture(task('    |measure the floor'), { extensions: [lineAnchor(), shownRange(taskPartRange('description'))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        const before = outlineBaseIn(editor.state)
        editor.type('- ')
        expect(editor.text()).toContain('    - measure the floor')
        expect(outlineBaseIn(editor.state)).toEqual(before)
    })

    it('a document shown whole is drawn from column 0 (EtherPK)', () => {
        const editor = editorFixture(task('    - measure|\n      - twice'), { extensions: [markdownWithCodeHighlight()] })
        expect(outlineBaseIn(editor.state)).toBeNull()
        expect(guideThreadsFor(editor.state).map((thread) => `${thread.parent}→${thread.last}`)).toEqual(['0→5', '1→5', '2→3', '4→5'])
    })

    it('Tab and Shift+Tab in the description still write the real indentation (Logseq)', () => {
        const editor = editorFixture(task('    - measure\n      - twice|'), { extensions: [lineAnchor(), shownRange(taskPartRange('description'))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        editor.key('Enter')
        editor.key('Tab')
        expect(editor.fixture()).toBe(task('    - measure\n      - twice\n        - |'))
        editor.key('Shift-Tab')
        editor.key('Shift-Tab')
        expect(editor.fixture()).toBe(task('    - measure\n      - twice\n    - |'))
    })

    it('ArrowUp onto the hidden task line keeps the caret at the content column of the first line shown (EtherPK)', () => {
        const editor = editorFixture(task('    - mea|sure'), { extensions: [lineAnchor(), shownRange(taskPartRange('description'))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        editor.select(editor.text().indexOf('Build'))
        expect(editor.fixture()).toBe(task('    - |measure'))
    })
})

// A [[Block View]] (ADR 0209, `block-view-range.ts`): an editor showing one Block and everything nested
// under it. The keys work as anywhere inside it. The Block's own line stays where it is among the lines
// the editor hides: Enter on it starts its first child, and an edit that would move it, or take a line
// out from under it, is refused, leaving the document as it was.
describe('a Block View (ADR 0209)', () => {
    /** `key` pressed in a Block View of the Block on the fixture's third line. */
    function pressInBlock(before: string, key: string): { after: string; refused: ShownRangeEdge[] } {
        const editor = editorFixture(before, { extensions: [lineAnchor(), shownRange(blockViewRange())] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(3).from) }))
        const refusals = collectRefusals(editor)
        for (const each of key.split(' ')) editor.key(each)
        return { after: editor.fixture(), refused: refusals.map((reason) => (typeof reason === 'string' ? reason : reason.edge) as ShownRangeEdge) }
    }
    const garden = (block: string) => `- [[Garden]]\n  - Path\n${block}\n  - Shed\n- Kitchen`
    const rows: Array<Rule & { refused?: ShownRangeEdge }> = [
        { rule: "Enter at the end of the Block's own line, with nothing under it, starts its first child", precedent: 'Logseq', before: garden('  - Beds|'), key: 'Enter', after: garden('  - Beds\n    - |') },
        { rule: "Enter inside the Block's own line moves the rest of it to a new first child", precedent: 'Logseq', before: garden('  - Be|ds'), key: 'Enter', after: garden('  - Be\n    - |ds') },
        { rule: "Enter inside the Block's own line, with children, puts the rest first among them", precedent: 'Logseq', before: garden('  - Be|ds\n    - weed'), key: 'Enter', after: garden('  - Be\n    - |ds\n    - weed') },
        { rule: "Enter on a task's own line starts an open task under it", precedent: 'Logseq', before: garden('  - [x] Beds|'), key: 'Enter', after: garden('  - [x] Beds\n    - [ ] |') },
        { rule: 'Enter at the end of the last line shown starts a line that is shown too', precedent: 'EtherPK', before: garden('  - Beds\n    - weed|'), key: 'Enter', after: garden('  - Beds\n    - weed\n    - |') },
        { rule: "Backspace at the start of the Block's own line never joins it onto the line above", precedent: 'EtherPK', before: garden('  - |Beds'), key: 'Backspace', after: garden('  - |Beds'), refused: 'join-above' },
        { rule: 'Delete at the end of the last line shown never joins the line after onto it', precedent: 'EtherPK', before: garden('  - Beds\n    - weed|'), key: 'Delete', after: garden('  - Beds\n    - weed|'), refused: 'join-below' },
        { rule: "Tab on the Block's own line never nests it under the line above", precedent: 'EtherPK', before: garden('  - Beds|'), key: 'Tab', after: garden('  - Beds|'), refused: 'move-out' },
        { rule: "Shift+Tab on the Block's own line never moves it out a level", precedent: 'EtherPK', before: garden('  - Beds|'), key: 'Shift-Tab', after: garden('  - Beds|'), refused: 'move-out' },
        { rule: 'Shift+Tab that would take a line out from under the Block is refused', precedent: 'EtherPK', before: garden('  - Beds\n    - weed|'), key: 'Shift-Tab', after: garden('  - Beds\n    - weed|'), refused: 'move-out' },
        { rule: "Alt+Up on the Block's own line never moves it above the line before", precedent: 'EtherPK', before: garden('  - Beds|'), key: 'Alt-ArrowUp', after: garden('  - Beds|'), refused: 'move-out' },
        { rule: "Alt+Down on the Block's own line never moves it past the line after", precedent: 'EtherPK', before: garden('  - Beds|'), key: 'Alt-ArrowDown', after: garden('  - Beds|'), refused: 'move-out' },
        { rule: 'Tab nests a line under the one above it, as anywhere', precedent: 'Logseq', before: garden('  - Beds\n    - weed\n    - mulch|'), key: 'Tab', after: garden('  - Beds\n    - weed\n      - mulch|') },
    ]
    for (const row of rows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const { after, refused } = pressInBlock(row.before, row.key)
            expect(after).toBe(row.after)
            expect(refused).toEqual(row.refused ? [row.refused] : [])
        })
    }

    it("is drawn from the Block's own level: its line at the left edge, a thread only from a line with a child (Logseq)", () => {
        const editor = editorFixture(garden('  - Beds|\n    - weed\n      - pull'), { extensions: [markdownWithCodeHighlight(), lineAnchor(), shownRange(blockViewRange())] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(3).from) }))
        expect(outlineBaseIn(editor.state)).toEqual({ depth: 1, indent: 2, shown: { first: 2, last: 4 } })
        expect(guideThreadsFor(editor.state).map((thread) => `${thread.parent}→${thread.last}`)).toEqual(['2→4', '3→4'])
    })
})

// A part of a task, the Task Editor's description, comments or additional context (ADR 0170), shows
// the caret's line as markdown only while it has the keyboard. The part opens with its caret on the
// first line shown (`shown-range.ts` keeps it there), so a picture or bold text on that line would
// otherwise open as markdown before the person has gone into the part. An editor showing the whole
// document reveals the caret's line whether it has focus or not, an image line aside, which it draws
// while it does not have the keyboard (`reveal-policy.ts` → `revealOnlyWhileFocused`,
// `drawnWithoutKeyboard`). Real focus, clicks and Tab:
// tests-client/kanban-task-editor.test.ts.
describe('a part of a task shows its markdown only while it has the keyboard (EtherPK)', () => {
    const IMAGE = '![Garden|800](../assets/garden.png)'
    const imageAugmentation = imageEmbedAugmentation({ resolveAsset: async () => null })
    const task = (description: string, comments = '    - Comments\n      - level') => `- [[Garden]]\n  - [ ] Build the shed\n${description}\n${comments}\n- Kitchen`

    /** Whether line `n` is drawn as its picture: a widget replaces the image's markdown. */
    function pictureShown(state: EditorState, n: number): boolean {
        const line = state.doc.line(n)
        let shown = false
        for (const source of state.facet(EditorView.decorations)) {
            if (typeof source === 'function') continue
            source.between(line.from, line.to, (_from, _to, deco) => {
                if (deco.spec.widget) shown = true
            })
        }
        return shown
    }

    /** Whether the inline formatting hides any syntax on line `n`. */
    function marksHidden(state: EditorState, n: number): boolean {
        const line = state.doc.line(n)
        return hiddenSyntaxPieces(markdownFormatSpec, state, [{ from: line.from, to: line.to }]).some((d) => d.value === hiddenSyntax)
    }

    /** An editor showing `part` of the task on line 2, the caret where the fixture's `¦` is. */
    function partEditor(part: TaskPart, fixture: string): HeadlessEditor {
        const editor = editorFixture(fixture, { caret: '¦', extensions: [markdownWithCodeHighlight(), imageAugmentation, lineAnchor(), shownRange(taskPartRange(part))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
        return editor
    }
    const focus = (editor: HeadlessEditor, focused: boolean) => editor.dispatch(editor.state.update({ effects: revealFocus.of(focused) }))

    it('an image on the line with the caret is drawn as its picture before the part has the keyboard', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦`))
        expect(pictureShown(editor.state, 3)).toBe(true)
    })

    it('given the keyboard, the part shows the markdown of the image line the caret is on', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦`))
        focus(editor, true)
        expect(pictureShown(editor.state, 3)).toBe(false)
    })

    it('a picture tapped before the part has the keyboard is selected, and given the keyboard on its line it shows its markdown and is not', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦`))
        editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(3).from)))
        expect(selectedImageLine(editor.state)).toBe(3)
        expect(pictureShown(editor.state, 3)).toBe(true)
        focus(editor, true)
        expect(pictureShown(editor.state, 3)).toBe(false)
        expect(selectedImageLine(editor.state)).toBeNull()
    })

    it('a picture clicked with the caret already at the end of its line shows its markdown once the part has the keyboard', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦`))
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(3).from)))
        expect(pictureShown(editor.state, 3)).toBe(true)
        focus(editor, true)
        expect(pictureShown(editor.state, 3)).toBe(false)
    })

    it('Edit as text with the caret already at the end of its line puts its actions away, and shows its markdown given the keyboard', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦`))
        editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(3).from)))
        editor.dispatch(editor.state.update(imageClickSpec(editor.state, editor.state.doc.line(3).from)))
        expect(selectedImageLine(editor.state)).toBeNull()
        focus(editor, true)
        expect(pictureShown(editor.state, 3)).toBe(false)
    })

    it('a tap on another picture before the part has the keyboard leaves the caret where it is', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦\n    - ${IMAGE}`))
        const caret = editor.head()
        editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(4).from)))
        expect(editor.head()).toBe(caret)
        expect(parkedImageLine(editor.state)).toBeNull()
    })

    it('given the keyboard, a tap on another picture draws the one showing its markdown, and the part going and coming back leaves both drawn', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦\n    - ${IMAGE}`))
        focus(editor, true)
        expect(pictureShown(editor.state, 3)).toBe(false)
        editor.dispatch(editor.state.update(imageTapSpec(editor.state, editor.state.doc.line(4).from)))
        expect(pictureShown(editor.state, 3)).toBe(true)
        expect(pictureShown(editor.state, 4)).toBe(true)
        focus(editor, false)
        focus(editor, true)
        expect(pictureShown(editor.state, 4)).toBe(true)
    })

    it('once the part loses the keyboard, the image is drawn again with the caret where it was', () => {
        const editor = partEditor('description', task(`    - ${IMAGE}¦`))
        focus(editor, true)
        const head = editor.head()
        focus(editor, false)
        expect(editor.head()).toBe(head)
        expect(pictureShown(editor.state, 3)).toBe(true)
    })

    it('the first comment and the additional context follow the same rule', () => {
        const comments = partEditor('comments', task('    - measure', `    - Comments\n      - ${IMAGE}¦`))
        expect(pictureShown(comments.state, 5)).toBe(true)
        focus(comments, true)
        expect(pictureShown(comments.state, 5)).toBe(false)
        const context = partEditor('additionalContext', task('    - measure', `    - Comments\n      - level\n    - ${IMAGE}¦`))
        expect(pictureShown(context.state, 6)).toBe(true)
        focus(context, true)
        expect(pictureShown(context.state, 6)).toBe(false)
    })

    it('bold text on the line with the caret keeps its marks hidden until the part has the keyboard', () => {
        const editor = partEditor('description', task('    - **measure**¦ the floor'))
        expect(marksHidden(editor.state, 3)).toBe(true)
        focus(editor, true)
        expect(marksHidden(editor.state, 3)).toBe(false)
        focus(editor, false)
        expect(marksHidden(editor.state, 3)).toBe(true)
    })

    it('a map with the caret in it is drawn until the part has the keyboard, and again once it leaves', () => {
        const registry = createContributionRegistry()
        registerInteractiveFence(registry, 'map', { height: () => 320, mount: () => ({ update: () => {}, destroy: () => {} }) })
        setActiveContributionRegistry(registry)
        try {
            const editor = editorFixture(task('    - ```map\n      Garden @ 50.7, -1.0¦\n      ```'), {
                caret: '¦',
                extensions: [markdownWithCodeHighlight(), interactiveFenceAugmentation(), lineAnchor(), shownRange(taskPartRange('description'))],
            })
            editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
            expect(pictureShown(editor.state, 4)).toBe(true)
            focus(editor, true)
            expect(pictureShown(editor.state, 4)).toBe(false)
            focus(editor, false)
            expect(pictureShown(editor.state, 4)).toBe(true)
        } finally {
            setActiveContributionRegistry(null)
        }
    })

    it('a new task’s description, held in memory, follows the same rule', () => {
        const editor = editorFixture(`- ${IMAGE}¦`, { caret: '¦', extensions: [markdownWithCodeHighlight(), imageAugmentation, showsPart()] })
        expect(pictureShown(editor.state, 1)).toBe(true)
        focus(editor, true)
        expect(pictureShown(editor.state, 1)).toBe(false)
    })

    it('an editor showing the whole document shows the markdown of the caret’s other lines, focused or not, and draws its image line without the keyboard', () => {
        const editor = editorFixture(`- **Garden**\n- ${IMAGE}¦`, { caret: '¦', extensions: [followKeyboard(), markdownWithCodeHighlight(), imageAugmentation] })
        expect(pictureShown(editor.state, 2)).toBe(true)
        focus(editor, true)
        expect(pictureShown(editor.state, 2)).toBe(false)
        focus(editor, false)
        expect(pictureShown(editor.state, 2)).toBe(true)
        editor.select(5)
        expect(marksHidden(editor.state, 1)).toBe(false)
    })
})

// Folds (Editor Content Rules → Folds). A fold is view state, so each row reads the text and which
// bullets are folded (1-based lines) after the keys or the change.
describe('folds', () => {
    /** An editor with the bullets on the given 1-based lines folded. */
    function folded(text: string, lines: number[]): HeadlessEditor {
        const editor = editorFixture(text)
        for (const line of lines) {
            const spec = toggleBulletFoldSpec(editor.state, line)
            if (!spec) throw new Error(`line ${line} cannot fold`)
            editor.dispatch(editor.state.update(spec))
        }
        return editor
    }
    const tree = '- Garden|\n  - Beans\n    - water the beans\n  - Peas\n- Kitchen'

    it('Mod+. folds the bullet the caret is in, and again unfolds it (Logseq)', () => {
        const editor = editorFixture(tree)
        editor.key('Mod-.')
        expect(foldedBulletLines(editor.state)).toEqual([1])
        editor.key('Mod-.')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Mod+. on a bullet with no children folds the nearest bullet above whose branch holds it (Logseq)', () => {
        const editor = editorFixture('- Garden\n  - Beans\n    - water the beans|\n  - Peas')
        editor.key('Mod-.')
        expect(foldedBulletLines(editor.state)).toEqual([2])
    })

    it('a bullet with no child does not fold (EtherPK)', () => {
        expect(bulletFoldRange(editorFixture('- Garden|\n  soft line').state, 1)).toBeNull()
    })

    it('a fold hides the children and leaves the bullet’s own soft lines shown (Logseq)', () => {
        const editor = folded('- Garden|\n  soft line\n  - Beans', [1])
        const range = bulletFoldRange(editor.state, 1)!
        expect(range.from).toBe(editor.state.doc.line(2).to)
        expect(range.to).toBe(editor.state.doc.line(3).to)
    })

    it('a child added at the foot of a folded branch is hidden with the rest (EtherPK)', () => {
        const editor = folded(tree, [1])
        const end = editor.state.doc.line(4).to
        editor.dispatch(editor.state.update({ changes: { from: end, insert: '\n  - Leeks' } }))
        expect(foldedBulletLines(editor.state)).toEqual([1])
        expect(foldOfBullet(editor.state, 1)!.to).toBe(editor.state.doc.line(5).to)
    })

    it('a fold ends when its bullet loses its last child (EtherPK)', () => {
        const editor = folded('- Garden|\n  - Beans\n- Kitchen', [1])
        const line = editor.state.doc.line(2)
        editor.dispatch(editor.state.update({ changes: { from: line.from - 1, to: line.to } }))
        expect(editor.text()).toBe('- Garden\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('a fold ends when its bullet is deleted (EtherPK)', () => {
        const editor = folded('- Kitchen\n- Garden|\n  - Beans', [2])
        editor.dispatch(editor.state.update({ changes: { from: editor.state.doc.line(1).to, to: editor.state.doc.line(2).to } }))
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Alt+Down moves a folded bullet with its hidden branch, and it stays folded (Logseq)', () => {
        const editor = folded('- Garden|\n  - Beans\n- Kitchen', [1])
        editor.key('Alt-ArrowDown')
        expect(editor.text()).toBe('- Kitchen\n- Garden\n  - Beans')
        expect(foldedBulletLines(editor.state)).toEqual([2])
    })

    it('Tab indents a folded bullet with its hidden branch, and it stays folded (Logseq)', () => {
        const editor = folded('- Kitchen\n- Garden|\n  - Beans', [2])
        editor.key('Tab')
        expect(editor.text()).toBe('- Kitchen\n  - Garden\n    - Beans')
        expect(foldedBulletLines(editor.state)).toEqual([2])
    })

    it('Enter at the end of a folded bullet starts a sibling below the hidden branch (Logseq)', () => {
        const editor = folded(tree, [1])
        editor.key('Enter')
        expect(editor.fixture()).toBe('- Garden\n  - Beans\n    - water the beans\n  - Peas\n- |\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([1])
    })

    it('Backspace at the start of the line below a fold opens the fold and changes nothing else (EtherPK)', () => {
        const editor = folded('- Garden\n  - Beans\n- |Kitchen', [1])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- Garden\n  - Beans\n- |Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Backspace on an empty folded bullet with no bullet above opens the fold and changes nothing else (EtherPK)', () => {
        // Removing it would pull its hidden children up a level, out of sight.
        const editor = folded('- |\n  - Beans\n  - Peas\n- Kitchen', [1])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- |\n  - Beans\n  - Peas\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('a second Backspace on that bullet, its fold now open, removes it and pulls its children up (EtherPK)', () => {
        const editor = folded('- |\n  - Beans\n  - Peas\n- Kitchen', [1])
        editor.key('Backspace')
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- |Beans\n- Peas\n- Kitchen')
    })

    it('the same under a paragraph, where no bullet above can take the children (EtherPK)', () => {
        const editor = folded('a paragraph\n- |\n  - Beans\n- Kitchen', [2])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('a paragraph\n- |\n  - Beans\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('the fold is found by what the bullet owns: a bullet-shaped line of its code block is not its first child (EtherPK)', () => {
        const editor = folded('- |\n  ```\n  - code\n  ```\n  - Beans\n- Kitchen', [1])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- |\n  ```\n  - code\n  ```\n  - Beans\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Backspace on an empty folded bullet under another bullet merges it up, and its children keep their lines (EtherPK)', () => {
        // "A fold ends with its bullet": the hidden lines are not changed, and show under the bullet above.
        const editor = folded('- Shed\n- |\n  - Beans\n- Kitchen', [2])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- Shed|\n  - Beans\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Backspace on an empty folded first child, which would strand its children, is refused and leaves the fold (EtherPK)', () => {
        const editor = folded('- Garden\n  - |\n    - Beans\n- Kitchen', [2])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- Garden\n  - |\n    - Beans\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([2])
    })

    it('Backspace on an empty bullet leaves a fold inside its branch as it was (EtherPK)', () => {
        // The fold is the child's, which ends where the empty bullet's branch ends: not the empty bullet's own.
        const editor = folded('- |\n  - Beans\n    - water the beans\n- Kitchen', [2])
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- |Beans\n  - water the beans\n- Kitchen')
        // The child comes up a level with its branch, still folded.
        expect(foldedBulletLines(editor.state)).toEqual([1])
    })

    for (const key of ['Shift-Backspace', 'Mod-Backspace'] as const) {
        it(`${key} at the start of the line below a fold opens the fold and changes nothing else, as Backspace does (EtherPK)`, () => {
            const editor = folded('- Garden\n  - Beans\n|prose', [1])
            editor.key(key)
            expect(editor.fixture()).toBe('- Garden\n  - Beans\n|prose')
            expect(foldedBulletLines(editor.state)).toEqual([])
        })
    }

    it('Mod-Delete at the end of a folded bullet opens the fold and changes nothing else, as Delete does (EtherPK)', () => {
        const editor = folded('- Shed\n- Garden|\n  - Beans\n  - Peas\n- Kitchen', [2])
        editor.key('Mod-Delete')
        expect(editor.fixture()).toBe('- Shed\n- Garden|\n  - Beans\n  - Peas\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Delete at the end of a folded bullet opens the fold and changes nothing else (EtherPK)', () => {
        const editor = folded('- Garden|\n  - Beans\n- Kitchen', [1])
        editor.key('Delete')
        expect(editor.fixture()).toBe('- Garden|\n  - Beans\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('a selection that lands inside a fold opens it (Logseq)', () => {
        const editor = folded(tree, [1])
        editor.select(editor.state.doc.line(3).to)
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('a caret left at a fold’s end opens it, so nothing is typed into hidden text (Logseq)', () => {
        const editor = folded('- Garden\n  - Beans\n- |Kitchen', [1])
        editor.select(editor.state.doc.line(2).to)
        expect(foldedBulletLines(editor.state)).toEqual([])
        editor.type('x')
        expect(editor.text()).toBe('- Garden\n  - Beansx\n- Kitchen')
    })

    it('Tab that makes the caret’s bullet a child of a folded one opens the fold (Logseq)', () => {
        const editor = folded('- Garden\n  - Beans\n- Kitchen|', [1])
        editor.key('Tab')
        expect(editor.text()).toBe('- Garden\n  - Beans\n  - Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    it('Enter at the end of a folded bullet’s soft line starts a sibling below the hidden branch (Logseq)', () => {
        const editor = folded('- Garden\n  soft line|\n  - Beans\n- Kitchen', [1])
        editor.key('Enter')
        expect(editor.fixture()).toBe('- Garden\n  soft line\n  - Beans\n- |\n- Kitchen')
        expect(foldedBulletLines(editor.state)).toEqual([1])
    })

    it('Enter at the end of a folded bullet’s code block starts a sibling below the hidden branch (Logseq)', () => {
        const editor = folded('- Garden\n  ```\n  dig\n  ```|\n  - Beans', [1])
        editor.key('Enter')
        expect(editor.fixture()).toBe('- Garden\n  ```\n  dig\n  ```\n  - Beans\n- |')
        expect(foldedBulletLines(editor.state)).toEqual([1])
    })

    it('a bullet-shaped line in a code block is not a Block (EtherPK)', () => {
        expect(blockRange(editorFixture('- Garden|\n  ```md\n  - a\n  - b\n  ```').state, 3)).toBeNull()
        expect(bulletFoldRange(editorFixture('- Garden|\n  ```md\n  - a\n    - b\n  ```').state, 3)).toBeNull()
    })

    it('a folded bullet hangs no outline guide, and nothing inside it does (Logseq)', () => {
        const editor = folded('- Garden\n  - Beans\n    - water the beans\n- Kitchen|\n  - Peas', [1])
        expect(guideThreadsFor(editor.state).map((thread) => thread.parent)).toEqual([3])
    })

    it('unfolding a branch opens the folds inside it too (EtherPK)', () => {
        const editor = folded(tree, [2, 1])
        expect(hasFoldedDescendant(editor.state, 1)).toBe(true)
        editor.dispatch(editor.state.update(unfoldBranchSpec(editor.state, 1)!))
        expect(foldedBulletLines(editor.state)).toEqual([])
    })

    /** The state of an editor on `text` showing `part` of the task on its first line, as the Task Editor does. */
    function showingTaskPart(part: TaskPart, text: string) {
        const editor = editorFixture(text, { extensions: [lineAnchor(), shownRange(taskPartRange(part))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        return editor.state
    }

    it('the chevron shows over a parent’s row, for that parent (Logseq)', () => {
        const state = editorFixture(tree).state
        expect(chevronLine(state, 1), 'a parent’s own row').toBe(1)
        expect(chevronLine(state, 2), 'a parent nested in another').toBe(2)
        expect(chevronLine(state, 3), 'a bullet with no children').toBeNull()
    })

    it('an editor showing part of a document draws no chevron for a hidden bullet, nor over a hidden row (EtherPK)', () => {
        // The Task Editor's comments, where the mouse below the last comment is over the hidden lines
        // after it, and a row's owner may be the hidden Comments bullet above.
        const text = ['- [ ] Build the shed|', '  - Comments', '    - ordered the timber', '- [ ] Water the beans', '  - fill the can'].join('\n')
        const state = showingTaskPart('comments', text)
        expect(shownRangeIn(state)).toMatchObject({ nestedUnder: 2 })
        expect(chevronLine(state, 3), 'the comment, which has no children').toBeNull()
        expect(chevronLine(state, 2), 'the hidden Comments bullet').toBeNull()
        expect(chevronLine(state, 4), 'the hidden task after the comments').toBeNull()
        expect(chevronLine(state, 5), 'a hidden child of it').toBeNull()
    })

    it('an editor showing part of a document draws the chevron for a shown parent (EtherPK)', () => {
        const text = ['- [ ] Build the shed|', '  - measure', '    - the floor', '  - Comments', '    - ordered the timber'].join('\n')
        const state = showingTaskPart('description', text)
        expect(chevronLine(state, 2), 'a shown parent').toBe(2)
        expect(chevronLine(state, 3), 'a shown bullet with no children').toBeNull()
    })
})

// Escape in the editor gives the keyboard back to the page, in a tab. Inside a modal dialog (the
// Task Editor's description and comments) the key is the dialog's: the editor leaves it unhandled,
// so the dialog closes on one press rather than the first press only leaving the editor.
describe('Escape inside a modal dialog belongs to the dialog (EtherPK, WAI-ARIA dialog pattern)', () => {
    /**
     * Escape pressed on a stand-in view, its DOM inside a modal dialog or not: the Escape bindings
     * in order until one takes the key, as the keymap runs them. `text` is the document, one caret
     * in it unless it is given several (code-carets.test.ts has their rows).
     */
    const pressEscape = (inModal: boolean, text = 'water the beans|') => {
        const blur = vi.fn()
        const editor = editorFixture(text)
        const view = {
            get state() {
                return editor.state
            },
            dispatch: editor.dispatch,
            contentDOM: { blur },
            dom: { closest: (selector: string) => (inModal && selector.includes('aria-modal') ? {} : null) },
        }
        const handled = outlinerBindings().some((b) => b.key === 'Escape' && b.run!(view as never))
        return { handled, blurred: blur.mock.calls.length > 0 }
    }

    it('Escape: in a tab, blurs the editor and takes the key (VS Code)', () => {
        expect(pressEscape(false)).toEqual({ handled: true, blurred: true })
    })

    it('Escape: in a modal dialog, leaves the key to the dialog and the editor as it is (EtherPK)', () => {
        expect(pressEscape(true)).toEqual({ handled: false, blurred: false })
    })
})

// Editor Content Rules → Buttons after a link. An extension draws buttons after every link to one
// concept (Flashcards' Review and Add an answer after `[[Flashcard]]`), and a button may put an
// empty bullet under its link's bullet. `augmentations/link-actions.test.ts` has the rest: what a
// press runs, what the extension is told, and what is asked again when.
describe('the buttons an extension draws after a link, and the bullet one puts under it', () => {
    /** One button for every link to the Flashcard page, which `Card` is an alias of. */
    const flashcards = {
        concept: 'Flashcard',
        extensionName: 'Flashcards',
        actions: () => [{ id: 'flashcards.add-answer', icon: 'plus', label: 'Add an answer', run: () => {} }],
        subscribe: () => () => {},
    }
    const pageOf = (concept: string) => (concept.toLowerCase() === 'card' ? 'flashcard' : concept.toLowerCase())

    /** The document with `▸` where each row of buttons stands. */
    const shows = (doc: string): string => {
        // The caret is written as `§`: a table's rows hold the fixture's own `|`.
        const editor = editorFixture(`§${doc}`, { caret: '§', extensions: [editorDocument.of({ concept: 'Garden' })] })
        let out = doc
        for (const placed of placeLinkActions(editor.state, [flashcards], pageOf).reverse()) out = `${out.slice(0, placed.pos)}▸${out.slice(placed.pos)}`
        return out
    }

    const drawn: { rule: string; precedent: Rule['precedent']; doc: string; shows: string }[] = [
        { rule: 'a link to the concept has its buttons straight after its ]]', precedent: 'EtherPK', doc: '- What do beans climb? [[Flashcard]]\n  - Poles', shows: '- What do beans climb? [[Flashcard]]▸\n  - Poles' },
        { rule: 'a link written with an alias has the buttons its page’s links have', precedent: 'EtherPK', doc: '- Why? [[card]] and [[Kitchen]]', shows: '- Why? [[card]]▸ and [[Kitchen]]' },
        { rule: 'each of two links on a line has its own', precedent: 'EtherPK', doc: '- Two [[Flashcard]][[Flashcard]]', shows: '- Two [[Flashcard]]▸[[Flashcard]]▸' },
        { rule: 'a link inside another has none', precedent: 'EtherPK', doc: '- [[[[Flashcard]] Tips]]', shows: '- [[[[Flashcard]] Tips]]' },
        { rule: 'a link in code or in the frontmatter has none', precedent: 'EtherPK', doc: '---\ntags: [[Flashcard]]\n---\n- `[[Flashcard]]`', shows: '---\ntags: [[Flashcard]]\n---\n- `[[Flashcard]]`' },
        { rule: 'a link inside inline math has none', precedent: 'EtherPK', doc: '- $x = [[Flashcard]]$', shows: '- $x = [[Flashcard]]$' },
        { rule: 'a link between two prices has its buttons: the prices are not maths', precedent: 'Pandoc', doc: '- $5 for [[Flashcard]] and $10 more', shows: '- $5 for [[Flashcard]]▸ and $10 more' },
        { rule: 'a link in a table a bullet holds has none: the grid stands in for the text', precedent: 'EtherPK', doc: '- | Bed [[Flashcard]] | Crop\n  | --- | ---\n  | north | [[Flashcard]]', shows: '- | Bed [[Flashcard]] | Crop\n  | --- | ---\n  | north | [[Flashcard]]' },
    ]
    for (const row of drawn) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(shows(row.doc)).toBe(row.shows)
        })
    }

    /** Press the button on body line `line`: the document after it, or null where nothing goes in. */
    const press = (before: string, line: number): { editor: ReturnType<typeof editorFixture>; after: string | null } => {
        const editor = editorFixture(before)
        const change = childBulletChange(editor.state, line)
        if (change) editor.dispatch(editor.state.update(change))
        return { editor, after: change ? editor.fixture() : null }
    }

    // Enter at the end of a bullet with children opens its first child (ADR 0019): the button does
    // the same from wherever the caret is, and the caret goes to the new bullet.
    const adds: { rule: string; precedent: Rule['precedent']; before: string; line: number; after: string }[] = [
        { rule: 'the + adds the bullet’s first child, with the caret in it', precedent: 'Logseq', before: '- What do beans climb? [[Flashcard]]\n- Ne|xt', line: 0, after: '- What do beans climb? [[Flashcard]]\n  - |\n- Next' },
        { rule: 'ahead of the children the bullet has, indented as they are', precedent: 'Logseq', before: '- Be|ds\n    - Which bed? [[Flashcard]]\n        - The sunny one', line: 1, after: '- Beds\n    - Which bed? [[Flashcard]]\n        - |\n        - The sunny one' },
        { rule: 'after the bullet’s own text and code, which stay its own', precedent: 'Logseq', before: '- Why? [[Flashcard]]\n  more words\n  ```\n  code\n  ```\n- Ne|xt', line: 0, after: '- Why? [[Flashcard]]\n  more words\n  ```\n  code\n  ```\n  - |\n- Next' },
        { rule: 'under a tab-indented bullet, with the tabs its children have', precedent: 'EtherPK', before: '\t- Why? [[Flashcard]]\n\t\t- Po|les', line: 0, after: '\t- Why? [[Flashcard]]\n\t\t- |\n\t\t- Poles' },
        { rule: 'the line is counted in the body, the frontmatter left out', precedent: 'EtherPK', before: '---\ntitle: Gar|den\n---\n- Why? [[Flashcard]]', line: 0, after: '---\ntitle: Garden\n---\n- Why? [[Flashcard]]\n  - |' },
    ]
    for (const row of adds) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(press(row.before, row.line).after).toBe(row.after)
        })
    }

    it('the bullet is one undo step: undoing the answer typed straight after leaves the empty bullet, and undoing again takes it away (Logseq)', () => {
        const { editor } = press('- Why? [[Flashcard]]\n- Ne|xt', 0)
        editor.type('Poles')
        expect(editor.fixture()).toBe('- Why? [[Flashcard]]\n  - Poles|\n- Next')
        editor.key('Mod-z')
        expect(editor.text()).toBe('- Why? [[Flashcard]]\n  - \n- Next')
        editor.key('Mod-z')
        expect(editor.text()).toBe('- Why? [[Flashcard]]\n- Next')
    })

    // A block an extension puts in may add to the outline, never rearrange it (Inline panels): the
    // button refuses where its bullet would not be the pressed bullet's own child.
    const refuses: { rule: string; precedent: Rule['precedent']; before: string; line: number }[] = [
        { rule: 'nothing goes in under a paragraph', precedent: 'EtherPK', before: 'Why do beans climb? [[Flashcard]]|', line: 0 },
        { rule: 'nothing goes in where the bullet’s text stops short of its content column, which would leave the new bullet under nothing', precedent: 'EtherPK', before: '- Why? [[Flashcard]]\n more words\n- Ne|xt', line: 0 },
        { rule: 'nor under a nested bullet whose text does', precedent: 'EtherPK', before: '- Be|ds\n  - Why? [[Flashcard]]\n   more words', line: 1 },
        { rule: 'nothing goes in under a bullet-shaped line of a code block', precedent: 'EtherPK', before: '```\n- Why? [[Flashcard]]\n```\nAf|ter', line: 1 },
        { rule: 'nothing goes in on a line that is no longer there', precedent: 'EtherPK', before: '- Why? [[Flashcard]]|', line: 3 },
    ]
    for (const row of refuses) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(press(row.before, row.line).after).toBeNull()
        })
    }
})

// A field that holds one Block (ADR 0224, `one-block.ts`): the Question of Create a Flashcard and of
// the Flashcard Editor. Enter never starts a second Block there: it hands the keyboard to the next
// field, as Enter in the Task Editor's title does not split the task. The field is one line (the
// amendment of 2026-12-08): Shift+Enter moves on too, as in a text field, and a line break typed or
// pasted there is a space. Continuation Lines the Block already has stay, and Enter in a code block
// of the field is the code block's own.
describe('a field of one Block (ADR 0224)', () => {
    /** `key` pressed in an editor marked as one Block: the text it leaves, and how often the field asked to move on. */
    function pressOne(before: string, key: string, extensions: Extension[] = []): { after: string; movedOn: number } {
        let movedOn = 0
        const editor = editorFixture(before, { extensions: [oneBlock(() => (movedOn += 1)), ...extensions] })
        if (extensions.length > 0) editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(1).from) }))
        for (const each of key.split(' ')) editor.key(each)
        return { after: editor.fixture(), movedOn }
    }
    const rows: Array<Rule & { movedOn: number }> = [
        { rule: 'Enter at the end of the Block moves on to the next field and writes nothing', precedent: 'EtherPK', before: '- When do beans want water?|', key: 'Enter', after: '- When do beans want water?|', movedOn: 1 },
        { rule: 'Enter inside the Block moves on and never splits it', precedent: 'EtherPK', before: '- When do |beans want water?', key: 'Enter', after: '- When do |beans want water?', movedOn: 1 },
        { rule: 'Enter on a Continuation Line moves on and never starts a Block after it', precedent: 'EtherPK', before: '- When do beans want water?\n  at dawn|', key: 'Enter', after: '- When do beans want water?\n  at dawn|', movedOn: 1 },
        { rule: 'Enter over a selection moves on and keeps the words', precedent: 'EtherPK', before: '- When do «beans» want water?', key: 'Enter', after: '- When do «beans» want water?', movedOn: 1 },
        { rule: 'Shift+Enter at the end of the Block moves on, as Enter does in a field of one line', precedent: 'EtherPK', before: '- When do beans want water?|', key: 'Shift-Enter', after: '- When do beans want water?|', movedOn: 1 },
        { rule: 'Shift+Enter on a Continuation Line the Block already has moves on and adds no line', precedent: 'EtherPK', before: '- When do beans want water?\n  at dawn|', key: 'Shift-Enter', after: '- When do beans want water?\n  at dawn|', movedOn: 1 },
        { rule: "Enter in a code block of the Block is the code block's own: a new code line", precedent: 'EtherPK', before: '- What does this print?\n  ```js\n  let a = 1|\n  ```', key: 'Enter', after: '- What does this print?\n  ```js\n  let a = 1\n  |\n  ```', movedOn: 0 },
    ]
    for (const row of rows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const { after, movedOn } = pressOne(row.before, row.key)
            expect(after).toBe(row.after)
            expect(movedOn).toBe(row.movedOn)
        })
    }

    it('Enter in the Question of a Flashcard in a document moves on and writes nothing to the document (EtherPK; Task Editor)', () => {
        const flashcard = '- When do beans want water? [[Flashcard]]|\n  - at dawn\n- Kitchen'
        const { after, movedOn } = pressOne(flashcard, 'Enter', [lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own))])
        expect(after).toBe(flashcard)
        expect(movedOn).toBe(1)
    })

    it('Shift+Enter in the Question of a Flashcard in a document moves on and writes nothing (EtherPK; a text field)', () => {
        const flashcard = '- When do beans want water? [[Flashcard]]|\n  - at dawn\n- Kitchen'
        const { after, movedOn } = pressOne(flashcard, 'Shift-Enter', [lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own))])
        expect(after).toBe(flashcard)
        expect(movedOn).toBe(1)
    })

    it('a line break pasted into the field is a space: the Block stays one line (EtherPK; a text field)', () => {
        const editor = editorFixture('- When do |want water?', { extensions: [oneBlock(() => {})] })
        editor.paste('beans\n  and peas ')
        expect(editor.fixture()).toBe('- When do beans and peas |want water?')
    })

    it("a line break pasted into a code block of the field is the code block's own (EtherPK)", () => {
        const editor = editorFixture('- What does this print?\n  ```js\n  let a = 1|\n  ```', { extensions: [oneBlock(() => {})] })
        editor.paste('\n  let b = 2')
        expect(editor.text()).toBe('- What does this print?\n  ```js\n  let a = 1\n  let b = 2\n  ```')
    })

    it('a line break typed by a field button (Use the selected words) is a space (EtherPK)', () => {
        const editor = editorFixture('- Which row is |', { extensions: [oneBlock(() => {})] })
        editor.type('watered\nfourth?')
        expect(editor.fixture()).toBe('- Which row is watered fourth?|')
    })

    it('an editor not marked as one Block splits the Block on Enter, as anywhere (Logseq)', () => {
        const editor = editorFixture('- When do beans want water?|')
        editor.key('Enter')
        expect(editor.fixture()).toBe('- When do beans want water?\n- |')
    })
})

// The Flashcard Editor's Question (the amendment of ADR 0224, 2026-12-08): the Block's own lines drawn
// as its text alone, with no bullet, and the Flashcard marker kept in the document but not shown
// (`hidden-link.ts`). The person cannot see the bullet or the marker, so no key deletes, changes or
// splits either of them, and none is refused about them: a key goes around them to the words the
// person sees, as if they were not there.
describe('the Question field: the marker kept and hidden, the bullet hidden', () => {
    const isMarker = (concept: string) => concept.toLowerCase() === 'flashcard'
    /** An editor showing the Question of the Flashcard on the line holding `|`, with its marker hidden. */
    function question(before: string) {
        const editor = editorFixture(before, { extensions: [oneBlock(() => {}), lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own, isMarker))] })
        const line = editor.state.doc.lineAt(editor.head())
        editor.dispatch(editor.state.update({ effects: anchorLine.of(line.from) }))
        return editor
    }
    const rows: Rule[] = [
        { rule: 'Backspace just after the hidden marker deletes the character before it', precedent: 'EtherPK', before: '- What do beans climb? [[Flashcard]]|\n  - poles', key: 'Backspace', after: '- What do beans climb| [[Flashcard]]\n  - poles' },
        { rule: 'Delete just before the hidden marker deletes the character after it', precedent: 'EtherPK', before: '- What do beans| [[Flashcard]] climb?\n  - poles', key: 'Delete', after: '- What do beans| [[Flashcard]]climb?\n  - poles' },
        { rule: 'Backspace over a selection holding the hidden marker deletes the words and keeps the marker', precedent: 'EtherPK', before: '- «What do beans [[Flashcard]] climb»?\n  - poles', key: 'Backspace', after: '- | [[Flashcard]]?\n  - poles' },
        { rule: 'Backspace at the start of the Question does nothing: the bullet and the line above are not shown', precedent: 'EtherPK', before: '- Kitchen\n- |What do beans climb? [[Flashcard]]\n  - poles', key: 'Backspace', after: '- Kitchen\n- |What do beans climb? [[Flashcard]]\n  - poles' },
        { rule: 'Backspace at the start of the first Block of a document does nothing either', precedent: 'EtherPK', before: '- |What do beans climb? [[Flashcard]]\n  - poles', key: 'Backspace', after: '- |What do beans climb? [[Flashcard]]\n  - poles' },
        { rule: 'Delete at the end of a Question whose marker ends it does nothing: the answer is another field', precedent: 'EtherPK', before: '- What do beans climb?| [[Flashcard]]\n  - poles', key: 'Delete', after: '- What do beans climb?| [[Flashcard]]\n  - poles' },
    ]
    for (const row of rows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const editor = question(row.before)
            const refusals = collectRefusals(editor)
            editor.key(row.key)
            expect(editor.fixture()).toBe(row.after)
            expect(refusals).toEqual([])
        })
    }

    it('words typed at the end of a line the hidden marker ends go before the marker, where the caret is drawn (EtherPK)', () => {
        const editor = question('- How tall do bean [[Flashcard]]|\n  - poles')
        editor.type('s?')
        expect(editor.fixture()).toBe('- How tall do beans?| [[Flashcard]]\n  - poles')
    })

    // The Question draws only the words (Editor Content Rules → The Question field, 2026-12-08): a key
    // that acts on a line or a Block has nothing to act on there, so it does nothing and says nothing,
    // as such a key does in a text field. It is consumed, so it reaches neither the dialog nor the page
    // behind (Ctrl+Shift+Enter once submitted Create a Flashcard).
    const blockKeys: { key: string; what: string }[] = [
        { key: 'Mod-Shift-Enter', what: 'makes no task' },
        { key: 'Mod-.', what: 'folds nothing' },
        { key: 'Mod-Shift-.', what: 'opens no block menu' },
        { key: 'Alt-ArrowUp', what: 'moves no Block up' },
        { key: 'Alt-ArrowDown', what: 'moves no Block down' },
        { key: 'Alt-Shift-ArrowUp', what: 'moves no Block up' },
        { key: 'Alt-Shift-ArrowDown', what: 'moves no Block down' },
        { key: 'Mod-Enter', what: 'starts no line after the Block' },
    ]
    for (const { key, what } of blockKeys) {
        it(`${key} in the Question ${what}, says nothing, and is kept from the dialog (EtherPK; a text field)`, () => {
            const before = '- Kitchen\n  - Peas\n  - What do beans| climb? [[Flashcard]]\n    - poles\n  - Leeks'
            const editor = question(before)
            const refusals = collectRefusals(editor)
            expect(editor.key(key)).toBe(true)
            expect(editor.fixture()).toBe(before)
            expect(refusals).toEqual([])
        })
    }

    // Tab and Shift+Tab in a field of one line are focus keys, as in a text input (UI Interaction
    // Quality, rule 8): the editor leaves them unhandled, so the browser moves the keyboard to the next
    // control or the one before, and the Question never traps it.
    for (const key of ['Tab', 'Shift-Tab']) {
        it(`${key} in the Question is left to the browser, which moves the keyboard out of the field; nothing is written or said (EtherPK; a text field)`, () => {
            const before = '- Kitchen\n  - Peas\n  - What do beans| climb? [[Flashcard]]\n    - poles\n  - Leeks'
            const editor = question(before)
            const refusals = collectRefusals(editor)
            expect(editor.key(key)).toBe(false)
            expect(editor.fixture()).toBe(before)
            expect(refusals).toEqual([])
        })
    }

    it('Tab in the Answer, an editor of several Blocks, still indents a Block (Logseq)', () => {
        const editor = editorFixture('- What do beans climb? [[Flashcard]]\n  - poles\n  - ca|nes', { extensions: [lineAnchor(), shownRange(blockPartRange('nested', blockPartNames({ nested: 'Answer' }).nested))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        expect(editor.key('Tab')).toBe(true)
        expect(editor.fixture()).toBe('- What do beans climb? [[Flashcard]]\n  - poles\n    - ca|nes')
    })

    it('the Answer, an editor of several Blocks, keeps the block keys: Alt+Down moves a Block (Logseq)', () => {
        const editor = editorFixture('- What do beans climb? [[Flashcard]]\n  - po|les\n  - canes', { extensions: [lineAnchor(), shownRange(blockPartRange('nested', blockPartNames({ nested: 'Answer' }).nested))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        editor.key('Alt-ArrowDown')
        expect(editor.fixture()).toBe('- What do beans climb? [[Flashcard]]\n  - canes\n  - po|les')
    })

    // Select All in the Question selects the words the person sees, never the hidden bullet or the
    // hidden marker at its ends, so Backspace then clears the words as in a text field (2026-12-08).
    it('Mod-a in the Question selects only the words shown (EtherPK; a text field)', () => {
        const editor = question('- What do beans| climb? [[Flashcard]]\n  - poles')
        editor.key('Mod-a')
        expect(editor.fixture()).toBe('- «What do beans climb?» [[Flashcard]]\n  - poles')
    })

    it('Mod-a then Backspace in the Question clears the words, keeps the hidden marker, and says nothing (EtherPK; a text field)', () => {
        const editor = question('- What do beans| climb? [[Flashcard]]\n  more words\n  - poles')
        const refusals = collectRefusals(editor)
        editor.key('Mod-a')
        editor.key('Backspace')
        expect(editor.fixture()).toBe('- | [[Flashcard]]\n  - poles')
        expect(refusals).toEqual([])
    })

    it('Mod-a in a Question with no hidden marker selects from after the hidden bullet to the end (EtherPK; Create a Flashcard)', () => {
        const editor = editorFixture('- What do| beans climb?', { extensions: [oneBlock(() => {}), lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        editor.key('Mod-a')
        expect(editor.fixture()).toBe('- «What do beans climb?»')
    })
    it('Delete at the visible end of a first line that a hidden marker ends joins the Continuation Line below, wherever the caret sits beside the marker (EtherPK)', () => {
        const before = question('- What do beans| [[Flashcard]]\n  climb\n  - poles')
        before.key('Delete')
        const after = question('- What do beans [[Flashcard]]|\n  climb\n  - poles')
        after.key('Delete')
        expect(before.text()).toBe(after.text())
        expect(before.text().split('\n')[0]).toContain('climb')
    })

    it('words typed over the whole Question replace its words and keep the marker after them (EtherPK)', () => {
        const editor = question('- What do beans climb? [[Flashcard]]|\n  - poles\n- Kitchen')
        editor.key('Mod-a')
        editor.type('Why?')
        expect(editor.fixture()).toBe('- Why?| [[Flashcard]]\n  - poles\n- Kitchen')
    })

    it('words pasted with a line break before the marker keep the marker on the first line (EtherPK)', () => {
        const editor = question('- What do |climb? [[Flashcard]]\n  - poles')
        editor.paste('beans\nand peas ')
        expect(editor.fixture()).toBe('- What do beans and peas |climb? [[Flashcard]]\n  - poles')
    })

    it("a field's button that writes the whole empty Question, its bullet with it, leaves one bullet (EtherPK; Use the selected words)", () => {
        const editor = editorFixture('- |', { extensions: [oneBlock(() => {}), lineAnchor(), shownRange(blockPartRange('own', blockPartNames({ own: 'Question' }).own))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        editor.dispatch(editor.state.update({ changes: { from: 0, to: 2, insert: '- Garden guide page 1' }, selection: { anchor: 21 }, userEvent: 'input.type' }))
        expect(editor.fixture()).toBe('- Garden guide page 1|')
    })

    it('a cut of words either side of the marker keeps the marker (EtherPK)', () => {
        const editor = question('- What do «beans [[Flashcard]] climb»?\n  - poles')
        editor.cut()
        expect(editor.fixture()).toBe('- What do | [[Flashcard]]?\n  - poles')
    })

    it("another member's edit to the marker stands: only the person's own keys go around it (EtherPK)", () => {
        const editor = question('- What do beans climb? [[Flashcard]]|\n  - poles')
        const from = editor.text().indexOf(' [[Flashcard]]')
        editor.dispatch(editor.state.update({ changes: { from, to: from + ' [[Flashcard]]'.length }, annotations: EXTERNAL.of(true) }))
        expect(editor.text()).toBe('- What do beans climb?\n  - poles')
    })
})


// A selection a drag carries past the top of a part editor (the owner's report of 2026-12-08: in the
// Answer, a drag from the end of a Block's text, left along it and on up past the field's top, put the
// head before the line's indentation, and the caret was drawn left of the bullet's dot). The part's
// guard clamps an end it carries in from a hidden line to where the caret clamp would put it: a text
// range keeps its ends in the Block's text, as it does in a tab, and a range reaching another Block is
// whole Blocks, as the block snap makes it.
describe('a dragged selection kept in the part shown (ADR 0021, Editor Content Rules → Showing part of a document)', () => {
    /** An editor showing the Answer of the Flashcard on line 1 of `doc`, with a drag from `anchor` to `head`. */
    function dragged(doc: string, anchor: number, head: number) {
        const editor = editorFixture(doc.replace('Two parts', 'Two| parts'), { extensions: [lineAnchor(), shownRange(blockPartRange('nested', blockPartNames({ nested: 'Answer' }).nested))] })
        editor.dispatch(editor.state.update({ effects: anchorLine.of(0) }))
        editor.dispatch(editor.state.update({ selection: EditorSelection.single(anchor, head), userEvent: 'select.pointer' }))
        return editor.state.selection.main
    }
    const one = '- What do beans climb? [[Flashcard]]\n  - Two parts brown\n- Kitchen'
    const line2 = one.indexOf('  - Two')
    const words2 = line2 + '  - '.length
    const end2 = one.indexOf('\n- Kitchen')

    it('a drag from the end of an Answer’s only Block, on up past the top, keeps its head in the Block’s text (Logseq)', () => {
        // The drag's head is above the field, on the hidden line before the part.
        const selection = dragged(one, end2, 5)
        expect(selection.anchor).toBe(end2)
        expect(selection.head).toBe(words2)
    })

    it('a drag that ends in the margin of the first line shown keeps its head in the Block’s text too (Logseq)', () => {
        const selection = dragged(one, end2, line2)
        expect(selection.head).toBe(words2)
    })

    it('a drag from the first of two Blocks on up past the top selects both Blocks whole, as it selects the whole Flashcard in a tab (Logseq; block selection)', () => {
        const two = '- What do beans climb? [[Flashcard]]\n  - Two parts brown\n  - Turn it weekly\n- Kitchen'
        const end3 = two.indexOf('\n- Kitchen')
        const selection = dragged(two, two.indexOf('\n  - Turn'), 5)
        expect(selection.head).toBe(line2)
        expect(selection.anchor).toBe(end3)
    })
})

// ── Editor Content Rules → Rendered fences and Inline Math → What is inline maths ──────────────
// Pandoc's rule for `$…$`, so a line with two prices on it stays text. `shows` writes each span the
// scan finds as ⟦tex⟧ in place of its `$…$`. The publisher reads a line with the same scan.
describe('what is inline maths', () => {
    const shows = (line: string): string => {
        let out = line
        for (const span of scanInlineMath(line).reverse()) out = `${out.slice(0, span.from)}⟦${span.tex}⟧${out.slice(span.to)}`
        return out
    }
    const rows: { rule: string; precedent: Rule['precedent']; line: string; shows: string }[] = [
        { rule: 'a formula between two dollars is maths', precedent: 'Pandoc', line: '- the energy is $E=mc^2$ here', shows: '- the energy is ⟦E=mc^2⟧ here' },
        { rule: 'two prices on one line stay text', precedent: 'Pandoc', line: '- The seeds cost $0.40 per packet, and the shed cost $10 last spring', shows: '- The seeds cost $0.40 per packet, and the shed cost $10 last spring' },
        { rule: 'a dollar with a space after it opens nothing', precedent: 'Pandoc', line: '- costs $ 5 and $x$', shows: '- costs $ 5 and ⟦x⟧' },
        { rule: 'a dollar with a space before it closes nothing', precedent: 'Pandoc', line: '- a $x $ b', shows: '- a $x $ b' },
        { rule: 'a dollar with a digit after it closes nothing', precedent: 'Pandoc', line: '- $20,000 and $30,000', shows: '- $20,000 and $30,000' },
        { rule: 'a price left open does not stop maths later on the line', precedent: 'Pandoc', line: '- $5 then $x$', shows: '- $5 then ⟦x⟧' },
        { rule: 'punctuation may follow the closing dollar', precedent: 'Pandoc', line: '- so $x$, then $y$.', shows: '- so ⟦x⟧, then ⟦y⟧.' },
        { rule: 'the maths ends at the first dollar after it', precedent: 'Pandoc', line: '- $a$b$', shows: '- ⟦a⟧b$' },
        { rule: 'an escaped dollar is text', precedent: 'CommonMark', line: '- costs \\$5 and $x$', shows: '- costs \\$5 and ⟦x⟧' },
        { rule: 'a dollar in inline code is code', precedent: 'CommonMark', line: '- `$x$` and $y$', shows: '- `$x$` and ⟦y⟧' },
        { rule: 'two dollars together are text: display maths is a math fence', precedent: 'EtherPK', line: '- $$x$$ and $$', shows: '- $$x$$ and $$' },
        { rule: 'a dollar touching another is text, the pair it would close included', precedent: 'EtherPK', line: '- $a$$b$', shows: '- $a$$b$' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(shows(row.line)).toBe(row.shows)
        })
    }
})

// ── Editor Content Rules → Rendered fences and Inline Math → What is inline maths ──────────────
// Inline maths is opaque, as code is (EtherPK Format version 4): a wikilink inside a formula is part
// of it, so the editor draws no link there, whether the formula shows or its source does, and the
// same line read once whole and once as it is typed gives the same links.
describe('inline maths is opaque', () => {
    const links = (editor: HeadlessEditor): string[] => analysisFor(editor.state).wikilinks.map((segment) => segment.wikilink.concept)
    it('a wikilink inside inline maths is no link (EtherPK)', () => {
        expect(links(editorFixture('- the sum $[[Garden]] + 2$ and [[Kitchen]]|'))).toEqual(['Kitchen'])
    })
    it('a wikilink typed into inline maths is no link once the maths closes (EtherPK)', () => {
        const editor = editorFixture('- the sum $[[Garden]] + 2|')
        expect(links(editor)).toEqual(['Garden'])
        editor.type('$')
        expect(links(editor)).toEqual([])
    })
    it('a wikilink between two prices is a link (Pandoc)', () => {
        expect(links(editorFixture('- costs $5 at [[Garden]] and $10|'))).toEqual(['Garden'])
    })
})

// ── Editor Content Rules → Tables → Text in a cell ────────────────────────────────────────────────
// A table Add row below wrote is padded to its widest cells (`buildTable`). Text typed into one of
// its cells takes the cell's own padding first, so the row's pipes stay under the others', and a
// cell left wider or narrower than its lined-up column lines the column up again as the caret
// leaves it. A table written without padding keeps its own spacing.
describe('a padded table stays lined up as its cells are typed in', () => {
    const PADDED = ['| Crop    | Sow   | Rows |', '| ------- | ----- | ---- |', '| Beans   | April | 2    |', '|         | ¦      |      |', '| Carrots | March | 4    |', '', 'after'].join('\n')
    const grid = (doc: string) => editorFixture(doc, { caret: '¦', extensions: [markdownTableAugmentation()] })
    const lines = (editor: HeadlessEditor) => editor.text().split('\n')

    it("text typed into a cell takes the cell's padding first (EtherPK)", () => {
        const editor = grid(PADDED)
        editor.type('Kale')
        expect(lines(editor)[3]).toBe('|         | Kale  |      |')
    })

    it('a cell left wider than its lined-up column lines the column up again (EtherPK)', () => {
        const editor = grid(PADDED)
        for (const char of 'Kale sprouts') editor.type(char)
        expect(lines(editor)[3]).toBe('|         | Kale sprouts |      |')
        editor.select(editor.text().indexOf('after'))
        expect(lines(editor).slice(0, 5)).toEqual([
            '| Crop    | Sow          | Rows |',
            '| ------- | ------------ | ---- |',
            '| Beans   | April        | 2    |',
            '|         | Kale sprouts |      |',
            '| Carrots | March        | 4    |',
        ])
    })

    it('a cell left narrower than its lined-up column is padded again as the caret leaves it (EtherPK)', () => {
        const editor = grid(PADDED.replace('| Beans   | April |', '| Beans   | April¦ |').replace('|         | ¦      |', '|         |       |'))
        editor.key('Backspace')
        editor.key('Backspace')
        expect(lines(editor)[2]).toBe('| Beans   | Apr | 2    |')
        editor.select(editor.text().indexOf('after'))
        expect(lines(editor)[2]).toBe('| Beans   | Apr   | 2    |')
    })

    it('a table written without padding keeps its spacing (EtherPK)', () => {
        const editor = grid(['| Crop | Sow |', '| --- | --- |', '| Beans | April¦ |', '', 'after'].join('\n'))
        editor.type('s')
        editor.select(editor.text().indexOf('after'))
        expect(editor.text()).toBe(['| Crop | Sow |', '| --- | --- |', '| Beans | Aprils |', '', 'after'].join('\n'))
    })
})

// ── Editor Content Rules → The caret a document opens with ────────────────────────────────────────
// A document opens with its caret somewhere, at its top or where it was left, though nobody placed it
// there. That caret reveals nothing until a caret is placed: by a click, a key or typing, or by the
// app showing something the person asked for (a Search result). So the first line of a page opens
// drawn, and a read-only file's table at the top stays its grid.
describe('a caret nobody placed reveals nothing (EtherPK)', () => {
    const PAGE = '¦- **Beans** go in the [[Garden]]\n- the second line'
    const opened = (doc: string, extensions: Extension[] = []) => editorFixture(doc, { caret: '¦', extensions: [revealPlacedCaretOnly(), ...extensions] })
    const shown = (editor: HeadlessEditor) => [...revealedLines(editor.state)]
    const tables = (state: EditorState): (boolean | 'text')[] =>
        analysisFor(state).tables.map((table) => {
            const from = state.doc.line(table.startLine + 1).from + table.headerStart
            let grid: boolean | 'text' = 'text'
            for (const source of state.facet(EditorView.decorations)) {
                if (typeof source === 'function') continue
                source.between(from, from, (_from, _to, deco) => {
                    const widget = (deco.spec as { widget?: { editable?: unknown; table?: unknown } }).widget
                    if (widget && typeof widget.editable === 'boolean' && widget.table) grid = widget.editable
                })
            }
            return grid
        })

    it('the caret a document opens with reveals no line', () => {
        expect(shown(opened(PAGE))).toEqual([])
    })

    it('a caret placed by a click or a key reveals its line', () => {
        const editor = opened(PAGE)
        editor.select(2)
        expect(shown(editor)).toEqual([1])
    })

    it('typing at the caret a document opens with reveals its line', () => {
        const editor = opened('- **Beans** go in the [[Garden]]¦')
        expect(shown(editor)).toEqual([])
        editor.type('s')
        expect(shown(editor)).toEqual([1])
    })

    it('a caret the app restores, or text arriving from the store, places no caret', () => {
        const editor = opened(PAGE)
        editor.dispatch(editor.state.update({ selection: { anchor: 40 }, annotations: Transaction.addToHistory.of(false) }))
        editor.dispatch(editor.state.update({ changes: { from: editor.state.doc.length, insert: '\n- a third' }, annotations: [EXTERNAL.of(true), Transaction.addToHistory.of(false)] }))
        expect(shown(editor)).toEqual([])
    })

    it('a caret the app places to show a result reveals its line', () => {
        const editor = opened(PAGE)
        editor.dispatch(editor.state.update({ selection: { anchor: 40 }, annotations: [Transaction.addToHistory.of(false), caretPlaced.of(true)] }))
        expect(shown(editor)).toEqual([2])
    })

    it("a read-only file's table at its top stays a grid as the file opens, and shows its text once a caret is placed on it", () => {
        const TABLE = '| Crop | Sow |\n| --- | --- |\n| Beans | April |\n\n- water the beans'
        const editor = opened(`¦${TABLE}`, [markdownTableAugmentation(), readOnlyFile()])
        expect(tables(editor.state)).toEqual([false])
        editor.select(3)
        expect(tables(editor.state)).toEqual(['text'])
    })

    it("a read-only file's table at its top stays a grid as its text arrives", () => {
        const editor = opened('¦', [markdownTableAugmentation(), readOnlyFile(), textArriving(true)])
        editor.dispatch(editor.state.update({ changes: { from: 0, insert: '| Crop | Sow |\n| --- | --- |\n| Beans | April |' }, annotations: EXTERNAL.of(true) }))
        expect(tables(editor.state)).toEqual([false])
        editor.dispatch(editor.state.update(endTextWait()))
        expect(tables(editor.state)).toEqual([false])
    })
})

describe('Dragging a Block (Editor Content Rules → Dragging a Block)', () => {
    /** The page after dropping the Blocks rooted at 0-based `roots` on `slot`, or the page unchanged. */
    const drop = (before: string, roots: number[], slot: BranchSlot) => {
        const editor = editorFixture(before)
        const tr = moveBlocksTransaction(editor.state, roots, slot)
        if (tr) editor.dispatch(tr)
        return editor.fixture()
    }
    const rows: { rule: string; precedent: string; before: string; roots: number[]; slot: BranchSlot; after: string }[] = [
        { rule: 'a Block dropped above a bullet lands before it, at its depth', precedent: 'Logseq', before: '- a|\n- b\n  - c', roots: [0], slot: { before: 2 }, after: '- b\n  - |a\n  - c' },
        { rule: 'a Block dropped as a child goes one level deeper, its children with it', precedent: 'Logseq', before: '- a|\n  - a1\n- b', roots: [0], slot: { firstChildOf: 2 }, after: '- b\n  - |a\n    - a1' },
        { rule: 'a Block dropped after an ancestor climbs out of the list', precedent: 'Logseq', before: '- a\n  - b|\n- c', roots: [1], slot: { after: 2 }, after: '- a\n- c\n- |b' },
        { rule: 'a Block Selection moves whole, in its order', precedent: 'Logseq', before: '- a|\n- b\n- c', roots: [0, 1], slot: { firstChildOf: 2 }, after: '- c\n  - |a\n  - b' },
        { rule: 'a drop inside the dragged Block moves nothing', precedent: 'Logseq', before: '- a|\n  - b\n- c', roots: [0], slot: { firstChildOf: 1 }, after: '- a|\n  - b\n- c' },
        { rule: 'a bullet-shaped line in code is nowhere to land', precedent: 'EtherPK', before: '- a|\n```\n- x\n```', roots: [0], slot: { after: 2 }, after: '- a|\n```\n- x\n```' },
    ]
    for (const row of rows) {
        it(`${row.rule} (${row.precedent})`, () => {
            expect(drop(row.before, row.roots, row.slot)).toBe(row.after)
        })
    }

    it('a drop is one step of Undo (EtherPK)', () => {
        const editor = editorFixture('- a|\n  - a1\n- b')
        editor.dispatch(moveBlocksTransaction(editor.state, [0], { after: 2 })!)
        editor.key('Mod-z')
        expect(editor.text()).toBe('- a\n  - a1\n- b')
    })
})

// ── Editor Content Rules → A Node on a Mind Map ───────────────────────────────────────────────
// A Mind Map's Node editor is a field of one Block (ADR 0224) with a second line (the owner's choice
// of 2026-12-11): Enter moves on to the next Node, and Shift+Enter adds a Continuation Line, as it
// does in a document. The Node's written id (ADR 0238) is hidden there and stays last on the Node's
// own line, whatever is broken off it or joined onto it.
describe('a Node being typed in on a Mind Map (Editor Content Rules → A Node on a Mind Map)', () => {
    /** `key` pressed in a Node's editor, set up in the live order (`node-editor-fixture.ts`): the text it leaves, and how often it moved on. */
    function pressNode(before: string, key: string): { after: string; movedOn: number } {
        let movedOn = 0
        const editor = nodeEditor(before, () => (movedOn += 1))
        for (const each of key.split(' ')) pressNodeKey(editor, each)
        return { after: editor.fixture(), movedOn }
    }
    const rows: Array<Rule & { movedOn: number }> = [
        { rule: 'Shift+Enter at the end of the words starts a second line of the Node', precedent: 'Logseq', before: '- Beans|', key: 'Shift-Enter', after: '- Beans\n  |', movedOn: 0 },
        { rule: 'Shift+Enter among the words takes the rest to the second line', precedent: 'Logseq', before: '- Runner |beans', key: 'Shift-Enter', after: '- Runner \n  |beans', movedOn: 0 },
        { rule: 'Shift+Enter on a second line adds a third', precedent: 'Logseq', before: '- Beans\n  sown in May|', key: 'Shift-Enter', after: '- Beans\n  sown in May\n  |', movedOn: 0 },
        { rule: 'Shift+Enter over a selection replaces it with the line break, as in a document', precedent: 'Logseq', before: '- Ru«nn»er beans', key: 'Shift-Enter', after: '- Ru\n  |er beans', movedOn: 0 },
        { rule: 'Shift+Enter over a selection on a second line breaks that line', precedent: 'Logseq', before: '- Beans ^b2n6d\n  s«ow»n in May', key: 'Shift-Enter', after: '- Beans ^b2n6d\n  s\n  |n in May', movedOn: 0 },
        { rule: 'Shift+Enter at the end of the words keeps the written id last on the Node’s own line', precedent: 'EtherPK', before: '- Beans| ^b2n6d', key: 'Shift-Enter', after: '- Beans ^b2n6d\n  |', movedOn: 0 },
        { rule: 'Shift+Enter among the words takes the rest down and leaves the id where it was', precedent: 'EtherPK', before: '- Runner |beans ^b2n6d', key: 'Shift-Enter', after: '- Runner  ^b2n6d\n  |beans', movedOn: 0 },
        { rule: 'Shift+Enter in a Node with no words yet keeps the bullet its own space before the id', precedent: 'EtherPK', before: '- |^b2n6d', key: 'Shift-Enter', after: '-  ^b2n6d\n  |', movedOn: 0 },
        { rule: 'Shift+Enter over a selection that takes in the id replaces the words and keeps the id', precedent: 'EtherPK', before: '- Run«ner beans ^b2n6d»', key: 'Shift-Enter', after: '- Run ^b2n6d\n  |', movedOn: 0 },
        { rule: 'Shift+Enter over a selection that runs into the second line leaves the rest of that line under the Node', precedent: 'EtherPK', before: '- Run«ner ^b2n6d\n  be»ans', key: 'Shift-Enter', after: '- Run ^b2n6d\n  |ans', movedOn: 0 },
        { rule: 'Shift+Enter over a selection that takes in the bullet’s own mark breaks after the mark, and the Node stays a bullet', precedent: 'EtherPK', before: '»- «', key: 'Shift-Enter', after: '- \n  |', movedOn: 0 },
        { rule: 'Backspace at the start of the second line joins its words before the id', precedent: 'EtherPK', before: '- Runner  ^b2n6d\n  |beans', key: 'Backspace', after: '- Runner |beans ^b2n6d', movedOn: 0 },
        { rule: 'Delete at the end of the first line’s words joins the second line before the id', precedent: 'EtherPK', before: '- Runner | ^b2n6d\n  beans', key: 'Delete', after: '- Runner |beans ^b2n6d', movedOn: 0 },
        { rule: 'Backspace at the start of a second line with no words takes the line away', precedent: 'EtherPK', before: '- Beans ^b2n6d\n  |', key: 'Backspace', after: '- Beans| ^b2n6d', movedOn: 0 },
        { rule: 'Shift+Enter then Backspace leaves the Node as it was', precedent: 'EtherPK', before: '- Run|ner beans ^b2n6d', key: 'Shift-Enter Backspace', after: '- Run|ner beans ^b2n6d', movedOn: 0 },
        { rule: 'Shift+Enter, Undo, Redo leaves the caret on the new line', precedent: 'EtherPK', before: '- Run|ner beans ^b2n6d', key: 'Shift-Enter Mod-z Mod-y', after: '- Run ^b2n6d\n  |ner beans', movedOn: 0 },
        { rule: 'Backspace at the start of a code block under the Node’s words does nothing: its fence never joins the words', precedent: 'EtherPK', before: '- see ^b2n6d\n  |```js\n  let a = 1\n  ```', key: 'Backspace', after: '- see ^b2n6d\n  |```js\n  let a = 1\n  ```', movedOn: 0 },
        { rule: 'Delete at the end of the words over a code block does nothing', precedent: 'EtherPK', before: '- see| ^b2n6d\n  ```js\n  let a = 1\n  ```', key: 'Delete', after: '- see| ^b2n6d\n  ```js\n  let a = 1\n  ```', movedOn: 0 },
        { rule: 'Enter moves on to the next Node and writes nothing, on the first line', precedent: 'EtherPK', before: '- Run|ner beans ^b2n6d', key: 'Enter', after: '- Run|ner beans ^b2n6d', movedOn: 1 },
        { rule: 'Enter moves on to the next Node and writes nothing, on the second line', precedent: 'EtherPK', before: '- Beans ^b2n6d\n  sown| in May', key: 'Enter', after: '- Beans ^b2n6d\n  sown| in May', movedOn: 1 },
    ]
    for (const row of rows) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const { after, movedOn } = pressNode(row.before, row.key)
            expect(after).toBe(row.after)
            expect(movedOn).toBe(row.movedOn)
        })
    }

    it('words typed over a selection that runs from the first line into the second leave the id on the first, and the caret after the words (EtherPK)', () => {
        const editor = nodeEditor('- Ru«nner ^b2n6d\n  be»ans')
        for (const letter of 'abc') editor.type(letter)
        expect(editor.fixture()).toBe('- Ruabc| ^b2n6d\n  ans')
        // To the end of the second line: nothing is left of it, and no empty line stays.
        const whole = nodeEditor('- Ru«nner ^b2n6d\n  beans»')
        whole.type('x')
        expect(whole.fixture()).toBe('- Rux| ^b2n6d')
        // Across a line between the two: it goes, and the rest of the last line stays under the Node.
        const three = nodeEditor('- Ru«nner ^b2n6d\n  sown in May\n  be»ans')
        three.type('x')
        expect(three.fixture()).toBe('- Rux| ^b2n6d\n  ans')
        // Pasted over it, the same.
        const pasted = nodeEditor('- Ru«nner ^b2n6d\n  be»ans')
        pasted.paste('peas')
        expect(pasted.fixture()).toBe('- Rupeas| ^b2n6d\n  ans')
    })

    it('a selection from the end of the words into the second line is deleted, typed over and cut as any other (EtherPK)', () => {
        // Found in review: the change starts where the id starts, and was dropped whole as one that would break the id.
        const select = () => {
            const editor = nodeEditor('- Beans| ^b2n6d\n  beans')
            editor.dispatch(editor.state.update({ selection: { anchor: '- Beans'.length, head: '- Beans ^b2n6d\n  be'.length } }))
            return editor
        }
        const deleted = select()
        deleted.key('Backspace')
        expect(deleted.fixture()).toBe('- Beans| ^b2n6d\n  ans')
        const typed = select()
        typed.type('!')
        expect(typed.fixture()).toBe('- Beans!| ^b2n6d\n  ans')
        const cut = select()
        cut.cut()
        expect(cut.fixture()).toBe('- Beans| ^b2n6d\n  ans')
    })

    it('a join made any other way than the two keys never puts words after the id (EtherPK)', () => {
        // The line break after the id's line deleted as a keyboard's own delete would: refused, the Node stays two lines.
        const editor = nodeEditor('- Beans| ^b2n6d\n  beans')
        const end = '- Beans ^b2n6d'.length
        editor.dispatch(editor.state.update({ changes: { from: end, to: end + 3 }, userEvent: 'delete.backward' }))
        expect(editor.text()).toBe('- Beans ^b2n6d\n  beans')
        // Text dragged to the end of the id's line goes before the id.
        editor.dispatch(editor.state.update({ changes: { from: end, insert: 'Runner ' }, userEvent: 'move.drop' }))
        expect(editor.text()).toBe('- BeansRunner  ^b2n6d\n  beans')
    })

    it('Shift+Enter on a line of a code block under the Node is the code block’s own, also on a code line that reads as a bullet with an id (EtherPK)', () => {
        const editor = nodeEditor('- see ^b2n6d\n  ```md\n  - co|de ^k3j9a\n  ```')
        pressNodeKey(editor, 'Shift-Enter')
        expect(editor.text().split('\n')[0]).toBe('- see ^b2n6d')
        expect(editor.text()).toContain('^k3j9a')
        expect(editor.text().split('\n').filter((line) => line.includes('^k3j9a'))).toHaveLength(1)
    })

    it('a line break pasted is a space, as in any field of one Block (EtherPK)', () => {
        const editor = nodeEditor('- Runner | ^b2n6d')
        editor.paste('beans\n  and peas')
        expect(editor.text()).toBe('- Runner beans and peas ^b2n6d')
    })

    it('a field of one Block with no second line still moves on at Shift+Enter, at the caret and over a selection (EtherPK; a text field)', () => {
        for (const before of ['- Beans|', '- Be«an»s']) {
            let movedOn = 0
            const editor = editorFixture(before, { extensions: [oneBlock(() => (movedOn += 1))] })
            editor.key('Shift-Enter')
            expect(editor.fixture()).toBe(before)
            expect(movedOn).toBe(1)
        }
    })
})

// ── Editor Content Rules → A Mind Map's page as a document ────────────────────────────────────
// A written id (` ^k3j9a`, ADR 0238) names its bullet to the page's Mind Map Block, and is drawn as a
// pill. What is typed after the pill joins the block's words, so the id still ends its line.
describe('a written id on a page that is a Mind Map (Editor Content Rules → A Mind Map’s page as a document)', () => {
    const MAP = '---\nmindmap: true\n---\n'
    const editor = (body: string) => editorFixture(MAP + body, { caret: '¦', extensions: [writtenIdAugmentation()] })
    const body = (made: HeadlessEditor) => made.fixture({ caret: '¦' }).slice(MAP.length)
    /** The page with `key` pressed. */
    const editorKey = (text: string, key: string) => {
        const made = editor(text)
        made.key(key)
        return made
    }
    /** Type as the live input handlers see it: after a pill, the id's own rule takes the text first. */
    const type = (made: HeadlessEditor, text: string) => {
        const spec = typedBeforeId(made.state, made.head(), made.head(), text)
        if (spec) made.dispatch(made.state.update(spec))
        else made.type(text)
    }

    it('text typed after the pill joins the words before it (EtherPK)', () => {
        const made = editor('- Beans ^b2n6d¦')
        type(made, '!')
        expect(body(made)).toBe('- Beans!¦ ^b2n6d')
        type(made, '?')
        expect(body(made)).toBe('- Beans!?¦ ^b2n6d')
    })

    it('on a block with no words, text typed goes before the id, with a space of its own (EtherPK)', () => {
        const made = editor('- ^b2n6d¦')
        type(made, 'Peas')
        expect(body(made)).toBe('- Peas¦ ^b2n6d')
    })

    it('Enter after the pill makes the next block, and the id stays on its own (Logseq)', () => {
        const made = editor('- Beans ^b2n6d¦\n- Peas')
        made.key('Enter')
        expect(body(made)).toBe('- Beans ^b2n6d\n- ¦\n- Peas')
    })

    it('a page that is not a Mind Map is typed in as written (EtherPK)', () => {
        const made = editorFixture('- Beans ^b2n6d¦', { caret: '¦', extensions: [writtenIdAugmentation()] })
        type(made, '!')
        expect(made.text()).toBe('- Beans ^b2n6d!')
    })

    // A join puts the joined words where it puts them on any page, and the id after them: the caret
    // is at the join, and the map's records still find the Node. A Node's own editor joins the same way.
    const joins: Rule[] = [
        { rule: 'at the start of the block under one with an id joins its words before the id', precedent: 'EtherPK', before: '- Beans ^b2n6d\n- ¦Peas', key: 'Backspace', after: '- Beans¦Peas ^b2n6d' },
        { rule: 'after the pill joins the next block’s words before the id', precedent: 'EtherPK', before: '- Beans ^b2n6d¦\n- Peas', key: 'Delete', after: '- Beans¦Peas ^b2n6d' },
        { rule: 'joining two blocks that both have an id keeps both, in order, after the words', precedent: 'EtherPK', before: '- Beans ^b2n6d\n- ¦Peas ^k3j9a', key: 'Backspace', after: '- Beans¦Peas ^b2n6d ^k3j9a' },
        { rule: 'after the pill, with an id on the next block too, keeps both in order', precedent: 'EtherPK', before: '- Beans ^b2n6d¦\n- Peas ^k3j9a', key: 'Delete', after: '- Beans¦Peas ^b2n6d ^k3j9a' },
        { rule: 'onto a block with an id and no words leaves the joined words before the id, which keeps its space', precedent: 'EtherPK', before: '- ^b2n6d\n- ¦Peas', key: 'Backspace', after: '- ¦Peas ^b2n6d' },
        { rule: 'joining a block with an id and no words adds its id to the run', precedent: 'EtherPK', before: '- Beans ^b2n6d\n- ¦^k3j9a', key: 'Backspace', after: '- Beans¦ ^b2n6d ^k3j9a' },
        { rule: 'at the start of a second line of the block joins its words before the id', precedent: 'EtherPK', before: '- Beans ^b2n6d\n  ¦sown in May', key: 'Backspace', after: '- Beans¦sown in May ^b2n6d' },
        { rule: 'joining a block with an id onto the second line of the block above adds its id to that block’s run', precedent: 'EtherPK', before: '- Beans ^b2n6d\n  sown in May\n- ¦Peas ^k3j9a', key: 'Backspace', after: '- Beans ^b2n6d ^k3j9a\n  sown in May¦Peas' },
        { rule: 'at the end of a block’s second line joins the next block the same way', precedent: 'EtherPK', before: '- Beans ^b2n6d\n  sown in May¦\n- Peas ^k3j9a', key: 'Delete', after: '- Beans ^b2n6d ^k3j9a\n  sown in May¦Peas' },
        { rule: 'over a selection from after the pill into the next block joins what is left before the id', precedent: 'EtherPK', before: '- Beans ^b2n6d«\n- Pe»as', key: 'Backspace', after: '- Beans¦as ^b2n6d' },
        // Found by the property test: the heal after the delete closes up the spaces after the mark, the id's own space among them, and the id was then taken for deleted.
        { rule: 'over the line break under a block with an id and no words joins its second line before the id', precedent: 'EtherPK', before: '- Peas ^b2n6d\n  -  ^k3j9a«\n    »sown in May', key: 'Backspace', after: '- Peas ^b2n6d¦\n  - sown in May ^k3j9a' },
        { rule: 'over a selection that takes in the id deletes it with the words: the person’s own delete', precedent: 'EtherPK', before: '- Be«ans ^b2n6d\n- Pe»as', key: 'Backspace', after: '- Be¦as' },
        { rule: 'onto the second line of a block with no words puts the id after the bullet’s mark, never inside it', precedent: 'EtherPK', before: '- \n  sown\n- ¦Peas ^k3j9a', key: 'Backspace', after: '-  ^k3j9a\n  sown¦Peas' },
        { rule: 'onto the second line of a task with no words puts the id after the checkbox', precedent: 'EtherPK', before: '- [ ] \n  sown\n- ¦Peas ^k3j9a', key: 'Backspace', after: '- [ ]  ^k3j9a\n  sown¦Peas' },
        { rule: 'a join then Undo puts back both blocks in one step', precedent: 'EtherPK', before: '- Beans ^b2n6d\n- ¦Peas', key: 'Backspace Mod-z', after: '- Beans ^b2n6d\n- ¦Peas' },
        { rule: 'a join, Undo, then Redo joins again with the id last', precedent: 'EtherPK', before: '- Beans ^b2n6d\n- ¦Peas', key: 'Backspace Mod-z Mod-y', after: '- Beans¦Peas ^b2n6d' },
    ]
    for (const row of joins) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            const made = editor(row.before)
            for (const key of row.key.split(' ')) made.key(key)
            expect(body(made)).toBe(row.after)
        })
    }

    it('text pasted or dropped after the pill joins the words before it, and what follows a line break pasted goes to the next line (EtherPK)', () => {
        const pasted = editor('- Beans ^b2n6d¦')
        pasted.paste(' and peas')
        expect(body(pasted)).toBe('- Beans and peas¦ ^b2n6d')
        const dropped = editor('- Beans ^b2n6d¦')
        dropped.paste(' and peas', 'input.drop')
        expect(body(dropped)).toBe('- Beans and peas¦ ^b2n6d')
        // The pasted text's own id joins the run, after the words.
        const named = editor('- Beans ^b2n6d¦')
        named.paste(' and peas ^k3j9a')
        expect(body(named)).toBe('- Beans and peas ^b2n6d ^k3j9a¦')
        // The paste rules place the lines as on any page (the first joins the words, the rest are blocks under it), and the id then ends its line.
        const lines = editor('- Beans ^b2n6d¦\n- Shed')
        lines.paste('and peas\n- Kale')
        expect(body(lines)).toBe('- Beansand peas ^b2n6d\n  - Kale¦\n- Shed')
    })

    it('text pasted on a block with an id and no words brings the id the space it needs (EtherPK)', () => {
        const made = editor('- ¦^b2n6d')
        made.paste('Peas')
        expect(body(made)).toBe('- Peas¦ ^b2n6d')
    })

    it('words typed over a selection that runs from after the pill into the next block go before the id (EtherPK)', () => {
        const made = editor('- Beans ^b2n6d«\n- Pe»as')
        made.type('x')
        expect(body(made)).toBe('- Beansx¦as ^b2n6d')
    })

    it('the map’s own edits, another device’s and a word being composed are left as they are (EtherPK)', () => {
        const end = MAP.length + '- Beans ^b2n6d'.length
        for (const userEvent of [undefined, 'mindmap.edit', 'input.type.compose']) {
            const made = editor('- Beans ^b2n6d¦')
            made.dispatch(made.state.update({ changes: { from: end, insert: 'x' }, userEvent }))
            expect(made.text().slice(MAP.length)).toBe('- Beans ^b2n6dx')
        }
    })

    it('a bullet’s mark deleted leaves its id on its line as text: the mark typed again makes it the block’s id again (EtherPK)', () => {
        const made = editor('- Beans ^b2n6d\n  «- »Peas ^k3j9a')
        made.key('Backspace')
        expect(body(made)).toBe('- Beans ^b2n6d\n  ¦Peas ^k3j9a')
    })

    // A bullet that holds one thing only (a code block's opening line, a picture, a task's Comments
    // bullet) carries no id. A block joined onto a second line of one joins as on any page, and its id
    // stays on that line as text: the same key on a page that is not a Mind Map gives the same text.
    const noIdBullets: Rule[] = [
        { rule: 'joins onto the line under a code block as on any page, and the code block’s opening line takes no id', precedent: 'EtherPK', before: '- ```js\n  code\n  ```\n  after\n- ¦Peas ^k3j9a', key: 'Backspace', after: '- ```js\n  code\n  ```\n  after¦Peas ^k3j9a' },
        { rule: 'at the end of the line under a code block joins the next block the same way', precedent: 'EtherPK', before: '- ```js\n  code\n  ```\n  after¦\n- Peas ^k3j9a', key: 'Delete', after: '- ```js\n  code\n  ```\n  after¦Peas ^k3j9a' },
        { rule: 'joins onto the second line of a picture’s bullet as on any page, and the picture stays a picture', precedent: 'EtherPK', before: '- ![Beds](../assets/beds.png)\n  caption\n- ¦Peas ^k3j9a', key: 'Backspace', after: '- ![Beds](../assets/beds.png)\n  caption¦Peas ^k3j9a' },
        { rule: 'joins onto a comment as on any page, and the Comments bullet takes no id', precedent: 'EtherPK', before: '- [ ] Task\n  - Comments\n    said so\n  - ¦Peas ^k3j9a', key: 'Backspace', after: '- [ ] Task\n  - Comments\n    said so¦Peas ^k3j9a' },
    ]
    for (const row of noIdBullets) {
        it(`${row.key}: ${row.rule} (${row.precedent})`, () => {
            expect(body(editorKey(row.before, row.key))).toBe(row.after)
            expect(press(row.before, row.key, { caret: '¦', extensions: [writtenIdAugmentation()] })).toBe(row.after)
        })
    }

    it('a selection cut from the line under a code block into a block with an id leaves both code blocks paired (EtherPK)', () => {
        const made = editor('- ```js\n  code\n  ```\n  after«\n- »Peas ^k3j9a\n- ```\n  more\n  ```')
        made.cut()
        expect(body(made)).toBe('- ```js\n  code\n  ```\n  after¦Peas ^k3j9a\n- ```\n  more\n  ```')
    })

    it('an edit that would make an id’s own bullet a code block’s opening line, a picture or a Comments bullet, with the id in the middle of it, is refused (EtherPK)', () => {
        const fence = editor('- ^b2n6d¦')
        fence.paste('```')
        expect(body(fence)).toBe('- ^b2n6d¦')
        const picture = editor('- ^b2n6d¦')
        picture.paste('![Beds](../assets/beds.png)')
        expect(body(picture)).toBe('- ^b2n6d¦')
        const before = editor('- ¦^b2n6d')
        before.paste('![Beds](../assets/beds.png)')
        expect(body(before)).toBe('- ¦^b2n6d')
        // A picture's bullet joined onto a block with an id and no words: the key does nothing.
        expect(body(editorKey('- ^b2n6d\n- ¦![Beds](../assets/beds.png)', 'Backspace'))).toBe('- ^b2n6d\n- ¦![Beds](../assets/beds.png)')
    })

    it('on a page that is not a Mind Map a join is the join of any two blocks (EtherPK)', () => {
        const options = { caret: '¦', extensions: [writtenIdAugmentation()] }
        expect(press('- Beans ^b2n6d\n- ¦Peas', 'Backspace', options)).toBe('- Beans ^b2n6d¦Peas')
        expect(press('- Beans ^b2n6d¦\n- Peas ^k3j9a', 'Delete', options)).toBe('- Beans ^b2n6d¦Peas ^k3j9a')
        expect(press('---\ntitle: Garden\n---\n- Beans ^b2n6d\n- ¦Peas', 'Backspace', options)).toBe('---\ntitle: Garden\n---\n- Beans ^b2n6d¦Peas')
    })
})
