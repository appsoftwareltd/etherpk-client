/**
 * A task that is a [[Mind Map]]'s Node ends its first line with a written id (` ^w9x3f`, or a run of
 * them, ADR 0238), which the map finds only at the line's end. Every writer of a task's line keeps
 * the id there: the Task Editor's title, Free Tags, status, priority and dates, the `#` helper, and
 * the tidy that moves a Task Tag into the run.
 */

import { describe, expect, it } from 'vitest'

import { newTaskLines, readTaskStructure, taskLineWithFreeTag, taskLineWithTitle } from './task-structure'
import { applyStrayTaskTags, applyTaskTag, taskLineWith, toggleTaskLine } from './task-tags'

const NODE = '- [ ] Sharpen the spade ^w9x3f'

describe('adding and removing a Free Tag on a task with a written id', () => {
    it('writes the tag before the id', () => {
        expect(taskLineWithFreeTag(NODE, 'garden', true)).toBe('- [ ] Sharpen the spade #garden ^w9x3f')
    })

    it('writes the tag before a run of ids', () => {
        expect(taskLineWithFreeTag('  - [x] #P2 Sharpen the spade ^k3j9a ^w9x3f', 'shed', true)).toBe('  - [x] #P2 Sharpen the spade #shed ^k3j9a ^w9x3f')
    })

    it('keeps a line that has the tag as it is, trailing space and all', () => {
        expect(taskLineWithFreeTag('- [ ] Sharpen the spade #garden ^w9x3f  ', 'Garden', true)).toBe('- [ ] Sharpen the spade #garden ^w9x3f  ')
    })

    it('takes a tag out and leaves the id last, one space before it', () => {
        expect(taskLineWithFreeTag('- [ ] Sharpen the spade #garden ^w9x3f', 'garden', false)).toBe(NODE)
        expect(taskLineWithFreeTag('- [ ] #garden Sharpen the spade ^w9x3f', 'garden', false)).toBe(NODE)
    })

    it('writes a tag on a task with no words between the checkbox and the id', () => {
        expect(taskLineWithFreeTag('- [ ]  ^w9x3f', 'garden', true)).toBe('- [ ] #garden ^w9x3f')
    })

    it('leaves a task with no words its own space when its last tag goes', () => {
        // A bullet with no words keeps the space that makes it a bullet, and the id is led by one more.
        expect(taskLineWithFreeTag('- [ ] #garden ^w9x3f', 'garden', false)).toBe('- [ ]  ^w9x3f')
    })

    it('adds a tag at the end of a line that has no id', () => {
        expect(taskLineWithFreeTag('- [ ] Sharpen the spade', 'garden', true)).toBe('- [ ] Sharpen the spade #garden')
    })
})

describe('retitling a task with a written id', () => {
    it('keeps the id last when the task has Free Tags', () => {
        expect(taskLineWithTitle('- [ ] #P2 Sharpen the spade #garden ^w9x3f', 'Oil the spade')).toBe('- [ ] #P2 Oil the spade #garden ^w9x3f')
    })

    it('keeps a run of ids, in the order written', () => {
        expect(taskLineWithTitle('- [ ] Sharpen the spade ^k3j9a ^w9x3f', 'Oil the spade')).toBe('- [ ] Oil the spade ^k3j9a ^w9x3f')
    })

    it('writes a Free Tag typed in the title before the id', () => {
        expect(taskLineWithTitle(NODE, 'Sharpen the spade #garden')).toBe('- [ ] Sharpen the spade #garden ^w9x3f')
    })

    it('writes a Task Tag typed in the title into the run', () => {
        expect(taskLineWithTitle(NODE, 'Sharpen the spade #P2')).toBe('- [ ] #P2 Sharpen the spade ^w9x3f')
    })

    it('writes the id once when the title is typed with it', () => {
        expect(taskLineWithTitle(NODE, 'Oil the spade ^w9x3f')).toBe('- [ ] Oil the spade ^w9x3f')
        expect(taskLineWithTitle(NODE, 'Oil the spade ^w9x3f #garden')).toBe('- [ ] Oil the spade #garden ^w9x3f')
    })

    it('leaves the line alone when the title says what it says already, typed with the id or without', () => {
        const line = '- [ ] Sharpen #garden the spade ^w9x3f'
        expect(taskLineWithTitle(line, 'Sharpen the spade')).toBe(line)
        expect(taskLineWithTitle(line, 'Sharpen the spade ^w9x3f')).toBe(line)
    })

    it('keeps the id of the line, not one typed in its place', () => {
        expect(taskLineWithTitle(NODE, 'Oil the spade ^zzzzz')).toBe('- [ ] Oil the spade ^w9x3f')
    })
})

