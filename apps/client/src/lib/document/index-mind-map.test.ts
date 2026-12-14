import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { backlinksFor, createSchema, ingest, ingestOne, type IndexDoc, searchText, type SqlDb, TASK_PRIORITY_FILTERS, TASK_STATUSES, type TaskQuery, tasksMatching } from './index-db'
import { wrapOo1Db } from './index-db-sqlite'
import { deriveDoc } from './index-derive'
import { propertiesOf } from './properties'

// A [[Mind Map]]'s bullets end with written ids (` ^w9x3f`, ADR 0238), which are the map's and not
// the page's words. The index holds each bullet's label, each task's text and what Search reads
// without them, so no view that shows words from the index shows an id. On any other page the same
// letters are a person's own text and stay.

const BODY = [
    '- Garden ^b2n6d',
    '  - [ ] Sharpen the spade ^w9x3f',
    '  - Beans ^k3j9a ^w9x3f',
    '    - see [[Shed]] ^q7r2m',
    '  - What grows fastest? [[Flashcard]] ^m4n8p',
    '    - Beans ^t5u1v',
    '  - [ ] #P1 Mend the fence ^c6d2e ^f8g4h',
    'prose about the plot ^p0q2z',
].join('\n')

describe('deriving a Mind Map', () => {
    it('reads each bullet’s label without its written id, or its run of them', () => {
        const { blocks } = deriveDoc(BODY, { mindMap: true })
        expect(blocks.map((block) => block.label)).toEqual([
            'Garden',
            'Sharpen the spade',
            'Beans',
            'see [[Shed]]',
            'What grows fastest? [[Flashcard]]',
            'Beans',
            '#P1 Mend the fence',
            'prose about the plot ^p0q2z',
        ])
    })

    it('reads each task’s text, and what a Task Text Filter searches, without its id', () => {
        const { tasks } = deriveDoc(BODY, { mindMap: true })
        expect(tasks.map((task) => [task.line, task.text, task.titleKey, task.priority])).toEqual([
            [1, 'Sharpen the spade', 'sharpen the spade', null],
            [6, '#P1 Mend the fence', 'mend the fence', 1],
        ])
    })

    it('gives Search each bullet’s words without its id', () => {
        const { blocks, searchText: read } = deriveDoc(BODY, { mindMap: true })
        expect(blocks.map((block) => read.get(block.localId) ?? block.text)).toEqual([
            // A block's text is held without its indentation.
            '- Garden',
            '- [ ] Sharpen the spade',
            '- Beans',
            '- see [[Shed]]',
            '- What grows fastest? [[Flashcard]]',
            '- Beans',
            '- [ ] #P1 Mend the fence',
            'prose about the plot ^p0q2z',
        ])
    })

    it('keeps each block’s lines and its text as written', () => {
        const plain = deriveDoc(BODY)
        const map = deriveDoc(BODY, { mindMap: true })
        const where = (rows: typeof plain) => rows.blocks.map((block) => [block.startLine, block.endLine, block.text])
        expect(where(map)).toEqual(where(plain))
        expect(map.links).toEqual(plain.links)
    })

    it('keeps the id of a bullet with continuation lines out of its label, and the lines after it as they are', () => {
        const { blocks, searchText: read } = deriveDoc('- Beans ^k3j9a\n  sown in May ^w9x3f', { mindMap: true })
        expect(blocks[0].label).toBe('Beans')
        expect(read.get(0)).toBe('- Beans\nsown in May ^w9x3f')
    })

    it('gives a bullet that is only an id an empty label', () => {
        const { blocks } = deriveDoc('- ^k3j9a\n- Beans', { mindMap: true })
        expect(blocks.map((block) => block.label)).toEqual(['', 'Beans'])
    })

    it('keeps the same letters on a page that is no Mind Map', () => {
        const { blocks, tasks, searchText: read } = deriveDoc(BODY)
        expect(blocks.map((block) => block.label)).toEqual([
            'Garden ^b2n6d',
            'Sharpen the spade ^w9x3f',
            'Beans ^k3j9a ^w9x3f',
            'see [[Shed]] ^q7r2m',
            'What grows fastest? [[Flashcard]] ^m4n8p',
            'Beans ^t5u1v',
            '#P1 Mend the fence ^c6d2e ^f8g4h',
            'prose about the plot ^p0q2z',
        ])
        expect(tasks.map((task) => task.text)).toEqual(['Sharpen the spade ^w9x3f', '#P1 Mend the fence ^c6d2e ^f8g4h'])
        expect(read.size).toBe(0)
    })

    it('reads a Template that is a Mind Map the same way', () => {
        const { blocks } = deriveDoc('- Garden ^b2n6d', { template: true, mindMap: true })
        expect(blocks[0].label).toBe('Garden')
    })
})

