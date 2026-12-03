import { describe, expect, it, vi } from 'vitest'

import { createCommandRegistry, createContributionRegistry, listCommandMenuItems, listContextMenuItems } from '#lib/surface/index.js'

import { HISTORY_BACK, HISTORY_FORWARD, registerHistoryStepCommands } from './history-step-commands'

/** The Command Menu's context on a page with nothing about the caret to say. */
const ANYWHERE = { inTable: false, tableInsertable: false, bodyWritable: true }

function setup() {
    const commands = createCommandRegistry()
    const contributions = createContributionRegistry()
    const step = vi.fn()
    const detach = registerHistoryStepCommands(commands, contributions, { step })
    return { commands, contributions, step, detach }
}

describe('Back and Forward as Commands', () => {
    it('are in the Command Menu with the ways to go somewhere, each with its arrow', () => {
        const { contributions } = setup()
        const rows = listCommandMenuItems(contributions, ANYWHERE).map((item) => [item.title, item.detail, item.icon, item.group])
        expect(rows).toEqual([
            ['Back', 'The document you had in front before', 'arrow-left', 'Go to'],
            ['Forward', 'The document you came back from', 'arrow-right', 'Go to'],
        ])
    })

    it('have no row in the Activity Bar’s menu, which a phone uses for what its strip has no room for', () => {
        const { contributions } = setup()
        expect(listContextMenuItems(contributions, { kind: 'activity-bar' })).toEqual([])
    })

    it('take the step each names', async () => {
        const { commands, step } = setup()
        await commands.execute(HISTORY_BACK)
        await commands.execute(HISTORY_FORWARD)
        expect(step.mock.calls).toEqual([['back'], ['forward']])
    })

    it('are gone, rows and Commands, once detached', () => {
        const { commands, contributions, detach } = setup()
        detach()
        expect(commands.has(HISTORY_BACK)).toBe(false)
        expect(commands.has(HISTORY_FORWARD)).toBe(false)
        expect(listCommandMenuItems(contributions, ANYWHERE)).toEqual([])
    })
})
