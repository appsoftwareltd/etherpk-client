/**
 * Where `append_document` writes on a page: at its end, or above a [[Mind Map]]'s [[Mind Map Block]]
 * (ADR 0238). The map writes its records into the block at the end of the page, and its own new
 * line above it (`firstBullet`). Text appended after the block would leave the block in the middle
 * of the outline, so an append goes where the map itself would write a line.
 *
 * Pure: the page's text in, one change out, in offsets of the text as it was.
 */

import { findMapBlocks } from '#lib/document/mind-map/map-block.js'
import { firstBullet } from '#lib/document/mind-map/map-records.js'
import type { TextChange } from '#lib/document/types.js'

/**
 * The change that appends `text` to a page whose body is `current`.
 *
 * A page with no Mind Map Block takes the text at its end, on a line of its own, and ends with a
 * line break. A page with one takes it above the page's first block, past the blank line the block
 * keeps above it, so the block and everything under it stay as written. The text's own last line
 * breaks are left out there: the block has one blank line above it, whatever the text ends with.
 */
export function appendChange(current: string, text: string): TextChange {
    const lines = current.split('\n')
    if (findMapBlocks(lines).length === 0) {
        const separator = current === '' || current.endsWith('\n') ? '' : '\n'
        return { from: current.length, to: current.length, insert: `${separator}${text}${text.endsWith('\n') ? '' : '\n'}` }
    }
    // The map's own writer of a line above the block: one place knows about the blank line.
    return firstBullet(lines, text.replace(/\n+$/, '')).change
}

/**
 * Whether every Mind Map Block of `current` is still one after `change`, which is written above
 * the first of them: found on the same lines, further down by the lines the change added. Text
 * that opens a fenced block with more backticks than the Mind Map Block's, and never closes it,
 * takes the block in as its own text, and the map would then draw none of what the block holds.
 */
export function keepsMapBlocks(current: string, change: TextChange): boolean {
    const lines = current.split('\n')
    const blocks = findMapBlocks(lines)
    if (blocks.length === 0) return true
    const after = (current.slice(0, change.from) + change.insert + current.slice(change.to)).split('\n')
    const shift = after.length - lines.length
    const found = new Set(findMapBlocks(after).map((block) => `${block.start}:${block.end}`))
    return blocks.every((block) => found.has(`${block.start + shift}:${block.end + shift}`))
}
