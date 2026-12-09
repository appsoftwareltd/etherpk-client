/**
 * A board on a synced graph reads and writes tasks in documents no tab shows. Its watch on those
 * documents changes as its filters do, and a document let go of has its engine retired. A lane
 * move must find each task as it is, however the watch changed just before. The Task Editor's
 * first read is the Client's (`task-editor/synced-reads.test.ts`).
 */
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'

import { createDocumentWatch } from '#lib/document/document-watch.js'
import { syncedGraphOnTwoDevices } from '#lib/extensions/testing.js'

import { moveTasks } from './lane-move'

const PAGES = { Garden: '- [ ] water the beans', Kitchen: '- [ ] wipe the shelves' }

describe('a board whose filter hid a document and showed it again', () => {
    it("moves that document's card to another lane", async () => {
        const { here, textElsewhere, eventually } = await syncedGraphOnTwoDevices(PAGES)
        const watch = createDocumentWatch(() => here)
        watch.watch(['Garden', 'Kitchen'])
        watch.watch(['Kitchen'])
        watch.watch(['Garden', 'Kitchen'])
        watch.watch(['Kitchen'])

        const moved = await moveTasks(here, [{ concept: 'Garden', line: 0, text: 'water the beans' }], 'doing')
        expect(moved).toMatchObject({ moved: 1, refused: 0 })
        await eventually(async () => expect(await textElsewhere('Garden')).toBe('- [ ] #D water the beans'))
        watch.dispose()
    })
})
