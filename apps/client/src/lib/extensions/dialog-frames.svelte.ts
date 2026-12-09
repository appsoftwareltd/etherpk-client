/**
 * Drawing `context.dialogs.frame` (Proposed, ADR 0225): `DialogFrame.svelte` mounted on the page's
 * body, its props held as state so the title and the busy state the extension sets show at once.
 * The rules, apart from Svelte, are in `dialog-frame.ts`.
 */
import { mount, unmount } from 'svelte'

import type { DialogFrameProps, DrawDialogFrame } from './dialog-frame'
import DialogFrame from './DialogFrame.svelte'

/**
 * On the page's body, not where the extension's elements were: an extension's View sits in a
 * transformed Pane, and a fixed dialog inside one is placed, and clipped, by the Pane.
 */
export const drawDialogFrame: DrawDialogFrame = (first) => {
    const props: DialogFrameProps = $state({ ...first })
    const dialog = mount(DialogFrame, { target: document.body, props })
    return {
        update(changes) {
            Object.assign(props, changes)
        },
        remove() {
            void unmount(dialog)
        },
    }
}
