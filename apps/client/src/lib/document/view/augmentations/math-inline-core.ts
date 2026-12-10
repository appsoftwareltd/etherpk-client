/**
 * Inline Math delimiter scan (CONTEXT.md → Inline Math; ADR 0022). Line-local and pure, and the
 * one reading of `$…$` in EtherPK: the editor, the read-only lines, task tags, link buttons, spell
 * check and the publisher (`publish/markdown/math-rule.ts`) all call it.
 *
 * Pandoc's rule, so that a line with two prices on it stays text:
 * - A `$` opens maths when the character after it is not a space.
 * - The maths ends at the next `$` on the line, which closes it only when the character before it
 *   is not a space and the character after it is not a digit. Otherwise the opening `$` is text,
 *   and the scan goes on from that next `$`, which may open maths of its own.
 * - A `$` touching another `$` is text, so `$$x$$` reads as text: display maths is a `math` fence.
 * - An escaped `\$`, and a `$` inside an inline code span, is text and neither opens nor closes.
 * The host additionally excludes lines inside fenced blocks (fence content is never inline math).
 */

export interface InlineMathSpan {
    /** Column of the opening `$`. */
    from: number
    /** Column just past the closing `$`. */
    to: number
    /** The TeX between the delimiters (untrimmed). */
    tex: string
}

/** Whether the character at `index` is escaped (odd number of preceding backslashes). */
function isEscaped(line: string, index: number): boolean {
    let backslashes = 0
    for (let i = index - 1; i >= 0 && line[i] === '\\'; i--) backslashes++
    return backslashes % 2 === 1
}

/** Ranges covered by inline code spans (`…`) on the line — `$` inside them is literal. */
function codeSpanRanges(line: string): Array<[number, number]> {
    const ranges: Array<[number, number]> = []
    let open = -1
    for (let i = 0; i < line.length; i++) {
        if (line[i] !== '`' || isEscaped(line, i)) continue
        if (open < 0) {
            open = i
        } else {
            ranges.push([open, i + 1])
            open = -1
        }
    }
    return ranges
}

/** Whether `c` is a space or a tab, or past the end of the line. */
function isBlank(c: string | undefined): boolean {
    return c === undefined || /\s/.test(c)
}

/** The line's dollar signs that can open or close maths: not escaped, not in inline code. */
function delimiterDollars(line: string): number[] {
    const inCode = codeSpanRanges(line)
    const dollars: number[] = []
    for (let i = line.indexOf('$'); i !== -1; i = line.indexOf('$', i + 1)) {
        if (!isEscaped(line, i) && !inCode.some(([a, b]) => i >= a && i < b)) dollars.push(i)
    }
    return dollars
}

export function scanInlineMath(line: string): InlineMathSpan[] {
    const dollars = delimiterDollars(line)
    const isDollar = new Set(dollars)
    /** A `$` with another `$` beside it: part of `$$`, which is text. */
    const touchesDollar = (i: number) => isDollar.has(i - 1) || isDollar.has(i + 1)
    const opens = (i: number) => !touchesDollar(i) && !isBlank(line[i + 1])
    const closes = (i: number) => !touchesDollar(i) && !isBlank(line[i - 1]) && !/[0-9]/.test(line[i + 1] ?? '')
    const spans: InlineMathSpan[] = []
    // Each opener's maths ends at the next delimiter, if that one can close it; otherwise the
    // opener is text, and the next delimiter may open maths of its own.
    for (let n = 0; n < dollars.length - 1; n++) {
        const [from, close] = [dollars[n], dollars[n + 1]]
        if (!opens(from) || !closes(close)) continue
        spans.push({ from, to: close + 1, tex: line.slice(from + 1, close) })
        n++ // the closing `$` is used
    }
    return spans
}
