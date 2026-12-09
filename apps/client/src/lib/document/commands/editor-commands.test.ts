import { foldedRanges } from '@codemirror/language'
import type { Extension, Transaction, TransactionSpec } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { isTextFile } from '../view/text-file-facet'
import { setActiveEditorView } from '../active-editor'
import { setActiveGraphSettings } from '../active-graph-settings'
import { DEFAULT_FONT_SIZE, getEditorFontSize, setEditorFontSize } from '../editor-font'
import { closeAssetPicker, getAssetPickerState } from '../view/asset-picker'
import { openDateCalendar } from '../view/augmentations/date-calendar'
import { rankCommandMenu } from '../view/augmentations/slash-complete-core'
import { commandMenuOpen, slashCompletion } from '../view/augmentations/slash-complete'
import { setActiveProtectionStatus } from '../protection/active-protection'
import { isProtectedDocumentFacet } from '../view/augmentations/protected-fence'
import { tableSizePicker, tableSizePickerState } from '../view/augmentations/table-size-picker'
import { markdownTableAugmentation } from '../view/augmentations/markdown-table'
import { analysisFor } from '../view/analysis/editor-analysis'
import { tableDrawnAsGrid } from '../view/table-cell'
import { type HeadlessEditor, editorFixture } from '../view/testing/editor-state-fixture'

import {
    commandMenuItemsInOrder,
    createCommandRegistry,
    createContributionRegistry,
    listCommandBarItems,
    listCommandMenuItems,
    listContextMenuItems,
    registerCommandMenuItem,
    setActiveContributionRegistry,
} from '../../surface'
import { getNotices, resetNotices } from '#lib/activity/notices.js'
import { clientIconNames } from '../../surface/icons'

import { isSpellCheckEnabled, setSpellCheckEnabled } from '../spell-check-preference'
import { registerEditorCommands, slashInsertText } from './editor-commands'

/** A headless editor as the active view: the Commands only read `state` and call `dispatch`. */
function activate(ed: HeadlessEditor): () => void {
    const view = {
        get state() {
            return ed.state
        },
        dispatch: (spec: TransactionSpec) => ed.dispatch(ed.state.update(spec)),
    } as unknown as EditorView
    setActiveEditorView(view)
    return () => setActiveEditorView(null)
}

describe('slashInsertText (Command Bar slash button)', () => {
    it('inserts a bare "/" at the start of a line', () => {
        expect(slashInsertText('')).toBe('/')
    })

    it('inserts a bare "/" right after whitespace (already a word boundary)', () => {
        expect(slashInsertText(' ')).toBe('/')
        expect(slashInsertText('\t')).toBe('/')
    })

    it('prepends a space when the caret sits right after a word char', () => {
        // The common mobile case: finishing "Lunch" then tapping the slash button.
        expect(slashInsertText('h')).toBe(' /')
        expect(slashInsertText(')')).toBe(' /')
    })
})

describe('registerEditorCommands — asset.upload', () => {
    it('registers the command, a Command Menu item, and a Command Bar button', () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(commands, contributions)

        expect(commands.has('asset.upload')).toBe(true)

        const menu = listCommandMenuItems(contributions, { inTable: false, tableInsertable: true, bodyWritable: true })
        const upload = menu.find((i) => i.id === 'asset.upload')
        expect(upload).toMatchObject({ command: 'asset.upload', group: 'Insert' })
        expect(upload?.keywords).toContain('image')

        const bar = listCommandBarItems(contributions)
        expect(bar.find((b) => b.id === 'asset.upload')?.command).toBe('asset.upload')

        teardown()
        expect(commands.has('asset.upload')).toBe(false)
    })
})

// The Question field (Editor Content Rules → The Question field, 2026-12-08): its `/` menu offers the
// rows that write words, and its Command Bar keeps only the buttons that do, with the rest off.
describe('registerEditorCommands — the Question field', () => {
    it('offers the rows that write words at the caret, and no table, code block or file', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const ids = listCommandMenuItems(contributions, { inTable: false, tableInsertable: true, bodyWritable: true, partOfDocument: true, wordsOnly: true }).map((item) => item.id)
        expect([...ids].sort()).toEqual(['date.pick', 'date.today', 'date.tomorrow', 'date.yesterday', 'editor.bold', 'editor.highlight', 'editor.italic'])
        teardown()
    })

    it('keeps the bar’s buttons that write words or undo them, and the font size; every button about a line or a Block is off there', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const words = listCommandBarItems(contributions).filter((item) => item.writesWords === true).map((item) => item.id)
        expect([...words].sort()).toEqual(['editor.insertWikilinkClose', 'editor.insertWikilinkOpen', 'editor.openCommandMenu', 'editor.redo', 'editor.undo', 'editor.zoomIn', 'editor.zoomOut'])
        teardown()
    })
})

describe('registerEditorCommands — mobile wikilink shortcuts', () => {
    it('registers open and close bracket commands near the start of the Command Bar', () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(commands, contributions)

        expect(commands.has('editor.insertWikilinkOpen')).toBe(true)
        expect(commands.has('editor.insertWikilinkClose')).toBe(true)
        // The bullet toggle comes first after the slash, then the wikilink pair, Outdent and Indent,
        // the task toggle, and undo and redo: the strip scrolls on a phone, and buried among the
        // block ops these were off-screen exactly when someone was shaping an outline, on a task,
        // or had just made a mistake.
        const fixed = listCommandBarItems(contributions).filter((b) => !b.contextualGroup)
        expect(fixed.slice(0, 10)).toMatchObject([
            { command: 'editor.openCommandMenu' },
            { command: 'editor.toggleBullet', icon: 'bullet', label: 'Block', bulletToggleOnly: true, pressed: 'bullet' },
            { command: 'editor.insertWikilinkOpen', label: 'Insert [[' },
            { command: 'editor.insertWikilinkClose', label: 'Insert ]]' },
            { command: 'editor.outdent', outlinerOnly: true },
            { command: 'editor.indent', convertibleOnly: true },
            { command: 'editor.toggleTask', taskToggleOnly: true },
            { command: 'editor.undo', undoOnly: true, writableOnly: true },
            { command: 'editor.redo', redoOnly: true, writableOnly: true },
            { command: 'asset.upload' },
        ])

        teardown()
        expect(commands.has('editor.insertWikilinkOpen')).toBe(false)
        expect(commands.has('editor.insertWikilinkClose')).toBe(false)
    })

    /** Run one bracket Command over a fixture and return the result in fixture notation. */
    async function tap(fixture: string, id: string): Promise<string> {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture(fixture)
        const deactivate = activate(ed)
        try {
            await commands.execute(id)
            return ed.fixture()
        } finally {
            deactivate()
            teardown()
        }
    }

    it('over a selection either button makes the whole wikilink at once and keeps the word selected', async () => {
        // The wrap key's decision on a phone (ADR 0077): where two presses of `[` end, so the
        // completion opens on the word. The closing button wraps too, because a selection is fiddly
        // to make on a phone and replacing it with `]]` is never what was wanted.
        expect(await tap('- the «fox» jumped', 'editor.insertWikilinkOpen')).toBe('- the [[«fox»]] jumped')
        expect(await tap('- the «fox» jumped', 'editor.insertWikilinkClose')).toBe('- the [[«fox»]] jumped')
        expect(await tap('# How «Garden Shed» fits', 'editor.insertWikilinkOpen')).toBe('# How [[«Garden Shed»]] fits')
        // `]]` over the word `[[` has just enclosed finishes the link rather than stacking a layer.
        expect(await tap('- the [[«fox»]] jumped', 'editor.insertWikilinkClose')).toBe('- the [[fox]]| jumped')
    })

    it('with nothing selected the buttons type their brackets, as before', async () => {
        expect(await tap('- the fox|', 'editor.insertWikilinkOpen')).toBe('- the fox[[|')
        expect(await tap('- the [[fox|', 'editor.insertWikilinkClose')).toBe('- the [[fox]]|')
    })

    it('a selection the wrap rule refuses (across lines, in the frontmatter) is typed over, as before', async () => {
        expect(await tap('one «two\nthree» four', 'editor.insertWikilinkOpen')).toBe('one [[| four')
        expect(await tap('---\ntitle: «x»\n---\n', 'editor.insertWikilinkOpen')).toBe('---\ntitle: [[|\n---\n')
    })
})