let sqlite3: Awaited<ReturnType<typeof sqlite3InitModule>>

beforeAll(async () => {
    sqlite3 = await sqlite3InitModule()
})

let db: SqlDb

beforeEach(() => {
    db = wrapOo1Db(new sqlite3.oo1.DB(':memory:'))
    createSchema(db)
})

/** A page as a store hands it to the index: its body, and its Frontmatter as property rows. */
const page = (concept: string, text: string, frontmatter: Record<string, unknown> = {}): IndexDoc => ({ concept, kind: 'page', aliases: [], text, properties: propertiesOf(frontmatter) })
const mindMap = (concept: string, text: string): IndexDoc => page(concept, text, { mindmap: true })

const everyTask = (extra: Partial<TaskQuery> = {}): TaskQuery => ({ concept: null, statuses: TASK_STATUSES, priorities: TASK_PRIORITY_FILTERS, due: 'any', groupBy: 'document', today: '2026-12-12', ...extra })

/** A Search hit's snippet as plain text. */
const snippets = (query: string) => searchText(db, query, 0, 10).groups.map((group) => [group.concept, group.hits.map((hit) => hit.snippet.map((segment) => segment.text).join(''))])

describe('a Mind Map in the Derived Index', () => {
    it('lists its tasks without their written ids, as the Tasks View and a Kanban card show them', () => {
        ingest(db, [mindMap('Garden plan', BODY)])
        // A task with a priority is listed first.
        expect(tasksMatching(db, everyTask(), 0, 10).hits.map((hit) => [hit.line, hit.text, hit.breadcrumb])).toEqual([
            [6, '#P1 Mend the fence', ['Garden']],
            [1, 'Sharpen the spade', ['Garden']],
        ])
    })

    it('names a task’s Parent Task without its id', () => {
        ingest(db, [mindMap('Garden plan', '- [ ] Tidy the shed ^b2n6d\n  - [ ] Sharpen the spade ^w9x3f')])
        expect(tasksMatching(db, everyTask(), 0, 10).hits.map((hit) => [hit.text, hit.parentTask])).toEqual([
            ['Tidy the shed', null],
            ['Sharpen the spade', 'Tidy the shed'],
        ])
    })

    it('keeps the same letters on a task of a page that is no Mind Map', () => {
        ingest(db, [page('Garden notes', BODY, { status: 'draft' })])
        expect(tasksMatching(db, everyTask(), 0, 10).hits.map((hit) => [hit.line, hit.text, hit.breadcrumb])).toEqual([
            [6, '#P1 Mend the fence ^c6d2e ^f8g4h', ['Garden ^b2n6d']],
            [1, 'Sharpen the spade ^w9x3f', ['Garden ^b2n6d']],
        ])
    })

    it('does not find a task by its id in a Task Text Filter, and does on a page that is no Mind Map', () => {
        ingest(db, [mindMap('Garden plan', BODY), page('Garden notes', BODY)])
        expect(tasksMatching(db, everyTask({ textFilter: 'w9x3f' }), 0, 10).hits.map((hit) => hit.concept)).toEqual(['Garden notes'])
    })

    it('quotes a Linked reference, and the bullets above it, without their ids', () => {
        ingest(db, [mindMap('Garden plan', BODY), page('Shed', '')])
        const [group] = backlinksFor(db, 'Shed')
        expect(group.refs.map((ref) => [ref.line, ref.breadcrumb, ref.subtree.map((node) => node.text)])).toEqual([[3, ['Garden', 'Beans'], ['see [[Shed]]']]])
    })

    it('gives a Flashcard its Question and its Answer without their ids', () => {
        ingest(db, [mindMap('Garden plan', BODY)])
        const [group] = backlinksFor(db, 'Flashcard')
        expect(group.refs.map((ref) => ref.subtree.map((node) => node.text))).toEqual([['What grows fastest? [[Flashcard]]', 'Beans']])
    })

    it('keeps the ids in a Linked reference from a page that is no Mind Map', () => {
        ingest(db, [page('Garden notes', BODY), page('Shed', '')])
        const [group] = backlinksFor(db, 'Shed')
        expect(group.refs.map((ref) => [ref.breadcrumb, ref.subtree.map((node) => node.text)])).toEqual([[['Garden ^b2n6d', 'Beans ^k3j9a ^w9x3f'], ['see [[Shed]] ^q7r2m']]])
    })

    it('shows a Search result’s words, and the bullets above it, without their ids', () => {
        ingest(db, [mindMap('Garden plan', BODY)])
        expect(snippets('spade')).toEqual([['Garden plan', ['- [ ] Sharpen the spade']]])
        expect(snippets('fence')).toEqual([['Garden plan', ['- [ ] #P1 Mend the fence']]])
        expect(searchText(db, 'shed', 0, 10).groups[0].hits[0].breadcrumb).toEqual(['Garden', 'Beans'])
    })

    it('does not find a Mind Map by an id’s letters, and finds any other page by them', () => {
        ingest(db, [mindMap('Garden plan', BODY), page('Garden notes', BODY)])
        expect(snippets('w9x3f')).toEqual([['Garden notes', ['- [ ] Sharpen the spade ^w9x3f', '- Beans ^k3j9a ^w9x3f']]])
        // A paragraph is no bullet, so its letters are its own on a Mind Map too.
        expect(snippets('p0q2z').map(([concept]) => concept).sort()).toEqual(['Garden notes', 'Garden plan'])
    })

    it('keeps the ids out of the passages Semantic Search reads', () => {
        ingest(db, [mindMap('Garden plan', '- Garden ^b2n6d\n  - Beans ^k3j9a ^w9x3f')])
        const passages = db.all<{ text: string }>('SELECT text FROM passages').map((row) => row.text)
        expect(passages.join('\n')).toContain('Beans')
        expect(passages.join('\n')).not.toContain('^')
    })

    it('keeps each block’s own text and lines as written', () => {
        ingest(db, [mindMap('Garden plan', '- Garden ^b2n6d\n  - [ ] Sharpen the spade ^w9x3f')])
        expect(db.all<{ start_line: number; text: string }>('SELECT start_line, text FROM blocks ORDER BY local_id')).toEqual([
            { start_line: 0, text: '- Garden ^b2n6d' },
            { start_line: 1, text: '- [ ] Sharpen the spade ^w9x3f' },
        ])
    })

    it('reads a page again when it becomes a Mind Map, though its body is the same', () => {
        const body = '- [ ] Sharpen the spade ^w9x3f'
        const texts = () => tasksMatching(db, everyTask(), 0, 10).hits.map((hit) => hit.text)
        ingest(db, [page('Garden plan', body)])
        expect(texts()).toEqual(['Sharpen the spade ^w9x3f'])
        ingestOne(db, mindMap('Garden plan', body))
        expect(texts()).toEqual(['Sharpen the spade'])
        ingestOne(db, page('Garden plan', body, { mindmap: false }))
        expect(texts()).toEqual(['Sharpen the spade ^w9x3f'])
    })
})
