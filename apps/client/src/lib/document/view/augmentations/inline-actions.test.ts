import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildActionCluster, relabelActionCluster } from './inline-actions'
import { fakeDocument, type FakeElement, fakeView } from './testing/fake-cluster-dom'

// The row of small buttons after an Asset Reference, a File Link or a link an extension draws
// buttons for: which presses run a button, and what a button is told when it runs.

beforeEach(() => {
    vi.stubGlobal('document', fakeDocument)
})

afterEach(() => {
    vi.unstubAllGlobals()
})

const actions = [
    { command: 'garden.water', icon: 'plus', label: 'Water the beans' },
    { command: 'garden.weed', icon: 'trash', label: 'Weed the bed' },
]

function cluster(run = vi.fn(async () => true)) {
    const view = fakeView()
    const wrap = buildActionCluster<string>(view, {
        className: 'cm-garden-actions',
        buttonClass: 'cm-garden-action',
        actionAttr: 'data-garden-action',
        name: '',
        actions,
        size: 16,
        resolveTarget: () => 'bed',
        run,
    }) as unknown as FakeElement
    return { wrap, run, view, buttons: wrap.children }
}

describe('a press on a cluster button', () => {
    it('runs the button under the primary mouse button, telling it which button of the row it is', () => {
        const { buttons, run, view } = cluster()
        expect(buttons[1].fire('mousedown', { button: 0 }).prevented).toBe(true)
        expect(run).toHaveBeenCalledExactlyOnceWith('garden.weed', 'bed', 1)
        // The editor takes the keyboard first, so a Command that edits acts on this editor.
        expect(view.focused).toBe(1)
    })

    it('runs nothing under the middle or the right mouse button, and leaves the press to the browser', () => {
        const { buttons, run } = cluster()
        expect(buttons[0].fire('mousedown', { button: 1 }).prevented).toBe(false)
        expect(buttons[0].fire('mousedown', { button: 2 }).prevented).toBe(false)
        expect(run).not.toHaveBeenCalled()
    })

    it('runs nothing for Ctrl and a click on a Mac, which is that platform’s right-click, and runs for one elsewhere', () => {
        const { buttons, run } = cluster()
        vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: '' })
        expect(buttons[0].fire('mousedown', { button: 0, ctrlKey: true }).prevented).toBe(false)
        expect(run).not.toHaveBeenCalled()
        vi.stubGlobal('navigator', { platform: 'Linux x86_64', userAgent: '' })
        buttons[0].fire('mousedown', { button: 0, ctrlKey: true })
        expect(run).toHaveBeenCalledOnce()
    })

    it('runs once for a pointer press, whose click follows its mousedown', () => {
        const { buttons, run } = cluster()
        buttons[0].fire('mousedown', { timeStamp: 1000 })
        buttons[0].fire('click', { detail: 1, timeStamp: 1010 })
        expect(run).toHaveBeenCalledOnce()
    })

    it('runs for Enter or Space on the focused button, a click with no pointer behind it', () => {
        const { buttons, run } = cluster()
        buttons[0].fire('click', { detail: 0, timeStamp: 5000 })
        expect(run).toHaveBeenCalledExactlyOnceWith('garden.water', 'bed', 0)
    })
})

describe('a cluster whose buttons are named again', () => {
    it('keeps its buttons and gives each its new words and icon', () => {
        const { wrap, buttons } = cluster()
        const before = [...buttons]
        expect(relabelActionCluster(wrap as unknown as Element, [{ ...actions[0], label: 'Water the peas' }, { ...actions[1], icon: 'check' }])).toBe(true)
        expect(wrap.children).toEqual(before)
        expect([buttons[0].dataset.tooltip, buttons[0].getAttribute('aria-label')]).toEqual(['Water the peas', 'Water the peas'])
        expect(buttons[1].innerHTML).not.toBe('')
    })

    it('is not kept when its buttons are other buttons, or more or fewer of them', () => {
        const { wrap, buttons } = cluster()
        expect(relabelActionCluster(wrap as unknown as Element, [actions[1], actions[0]])).toBe(false)
        expect(relabelActionCluster(wrap as unknown as Element, [actions[0]])).toBe(false)
        // Refused whole: no button was given new words.
        expect(buttons.map((button) => button.dataset.tooltip)).toEqual(['Water the beans', 'Weed the bed'])
    })
})
