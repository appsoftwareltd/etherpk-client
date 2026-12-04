import { describe, expect, it } from 'vitest'

import { COLUMN_KEYS, pressColumnKey, streamOf, typeText, type ColumnState } from './code-columns'
import { parseColumns, showColumns } from './view/testing/column-notation'

/**
 * The column selection of a Fenced Code Block, key by key (Editor Content Rules → Fenced Code
 * Blocks → Several carets). Each row names the function of Scintilla or Notepad++ its rule was read
 * from (Notepad++ 8.9.9: `E` is Scintilla's `Editor.cxx`, `SEV` Notepad++'s `ScintillaEditView.cpp`),
 * or says EtherPK where the editor departs from them. The notation is `view/testing/column-notation.ts`.
 *
 * These rows press the rules alone, over the code of one block as plain text. The same keys through
 * the editor's keymap and filters are `view/code-carets.test.ts`.
 */

const OPTIONS = { tabSize: 4, indentUnit: 4 }

interface Row {
    rule: string
    from: string
    before: string
    keys: string[]
    after: string
}

/** A key by name, or `type:` and the text typed. */
function press(state: ColumnState, key: string): ColumnState {
    return key.startsWith('type:') ? typeText(state, key.slice(5), OPTIONS) : pressColumnKey(state, key, OPTIONS)
}

function run(row: Row): string {
    const parsed = parseColumns(row.before)
    const ranges = parsed.sel.ranges
    // A start with virtual space is taken as written; any other is what the editor would hand over.
    const plain = ranges.every((range) => range.anchor.vs === 0 && range.caret.vs === 0)
    let state = plain ? { text: parsed.text, sel: streamOf(parsed.text, ranges.map((range) => ({ anchor: range.anchor.pos, head: range.caret.pos })), parsed.sel.main, OPTIONS.tabSize) } : parsed
    for (const key of row.keys) state = press(state, key)
    return showColumns(state)
}

