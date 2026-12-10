import { describe, expect, it } from 'vitest'

import { ancestorChain, blockConceptChain, deriveDoc, deriveTitleLinks, matchesTaskTextFilter, parseTaskTextFilter, taskTagsKey } from './index-derive'
import { isScopedBy } from './wikilink/rename'

describe('deriveDoc', () => {
    it('flattens the block tree into rows with parentage and order', () => {
        const { blocks } = deriveDoc('# A\n- one\n  - two')
        expect(blocks.map((b) => [b.kind, b.parentId, b.ord])).toEqual([
            ['heading', null, 0],
            ['bullet', 0, 0],
            ['bullet', 1, 0],
        ])
    })

    it('strips markers for the breadcrumb label', () => {
        const { blocks } = deriveDoc('# Heading\n- [ ] a task\n- plain')
        expect(blocks.map((b) => b.label)).toEqual(['Heading', 'a task', 'plain'])
    })

    it('tags each wikilink with its containing block', () => {
        const { blocks, links } = deriveDoc('## Tasks\n- see [[Project]]\n  - and [[Detail]]')
        const project = links.find((l) => l.concept === 'Project')!
        const detail = links.find((l) => l.concept === 'Detail')!
        expect(ancestorChain(blocks, project.blockLocalId)).toEqual(['Tasks', 'see [[Project]]'])
        expect(ancestorChain(blocks, detail.blockLocalId)).toEqual([
            'Tasks',
            'see [[Project]]',
            'and [[Detail]]',
        ])
    })

    it('derives tasks with completion state', () => {
        const { tasks } = deriveDoc('- [ ] todo\n- [x] done\n- not a task')
        expect(tasks).toMatchObject([
            { blockLocalId: 0, done: false, text: 'todo', line: 0 },
            { blockLocalId: 1, done: true, text: 'done', line: 1 },
        ])
    })

    it('records the nearest task above a task, through plain bullets, and none under no task', () => {
        const { tasks } = deriveDoc('- [ ] top\n  - note\n    - [ ] inner\n      - [ ] innermost\n- plain\n  - [ ] under a bullet')
        const parentOf = (text: string) => {
            const parent = tasks.find((task) => task.text === text)?.parentTaskLocalId
            return tasks.find((task) => task.blockLocalId === parent)?.text ?? null
        }
        expect(parentOf('top')).toBeNull()
        expect(parentOf('inner')).toBe('top')
        expect(parentOf('innermost')).toBe('inner')
        expect(parentOf('under a bullet')).toBeNull()
    })

    it('parses the Task Tag run into columns, keeping the authored text intact', () => {
        const { tasks } = deriveDoc('- [ ] #P1 #W #D-2026-09-15 Fix the login redirect')
        expect(tasks[0]).toEqual({
            blockLocalId: 0,
            parentTaskLocalId: null,
            titleKey: 'fix the login redirect',
            tagsKey: ' p1 w d-2026-09-15 ',
            done: false,
            // The stored text keeps its tags: the Tasks View strips them for display, and the
            // write-back's stale-line guard needs the line as authored.
            text: '#P1 #W #D-2026-09-15 Fix the login redirect',
            line: 0,
            priority: 1,
            waiting: true,
            doing: false,
            test: false,
            cancelled: false,
            archived: false,
            due: '2026-09-15',
            completion: null,
            scheduled: null,
            freeTag: null,
        })
    })

    it('keeps the first Free Tag, lower-cased, wherever it is written', () => {
        expect(deriveDoc('- [ ] #Paint #P1 Fix the gate #bug').tasks[0]).toMatchObject({ priority: 1, freeTag: 'paint' })
        expect(deriveDoc('- [ ] Fix the `#gate` #bug').tasks[0].freeTag).toBe('bug')
        expect(deriveDoc('- [ ] Fix the gate').tasks[0].freeTag).toBeNull()
    })

    it('reads a Task Tag in any case into its column', () => {
        expect(deriveDoc('- [ ] #p2 #w #d-2026-09-15 #s-2026-09-10 Fix the gate').tasks[0]).toMatchObject({
            priority: 2,
            waiting: true,
            due: '2026-09-15',
            scheduled: '2026-09-10',
        })
    })

    it('chains both outliner-block AND heading ancestors (user test case)', () => {
        const md = [
            '# [[Header 1]]',
            '',
            'Test',
            '',
            '## [[Header 2]]',
            '',
            'Test',
            '',
            '### [[Header 3]]',
            '',
            '[[Concern 2]]',
            '',
            '- Test',
            '  - Test yjis **out**',
            '    - [[Concern 1]]',
            '      - [[Concern 2]]',
        ].join('\n')
        const { blocks, links } = deriveDoc(md)
        const concern2 = links.filter((l) => l.concept === 'Concern 2')
        expect(concern2).toHaveLength(2)

        // The standalone [[Concern 2]] right under ### Header 3: heading ancestry only.
        expect(ancestorChain(blocks, concern2[0].blockLocalId)).toEqual([
            '[[Header 1]]',
            '[[Header 2]]',
            '[[Header 3]]',
            '[[Concern 2]]',
        ])

        // The deeply-nested [[Concern 2]]: outliner parents + the heading spine above.
        expect(ancestorChain(blocks, concern2[1].blockLocalId)).toEqual([
            '[[Header 1]]',
            '[[Header 2]]',
            '[[Header 3]]',
            'Test',
            'Test yjis **out**',
            '[[Concern 1]]',
            '[[Concern 2]]',
        ])
    })

    it('does not index a wikilink inside a code fence', () => {
        const { links } = deriveDoc('- real [[Yes]]\n\n```\n[[No]]\n```')
        expect(links.map((l) => l.concept)).toEqual(['Yes'])
    })
})