describe('registerEditorCommands — table edits inside a bullet', () => {
    async function run(fixture: string, id: string, arg?: unknown): Promise<string> {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        // `^` marks the caret: `|` is a table cell boundary here.
        const ed = editorFixture(fixture, { caret: '^' })
        const deactivate = activate(ed)
        try {
            await commands.execute(id, arg)
            return ed.text()
        } finally {
            deactivate()
            teardown()
        }
    }

    it("rewrites a bullet's table after its marker, with the rows at the content column", async () => {
        const out = await run('- | a | b |\n  | - | - |\n  | 1 | 2^ |', 'table.addRow')
        expect(out).toBe(['- | a   | b   |', '  | --- | --- |', '  | 1   | 2   |', '  |     |     |'].join('\n'))
    })

    it('keeps a task marker in place and still indents the rows to the content column', async () => {
        const out = await run('- [ ] | a | b |\n  | - | - |\n  | 1^ | 2 |', 'table.format')
        expect(out).toBe(['- [ ] | a   | b   |', '  | --- | --- |', '  | 1   | 2   |'].join('\n'))
    })

    it('leaves a plain table at its own indent', async () => {
        const out = await run('  | a | b |\n  | - | - |\n  | 1^ | 2 |', 'table.format')
        expect(out).toBe(['  | a   | b   |', '  | --- | --- |', '  | 1   | 2   |'].join('\n'))
    })

    /** Run a table edit and return the document with `^` at the caret. */
    async function runWithCaret(fixture: string, id: string): Promise<string> {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture(fixture, { caret: '^' })
        const deactivate = activate(ed)
        try {
            await commands.execute(id)
            return ed.fixture()
        } finally {
            deactivate()
            teardown()
        }
    }

    it('leaves the caret in the same cell after an edit, at the start of its content', async () => {
        // Add column after column 0: the caret stays in column 0 of its row.
        expect(await runWithCaret('| a | b |\n| - | - |\n| 1^ | 2 |', 'table.addColumn')).toBe(
            ['| a   |     | b   |', '| --- | --- | --- |', '| ^1   |     | 2   |'].join('\n'),
        )
        // Add row below the caret's row: the caret stays on its row.
        expect(await runWithCaret('| a | b |\n| - | - |\n| 1 | 2^ |', 'table.addRow')).toBe(
            ['| a   | b   |', '| --- | --- |', '| 1   | ^2   |', '|     |     |'].join('\n'),
        )
        // On the header (even with the placeholder selected) the caret stays on the header.
        expect(await runWithCaret('| «a» | b |\n| - | - |\n| 1 | 2 |', 'table.addColumn')).toBe(
            ['| ^a   |     | b   |', '| --- | --- | --- |', '| 1   |     | 2   |'].join('\n'),
        )
    })

    it('moves the caret to the nearest cell when its own is removed', async () => {
        expect(await runWithCaret('| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4^ |', 'table.removeRow')).toBe(
            ['| a   | b   |', '| --- | --- |', '| 1   | ^2   |'].join('\n'),
        )
        expect(await runWithCaret('| a | b |\n| - | - |\n| 1 | 2^ |', 'table.removeColumn')).toBe(
            ['| a   |', '| --- |', '| ^1   |'].join('\n'),
        )
        expect(await runWithCaret('| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4^ |', 'table.removeRowsAbove')).toBe(
            ['| a   | b   |', '| --- | --- |', '| 3   | ^4   |'].join('\n'),
        )
        expect(await runWithCaret('| a | b | c |\n| - | - | - |\n| 1 | 2 | 3^ |', 'table.removeColumnsLeft')).toBe(
            ['| c   |', '| --- |', '| ^3   |'].join('\n'),
        )
    })

    it('refuses to insert a table inside a table, where a header would read as more rows', async () => {
        const out = await run('| a | b |\n| - | - |\n| 1^ | 2 |', 'table.insert', { cols: 1, rows: 1 })
        expect(out).toBe('| a | b |\n| - | - |\n| 1 | 2 |')
    })
})

