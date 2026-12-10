import { describe, expect, it } from 'vitest'

import { taskDone } from './outliner'
import { journalSeparator, quickNoteLines } from './quick-notes-journal'

/**
 * A [[Quick Note]] as the lines it becomes in a journal entry, at the left margin: one bullet, its
 * later lines continuing it, and its files as bullets nested under it. Where those lines go in the
 * entry (the end, or under a concept's bullet) is `journalPlacement`'s.
 */
describe('a quick note as journal lines', () => {
    it('is one bullet for a one-line note', () => {
        expect(quickNoteLines('water the beans')).toEqual(['- water the beans'])
    })

    it('makes a multi-line note ONE bullet with continuation lines, dropping inner blank lines', () => {
        // A flush blank line would end the outliner group, and a second bullet would be a second
        // note; the continuation column is the bullet's content column.
        expect(quickNoteLines('first line\n\n  second line  \nthird')).toEqual(['- first line', '  second line', '  third'])
    })

    it('writes a note that starts with a checkbox as a task, which is what "Add as task" writes', () => {
        const lines = quickNoteLines('[ ] water the beans\nby the shed')
        expect(lines).toEqual(['- [ ] water the beans', '  by the shed'])
        expect(taskDone(lines[0])).toBe(false)
    })

    it('nests each file of a note under the note, so a task keeps its picture', () => {
        // A file's reference is a line of its own in the note's text (ADR 0186). As a continuation line
        // it was not a block under the task, so the task's detail did not hold it.
        expect(quickNoteLines('[ ] water the beans\nby the shed\n![beans|400](../assets/beans.aaa.webp)\n[plan.pdf](../assets/plan.bbb.pdf)')).toEqual([
            '- [ ] water the beans',
            '  by the shed',
            '  - ![beans|400](../assets/beans.aaa.webp)',
            '  - [plan.pdf](../assets/plan.bbb.pdf)',
        ])
    })

    it('nests the files under the words even when a file was written between them', () => {
        expect(quickNoteLines('first\n![beans](../assets/beans.aaa.webp)\nsecond')).toEqual(['- first', '  second', '  - ![beans](../assets/beans.aaa.webp)'])
    })

    it('makes each file of a note with no words a bullet of its own', () => {
        expect(quickNoteLines('![beans](../assets/beans.aaa.webp)\n![shed](../assets/shed.bbb.webp)')).toEqual([
            '- ![beans](../assets/beans.aaa.webp)',
            '- ![shed](../assets/shed.bbb.webp)',
        ])
    })

    it("leaves a line that only links a web page, or names a file among other words, as the note's own text", () => {
        expect(quickNoteLines('read this\n[Garden](https://example.com/garden)\nsee [plan.pdf](../assets/plan.bbb.pdf) first')).toEqual([
            '- read this',
            '  [Garden](https://example.com/garden)',
            '  see [plan.pdf](../assets/plan.bbb.pdf) first',
        ])
    })

    it("leaves a file's reference inside a code block where it is: it is code there", () => {
        expect(quickNoteLines('how to embed\n```md\n![beans](../assets/beans.aaa.webp)\n```\ndone')).toEqual([
            '- how to embed',
            '  ```md',
            '  ![beans](../assets/beans.aaa.webp)',
            '  ```',
            '  done',
        ])
    })

    it("puts a task's words on the line of its checkbox when the note had them on the next", () => {
        expect(quickNoteLines('[ ]\nwater the beans #P1\nby the shed')).toEqual(['- [ ] #P1 water the beans', '  by the shed'])
    })

    it("moves a task's Task Tags to the start of its line, wherever the note had them", () => {
        expect(quickNoteLines('[ ] water the beans #p1 #bug #D-2026-09-20')).toEqual(['- [ ] #P1 #D-2026-09-20 water the beans #bug'])
    })

    it('leaves a tag in a note that is no task where it was written', () => {
        expect(quickNoteLines('water the beans #P1')).toEqual(['- water the beans #P1'])
    })

    it('writes nothing for a note with nothing in it', () => {
        expect(quickNoteLines('  \n \n')).toEqual([])
    })
})

describe('journal separator', () => {
    it('is nothing before an empty entry', () => {
        expect(journalSeparator('')).toBe('')
    })
    it('opens exactly one blank line after content, whether or not it ends with a newline', () => {
        expect(journalSeparator('- a\n')).toBe('\n')
        expect(journalSeparator('- a')).toBe('\n\n')
    })
    it('adds nothing when a blank line is already there', () => {
        expect(journalSeparator('- a\n\n')).toBe('')
    })
})