describe('fenced code blocks', () => {
    it('does not lift phantom tasks out of a code fence', () => {
        const md = ['- [ ] a real task', '```markdown', '- [ ] documenting the syntax', '```'].join('\n')
        expect(deriveDoc(md).tasks.map((t) => t.text)).toEqual(['a real task'])
    })

    it('never contributes a task from an encrypted block, whatever it holds', () => {
        const md = ['```etherpk-cipher', '- [ ] leaked', '```', '- [ ] visible'].join('\n')
        expect(deriveDoc(md).tasks.map((t) => t.text)).toEqual(['visible'])
    })

    it('is not closed early by a shorter run of the other fence character', () => {
        const md = ['````', '~~~', '- [ ] still inside', '````', '- [ ] outside'].join('\n')
        expect(deriveDoc(md).tasks.map((t) => t.text)).toEqual(['outside'])
    })

    it('reads an unterminated fence as plain text, exactly as the editor shows it', () => {
        // Editor Content Rules → "Inside a block": an unterminated opener yields no block, so
        // the author sees a task below it, and the index must agree.
        expect(deriveDoc('```\n- [ ] never closed').tasks.map((t) => t.text)).toEqual(['never closed'])
    })

    it('still runs an unterminated protected fence to the end of the document', () => {
        expect(deriveDoc('```etherpk-cipher\n- [ ] never closed').tasks).toEqual([])
    })

    it('abandons a stray fence that a dedent leaves behind, so the task below it stays visible', () => {
        // Live, 2026-09-11 (second report): an unbalanced fence inside a nested block. The
        // editor abandons the stray opener at the first dedented line and shows a task;
        // running it on to the next top-level fence instead hid that task.
        const md = [
            '- ', '- ', '- ', '- TEst', '  - Test',
            '    - ```', '      ```', '      Test content', '      ', '      ```',
            '- ', '', '- ', '  - [ ] #P1 Tes ttyhsd asdhk jashdk ashlkdlhaskd hkaj ', '', 'Tets', '',
            '```', 'Test', '```', '', '````', 'Test', '````',
        ].join('\n')
        expect(deriveDoc(md).tasks.map((t) => t.text)).toEqual(['#P1 Tes ttyhsd asdhk jashdk ashlkdlhaskd hkaj '])
    })

    it('reads a fence opened on a bullet line, so a task after that block is not swallowed', () => {
        // Live, 2026-09-11: a task written after a nested `- ``` ` block vanished from the Tasks
        // View. The opener sat on the bullet line, which the scanner did not read as a fence, so
        // the block's CLOSER opened a phantom fence that ran on to the next top-level block.
        const md = [
            '- TEst',
            '  - Test',
            '    - ```',
            '      Test content',
            '      ```',
            '- ',
            '  - [ ] #P1 after a nested fence',
            '',
            'Tets',
            '',
            '```',
            '- [ ] Test',
            '```',
        ].join('\n')
        expect(deriveDoc(md).tasks.map((t) => t.text)).toEqual(['#P1 after a nested fence'])
    })

    it('drops the Task Concepts of a task it excludes', () => {
        const md = ['- [[Acme]] work', '  ```', '  - [ ] fenced', '  ```'].join('\n')
        expect(deriveDoc(md).taskConcepts).toEqual([])
    })
})