describe('registerEditorCommands — table.insert', () => {
    function activate(ed: HeadlessEditor): () => void {
        const view = {
            get state() {
                return ed.state
            },
            dispatch: (spec: TransactionSpec) => ed.dispatch(ed.state.update(spec)),
        } as unknown as EditorView
        setActiveEditorView(view)
        return () => setActiveEditorView(null)
    }

    async function insert(fixture: string, arg?: unknown): Promise<HeadlessEditor> {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture(fixture, { caret: '^', extensions: [tableSizePicker()] })
        const deactivate = activate(ed)
        try {
            await commands.execute('table.insert', arg)
            return ed
        } finally {
            deactivate()
            teardown()
        }
    }

    it('bare, opens the Table Size Picker at the caret and writes nothing yet', async () => {
        const ed = await insert('- ^')
        expect(tableSizePickerState(ed.state)).toEqual({ pos: 2, size: { cols: 3, rows: 2 } })
        expect(ed.text()).toBe('- ')
    })

    it("given a size, makes an empty bullet's content a table of that size (the mobile screenshot case)", async () => {
        const ed = await insert('- ^', { cols: 2, rows: 1 })
        expect(ed.text()).toBe(['- | Column 1 | Column 2 |', '  | -------- | -------- |', '  |          |          |'].join('\n'))
        expect(ed.state.sliceDoc(ed.state.selection.main.from, ed.state.selection.main.to)).toBe('Column 1')
    })

    it('appends below a non-empty bullet as a continuation, at the content column', async () => {
        const ed = await insert('- no^te', { cols: 1, rows: 1 })
        expect(ed.text()).toBe(['- note', '  | Column 1 |', '  | -------- |', '  |          |'].join('\n'))
    })

    it('refuses in fenced code and frontmatter', async () => {
        expect((await insert('```\ncode^\n```', { cols: 1, rows: 1 })).text()).toBe('```\ncode\n```')
        expect((await insert('---\ntitle: x^\n---\nbody', { cols: 1, rows: 1 })).text()).toBe('---\ntitle: x\n---\nbody')
    })

    it('registers a fixed Insert button and a contextual table group on the Command Bar', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const bar = listCommandBarItems(contributions)
        expect(bar.find((b) => b.id === 'table.insert')).toMatchObject({ tableInsertOnly: true, writableOnly: true })
        expect(bar.filter((b) => b.contextualGroup === 'table').map((b) => b.id)).toEqual([
            'table.addRow',
            'table.addColumn',
            'table.removeRow',
            'table.removeColumn',
        ])
        expect(bar.find((b) => b.id === 'table.removeRow')?.tableRowOnly).toBe(true)
        expect(bar.find((b) => b.id === 'table.removeColumn')?.tableMultiColumnOnly).toBe(true)
        // The group sorts directly after the slash button, so it is on screen without scrolling.
        expect(bar.slice(0, 5).map((b) => b.id)).toEqual([
            'editor.openCommandMenu',
            'table.addRow',
            'table.addColumn',
            'table.removeRow',
            'table.removeColumn',
        ])
        teardown()
    })

    it('the Command Menu offers Table only where a table can be inserted', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const ids = (tableInsertable: boolean) =>
            listCommandMenuItems(contributions, { inTable: !tableInsertable, tableInsertable, bodyWritable: true }).map((i) => i.id)
        expect(ids(true)).toContain('table.insert')
        expect(ids(false)).not.toContain('table.insert')
        teardown()
    })
})

describe('registerEditorCommands — a locked Protected Document', () => {
    /** The session accessor as the workspace sets it: readable or not. */
    function session(readable: boolean): () => void {
        setActiveProtectionStatus({ reasonAt: () => 'locked', isReadable: () => readable, requestUnlock() {}, lockNow() {} })
        return () => setActiveProtectionStatus(null)
    }

    async function run(id: string, readable: boolean, fixture = '---\ntitle: x^\n---\n'): Promise<string> {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture(fixture, {
            caret: '^',
            extensions: [isProtectedDocumentFacet.of(() => true)],
        })
        const restore = session(readable)
        const deactivate = activate(ed)
        try {
            await commands.execute(id)
            return ed.text()
        } finally {
            deactivate()
            restore()
            teardown()
        }
    }

    it('the editing Commands no-op while locked, even with the caret in the typeable frontmatter', async () => {
        for (const id of [
            'editor.insertWikilinkOpen',
            'editor.insertWikilinkClose',
            'date.today',
            'date.yesterday',
            'date.tomorrow',
            'editor.insertCodeBlock',
            'table.insert',
            // Would make the frontmatter line a bullet.
            'editor.indent',
            'editor.toggleBullet',
            'editor.toggleTask',
            'editor.undo',
            'editor.redo',
        ]) {
            expect(await run(id, false), id).toBe('---\ntitle: x\n---\n')
        }
    })

    it('the same Commands run once the document is readable again', async () => {
        expect(await run('editor.insertWikilinkOpen', true)).toBe('---\ntitle: x[[\n---\n')
    })

    it('the bullet toggle leaves a body line alone while locked, and makes it a bullet once readable', async () => {
        // On a body line, so it is the lock and not the frontmatter that refuses.
        expect(await run('editor.toggleBullet', false, '---\ntitle: x\n---\nbody^')).toBe('---\ntitle: x\n---\nbody')
        expect(await run('editor.toggleBullet', true, '---\ntitle: x\n---\nbody^')).toBe('---\ntitle: x\n---\n- body')
    })

    it('the bracket buttons leave a selected word alone while locked, and wrap it once readable', async () => {
        const fixture = '---\ntitle: t\n---\n- the fox jumped'
        const selected = fixture.replace('fox', '«fox»')
        expect(await run('editor.insertWikilinkOpen', false, selected)).toBe(fixture)
        expect(await run('editor.insertWikilinkClose', false, selected)).toBe(fixture)
        expect(await run('editor.insertWikilinkOpen', true, selected)).toBe(fixture.replace('fox', '[[fox]]'))
    })

    it('every Command Bar button that writes to the body is writableOnly, the slash button included; fold and zoom are not', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const bar = listCommandBarItems(contributions)
        const gated = bar.filter((b) => b.writableOnly).map((b) => b.id)
        const open = bar.filter((b) => !b.writableOnly).map((b) => b.id)
        expect(gated).toEqual([
            'editor.openCommandMenu',
            'table.addRow',
            'table.addColumn',
            'table.removeRow',
            'table.removeColumn',
            'task.bar.priority',
            'task.bar.status',
            'task.bar.due',
            'editor.toggleBullet',
            'editor.insertWikilinkOpen',
            'editor.insertWikilinkClose',
            'editor.outdent',
            'editor.indent',
            'editor.toggleTask',
            'editor.undo',
            'editor.redo',
            'asset.upload',
            'table.insert',
            'editor.moveUp',
            'editor.moveDown',
        ])
        // The task menu writes nothing itself; its rows check the document as a right-click's do.
        expect(open).toEqual(['task.bar.menu', 'editor.toggleFold', 'editor.zoomOut', 'editor.zoomIn'])
        teardown()
    })

    it('the Command Menu keeps only the rows that write to no document when the body is not writable', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const ids = (ctx: { inTable: boolean; tableInsertable: boolean; bodyWritable: boolean }) => listCommandMenuItems(contributions, ctx).map((i) => i.id)
        // Search reads; Find and replace reads the frontmatter and says why it cannot replace;
        // Reset workspace touches the Layout; spell check is a device preference. None of them
        // writes into the locked body.
        expect(ids({ inTable: true, tableInsertable: false, bodyWritable: false })).toEqual([
            'search.open',
            'document.findReplace',
            'editor.spellCheckOff',
            'workspace.reset',
        ])
        expect(ids({ inTable: false, tableInsertable: true, bodyWritable: true })).toContain('asset.upload')
        teardown()
    })
})

