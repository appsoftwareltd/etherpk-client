/**
 * The rules of `context.dialogs.frame` (Proposed, `DialogFrame.svelte`): the Client's dialog drawn
 * around elements an extension owns, for an editing surface whose controls no form has, such as
 * the Kanban extension's [[Task Editor]] (ADR 0225). The Client draws the frame
 * (the heading, the close button, the keyboard kept inside, Esc, Back, a busy dialog that refuses
 * to close) and the extension draws everything in it.
 *
 * Apart from Svelte, so they are tested in Node: which options a frame can be drawn with, what the
 * extension is told and when, and a frame that is gone saying and drawing nothing more.
 */
import type { DialogFrameChanges, DialogFrameOptions, MountedDialogFrame } from '@appsoftwareltd/etherpk-extension-api'

/** What the frame is drawn with: the extension's options, its callbacks guarded, the defaults filled in. */
export interface DialogFrameProps {
    title: string
    body: HTMLElement
    footer?: HTMLElement
    busy: boolean
    busyReason: string
    testId?: string
    onclose(): void
    onsubmit?: () => void
}

/** A frame on screen, as the component that draws it is driven. */
export interface DrawnDialogFrame {
    update(changes: DialogFrameChanges): void
    remove(): void
}

/** Draws a frame: the component in the Client, a stand-in in a test. */
export type DrawDialogFrame = (props: DialogFrameProps) => DrawnDialogFrame

/** What a busy dialog says where its close button was, when the extension gives no reason. */
const BUSY_REASON = 'Finishing this first…'

/** Throws, saying why, for options no frame can be drawn with. */
export function checkDialogFrameOptions(options: DialogFrameOptions): void {
    if (typeof options.title !== 'string' || options.title.trim() === '') throw new Error('A dialog frame needs a title.')
    if (options.body === null || typeof options.body !== 'object') throw new Error("A dialog frame needs the extension's element for its body.")
    if (options.footer === options.body) throw new Error('A dialog frame cannot draw one element as both its body and its foot.')
    if (typeof options.onClose !== 'function') throw new Error('A dialog frame needs onClose, which is told when the person asks to close it.')
}

/**
 * `context.dialogs.frame` over a way to draw it. The extension hears of a close or a submit while
 * the frame is up, and a failure of its own on hearing of one is logged and leaves the dialog as it
 * was. Taken away, the frame draws and tells nothing more.
 */
export function mountedDialogFrame(draw: DrawDialogFrame, options: DialogFrameOptions): MountedDialogFrame {
    checkDialogFrameOptions(options)
    let destroyed = false
    /** Run an extension's callback while the frame is up, logging its own failure. */
    const tell = (what: string, callback: () => void) => {
        if (destroyed) return
        try {
            callback()
        } catch (error) {
            console.error(`[extensions] a dialog frame could not handle ${what}`, error)
        }
    }
    const onSubmit = options.onSubmit
    const drawn = draw({
        title: options.title,
        body: options.body,
        footer: options.footer,
        busy: options.busy ?? false,
        busyReason: options.busyReason ?? BUSY_REASON,
        testId: options.testId,
        onclose: () => tell('a close', () => options.onClose()),
        onsubmit: onSubmit ? () => tell('a submit', () => onSubmit()) : undefined,
    })
    return {
        set(changes) {
            if (!destroyed) drawn.update(changes)
        },
        destroy() {
            if (destroyed) return
            destroyed = true
            drawn.remove()
        },
    }
}
