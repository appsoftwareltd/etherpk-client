/**
 * The notice a workspace shows when the tab limit closed tabs (`tab-limit.ts`). A tab that closes
 * by itself is easy to miss, so every closure is said, with the tabs' names and an Undo that opens
 * them again. One notice at a time: a later closure replaces an earlier one, Undo and all.
 */

import { dismissNotice, showNotice, type NoticeInput } from '#lib/activity/notices.js'

export const TAB_LIMIT_NOTICE = 'tab-limit-notice'
/** How many closed tabs a notice names before it counts the rest. */
const NAMED = 5

/**
 * The closed tabs' names as the notice lists them: each name once, with how many tabs had it when
 * more than one did (two files of one name in different folders), the first few and then a count
 * of the rest.
 */
function listed(titles: string[]): string[] {
    const counts = new Map<string, number>()
    for (const title of titles) counts.set(title, (counts.get(title) ?? 0) + 1)
    const names = [...counts].map(([title, count]) => (count > 1 ? `${title} (${count} tabs)` : title))
    const rest = names.length - NAMED
    return rest > 0 ? [...names.slice(0, NAMED), `and ${rest} more`] : names
}

/** The notice for tabs the limit closed. `titles` are the tabs' titles, in the order they closed. */
export function tabsClosedNotice(titles: string[], limit: number, undo: () => void): NoticeInput {
    const reason = `More than ${limit} tabs were open.`
    return {
        id: TAB_LIMIT_NOTICE,
        tone: 'info',
        text: titles.length === 1 ? `Closed "${titles[0]}". ${reason}` : `Closed ${titles.length} tabs. ${reason}`,
        ...(titles.length > 1 ? { items: listed(titles) } : {}),
        footnote: 'Pin a tab to keep it open, or change the limit in Settings.',
        actions: [
            {
                id: 'tab-limit-undo',
                label: 'Undo',
                run: () => {
                    dismissNotice(TAB_LIMIT_NOTICE)
                    undo()
                },
            },
        ],
    }
}

/** Show the notice for tabs the limit closed. */
export function announceTabsClosed(titles: string[], limit: number, undo: () => void): void {
    showNotice(tabsClosedNotice(titles, limit, undo))
}
