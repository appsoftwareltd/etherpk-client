import { EditorSelection, EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { setActiveEditorView } from '#lib/document/active-editor.js'
import { menuTargetTask, registerAgentInstructionCommands } from '#lib/document/commands/agent-instruction-commands.js'
import { editorAnalysis } from '#lib/document/view/analysis/editor-analysis.js'
import { isProtectedDocumentFacet } from '#lib/document/view/augmentations/protected-document.js'
import { editorDocument } from '#lib/document/view/editor-document.js'
import { type CommandMenuContext, listCommandMenuItems } from '#lib/surface/command-menu.js'
import { listContextMenuItems } from '#lib/surface/context-menu.js'
import { createCommandRegistry, createContributionRegistry } from '#lib/surface/index.js'

import type { TaskEditorOpener } from './open-task-editor'
import { registerTaskEditorCommands, TASK_CREATE, TASK_CREATE_AT_CARET, TASK_OPEN_IN_EDITOR, taskFromCaret } from './task-editor-commands'

// The Task Editor is the Client's own (ADR 0229): Open in task editor on any task, the Tasks View's
// Create a Task and `/Create a Task` work whether or not the Kanban Board is on.

function setup() {
    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    const opener: TaskEditorOpener = { open: vi.fn(), close: vi.fn() }
    registerTaskEditorCommands(commands, contributions, opener)
    registerAgentInstructionCommands(commands, contributions, {
        graph: () => ({ where: 'sync', name: 'g1' }),
        reach: async () => ({ kind: 'synced', graphName: null, agentsUrl: 'https://app.example.com/graph/sync/g1?settings=agents' }),
        writeClipboard: async () => {},
        notify: () => {},
    })
    return { commands, contributions, opener: vi.mocked(opener) }
}

/** A focused editor over `doc` for the page `concept`, the caret on `line` (0-based). */
function editorOn(doc: string, concept: string, line: number, options: { protectedDocument?: boolean } = {}) {
    const state = EditorState.create({
        doc,
        selection: EditorSelection.cursor(EditorState.create({ doc }).doc.line(line + 1).to),
        extensions: [editorAnalysis(), editorDocument.of({ concept, panelId: `document:${concept}` }), isProtectedDocumentFacet.of(() => options.protectedDocument ?? false)],
    })
    const view = { state, hasFocus: true } as unknown as EditorView
    setActiveEditorView(view)
    return view
}

afterEach(() => setActiveEditorView(null))

describe('Open in task editor on a task outside a board', () => {
    /** A Tasks View row's task, as the Tasks View raises its menu. */
    const row = { kind: 'task', document: 'Garden', line: 2, label: '#P1 water the beans', done: false } as const

    it("is the first row of a Tasks View row's menu, ahead of the Client's other task rows", () => {
        const { contributions } = setup()
        const rows = listContextMenuItems(contributions, row as never)
        expect(rows[0]).toMatchObject({ label: 'Open in task editor', command: TASK_OPEN_IN_EDITOR })
        expect(rows.map((r) => r.label)).toContain('Copy agent instruction')
    })

    it('opens the task the menu was raised on in the Task Editor', async () => {
        const { commands, opener } = setup()
        await commands.execute(TASK_OPEN_IN_EDITOR, row)
        expect(opener.open).toHaveBeenCalledWith({ kind: 'edit', document: 'Garden', line: 2, text: '#P1 water the beans' })
    })

    it('is offered on nothing that is no task, and opens nothing for it', async () => {
        const { commands, contributions, opener } = setup()
        expect(listContextMenuItems(contributions, { kind: 'document-tab', concept: 'Garden' }).map((r) => r.label)).not.toContain('Open in task editor')
        await commands.execute(TASK_OPEN_IN_EDITOR, { kind: 'document-tab', concept: 'Garden' })
        expect(opener.open).not.toHaveBeenCalled()
        expect(menuTargetTask({ kind: 'document-tab', concept: 'Garden' })).toBeNull()
    })
})

describe("the Tasks View's Create a Task", () => {
    it('opens a new task for today\'s journal with the concept and Free Tags it was given, and passes on who hears where it went', async () => {
        const { commands, opener } = setup()
        const oncreated = vi.fn()
        await commands.execute(TASK_CREATE, { concept: 'Garden', freeTags: ['bug'], oncreated })
        expect(opener.open).toHaveBeenCalledWith({ kind: 'new', status: 'open', concept: 'Garden', freeTags: ['bug'] }, { oncreated })
    })

    it('opens a new task with no concept when none was given', async () => {
        const { commands, opener } = setup()
        await commands.execute(TASK_CREATE)
        expect(opener.open).toHaveBeenCalledWith({ kind: 'new', status: 'open', concept: null, freeTags: [] }, { oncreated: undefined })
    })
})

describe('/Create a Task', () => {
    const context = (blockAtCaret: CommandMenuContext['blockAtCaret'], bodyWritable = true): CommandMenuContext => ({ inTable: false, tableInsertable: true, bodyWritable, blockAtCaret })
    const offered = (ctx: CommandMenuContext) => listCommandMenuItems(setup().contributions, ctx).some((item) => item.command === TASK_CREATE_AT_CARET)

    it('is offered on a Block of words or an empty one, under Insert', () => {
        expect(offered(context('words'))).toBe(true)
        expect(offered(context('empty'))).toBe(true)
        const row = listCommandMenuItems(setup().contributions, context('words')).find((item) => item.command === TASK_CREATE_AT_CARET)
        expect(row).toMatchObject({ title: 'Create a Task', group: 'Insert' })
    })

    it('is not offered on a heading, a task or fenced code, nor where the body takes no edit', () => {
        for (const kind of ['heading', 'task', 'fence'] as const) expect(offered(context(kind)), kind).toBe(false)
        expect(offered(context('words', false))).toBe(false)
    })

    it("starts the task with the line's words as its title, its Free Tags chosen and the Blocks under it as the description", () => {
        editorOn('- Garden\n  - water the beans #bug\n    - twice a day\n  - wipe the shelves', 'Kitchen', 1)
        const start = taskFromCaret()
        expect(start).toMatchObject({ kind: 'new', status: 'open', title: 'water the beans', freeTags: ['bug'], description: '- twice a day' })
        expect(start?.at?.document).toBe('Kitchen')
        expect(start?.at?.block.line).toBe(1)
    })

    it('starts an empty task on an empty Block, written in its place', () => {
        editorOn('- Garden\n- ', 'Kitchen', 1)
        expect(taskFromCaret()).toMatchObject({ title: '', freeTags: [], description: undefined, at: { document: 'Kitchen' } })
    })

    it('makes nothing of a heading or a task line', () => {
        editorOn('# Garden\n- [ ] water the beans', 'Kitchen', 0)
        expect(taskFromCaret()).toBeNull()
        editorOn('# Garden\n- [ ] water the beans', 'Kitchen', 1)
        expect(taskFromCaret()).toBeNull()
    })

    it('opens the Task Editor on the task made from the caret', async () => {
        const { commands, opener } = setup()
        editorOn('- water the beans', 'Kitchen', 0)
        await commands.execute(TASK_CREATE_AT_CARET)
        expect(opener.open).toHaveBeenCalledWith(expect.objectContaining({ kind: 'new', title: 'water the beans' }))
    })
})