describe('registerEditorCommands — spell check', () => {
    const everywhere = { inTable: false, tableInsertable: true, bodyWritable: true }

    it('toggles the device preference and says so, since nothing on screen may change', async () => {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        try {
            setSpellCheckEnabled(true)
            await commands.execute('editor.toggleSpellCheck')
            expect(isSpellCheckEnabled()).toBe(false)
            expect(getNotices().map((n) => n.text)).toEqual(['Spell check off for this device'])

            // A second toggle replaces the first notice rather than stacking under it.
            await commands.execute('editor.toggleSpellCheck')
            expect(isSpellCheckEnabled()).toBe(true)
            expect(getNotices().map((n) => n.text)).toEqual(['Spell check on for this device'])
        } finally {
            setSpellCheckEnabled(true)
            resetNotices()
            teardown()
        }
    })

    it('offers the Command Menu row that changes the current state, on a locked document too', async () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(commands, contributions)
        const rows = (ctx = everywhere) =>
            listCommandMenuItems(contributions, ctx).filter((i) => i.id.startsWith('editor.spellCheck'))
        try {
            setSpellCheckEnabled(true)
            expect(rows().map((r) => r.title)).toEqual(['Spell check: turn off'])
            expect(rows({ ...everywhere, bodyWritable: false }).map((r) => r.id)).toEqual(['editor.spellCheckOff'])
            expect(rows()[0].keywords).toEqual(expect.arrayContaining(['spelling', 'spellcheck']))

            // The row does what its title says, even run from a menu opened before the state changed.
            const turnOff = rows()[0]
            await commands.execute(turnOff.command, turnOff.args)
            expect(isSpellCheckEnabled()).toBe(false)
            await commands.execute(turnOff.command, turnOff.args)
            expect(isSpellCheckEnabled()).toBe(false)

            expect(rows().map((r) => r.title)).toEqual(['Spell check: turn on'])
            await commands.execute(rows()[0].command, rows()[0].args)
            expect(isSpellCheckEnabled()).toBe(true)
        } finally {
            setSpellCheckEnabled(true)
            resetNotices()
            teardown()
        }
    })
})

/**
 * A headless editor as the active view, recording every transaction it dispatches. `lineBlockAt`
 * is the one layout read `toggleFold` makes; without line wrapping a block is its line.
 */
function activateRecording(ed: HeadlessEditor): { transactions: Transaction[]; deactivate: () => void } {
    const transactions: Transaction[] = []
    const view = {
        get state() {
            return ed.state
        },
        dispatch: (...specs: TransactionSpec[]) => {
            const tr = ed.state.update(...specs)
            transactions.push(tr)
            ed.dispatch(tr)
        },
        lineBlockAt: (pos: number) => ed.state.doc.lineAt(pos),
    } as unknown as EditorView
    setActiveEditorView(view)
    return { transactions, deactivate: () => setActiveEditorView(null) }
}

/** Run one Command over a fixture with `|` at the caret; returns the editor and what it dispatched. */
async function runCommand(fixture: string, id: string, arg?: unknown, extensions: Extension[] = []) {
    const commands = createCommandRegistry()
    const teardown = registerEditorCommands(commands, createContributionRegistry())
    const ed = editorFixture(fixture, { extensions })
    const { transactions, deactivate } = activateRecording(ed)
    try {
        await commands.execute(id, arg)
        return { ed, transactions }
    } finally {
        deactivate()
        teardown()
    }
}

describe('registerEditorCommands — the block, format and history Commands', () => {
    it('indent and outdent move a bullet a level in and out', async () => {
        expect((await runCommand('- Garden\n- water the beans|', 'editor.indent')).ed.fixture()).toBe('- Garden\n  - water the beans|')
        expect((await runCommand('- Garden\n  - water the beans|', 'editor.outdent')).ed.fixture()).toBe('- Garden\n- water the beans|')
    })

    it('in the Text Editor, indent, outdent and move act on the lines as text, and the outliner’s own do nothing', async () => {
        const text = [isTextFile.of(true)]
        const run = async (fixture: string, id: string) => (await runCommand(fixture, id, undefined, text)).ed.text()
        expect(await run('beds:\n- beans|', 'editor.indent')).toBe('beds:\n  - beans')
        expect(await run('beds:\n    beans|', 'editor.outdent')).toBe('beds:\n  beans')
        // One line moves, not the branch a bullet would take with it.
        expect(await run('- beans|\n  - peas\n- leeks', 'editor.moveDown')).toBe('  - peas\n- beans\n- leeks')
        expect(await run('beds:\n- beans|', 'editor.moveUp')).toBe('- beans\nbeds:')
        for (const id of ['editor.toggleTask', 'editor.toggleBullet']) expect(await run('beans|', id)).toBe('beans')
    })

    it('move up and move down swap a bullet with its neighbour', async () => {
        expect((await runCommand('- Garden\n- Kitchen|', 'editor.moveUp')).ed.text()).toBe('- Kitchen\n- Garden')
        expect((await runCommand('- Garden|\n- Kitchen', 'editor.moveDown')).ed.text()).toBe('- Kitchen\n- Garden')
    })

    it('the task toggle makes a bullet a task', async () => {
        expect((await runCommand('- water the beans|', 'editor.toggleTask')).ed.text()).toBe('- [ ] water the beans')
    })

    it('the fold toggle folds a bullet’s children, and needs no writable body', async () => {
        const { ed } = await runCommand('- Garden|\n  - water the beans', 'editor.toggleFold')
        expect(foldedRanges(ed.state).size).toBe(1)
        expect(ed.text()).toBe('- Garden\n  - water the beans')
    })

    it('bold, italic and highlight open an empty pair at the caret', async () => {
        expect((await runCommand('- Garden |', 'editor.bold')).ed.fixture()).toBe('- Garden **|**')
        expect((await runCommand('- Garden |', 'editor.italic')).ed.fixture()).toBe('- Garden *|*')
        expect((await runCommand('- Garden |', 'editor.highlight')).ed.fixture()).toBe('- Garden ==|==')
    })

    it('undo takes back the last edit and redo puts it back', async () => {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture('- Garden|')
        const { deactivate } = activateRecording(ed)
        try {
            ed.type('s')
            expect(ed.text()).toBe('- Gardens')
            await commands.execute('editor.undo')
            expect(ed.text()).toBe('- Garden')
            await commands.execute('editor.redo')
            expect(ed.text()).toBe('- Gardens')
        } finally {
            deactivate()
            teardown()
        }
    })

    it('zoom in and zoom out step the editor font size by one pixel each way', async () => {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        try {
            setEditorFontSize(DEFAULT_FONT_SIZE)
            await commands.execute('editor.zoomIn')
            expect(getEditorFontSize()).toBe(DEFAULT_FONT_SIZE + 1)
            await commands.execute('editor.zoomOut')
            await commands.execute('editor.zoomOut')
            expect(getEditorFontSize()).toBe(DEFAULT_FONT_SIZE - 1)
        } finally {
            setEditorFontSize(DEFAULT_FONT_SIZE)
            teardown()
        }
    })

    it('with no editor focused, the editor Commands do nothing and do not throw', async () => {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        setActiveEditorView(null)
        try {
            for (const id of ['editor.indent', 'editor.toggleFold', 'editor.openCommandMenu', 'date.today', 'table.addRow', 'table.insert']) {
                await expect(commands.execute(id), id).resolves.toBeUndefined()
            }
        } finally {
            teardown()
        }
    })
})