const ROWS: Row[] = [
    // ── Making and moving a rectangle ──
    { rule: 'Alt+Shift+Down adds a row at the caret column', from: 'E CursorUpOrDown, LINEDOWNRECTEXTEND', before: 'ab|cd\nefgh\nijkl', keys: ['rectDown', 'rectDown'], after: 'rectangle: ab|cd\nef|gh\nij|!kl' },
    { rule: 'Alt+Shift+Up takes the last row away again', from: 'E CursorUpOrDown', before: 'ab|cd\nefgh\nijkl', keys: ['rectDown', 'rectDown', 'rectUp'], after: 'rectangle: ab|cd\nef|!gh\nijkl' },
    { rule: 'a rectangle made upwards has its main caret on the top row', from: 'E SetRectangularRange', before: 'abcd\nefgh\nij|kl', keys: ['rectUp'], after: 'rectangle: abcd\nef|!gh\nij|kl' },
    { rule: 'a row shorter than the column takes its caret at its end, and a longer one after it is back on the column', from: 'E CursorUpOrDown: lastXChosen kept', before: 'abc|d\nx\nefgh', keys: ['rectDown', 'rectDown'], after: 'rectangle: abc|d\nx··|\nefg|!h' },
    { rule: 'the caret corner on a short row brings every row in to that row\'s end', from: 'E PositionUpOrDown: no virtual space from the keyboard', before: 'abc|d\nx\nefgh', keys: ['rectDown'], after: 'rectangle: a¦bc^d\nx¦!··^\nefgh' },
    { rule: 'Alt+Shift+Up on the first line does nothing', from: 'EtherPK: the block\'s first line is no start of a file', before: 'ab|cd\nefgh', keys: ['rectDown', 'rectUp', 'rectUp'], after: 'rectangle: ab|cd\nefgh' },
    { rule: 'Alt+Shift+Down on the last line does nothing', from: 'EtherPK: the block\'s last line is no end of a file', before: 'ab|cd\nefgh', keys: ['rectDown', 'rectDown'], after: 'rectangle: ab|cd\nef|!gh' },
    { rule: 'Alt+Shift+Right widens every row', from: 'E HorizontalMove, CHARRIGHTRECTEXTEND', before: 'a|bcd\nefgh', keys: ['rectDown', 'rectRight', 'rectRight'], after: 'rectangle: a^bc¦d\ne^fg¦!h' },
    { rule: 'Alt+Shift+Left narrows it, and past the anchor selects the other way', from: 'E HorizontalMove, CHARLEFTRECTEXTEND', before: 'ab|cd\nefgh', keys: ['rectDown', 'rectRight', 'rectLeft', 'rectLeft'], after: 'rectangle: a¦b^cd\ne¦!f^gh' },
    { rule: 'Alt+Shift+Right at the end of the corner\'s line goes on into virtual space, on every row', from: 'E CHARRIGHTRECTEXTEND: SetVirtualSpace(+1)', before: 'ab|\nabcdef', keys: ['rectRight', 'rectRight', 'rectDown'], after: 'rectangle: ab^··¦\nab^cd¦!ef' },
    { rule: 'Alt+Shift+Left comes back out of virtual space a column at a time', from: 'E CHARLEFTRECTEXTEND: SetVirtualSpace(-1)', before: 'ab|\nabcdef', keys: ['rectRight', 'rectRight', 'rectLeft'], after: 'rectangle: ab^·¦' + '\nabcdef' },
    { rule: 'Alt+Shift+Left from the start of a line takes the corner to the end of the line before, so the rectangle gains that row', from: 'E CHARLEFTRECTEXTEND: Position() - 1', before: 'abcd\n|efgh', keys: ['rectLeft'], after: 'rectangle: ^abcd¦!\n^efgh¦' },
    { rule: 'Alt+Shift+End takes every row to the end of the corner\'s line', from: 'E LINEENDRECTEXTEND', before: 'a|bc\nabcdef', keys: ['rectDown', 'rectUp', 'rectEnd', 'rectDown'], after: 'rectangle: a^bc¦\na^bc¦!def' },
    { rule: 'Alt+Shift+Home takes the corner to the first character that is no space, then to the start', from: 'E VCHOMERECTEXTEND', before: '  ab|cd', keys: ['rectHome'], after: 'rectangle:   ¦ab^cd' },

    { rule: 'an empty first line is a line like any other', from: 'EtherPK: found by the editor property', before: '|\nab\ncd', keys: ['rectDown', 'rectDown', 'type:x'], after: 'thin: x|\nx|ab\nx|!cd' },

    // ── A plain key on a rectangle: Notepad++ makes it a stream selection first ──
    { rule: 'Left moves every caret one character, each alone', from: 'SEV WM_KEYDOWN VK_LEFT, E CHARLEFT', before: 'ab|cd\nefgh', keys: ['rectDown', 'left'], after: 'a|bcd\ne|!fgh' },
    { rule: 'Left with a width takes each range to its start', from: 'E HorizontalMove: Range(r).Start()', before: 'a|bcd\nefgh', keys: ['rectDown', 'rectRight', 'left'], after: 'a|bcd\ne|!fgh' },
    { rule: 'Right with a width takes each range to its end', from: 'E HorizontalMove: Range(r).End()', before: 'a|bcd\nefgh', keys: ['rectDown', 'rectRight', 'right'], after: 'ab|cd\nef|!gh' },
    { rule: 'Left from the start of a line goes to the end of the line before', from: 'E CHARLEFT: Position() - 1', before: 'ab\n|cd\n|ef', keys: ['left'], after: 'ab|\ncd|!\nef' },
    { rule: 'Right from the end of a line goes to the start of the next, and stays at the end of the text', from: 'E MovePositionSoVisible', before: 'ab|\ncd|', keys: ['right'], after: 'ab\n|cd|!' },
    { rule: 'Left steps out of virtual space before it moves in the text', from: 'E CHARLEFT: VirtualSpace() - 1', before: 'ab··|\nabcd|', keys: ['left'], after: 'ab·|\nabc|!d' },
    { rule: 'Shift+Right extends every range from its own anchor', from: 'E CHARRIGHTEXTEND', before: 'a|bcd\ne|fgh', keys: ['rightExtend', 'rightExtend'], after: 'a^bc¦d\ne^fg¦!h' },
    { rule: 'Shift+Left after it gives the columns back, range by range', from: 'E CHARLEFTEXTEND', before: 'a|bcd\ne|fgh', keys: ['rightExtend', 'rightExtend', 'leftExtend'], after: 'a^b¦cd\ne^f¦!gh' },
    { rule: 'a range extended over the one below pushes that one\'s start along, and the two stay apart', from: 'E CHARRIGHTEXTEND: TrimOtherSelections', before: 'a|b\n|cd', keys: ['rightExtend', 'rightExtend', 'rightExtend'], after: 'a^b\nc¦^d¦!' },
    { rule: 'Shift+Left after that narrows both, and the second is a caret again at the start it was pushed to', from: 'E SelectionRange::Trim', before: 'a|b\n|cd', keys: ['rightExtend', 'rightExtend', 'rightExtend', 'leftExtend'], after: 'a^b\n¦c|!d' },
    { rule: 'Ctrl+Right takes each caret to the start of the next word', from: 'E WORDRIGHT, Document::NextWordStart', before: '|ab cd\n|x.y z', keys: ['wordRight'], after: 'ab |cd\nx|!.y z' },
    { rule: 'Ctrl+Left takes each caret to the start of the word before', from: 'E WORDLEFT', before: 'ab cd|\nx.y z|', keys: ['wordLeft'], after: 'ab |cd\nx.y |!z' },
    { rule: 'Ctrl+Shift+Right extends to the end of the next word, not the start of the one after', from: 'Notepad++ scintKeyDefs: WORDRIGHTENDEXTEND', before: '|ab cd\n|x.y z', keys: ['wordRightExtend'], after: '^ab¦ cd\n^x¦!.y z' },
    { rule: 'Home goes to the first character that is no space, and from there to the start', from: 'E VCHOMEWRAP', before: '  ab|c\n  |de', keys: ['home'], after: '  |abc\n|!  de' },
    { rule: 'End goes to the end of each line', from: 'E LINEENDWRAP', before: 'a|bc\nd|e', keys: ['end'], after: 'abc|\nde|!' },
    { rule: 'Down moves every caret a line, the main one at the remembered column and the others at their own', from: 'E CursorUpOrDown: lastX for Main() only', before: 'abc|\nx|!\nabcdef\nabcdef', keys: ['down'], after: 'abc\nx|\na|!bcdef\nabcdef' },
    { rule: 'Up on the first line takes that caret to the start of the text', from: 'E PositionUpOrDown', before: 'ab|cd\nef|gh', keys: ['up'], after: '|ab|!cd\nefgh' },
    { rule: 'Shift+Down extends each range a line from its own anchor', from: 'E LINEDOWNEXTEND', before: 'a|b\nc|d\nef', keys: ['downExtend'], after: 'a^b\nc¦^d\ne¦!f' },

    // ── Typing ──
    { rule: 'a character goes in on every row, and the carets stay a column', from: 'E InsertCharacter, ThinRectangularRange', before: 'ab|cd\nefgh', keys: ['rectDown', 'type:x'], after: 'thin: abx|cd\nefx|!gh' },
    { rule: 'typing replaces the width of every row', from: 'E InsertCharacter: ClearSelection per range', before: 'a|bcd\nefgh', keys: ['rectDown', 'rectRight', 'rectRight', 'type:x'], after: 'thin: ax|d\nex|!h' },
    { rule: 'a caret in virtual space fills the gap with spaces before the character', from: 'E RealizeVirtualSpace', before: 'abcd|ef\nab', keys: ['rectDown', 'rectRight', 'rectRight', 'type:x'], after: 'thin: abcdx|ef\nab  x|!' },
    { rule: 'a row selected only in virtual space is replaced from its lesser column', from: 'E ClearSelection: all-virtual range', before: 'ab|\nabcdef', keys: ['rectRight', 'rectRight', 'rectDown', 'type:x'], after: 'thin: abx|\nabx|!ef' },
    { rule: 'after typing, every caret lines up under the one on the anchor\'s row', from: 'E ThinRectangularRange: range 0', before: 'abc|d\nx\nefgh', keys: ['rectDown', 'rectDown', 'type:y'], after: 'thin: abcy|d\nx  y|\nefgy|!h' },
    { rule: 'typing at stream carets leaves each where its own text ends', from: 'E InsertCharacter: no re-thin', before: 'a|b\ncde|', keys: ['type:x'], after: 'ax|b\ncdex|!' },

    // ── Enter, Tab ──
    { rule: 'Enter breaks the line at every caret', from: 'SEV VK_RETURN, E NewLine', before: 'ab|cd\nef|gh', keys: ['enter'], after: 'ab\n|cd\nef\n|!gh' },
    { rule: 'each new line keeps the indentation its line has left of the caret', from: 'EtherPK: Enter in code', before: '  ab|cd\n    ef|gh', keys: ['enter'], after: '  ab\n  |cd\n    ef\n    |!gh' },
    { rule: 'Tab at a caret right of the indentation inserts spaces to the next stop', from: 'E Indent: numSpaces', before: 'ab|c\nabcde|f', keys: ['tab'], after: 'ab  |c\nabcde   |!f' },
    { rule: 'Tab at a caret in the indentation takes the indentation to the next stop', from: 'E Indent: SetLineIndentation', before: ' |ab\n|cd', keys: ['tab'], after: '    |ab\n    |!cd' },
    { rule: 'Shift+Tab in the indentation takes a step of it away', from: 'E Indent(false): SetLineIndentation', before: '    |ab\n      |cd', keys: ['backtab'], after: '|ab\n  |!cd' },
    { rule: 'Shift+Tab right of the indentation only moves the caret back to the stop before it', from: 'E Indent(false): newColumn', before: 'abcdef|g\nab|c', keys: ['backtab'], after: 'abcd|efg\n|!abc' },
    { rule: 'Tab in a rectangle leaves a thin column again', from: 'E Indent, ThinRectangularRange', before: 'ab|c\nabcd', keys: ['rectDown', 'tab'], after: 'thin: ab  |c\nab  |!cd' },

    // ── Backspace, Delete ──
    { rule: 'Backspace takes the character before every caret', from: 'SEV VK_BACK, E DelCharBack', before: 'ab|cd\nefgh', keys: ['rectDown', 'backspace'], after: 'a|cd\ne|!gh' },
    { rule: 'Backspace with a width takes the selected text alone', from: 'E DelCharBack: ClearSelection', before: 'a|bcd\nefgh', keys: ['rectDown', 'rectRight', 'backspace'], after: 'a|cd\ne|!gh' },
    { rule: 'Backspace at the start of a line joins it to the line before', from: 'SEV VK_BACK: a stream selection, so line starts are deleted', before: 'ab\n|cd\n|ef', keys: ['backspace'], after: 'ab|cd|!ef' },
    { rule: 'Backspace at the start of the text does nothing there', from: 'E DelCharBack', before: '|ab\n|cd', keys: ['backspace'], after: '|ab|!cd' },
    { rule: 'Backspace in virtual space only steps the caret back', from: 'E DelCharBack: VirtualSpace() - 1', before: 'ab··|\nabcd|', keys: ['backspace'], after: 'ab·|\nabc|!' },
    { rule: 'Delete takes the character after every caret and keeps the column', from: 'E Clear', before: 'ab|cd\nefgh', keys: ['rectDown', 'delete'], after: 'thin: ab|d\nef|!h' },
    { rule: 'Delete with a width takes the selected text', from: 'E Clear: ClearSelection', before: 'a|bcd\nefgh', keys: ['rectDown', 'rectRight', 'delete'], after: 'thin: a|cd\ne|!gh' },
    { rule: 'Delete in a column does nothing at a caret on the end of its line', from: 'SEV VK_DELETE: !isColumnSelection', before: 'ab|\nabcd', keys: ['rectDown', 'delete'], after: 'thin: ab|\nab|!d' },
    { rule: 'Delete at stream carets joins the next line to a caret at the end of its line', from: 'SEV VK_DELETE: line ends deleted', before: 'ab|\ncd|\nef', keys: ['delete'], after: 'ab|cd|!ef' },
    { rule: 'Delete at one caret past the end of its line fills the gap and joins the next line to it', from: 'E Clear: sel.Count() == 1', before: 'ab··|\ncd', keys: ['delete'], after: 'ab  |cd' },
    { rule: 'Ctrl+Backspace takes the word before every caret', from: 'E DELWORDLEFT', before: 'ab cd|\nx yz|', keys: ['wordBackspace'], after: 'ab |\nx |!' },
    { rule: 'Ctrl+Delete takes up to the next word after every caret', from: 'E DELWORDRIGHT', before: '|ab cd\n|x yz', keys: ['wordDelete'], after: '|cd\n|!yz' },

    // ── Escape ──
    { rule: 'Escape leaves a rectangle for one caret at its caret corner', from: 'SEV VK_ESCAPE', before: 'ab|cd\nefgh', keys: ['rectDown', 'rectRight', 'escape'], after: 'abcd\nefg|h' },
    { rule: 'Escape leaves stream ranges for the main one, selection and all', from: 'E CancelModes: DropAdditionalRanges', before: 'a^b¦!cd\ne^f¦gh', keys: ['escape'], after: 'a^b¦cd\nefgh' },
]

describe('the column selection, key by key', () => {
    for (const row of ROWS) {
        it(`${row.rule} (${row.from})`, () => {
            expect(run(row)).toBe(row.after)
        })
    }

    it('names a rule for every key', () => {
        const pressed = new Set(ROWS.flatMap((row) => row.keys))
        const quiet = ['upExtend', 'homeExtend', 'endExtend', 'wordLeftExtend', 'lineBackspace', 'lineDelete']
        expect(COLUMN_KEYS.filter((key) => !pressed.has(key) && !quiet.includes(key))).toEqual([])
    })
})
