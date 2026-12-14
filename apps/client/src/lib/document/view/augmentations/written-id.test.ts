import { history, undo, undoDepth } from '@codemirror/commands'
import { EditorSelection, EditorState, type Extension, Transaction, type TransactionSpec } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { editorAnalysis } from '../analysis/editor-analysis'
import { nodeEditor } from '../testing/node-editor-fixture'
import { hiddenSyntaxPieces } from './base-renderer'
import { drawsIdPills, hiddenWrittenIds, typedBeforeId, writtenIdAugmentation, writtenIdGuard, writtenIdPieces } from './written-id'

const MAP = '---\nmindmap: true\n---\n'

const stateOf = (doc: string, extensions: Extension[] = [writtenIdAugmentation()], caret = doc.length) => EditorState.create({ doc, selection: EditorSelection.cursor(caret), extensions: [editorAnalysis(), ...extensions] })
/** The text each pill of `doc` stands over, as the editor draws them over the whole document. */
function pillsIn(doc: string, extensions?: Extension[]): string[] {
    const state = stateOf(doc, extensions)
    return hiddenSyntaxPieces({ pieces: writtenIdPieces }, state, [{ from: 0, to: doc.length }]).map((r) => doc.slice(r.from, r.to))
}

describe('a written id in a document (ADR 0238)', () => {
    const body = '- Beans ^b2n6d\n- Tomatoes ^k3j9a\nprose ^p0q2z\n- ^w9x3f'

    it('is a pill at the end of the bullet that carries it, on a page marked as a Mind Map, and only on a bullet', () => {
        // A bullet with no words keeps the space that makes it a bullet: the pill starts at the id.
        expect(pillsIn(MAP + body)).toEqual([' ^b2n6d', ' ^k3j9a', '^w9x3f'])
    })

    it('is left as the person wrote it on a page that is not a Mind Map', () => {
        expect(pillsIn(body)).toEqual([])
        expect(pillsIn('---\ntitle: Garden\n---\n' + body)).toEqual([])
        expect(pillsIn('---\nmindmap: false\n---\n' + body)).toEqual([])
        // The mark is the frontmatter's: the same words in the body mark nothing, and a block that never closes is no frontmatter.
        expect(pillsIn('- Beans ^b2n6d\nmindmap: true')).toEqual([])
        expect(pillsIn('---\nmindmap: true\n- Beans ^b2n6d')).toEqual([])
    })

    it('reads the mark as every other reader of it does, and again when the frontmatter changes', () => {
        expect(drawsIdPills(stateOf('---\nmindmap: true # the map\n---\n- a ^b2n6d'))).toBe(true)
        const plain = stateOf('---\ntitle: Garden\n---\n- a ^b2n6d')
        expect(drawsIdPills(plain)).toBe(false)
        // The map marks the page: a line written into the frontmatter turns the pills on, and typing in the body leaves them.
        const marked = plain.update({ changes: { from: 4, insert: 'mindmap: true\n' } }).state
        expect(drawsIdPills(marked)).toBe(true)
        expect(drawsIdPills(marked.update({ changes: { from: marked.doc.length, insert: '!' } }).state)).toBe(true)
        expect(drawsIdPills(marked.update({ changes: { from: 4, to: 18 } }).state)).toBe(false)
    })

    it('is not drawn on a line of a code block, where the letters are the code’s own', () => {
        expect(pillsIn(MAP + '- Beans ^b2n6d\n```\n- sample ^k3j9a\n```')).toEqual([' ^b2n6d'])
    })

    it('is not drawn where a Mind Map’s Node editor hides the id itself', () => {
        expect(pillsIn(MAP + body, [writtenIdAugmentation(), writtenIdGuard()])).toEqual([])
    })
})