describe('registerEditorCommands — the slash button', () => {
    it('types a bare slash at the start of a line', async () => {
        expect((await runCommand('- Garden\n|', 'editor.openCommandMenu')).ed.fixture()).toBe('- Garden\n/|')
        expect((await runCommand('|', 'editor.openCommandMenu')).ed.fixture()).toBe('/|')
    })

    it('types a space before the slash right after a word', async () => {
        expect((await runCommand('- Garden|', 'editor.openCommandMenu')).ed.fixture()).toBe('- Garden /|')
    })

    it('types a bare slash after a space', async () => {
        expect((await runCommand('- Garden |', 'editor.openCommandMenu')).ed.fixture()).toBe('- Garden /|')
    })

    it('reads the character before the caret, not after it', async () => {
        expect((await runCommand('- Garden |shed', 'editor.openCommandMenu')).ed.fixture()).toBe('- Garden /|shed')
    })

    it('opens the Command Menu, as a typed slash does', async () => {
        const items = createContributionRegistry()
        registerCommandMenuItem(items, { id: 'garden.agent', title: 'Agent', command: 'garden.agent' })
        setActiveContributionRegistry(items)
        try {
            const { ed } = await runCommand('- Garden|', 'editor.openCommandMenu', undefined, [slashCompletion()])
            expect(commandMenuOpen(ed.state)).toBe(true)
        } finally {
            setActiveContributionRegistry(null)
        }
    })
})

describe('registerEditorCommands — dates and assets', () => {
    it('Today inserts today’s date as a wikilink with the caret after it', async () => {
        const { ed } = await runCommand('- Garden |', 'date.today')
        expect(ed.fixture()).toMatch(/^- Garden \[\[\d{4}-\d{2}-\d{2}\]\]\|$/)
    })

    describe('on a fixed clock', () => {
        // Only Date is faked: the editor fixture's own timers keep running.
        const at = (day: Date) => vi.useFakeTimers({ toFake: ['Date'], now: day })
        afterEach(() => vi.useRealTimers())

        it('Yesterday inserts the day before as a wikilink with the caret after it', async () => {
            at(new Date(2026, 2, 1, 12))
            const { ed } = await runCommand('- Garden |', 'date.yesterday')
            expect(ed.fixture()).toBe('- Garden [[2026-02-28]]|')
        })

        it('Tomorrow inserts the day after as a wikilink with the caret after it', async () => {
            at(new Date(2026, 11, 31, 12))
            const { ed } = await runCommand('- Garden |', 'date.tomorrow')
            expect(ed.fixture()).toBe('- Garden [[2027-01-01]]|')
        })

        it('Today inserts the day the same clock reads', async () => {
            at(new Date(2026, 9, 14, 12))
            const { ed } = await runCommand('- Garden |', 'date.today')
            expect(ed.fixture()).toBe('- Garden [[2026-10-14]]|')
        })
    })

    it('Date Picker opens the calendar at the caret and writes nothing', async () => {
        const { ed, transactions } = await runCommand('- Garden |shed', 'date.pick')
        const effects = transactions.flatMap((tr) => tr.effects).filter((e) => e.is(openDateCalendar))
        expect(effects.map((e) => e.value)).toEqual([{ pos: 9 }])
        expect(ed.text()).toBe('- Garden shed')
    })

    it('Upload asset opens the asset dialog pinned to the caret', async () => {
        try {
            const { ed } = await runCommand('- Garden |shed', 'asset.upload')
            expect(getAssetPickerState()).toMatchObject({ open: true, pos: 9 })
            expect(ed.text()).toBe('- Garden shed')
        } finally {
            closeAssetPicker()
        }
    })
})

describe('registerEditorCommands — code block', () => {
    async function codeBlock(fixture: string, defaultCodeLanguage?: string): Promise<string> {
        setActiveGraphSettings(defaultCodeLanguage ? { defaultCodeLanguage } : {})
        try {
            return (await runCommand(fixture, 'editor.insertCodeBlock')).ed.fixture()
        } finally {
            setActiveGraphSettings({})
        }
    }

    it('makes an empty bullet’s content the opening fence, the body at the content column', async () => {
        expect(await codeBlock('- |')).toBe('- ```\n  |\n  ```')
    })

    it('treats a bullet with only spaces after its marker as empty', async () => {
        expect(await codeBlock('-   |')).toBe('-   ```\n  |\n  ```')
    })

    it('opens the block on a new line below a bullet with content, at the content column', async () => {
        expect(await codeBlock('- Garden|')).toBe('- Garden\n  ```\n  |\n  ```')
    })

    it('fills an empty prose line with the block', async () => {
        expect(await codeBlock('Garden\n|')).toBe('Garden\n```\n|\n```')
    })

    it('replaces a prose line of only spaces with the block at that indent, leaving no spaces behind', async () => {
        expect(await codeBlock('Garden\n  |')).toBe('Garden\n  ```\n  |\n  ```')
        expect(await codeBlock('Garden\n |  ')).toBe('Garden\n   ```\n   |\n   ```')
    })

    it('writes the graph’s default language after the opening fence', async () => {
        expect(await codeBlock('- |', 'python')).toBe('- ```python\n  |\n  ```')
        expect(await codeBlock('Garden|', 'python')).toBe('Garden\n```python\n|\n```')
    })
})

