/**
 * Back and Forward as [[Command]]s: rows of the Command Menu, the keys Alt with the left and the
 * right arrow on Windows and Linux (`workspace/keyboard-shortcuts.ts`), and what the Workspace
 * Toolbar's two buttons run (`PageHistoryButtons.svelte`). Each takes the browser's own step
 * through the window's history (`history-steps.ts`).
 *
 * They have no row in the Activity Bar's menu: a phone has its own Back, and reaches both from the
 * Command Menu.
 */

import { type CommandRegistry, type ContributionRegistry, registerCommandMenuItem } from '#lib/surface/index.js'

import { type HistoryStep, takeHistoryStep } from './history-steps'

export const HISTORY_BACK = 'navigation.back'
export const HISTORY_FORWARD = 'navigation.forward'

/** The words a person reads for the two Commands. */
export const BACK = 'Back'
export const FORWARD = 'Forward'

/** The Command that takes `step`. */
export const historyStepCommand = (step: HistoryStep): string => (step === 'back' ? HISTORY_BACK : HISTORY_FORWARD)

export interface HistoryStepCommandDeps {
    /** Take one step through the window's history, where there is a page to go to. */
    step(step: HistoryStep): unknown
}

export function registerHistoryStepCommands(commands: CommandRegistry, contributions: ContributionRegistry, deps: HistoryStepCommandDeps = { step: takeHistoryStep }): () => void {
    const disposers = [
        commands.register(HISTORY_BACK, () => deps.step('back')),
        commands.register(HISTORY_FORWARD, () => deps.step('forward')),
        registerCommandMenuItem(contributions, {
            id: HISTORY_BACK,
            title: BACK,
            detail: 'The document you had in front before',
            icon: 'arrow-left',
            group: 'Go to',
            // After the page address's rows (170, 171).
            order: 172,
            keywords: ['back', 'previous', 'history', 'return', 'last'],
            command: HISTORY_BACK,
        }),
        registerCommandMenuItem(contributions, {
            id: HISTORY_FORWARD,
            title: FORWARD,
            detail: 'The document you came back from',
            icon: 'arrow-right',
            group: 'Go to',
            order: 173,
            keywords: ['forward', 'next', 'history', 'again'],
            command: HISTORY_FORWARD,
        }),
    ]
    return () => {
        for (const dispose of disposers) dispose()
    }
}
