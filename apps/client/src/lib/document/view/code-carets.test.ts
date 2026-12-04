import { EditorSelection, Transaction } from '@codemirror/state'
import { EditorView, type KeyBinding } from '@codemirror/view'
import { describe, expect, it } from 'vitest'

import { EXTERNAL } from './cm-document'
import { COLUMN_KEYS, chordLeavesColumn, columnInput } from './code-carets'
import { historyStep } from './testing/history-step'
import { historyField, undoDepth } from '@codemirror/commands'
import { editorFixture, type HeadlessEditor } from './testing/editor-state-fixture'

/**
 * Several carets in a Fenced Code Block (Editor Content Rules → Fenced Code Blocks → Several
 * carets). One row for each sentence of the rules, naming its precedent as the rows of
 * `outliner-keymap.rules.test.ts` do, and pressed through the same keymap and filters with no
 * browser. The rows are here and not in that table because its notation holds one selection. The
 * pointer's part (a rectangle with Alt, a caret with Ctrl) is in
 * `tests-client/fenced-code-carets.test.ts`.
 *
 * The notation is the fixture's, with more than one caret: every `|` is a caret, and `«…»` a
 * selected range. The first caret or range written is the main one, unless one is written `¦`,
 * which is then the main caret.
 */

/** An editor over `text`, its carets where the marks are. */
function carets(text: string): HeadlessEditor {
    const ranges: { anchor: number; head: number; main: boolean }[] = []
    let doc = ''
    let open = -1
    for (const char of text) {
        if (char === '|' || char === '¦') ranges.push({ anchor: doc.length, head: doc.length, main: char === '¦' })
        else if (char === '«') open = doc.length
        else if (char === '»') ranges.push({ anchor: open, head: doc.length, main: false })
        else doc += char
    }
    // The fixture wants one caret of its own: at the start, and then moved.
    const editor = editorFixture(`|${doc}`)
    const main = Math.max(0, ranges.findIndex((range) => range.main))
    editor.dispatch(editor.state.update({ selection: EditorSelection.create(ranges.map((range) => EditorSelection.range(range.anchor, range.head)), main), userEvent: 'select' }))
    return editor
}

/** The document with every caret and range marked, the main caret as `¦` when there is more than one. */
function shown(editor: HeadlessEditor): string {
    const { ranges, main } = editor.state.selection
    const marks: { pos: number; mark: string }[] = []
    for (const range of ranges) {
        if (range.empty) marks.push({ pos: range.head, mark: range === main && ranges.length > 1 ? '¦' : '|' })
        else marks.push({ pos: range.from, mark: '«' }, { pos: range.to, mark: '»' })
    }
    let text = editor.text()
    for (const { pos, mark } of marks.sort((a, b) => b.pos - a.pos)) text = text.slice(0, pos) + mark + text.slice(pos)
    return text
}

/** A key by name, text typed, text pasted, or anything else done to the editor. */
type Step = string | { type: string } | { paste: string } | ((editor: HeadlessEditor) => void)

interface Row {
    rule: string
    /** Whose behaviour the row follows: Notepad++, VS Code, or EtherPK where it is the editor's own. */
    precedent: 'Notepad++' | 'VS Code' | 'EtherPK'
    before: string
    steps?: Step[]
    after: string
}

function run(editor: HeadlessEditor, step: Step): void {
    if (typeof step === 'string') editor.key(step)
    else if (typeof step === 'function') step(editor)
    else if ('type' in step) editor.type(step.type)
    else editor.paste(step.paste)
}

/** One test for each row: `before`, the steps in order, then the document and its carets. */
function rows(name: string, table: Row[]): void {
    describe(name, () => {
        for (const row of table) {
            it(`${row.rule} (${row.precedent})`, () => {
                const editor = carets(row.before)
                for (const step of row.steps ?? []) run(editor, step)
                expect(shown(editor)).toBe(row.after)
            })
        }
    })
}

/** Another member's change arriving: marked as from outside, and no part of this editor's own history. */
const peer = (change: (text: string) => { from: number; to?: number; insert?: string }) => (editor: HeadlessEditor) => {
    editor.dispatch(editor.state.update({ changes: change(editor.text()), annotations: [EXTERNAL.of(true), Transaction.addToHistory.of(false)] }))
}

/** Undo or redo, then what the editor's listener does after a history step. */
const history = (key: 'Mod-z' | 'Mod-y') => (editor: HeadlessEditor) => {
    historyStep(editor, key)
}

/** Put one caret at the end of the line holding `text`. */
const caretAfter = (text: string) => (editor: HeadlessEditor) => {
    const at = editor.text().indexOf(text)
    editor.select(editor.state.doc.lineAt(at).to)
}

