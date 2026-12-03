/**
 * Back and Forward of the app's own: two Commands (`history-step-commands.ts`), their keys, and
 * the Workspace Toolbar's buttons in a window that has none (`PageHistoryButtons.svelte`). Each
 * does what the browser's button does, one step through the window's history, so the Visits, a
 * [[Dismissable Overlay]]'s entry and another graph's pages are walked as the browser walks them
 * (`history.ts`, `overlay-history.ts`).
 *
 * - **Which steps are open** comes from the browser's Navigation API (`navigation.canGoBack`,
 *   `canGoForward`), read again whenever the entry in front changes. A browser without it cannot
 *   say, so both steps stay open there, and a press with nowhere to go changes nothing.
 * - **A step waits for the history writes queued before it** (`history-writes.ts`), and the writes
 *   after it wait until it has landed. A Visit's address is written a little after the Visit is
 *   made, so a press that ran ahead of that write would step from the entry before it.
 */
import { createSubscriber } from 'svelte/reactivity'

import { queueHistoryWrite } from './history-writes'

export type HistoryStep = 'back' | 'forward'

/** Whether each step has an entry to go to. */
export type OpenHistorySteps = Record<HistoryStep, boolean>

/** What this module reads of the browser's Navigation API. */
export interface HistoryStepSource {
    readonly canGoBack: boolean
    readonly canGoForward: boolean
}

/** What a step needs of `window`; narrowed so the unit tier can fake it. */
export interface HistoryStepHost {
    history: { back(): void; forward(): void }
    addEventListener(type: 'popstate', listener: () => void): void
    removeEventListener(type: 'popstate', listener: () => void): void
}

/**
 * How long a step is waited for. A step lands with a `popstate` event, in a few milliseconds. One
 * with nowhere to go, or one that loads another document, sends none, and the writes queued after
 * it must not wait for ever.
 */
export const HISTORY_STEP_SETTLE_MS = 500

/** Which steps are open, as `source` says, or both where the browser has no Navigation API. */
export function openHistorySteps(source: HistoryStepSource | undefined): OpenHistorySteps {
    return source ? { back: source.canGoBack, forward: source.canGoForward } : { back: true, forward: true }
}

/** The browser's Navigation API, where the window has one. */
function navigationApi(): Navigation | undefined {
    return typeof window === 'undefined' ? undefined : (window as { navigation?: Navigation }).navigation
}

const entryChanges = createSubscriber((update) => {
    const source = navigationApi()
    source?.addEventListener('currententrychange', update)
    return () => source?.removeEventListener('currententrychange', update)
})

/** Which steps are open in this window now. Reactive in a component or an effect. */
export function currentOpenHistorySteps(): OpenHistorySteps {
    entryChanges()
    return openHistorySteps(navigationApi())
}

/**
 * Take `step` where the window has a page to go to, and do nothing where the browser says there is
 * none. What a button, a key and a Command Menu row all run.
 */
export function takeHistoryStep(step: HistoryStep): Promise<void> {
    return openHistorySteps(navigationApi())[step] ? stepThroughHistory(step) : Promise.resolve()
}

/**
 * Take one step through the window's history, after the history writes queued before it. Settles
 * once the step has landed, or after `HISTORY_STEP_SETTLE_MS` when it never does.
 */
export function stepThroughHistory(step: HistoryStep, host: HistoryStepHost = window): Promise<void> {
    return queueHistoryWrite(
        () =>
            new Promise<void>((resolve) => {
                const landed = () => {
                    clearTimeout(waited)
                    host.removeEventListener('popstate', landed)
                    resolve()
                }
                const waited = setTimeout(landed, HISTORY_STEP_SETTLE_MS)
                host.addEventListener('popstate', landed)
                if (step === 'back') host.history.back()
                else host.history.forward()
            }),
    )
}
