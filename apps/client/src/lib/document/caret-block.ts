/**
 * The [[Block]] at the caret, as `/Create a Task` and `/Create a Flashcard` read it and rewrite it
 * (ADR 0229): its words become the new Task's title or the Flashcard's Question, the Blocks nested
 * under it its description or Answer, and on Create the Block and what is nested under it are
 * replaced by the item, at the same indentation.
 *
 * The dialog between the reading and the writing can stay open for minutes, while another tab, device
 * or agent edits the page. So the Block is found again by its lines as they were read
 * (`replaceCaretBlock`): on its own line, or once anywhere else in the page when lines above it came
 * or went. Edited, deleted, or there twice, it is not rewritten, and the caller writes the item to
 * today's journal instead, so nothing typed in the dialog or in the page is lost.
 *
 * Pure: the text in, a change out.
 */
import { fencedBlocks } from './fenced-code'
import { bulletContent, branchRange, isBulletLine, isHeadingLine, lineIndent, opaqueLineFlags, ownerBulletIndex, taskDone, indentBlock } from './outliner'
import { frontmatterLineOffset } from './reveal'

/** What the Block at the caret is: what each command offers on it depends on this. */
export type CaretBlockKind = 'empty' | 'words' | 'task' | 'heading' | 'fence'

export interface CaretBlock {
    /** The Block's first line, counted from the body (0-based), as the index counts lines. */
    line: number
    /** The spaces before the Block's marker, which the item written in its place keeps. */
    indent: string
    kind: CaretBlockKind
    /** The Block's own words: its first line without the marker, then its Continuation Lines. */
    words: string
    /** The Blocks nested under it, as markdown at the left margin, or empty. */
    nested: string
    /** The Block and everything nested under it, as the page held them when read: how it is found again. */
    branch: readonly string[]
}

/** The Block holding `bodyLine` of `text`, or null past the end of the page. */
export function caretBlock(text: string, bodyLine: number): CaretBlock | null {
    const lines = text.split('\n')
    const body = frontmatterLineOffset(text)
    const at = body + bodyLine
    if (bodyLine < 0 || at >= lines.length) return null
    const blocks = fencedBlocks(lines)
    const opaque = opaqueLineFlags(lines, blocks)
    const owner = opaque[at] || isHeadingLine(lines[at]) ? null : ownerBulletIndex(lines, at, blocks)
    return owner === null ? lineBlock(lines[at], bodyLine, opaque[at]) : bulletBlock(lines, owner, body, opaque, blocks)
}

/** A line that is no bullet's: a line of fenced code, a heading, or a paragraph of one line with nothing nested under it. */
function lineBlock(line: string, bodyLine: number, inFence: boolean): CaretBlock {
    const indent = ' '.repeat(lineIndent(line))
    const words = line.trim()
    const kind: CaretBlockKind = inFence ? 'fence' : isHeadingLine(line) ? 'heading' : words === '' ? 'empty' : 'words'
    return { line: bodyLine, indent, kind, words: kind === 'fence' ? '' : words, nested: '', branch: [line] }
}

/** A bullet's Block: its own lines, the first and the Continuation Lines before its first nested Block, and what is nested under it. */
function bulletBlock(lines: string[], owner: number, body: number, opaque: readonly boolean[], blocks: ReturnType<typeof fencedBlocks>): CaretBlock {
    const { end } = branchRange(lines, owner, blocks)
    const branch = lines.slice(owner, end + 1)
    let ownEnd = 1
    while (ownEnd < branch.length && !isBulletLine(branch[ownEnd]) && !opaque[owner + ownEnd]) ownEnd++
    const ownerIndent = lineIndent(branch[0])
    const words = [bulletContent(branch[0]), ...branch.slice(1, ownEnd).map((continued) => continued.trim())].join('\n').trim()
    const nested = branch
        .slice(ownEnd)
        .map((nestedLine) => nestedLine.slice(Math.min(lineIndent(nestedLine), ownerIndent + 2)))
        .join('\n')
        .trimEnd()
    const kind: CaretBlockKind = taskDone(branch[0]) !== undefined ? 'task' : words === '' ? 'empty' : 'words'
    return { line: owner - body, indent: ' '.repeat(ownerIndent), kind, words, nested, branch }
}

/** The change that puts an item where the Block was, and the item's first line in the body (0-based). */
export interface CaretBlockChange {
    from: number
    to: number
    insert: string
    line: number
}

/**
 * The change that replaces `block` (as `caretBlock` read it) and everything nested under it with
 * `lines`, written at the left margin and put at the Block's indentation. The Block is looked for on
 * its own line, then once anywhere in the body. Null when it is not there as it was read: edited,
 * deleted, or there more than once, so there is no telling which.
 */
export function replaceCaretBlock(text: string, block: CaretBlock, lines: readonly string[]): CaretBlockChange | null {
    const all = text.split('\n')
    const body = frontmatterLineOffset(text)
    const holds = (start: number) => block.branch.every((line, i) => all[start + i] === line)
    let start = body + block.line
    if (!holds(start)) {
        const found: number[] = []
        for (let i = body; i + block.branch.length <= all.length; i++) if (holds(i)) found.push(i)
        if (found.length !== 1) return null
        start = found[0]
    }
    const from = all.slice(0, start).reduce((offset, line) => offset + line.length + 1, 0)
    const to = from + block.branch.join('\n').length
    return { from, to, insert: indentBlock(lines, block.indent).join('\n'), line: start - body }
}