rows('a rectangle made with the keyboard', [
    { rule: 'Alt+Shift+Down adds a row at the caret column, and the new row holds the main caret', precedent: 'Notepad++', before: '```\nab|c\ndef\n```', steps: ['Alt-Shift-ArrowDown'], after: '```\nab|c\nde¦f\n```' },
    { rule: 'Ctrl+Alt+Down does the same, as in the Text Editor', precedent: 'VS Code', before: '```\nab|c\ndef\n```', steps: ['Mod-Alt-ArrowDown'], after: '```\nab|c\nde¦f\n```' },
    { rule: 'each press adds the next line', precedent: 'Notepad++', before: '```\nab|c\ndef\nghi\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], after: '```\nab|c\nde|f\ngh¦i\n```' },
    { rule: 'Alt+Shift+Up adds one above', precedent: 'Notepad++', before: '```\nabc\nde|f\n```', steps: ['Alt-Shift-ArrowUp'], after: '```\nab¦c\nde|f\n```' },
    { rule: 'a press back towards the anchor takes the last row away', precedent: 'Notepad++', before: '```\nab|c\ndef\nghi\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown', 'Alt-Shift-ArrowUp'], after: '```\nab|c\nde¦f\nghi\n```' },
    { rule: '…down to the one it started from', precedent: 'Notepad++', before: '```\nab|c\ndef\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowUp'], after: '```\nab|c\ndef\n```' },
    { rule: 'the corner on a line shorter than the column brings every row in to that line’s end', precedent: 'Notepad++', before: '```\nabc|d\nx\n\n```', steps: ['Alt-Shift-ArrowDown'], after: '```\na«bc»d\nx¦\n\n```' },
    { rule: '…and on a longer line after it the rows are back on the column', precedent: 'Notepad++', before: '```\nabc|d\nx\nefgh\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], after: '```\nabc|d\nx|\nefg¦h\n```' },
    { rule: 'it stops at the last line of code: a fence line takes no row', precedent: 'EtherPK', before: '```\nab|c\ndef\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], after: '```\nab|c\nde¦f\n```' },
    { rule: '…and at the first', precedent: 'EtherPK', before: '```\nab|c\ndef\n```', steps: ['Alt-Shift-ArrowUp'], after: '```\nab|c\ndef\n```' },
    { rule: 'in a bullet’s block the column is counted from the fence column, and a blank line written short takes its caret at its end', precedent: 'EtherPK', before: '- a\n  ```\n  ab|c\n\n  def\n  ```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], after: '- a\n  ```\n  ab|c\n|\n  de¦f\n  ```' },
    { rule: 'a selection within the line makes a rectangle of selections', precedent: 'Notepad++', before: '```\na«bc»d\nefgh\n```', steps: ['Alt-Shift-ArrowDown'], after: '```\na«bc»d\ne«fg»h\n```' },
    { rule: 'Alt+Shift+Right widens every row', precedent: 'Notepad++', before: '```\na|bcd\nefgh\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight'], after: '```\na«bc»d\ne«fg»h\n```' },
    { rule: 'Alt+Shift+Left narrows it again', precedent: 'Notepad++', before: '```\na|bcd\nefgh\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowLeft'], after: '```\na«b»cd\ne«f»gh\n```' },
    { rule: 'Alt+Shift+Right goes on past the end of a line, and what is typed there is put after spaces', precedent: 'Notepad++', before: '```\nabcd|ef\nab\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', { type: 'x' }], after: '```\nabcdx|ef\nab  x¦\n```' },
    { rule: '…on a blank line of a bullet’s block the spaces start at the fence column', precedent: 'EtherPK', before: '- a\n  ```\n  ab|c\n\n  ```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', { type: 'x' }], after: '- a\n  ```\n  abx|c\n    x¦\n  ```' },
    { rule: 'Alt+Shift+Left at the start of the block’s code stays there: it never reaches the fence', precedent: 'EtherPK', before: '```\n|ab\ncd\n```', steps: ['Alt-Shift-ArrowLeft'], after: '```\n|ab\ncd\n```' },
    { rule: 'Alt+Shift+End takes every row to the end of the corner’s line', precedent: 'Notepad++', before: '```\na|bc\nabcdef\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowUp', 'Alt-Shift-End', 'Alt-Shift-ArrowDown'], after: '```\na«bc»\na«bc»def\n```' },
    { rule: 'outside code Alt+Shift with an arrow still moves the bullet', precedent: 'EtherPK', before: '- a\n- b|', steps: ['Alt-Shift-ArrowUp'], after: '- b|\n- a' },
    { rule: 'on a fence line it still moves the bullet with its block', precedent: 'EtherPK', before: '- a\n- b\n  ```|\n  x\n  ```', steps: ['Alt-Shift-ArrowUp'], after: '- b\n  ```|\n  x\n  ```\n- a' },
    // A fence pair inside the frontmatter is YAML (a block scalar may hold backticks), and takes no carets.
    { rule: 'a fence pair inside the frontmatter is no code block: no row is added there', precedent: 'EtherPK', before: '---\na: >\n  ```\n  x|y\n  zz\n  ```\n---\n- b', steps: ['Alt-Shift-ArrowDown', { type: 'q' }], after: '---\na: >\n  ```\n  xq|y\n  zz\n  ```\n---\n- b' },
    // A fence still being typed is held as text until it has a closer, so the block below it stays the block drawn.
    { rule: 'with an unclosed fence typed above a block, the row is added in the block that is drawn', precedent: 'EtherPK', before: '|\n- q\n- r\n```\na\nb\n```', steps: [{ type: '```' }, caretAfter('a\nb'), 'Alt-Shift-ArrowDown', { type: 'x' }], after: '```\n- q\n- r\n```\nax|\nbx¦\n```' },
])