describe('registerEditorCommands \u2014 the Table Grid', () => {
    const column = { kind: 'table-column' as const, concept: 'Garden', header: false, columns: 2, align: 'right' as const, selectedRows: 1, selectedColumns: 1 }
    const row = { kind: 'table-row' as const, concept: 'Garden', header: false, columns: 2, align: null, selectedRows: 1, selectedColumns: 1 }

    function menus() {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        return { rows: (target: Parameters<typeof listContextMenuItems>[1]) => listContextMenuItems(contributions, target), teardown }
    }

    it('a column\u2019s menu adds beside it, aligns it with the one it has ticked, shows the text and removes it', () => {
        const { rows, teardown } = menus()
        const found = rows(column)
        expect(found.map((item) => item.label)).toEqual(['Add column left', 'Add column right', 'Align left', 'Align centre', 'Align right', 'Edit table as text', 'Remove column', 'Delete table'])
        expect(found.filter((item) => item.checked).map((item) => item.label)).toEqual(['Align right'])
        expect(found.filter((item) => item.separatorBefore).map((item) => item.label)).toEqual(['Align left', 'Edit table as text', 'Remove column'])
        expect(found.at(-2)).toMatchObject({ command: 'table.removeColumn', danger: true })
        // The table itself goes from either menu, last, in the danger colour with the removal above it.
        expect(found.at(-1)).toMatchObject({ command: 'table.delete', danger: true, icon: 'trash', separatorBefore: false })
        // The last column a table has is not removed.
        expect(rows({ ...column, columns: 1 }).map((item) => item.label)).not.toContain('Remove column')
        teardown()
    })

    it('a row\u2019s menu adds above and below, shows the text and removes it, and the header\u2019s only adds below', () => {
        const { rows, teardown } = menus()
        expect(rows(row).map((item) => item.label)).toEqual(['Add row above', 'Add row below', 'Edit table as text', 'Remove row', 'Delete table'])
        // The header's menu has no removal above it, so Delete table heads the group.
        expect(rows({ ...row, header: true }).map((item) => item.label)).toEqual(['Add row below', 'Edit table as text', 'Delete table'])
        expect(rows({ ...row, header: true }).at(-1)).toMatchObject({ separatorBefore: true })
        // With a block of cells selected the removal names how many rows or columns it takes.
        expect(rows({ ...row, selectedRows: 3 }).at(-2)?.label).toBe('Remove 3 rows')
        expect(rows({ ...column, columns: 4, selectedColumns: 2 }).at(-2)?.label).toBe('Remove 2 columns')
        expect(rows({ ...column, columns: 2, selectedColumns: 2 }).map((item) => item.command)).not.toContain('table.removeColumn')
        teardown()
    })

    it('Delete table takes the table out of the document, with its lines, and leaves a bullet its marker', async () => {
        const run = async (doc: string) => {
            const commands = createCommandRegistry()
            const teardown = registerEditorCommands(commands, createContributionRegistry())
            const ed = editorFixture(doc, { caret: '^', extensions: [markdownTableAugmentation()] })
            const deactivate = activate(ed)
            await commands.execute('table.delete')
            const out = ed.fixture()
            deactivate()
            teardown()
            return out
        }
        // The caret is left where the table was: at the start of the line that followed it.
        expect(await run('intro\n| a | b |\n| - | - |\n| 1^ | 2 |\nafter')).toBe('intro\n^after')
        expect(await run('intro\n| a^ | b |\n| - | - |')).toBe('intro^')
        expect(await run('| a | b |\n| - | - |\n| 1 | 2^ |')).toBe('^')
        expect(await run('- top\n  - | a | b |\n    | - | - |\n    | 1^ | 2 |\n- next')).toBe('- top\n  - ^\n- next')
        // With the caret in no table there is nothing to delete.
        expect(await run('intro^\n| a | b |\n| - | - |')).toBe('intro^\n| a | b |\n| - | - |')
    })

    it('every row of both menus runs a registered Command and draws an icon the table has, a choice its tick or none', () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(commands, contributions)
        for (const item of [...listContextMenuItems(contributions, column), ...listContextMenuItems(contributions, row)]) {
            expect(commands.has(item.command), item.command).toBe(true)
            // A row that is a choice has the tick in the icon's column when it is the one in force, and nothing there otherwise.
            if (item.checked === undefined || item.icon !== undefined) expect(clientIconNames()).toContain(item.icon)
        }
        teardown()
    })

    it('Edit as text shows the markdown of the table at the caret until the caret leaves it', async () => {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture('intro\n| a | b |\n| - | - |\n| 1^ | 2 |\nafter', { caret: '^', extensions: [markdownTableAugmentation()] })
        const deactivate = activate(ed)
        const table = () => analysisFor(ed.state).tables[0]
        expect(tableDrawnAsGrid(ed.state, table())).toBe(true)

        await commands.execute('table.editAsText')
        expect(tableDrawnAsGrid(ed.state, table())).toBe(false)
        expect(ed.fixture()).toBe('intro\n| a | b |\n| - | - |\n| 1^ | 2 |\nafter')

        ed.select(0)
        expect(tableDrawnAsGrid(ed.state, table())).toBe(true)
        deactivate()
        teardown()
    })

    it('the Command Menu offers the grid\u2019s rows only with the caret in a table', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const ids = (inTable: boolean) => listCommandMenuItems(contributions, { inTable, tableInsertable: !inTable, bodyWritable: true }).map((item) => item.id)
        for (const id of ['table.addRowAbove', 'table.addColumnLeft', 'table.alignLeft', 'table.alignCenter', 'table.alignRight', 'table.editAsText']) {
            expect(ids(true)).toContain(id)
            expect(ids(false)).not.toContain(id)
        }
        teardown()
    })
})

