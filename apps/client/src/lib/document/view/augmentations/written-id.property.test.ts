import { EditorSelection, EditorState } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { fencedBlocks } from '../../fenced-code'
import { writtenIdOf, writtenIdsOf } from '../../mind-map/written-id'
import { contentStart, isBulletLine, ownerBulletIndex } from '../../outliner'
import { editorAnalysis } from '../analysis/editor-analysis'
import { editorFixture, type HeadlessEditor } from '../testing/editor-state-fixture'
import { nodeEditor, pressNodeKey } from '../testing/node-editor-fixture'
import { typedBeforeId, writtenIdAugmentation, writtenIdPieces } from './written-id'

/**
 * A Mind Map's Node editor (ADR 0238, ADR 0224): whatever a person types, breaks, joins, cuts, pastes
 * and undoes in a Node, the Node's written id is still the last thing on the Node's own line, on no
 * other line, the caret is never in it or after it, the Node is still one Block, and the rest of the
 * page is as it was. A record of the map names the Node by that id: an id that slid to a second line,
 * or had words after it, would leave the Node's place, Connectors and Pen Lines naming nothing.
 *
 * The editor is set up in the live order (`node-editor-fixture.ts`): the caret rule depends on it.
 */

/** The page after the Node: a blank line, another Node and the Mind Map Block. None of it is the Node's to change. */
const REST = '\n\n- Shed ^s2222\n\n```mindmap.map\n- {map: 1, layout: right}\n- {place: b2n6d, v: 1, px: 4, py: 8}\n```'

type Op = { kind: 'type'; text: string } | { kind: 'key'; name: string } | { kind: 'select'; anchor: number; head: number } | { kind: 'paste'; text: string } | { kind: 'cut' }

const opArb: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.constantFrom('a', 'b', ' ', 'x y', '-', '^', '[[Garden]]').map((text): Op => ({ kind: 'type', text })) },
    { weight: 6, arbitrary: fc.constantFrom('Shift-Enter', 'Backspace', 'Delete', 'Enter', 'Mod-z', 'Mod-y', 'Mod-a', 'Mod-Backspace', 'Mod-Delete').map((name): Op => ({ kind: 'key', name })) },
    // A caret or a selection put anywhere in the page: the editor keeps it in the Node, and out of the id.
    { weight: 4, arbitrary: fc.record({ anchor: fc.nat(140), head: fc.nat(140) }).map((at): Op => ({ kind: 'select', ...at })) },
    // A break pasted alone is a space, as any pasted break is: only Shift+Enter makes a second line.
    { weight: 3, arbitrary: fc.constantFrom('peas', 'two\n  lines', '- a bullet', ' ^k3j9a', '\n', '\n  ').map((text): Op => ({ kind: 'paste', text })) },
    { weight: 1, arbitrary: fc.constant<Op>({ kind: 'cut' }) },
)

function run(editor: HeadlessEditor, op: Op): void {
    if (op.kind === 'type') editor.type(op.text)
    else if (op.kind === 'paste') editor.paste(op.text)
    else if (op.kind === 'cut') editor.cut()
    else if (op.kind === 'key') pressNodeKey(editor, op.name)
    else {
        const length = editor.state.doc.length
        editor.dispatch(editor.state.update({ selection: EditorSelection.range(Math.min(op.anchor, length), Math.min(op.head, length)), userEvent: 'select' }))
    }
}

/** What must hold of the Node on the page's first line, whose id is `id` (null for a Node with none), on a page that ends with `rest`. */
function expectWhole(editor: HeadlessEditor, id: string | null, rest: string): void {
    const text = editor.text()
    // The rest of the page is as it was, to the letter.
    expect(text.endsWith(rest)).toBe(true)
    const lines = text.slice(0, text.length - rest.length).split('\n')
    expect(isBulletLine(lines[0])).toBe(true)
    // A line of a code block under the Node's words is code, whatever it reads as.
    const code = (index: number) => fencedBlocks(lines).some((block) => index >= block.start && index <= block.end)
    lines.forEach((line, index) => {
        if (index > 0 && !code(index)) expect(isBulletLine(line)).toBe(false)
    })
    if (id === null) return
    expect(writtenIdOf(lines[0])).toBe(id)
    for (const line of lines.slice(1)) expect(line).not.toContain(`^${id}`)
    // The id is written once.
    expect(lines[0].split(`^${id}`)).toHaveLength(2)
    // Neither end of the selection is in the id or after it.
    const first = editor.state.doc.line(1)
    const idAt = first.from + first.text.lastIndexOf(`^${id}`)
    for (const at of [editor.state.selection.main.anchor, editor.state.selection.main.head]) if (at <= first.to) expect(at).toBeLessThanOrEqual(idAt)
}