rows('the rectangle held beside the selection', [
    // The rectangle's corners are counted in the block's code, so they hold while that code is as it was.
    { rule: 'a change another member makes elsewhere in the document leaves the rectangle as it is', precedent: 'EtherPK', before: '- top\n```\nabcd|ef\nab\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', peer(() => ({ from: 0, insert: 'x' })), { type: 'y' }], after: 'x- top\n```\nabcdy|ef\nab  y¦\n```' },
    { rule: 'a change another member makes in the block lets it go: the ranges stay, each alone, and none past the end of its line', precedent: 'EtherPK', before: '- top\n```\nabcd|ef\nab\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', peer((text) => ({ from: text.indexOf('ef'), insert: 'x' })), { type: 'y' }], after: '- top\n```\nabcdy|xef\naby¦\n```' },
])

rows('the rectangle and the text it was counted in', [
    // A line added above the block's first line of code touches neither end of the code the rectangle was counted in.
    {
        rule: 'a line another member adds at the top of the block lets the rectangle go, though no place in it moved within its line',
        precedent: 'EtherPK',
        before: '```\nabcd|ef\nab\n```',
        steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', peer((text) => ({ from: text.indexOf('\n'), insert: '\npeer' })), { type: 'y' }],
        after: '```\npeer\nabcdy|ef\naby¦\n```',
    },
    {
        rule: 'a fence another member types around the block, which makes it part of a longer one, lets the rectangle go',
        precedent: 'EtherPK',
        before: 'intro\n```\nabcd|ef\nab\n```\n````',
        steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight', peer(() => ({ from: 0, insert: '````\n' })), { type: 'y' }],
        after: '````\nintro\n```\nabcdy|ef\naby¦\n```\n````',
    },
])

rows('typing and deleting at several carets', [
    { rule: 'a character is typed at every caret', precedent: 'VS Code', before: '```\nab|c\nde|f\n```', steps: [{ type: 'x' }], after: '```\nabx¦c\ndex|f\n```' },
    { rule: 'typing over selections replaces each', precedent: 'Notepad++', before: '```\na«bc»d\ne«fg»h\n```', steps: [{ type: 'x' }], after: '```\nax¦d\nex|h\n```' },
    { rule: 'after typing in a rectangle every caret is under the one on the anchor’s row', precedent: 'Notepad++', before: '```\nabc|d\nx\nefgh\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown', { type: 'y' }], after: '```\nabcy|d\nx  y|\nefgy¦h\n```' },
    { rule: 'Backspace deletes before every caret', precedent: 'Notepad++', before: '```\nab|c\nde|f\n```', steps: ['Backspace'], after: '```\na¦c\nd|f\n```' },
    { rule: 'Backspace at the start of a line joins it to the line before', precedent: 'Notepad++', before: '```\nab\n|cd\n|ef\n```', steps: ['Backspace'], after: '```\nab¦cd|ef\n```' },
    { rule: '…and in a bullet’s block the joined line gives up its fence column', precedent: 'EtherPK', before: '- a\n  ```\n  |abc\n  |def\n  ```', steps: ['Backspace'], after: '- a\n  ```\n  ¦abc|def\n  ```' },
    { rule: '…and a line joined onto a blank line written short starts at the fence column', precedent: 'EtherPK', before: '- a\n  ```\n|\n  |abc\n  ```', steps: ['Backspace'], after: '- a\n  ```\n  |abc\n  ```' },
    { rule: 'Backspace at the start of the block’s code does nothing there: the fence is never joined', precedent: 'EtherPK', before: '```\n|abc\nde|f\n```', steps: ['Backspace'], after: '```\n¦abc\nd|f\n```' },
    { rule: 'Delete deletes after every caret, and one at the end of the block’s code does nothing', precedent: 'Notepad++', before: '```\nab|c\ndef|\n```', steps: ['Delete'], after: '```\nab¦\ndef|\n```' },
    { rule: 'Delete at the end of a line joins the next line to it', precedent: 'Notepad++', before: '```\nab|\ncd|\nef\n```', steps: ['Delete'], after: '```\nab¦cd|ef\n```' },
    { rule: 'Delete in a rectangle joins nothing: a caret at the end of its line stays', precedent: 'Notepad++', before: '```\nab|\nabcd\n```', steps: ['Alt-Shift-ArrowDown', 'Delete'], after: '```\nab|\nab¦d\n```' },
    { rule: 'Ctrl+Backspace deletes back to the start of the word, and from the start of a line the line break', precedent: 'Notepad++', before: '```\nfoo bar|\n|baz\n```', steps: ['Mod-Backspace'], after: '```\nfoo |baz\n```' },
    { rule: 'Ctrl+Delete deletes up to the next word', precedent: 'Notepad++', before: '```\n|ab cd\n|x yz\n```', steps: ['Mod-Delete'], after: '```\n¦cd\n|yz\n```' },
    { rule: 'a character typed on a blank line written short lands at the fence column, as with one caret', precedent: 'EtherPK', before: '- a\n  ```\n  ab|c\n|\n  ```', steps: [{ type: 'x' }], after: '- a\n  ```\n  abx¦c\n  x|\n  ```' },
])