describe('registerEditorCommands — table edits and the caret', () => {
    async function table(fixture: string, id: string): Promise<string> {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture(fixture, { caret: '^' })
        const deactivate = activate(ed)
        try {
            await commands.execute(id)
            return ed.fixture()
        } finally {
            deactivate()
            teardown()
        }
    }

    const rows = (...lines: string[]) => lines.join('\n')

    it('outside a table the table edits leave the document alone', async () => {
        expect(await table('- Garden^', 'table.addRow')).toBe('- Garden^')
    })

    it('an edit the table refuses leaves the table as it was', async () => {
        // Remove row on the header: there is no body row to remove.
        expect(await table('| a^ | b |\n| - | - |\n| 1 | 2 |', 'table.removeRow')).toBe('| a^ | b |\n| - | - |\n| 1 | 2 |')
    })

    it('add column puts the new column after the caret’s own', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1 | 2^ |', 'table.addColumn')).toBe(
            rows('| a   | b   |     |', '| --- | --- | --- |', '| 1   | ^2   |     |'),
        )
    })

    it('add row on the header appends the row at the bottom, the caret staying on the header', async () => {
        expect(await table('| a^ | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |', 'table.addRow')).toBe(
            rows('| ^a   | b   |', '| --- | --- |', '| 1   | 2   |', '| 3   | 4   |', '|     |     |'),
        )
    })

    it('add row on the separator returns the caret to the header', async () => {
        expect(await table('| a | b |\n| - | -^ |\n| 1 | 2 |', 'table.addRow')).toBe(
            rows('| a   | ^b   |', '| --- | --- |', '| 1   | 2   |', '|     |     |'),
        )
    })

    it('add row on a body row inserts the new row directly below it', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1^ | 2 |\n| 3 | 4 |', 'table.addRow')).toBe(
            rows('| a   | b   |', '| --- | --- |', '| ^1   | 2   |', '|     |     |', '| 3   | 4   |'),
        )
        expect(await table('| a | b |\n| - | - |\n| 1 | 2 |\n| 3^ | 4 |\n| 5 | 6 |', 'table.addRow')).toBe(
            rows('| a   | b   |', '| --- | --- |', '| 1   | 2   |', '| ^3   | 4   |', '|     |     |', '| 5   | 6   |'),
        )
    })

    it('add row above puts the new row over the caret\u2019s own and the caret in it', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1 | 2^ |\n| 3 | 4 |', 'table.addRowAbove')).toBe(
            rows('| a   | b   |', '| --- | --- |', '|     | ^    |', '| 1   | 2   |', '| 3   | 4   |'),
        )
    })

    it('add row above does nothing on the header, which a table always has first', async () => {
        expect(await table('| a^ | b |\n| - | - |\n| 1 | 2 |', 'table.addRowAbove')).toBe('| a^ | b |\n| - | - |\n| 1 | 2 |')
    })

    it('add row below puts the new row under the caret\u2019s own and the caret in it, under the header too', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1^ | 2 |\n| 3 | 4 |', 'table.addRowBelow')).toBe(
            rows('| a   | b   |', '| --- | --- |', '| 1   | 2   |', '| ^    |     |', '| 3   | 4   |'),
        )
        expect(await table('| a | b^ |\n| - | - |\n| 1 | 2 |', 'table.addRowBelow')).toBe(
            rows('| a   | b   |', '| --- | --- |', '|     | ^    |', '| 1   | 2   |'),
        )
    })

    it('add column left and right put the new column beside the caret\u2019s own and the caret in it', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1 | 2^ |', 'table.addColumnLeft')).toBe(
            rows('| a   |     | b   |', '| --- | --- | --- |', '| 1   | ^    | 2   |'),
        )
        expect(await table('| a^ | b |\n| - | - |\n| 1 | 2 |', 'table.addColumnRight')).toBe(
            rows('| a   | ^    | b   |', '| --- | --- | --- |', '| 1   |     | 2   |'),
        )
    })

    it('align writes the column\u2019s alignment in its delimiter cell, and the one it has takes it off', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1 | 2^ |', 'table.alignRight')).toBe(rows('| a   | b   |', '| --- | --: |', '| 1   | ^2   |'))
        expect(await table('| a | b |\n| - | - |\n| 1^ | 2 |', 'table.alignCenter')).toBe(rows('| a   | b   |', '| :-: | --- |', '| ^1   | 2   |'))
        expect(await table('| a | b |\n| :- | - |\n| 1^ | 2 |', 'table.alignRight')).toBe(rows('| a   | b   |', '| --: | --- |', '| ^1   | 2   |'))
        expect(await table('| a | b |\n| :- | - |\n| 1^ | 2 |', 'table.alignLeft')).toBe(rows('| a   | b   |', '| --- | --- |', '| ^1   | 2   |'))
    })

    it('remove rows above puts the caret on what is now the first row', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1 | 2 |\n| 3^ | 4 |\n| 5 | 6 |', 'table.removeRowsAbove')).toBe(
            rows('| a   | b   |', '| --- | --- |', '| ^3   | 4   |', '| 5   | 6   |'),
        )
    })

    it('remove rows above on the header keeps every row and the caret on the header', async () => {
        expect(await table('| a | b^ |\n| - | - |\n| 1 | 2 |', 'table.removeRowsAbove')).toBe(
            rows('| a   | ^b   |', '| --- | --- |', '| 1   | 2   |'),
        )
    })

    it('remove rows below keeps the caret’s row and everything above it', async () => {
        expect(await table('| a | b |\n| - | - |\n| 1 | 2 |\n| 3^ | 4 |\n| 5 | 6 |', 'table.removeRowsBelow')).toBe(
            rows('| a   | b   |', '| --- | --- |', '| 1   | 2   |', '| ^3   | 4   |'),
        )
    })

    it('remove columns right keeps the caret’s column and everything left of it', async () => {
        expect(await table('| a | b | c |\n| - | - | - |\n| 1 | 2^ | 3 |', 'table.removeColumnsRight')).toBe(
            rows('| a   | b   |', '| --- | --- |', '| 1   | ^2   |'),
        )
    })
})

describe('registerEditorCommands — command arguments', () => {
    it('a null argument toggles spell check, as a bare call does', async () => {
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        try {
            setSpellCheckEnabled(true)
            await commands.execute('editor.toggleSpellCheck', null)
            expect(isSpellCheckEnabled()).toBe(false)
            // Not a boolean: a toggle too, never a truthy "on".
            await commands.execute('editor.toggleSpellCheck', { enabled: 'yes' })
            expect(isSpellCheckEnabled()).toBe(true)
            await commands.execute('editor.toggleSpellCheck', { enabled: 'yes' })
            expect(isSpellCheckEnabled()).toBe(false)
        } finally {
            setSpellCheckEnabled(true)
            resetNotices()
            teardown()
        }
    })

    it('the turn-on row keeps spell check on when it is on already', async () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(commands, contributions)
        try {
            setSpellCheckEnabled(false)
            const turnOn = listCommandMenuItems(contributions, { inTable: false, tableInsertable: true, bodyWritable: true }).find(
                (i) => i.id === 'editor.spellCheckOn',
            )!
            setSpellCheckEnabled(true)
            await commands.execute(turnOn.command, turnOn.args)
            expect(isSpellCheckEnabled()).toBe(true)
        } finally {
            setSpellCheckEnabled(true)
            resetNotices()
            teardown()
        }
    })

    it('table insert opens the size picker for a null or partial size', async () => {
        for (const arg of [null, { cols: 2 }, { rows: 2 }, { cols: '2', rows: 2 }]) {
            const { ed } = await runCommand('- |', 'table.insert', arg, [tableSizePicker()])
            expect(tableSizePickerState(ed.state), JSON.stringify(arg)).toEqual({ pos: 2, size: { cols: 3, rows: 2 } })
            expect(ed.text()).toBe('- ')
        }
    })
})

