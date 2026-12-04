/**
 * The code of a [[Fenced Code Block]], read a line at a time: which lines are code, and the number
 * each is shown with (Editor Content Rules → Fenced Code Blocks → Line numbers), and the code as it is
 * copied (→ Copying code).
 *
 * A block here is the one the editor draws as a panel: the outermost. A code sample that holds a
 * fenced block of its own is one block, and the inner pair's fences are lines of its code.
 */

import { codeLineText } from './fenced-code'

/** The lines of a block, by 0-based line index: `start` is its opening fence and `end` its closing one. */
export interface CodeBlockLines {
    start: number
    end: number
}

/** The narrowest the number column is, in digits, so a short block's numbers are not a sliver. */
export const MIN_NUMBER_DIGITS = 2

/** How many lines of code a block holds: the lines between its fences, blank ones included. */
export function codeLineCount(block: CodeBlockLines): number {
    return Math.max(0, block.end - block.start - 1)
}

/**
 * The number shown beside 0-based line `line` of `block`, or null when the line is not code: a
 * fence line, or a line outside the block. The first line of code is 1, and a blank line counts.
 */
export function codeLineNumber(block: CodeBlockLines, line: number): number | null {
    return line > block.start && line < block.end ? line - block.start : null
}

/**
 * How many digits wide a block's number column is: as wide as its largest number, and never under
 * {@link MIN_NUMBER_DIGITS}. A block with no code yet has the column too, so its fences do not move
 * when the first line is typed.
 */
export function codeNumberDigits(block: CodeBlockLines): number {
    return Math.max(MIN_NUMBER_DIGITS, String(codeLineCount(block)).length)
}

/**
 * A line of a block as it is copied: the indentation up to the fence's column is the block's place
 * in the outline and goes, and the code's own indentation stays (`codeLineText`).
 */
export function codeOfLine(line: string, fenceColumn: number): string {
    return codeLineText(line, fenceColumn)
}

/**
 * The code of a block as one text, for the clipboard: every line between the fences as
 * {@link codeOfLine} gives it, with no fence line and no line break after the last. Code under a
 * bullet therefore pastes flush left, as it would from a file.
 */
export function codeOfBlock(lines: readonly string[], block: CodeBlockLines & { fenceColumn: number }): string {
    const code: string[] = []
    for (let line = block.start + 1; line < block.end; line++) code.push(codeOfLine(lines[line] ?? '', block.fenceColumn))
    return code.join('\n')
}
