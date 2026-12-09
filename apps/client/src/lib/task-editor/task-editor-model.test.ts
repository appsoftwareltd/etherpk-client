import { describe, expect, it } from 'vitest'

import { DATE_FIELDS, freeTagProblem, isUntouched, PRIORITY_CHOICES, readFreeTag, tagSuggestions, taskLoadError } from './task-editor-model'

describe('a Free Tag typed into the Task Editor', () => {
    it('is read without its #, trimmed', () => {
        expect(readFreeTag('  #needs-oil ')).toBe('needs-oil')
    })

    it('is refused, with a reason, when it is no Free Tag or the task has it already', () => {
        expect(freeTagProblem('', [])).toBe('Type a tag first.')
        expect(freeTagProblem('my_tag', [])).toMatch(/letters and digits/)
        expect(freeTagProblem('a--b', [])).toMatch(/letters and digits/)
        expect(freeTagProblem('2026', [])).toMatch(/at least one letter/)
        expect(freeTagProblem('P1', [])).toMatch(/task tag/)
        expect(freeTagProblem('Bug', ['bug'])).toMatch(/already/)
        expect(freeTagProblem('needs-oil', ['bug'])).toBeNull()
    })
})

describe('the date fields', () => {
    it('run Due then Scheduled, each writing its dated task tag', () => {
        expect(DATE_FIELDS.map((entry) => [entry.label, entry.tag])).toEqual([
            ['Due', '#D-'],
            ['Scheduled', '#S-'],
        ])
    })
})

describe('the priority chips', () => {
    it('run None, P1, P2, P3, the priorities drawn in the graph colour set', () => {
        expect(PRIORITY_CHOICES.map((choice) => [choice.label, choice.priority])).toEqual([
            ['None', null],
            ['P1', 1],
            ['P2', 2],
            ['P3', 3],
        ])
        expect(PRIORITY_CHOICES[0].colour).toBeNull()
        for (const choice of PRIORITY_CHOICES.slice(1)) expect(choice.colour).toMatch(/^#[0-9a-f]{6}$/)
    })
})

describe('a new task left untouched', () => {
    const blank = { title: '', status: 'open' as const, priority: null, freeTags: [], due: null, scheduled: null }
    const blankStart = { ...blank, description: '- ' }

    it('is untouched with nothing typed, so closing asks nothing', () => {
        expect(isUntouched(blank, blankStart, '- ')).toBe(true)
        expect(isUntouched(blank, blankStart, '')).toBe(true)
    })

    it('is touched once anything is typed or chosen', () => {
        expect(isUntouched({ ...blank, title: 'Build' }, blankStart, '- ')).toBe(false)
        expect(isUntouched({ ...blank, status: 'doing' }, blankStart, '- ')).toBe(false)
        expect(isUntouched({ ...blank, priority: 2 }, blankStart, '- ')).toBe(false)
        expect(isUntouched({ ...blank, freeTags: ['bug'] }, blankStart, '- ')).toBe(false)
        expect(isUntouched({ ...blank, due: '2026-11-09' }, blankStart, '- ')).toBe(false)
        expect(isUntouched({ ...blank, scheduled: '2026-11-05' }, blankStart, '- ')).toBe(false)
        expect(isUntouched(blank, blankStart, '- measure')).toBe(false)
    })

    it('is untouched as it started from a line of a page, with its words, tags and nested lines given', () => {
        const fromLine = { ...blank, title: 'water the beans', freeTags: ['bug'], description: '- twice a day' }
        const fields = { ...blank, title: 'water the beans', freeTags: ['bug'] }
        expect(isUntouched(fields, fromLine, '- twice a day')).toBe(true)
        expect(isUntouched({ ...fields, title: 'water the peas' }, fromLine, '- twice a day')).toBe(false)
        expect(isUntouched({ ...fields, freeTags: [] }, fromLine, '- twice a day')).toBe(false)
        expect(isUntouched(fields, fromLine, '- once a day')).toBe(false)
    })
})

describe('tagSuggestions', () => {
    const graph = ['garden', 'bug', 'needs-review', 'Building', 'kitchen', 'bugfix']

    it('offers the graph’s tags that start with what is typed first, then those that hold it, ignoring case and a leading #', () => {
        expect(tagSuggestions(graph, '#BU', [])).toEqual(['bug', 'bugfix', 'building'])
        expect(tagSuggestions(graph, 'en', [])).toEqual(['garden', 'kitchen'])
    })

    it('leaves out the tags the task has, and offers every tag, A to Z, before anything is typed', () => {
        expect(tagSuggestions(graph, '', ['Bug', 'garden'])).toEqual(['bugfix', 'building', 'kitchen', 'needs-review'])
    })

    it('stops at the limit, and offers nothing for what is already a whole tag the task has', () => {
        expect(tagSuggestions(graph, '', [], 2)).toEqual(['bug', 'bugfix'])
        expect(tagSuggestions(['bug'], 'bug', ['bug'])).toEqual([])
    })
})

describe('what the Task Editor says when it cannot read its task', () => {
    it('says the document is a draft not created yet, and how to create it, when an editor shows it as one', () => {
        expect(taskLoadError('missing', '2026-12-11', { onBoard: false, draft: true })).toBe(
            '"2026-12-11" is a draft that has not been created yet, so the task cannot be opened here. Type in "2026-12-11" to create the document, then try again.',
        )
    })

    it("names every reason a document may be missing otherwise, in the owner's words", () => {
        expect(taskLoadError('missing', 'Garden', { onBoard: true, draft: false })).toBe('"Garden" was renamed, deleted or only exists as a draft, so the task cannot be opened here.')
    })

    it('says a task no longer on its line is to be opened again, from the board when there is one', () => {
        expect(taskLoadError('stale', 'Garden', { onBoard: true, draft: false })).toBe(
            'This task is not where the board read it: its words were edited or it was deleted. Close this and open it again from the board.',
        )
        expect(taskLoadError('stale', 'Garden', { onBoard: false, draft: false })).toBe('This task is not where it was read: its words were edited or it was deleted. Close this and open it again.')
    })
})
