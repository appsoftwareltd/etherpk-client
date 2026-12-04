import { type ColumnSel, type ColumnState, type Pos, type Rng } from '../../code-columns'

/**
 * A column selection written into its text, for the rows of `code-columns.test.ts`:
 *
 * - `|` is a caret alone.
 * - `^` and `¦` are the anchor and the caret of a range, in either order.
 * - `·` before a mark is one column of virtual space, past the end of the line.
 * - `!` after a caret marks the main range; without one it is the last.
 */
export function parseColumns(marked: string, type: ColumnSel['type'] = 'stream'): ColumnState {
    let text = ''
    let dots = 0
    let open: { mark: string; at: Pos } | null = null
    let main = -1
    const ranges: Rng[] = []
    for (const char of marked) {
        if (char === '·') dots++
        else if (char === '!') main = ranges.length - 1
        else if (char === '|') ranges.push({ anchor: { pos: text.length, vs: dots }, caret: { pos: text.length, vs: dots } })
        else if (char === '^' || char === '¦') {
            const here = { pos: text.length, vs: dots }
            if (!open) open = { mark: char, at: here }
            else {
                ranges.push(open.mark === '^' ? { anchor: open.at, caret: here } : { anchor: here, caret: open.at })
                open = null
            }
        } else text += char
        if (char !== '·') dots = 0
    }
    return { text, sel: { type, ranges, main: main < 0 ? ranges.length - 1 : main, rect: null, lastX: 0 } }
}

/** `state` in the same notation, with its type in front when it is a rectangle: `thin: a|b`. */
export function showColumns(state: ColumnState): string {
    const { text, sel } = state
    const marks: { at: Pos; mark: string; index: number }[] = []
    sel.ranges.forEach((range, i) => {
        const bang = i === sel.main && sel.ranges.length > 1 ? '!' : ''
        if (range.anchor.pos === range.caret.pos && range.anchor.vs === range.caret.vs) marks.push({ at: range.caret, mark: `|${bang}`, index: i })
        else marks.push({ at: range.anchor, mark: '^', index: i }, { at: range.caret, mark: `¦${bang}`, index: i })
    })
    let out = text
    // Last in the text first; at one place, the mark further into virtual space first, then the later range's.
    for (const { at, mark } of marks.sort((a, b) => b.at.pos - a.at.pos || b.at.vs - a.at.vs || b.index - a.index)) {
        const lower = marks.filter((other) => other.at.pos === at.pos && other.at.vs < at.vs).reduce((most, other) => Math.max(most, other.at.vs), 0)
        out = out.slice(0, at.pos) + '·'.repeat(at.vs - lower) + mark + out.slice(at.pos)
    }
    return sel.type === 'stream' ? out : `${sel.type}: ${out}`
}
