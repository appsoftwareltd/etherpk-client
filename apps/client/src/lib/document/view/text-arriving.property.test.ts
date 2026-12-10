/**
 * Property tests over an editor whose document's text is still arriving (`text-arriving.ts`): any run
 * of the person's typing, keys and pastes, in any order with the text landing and the wait ending,
 * in a whole-document editor or one showing part of a task, starting empty or over text already in
 * the buffer, and bound to a shared text or not. In an editor bound to a shared text a collaborator's
 * change also comes in the wait, with no user event, and is taken.
 *
 * - While the editor waits, nothing the person does changes the document, and no edit is refused
 *   with a notice: the document is the text that has arrived (or nothing yet).
 * - The text arriving is taken whole, whatever the person did before it.
 * - Once the wait is over the editor is an editor again: a word typed at a line's end is in the
 *   document.
 * - Once the wait is over the tables, pictures and videos are drawn as in an editor that never
 *   waited, wherever the caret is, in a file opened read-only too; in the wait every table is drawn
 *   as a grid that takes no edit.
 */
import type { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { analysisFor } from './analysis/editor-analysis'
import { imageEmbedAugmentation } from './augmentations/image-embed'
import { markdownTableAugmentation } from './augmentations/markdown-table'
import { mediaEmbedAugmentation } from './augmentations/media-embed'
import { collaborative, EXTERNAL } from './cm-document'
import { anchorLine, lineAnchor } from './line-anchor'
import { readOnlyFile } from './read-only-file'
import { shownRange } from './shown-range'
import { taskPartRange } from './task-part-range'
import { endTextWait, textArriving, waitingForText } from './text-arriving'
import { collectRefusals, editorFixture, type HeadlessEditor } from './testing/editor-state-fixture'

/**
 * A fixed seed keeps the suite deterministic. To hunt, run with `EDITOR_FUZZ_SEED=<n>` and
 * `EDITOR_FUZZ_RUNS=<n>`; a failure's case then belongs in the rules test as a row.
 */
function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.EDITOR_FUZZ_SEED
    return { numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261208 : Number(seed) }
}

/** The document that arrives: a task with a description, as the Task Editor shows one. */
const TEXT = '- [[Garden]]\n  - [ ] Build the shed\n    - measure\n    - Comments\n      - level\n- Kitchen'

type Step = { kind: 'type'; text: string } | { kind: 'key'; name: string } | { kind: 'paste'; text: string } | { kind: 'remote' } | { kind: 'land' } | { kind: 'arrive' }
/** A collaborator's line, added at the start in the wait: a change with no user event and no mark. */
const REMOTE = '- from a collaborator\n'

const KEYS = ['Enter', 'Backspace', 'Delete', 'Tab', 'Shift-Tab', 'Alt-ArrowUp', 'Alt-ArrowDown', 'Mod-a', 'ArrowUp', 'ArrowDown', 'Home', 'End']
const person = fc.oneof(
    fc.constantFrom('carrot', '- ', '[[', ' and ash', '\n').map((text): Step => ({ kind: 'type', text })),
    fc.constantFrom(...KEYS).map((name): Step => ({ kind: 'key', name })),
    fc.constantFrom('- pasted\n- lines', 'one word').map((text): Step => ({ kind: 'paste', text })),
)
/** The person's steps, with the text landing and then the wait ending somewhere among them. */
const runsOf = (step: fc.Arbitrary<Step>) => fc
    .tuple(fc.array(step, { maxLength: 14 }), fc.nat(), fc.nat())
    .map(([steps, landAt, arriveAfter]): Step[] => {
        const land = landAt % (steps.length + 1)
        const arrive = land + (arriveAfter % (steps.length - land + 1))
        const out = [...steps]
        out.splice(arrive, 0, { kind: 'arrive' })
        out.splice(land, 0, { kind: 'land' })
        return out
    })
const runs = runsOf(person)
/**
 * In an editor bound to a shared text, a collaborator's change among the person's typing and pastes.
 * No keys: there a key's command makes a change with no user event, which the filter cannot tell from
 * the binding's, and the keys that write are kept from the commands by the editor's own key handler
 * (`writes` in `text-arriving.ts`), which a headless editor does not run.
 */
const sharedRuns = runsOf(
    fc.oneof(
        fc.constantFrom('carrot', '- ', ' and ash').map((text): Step => ({ kind: 'type', text })),
        fc.constantFrom('- pasted\n- lines').map((text): Step => ({ kind: 'paste', text })),
        fc.constant<Step>({ kind: 'remote' }),
    ),
)

function apply(editor: HeadlessEditor, step: Step): void {
    if (step.kind === 'type') editor.type(step.text)
    else if (step.kind === 'key') editor.key(step.name)
    else if (step.kind === 'paste') editor.paste(step.text)
    else if (step.kind === 'remote') editor.dispatch(editor.state.update({ changes: { from: 0, insert: REMOTE } }))
    else if (step.kind === 'land') editor.dispatch(editor.state.update({ changes: { from: 0, to: editor.state.doc.length, insert: TEXT }, annotations: EXTERNAL.of(true) }))
    else {
        editor.dispatch(editor.state.update(endTextWait()))
        // The part is read from the task's line once the text is there, as the View anchors it.
        if (editor.state.doc.lines >= 2) editor.dispatch(editor.state.update({ effects: anchorLine.of(editor.state.doc.line(2).from) }))
    }
}

const PART = () => [lineAnchor(), shownRange(taskPartRange('description'))]