rows('a paste at several carets', [
    { rule: 'text of one line lands at every caret', precedent: 'VS Code', before: '```\na|\nb|\n```', steps: [{ paste: 'z' }], after: '```\naz¦\nbz|\n```' },
    { rule: '…on blank lines written short too, each padded to the fence column', precedent: 'EtherPK', before: '- a\n  ```\n|\n|\n  ```', steps: [{ paste: 'p' }], after: '- a\n  ```\n  p¦\n  p|\n  ```' },
    // The paste clamp keeps a fragment's indentation inside a block, and places one fragment at one caret.
    { rule: 'text holding a line break lands at the main caret alone, as a paste at one caret does', precedent: 'EtherPK', before: '- a\n  ```\n  x|\n  y|\n  ```', steps: [{ paste: 'a:\n  b:\n    c' }], after: '- a\n  ```\n  xa:\n    b:\n      c|\n  y\n  ```' },
])

rows('Tab and Shift+Tab with several carets', [
    { rule: 'Tab puts spaces up to the next tab stop at every caret', precedent: 'Notepad++', before: '```\nab|c\ndef\ngh|i\n```', steps: ['Tab'], after: '```\nab  ¦c\ndef\ngh  |i\n```' },
    { rule: '…counted from the fence column in a bullet’s block', precedent: 'EtherPK', before: '- a\n  ```\n  a|b\n  c|d\n  ```', steps: ['Tab'], after: '- a\n  ```\n  a ¦b\n  c |d\n  ```' },
    { rule: 'Tab at a caret in the indentation takes the indentation to the next stop', precedent: 'Notepad++', before: '```\n |ab\n|cd\n```', steps: ['Tab'], after: '```\n  ¦ab\n  |cd\n```' },
    { rule: 'Shift+Tab at a caret in the indentation takes a step of it away, and never left of the fence column', precedent: 'Notepad++', before: '- a\n  ```\n      |ab\n    |cd\n  ```', steps: ['Shift-Tab'], after: '- a\n  ```\n    ¦ab\n  |cd\n  ```' },
    { rule: 'Shift+Tab right of the indentation only moves the caret back to the stop before it', precedent: 'Notepad++', before: '```\nabc|d\nab|c\n```', steps: ['Shift-Tab'], after: '```\nab¦cd\n|abc\n```' },
    // Moving a sample's fence onto or off its partner's column would pair the fences differently.
    { rule: 'a fence of a code sample keeps its indentation', precedent: 'EtherPK', before: '````\n|a\n|```\n````', steps: ['Tab'], after: '````\n  ¦a\n|```\n````' },
])

