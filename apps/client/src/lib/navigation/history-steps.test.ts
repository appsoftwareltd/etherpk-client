import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HISTORY_STEP_SETTLE_MS, type HistoryStepHost, openHistorySteps, stepThroughHistory } from './history-steps'
import { queueHistoryWrite } from './history-writes'

/** A window whose Back and Forward land `after` milliseconds later, or never (`null`). */
function fakeHost(after: number | null) {
    const listeners = new Set<() => void>()
    const calls: string[] = []
    const land = (step: string) => {
        calls.push(step)
        if (after !== null) setTimeout(() => [...listeners].forEach((listener) => listener()), after)
    }
    const host: HistoryStepHost = {
        history: { back: () => land('back'), forward: () => land('forward') },
        addEventListener: (_type, listener) => void listeners.add(listener),
        removeEventListener: (_type, listener) => void listeners.delete(listener),
    }
    return { host, calls, listeners }
}

describe('openHistorySteps', () => {
    it('says what the browser says, where it can', () => {
        expect(openHistorySteps({ canGoBack: true, canGoForward: false })).toEqual({ back: true, forward: false })
        expect(openHistorySteps({ canGoBack: false, canGoForward: true })).toEqual({ back: false, forward: true })
    })

    it('leaves both steps open where the browser cannot say', () => {
        expect(openHistorySteps(undefined)).toEqual({ back: true, forward: true })
    })
})

describe('stepThroughHistory', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('takes the step the button names', async () => {
        const { host, calls } = fakeHost(1)
        const back = stepThroughHistory('back', host)
        await vi.runAllTimersAsync()
        await back
        const forward = stepThroughHistory('forward', host)
        await vi.runAllTimersAsync()
        await forward
        expect(calls).toEqual(['back', 'forward'])
    })

    it('waits for the history writes queued before it', async () => {
        const { host, calls } = fakeHost(1)
        const order: string[] = []
        void queueHistoryWrite(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20))
            order.push('visit written')
        })
        const step = stepThroughHistory('back', host).then(() => order.push('back landed'))
        expect(calls).toEqual([])
        await vi.runAllTimersAsync()
        await step
        expect(order).toEqual(['visit written', 'back landed'])
    })

    it('holds the next write until the step has landed', async () => {
        const { host } = fakeHost(40)
        const order: string[] = []
        void stepThroughHistory('back', host).then(() => order.push('back landed'))
        const write = queueHistoryWrite(() => void order.push('next write'))
        await vi.advanceTimersByTimeAsync(39)
        expect(order).toEqual([])
        await vi.advanceTimersByTimeAsync(1)
        await write
        expect(order).toEqual(['back landed', 'next write'])
    })

    it('does not hold the queue for a step with nowhere to go', async () => {
        const { host, listeners } = fakeHost(null)
        const next = vi.fn()
        void stepThroughHistory('back', host)
        const write = queueHistoryWrite(next)
        await vi.advanceTimersByTimeAsync(HISTORY_STEP_SETTLE_MS - 1)
        expect(next).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        await write
        expect(next).toHaveBeenCalledOnce()
        // Nothing is left listening for a step that never landed.
        expect(listeners.size).toBe(0)
    })
})
