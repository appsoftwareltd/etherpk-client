import { describe, expect, it } from 'vitest'

import { filterHidingTask, hiddenTaskNotice } from './task-filter-hides'
import { defaultTaskFilter } from './task-filter-store'

const today = '2026-11-03'
const filter = { ...defaultTaskFilter(), textFilter: '' }

describe('filterHidingTask', () => {
    it('hides nothing the default filters list: an open task, any priority, any date', () => {
        expect(filterHidingTask(filter, '  - [ ] #P2 water the beans #bug', today)).toBeNull()
    })

    it('names the status filter for a task whose status is not chosen', () => {
        expect(filterHidingTask({ ...filter, statuses: ['doing'] }, '- [ ] water the beans', today)).toBe('status')
    })

    it('names the priority filter for a priority not chosen', () => {
        expect(filterHidingTask({ ...filter, priorities: [1] }, '- [ ] #P2 water the beans', today)).toBe('priority')
        expect(filterHidingTask({ ...filter, priorities: [null] }, '- [ ] water the beans', today)).toBeNull()
    })

    it('names the date filter for a task due outside the window, or with no date when one is asked for', () => {
        expect(filterHidingTask({ ...filter, due: 'today' }, '- [ ] water the beans', today)).toBe('date')
        expect(filterHidingTask({ ...filter, due: 'today' }, '- [ ] #D-2026-11-03 water the beans', today)).toBeNull()
    })

    it('names the text filter for words the task does not hold', () => {
        expect(filterHidingTask({ ...filter, textFilter: 'peas' }, '- [ ] water the beans', today)).toBe('text')
        expect(filterHidingTask({ ...filter, textFilter: 'beans #bug' }, '- [ ] water the beans #bug', today)).toBeNull()
    })

    it('says which filter hides it', () => {
        expect(hiddenTaskNotice('date')).toBe("Task created in today's journal. The date filter hides it.")
    })
})
