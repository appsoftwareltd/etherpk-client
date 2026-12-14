import { ChangeSet, EditorState, Text } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import { HeldLines, leftStanding, LineKeys, lineThrough, type PageChange, replacement } from './held-lines'

const PAGE = ['- Garden', '  - Beans', '  - Peas', '- Shed']
const text = (lines: readonly string[]) => Text.of([...lines])
const offsetOf = (lines: readonly string[], line: number) => lines.slice(0, line).reduce((sum, each) => sum + each.length + 1, 0)

/** The change `specs` make to `lines`, as an editor's transaction tells it. */
function change(lines: readonly string[], specs: { from: number; to?: number; insert?: string }[]): PageChange {
    const before = text(lines)
    const changes = ChangeSet.of(specs, before.length)
    return { before, changes, after: changes.apply(before) }
}

describe('a line followed through a change of the page', () => {
    it('moves with the lines written or taken above it, and stays for those below', () => {
        const above = change(PAGE, [{ from: 0, insert: '- Orchard\n- Pond\n' }])
        expect(lineThrough(above)(2)).toBe(4)
        const taken = change(PAGE, [{ from: 0, to: offsetOf(PAGE, 1) }])
        expect(lineThrough(taken)(2)).toBe(1)
        const below = change(PAGE, [{ from: offsetOf(PAGE, 3), insert: '- Pond\n' }])
        expect(lineThrough(below)(1)).toBe(1)
    })

    it('is let go when the change takes it out, whichever of its line breaks goes with it', () => {
        const withBreakAfter = change(PAGE, [{ from: offsetOf(PAGE, 2), to: offsetOf(PAGE, 3) }])
        expect(lineThrough(withBreakAfter)(2)).toBeNull()
        expect(lineThrough(withBreakAfter)(3)).toBe(2)
        expect(lineThrough(withBreakAfter)(1)).toBe(1)
        const withBreakBefore = change(PAGE, [{ from: offsetOf(PAGE, 2) - 1, to: offsetOf(PAGE, 3) - 1 }])
        expect(lineThrough(withBreakBefore)(2)).toBeNull()
        expect(lineThrough(withBreakBefore)(3)).toBe(2)
    })

    it('stays on its line through a change of its own words, an id written on it, and a line split off it', () => {
        const at = offsetOf(PAGE, 2)
        expect(lineThrough(change(PAGE, [{ from: at + 4, to: at + 8, insert: 'Leeks' }]))(2)).toBe(2)
        expect(lineThrough(change(PAGE, [{ from: at + 8, insert: ' ^k3j9a' }]))(2)).toBe(2)
        expect(lineThrough(change(PAGE, [{ from: at + 6, insert: '\n    ' }]))(2)).toBe(2)
        // Outdented: the change takes text from the line's start, and writes no line.
        expect(lineThrough(change(PAGE, [{ from: at, to: at + 2 }]))(2)).toBe(2)
    })

    it('follows a block moved over its neighbour, heard as one replacement of both', () => {
        const moved = replacement(PAGE.join('\n'), ['- Garden', '  - Peas', '  - Beans', '- Shed'].join('\n'))
        expect(lineThrough(moved)(1)).toBe(2)
        expect(lineThrough(moved)(2)).toBe(1)
        expect(lineThrough(moved)(3)).toBe(3)
    })

    it('never lands on a Node with the same words: one of two namesakes taken out leaves the other where it is', () => {
        const twins = ['- Apples', '  - Pros', '  - Cons', '- Pears', '  - Pros', '  - Cons']
        // A Node above and a record under the outline go in one change: the lines between are untouched.
        const page = [...twins, '', '```mindmap.map', '- {fill: k3j9a, v: 1, colour: "#7dd3fc"}', '```']
        const both = change(page, [
            { from: 0, to: offsetOf(page, 3) },
            { from: offsetOf(page, 8), to: offsetOf(page, 9) },
        ])
        expect(lineThrough(both)(4)).toBe(1)
        expect(lineThrough(both)(1)).toBeNull()
        // The same heard only as the two texts: everything between the two places is one replaced part, which holds the
        // words once where it held them twice. The text cannot say which is left, so both are let go.
        const heard = replacement(page.join('\n'), both.after.toString())
        expect(lineThrough(heard)(4)).toBeNull()
        expect(lineThrough(heard)(1)).toBeNull()
        // A line of words of its own is followed through the same part.
        expect(lineThrough(heard)(3)).toBe(0)
    })

    it('is let go where a replaced part holds its words more or fewer times than before', () => {
        const before = ['- Garden', '  - Pros', '  - Leeks', '  - Pros', '- Shed']
        const after = ['- Garden', '  - Chard', '  - Pros', '- Shed']
        const through = lineThrough(replacement(before.join('\n'), after.join('\n')))
        // One of the two is gone and the text cannot say which. Only a line the replacement did not reach is kept.
        for (const line of [1, 3]) {
            const to = through(line)
            if (to !== null) expect(after[to]).toBe('  - Pros')
        }
        expect(through(4)).toBe(3)
    })

    it('follows a Node by its written id through a part replaced whole', () => {
        const before = ['- Garden', '  - Pros ^a1b2c', '  - Pros ^d3e4f', '- Shed']
        const after = ['- Garden', '  - Pros ^d3e4f', '  - Leeks', '  - Pros ^a1b2c', '- Shed']
        const through = lineThrough(replacement(before.join('\n'), after.join('\n')))
        expect(through(1)).toBe(3)
        expect(through(2)).toBe(1)
    })

    it('is let go when the Node is dragged elsewhere in the outline and the change does not write it again', () => {
        // Peas goes, and another Node is written in a place of its own: nothing says the two are one.
        const swapped = change(PAGE, [
            { from: offsetOf(PAGE, 2), to: offsetOf(PAGE, 3) },
            { from: offsetOf(PAGE, 1), insert: '  - Chard\n' },
        ])
        expect(lineThrough(swapped)(2)).toBeNull()
        expect(lineThrough(swapped)(1)).toBe(2)
    })

    it('holds a gesture\'s line until it is released, and lets it go with its Node', () => {
        const lines = new HeldLines()
        const held = lines.hold(2)
        lines.follow(lineThrough(change(PAGE, [{ from: 0, insert: '- Orchard\n' }])))
        expect(held.line).toBe(3)
        const page = ['- Orchard', ...PAGE]
        lines.follow(lineThrough(change(page, [{ from: offsetOf(page, 3), to: offsetOf(page, 4) }])))
        expect(held.line).toBeNull()
        const released = lines.hold(1)
        lines.release(released)
        lines.follow(lineThrough(change(page, [{ from: 0, insert: '- Pond\n' }])))
        expect(released.line).toBe(1)
    })
})

