/**
 * Putting a synced graph's id on the clipboard, from its card on the Dashboard. A clipboard write
 * shows nothing, so a refusal is told as a notice. The card's button confirms a success in place:
 * its icon turns to a tick.
 */
import { dismissNotice, showNotice } from '#lib/activity/notices.js'
import { THE_ASKER } from '#lib/native/place.js'

/** One id for every card: one copy's outcome replaces the one before. */
const NOTICE_ID = 'graph-id-copy'

/** Copy `graphId`. Resolves with whether it landed. */
export async function copyGraphId(graphId: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(graphId)
        // A refusal stays until it is closed: a copy that lands takes it down, since it no longer holds.
        dismissNotice(NOTICE_ID)
        return true
    } catch (error) {
        console.error('[graph-id-copy] could not copy the graph ID', error)
        const asker = THE_ASKER.charAt(0).toUpperCase() + THE_ASKER.slice(1)
        showNotice({ id: NOTICE_ID, tone: 'error', text: `Could not copy the graph ID. ${asker} did not allow it: try again.` })
        return false
    }
}