describe('protected content contributes nothing to the index', () => {
    // The [[Derived Index]] is plaintext at rest in OPFS and outlives the session, so a
    // [[Protected Document]] must give it nothing at all — not its text, and not the references it
    // makes. A link escaping would be the quieter leak of the two: it would reveal, from a page
    // anyone can read, that a protected block points at something.
    it('extracts no wikilink from inside a protected fence', () => {
        const md = ['- see [[Visible]]', '```etherpk-cipher', 'AQQAAAGZaLmAAG5vdGUgWyxbU2VjcmV0XV0', '```'].join('\n')

        const { links } = deriveDoc(md)

        expect(links.map((l) => l.concept)).toEqual(['Visible'])
    })

    it('extracts no wikilink even when the fence body is plaintext that looks like a link', () => {
        const md = ['```etherpk-cipher', 'see [[Secret Target]]', '```'].join('\n')

        expect(deriveDoc(md).links).toEqual([])
    })

    it('extracts no task from inside a protected fence', () => {
        const md = ['- [ ] visible', '```etherpk-cipher', '- [ ] hidden', '```'].join('\n')

        expect(deriveDoc(md).tasks.map((t) => t.line)).toEqual([0])
    })
})

describe('Inline HTML is searched by its words, not its tags', () => {
    it('leaves the tags of a drawn element out of what search reads, and keeps the words', () => {
        const { blocks, searchText } = deriveDoc('- <span style="color: red">water</span> the beans\n- plain line')
        expect(searchText.get(blocks[0].localId)).toBe('- water the beans')
        expect(searchText.get(blocks[1].localId)).toBeUndefined()
    })

    it('reads HTML the editor shows as text as written', () => {
        const { blocks, searchText } = deriveDoc('- <abbr>HTML</abbr> and `<b>code</b>`')
        expect(searchText.get(blocks[0].localId)).toBeUndefined()
    })

    it('reads the body below Frontmatter by its words, as in a document without it', () => {
        const { blocks, searchText } = deriveDoc('---\ntitle: <b>Garden</b>\n---\n- <b>water</b> the beans\n- plain line')
        const water = blocks.find((b) => b.label.includes('the beans'))!
        expect(searchText.get(water.localId)).toBe('- water the beans')
        expect(searchText.get(blocks.find((b) => b.label === 'plain line')!.localId)).toBeUndefined()
    })
})

describe('an Extension Fence is never read as writing (ADR 0138)', () => {
    const doc = ['- Garden plan', '  ```garden.plan', '  {"id":"k1"}', '  {"type":"text","text":"Raised beds"}', '  ```', '- Water the beans'].join('\n')

    it("leaves the fence's lines out of what search and Semantic Search read for its block", () => {
        const { blocks, searchText } = deriveDoc(doc)
        const block = blocks.find((b) => b.label === 'Garden plan')!
        expect(searchText.get(block.localId)).toBe('- Garden plan\n\n\n\n')
        expect(searchText.get(blocks.find((b) => b.label === 'Water the beans')!.localId)).toBeUndefined()
    })

    it('reads an ordinary fence named by an extension’s id alone as written', () => {
        const { blocks, searchText } = deriveDoc(['- Tour', '  ```video', '  https://youtu.be/abcdefghijk', '  ```'].join('\n'))
        expect(searchText.get(blocks[0].localId)).toBeUndefined()
    })
})

describe('deriveTitleLinks', () => {
    it('yields nothing for a plain title', () => {
        expect(deriveTitleLinks('Physics')).toEqual([])
    })

    it('reads the scope out of a scoped concept, with its columns in the title', () => {
        // The [[Scope]] of a [[Scoped Concept]] is a wikilink like any other: the page named
        // `[[Physics]] Quantum` references Physics by its name alone (ADR 0083).
        expect(deriveTitleLinks('[[Physics]] Quantum')).toEqual([
            { concept: 'Physics', matchStart: 0, matchEnd: 11 },
        ])
    })

    it('yields every nesting level, outermost first', () => {
        expect(deriveTitleLinks('[[[[Physics]] Quantum]] Field Theory')).toEqual([
            { concept: '[[Physics]] Quantum', matchStart: 0, matchEnd: 23 },
            { concept: 'Physics', matchStart: 2, matchEnd: 13 },
        ])
    })

    it('counts a scope exactly when a rename of it would carry the page (the cascade rule)', () => {
        // One scan, not two: a page references its scope precisely when `isScopedBy` says a
        // rename of that scope drags the page along. A link inside a code span is neither.
        for (const title of ['[[Physics]] Quantum', '`[[Physics]]` notes', 'Physics', '[[[[Physics]] Q]] F']) {
            const derived = deriveTitleLinks(title).some((l) => l.concept === 'Physics')
            expect(derived, title).toBe(isScopedBy(title, 'Physics'))
        }
        expect(deriveTitleLinks('`[[Physics]]` notes')).toEqual([])
    })
})

