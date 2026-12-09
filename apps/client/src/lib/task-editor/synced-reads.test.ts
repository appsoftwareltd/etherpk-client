/**
 * The Task Editor on a synced graph reads a task in a document no tab shows. The Tasks View's and a
 * board's watch on those documents changes as their filters do, and a document let go of has its
 * engine retired: the editor's first read must find the task as it is, however the watch changed
 * just before.
 */
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createDocumentWatch } from '#lib/document/document-watch.js'
import { syncedGraphOnTwoDevices } from '#lib/extensions/testing.js'

import { caretBlock } from '#lib/document/caret-block.js'
import { writeInPlaceOrJournal } from '#lib/document/journal-placement.js'

import { readEditedTask } from './task-editor-writes'

const PAGES = { Garden: '- [ ] water the beans', Kitchen: '- [ ] wipe the shelves' }

describe('the Task Editor after a filter hid a document and showed it again', () => {
    it('reads that document\'s task as it is', async () => {
        const { here } = await syncedGraphOnTwoDevices(PAGES)
        const watch = createDocumentWatch(() => here)
        watch.watch(['Garden', 'Kitchen'])
        watch.watch(['Kitchen'])
        watch.watch(['Garden', 'Kitchen'])

        expect(await readEditedTask(here, { document: 'Garden', line: 0, text: 'water the beans' })).toMatchObject({
            ok: true,
            task: { concept: 'Garden', line: 0, expected: '- [ ] water the beans' },
        })
        watch.dispose()
    })
})

describe('a new task written into a document a filter let go of', () => {
    it("is written in place of the line it was made from, and reaches the other device", async () => {
        const { here, textElsewhere, eventually } = await syncedGraphOnTwoDevices({ ...PAGES, Shed: '- mend the fence #bug' })
        const watch = createDocumentWatch(() => here)
        watch.watch(['Shed', 'Kitchen'])
        watch.watch(['Kitchen'])

        const block = caretBlock('- mend the fence #bug', 0)!
        const written = await writeInPlaceOrJournal(here, { document: 'Shed', block }, ['- [ ] mend the fence #bug'], {
            day: '2026-11-03',
            concept: 'Shed',
            sameConcept: (name) => name === 'Shed',
        })
        expect(written).toEqual({ where: 'in-place', document: 'Shed', line: 0 })
        await eventually(async () => expect(await textElsewhere('Shed')).toBe('- [ ] mend the fence #bug'))
        watch.dispose()
    })
})
