/**
 * Written ids a merge left where no reader finds them, put right at the next change of the map
 * (ADR 0238). A written id is read at the end of its bullet's first line, and nowhere else.
 *
 * One device names a [[Node]], which writes an id at the end of its line, at the moment another
 * types at the end of the same line. A synced page keeps both, in an order of its own, so the words
 * can stand after the id: `- Peas ^a07eb and carrots`. The id then reads as words of the Node, and
 * the record written for it names no Node. The map moves that id back to the end of its line.
 *
 * Only an id that a record of the page's [[Mind Map Block]] names, that no bullet carries at its
 * end, and that stands on one bullet's first line and nowhere else in the outline. Any other
 * `^xxxxx` in a line is a person's own text, and is left as it is.
 *
 * Two devices that each move the id at once both write it at the end, and the line then ends with
 * the id twice. An id a record names that is repeated in the run at a line's end is written once:
 * the same change, made by both devices at once, takes the same letters away. A repeat of an id no
 * record names is left: it is not the map's to change.
 *
 * Pure: lines in, changes out, in offsets of the text as it was.
 */

import { fencedBlocks } from '../fenced-code'
import { isBulletLine, opaqueLineFlags } from '../outliner'
import type { TextChange } from '../types'
import { readMapBlock } from './map-block'
import { idsNamed } from './map-records'
import { namedBullets } from './named-nodes'
import { WRITTEN_ID } from './written-id'

/** Every id the records of the page's block name a Node by, in the block's order. */
function idsTheBlockNames(lines: readonly string[]): string[] {
    const block = readMapBlock(lines)
    if (!block) return []
    return [...new Set([...block.records.values()].flatMap((record) => idsNamed(block, record)))]
}

/** The lines that are bullets of the outline: outside code and the frontmatter. */
function bulletLines(lines: readonly string[]): number[] {
    const opaque = opaqueLineFlags([...lines], fencedBlocks([...lines]))
    return lines.flatMap((line, i) => (!opaque[i] && isBulletLine(line) ? [i] : []))
}

/** Where ` ^id` stands in the one bullet that holds it, when one bullet holds it and holds it once. */
function strandedAt(lines: readonly string[], bullets: readonly number[], id: string): { line: number; at: number } | null {
    const needle = ` ^${id}`
    const held = bullets.filter((line) => lines[line].includes(needle))
    if (held.length !== 1) return null
    const at = lines[held[0]].indexOf(needle)
    return lines[held[0]].indexOf(needle, at + 1) < 0 ? { line: held[0], at } : null
}

/** The ids among `wanted` in the run at the end of `line` that are written again later in the run, each by where it starts in the line. */
function repeatsInRun(line: string, wanted: ReadonlySet<string>): { at: number; length: number }[] {
    const run = WRITTEN_ID.exec(line)
    if (!run) return []
    const ids = [...run[0].matchAll(/ \^([a-z0-9]{5})/g)]
    // The last of each stays: the last id of a run is the one new records name the bullet by.
    return ids.filter((each, i) => wanted.has(each[1]) && ids.slice(i + 1).some((later) => later[1] === each[1])).map((each) => ({ at: run.index + each.index, length: each[0].length }))
}

/**
 * The changes that put right the written ids a merge left off the end of their line, and those it
 * left written twice there. None on a page with no such id, which is every page but one two
 * devices changed at the same moment.
 */
export function strandedIdChanges(lines: readonly string[]): TextChange[] {
    const wanted = idsTheBlockNames(lines)
    if (wanted.length === 0) return []
    const named = namedBullets([...lines])
    const bullets = bulletLines(lines)
    const starts: number[] = []
    let offset = 0
    for (const line of lines) {
        starts.push(offset)
        offset += line.length + 1
    }
    const changes: TextChange[] = []
    for (const id of wanted) {
        if (named.has(id)) continue
        const found = strandedAt(lines, bullets, id)
        if (!found) continue
        const from = starts[found.line] + found.at
        const end = starts[found.line] + lines[found.line].length
        changes.push({ from, to: from + id.length + 2, insert: '' }, { from: end, to: end, insert: ` ^${id}` })
    }
    const byRecords = new Set(wanted)
    for (const line of bullets) for (const repeat of repeatsInRun(lines[line], byRecords)) changes.push({ from: starts[line] + repeat.at, to: starts[line] + repeat.at + repeat.length, insert: '' })
    return changes
}