describe('words typed after a written id’s pill go before it', () => {
    const typed = (doc: string, text: string, caret = doc.length) => {
        const state = stateOf(doc, undefined, caret)
        const spec = typedBeforeId(state, caret, caret, text)
        return spec ? state.update(spec).state : null
    }

    it('joins the block’s words, with the caret after what was typed', () => {
        const after = typed(MAP + '- Beans ^b2n6d', '!')!
        expect(after.doc.line(4).text).toBe('- Beans! ^b2n6d')
        expect(after.selection.main.head).toBe(MAP.length + '- Beans!'.length)
    })

    it('on a block with no words, brings the id the space it needs', () => {
        expect(typed(MAP + '- ^b2n6d', 'Peas')!.doc.line(4).text).toBe('- Peas ^b2n6d')
        // The caret before the id, where a block with no words has it, is the same place.
        expect(typed(MAP + '- ^b2n6d', 'Peas', MAP.length + 2)!.doc.line(4).text).toBe('- Peas ^b2n6d')
    })

    it('is ordinary typing anywhere else: among the words, on a page that is not a Mind Map, in a code block, or with a line break', () => {
        expect(typed(MAP + '- Beans ^b2n6d', '!', MAP.length + 4)).toBeNull()
        expect(typed('- Beans ^b2n6d', '!')).toBeNull()
        const fenced = MAP + '```\n- sample ^k3j9a\n```'
        expect(typed(fenced, '!', fenced.length - 4)).toBeNull()
        expect(typed(MAP + '- Beans ^b2n6d', 'one\ntwo')).toBeNull()
        // A selection typed over is the selection's to replace.
        const state = stateOf(MAP + '- Beans ^b2n6d')
        expect(typedBeforeId(state, MAP.length + 2, state.doc.length, 'x')).toBeNull()
    })
})