// The concepts a line answers to through its outline, nearest first: what a Kanban Board offers
// for the caret's block (ADR 0113), by the rule the index files a task's Task Concepts under.
describe('blockConceptChain', () => {
    const text = ['# Work on [[Acme]]', '- Call with [[Bob]] about [[Hiring]]', '  - [ ] Send [[Bob]] the quote', '    continued', '- Unlinked']
        .join('\n')

    it("walks out from the line: its own links, then each ancestor's, headings included", () => {
        expect(blockConceptChain(text, 2)).toEqual([
            { concept: 'Bob', depth: 0 },
            { concept: 'Hiring', depth: 1 },
            { concept: 'Acme', depth: 2 },
        ])
    })

    it('reads a continuation line as part of the block it continues', () => {
        expect(blockConceptChain(text, 3).map((c) => c.concept)).toEqual(['Bob', 'Hiring', 'Acme'])
    })

    it('names each concept once, where it is nearest, whatever its case', () => {
        expect(blockConceptChain('- [[acme]]\n  - [[Acme]] and [[ACME]]', 1)).toEqual([{ concept: 'Acme', depth: 0 }])
    })

    it('agrees with the Task Concepts the index derives for a task on that line', () => {
        const { tasks, taskConcepts } = deriveDoc(text)
        const task = tasks.find((t) => t.line === 2)!
        const indexed = taskConcepts.filter((row) => row.blockLocalId === task.blockLocalId).map((row) => row.concept)
        expect(blockConceptChain(text, 2).map((c) => c.concept)).toEqual(indexed)
    })

    it('finds nothing on a line outside every block, and only the ancestors\' links on a block with none of its own', () => {
        expect(blockConceptChain('- a\n\n- b', 1)).toEqual([])
        expect(blockConceptChain(text, 4)).toEqual([{ concept: 'Acme', depth: 1 }])
    })
})

describe('a Task Text Filter', () => {
    it('splits what is typed into words and tags, in any order', () => {
        expect(parseTaskTextFilter('  Paint #Bug the #urgent gate ')).toEqual({ words: 'paint the gate', tags: ['bug', 'urgent'] })
        expect(parseTaskTextFilter('#bug')).toEqual({ words: '', tags: ['bug'] })
        expect(parseTaskTextFilter('GATE')).toEqual({ words: 'gate', tags: [] })
    })

    it('reads the shape of a Task Tag as a tag, dates included', () => {
        expect(parseTaskTextFilter('#P1 #D-2026-11-04')).toEqual({ words: '', tags: ['p1', 'd-2026-11-04'] })
    })

    it('leaves as words what no tag can be: a number, a hash inside a word, and a stray hyphen', () => {
        expect(parseTaskTextFilter('#123')).toEqual({ words: '#123', tags: [] })
        expect(parseTaskTextFilter('c# item#4')).toEqual({ words: 'c# item#4', tags: [] })
        expect(parseTaskTextFilter('#bug-')).toEqual({ words: '#bug-', tags: [] })
    })

    it('takes a hash on its own as a tag not yet typed, which asks for nothing', () => {
        expect(parseTaskTextFilter('#')).toBeNull()
        expect(parseTaskTextFilter('gate #')).toEqual({ words: 'gate', tags: [] })
    })

    it('is null when nothing is asked', () => {
        expect(parseTaskTextFilter('')).toBeNull()
        expect(parseTaskTextFilter('   ')).toBeNull()
    })

    it('tells whether a task passes, as the query does', () => {
        const passes = (typed: string, label: string) => matchesTaskTextFilter(parseTaskTextFilter(typed)!, label)
        expect(passes('gate', '#P1 Paint the Gate #bug')).toBe(true)
        expect(passes('bug', '#P1 Paint the Gate #bug')).toBe(false)
        expect(passes('#bug', '#P1 Paint the Gate #bug')).toBe(true)
        expect(passes('#p1', '#P1 Paint the Gate #bug')).toBe(true)
        expect(passes('#bu', '#P1 Paint the Gate #bug')).toBe(false)
        expect(passes('gate #bug', '#P1 Paint the Gate #bug')).toBe(true)
        expect(passes('gate #urgent', '#P1 Paint the Gate #bug')).toBe(false)
        expect(passes('hinge #bug', '#P1 Paint the Gate #bug')).toBe(false)
    })
})

describe('taskTagsKey', () => {
    it('holds each tag on the line, lower-cased and marked off by spaces', () => {
        expect(taskTagsKey('#P1 #W Paint the Gate #Bug #urgent')).toBe(' p1 w bug urgent ')
    })

    it('is empty for a task with no tags', () => {
        expect(taskTagsKey('Paint the gate')).toBe('')
    })

    it('holds a Free Tag on a task with no other words', () => {
        expect(taskTagsKey('#bug')).toBe(' bug ')
    })
})