rows('moving several carets', [
    { rule: 'Left moves every caret, and one at the start of the block’s code stays', precedent: 'Notepad++', before: '```\n|abc\nde|f\n```', steps: ['ArrowLeft'], after: '```\n¦abc\nd|ef\n```' },
    { rule: 'Left from the start of a line goes to the end of the line before', precedent: 'Notepad++', before: '```\nabc\n|def\n|ghi\n```', steps: ['ArrowLeft'], after: '```\nabc¦\ndef|\nghi\n```' },
    { rule: '…past the fence column in a bullet’s block, which no caret stands left of', precedent: 'EtherPK', before: '- a\n  ```\n  abc\n  |def\n  |ghi\n  ```', steps: ['ArrowLeft'], after: '- a\n  ```\n  abc¦\n  def|\n  ghi\n  ```' },
    { rule: 'Right from the end of a line goes to the start of the next', precedent: 'Notepad++', before: '```\nabc|\nd|ef\n```', steps: ['ArrowRight'], after: '```\nabc\n¦de|f\n```' },
    { rule: 'a plain arrow on a rectangle moves its carets, each alone from then on', precedent: 'Notepad++', before: '```\nab|cd\nefgh\n```', steps: ['Alt-Shift-ArrowDown', 'ArrowLeft', 'End'], after: '```\nabcd|\nefgh¦\n```' },
    { rule: 'Shift with an arrow selects from every caret', precedent: 'Notepad++', before: '```\na|bc\nd|ef\n```', steps: ['Shift-ArrowRight'], after: '```\na«b»c\nd«e»f\n```' },
    { rule: '…and the other way gives the column back, range by range', precedent: 'Notepad++', before: '```\na|bcd\ne|fgh\n```', steps: ['Shift-ArrowRight', 'Shift-ArrowRight', 'Shift-ArrowLeft'], after: '```\na«b»cd\ne«f»gh\n```' },
    { rule: 'Ctrl+Shift+Right selects to the end of the next word from every caret', precedent: 'Notepad++', before: '```\n|ab cd\n|x yz\n```', steps: ['Mod-Shift-ArrowRight'], after: '```\n«ab» cd\n«x» yz\n```' },
    // CodeMirror's own command would join ranges that overlap into one, which no key takes apart.
    { rule: '…past the ends of the lines the ranges stay apart, and Ctrl+Shift+Left brings each back', precedent: 'Notepad++', before: '```\n|ab\n|cd\nef\n```', steps: ['Mod-Shift-ArrowRight', 'Mod-Shift-ArrowRight', 'Mod-Shift-ArrowLeft'], after: '```\n«ab»\n«cd»\nef\n```' },
    { rule: 'Ctrl+Left takes every caret to the start of the word before', precedent: 'Notepad++', before: '```\nab cd|\nx yz|\n```', steps: ['Mod-ArrowLeft'], after: '```\nab ¦cd\nx |yz\n```' },
    { rule: 'Home takes every caret to the first character that is no space', precedent: 'Notepad++', before: '```\n  ab|c\nde|f\n```', steps: ['Home'], after: '```\n  ¦abc\n|def\n```' },
    { rule: 'End takes every caret to the end of its line', precedent: 'Notepad++', before: '```\n  ab|c\nde|f\n```', steps: ['End'], after: '```\n  abc¦\ndef|\n```' },
    { rule: 'Down moves every caret a line', precedent: 'Notepad++', before: '```\na|bc\nd|ef\nghi\n```', steps: ['ArrowDown'], after: '```\nabc\nd¦ef\ng|hi\n```' },
    { rule: '…and from the last line of code to the end of it, never onto the fence', precedent: 'EtherPK', before: '```\na|bc\nd|ef\n```', steps: ['ArrowDown'], after: '```\nabc\nd¦ef|\n```' },
    { rule: 'Up from the first line of code goes to its start', precedent: 'EtherPK', before: '```\na|bc\nd|ef\n```', steps: ['ArrowUp'], after: '```\n¦a|bc\ndef\n```' },
])