describe('an edit by hand that would leave words after a written id puts the id back at the end of its line', () => {
    /** `spec` applied to a Mind Map page whose body is `text`, as the editor's filters leave it. */
    const edit = (text: string, spec: (at: (find: string) => number) => TransactionSpec, extensions?: Extension[]): Transaction => {
        const state = stateOf(MAP + text, extensions)
        return state.update(spec((find) => MAP.length + text.indexOf(find)))
    }
    const body = (tr: Transaction) => tr.state.doc.toString().slice(MAP.length)
    /** The caret after `tr`, written into the body as `|`. */
    const caret = (tr: Transaction) => {
        const head = tr.state.selection.main.head - MAP.length
        return `${body(tr).slice(0, head)}|${body(tr).slice(head)}`
    }
    /** The join Backspace at the start of the second block makes, and Delete at the end of the first: the break and the bullet's mark deleted, the caret at the join. */
    const join = (text: string, extensions?: Extension[]) => edit(text, (at) => ({ changes: { from: at('\n'), to: at('\n') + 3 }, selection: { anchor: at('\n') }, userEvent: 'delete' }), extensions)

    it('a block joined onto the id’s line: its words go where a join puts them on any page, the id after them, the caret at the join', () => {
        expect(caret(join('- Beans ^b2n6d\n- Peas'))).toBe('- Beans|Peas ^b2n6d')
        // The same join with no id, for the words and the caret.
        expect(caret(join('- Beans\n- Peas'))).toBe('- Beans|Peas')
    })

    it('two blocks that both have an id: the line keeps both as a run, in order', () => {
        expect(caret(join('- Beans ^b2n6d\n- Peas ^k3j9a'))).toBe('- Beans|Peas ^b2n6d ^k3j9a')
        // A run stays a run, before the joined block's id.
        expect(caret(join('- Beans ^b2n6d ^w9x3f\n- Peas ^k3j9a'))).toBe('- Beans|Peas ^b2n6d ^w9x3f ^k3j9a')
    })

    it('a block with no words either side: the id keeps the one space it needs', () => {
        expect(caret(join('- ^b2n6d\n- Peas'))).toBe('- |Peas ^b2n6d')
        expect(caret(join('- Beans ^b2n6d\n- ^k3j9a'))).toBe('- Beans| ^b2n6d ^k3j9a')
        // Joined onto a block with no id, an id that had the bullet's own space before it is given one.
        expect(caret(join('- Beans\n- ^k3j9a'))).toBe('- Beans| ^k3j9a')
    })

    it('a block joined onto another’s second line: its id goes to the end of that block’s first line, after the ids there', () => {
        const text = '- Beans ^b2n6d\n  sown in May\n- Peas ^k3j9a'
        const tr = edit(text, (at) => ({ changes: { from: at('\n- Peas'), to: at('Peas') }, selection: { anchor: at('\n- Peas') }, userEvent: 'delete' }))
        expect(caret(tr)).toBe('- Beans ^b2n6d ^k3j9a\n  sown in May|Peas')
        // Under prose there is no block to name: the id is left where the join put it.
        const prose = edit('sown in May\n- Peas ^k3j9a', (at) => ({ changes: { from: at('\n'), to: at('Peas') }, userEvent: 'delete' }))
        expect(body(prose)).toBe('sown in MayPeas ^k3j9a')
    })

    it('a selection deleted, cut or typed over from the line’s end into the next block', () => {
        const text = '- Beans ^b2n6d\n- Peas'
        const over = (insert: string, userEvent: string) => edit(text, (at) => ({ changes: { from: at('\n'), to: at('as'), insert }, selection: { anchor: at('\n') + insert.length }, userEvent }))
        expect(caret(over('', 'delete.selection'))).toBe('- Beans|as ^b2n6d')
        expect(caret(over('', 'delete.cut'))).toBe('- Beans|as ^b2n6d')
        expect(caret(over('x', 'input.type'))).toBe('- Beansx|as ^b2n6d')
    })

    it('text put in after the id by a paste, a drop or a key: it joins the words, and the caret stays after it', () => {
        for (const userEvent of ['input.paste', 'input.drop', 'input.type', 'input.complete', 'move.drop']) {
            const tr = edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('^') + 6, insert: ' and peas' }, selection: { anchor: at('^') + 6 + ' and peas'.length }, userEvent }))
            expect(caret(tr)).toBe('- Beans and peas| ^b2n6d')
            expect(tr.isUserEvent(userEvent)).toBe(true)
        }
        // With no selection of its own, the caret is where the editor would leave it: before what went in.
        expect(caret(edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('^') + 6, insert: 'x' }, userEvent: 'input.paste' })))).toBe('- Beans|x ^b2n6d')
        // Text that ends with an id of its own: the run takes it, after the words.
        expect(body(edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('^') + 6, insert: ' and peas ^k3j9a' }, userEvent: 'input.paste' })))).toBe('- Beans and peas ^b2n6d ^k3j9a')
        // Spaces alone leave the id last, and spaces the line had after its id stay where they were.
        expect(body(edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('^') + 6, insert: '  ' }, userEvent: 'input.paste' })))).toBe('- Beans ^b2n6d  ')
        expect(body(edit('- Beans ^b2n6d  ', (at) => ({ changes: { from: at('^') + 8, insert: 'Peas' }, userEvent: 'input.paste' })))).toBe('- Beans  Peas ^b2n6d')
    })

    it('text put in before an id that had only the bullet’s own space: the id is given a space', () => {
        const tr = edit('- ^b2n6d', (at) => ({ changes: { from: at('^'), insert: 'Peas' }, selection: { anchor: at('^') + 4 }, userEvent: 'input.paste' }))
        expect(caret(tr)).toBe('- Peas| ^b2n6d')
        // A run of ids is given the space as one: the ids after the first still have theirs.
        const run = edit('- ^b2n6d ^k3j9a', (at) => ({ changes: { from: at('^'), insert: 'Peas' }, selection: { anchor: at('^') + 4 }, userEvent: 'input.paste' }))
        expect(caret(run)).toBe('- Peas| ^b2n6d ^k3j9a')
    })

    it('the bullet’s mark keeps its space, whichever of two spaces an edit took', () => {
        // `-  ^b2n6d` has the mark's space and the id's. With the mark's own deleted, the id's is the mark's.
        const tr = edit('-  ^b2n6d', (at) => ({ changes: [{ from: at('-') + 1, to: at('-') + 2 }, { from: at('^') + 6, insert: 'Peas' }], userEvent: 'input.paste' }))
        expect(body(tr)).toBe('- Peas ^b2n6d')
        const other = edit('-  ^b2n6d', (at) => ({ changes: [{ from: at('^') - 1, to: at('^') }, { from: at('^') + 6, insert: 'Peas' }], userEvent: 'input.paste' }))
        expect(body(other)).toBe('- Peas ^b2n6d')
    })

    it('what follows a pasted line break is the next line’s, and the id ends its own', () => {
        const tr = edit('- Beans ^b2n6d\n- Shed', (at) => ({ changes: { from: at('\n'), insert: ' and peas\n- Kale' }, userEvent: 'input.paste' }))
        expect(body(tr)).toBe('- Beans and peas ^b2n6d\n- Kale\n- Shed')
    })

    it('a change in many places at once, as a replace of every match makes it', () => {
        const lines = Array.from({ length: 400 }, (_, n) => `- Beans ^b${String(n).padStart(4, '0')}`)
        const text = lines.join('\n')
        const state = stateOf(MAP + text)
        // The break under every second line deleted, with the next bullet's mark: 200 joins in one edit.
        const changes = lines.flatMap((line, n) => (n % 2 === 0 ? [{ from: MAP.length + (n + 1) * (line.length + 1) - 1, to: MAP.length + (n + 1) * (line.length + 1) + 2 }] : []))
        const after = state.update({ changes, userEvent: 'input.replace' }).state.doc.toString().slice(MAP.length).split('\n')
        expect(after).toHaveLength(200)
        expect(after[0]).toBe('- BeansBeans ^b0000 ^b0001')
        expect(after[199]).toBe('- BeansBeans ^b0398 ^b0399')
    })

    it('several carets, each after an id', () => {
        const text = '- Beans ^b2n6d\n- Peas ^k3j9a'
        const tr = edit(text, (at) => ({ changes: [{ from: at('\n'), insert: '!' }, { from: MAP.length + text.length, insert: '!' }], userEvent: 'input.type' }))
        expect(body(tr)).toBe('- Beans! ^b2n6d\n- Peas! ^k3j9a')
    })

    it('the edit and the id’s move are one step: one Undo puts back the page and the caret', () => {
        const start = stateOf(MAP + '- Beans ^b2n6d\n- Peas', [history(), writtenIdAugmentation()], MAP.length + '- Beans ^b2n6d\n- '.length)
        const at = MAP.length + '- Beans ^b2n6d'.length
        const joined = start.update({ changes: { from: at, to: at + 3 }, selection: { anchor: at }, userEvent: 'delete' }).state
        expect(joined.doc.toString().slice(MAP.length)).toBe('- BeansPeas ^b2n6d')
        expect(undoDepth(joined)).toBe(1)
        let undone = joined
        undo({ state: joined, dispatch: (tr) => (undone = tr.state) })
        expect(undone.doc.toString()).toBe(start.doc.toString())
        expect(undone.selection.main.head).toBe(start.selection.main.head)
    })

    it('words typed after the pill by the pill’s own rule are left as that rule wrote them', () => {
        const state = stateOf(MAP + '- Beans ^b2n6d')
        const spec = typedBeforeId(state, state.doc.length, state.doc.length, '!')!
        const tr = state.update(spec)
        expect(caret(tr)).toBe('- Beans!| ^b2n6d')
        let changes = 0
        tr.changes.iterChanges(() => (changes += 1))
        expect(changes).toBe(1)
    })

    it('an id the edit deletes, or deletes into, is the person’s own delete', () => {
        // The pill taken whole, as Backspace after it takes it, with a block joined in the same edit.
        expect(body(edit('- Beans ^b2n6d\n- Peas', (at) => ({ changes: { from: at(' ^'), to: at('Peas') }, userEvent: 'delete.selection' })))).toBe('- BeansPeas')
        // A selection from among the words to the next block's words.
        expect(body(edit('- Beans ^b2n6d\n- Peas ^k3j9a', (at) => ({ changes: { from: at('ans'), to: at('as') }, userEvent: 'delete.selection' })))).toBe('- Beas ^k3j9a')
        // Part of the id: what is left is text.
        expect(body(edit('- Beans ^b2n6d\n- Peas', (at) => ({ changes: { from: at('6d'), to: at('Peas') }, userEvent: 'delete.selection' })))).toBe('- Beans ^b2nPeas')
    })

    it('a bullet’s mark taken off leaves its id on its line', () => {
        expect(body(edit('- Beans ^b2n6d\n  - Peas ^k3j9a', (at) => ({ changes: { from: at('- Peas'), to: at('Peas') }, userEvent: 'delete.selection' })))).toBe('- Beans ^b2n6d\n  Peas ^k3j9a')
        expect(body(edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('- '), to: at('Beans') }, userEvent: 'delete.selection' })))).toBe('Beans ^b2n6d')
    })

    it('a bullet that holds one thing only takes no id: the join stands as on any page, and the id stays where it left it', () => {
        // A code block's opening line, a picture alone on its bullet, a task's Comments bullet (`nameable`).
        for (const home of ['- ```js\n  code\n  ```\n  after', '- ![Beds](../assets/beds.png)\n  caption', '- [ ] Task\n  - Comments\n    said so']) {
            const indent = home.startsWith('- [ ]') ? '  ' : ''
            const text = `${home}\n${indent}- Peas ^k3j9a`
            const tr = edit(text, (at) => ({ changes: { from: at(`\n${indent}- Peas`), to: at('Peas') }, userEvent: 'delete' }))
            expect(body(tr)).toBe(`${home}Peas ^k3j9a`)
        }
        // One that already ends with an id is a bullet with an id: it takes the joined block's too.
        const named = edit('- ![Beds](../assets/beds.png) ^b2n6d\n  caption\n- Peas ^k3j9a', (at) => ({ changes: { from: at('\n- Peas'), to: at('Peas') }, userEvent: 'delete' }))
        expect(body(named)).toBe('- ![Beds](../assets/beds.png) ^b2n6d ^k3j9a\n  captionPeas')
    })

    it('refuses an edit that would make the id’s own bullet one of those, with the id in the middle of it', () => {
        for (const insert of ['```', '~~~', '![Beds](../assets/beds.png)']) {
            const tr = edit('- ^b2n6d\n- Shed', (at) => ({ changes: { from: at('\n'), insert }, userEvent: 'input.paste' }))
            expect(body(tr)).toBe('- ^b2n6d\n- Shed')
            expect(tr.docChanged).toBe(false)
        }
        // The same text among a block's words is the block's words, and the id goes after them.
        expect(body(edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('^') + 6, insert: '```' }, userEvent: 'input.paste' })))).toBe('- Beans``` ^b2n6d')
    })

    it('a block with no words takes a joined id after its mark, never inside it', () => {
        for (const [mark, after] of [['- ', '-  ^k3j9a'], ['- [ ] ', '- [ ]  ^k3j9a'], ['-  ', '-  ^k3j9a ']]) {
            const tr = edit(`${mark}\n  sown\n- Peas ^k3j9a`, (at) => ({ changes: { from: at('\n- Peas'), to: at('Peas') }, userEvent: 'delete' }))
            expect(body(tr)).toBe(`${after}\n  sownPeas`)
        }
    })

    it('a caret that stood after the ids of a line stays after the ids a join writes there, outside the pill', () => {
        const text = '- Beans ^b2n6d\n  sown in May\n- Peas ^k3j9a'
        const tr = edit(text, (at) => ({ changes: { from: at('\n- Peas'), to: at('Peas') }, selection: { anchor: at('\n  sown') }, userEvent: 'delete' }))
        expect(caret(tr)).toBe('- Beans ^b2n6d ^k3j9a|\n  sown in MayPeas')
        // A selection that ended there ends there still.
        const range = edit(text, (at) => ({ changes: { from: at('\n- Peas'), to: at('Peas') }, selection: { anchor: at('Beans'), head: at('\n  sown') }, userEvent: 'delete' }))
        expect([range.state.selection.main.from, range.state.selection.main.to].map((pos) => pos - MAP.length)).toEqual([2, '- Beans ^b2n6d ^k3j9a'.length])
        // With no ids of its own the line's end is where the words end: the caret stays before the pill.
        const bare = edit('- Beans\n  sown in May\n- Peas ^k3j9a', (at) => ({ changes: { from: at('\n- Peas'), to: at('Peas') }, selection: { anchor: at('\n  sown') }, userEvent: 'delete' }))
        expect(caret(bare)).toBe('- Beans| ^k3j9a\n  sown in MayPeas')
    })

    it('leaves a line of a code block as the edit made it', () => {
        const text = '- Beans\n  ```\n  - sample ^k3j9a\n  more\n  ```'
        const tr = edit(text, (at) => ({ changes: { from: at('\n  more'), to: at('more') }, userEvent: 'delete' }))
        expect(body(tr)).toBe('- Beans\n  ```\n  - sample ^k3j9amore\n  ```')
    })

    it('leaves an edit that is not a person’s: the map’s own, another device’s, and a word being composed', () => {
        for (const userEvent of [undefined, 'mindmap.edit', 'input.type.compose']) {
            const tr = edit('- Beans ^b2n6d', (at) => ({ changes: { from: at('^') + 6, insert: 'x' }, userEvent }))
            expect(body(tr)).toBe('- Beans ^b2n6dx')
        }
    })

    it('on a page that is not a Mind Map a join is as it was: the letters are a person’s text', () => {
        const plain = EditorState.create({ doc: '- Beans ^b2n6d\n- Peas ^k3j9a', extensions: [editorAnalysis(), writtenIdAugmentation()] })
        const at = '- Beans ^b2n6d'.length
        expect(plain.update({ changes: { from: at, to: at + 3 }, userEvent: 'delete' }).state.doc.toString()).toBe('- Beans ^b2n6dPeas ^k3j9a')
        const titled = EditorState.create({ doc: '---\ntitle: Garden\n---\n- Beans ^b2n6d\n- Peas', extensions: [editorAnalysis(), writtenIdAugmentation()] })
        const from = titled.doc.toString().indexOf('\n- Peas')
        expect(titled.update({ changes: { from, to: from + 3 }, userEvent: 'delete' }).state.doc.line(4).text).toBe('- Beans ^b2n6dPeas')
    })

    it('does nothing in a Mind Map’s Node editor, whose own guard keeps the id', () => {
        // The guard refuses this join, which is no key of its own, and the page's rule adds nothing to it.
        const tr = join('- Beans ^b2n6d\n- Peas', [writtenIdAugmentation(), writtenIdGuard()])
        expect(body(tr)).toBe('- Beans ^b2n6d\n- Peas')
    })
})