describe('what the Task Editor shows of a task with a written id', () => {
    it('reads the title without the id', () => {
        expect(readTaskStructure(['- [ ] #P2 Sharpen the spade #garden ^w9x3f'], 0)).toMatchObject({ title: 'Sharpen the spade', priority: 2, freeTags: ['garden'] })
        expect(readTaskStructure(['- [ ] Sharpen the spade ^k3j9a ^w9x3f'], 0)?.title).toBe('Sharpen the spade')
    })

    it('reads a task with no words as having no title', () => {
        expect(readTaskStructure(['- [ ]  ^w9x3f'], 0)?.title).toBe('')
    })

    it('reads a caret that is no id as words', () => {
        expect(readTaskStructure(['- [ ] Sharpen ^w9x3f the spade'], 0)?.title).toBe('Sharpen ^w9x3f the spade')
        expect(readTaskStructure(['- [ ] Raise 2 ^10'], 0)?.title).toBe('Raise 2 ^10')
    })
})

describe('a new task made from a bullet with a written id', () => {
    it('writes the id the title ends with after the task’s Free Tags', () => {
        expect(newTaskLines({ status: 'open', priority: 2, title: 'Sharpen the spade ^w9x3f', freeTags: ['garden'] }, '')).toEqual(['- [ ] #P2 Sharpen the spade #garden ^w9x3f'])
    })

    it('writes it after a Free Tag typed after it in the title', () => {
        expect(newTaskLines({ status: 'doing', priority: null, title: 'Sharpen the spade ^k3j9a ^w9x3f #garden', freeTags: [] }, '')).toEqual(['- [ ] #D Sharpen the spade #garden ^k3j9a ^w9x3f'])
    })
})

describe('the task grammar’s writers on a task with a written id', () => {
    it('writes a priority, a date and a status into the run, before the words and the id', () => {
        expect(taskLineWith(NODE, { priority: 2 })).toBe('- [ ] #P2 Sharpen the spade ^w9x3f')
        expect(taskLineWith(NODE, { due: '2026-12-24', scheduled: '2026-12-20' })).toBe('- [ ] #S-2026-12-20 #D-2026-12-24 Sharpen the spade ^w9x3f')
        expect(taskLineWith('- [ ] #P2 Sharpen the spade ^k3j9a ^w9x3f', { status: 'done', priority: null })).toBe('- [x] Sharpen the spade ^k3j9a ^w9x3f')
    })

    it('moves a Task Tag written after the id into the run, so the id is last again', () => {
        expect(taskLineWith('- [ ] Sharpen the spade ^w9x3f #P2', { status: 'doing' })).toBe('- [ ] #P2 #D Sharpen the spade ^w9x3f')
        expect(applyStrayTaskTags('- [ ] Sharpen the spade ^w9x3f #P2')).toBe('- [ ] #P2 Sharpen the spade ^w9x3f')
    })

    it('toggles a tag with the # helper and ticks the checkbox, the id staying last', () => {
        expect(applyTaskTag(NODE, { kind: 'priority', value: 1 })).toBe('- [ ] #P1 Sharpen the spade ^w9x3f')
        expect(applyTaskTag('- [ ] #W Sharpen the spade ^w9x3f', { kind: 'waiting' })).toBe(NODE)
        expect(toggleTaskLine(NODE, true)).toBe('- [x] Sharpen the spade ^w9x3f')
    })

    it('writes a tag on a task with no words, one space before the id', () => {
        expect(taskLineWith('- [ ]  ^w9x3f', { priority: 2 })).toBe('- [ ] #P2 ^w9x3f')
    })
})
