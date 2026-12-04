/**
 * Where a [[Fenced Code Block]]'s line numbers stand, as CSS lengths (Editor Content Rules → Fenced
 * Code Blocks → Line numbers). From the panel's left edge a row of code reads:
 *
 *     panel padding | the numbers, right-aligned | NUMBER_GAP | NUMBER_CLIP_GAP | the code column
 *
 * The numbers are drawn by each code line's `::before` (code-highlight.ts), a box from the panel's
 * edge to the end of `NUMBER_GAP`. A line of code starts the column's width further right than it
 * would with no numbers: the content clamp adds it to the line's padding (content-clamp.ts). The
 * fence lines show no number and keep their place at the panel's padding, in line with the numbers'
 * left edge. A block scrolled sideways (code-scroll.ts) cuts its code off at the box's right edge, so
 * no code slides under a number.
 *
 * Every length is in the code font's `ch` and `em`: each is used on a code row or inside one.
 */

import { type CodeBlockLines, codeNumberDigits } from '../../code-lines'

/** Between the numbers and the edge that cuts off code scrolled sideways. */
const NUMBER_GAP = '0.5em'
/** Between that edge and the code column, so the first character of unscrolled code is not cut. */
const NUMBER_CLIP_GAP = '0.4em'

export interface NumberColumn {
    /** How far the column moves the block's text to the right: the digits and both gaps. */
    shift: string
    /** The width of the box the numbers are drawn in, from the panel's left edge. */
    box: string
}

/** The number column of `block`, whose text is `panelPad` in from the panel's left edge. */
export function codeNumberColumn(block: CodeBlockLines, panelPad: string): NumberColumn {
    const digits = codeNumberDigits(block)
    return {
        shift: `calc(${digits}ch + ${NUMBER_GAP} + ${NUMBER_CLIP_GAP})`,
        box: `calc(${panelPad} + ${digits}ch + ${NUMBER_GAP})`,
    }
}

/** The gap the numbers keep from the edge of their box, for the rule that draws them. */
export const NUMBER_BOX_PAD_RIGHT = NUMBER_GAP

/**
 * How far (px) from a code row's left edge its code is cut off when the block is scrolled sideways:
 * the right edge of the number box on a line of code, and the panel's left edge on a fence line.
 */
export function codeClipInset(lineEl: HTMLElement): number {
    const panel = parseFloat(getComputedStyle(lineEl, '::after').left) || 0
    if (!lineEl.hasAttribute('data-code-line')) return panel
    return panel + (parseFloat(getComputedStyle(lineEl, '::before').width) || 0)
}
