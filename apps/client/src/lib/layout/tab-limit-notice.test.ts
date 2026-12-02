import { afterEach, describe, expect, it, vi } from 'vitest'

import { getNotices, resetNotices } from '#lib/activity/notices.js'

import { TAB_LIMIT_NOTICE, announceTabsClosed, tabsClosedNotice } from './tab-limit-notice'

/** What a person is told when the tab limit closed tabs, and that Undo opens them again. */
describe('the tab limit notice', () => {
    afterEach(() => resetNotices())

    it('names one closed tab and says why it closed', () => {
        const notice = tabsClosedNotice(['Garden'], 20, () => {})
        expect(notice.text).toBe('Closed "Garden". More than 20 tabs were open.')
        expect(notice.items).toBeUndefined()
        expect(notice.footnote).toBe('Pin a tab to keep it open, or change the limit in Settings.')
    })

    it('counts several closed tabs and lists their names', () => {
        const notice = tabsClosedNotice(['Garden', 'Kitchen', 'Shed'], 12, () => {})
        expect(notice.text).toBe('Closed 3 tabs. More than 12 tabs were open.')
        expect(notice.items).toEqual(['Garden', 'Kitchen', 'Shed'])
    })

    it('names the first five of many and counts the rest', () => {
        const titles = ['Garden', 'Kitchen', 'Shed', 'Pond', 'Attic', 'Cellar', 'Porch']
        expect(tabsClosedNotice(titles, 20, () => {}).items).toEqual(['Garden', 'Kitchen', 'Shed', 'Pond', 'Attic', 'and 2 more'])
    })

    it('lists a name several closed tabs share once, with how many had it', () => {
        const notice = tabsClosedNotice(['notes.md', 'beds.md', 'notes.md'], 20, () => {})
        expect(notice.text).toBe('Closed 3 tabs. More than 20 tabs were open.')
        expect(notice.items).toEqual(['notes.md (2 tabs)', 'beds.md'])
    })

    it('goes by itself, as a notice that only reports does', () => {
        announceTabsClosed(['Garden'], 20, () => {})
        expect(getNotices().find((notice) => notice.id === TAB_LIMIT_NOTICE)?.dismissal).toBe('auto')
    })

    it('Undo opens the tabs again and takes the notice down', () => {
        const undo = vi.fn()
        announceTabsClosed(['Garden'], 20, undo)
        const action = getNotices().find((notice) => notice.id === TAB_LIMIT_NOTICE)?.actions?.[0]
        expect(action?.label).toBe('Undo')

        void action?.run()

        expect(undo).toHaveBeenCalledTimes(1)
        expect(getNotices().some((notice) => notice.id === TAB_LIMIT_NOTICE)).toBe(false)
    })

    it('a later closure replaces the notice of an earlier one', () => {
        announceTabsClosed(['Garden'], 20, () => {})
        announceTabsClosed(['Kitchen'], 20, () => {})
        const shown = getNotices().filter((notice) => notice.id === TAB_LIMIT_NOTICE)
        expect(shown.map((notice) => notice.text)).toEqual(['Closed "Kitchen". More than 20 tabs were open.'])
    })
})
