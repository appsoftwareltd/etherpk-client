/**
 * `context.dialogs`: the dialogs the Client draws for an extension (`PromptDialog.svelte`,
 * `ChooseDialog.svelte`, `FormDialog.svelte` for a form and a Block Editor alike), the calendar it opens beside an extension's element
 * (`../document/calendar/date-picker-popover.ts`), and a dialog frame around an extension's own
 * elements (`DialogFrame.svelte`).
 *
 * Each question names the extension that asks, so it is never mistaken for the Client's own. A
 * frame names nobody: the extension draws everything in it, and only the extensions that come with
 * EtherPK may draw one (Proposed).
 *
 * One question at a time: a second prompt asked while one is open waits until the first is answered,
 * so two extensions can never stack dialogs over each other, and the keyboard always has one place to
 * be. The calendar is not in that queue: it opens beside the element it was asked from, at once,
 * and only one is open at a time.
 */
import type { BlockEditorClosed, BlockEditorOptions, ChooseOptions, DialogFrameOptions, FormOptions, MountedDialogFrame, PickDateOptions, PromptOptions } from '@appsoftwareltd/etherpk-extension-api'
import { type Component, mount, unmount } from 'svelte'

import { pickDateBeside } from '#lib/document/calendar/date-picker-popover.js'

import ChooseDialog from './ChooseDialog.svelte'
import { mountedDialogFrame } from './dialog-frame'
import { drawDialogFrame } from './dialog-frames.svelte'
import { checkBlockEditorOptions, checkFormOptions, type FormDialogRequest } from './form-dialog'
import FormDialog from './FormDialog.svelte'
import PromptDialog from './PromptDialog.svelte'

/** `context.dialogs` for every extension: the scoped context passes the asking extension's name. */
export interface ClientDialogs {
    prompt(options: PromptOptions, from: string): Promise<string | undefined>
    choose(options: ChooseOptions, from: string): Promise<string | undefined>
    pickDate(options: PickDateOptions): Promise<string | undefined>
    /** Rejects for options the dialog cannot draw: no field, or two fields with one id. */
    form(options: FormOptions, from: string): Promise<Record<string, string> | undefined>
    /** The same dialog editing a Block in place (ADR 0224). Rejects for options it cannot draw. */
    editBlock(options: BlockEditorOptions, from: string): Promise<BlockEditorClosed | undefined>
    /**
     * The Client's dialog around an extension's own elements (`DialogFrame.svelte`, ADR 0225), open
     * until the extension takes it away. Throws for options it cannot draw.
     */
    frame(options: DialogFrameOptions): MountedDialogFrame
}

/** What each dialog component takes: the extension's options, its name, and where the answer goes. */
type DialogProps<O, A> = { options: O; from: string; onanswer: (value: A | undefined) => void }

let queue: Promise<unknown> = Promise.resolve()

function ask<O, A>(component: Component<DialogProps<O, A>>, options: O, from: string): Promise<A | undefined> {
    return new Promise((resolve) => {
        const target = document.body
        let answered = false
        const dialog = mount(component, {
            target,
            props: {
                options,
                from,
                onanswer(value: A | undefined) {
                    if (answered) return
                    answered = true
                    resolve(value)
                    // After the Modal has given the keyboard back to where it was.
                    queueMicrotask(() => void unmount(dialog))
                },
            },
        })
    })
}

/** Ask once every question asked before has been answered. */
function inTurn<O, A = string>(component: Component<DialogProps<O, A>>, options: O, from: string): Promise<A | undefined> {
    const next = queue.then(() => ask(component, options, from))
    queue = next.catch(() => undefined)
    return next
}

export function createDialogs(): ClientDialogs {
    return {
        prompt: (options, from) => inTurn(PromptDialog, options, from),
        choose: (options, from) => inTurn(ChooseDialog, options, from),
        pickDate: (options) => pickDateBeside(options),
        async form(options, from) {
            checkFormOptions(options)
            const answer = await inTurn<FormDialogRequest, unknown>(FormDialog, { kind: 'form', options }, from)
            return answer as Record<string, string> | undefined
        },
        async editBlock(options, from) {
            checkBlockEditorOptions(options)
            const answer = await inTurn<FormDialogRequest, unknown>(FormDialog, { kind: 'block', options }, from)
            return answer as BlockEditorClosed | undefined
        },
        // Not in the queue: a frame is a surface the extension keeps up, not a question it waits on.
        frame: (options) => mountedDialogFrame(drawDialogFrame, options),
    }
}