describe.each([
    ['a whole document, empty', '|', () => []],
    ['part of a task, empty', '|', PART],
    ['a whole document, over text already there', TEXT.replace('measure', 'meas|ure'), () => []],
    ['part of a task, over text already there', TEXT.replace('measure', 'meas|ure'), PART],
])('an editor of %s, whose text is still arriving', (_name, before, extensions) => {
    const open = () => editorFixture(before, { extensions: [...extensions(), textArriving(true)] })
    const start = before.replace('|', '')
    it('changes nothing for the person while it waits, takes the text whole, and refuses nothing', () => {
        fc.assert(
            fc.property(runs, (steps) => {
                const editor = open()
                const refusals = collectRefusals(editor)
                let landed = false
                for (const step of steps) {
                    const waiting = waitingForText(editor.state)
                    apply(editor, step)
                    if (step.kind === 'land') landed = true
                    if (step.kind === 'arrive') break
                    expect(waiting).toBe(true)
                    expect(editor.text()).toBe(landed ? TEXT : start)
                }
                expect(refusals).toEqual([])
            }),
            fuzz(300),
        )
    })

    it('types again once the wait is over', () => {
        fc.assert(
            fc.property(runs, (steps) => {
                const editor = open()
                for (const step of steps) apply(editor, step)
                expect(waitingForText(editor.state)).toBe(false)
                expect(editor.state.readOnly).toBe(false)
                // The end of the task's description, a line both editors show.
                const at = editor.text().indexOf('    - measure')
                if (at < 0) return
                editor.select(at + '    - measure'.length)
                editor.type(' twice')
                expect(editor.text()).toContain('    - measure twice')
            }),
            fuzz(300),
        )
    })
})

/** The widgets an editor draws: where each stands, what it is, and whether it is drawn to be written. */
function drawn(state: EditorState): string[] {
    const found: string[] = []
    for (const source of state.facet(EditorView.decorations)) {
        if (typeof source === 'function') continue
        for (const each = source.iter(); each.value; each.next()) {
            const widget = (each.value.spec as { widget?: { editable?: unknown; writable?: unknown } }).widget
            if (!widget) continue
            const writes = typeof widget.editable === 'boolean' ? widget.editable : typeof widget.writable === 'boolean' ? widget.writable : '-'
            found.push(`${each.from}-${each.to} ${widget.constructor.name} ${String(writes)}`)
        }
    }
    return found.sort()
}

/** The blocks a document that arrives is made of: tables (at column 0 and as a bullet's content), a picture, a video and lines. */
const BLOCKS = [
    '| Crop | Sow |\n| --- | --- |\n| Beans | April |',
    '- | Crop | Sow |\n  | --- | --- |\n  | Kale | May |',
    '- ![Garden|800](../assets/garden.png)',
    '- ![Walk](../assets/walk.mp4)',
    '- water the beans',
    'Kitchen notes',
    '',
]
const WIDGETS = () => [markdownTableAugmentation(), imageEmbedAugmentation({ resolveAsset: async () => null }), mediaEmbedAugmentation({ resolveAsset: async () => null })]
const arrivals = fc.record({
    text: fc.array(fc.constantFrom(...BLOCKS), { minLength: 1, maxLength: 6 }).map((blocks) => blocks.join('\n')),
    caret: fc.nat(),
    // Whether the caret is put where it ends up in the wait, or once the wait is over.
    caretInWait: fc.boolean(),
    // Keys pressed in the wait, all dropped.
    keys: fc.array(fc.constantFrom('Enter', 'Backspace', 'Tab', 'ArrowDown', 'End'), { maxLength: 4 }),
    // A file opened read-only (a Plain Folder's), which stays read-only once the wait is over.
    readOnly: fc.boolean(),
})

describe('the widgets of an editor whose text is still arriving', () => {
    // Found 2026-12-10: a table's grid drawn in the wait kept what it drew there once the wait was over.
    it('are drawn once the wait is over as in an editor that never waited, and in the wait every table is a grid that takes no edit', () => {
        fc.assert(
            fc.property(arrivals, ({ text, caret, caretInWait, keys, readOnly }) => {
                const at = caret % (text.length + 1)
                const file = readOnly ? [readOnlyFile()] : []
                const editor = editorFixture('|', { extensions: [...WIDGETS(), ...file, textArriving(true)] })
                editor.dispatch(editor.state.update({ changes: { from: 0, insert: text }, annotations: EXTERNAL.of(true) }))
                if (caretInWait) editor.select(at)
                for (const key of keys) editor.key(key)
                const grids = drawn(editor.state).filter((widget) => widget.includes('TableWidget'))
                expect(grids).toHaveLength(analysisFor(editor.state).tables.length)
                expect(grids.every((widget) => widget.endsWith(' false'))).toBe(true)
                editor.dispatch(editor.state.update(endTextWait()))
                if (!caretInWait) editor.select(at)

                const never = editorFixture('|', { extensions: [...WIDGETS(), ...file, textArriving(false)] })
                never.dispatch(never.state.update({ changes: { from: 0, insert: text }, annotations: EXTERNAL.of(true) }))
                never.select(editor.state.selection.main.head)
                expect(editor.text()).toBe(text)
                expect(drawn(editor.state)).toEqual(drawn(never.state))
            }),
            fuzz(300),
        )
    })
})

describe('an editor bound to a shared text, whose text is still arriving', () => {
    it("drops the person's edits and takes the text and a collaborator's change in the wait", () => {
        fc.assert(
            fc.property(sharedRuns, (steps) => {
                const editor = editorFixture('|', { extensions: [collaborative.of(true), textArriving(true)] })
                let expected = ''
                for (const step of steps) {
                    apply(editor, step)
                    if (step.kind === 'arrive') break
                    if (step.kind === 'land') expected = TEXT
                    if (step.kind === 'remote') expected = REMOTE + expected
                    expect(editor.text()).toBe(expected)
                }
            }),
            fuzz(300),
        )
    })
})