describe('a change that only touches what is after an id’s line, and a change that is not a person’s edit, stands exactly as it was made', () => {
    const BLOCK = '```mindmap.map\n- {map: 1, layout: right}\n- {place: f2c3a, v: 1, px: 4, py: 8}\n- {place: s2222, v: 1, px: 9, py: 9}\n```'
    const PAGE = `${MAP}- Shed ^s2222\n- Peas ^f2c3a\n\n${BLOCK}`
    const at = (find: string) => PAGE.indexOf(find)
    const end = (find: string) => at(find) + find.length
    /** What the map writes, and what a person's keys can: each as a change to `PAGE`. */
    const changes: Record<string, { from: number; to?: number; insert?: string }> = {
        'the blank line after the id’s line deleted, from the id’s line break': { from: end('^f2c3a'), to: end('^f2c3a') + 1 },
        'the blank line after the id’s line deleted, from its own start': { from: end('^f2c3a') + 1, to: end('^f2c3a') + 2 },
        'the whole line after an id’s line deleted, from the id’s line break to that line’s end': { from: end('^s2222'), to: end('^f2c3a') },
        'the whole line after an id’s line deleted, from its own start through its line break': { from: at('- Peas'), to: end('^f2c3a') + 1 },
        'a record’s line of the Mind Map Block deleted, from the line break before it': { from: at('\n- {place: s2222'), to: end('py: 9}') },
        'a record’s line of the Mind Map Block deleted, from its own start': { from: at('- {place: s2222'), to: end('py: 9}') + 1 },
        'a new bullet with an id put in at the end of an id’s line': { from: end('^f2c3a'), insert: '\n- New ^abcde' },
        'two new bullets put in after the last bullet': { from: end('^f2c3a'), insert: '\n- Compost ^abcde\n- Water butt ^fghij' },
        'a line break alone put in at the end of an id’s line': { from: end('^f2c3a'), insert: '\n' },
    }

    for (const [name, change] of Object.entries(changes)) {
        it(`${name}: the page is exactly what the change says`, () => {
            const page = stateOf(PAGE)
            const said = page.update({ changes: change, filter: false }).state.doc.toString()
            // The map's own edit, a change with no event (another device's, the page read again), and a person's.
            for (const userEvent of ['mindmap.edit', undefined, 'input', 'input.paste', 'delete', 'delete.selection', 'move.drop']) {
                expect(page.update({ changes: change, userEvent }).state.doc.toString(), String(userEvent)).toBe(said)
            }
            // The same change made by the map through a Node's editor, set up in the live order, on either Node.
            for (const line of [4, 5]) {
                const node = nodeEditor(`|${PAGE}`, () => {}, line)
                node.dispatch(node.state.update({ changes: change, userEvent: 'mindmap.edit' }))
                expect(node.text(), `the Node on line ${line}`).toBe(said)
            }
        })
    }

    it('the map’s own edit is left as it is even where a person’s would be mended', () => {
        // Words after an id: only a person's own edit is judged.
        const change = { from: end('^f2c3a'), insert: ' words' }
        const page = stateOf(PAGE)
        const said = page.update({ changes: change, filter: false }).state.doc.toString()
        expect(page.update({ changes: change, userEvent: 'mindmap.edit' }).state.doc.toString()).toBe(said)
        expect(page.update({ changes: change }).state.doc.toString()).toBe(said)
        // A change kept out of the history is no edit of the person's, whatever event it carries.
        expect(page.update({ changes: change, userEvent: 'input', annotations: Transaction.addToHistory.of(false) }).state.doc.toString()).toBe(said)
        // The person's own is mended.
        expect(page.update({ changes: change, userEvent: 'input.paste' }).state.doc.line(5).text).toBe('- Peas words ^f2c3a')
    })
})