describe('registerEditorCommands — what the Command Bar and Command Menu offer', () => {
    /** Commands registered elsewhere that this module's rows run. */
    const external = ['search.open', 'document.findReplace', 'workspace.reset']

    it('every button and row names an icon the Client draws and a Command that exists', () => {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(commands, contributions)
        const icons = new Set(clientIconNames())
        const bar = listCommandBarItems(contributions)
        const menu = commandMenuItemsInOrder(contributions)
        for (const entry of [...bar, ...menu]) {
            expect(icons.has(entry.icon ?? ''), `${entry.id} icon`).toBe(true)
            expect(commands.has(entry.command) || external.includes(entry.command), `${entry.id} command`).toBe(true)
        }
        teardown()
    })

    it('every button has a label, and every row a detail and a group', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        for (const button of listCommandBarItems(contributions)) expect(button.label, button.id).not.toBe('')
        for (const row of commandMenuItemsInOrder(contributions)) {
            expect(row.detail, row.id).toBeTruthy()
            expect(row.group, row.id).toBeTruthy()
        }
        teardown()
    })

    it('the block buttons grey off the outline, and indent only where a line cannot convert', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const bar = new Map(listCommandBarItems(contributions).map((b) => [b.id, b]))
        for (const id of ['editor.outdent', 'editor.moveUp', 'editor.moveDown', 'editor.toggleFold']) {
            expect(bar.get(id)?.outlinerOnly, id).toBe(true)
        }
        expect(bar.get('editor.indent')).toMatchObject({ convertibleOnly: true })
        expect(bar.get('editor.indent')?.outlinerOnly).toBeUndefined()
        teardown()
    })

    it('in a table the Command Menu offers every table edit, and outside one none of them', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const tableRows = (inTable: boolean) =>
            listCommandMenuItems(contributions, { inTable, tableInsertable: !inTable, bodyWritable: true })
                .map((i) => i.id)
                .filter((id) => id.startsWith('table.') && id !== 'table.insert')
        expect(tableRows(true)).toEqual([
            'table.addColumn',
            'table.addRow',
            'table.addRowAbove',
            'table.addColumnLeft',
            'table.alignLeft',
            'table.alignCenter',
            'table.alignRight',
            'table.editAsText',
            'table.format',
            'table.removeRow',
            'table.removeColumn',
            'table.removeRowsAbove',
            'table.removeRowsBelow',
            'table.removeColumnsRight',
            'table.removeColumnsLeft',
            'table.delete',
        ])
        expect(tableRows(false)).toEqual([])
        teardown()
    })

    it('a row is found by the other words a person might type for it', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const all = listCommandMenuItems(contributions, { inTable: false, tableInsertable: true, bodyWritable: true })
        const found = (query: string) => rankCommandMenu(all, query).map((i) => i.id)
        const synonyms: [string, string][] = [
            ['grep', 'search.open'],
            ['match', 'document.findReplace'],
            ['panes', 'workspace.reset'],
            ['dictionary', 'editor.spellCheckOff'],
            ['photo', 'asset.upload'],
            ['now', 'date.today'],
            ['previous', 'date.yesterday'],
            ['next', 'date.tomorrow'],
            ['calendar', 'date.pick'],
            ['strong', 'editor.bold'],
            ['emphasis', 'editor.italic'],
            ['marker', 'editor.highlight'],
            ['snippet', 'editor.insertCodeBlock'],
            ['grid', 'table.insert'],
        ]
        for (const [query, id] of synonyms) expect(found(query), query).toContain(id)
        teardown()
    })

    it('draws the Today row with the picture of today’s journal, the page its link opens', () => {
        const contributions = createContributionRegistry()
        const teardown = registerEditorCommands(createCommandRegistry(), contributions)
        const rows = listCommandMenuItems(contributions, { inTable: false, tableInsertable: true, bodyWritable: true })
        expect(rows.find((row) => row.id === 'date.today')?.icon).toBe('todays-journal')
        // Yesterday and Tomorrow name another day, so they keep the calendar with an arrow.
        expect(rows.find((row) => row.id === 'date.yesterday')?.icon).toBe('yesterday')
        expect(rows.find((row) => row.id === 'date.tomorrow')?.icon).toBe('tomorrow')
        teardown()
    })
})

describe('registerEditorCommands for a Plain Folder', () => {
    function registered(plain: boolean) {
        const commands = createCommandRegistry()
        const contributions = createContributionRegistry()
        registerEditorCommands(commands, contributions, { plain })
        return {
            commands,
            menu: listCommandMenuItems(contributions, { inTable: true, tableInsertable: true, bodyWritable: true }).map((entry) => entry.id),
            bar: listCommandBarItems(contributions).map((entry) => entry.id),
        }
    }

    it('leaves out what writes a graph’s syntax, and keeps what edits text', () => {
        const plain = registered(true)
        for (const id of ['date.today', 'date.pick', 'editor.insertWikilinkOpen', 'task.bar.priority', 'search.open']) {
            expect(plain.commands.has(id)).toBe(false)
            expect([...plain.menu, ...plain.bar]).not.toContain(id)
        }
        for (const id of ['editor.bold', 'table.insert', 'editor.insertCodeBlock', 'document.findReplace', 'workspace.reset']) expect(plain.menu).toContain(id)
        for (const id of ['editor.toggleBullet', 'editor.indent', 'editor.undo']) expect(plain.bar).toContain(id)
    })

    it('changes nothing for a graph', () => {
        const graph = registered(false)
        expect(graph.commands.has('date.today')).toBe(true)
        expect(graph.menu).toContain('date.today')
        expect(graph.bar).toContain('editor.insertWikilinkOpen')
    })
})

// Editor Content Rules → Fenced Code Blocks → Copying code. The buttons and the line menu's row are
// in tests-client/fenced-code-copy.test.ts.
describe('Copy code, the Command', () => {
    /** Run `editor.copyCode` with the caret at `|`, and return what reached the clipboard. */
    async function copied(fixture: string): Promise<string[]> {
        const written: string[] = []
        vi.stubGlobal('navigator', { clipboard: { writeText: async (text: string) => void written.push(text) } })
        const commands = createCommandRegistry()
        const teardown = registerEditorCommands(commands, createContributionRegistry())
        const ed = editorFixture(fixture)
        // A view with no button of the block on screen: the copy is then said in a notice.
        setActiveEditorView({ state: ed.state, dispatch: ed.dispatch, dom: { querySelector: () => null } } as unknown as EditorView)
        try {
            await commands.execute('editor.copyCode')
            // The clipboard write is awaited inside the Command, which returns at once.
            await Promise.resolve()
            return written
        } finally {
            setActiveEditorView(null)
            teardown()
            vi.unstubAllGlobals()
        }
    }

    it('copies the code of the block the caret is in, without its fences or the fence column', async () => {
        expect(await copied('- item\n  ```js\n  const beans = 3\n      water(be|ans)\n  ```')).toEqual(['const beans = 3\n    water(beans)'])
    })

    it('copies from a fence line of the block too', async () => {
        expect(await copied('```js|\nconst beans = 3\n```')).toEqual(['const beans = 3'])
    })

    it('copies nothing with the caret outside a block, or in a block with no code', async () => {
        expect(await copied('- water the be|ans\n\n```\ncode\n```')).toEqual([])
        expect(await copied('```\n|\n```')).toEqual([])
    })
})