rows('going back to one caret', [
    { rule: 'Escape leaves the main caret', precedent: 'Notepad++', before: '```\nab|c\nde¦f\n```', steps: ['Escape'], after: '```\nabc\nde|f\n```' },
    { rule: 'Escape leaves a rectangle for one caret at its caret corner', precedent: 'Notepad++', before: '```\nab|cd\nefgh\n```', steps: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Escape'], after: '```\nabcd\nefg|h\n```' },
    { rule: 'Enter breaks the line at every caret', precedent: 'Notepad++', before: '```\nab¦c\nde|f\n```', steps: ['Enter'], after: '```\nab\n¦c\nde\n|f\n```' },
    { rule: '…each new line at the fence column, with the indentation its line had', precedent: 'EtherPK', before: '- a\n  ```\n    ab¦c\n    de|f\n  ```', steps: ['Enter'], after: '- a\n  ```\n    ab\n    ¦c\n    de\n    |f\n  ```' },
    { rule: 'Shift+Enter does the same', precedent: 'Notepad++', before: '```\nab¦c\nde|f\n```', steps: ['Shift-Enter'], after: '```\nab\n¦c\nde\n|f\n```' },
    { rule: 'Ctrl+Enter goes back to the main caret first, then leaves the block', precedent: 'EtherPK', before: '- a\n  ```\n  ab¦c\n  de|f\n  ```', steps: ['Mod-Enter'], after: '- a\n  ```\n  abc\n  def\n  ```\n- |' },
    { rule: 'Ctrl+Shift+Enter goes back to the main caret, and makes no task of a line of code', precedent: 'EtherPK', before: '```\nab¦c\nde|f\n```', steps: ['Mod-Shift-Enter'], after: '```\nab|c\ndef\n```' },
])

rows('several carets through undo and redo', [
    // CodeMirror maps a range's two ends to opposite sides of a replacement, so a range inside one comes out back to front.
    {
        rule: 'redo after touching ranges were each typed over gives back the carets the step left, which can be typed at',
        precedent: 'Notepad++',
        before: '```\none\n|two\n|three\n|four\n```',
        steps: ['Shift-ArrowUp', 'Enter', history('Mod-z'), history('Mod-y'), { type: 'x' }],
        after: '```\n\nx¦\nx|\nx|four\n```',
    },
])

/**
 * Undo and redo give the selection back as Notepad++ does (`SCI_SETUNDOSELECTIONHISTORY`, which it
 * turns on): undo the selection that stood before the step, redo the one that stood after it,
 * every caret and the rectangle with its places past the ends of lines. Each case says so by what
 * is typed next: after an undo it lands as it would have had the step never been made, and after
 * a redo as it would have had nothing been undone.
 */
describe('undo and redo give the column selection back (Notepad++)', () => {
    const SHORT = '```\nabcd|ef\nab\nabcdef\n```'
    const WIDE = '```\na|bcd\nefgh\n```'
    const COLUMN = '```\nab|c\nde\nfghi\n```'
    const RECT = ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight']
    /** The document and its carets after `steps`, from `before`. */
    const after = (before: string, steps: Step[]) => {
        const editor = carets(before)
        for (const step of steps) run(editor, step)
        return shown(editor)
    }
    const cases: { name: string; before: string; made: Step[]; undone: Step[]; same: Step[] }[] = [
        { name: 'a rectangle past the ends of short lines, typed into', before: SHORT, made: RECT, undone: [{ type: 'y' }, history('Mod-z')], same: [] },
        { name: 'a rectangle with width, typed over', before: WIDE, made: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight'], undone: [{ type: 'x' }, history('Mod-z')], same: [] },
        { name: 'a rectangle with width typed over a key at a time, which undo as one step', before: WIDE, made: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowRight', 'Alt-Shift-ArrowRight'], undone: [{ type: 'x' }, { type: 'y' }, history('Mod-z')], same: [] },
        { name: 'several characters typed at a column, which undo as one step', before: COLUMN, made: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], undone: [{ type: 'a' }, { type: 'b' }, { type: 'c' }, history('Mod-z')], same: [] },
        { name: 'Backspace at a column', before: COLUMN, made: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], undone: ['Backspace', history('Mod-z')], same: [] },
        { name: 'Enter at every caret', before: COLUMN, made: ['Alt-Shift-ArrowDown', 'Alt-Shift-ArrowDown'], undone: ['Enter', history('Mod-z')], same: [] },
        { name: 'carets added with the keyboard and moved apart by a word', before: COLUMN, made: ['Alt-Shift-ArrowDown', 'Mod-ArrowRight'], undone: [{ type: 'w' }, history('Mod-z')], same: [] },
        // The editor types over ranges of its own (no rectangle held), and its history would give back the typed text selected.
        { name: 'ranges selected by the editor itself and typed over', before: '```\na«bc»d\ne«fg»h\n```', made: [], undone: [{ type: 'x' }, history('Mod-z')], same: [] },
    ]
    for (const c of cases) {
        it(`undo after ${c.name} gives back the selection before it`, () => {
            expect(after(c.before, [...c.made, ...c.undone, { type: 'q' }])).toBe(after(c.before, [...c.made, ...c.same, { type: 'q' }]))
        })
        it(`redo after ${c.name} gives back the selection after it`, () => {
            const made = c.undone.slice(0, -1)
            expect(after(c.before, [...c.made, ...c.undone, history('Mod-y'), { type: 'q' }])).toBe(after(c.before, [...c.made, ...made, { type: 'q' }]))
        })
    }

    it('a second undo goes back over the step before, to the rectangle that stood then', () => {
        // The arrow ends the first step, so the comment typed after it is a step of its own.
        const steps: Step[] = [...RECT, { type: 'y' }, 'End', { type: 'z' }, history('Mod-z'), history('Mod-z'), { type: 'q' }]
        expect(after(SHORT, steps)).toBe(after(SHORT, [...RECT, { type: 'q' }]))
    })

    it('redo after two undos gives back each step in turn, with the selection after it', () => {
        const steps: Step[] = [...RECT, { type: 'y' }, 'End', { type: 'z' }, history('Mod-z'), history('Mod-z'), history('Mod-y'), { type: 'q' }]
        expect(after(SHORT, steps)).toBe(after(SHORT, [...RECT, { type: 'y' }, { type: 'q' }]))
    })

    it('an undo that gives back carets some of which the block no longer holds keeps those it holds, as the confinement keeps any', () => {
        // Another member closes the block between the second and third caret's lines after the step.
        const steps: Step[] = [{ type: 'x' }, peer((text) => ({ from: text.indexOf('cx'), insert: '```\n' })), history('Mod-z'), { type: 'q' }]
        expect(after('```\na|\nb¦\nc|\n```', steps)).toBe('```\naq|\nbq¦\n```\nc\n```')
    })

    it('a step whose text another member has taken away is no step: undo goes on to the one before it', () => {
        const editor = carets('```\nab|\ncd|\nef|\n```')
        editor.type('x')
        // The three x's go again, written from outside this editor.
        peer(() => ({ from: 0, insert: '' }))(editor)
        const typed = editor.text()
        editor.dispatch(editor.state.update({ changes: [...typed.matchAll(/x/g)].map((m) => ({ from: m.index, to: m.index + 1 })), annotations: [EXTERNAL.of(true), Transaction.addToHistory.of(false)] }))
        expect(undoDepth(editor.state)).toBe(0)
        expect(historyStep(editor, 'Mod-z')).toBe(false)
    })

    it('several keys typed at a column keep the code of the block once for the step, not once a key', () => {
        const block = Array.from({ length: 200 }, (_, i) => `line ${i} of the water table`).join('\n')
        const editor = carets(`\`\`\`\n${block.replace('line 0', '|line 0').replace('line 1 ', '|line 1 ').replace('line 2 ', '|line 2 ')}\n\`\`\``)
        for (const key of 'abcdefghij') editor.type(key)
        // What the history keeps with its steps beside the text: its own record keeps none of it.
        const done = (editor.state.field(historyField) as unknown as { done: { effects: { value: unknown }[] }[] }).done
        const kept = JSON.stringify(done.flatMap((step) => step.effects.map((effect) => effect.value)))
        expect(done.at(-1)?.effects.length).toBeGreaterThan(0)
        expect(kept.length).toBeLessThan(block.length)
    })

    it('a change another member makes in the block between the step and the undo gives back the carets, without the places past the ends of lines', () => {
        const steps: Step[] = [...RECT, { type: 'y' }, peer((text) => ({ from: text.lastIndexOf('```'), insert: 'peer\n' })), history('Mod-z'), { type: 'q' }]
        // The block's code is not the code the rectangle was counted in, so the editor's own ranges
        // stand: the short line's ends at the line's end, where the editor has a place for them.
        expect(after(SHORT, steps)).toBe('```\nabcdq|\nabq|\nabcdq¦\npeer\n```')
    })
})

rows('where several carets may stand', [
    { rule: 'carets set in two blocks keep those of the block the main caret is in', precedent: 'EtherPK', before: '```\na¦b\n```\n\n```\nc|d\n```', after: '```\na|b\n```\n\n```\ncd\n```' },
    { rule: 'carets set in two bullets go back to the main caret', precedent: 'EtherPK', before: '- a|b\n- c¦d', after: '- ab\n- c|d' },
    { rule: '…and in prose', precedent: 'EtherPK', before: 'pro|se\nmo¦re', after: 'prose\nmo|re' },
    { rule: 'a caret on a fence line is let go', precedent: 'EtherPK', before: '```|\na¦b\n```', after: '```\na|b\n```' },
    { rule: 'a caret left of the fence column is brought to it', precedent: 'EtherPK', before: '- a\n  ```\n  a¦b\n | cd\n  ```', after: '- a\n  ```\n  a¦b\n  |cd\n  ```' },
    // Another member's edit is a transaction here too, and the carets are held after it as after any other.
    {
        rule: 'a fence another member types inside the block ends the block there: the carets past it are let go',
        precedent: 'EtherPK',
        before: 'intro\n```js\none¦\ntwo\nthree|\n```\noutro',
        steps: [peer((text) => ({ from: text.indexOf('two'), insert: '```\n' }))],
        after: 'intro\n```js\none|\n```\ntwo\nthree\n```\noutro',
    },
    {
        rule: '…and with the main caret past the new fence, one caret is left where it was',
        precedent: 'EtherPK',
        before: 'intro\n```js\none|\ntwo\nthree¦\n```\noutro',
        steps: [peer((text) => ({ from: text.indexOf('two'), insert: '```\n' }))],
        after: 'intro\n```js\none\n```\ntwo\nthree|\n```\noutro',
    },
    {
        rule: 'a closing fence another member deletes leaves one caret',
        precedent: 'EtherPK',
        before: '```js\none¦\ntwo|\n```\noutro',
        steps: [peer((text) => ({ from: text.lastIndexOf('```') - 1, to: text.lastIndexOf('```') + 3 }))],
        after: '```js\none|\ntwo\noutro',
    },
    {
        rule: 'a line of code another member adds inside the block leaves the carets where they are',
        precedent: 'EtherPK',
        before: '```js\none¦\ntwo|\n```',
        steps: [peer((text) => ({ from: text.indexOf('two'), insert: 'peer\n' }))],
        after: '```js\none¦\npeer\ntwo|\n```',
    },
    { rule: 'a code sample that holds a fenced block of its own is one block', precedent: 'EtherPK', before: '````\na|b\n```\nc|d\n```\n````', after: '````\na¦b\n```\nc|d\n```\n````' },
    { rule: 'carets set in a fence pair inside the frontmatter go back to the main caret', precedent: 'EtherPK', before: '---\na: >\n  ```\n  x¦y\n  z|z\n  ```\n---\n- b', after: '---\na: >\n  ```\n  x|y\n  zz\n  ```\n---\n- b' },
])

describe('the chords of the column keys', () => {
    const named = (mac: boolean) => COLUMN_KEYS.map((key) => (mac ? (key.mac ?? key.key) : key.key))

    // A `mac` name takes the place of `key` on a Mac, so a key with both would lose the first there.
    it('keep Home and End on a Mac, beside Cmd with an arrow', () => {
        for (const chord of ['Home', 'End', 'Shift-Home', 'Shift-End', 'Cmd-ArrowLeft', 'Cmd-ArrowRight', 'Shift-Cmd-ArrowLeft', 'Shift-Cmd-ArrowRight']) expect(named(true), chord).toContain(chord)
    })

    it('give every key a name off a Mac but the ones that are a Mac\'s alone', () => {
        for (const key of COLUMN_KEYS) expect(key.key !== undefined || key.mac !== undefined).toBe(true)
        expect(named(false).filter((name) => name === undefined)).toHaveLength(4)
    })
})

describe('a chord the column rules have no answer for', () => {
    const run = () => true
    const bindings: KeyBinding[] = [{ key: 'Alt-l', mac: 'Ctrl-l', run }, { key: 'Mod-i', run }, { key: 'Mod-c', run }, { key: 'Alt-Shift-ArrowDown', run }, { key: 'Mod-Enter', run }]
    const press = (key: string, code: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>) => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods })

    it('goes back to one caret first when a keymap binds it: select line, a syntax unit', () => {
        expect(chordLeavesColumn(press('l', 'KeyL', { altKey: true }), bindings, false)).toBe(true)
        expect(chordLeavesColumn(press('i', 'KeyI', { ctrlKey: true }), bindings, false)).toBe(true)
        // On a Mac, Option with a letter types another character: the key is read from its place on the keyboard.
        expect(chordLeavesColumn(press('¬', 'KeyL', { ctrlKey: true }), bindings, true)).toBe(true)
    })

    it('leaves the carets for a column key, a copy, a chord nothing binds, a plain key and a modifier alone', () => {
        expect(chordLeavesColumn(press('ArrowDown', 'ArrowDown', { altKey: true, shiftKey: true }), bindings, false)).toBe(false)
        expect(chordLeavesColumn(press('c', 'KeyC', { ctrlKey: true }), bindings, false)).toBe(false)
        expect(chordLeavesColumn(press('s', 'KeyS', { ctrlKey: true }), bindings, false)).toBe(false)
        expect(chordLeavesColumn(press('l', 'KeyL', {}), bindings, false)).toBe(false)
        expect(chordLeavesColumn(press('Alt', 'AltLeft', { altKey: true }), bindings, false)).toBe(false)
    })
})

describe('text typed into a rectangle', () => {
    it('is placed by the column rules ahead of every other input handler', () => {
        const editor = carets('```\nab|c\nde|f\n```')
        expect(editor.state.facet(EditorView.inputHandler)[0]).toBe(columnInput)
    })
})