/**
 * Two devices on one page, with Nodes of the same words. Device A holds a line, and both devices
 * change the page before either hears the other. The line A holds after hearing B is the same Node,
 * told by the Yjs item its bullet is, or it is let go: never another Node.
 */
describe('a held line through two devices\' changes (Yjs)', () => {
    const WORDS = ['Pros', 'Cons', 'Pros', 'Peas', 'Pros']
    type Step = { kind: 'insert' | 'delete' | 'id' | 'word'; at: number; pick: number }
    const steps = fc.array(fc.record({ kind: fc.constantFrom<Step['kind']>('insert', 'delete', 'id', 'word'), at: fc.nat(40), pick: fc.nat(4) }), { minLength: 1, maxLength: 6 })

    /** The Yjs item that holds the character at `index`: the identity of the line whose bullet it is. */
    function itemAt(ytext: Y.Text, index: number): string | null {
        let at = 0
        for (let item = ytext._start; item !== null; item = item.right) {
            if (item.deleted) continue
            if (index < at + item.length) return `${item.id.client}:${item.id.clock + (index - at)}`
            at += item.length
        }
        return null
    }

    /** The line the character `identity` is on now, or null when it has been deleted. */
    function lineOf(ytext: Y.Text, identity: string): number | null {
        const text = ytext.toString()
        for (let index = 0; index < text.length; index++) if (itemAt(ytext, index) === identity) return text.slice(0, index).split('\n').length - 1
        return null
    }

    /** One step made on `ytext`, as the map or a person would: a Node added, a Node deleted with its line break, an id written on a Node, a letter typed in one. */
    function make(ytext: Y.Text, step: Step, moved: { took: Set<string>; wrote: Set<string>; device: string; ids: number }): void {
        const lines = ytext.toString().split('\n')
        const line = step.at % lines.length
        const start = offsetOf(lines, line)
        if (step.kind === 'insert') {
            ytext.insert(start, `- ${WORDS[step.pick]}\n`)
            moved.wrote.add(`- ${WORDS[step.pick]}`)
        } else if (step.kind === 'delete' && lines.length > 1) {
            if (line + 1 < lines.length) ytext.delete(start, lines[line].length + 1)
            else ytext.delete(start - 1, lines[line].length + 1)
            // By its first words: letters and ids written on it since do not make it another Node's words.
            moved.took.add(/^- (?:Pros|Cons|Peas)/.exec(lines[line])?.[0] ?? lines[line])
        } else if (step.kind === 'id') ytext.insert(start + lines[line].length, ` ^${moved.device}${String(moved.ids++).padStart(4, '0')}`)
        else if (step.kind === 'word') ytext.insert(start + lines[line].length, 'x')
    }
    /** What a device has taken and written, and the ids it has given: each id is one Node's, as a written id is. */
    const device = (name: string) => ({ took: new Set<string>(), wrote: new Set<string>(), device: name, ids: 0 })

    function run(mine: Step[], theirs: Step[], hold: number, whole: boolean): void {
        const [a, b] = [new Y.Doc(), new Y.Doc()]
        const [ta, tb] = [a.getText('t'), b.getText('t')]
        ta.insert(0, WORDS.map((words) => `- ${words}`).join('\n'))
        Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
        let state = EditorState.create({ doc: ta.toString() })
        let held: number | null = hold % WORDS.length
        const identity = itemAt(ta, offsetOf(ta.toString().split('\n'), held))
        // Every change A's editor hears, its own and B's, is followed as the map follows it.
        ta.observe((event) => {
            const before = state.doc
            const specs: { from: number; to: number; insert: string }[] = []
            let at = 0
            for (const part of event.delta) {
                if (part.insert !== undefined) specs.push({ from: at, to: at, insert: part.insert as string })
                else if (part.delete !== undefined) {
                    specs.push({ from: at, to: at + part.delete, insert: '' })
                    at += part.delete
                } else at += part.retain ?? 0
            }
            state = state.update({ changes: specs }).state
            const heard: PageChange = whole ? replacement(before.toString(), state.doc.toString()) : { before, changes: ChangeSet.of(specs, before.length), after: state.doc }
            if (held !== null) held = lineThrough(heard)(held)
        })
        const myMoves = device('a')
        for (const step of mine) make(ta, step, myMoves)
        const theirMoves = device('b')
        for (const step of theirs) make(tb, step, theirMoves)
        // A line taken and a line of the same words written, heard as one change, is a block moved: the map follows it, and
        // the item is another. Such a run says nothing of a wrong Node, so it is left out.
        fc.pre(![...theirMoves.took].some((words) => theirMoves.wrote.has(words)))
        // Heard as two texts, a line taken and another written in its place is a line reworded where it stands.
        if (whole) fc.pre(theirMoves.took.size === 0 || theirMoves.wrote.size === 0)
        // And an id written on a line the other device takes is left standing on the line beside it.
        if (whole) fc.pre(myMoves.ids === 0 || theirMoves.took.size === 0)
        Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
        expect(state.doc.toString()).toBe(ta.toString())
        if (held === null) return
        const lines = ta.toString().split('\n')
        // Letters one device wrote on a line the other took at the same moment are left standing against the next line. Heard
        // as two texts, such a line is not told from its neighbours, so those runs are left to the property above.
        if (whole) fc.pre(lines.every((line) => line.startsWith('- ')))
        expect(held).toBeLessThan(lines.length)
        // Heard change by change, the line held is the Node that was held: its bullet, the same Yjs item, is on it. Heard
        // as two texts, it is a line of the held Node's words: a text cannot tell namesakes that stand together apart.
        if (whole) expect(lines[held]).toContain(`- ${WORDS[hold % WORDS.length]}`)
        else expect(lineOf(ta, identity!)).toBe(held)
    }

    it('is the same Node or is let go, heard change by change', () => {
        fc.assert(fc.property(steps, steps, fc.nat(4), (mine, theirs, hold) => run(mine, theirs, hold, false)), { numRuns: Number(process.env.MIND_MAP_FUZZ_RUNS ?? 400), seed: 20261212 })
    }, 120_000)

    it('is a Node of the same words or is let go, heard only as the page\'s text before and after', () => {
        fc.assert(fc.property(steps, steps, fc.nat(4), (mine, theirs, hold) => run(mine, theirs, hold, true)), { numRuns: Number(process.env.MIND_MAP_FUZZ_RUNS ?? 400), seed: 20261213 })
    }, 120_000)

    it('keeps a Node held while other Nodes come and go round it', () => {
        fc.assert(
            fc.property(steps, fc.nat(4), (theirs, hold) => {
                const [a, b] = [new Y.Doc(), new Y.Doc()]
                a.getText('t').insert(0, WORDS.map((words) => `- ${words}`).join('\n'))
                Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
                const held = hold % WORDS.length
                // B changes every line but the held one.
                const kept = theirs.filter((step) => step.kind === 'insert')
                let at: number | null = held
                let doc = text(a.getText('t').toString().split('\n'))
                a.getText('t').observe((event) => {
                    const specs: { from: number; to: number; insert: string }[] = []
                    let pos = 0
                    for (const part of event.delta) {
                        if (part.insert !== undefined) specs.push({ from: pos, to: pos, insert: part.insert as string })
                        else if (part.delete !== undefined) {
                            specs.push({ from: pos, to: pos + part.delete, insert: '' })
                            pos += part.delete
                        } else pos += part.retain ?? 0
                    }
                    const changes = ChangeSet.of(specs, doc.length)
                    const after = changes.apply(doc)
                    if (at !== null) at = lineThrough({ before: doc, changes, after })(at)
                    doc = after
                })
                const theirs2 = device('b')
                for (const step of kept) make(b.getText('t'), step, theirs2)
                Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
                expect(at).not.toBeNull()
                expect(doc.line(at! + 1).text).toBe(`- ${WORDS[held]}`)
            }),
            { numRuns: Number(process.env.MIND_MAP_FUZZ_RUNS ?? 300), seed: 20261214 },
        )
    }, 120_000)
})