describe('a written id in a Node’s editor, through any typing', () => {
    const starts = ['- Beans| ^b2n6d', '- | ^b2n6d', '- Runner beans| ^b2n6d\n  sown in May', '- [ ] Water the beans| ^b2n6d', '- Be|ans ^b2n6d\n  one\n  two', '- see| ^b2n6d\n  ```js\n  let a = 1\n  ```'].flatMap((start) => [start, start + REST])

    it('stays last on the Node’s own line, on that line alone, out of the caret’s reach, and the page under the Node stays as it was', () => {
        fc.assert(
            fc.property(fc.constantFrom(...starts), fc.array(opArb, { maxLength: 25 }), (start, ops) => {
                const editor = nodeEditor(start)
                const rest = start.endsWith(REST) ? REST : ''
                for (const op of ops) {
                    run(editor, op)
                    expectWhole(editor, 'b2n6d', rest)
                }
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    }, 120_000)

    it('a Node with no id stays one Block through the same typing, and the page under it stays as it was', () => {
        fc.assert(
            fc.property(fc.constantFrom('- Beans|', '- Runner |beans\n  sown in May', '- |'), fc.boolean(), fc.array(opArb, { maxLength: 25 }), (start, page, ops) => {
                const rest = page ? REST : ''
                const editor = nodeEditor(start + rest)
                for (const op of ops) {
                    run(editor, op)
                    expectWhole(editor, null, rest)
                }
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    }, 120_000)

    it('a paste with a line break over a selection that runs into the second line leaves the caret before the id', () => {
        // Found by the property above: the field made the break a space and placed the caret again, at the line's end, past the id.
        const editor = nodeEditor('- Runner beans| ^b2n6d\n  sown in May')
        editor.dispatch(editor.state.update({ selection: EditorSelection.range(0, 35) }))
        editor.paste('two\n  lines')
        expect(editor.text()).toBe('- two lines ^b2n6d')
        expect(editor.head()).toBe('- two lines'.length)
    })

    it('Delete at the end of a Node’s words leaves the page under the Node alone', () => {
        // Found by the browser suite: the blank line between the outline and the Mind Map Block was taken as the Node's empty second line.
        const editor = nodeEditor('- Beans| ^b2n6d' + REST)
        pressNodeKey(editor, 'Delete')
        expect(editor.text()).toBe('- Beans ^b2n6d' + REST)
        const prose = nodeEditor('- Beans| ^b2n6d\nprose under the outline')
        pressNodeKey(prose, 'Delete')
        expect(prose.text()).toBe('- Beans ^b2n6d\nprose under the outline')
    })

    it('a caret put past the id, or below a Node of one line, stands before the id, and Select All stops at it', () => {
        // Found in review: the run the editor shows put such a caret at the run's end, which is past the id, after the id's own rule had run.
        const editor = nodeEditor('- Be|ans ^b2n6d' + REST)
        editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(60), userEvent: 'select' }))
        expect(editor.head()).toBe('- Beans'.length)
        pressNodeKey(editor, 'Mod-a')
        expect(editor.state.sliceDoc(editor.state.selection.main.from, editor.state.selection.main.to)).not.toContain('^')
    })

    it('a join taken back and done again leaves the caret at the join, and Shift+Enter there writes the id once', () => {
        // Found in review: Redo put the caret after the id, and Shift+Enter then wrote a second id.
        const editor = nodeEditor('- Runner  ^b2n6d\n  |beans')
        for (const key of ['Backspace', 'Mod-z', 'Mod-y']) pressNodeKey(editor, key)
        expect(editor.fixture()).toBe('- Runner |beans ^b2n6d')
        pressNodeKey(editor, 'Shift-Enter')
        expect(editor.fixture()).toBe('- Runner  ^b2n6d\n  |beans')
        // Select All, a letter, Undo, Redo: the selection never takes in the id.
        const all = nodeEditor('- Be|ans ^b2n6d\n  one')
        pressNodeKey(all, 'Mod-a')
        all.type('a')
        for (const key of ['Mod-z', 'Mod-y']) pressNodeKey(all, key)
        expect(all.state.sliceDoc(all.state.selection.main.from, all.state.selection.main.to)).not.toContain('^')
        pressNodeKey(all, 'Shift-Enter')
        expect(all.text().split('^b2n6d')).toHaveLength(2)
    })

    it('a line break pasted, dropped or put in by a field’s button is a space, and never carries the id down', () => {
        // Found in review: a break put in alone was let through as Shift+Enter's own.
        const over = nodeEditor('- Ru«nner ^b2n6d\n  be»ans')
        over.paste('\n')
        expect(over.text().split('\n')[0]).toMatch(/ \^b2n6d$/)
        const typed = nodeEditor('- Beans| ^b2n6d')
        typed.dispatch(typed.state.update({ ...typed.state.replaceSelection('\n'), userEvent: 'input.type' }))
        expect(typed.text()).toBe('- Beans  ^b2n6d')
        const plain = nodeEditor('- B«ea»ns')
        plain.paste('\n')
        expect(plain.text()).toBe('- B ns')
    })

    it('a line broken off and joined back leaves the Node’s words as they were, and an undo and a redo of the break leave the caret on the line it made', () => {
        const wordsArb = fc.array(fc.constantFrom('runner', 'beans', 'in', 'May', '[[Garden]]', '**bold**'), { minLength: 1, maxLength: 5 }).map((words) => words.join(' '))
        fc.assert(
            fc.property(wordsArb, fc.nat(40), fc.boolean(), (words, at, forward) => {
                const line = `- ${words} ^b2n6d`
                const caret = 2 + Math.min(at, words.length)
                const editor = nodeEditor(`${line.slice(0, caret)}|${line.slice(caret)}`)
                pressNodeKey(editor, 'Shift-Enter')
                expect(editor.text().split('\n')).toHaveLength(2)
                const broken = editor.text()
                // Taken back and done again: the caret is on the new line, where a letter typed belongs.
                pressNodeKey(editor, 'Mod-z')
                expect(editor.text()).toBe(line)
                pressNodeKey(editor, 'Mod-y')
                expect(editor.text()).toBe(broken)
                expect(editor.state.doc.lineAt(editor.head()).number).toBe(2)
                if (forward) {
                    // Back up to the end of the first line's words, and Delete.
                    editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(caret) }))
                    pressNodeKey(editor, 'Delete')
                } else {
                    editor.dispatch(editor.state.update({ selection: EditorSelection.cursor(editor.state.doc.line(2).from + 2) }))
                    pressNodeKey(editor, 'Backspace')
                }
                expect(editor.text()).toBe(line)
                expect(editor.head()).toBe(caret)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })
})

/**
 * A Mind Map's page in its own document tab (ADR 0238): whatever one edit a person makes (a key, a
 * word typed, a paste, a drop, a cut, at a caret or over a selection), every written id the edit did
 * not delete is still written once and is still the id of a block: one of the run that ends a
 * bullet's first line. It is text only where the edit made its line prose, or took the bullet's own
 * mark off its line. A join that left words after an id, or left an id on another block's second
 * line, would leave the map's records naming nothing.
 *
 * The pill is one unit in the live editor: the caret never stands inside it, and Backspace after it
 * or Delete before it takes it whole. Here those two keys take one letter of it, so each is counted
 * as the person's delete of the id, and a caret asked for inside a pill is put after it.
 */
describe('a written id on a Mind Map’s page, through any one edit', () => {
    const MAP = '---\nmindmap: true\n---\n'
    const IDS = ['b2n6d', 'k3j9a', 'w9x3f', 'q2nzz', 'p0q2z', 'm4r7t', 'h8s1v', 'c5d9e', 'j6k2m', 'n7p3q', 'r8s4t', 'v9w5x']

    interface Block {
        /** One level deeper than the block above, the same, or back to the top. */
        step: 'in' | 'same' | 'top'
        task: boolean
        words: string
        ids: 0 | 1 | 2
        /** An id with no words before it written `- ^id`, with the bullet's own space, as a person may write it. */
        bare: boolean
        second: string | null
        /** What stands between this block and the next: nothing, a blank line or a line of prose. */
        then: 'block' | 'blank' | 'prose'
    }

    const blockArb: fc.Arbitrary<Block> = fc.record({
        step: fc.constantFrom<Block['step']>('in', 'same', 'same', 'top'),
        task: fc.constantFrom(false, false, true),
        words: fc.constantFrom('Beans', 'Runner beans', 'Peas', '[[Garden]] notes', ''),
        ids: fc.constantFrom<Block['ids']>(0, 1, 1, 1, 2),
        bare: fc.boolean(),
        second: fc.constantFrom(null, null, 'sown in May'),
        then: fc.constantFrom<Block['then']>('block', 'block', 'block', 'block', 'blank', 'prose'),
    })

    /** The page's body: an outline whose blocks nest by two spaces, some with an id or a run of two, some with a second line. */
    function bodyOf(blocks: readonly Block[]): string {
        const lines: string[] = []
        let depth = 0
        let fresh = true
        let next = 0
        for (const block of blocks) {
            depth = fresh || block.step === 'top' ? 0 : block.step === 'in' ? depth + 1 : depth
            const ids = IDS.slice(next, next + block.ids)
            next += block.ids
            const mark = `${'  '.repeat(depth)}-${block.task ? ' [ ]' : ''}`
            const run = ids.map((id) => ` ^${id}`).join('')
            lines.push(block.words === '' ? `${mark}${block.bare && ids.length > 0 ? '' : ' '}${run}` : `${mark} ${block.words}${run}`)
            if (block.second !== null) lines.push(`${'  '.repeat(depth)}  ${block.second}`)
            fresh = block.then !== 'block'
            if (block.then === 'blank') lines.push('')
            if (block.then === 'prose') lines.push('A line of prose.')
        }
        return lines.join('\n')
    }

    /** A place in the body: any offset, or the start, the first word or the end of a line, where the joins are. */
    type Place = { offset: number } | { line: number; where: 'start' | 'words' | 'end' }
    const placeArb: fc.Arbitrary<Place> = fc.oneof(
        { weight: 2, arbitrary: fc.nat(400).map((offset): Place => ({ offset })) },
        { weight: 3, arbitrary: fc.record({ line: fc.nat(14), where: fc.constantFrom<'start' | 'words' | 'end'>('start', 'words', 'end', 'end') }) },
    )

    type Edit = { kind: 'key'; name: 'Backspace' | 'Delete' } | { kind: 'type' | 'paste' | 'drop'; text: string } | { kind: 'cut' }
    const editArb: fc.Arbitrary<Edit> = fc.oneof(
        { weight: 6, arbitrary: fc.constantFrom<'Backspace' | 'Delete'>('Backspace', 'Delete').map((name): Edit => ({ kind: 'key', name })) },
        { weight: 2, arbitrary: fc.constantFrom('x', ' ', 'x y', '^', '-').map((text): Edit => ({ kind: 'type', text })) },
        { weight: 2, arbitrary: fc.constantFrom('peas', ' and peas', 'two\n- lines', '- Kale', '[[Garden]]', '  ', 'kale ^z1z1z').map((text): Edit => ({ kind: 'paste', text })) },
        { weight: 1, arbitrary: fc.constantFrom('peas', ' and peas').map((text): Edit => ({ kind: 'drop', text })) },
        { weight: 1, arbitrary: fc.constant<Edit>({ kind: 'cut' }) },
    )

    /**
     * `page` in an editor with the selection asked for in its body, no end of it inside a pill, settled
     * as the editor's own rules settle any selection (out of a bullet's margin, whole blocks). The
     * editor starts with the selection, so no caret leaves a line on the way and tidies it.
     */
    function pageAt(page: string, options: Parameters<typeof editorFixture>[1], anchor: Place, head: Place | null): HeadlessEditor {
        const from = page.startsWith(MAP) ? MAP.length : 0
        const probe = editorFixture(`¦${page}`, options).state
        const resolve = (place: Place): number => {
            if ('offset' in place) return from + (place.offset % (page.length - from + 1))
            const first = probe.doc.lineAt(from).number
            const line = probe.doc.line(first + (place.line % (probe.doc.lines - first + 1)))
            return place.where === 'start' ? line.from : place.where === 'end' ? line.to : line.from + (isBulletLine(line.text) ? contentStart(line.text) : 0)
        }
        const pills = writtenIdPieces(probe, 0, probe.doc.length)
        const outside = (pos: number) => pills.find((pill) => pos > pill.from && pos < pill.to)?.to ?? pos
        const [at, to] = [outside(resolve(anchor)), outside(resolve(head ?? anchor))]
        const [low, high] = [Math.min(at, to), Math.max(at, to)]
        // The fixture's own notation: `«…»` with the head last, `»…«` with the head first.
        const marked = at === to ? `${page.slice(0, at)}¦${page.slice(at)}` : `${page.slice(0, low)}${at < to ? '«' : '»'}${page.slice(low, high)}${at < to ? '»' : '«'}${page.slice(high)}`
        const editor = editorFixture(marked, options)
        editor.select(editor.state.selection.main.anchor, editor.state.selection.main.head)
        return editor
    }

    /** The edit made as the live editor makes it: a word typed at a caret after a pill goes through the pill's own input rule first. */
    function make(editor: HeadlessEditor, edit: Edit): void {
        if (edit.kind === 'key') editor.key(edit.name)
        else if (edit.kind === 'cut') editor.cut()
        else if (edit.kind === 'paste') editor.paste(edit.text)
        else if (edit.kind === 'drop') editor.paste(edit.text, 'input.drop')
        else {
            const main = editor.state.selection.main
            const spec = typedBeforeId(editor.state, main.from, main.to, edit.text)
            if (spec) editor.dispatch(editor.state.update(spec))
            else editor.type(edit.text)
        }
    }

    it('every id the edit did not delete still ends its block’s first line, written once, and one Undo puts the page back', () => {
        fc.assert(
            fc.property(fc.array(blockArb, { minLength: 1, maxLength: 5 }), placeArb, fc.option(placeArb, { freq: 3 }), editArb, (blocks, anchor, head, edit) => {
                const editor = pageAt(MAP + bodyOf(blocks), { caret: '¦', extensions: [writtenIdAugmentation()] }, anchor, head)
                const before = editor.text()
                const sel = editor.state.selection.main
                const pills = writtenIdPieces(editor.state, 0, editor.state.doc.length).map((pill) => {
                    const line = editor.state.doc.lineAt(pill.from)
                    // Deleted by the edit: under the selection, or beside the caret of the key that takes a pill.
                    const deleted = sel.empty ? edit.kind === 'key' && sel.head === (edit.name === 'Backspace' ? pill.to : pill.from) : sel.from < pill.to && sel.to > pill.from
                    // The bullet's own mark taken off the id's line, by a selection that starts at the line's first character or before it: the line stays a line of its own.
                    const startLine = editor.state.doc.lineAt(sel.from)
                    const markTaken = !sel.empty && sel.to > line.from && sel.from < line.from + contentStart(line.text) && startLine.text.slice(0, sel.from - startLine.from).trim() === ''
                    return { ids: writtenIdsOf(line.text), deleted, markTaken }
                })
                // Each end of the selection is outside every pill, as it is in the live editor.
                fc.pre(writtenIdPieces(editor.state, 0, editor.state.doc.length).every((pill) => [sel.from, sel.to].every((pos) => pos <= pill.from || pos >= pill.to)))

                make(editor, edit)

                const text = editor.text()
                const lines = text.split('\n')
                for (const pill of pills.filter((each) => !each.deleted)) {
                    for (const id of pill.ids) {
                        expect(text.split(`^${id}`), `^${id} is written once in ${JSON.stringify(text)}`).toHaveLength(2)
                        const at = lines.findIndex((line) => line.includes(`^${id}`))
                        // On a bullet it is the block's id: one of the run that ends the line.
                        if (isBulletLine(lines[at])) expect(writtenIdsOf(lines[at]), `^${id} does not end its line in ${JSON.stringify(text)}`).toContain(id)
                        // On a line that is no bullet it is text: only on prose, or where the edit took the bullet's mark off its line.
                        else if (!pill.markTaken) expect(ownerBulletIndex(lines, at), `^${id} is on a second line of a block in ${JSON.stringify(text)}`).toBeNull()
                    }
                }
                if (text !== before) {
                    editor.key('Mod-z')
                    expect(editor.text()).toBe(before)
                }
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 600) },
        )
    }, 120_000)

    it('a change by hand in several places at once, of any shape, leaves every id it did not reach ending its bullet', () => {
        // The rule alone, with none of the editor's keys or other rules: whatever change it is handed, it
        // writes one that fits the document, and no id on a bullet is left with words after it.
        const changeArb = fc.record({ at: fc.nat(400), length: fc.constantFrom(0, 0, 1, 2, 3, 7, 20), insert: fc.constantFrom('', '', 'x', ' ', 'two words', '\n', '\n- ', '\n  ', '- ', '^', ' ^z1z1z') })
        fc.assert(
            fc.property(fc.array(blockArb, { minLength: 1, maxLength: 5 }), fc.array(changeArb, { minLength: 1, maxLength: 4 }), fc.constantFrom('input.paste', 'input.type', 'delete', 'delete.selection', 'move.drop'), (blocks, asked, userEvent) => {
                const page = MAP + bodyOf(blocks)
                const state = EditorState.create({ doc: page, extensions: [editorAnalysis(), writtenIdAugmentation()] })
                // The changes in the body, in order, none reaching into the one before.
                const changes: { from: number; to: number; insert: string }[] = []
                let floor = MAP.length
                for (const each of [...asked].sort((a, b) => a.at - b.at)) {
                    const from = Math.max(floor, MAP.length + (each.at % (page.length - MAP.length + 1)))
                    const to = Math.min(page.length, from + each.length)
                    if (from > page.length || (from === to && each.insert === '')) continue
                    changes.push({ from, to, insert: each.insert })
                    floor = to + 1
                }
                fc.pre(changes.length > 0)
                const pills = writtenIdPieces(state, 0, page.length).map((pill) => {
                    const line = state.doc.lineAt(pill.from)
                    // From the first `^`: the space before an id is not the id.
                    const first = line.from + line.text.indexOf('^', pill.from - line.from)
                    return { ids: writtenIdsOf(line.text), reached: changes.some((change) => change.from < pill.to && change.to > first) }
                })
                const text = state.update({ changes, userEvent }).state.doc.toString()
                const lines = text.split('\n')
                for (const pill of pills.filter((each) => !each.reached)) {
                    for (const id of pill.ids) {
                        expect(text.split(`^${id}`), `^${id} is written once in ${JSON.stringify(text)}`).toHaveLength(2)
                        const line = lines.find((each) => each.includes(`^${id}`))!
                        if (isBulletLine(line)) expect(writtenIdsOf(line), `^${id} does not end its line in ${JSON.stringify(text)}`).toContain(id)
                    }
                }
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 600) },
        )
    }, 120_000)

    it('changes no edit on a page that is not a Mind Map, nor on a Mind Map page with no ids', () => {
        fc.assert(
            fc.property(fc.array(blockArb, { minLength: 1, maxLength: 5 }), fc.boolean(), placeArb, fc.option(placeArb, { freq: 3 }), editArb, (blocks, map, anchor, head, edit) => {
                // A Mind Map page whose blocks have no id, or the same blocks with their ids on a page with no mark.
                const page = map ? MAP + bodyOf(blocks.map((block) => ({ ...block, ids: 0 as const }))) : bodyOf(blocks)
                const withRule = pageAt(page, { caret: '¦', extensions: [writtenIdAugmentation()] }, anchor, head)
                const without = pageAt(page, { caret: '¦' }, anchor, head)
                // No pill is drawn on either page, so a word typed is the editor's own typing on both.
                make(withRule, edit)
                make(without, edit)
                expect(withRule.fixture()).toBe(without.fixture())
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    }, 120_000)
})
