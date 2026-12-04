/**
 * Putting the code of a [[Fenced Code Block]] on the clipboard (Editor Content Rules → Fenced Code
 * Blocks → Copying code). A clipboard write shows nothing, so a refusal is told as a notice. A
 * success is confirmed by whoever asked: in place where a button was pressed (its icon turns to a
 * tick), and as a notice where nothing on the screen changed.
 */

import { showNotice } from '#lib/activity/notices.js'
import { THE_ASKER } from '#lib/native/place.js'

/** The notice's id: one copy's outcome replaces the one before. */
const NOTICE_ID = 'code-copy'

/** Copy `text`, named `what` in a refusal ("the code", "the line"). Resolves with whether it landed. */
export async function copyCodeText(text: string, what: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text)
        return true
    } catch (error) {
        console.error(`[code-copy] could not copy ${what}`, error)
        const asker = THE_ASKER.charAt(0).toUpperCase() + THE_ASKER.slice(1)
        showNotice({ id: NOTICE_ID, tone: 'error', text: `Could not copy ${what}. ${asker} did not allow it: try again.` })
        return false
    }
}

/** Say that the code landed, for a copy with no button on the screen to show it. */
export function sayCodeCopied(): void {
    showNotice({ id: NOTICE_ID, tone: 'info', text: 'Copied the code.' })
}