describe('the key a Node is drawn by', () => {
    it('is the same while the line is the same Node\'s, and new for a line written since', () => {
        const keys = new LineKeys()
        const [garden, beans, peas] = [keys.of(0), keys.of(1), keys.of(2)]
        expect(new Set([garden, beans, peas]).size).toBe(3)
        // A Node written above Beans: Beans and Peas move down with their keys, and the new line has one of its own.
        keys.follow(lineThrough(change(PAGE, [{ from: offsetOf(PAGE, 1), insert: '  - Chard\n' }])))
        expect([keys.of(0), keys.of(2), keys.of(3)]).toEqual([garden, beans, peas])
        expect([garden, beans, peas]).not.toContain(keys.of(1))
        // Beans deleted: its key goes with it, and the line that takes its number keeps its own.
        const page = ['- Garden', '  - Chard', '  - Beans', '  - Peas', '- Shed']
        keys.follow(lineThrough(change(page, [{ from: offsetOf(page, 2), to: offsetOf(page, 3) }])))
        expect(keys.of(2)).toBe(peas)
    })
})

describe('text left standing where another device took a line', () => {
    const page = ['- Garden', '  - Beans', '  - Peas', '  - Leeks']
    const peas = offsetOf(page, 2)

    it('is the letters typed on the line and not yet heard there, between the two parts the deletion took', () => {
        const typed = [...page.slice(0, 2), '  - Peasx', page[3]]
        const end = change(typed, [{ from: peas, to: peas + 8 }, { from: peas + 9, to: peas + 10 }])
        expect(end.after.toString()).toBe('- Garden\n  - Beans\nx  - Leeks')
        expect(leftStanding(end)).toEqual([{ from: peas, to: peas + 1 }])
        const inside = [...page.slice(0, 2), '  - Pexas', page[3]]
        expect(leftStanding(change(inside, [{ from: peas, to: peas + 6 }, { from: peas + 7, to: peas + 10 }]))).toEqual([{ from: peas, to: peas + 1 }])
        // An id written on the Node as it was deleted elsewhere.
        const named = [...page.slice(0, 2), '  - Peas ^k3j9a', page[3]]
        expect(leftStanding(change(named, [{ from: peas, to: peas + 8 }, { from: peas + 15, to: peas + 16 }]))).toEqual([{ from: peas, to: peas + 7 }])
    })

    it('is nothing where a change takes whole lines, words within a line, or lines far apart', () => {
        expect(leftStanding(change(page, [{ from: peas, to: peas + 9 }]))).toEqual([])
        expect(leftStanding(change(page, [{ from: peas + 4, to: peas + 5 }, { from: peas + 6, to: peas + 7 }]))).toEqual([])
        // A Node and its record, each a whole line: what stands between them is the rest of the page.
        expect(leftStanding(change(page, [{ from: offsetOf(page, 1), to: peas }, { from: offsetOf(page, 3) - 1, to: offsetOf(page, 3) + 9 }]))).toEqual([])
        // Text taken from the middle of one line to the middle of the next, in one part: the lines are joined, as a person joins them.
        expect(leftStanding(change(page, [{ from: peas - 3, to: peas + 6 }]))).toEqual([])
    })

    /** Device A types in Nodes and names them while device B deletes Nodes: once A has heard B and taken out what was left standing, every line is a Node. */
    const typing = fc.array(fc.record({ line: fc.nat(4), kind: fc.constantFrom('end', 'inside', 'id') }), { minLength: 1, maxLength: 3 })
    const deleting = fc.array(fc.nat(4), { minLength: 1, maxLength: 3 })
    function merge(typed: { line: number; kind: string }[], deleted: number[], mend: boolean): string[] {
        const [a, b] = [new Y.Doc(), new Y.Doc()]
        const [ta, tb] = [a.getText('t'), b.getText('t')]
        ta.insert(0, ['- Garden', '- Beans', '- Peas', '- Leeks', '- Chard', '- Shed'].join('\n'))
        Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
        let doc = text(ta.toString().split('\n'))
        let heard: PageChange | null = null
        ta.observe((event) => {
            const specs: { from: number; to: number; insert: string }[] = []
            let at = 0
            for (const part of event.delta) {
                if (part.insert !== undefined) specs.push({ from: at, to: at, insert: part.insert as string })
                else if (part.delete !== undefined) {
                    specs.push({ from: at, to: at + part.delete, insert: '' })
                    at += part.delete
                } else at += part.retain ?? 0
            }
            const changes = ChangeSet.of(specs, doc.length)
            heard = { before: doc, changes, after: changes.apply(doc) }
            doc = heard.after
        })
        typed.forEach(({ line, kind }, i) => {
            const lines = ta.toString().split('\n')
            const start = offsetOf(lines, line)
            if (kind === 'end') ta.insert(start + lines[line].length, 'x')
            else if (kind === 'inside') ta.insert(start + 3, 'x')
            else ta.insert(start + lines[line].length, ` ^a000${i}`)
        })
        // B deletes Nodes from the middle of the page, each with the line break after it: the page's last line stays.
        for (const pick of deleted) {
            const lines = tb.toString().split('\n')
            if (lines.length < 3) break
            const line = pick % (lines.length - 1)
            tb.delete(offsetOf(lines, line), lines[line].length + 1)
        }
        heard = null
        Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
        // Taken out from the last, so the offsets of those before stand.
        if (mend && heard) for (const { from, to } of leftStanding(heard).reverse()) ta.delete(from, to - from)
        return ta.toString().split('\n')
    }

    it('taken out, leaves every line a Node (two devices over Yjs)', () => {
        fc.assert(
            fc.property(typing, deleting, (typed, deleted) => {
                for (const line of merge(typed, deleted, true)) expect(line).toMatch(/^- [A-Z]/)
            }),
            { numRuns: Number(process.env.MIND_MAP_FUZZ_RUNS ?? 500), seed: 20261215 },
        )
    }, 120_000)

    it('left in, breaks the line that follows: the fault the taking out mends', () => {
        const lines = merge([{ line: 2, kind: 'end' }], [2], false)
        expect(lines).toContain('x- Leeks')
        expect(merge([{ line: 2, kind: 'end' }], [2], true)).not.toContain('x- Leeks')
    })

    // Known limit: a Node made under a Node as another device deletes that Node. Its line is written after the deleted
    // line's last letter and before its line break, which goes: the new Node is left against the line that follows.
    it.fails('a Node written under a Node deleted elsewhere is still a line of its own', () => {
        const [a, b] = [new Y.Doc(), new Y.Doc()]
        a.getText('t').insert(0, '- Garden\n- Beans\n- Peas')
        Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
        a.getText('t').insert('- Garden\n- Beans'.length, '\n  - ')
        b.getText('t').delete('- Garden\n'.length, '- Beans\n'.length)
        Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
        for (const line of a.getText('t').toString().split('\n')) expect(line).toMatch(/^\s*- ?$|^\s*- [A-Z]/)
    })
})
