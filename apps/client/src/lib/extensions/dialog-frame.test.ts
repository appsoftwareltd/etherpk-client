import { afterEach, describe, expect, it, vi } from 'vitest'

import type { DialogFrameOptions } from '@appsoftwareltd/etherpk-extension-api'

import { type DialogFrameProps, type DrawDialogFrame, mountedDialogFrame } from './dialog-frame'

/** A stand-in for an element the extension owns: the rules never look inside one. */
const element = (name: string) => ({ name }) as unknown as HTMLElement

/** A way to draw the frame that records what it was asked to draw. */
function recorder() {
    const seen = { props: null as DialogFrameProps | null, updates: [] as unknown[], removed: 0 }
    const draw: DrawDialogFrame = (props) => {
        seen.props = props
        return { update: (changes) => void seen.updates.push(changes), remove: () => void (seen.removed += 1) }
    }
    return { draw, seen }
}

const options = (more: Partial<DialogFrameOptions> = {}): DialogFrameOptions => ({ title: 'Board: Garden', body: element('body'), onClose: () => {}, ...more })

afterEach(() => vi.restoreAllMocks())

describe('a dialog frame drawn for an extension', () => {
    it("draws the extension's own body and foot in the Client's dialog, with its title and nothing busy", () => {
        const { draw, seen } = recorder()
        const body = element('body')
        const footer = element('footer')
        mountedDialogFrame(draw, options({ body, footer, testId: 'task-editor' }))
        expect(seen.props).toMatchObject({ title: 'Board: Garden', body, footer, busy: false, testId: 'task-editor' })
        expect(seen.props?.busyReason).toBe('Finishing this first…')
        expect(seen.props?.onsubmit).toBeUndefined()
    })

    it('tells the extension when the person closes the dialog or submits it', () => {
        const { draw, seen } = recorder()
        const onClose = vi.fn()
        const onSubmit = vi.fn()
        mountedDialogFrame(draw, options({ onClose, onSubmit }))
        seen.props?.onclose()
        seen.props?.onsubmit?.()
        expect([onClose.mock.calls.length, onSubmit.mock.calls.length]).toEqual([1, 1])
    })

    it("logs the extension's own failure on hearing of a close, and the dialog stays as it was", () => {
        const { draw, seen } = recorder()
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        mountedDialogFrame(
            draw,
            options({
                onClose: () => {
                    throw new Error('lost the board')
                },
            }),
        )
        expect(() => seen.props?.onclose()).not.toThrow()
        expect(logged).toHaveBeenCalledWith('[extensions] a dialog frame could not handle a close', expect.any(Error))
        expect(seen.removed).toBe(0)
    })

    it('shows a new title, and a busy dialog with its reason, as the extension sets them', () => {
        const { draw, seen } = recorder()
        const frame = mountedDialogFrame(draw, options())
        frame.set({ title: 'Task in Garden' })
        frame.set({ busy: true, busyReason: 'Creating the task…' })
        expect(seen.updates).toEqual([{ title: 'Task in Garden' }, { busy: true, busyReason: 'Creating the task…' }])
    })

    it('takes the dialog away once, and after that neither draws nor tells the extension anything', () => {
        const { draw, seen } = recorder()
        const onClose = vi.fn()
        const frame = mountedDialogFrame(draw, options({ onClose }))
        frame.destroy()
        frame.destroy()
        frame.set({ title: 'Task in Garden' })
        seen.props?.onclose()
        expect([seen.removed, seen.updates.length, onClose.mock.calls.length]).toEqual([1, 0, 0])
    })

    it('refuses options it cannot draw, saying why, and draws nothing', () => {
        const { draw, seen } = recorder()
        const body = element('body')
        expect(() => mountedDialogFrame(draw, options({ title: '  ' }))).toThrow('A dialog frame needs a title.')
        expect(() => mountedDialogFrame(draw, { title: 'Garden', onClose: () => {} } as unknown as DialogFrameOptions)).toThrow("A dialog frame needs the extension's element for its body.")
        expect(() => mountedDialogFrame(draw, options({ body, footer: body }))).toThrow('A dialog frame cannot draw one element as both its body and its foot.')
        expect(() => mountedDialogFrame(draw, { title: 'Garden', body } as unknown as DialogFrameOptions)).toThrow('A dialog frame needs onClose')
        expect(seen.props).toBeNull()
    })
})