describe('a written id in a Mind Map’s Node editor: out of sight and out of the caret’s reach', () => {
    const doc = '- Beans ^b2n6d\n- Peas'
    const END = '- Beans ^b2n6d'.length
    const WORDS = '- Beans'.length
    const guarded = (caret: number) => EditorState.create({ doc, selection: EditorSelection.cursor(caret), extensions: [writtenIdGuard()] })
    const type = (state: EditorState, text: string) => state.update(state.replaceSelection(text), { userEvent: 'input.type' }).state

    it('a caret put after the id stands before it', () => {
        expect(guarded(END).update({ selection: EditorSelection.cursor(END) }).state.selection.main.head).toBe(WORDS)
        expect(guarded(0).update({ selection: EditorSelection.cursor(END - 2) }).state.selection.main.head).toBe(WORDS)
        // A line with no id is left alone.
        expect(guarded(0).update({ selection: EditorSelection.cursor(doc.length) }).state.selection.main.head).toBe(doc.length)
    })

    it('a selection reaches no further than the id’s start', () => {
        const state = guarded(0).update({ selection: EditorSelection.range(2, END) }).state
        expect([state.selection.main.anchor, state.selection.main.head]).toEqual([2, WORDS])
    })

    it('words typed at the end of the line go before the id', () => {
        const start = guarded(0).update({ selection: EditorSelection.cursor(END) }).state
        expect(type(start, ' and peas').doc.line(1).text).toBe('- Beans and peas ^b2n6d')
    })

    it('words put in after the id, where a keyboard’s own caret can stand, go before it all the same', () => {
        // Found by the random UI run: text put in at the line's end, past the hidden id, left the bullet with no id.
        const state = guarded(0)
        const typed = state.update({ changes: { from: END, insert: 'ym' }, selection: EditorSelection.cursor(END + 2), userEvent: 'input.type' }).state
        expect(typed.doc.line(1).text).toBe('- Beansym ^b2n6d')
        expect(typed.selection.main.head).toBe(WORDS + 2)
        const inside = state.update({ changes: { from: END - 2, insert: 'x' }, userEvent: 'input.type' }).state
        expect(inside.doc.line(1).text).toBe('- Beansx ^b2n6d')
    })

    it('on a bullet with no words, whose id follows the bullet’s own space, words typed bring the id a space of its own', () => {
        // Found by the random UI run: `- ^buk5u` typed in became `- inie^buk5u`, a bullet with no id.
        const bare = EditorState.create({ doc: '- ^b2n6d', selection: EditorSelection.cursor(0), extensions: [writtenIdGuard()] })
        const at = bare.update({ selection: EditorSelection.cursor(8) }).state
        expect(at.selection.main.head).toBe(2)
        const typed = type(at, 'inie')
        expect(typed.doc.toString()).toBe('- inie ^b2n6d')
        expect(typed.selection.main.head).toBe(6)
        expect(type(typed, 's').doc.toString()).toBe('- inies ^b2n6d')
        expect(hiddenWrittenIds(bare).map((range) => bare.doc.sliceString(range.from, range.to))).toEqual(['^b2n6d'])
    })

    it('a key that would delete into the id does nothing, and Backspace still takes the last letter', () => {
        const state = guarded(WORDS)
        const forward = state.update({ changes: { from: WORDS, to: WORDS + 1 }, userEvent: 'delete.forward' }).state
        expect(forward.doc.toString()).toBe(doc)
        const back = state.update({ changes: { from: WORDS - 1, to: WORDS }, userEvent: 'delete.backward' }).state
        expect(back.doc.line(1).text).toBe('- Bean ^b2n6d')
    })

    it('the map’s own edits and another device’s are let through', () => {
        const state = guarded(0)
        expect(state.update({ changes: { from: WORDS, to: END }, userEvent: 'mindmap.edit' }).state.doc.line(1).text).toBe('- Beans')
        expect(state.update({ changes: { from: WORDS, to: END } }).state.doc.line(1).text).toBe('- Beans')
    })

    it('hides the id', () => {
        expect(hiddenWrittenIds(guarded(0)).map((range) => doc.slice(range.from, range.to))).toEqual([' ^b2n6d'])
    })
})
