import { describe, expect, it, vi } from 'vitest'

import { type ContextMenuTarget, createCommandRegistry, createContributionRegistry, listContextMenuItems, registerContextMenuItem, type WikilinkMenuAction } from '../../surface'
import { registerDocumentCommands } from './document-commands'
import { LINK_ACTION_ROWS, linkActionCommand } from './link-action-commands'

// The buttons an extension draws after a link (Flashcards' Review after `[[Flashcard]]`), as rows
// of the link's Context Menu: the way to them from the keyboard, where Tab indents and never
// reaches a button.

function setup() {
    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    registerDocumentCommands(commands, contributions, { promptRename: vi.fn(), promptDelete: vi.fn(), showBacklinks: vi.fn(), showTasks: vi.fn(), openBeside: vi.fn(), canOpenBeside: () => true })
    // An extension's row among the rows that show something about the concept.
    registerContextMenuItem(contributions, { id: 'flashcards.show', label: 'Show Flashcards', command: 'flashcards.show', icon: 'flashcards', order: 9.5 })
    return { commands, contributions }
}

function action(id: string, label: string, icon = 'flashcards') {
    return { id, icon, label, run: vi.fn<() => void>() } satisfies WikilinkMenuAction
}

const link = (actions?: WikilinkMenuAction[]): ContextMenuTarget => ({ kind: 'wikilink', concept: 'Flashcard', panelId: 'document:Garden', ...(actions ? { actions } : {}) })

/** The menu's rows, split where a divider stands. */
function groups(contributions: ReturnType<typeof setup>['contributions'], target: ContextMenuTarget): string[][] {
    const out: string[][] = []
    for (const row of listContextMenuItems(contributions, target)) {
        if (row.separatorBefore || out.length === 0) out.push([])
        out.at(-1)!.push(row.label)
    }
    return out
}

describe("a link's buttons in its Context Menu", () => {
    it('are a group of their own, after the rows that open the link and before the rows that show something', () => {
        const { contributions } = setup()
        const target = link([action('flashcards.review-bullet', 'Review this Flashcard'), action('flashcards.add-answer', 'Add an answer', 'plus')])
        expect(groups(contributions, target).slice(0, 3)).toEqual([
            ['Open in pane to the right', 'Open in pane below'],
            ['Review this Flashcard', 'Add an answer'],
            ['Show Backlinks', 'Show Tasks', 'Show Flashcards'],
        ])
    })

    it("draw each button's own icon", () => {
        const { contributions } = setup()
        const rows = listContextMenuItems(contributions, link([action('flashcards.review-bullet', 'Review this Flashcard'), action('flashcards.add-answer', 'Add an answer', 'plus')]))
        expect(rows.filter((row) => row.command.startsWith('link.action.')).map((row) => row.icon)).toEqual(['flashcards', 'plus'])
    })

    it('are not there on a link with no buttons, and the menu is as it was', () => {
        const { contributions } = setup()
        expect(groups(contributions, link()).slice(0, 2)).toEqual([['Open in pane to the right', 'Open in pane below'], ['Show Backlinks', 'Show Tasks', 'Show Flashcards']])
        expect(groups(contributions, link([]))).toEqual(groups(contributions, link()))
    })

    it('are not on a document tab, which has no link', () => {
        const { contributions } = setup()
        const labels = listContextMenuItems(contributions, { kind: 'document-tab', concept: 'Flashcard', panelId: 'document:Flashcard' }).map((row) => row.command)
        expect(labels.filter((command) => command.startsWith('link.action.'))).toEqual([])
    })

    it('run the button the row stands for, and no other', async () => {
        const { commands } = setup()
        const [review, add] = [action('flashcards.review-bullet', 'Review this Flashcard'), action('flashcards.add-answer', 'Add an answer')]
        await commands.execute(linkActionCommand(1), link([review, add]))
        expect(add.run).toHaveBeenCalledOnce()
        expect(review.run).not.toHaveBeenCalled()
    })

    it('do nothing for a row the link has no button for, or for another kind of target', async () => {
        const { commands } = setup()
        const review = action('flashcards.review-bullet', 'Review this Flashcard')
        await commands.execute(linkActionCommand(3), link([review]))
        await commands.execute(linkActionCommand(0), { kind: 'document-tab', concept: 'Flashcard', panelId: 'document:Flashcard' })
        expect(review.run).not.toHaveBeenCalled()
    })

    it('show as many buttons as the menu has rows for, in order', () => {
        const { contributions } = setup()
        const many = Array.from({ length: LINK_ACTION_ROWS + 2 }, (_, i) => action(`garden.water-${i}`, `Water bed ${i}`))
        expect(groups(contributions, link(many))[1]).toEqual(many.slice(0, LINK_ACTION_ROWS).map((one) => one.label))
    })
})
