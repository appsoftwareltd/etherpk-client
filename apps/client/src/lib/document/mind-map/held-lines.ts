/**
 * The lines of a page that a [[Mind Map]] holds, followed through a change of the page. The map
 * knows a [[Node]] by its line: the selected Node, the Nodes the lasso holds, a Node just made, the
 * Node a [[Connector]] starts from, a Node being dragged, the Node a file is on its way to. Every
 * one of them is followed here, in one way, through every change: the map's own, a key in a Node,
 * an undo, the page's own tab's, another device's.
 *
 * A line is followed through the change itself, as the editor's transaction tells it: which text
 * was taken out and which was put in. It is never looked for by its words in the page as a whole,
 * since two Nodes can have the same words and a key meant for one would then act on the other. Where
 * the change took the line out and wrote no line that is certainly the same one, the line is let go
 * (null): its number is another Node's by then.
 *
 * Pure: a change in, lines out. `@codemirror/state` gives the text and the change set.
 */

import { ChangeSet, type Line, Text } from '@codemirror/state'

import { contentStart } from '../outliner'
import { lineTakenOut } from '../view/line-anchor'
import { withoutWrittenId, writtenIdOf } from './written-id'

/** One change of a page: its text before, what changed, its text after. An editor's transaction is one, and so are several in a row. */
export interface PageChange {
    readonly before: Text
    readonly changes: ChangeSet
    readonly after: Text
}

/** Where a line of the page before a change is after it, or null when the change took it out. Lines are counted from 0. */
export type LineAfter = (line: number) => number | null

/** One part of a change: the text from `fromA` to `toA` before it is the text from `fromB` to `toB` after it. */
interface Part {
    fromA: number
    toA: number
    fromB: number
    toB: number
}

/** Whether a part of a change takes text out of the line from `from` to `to`, or puts text inside it. Text put at either end of a line is beside it, not in it. */
function touches(from: number, to: number, partFrom: number, partTo: number): boolean {
    return partFrom === partTo ? from < partFrom && partFrom < to : partFrom < to && partTo > from
}

/** Whether a line has words: text after its bullet. A line with none (an empty bullet) is never looked for by its text. */
const hasWords = (line: Line) => line.text.slice(contentStart(line.text)).trim() !== ''

/**
 * Where each line of the page is after `change`.
 *
 * - A line the change does not touch keeps its place among the lines round it: its start is mapped
 *   through the change. So does a line edited within itself: words typed, an id written, a line
 *   split off it.
 * - A line touched by a part of the change that spans lines (a block moved, a part of the page
 *   replaced whole) is the line the change wrote again, where that is certain ({@link Written}).
 * - Failing that, a line the change took out is gone. One it only cut into goes on where it stands
 *   while its first words are left, unless another of the lines the change touched stands there now.
 */
export function lineThrough(change: PageChange): LineAfter {
    const { before, changes, after } = change
    const parts: Part[] = []
    // Each change by itself: text written at a line's start and that line taken are two parts, though they stand together.
    changes.iterChanges((fromA, toA, fromB, toB) => parts.push({ fromA, toA, fromB, toB }), true)
    const spansLines = (part: Part) => before.sliceString(part.fromA, part.toA).includes('\n') || after.sliceString(part.fromB, part.toB).includes('\n')
    let written: Written | null = null
    const mapped = (held: Line) => after.lineAt(changes.mapPos(held.from, 1)).number - 1

    /**
     * Whether the change took `held` out: with a line break of its own, or its bullet with the start of its words and
     * nothing written there. No Node is left on it then, whatever letters of it another device had not heard of and so
     * left standing.
     */
    function takenOut(held: Line, touching: Part[]): boolean {
        const words = Math.min(held.from + contentStart(held.text), held.to - 1)
        const beheaded = held.from < held.to && touching.some((part) => part.fromB === part.toB && part.fromA <= held.from && part.toA > words)
        return beheaded || lineTakenOut(held.from, before, changes, contentStart)
    }

    /**
     * Where `held` goes on, touched by a part that spans lines and not written again: where it stands, when the part is
     * all within it (a line split off it, lines pasted into it) or starts inside its words, so its first words are still
     * its own. Else what is left of it is a line break or a letter it shares with what replaced it, and it is gone. So it
     * is where another of the lines the change touched stands there now.
     */
    function goesOn(held: Line, touching: Part[], written: Written): number | null {
        const words = held.from + contentStart(held.text)
        const within = touching.every((part) => part.fromA >= held.from && part.toA <= held.to)
        if (!within && !touching.every((part) => part.fromA > words)) return null
        const to = within ? firstWords(held, touching) : mapped(held)
        return written.isAnother(held, to) ? null : to
    }

    return (line) => {
        if (line < 0 || line >= before.lines) return null
        const held = before.line(line + 1)
        const touching = parts.filter((part) => touches(held.from, held.to, part.fromA, part.toA))
        const taken = takenOut(held, touching)
        if (!taken && !touching.some(spansLines)) return mapped(held)
        written ??= new Written(before, after, parts)
        const again = written.again(held, taken)
        if (again !== null || taken) return again
        return goesOn(held, touching, written)
    }

    /**
     * Of the lines written where `held` was replaced from its start by more than one line, the one that begins most like
     * it: a line split in two goes on as its first half, and a line written above it in the same part is not taken for it.
     */
    function firstWords(held: Line, touching: Part[]): number {
        const part = touching.find((each) => each.fromA <= held.from)
        if (!part) return after.lineAt(changes.mapPos(held.from, 1)).number - 1
        const shared = (text: string) => {
            let at = 0
            while (at < text.length && at < held.text.length && text[at] === held.text[at]) at++
            return at
        }
        let best = after.lineAt(part.fromB)
        for (let number = best.number + 1, last = after.lineAt(part.toB).number; number <= last; number++) if (shared(after.line(number).text) > shared(best.text)) best = after.line(number)
        return best.number - 1
    }
}

/**
 * The lines a change touched, before it and after it, and which of those after is which of those
 * before: a block moved up or down, or a part of the page replaced whole by text that holds the line
 * again. Two Nodes can have the same words, so a line is found again only where that is certain:
 *
 * - by its whole text, or failing that by its words without its written id, where the lines the
 *   change touched with that text before are as many as those after, and so stand in the same order:
 *   the held one is the one at its own place among them;
 * - by its written id, for a line the change took out: an id is one Node's.
 */
class Written {
    private readonly was: Line[]
    private readonly now: Line[]

    constructor(
        before: Text,
        after: Text,
        private readonly parts: readonly Part[],
    ) {
        // A line counts where a part took it or wrote it: the part spans lines, or covers the line's words. A line a part only
        // edited within itself (a letter, an id) is the same line in the same place, and is no line written again.
        const spans = (part: Part) => before.sliceString(part.fromA, part.toA).includes('\n') || after.sliceString(part.fromB, part.toB).includes('\n')
        const covers = (line: Line, from: number, to: number) => from <= line.from + contentStart(line.text) && line.to <= to
        const touched = (doc: Text, ends: (part: Part) => [number, number]) => {
            const lines: Line[] = []
            for (const part of parts) {
                const [from, to] = ends(part)
                // A part that takes text and writes none writes no line, and one that only writes takes none.
                if (from === to) continue
                for (let number = doc.lineAt(from).number, last = doc.lineAt(to).number; number <= last; number++) {
                    const line = doc.line(number)
                    if (touches(line.from, line.to, from, to) && (spans(part) || covers(line, from, to)) && lines.at(-1)?.number !== number) lines.push(line)
                }
            }
            return lines
        }
        this.was = touched(before, (part) => [part.fromA, part.toA])
        this.now = touched(after, (part) => [part.fromB, part.toB])
    }

    /** The line after the change that is `held`, counted from 0, or null where the change does not say. `taken` is whether the change took `held` out of its place. */
    again(held: Line, taken: boolean): number | null {
        const inOrder = (same: (line: Line) => boolean): number | null => {
            const [was, now] = [this.was.filter(same), this.now.filter(same)]
            const place = was.findIndex((line) => line.number === held.number)
            return place !== -1 && was.length === now.length ? now[place].number - 1 : null
        }
        // By its whole text, an empty bullet too: a part of the page written again holds as many of them, in their order.
        const whole = inOrder((line) => line.text === held.text)
        if (whole !== null) return whole
        const id = writtenIdOf(held.text)
        if (taken && id !== null) {
            // A line the change wrote with the id on it. An id left standing where its line was taken is no line written.
            const same = this.now.filter((line) => writtenIdOf(line.text) === id && this.parts.some((part) => part.fromB <= line.to - ` ^${id}`.length && line.to <= part.toB))
            if (same.length === 1) return same[0].number - 1
        }
        if (!hasWords(held)) return null
        const words = withoutWrittenId(held.text)
        return inOrder((line) => withoutWrittenId(line.text) === words)
    }

    /** Whether the line on `to` after the change is, by its text, another of the lines the change touched: one that moved there. */
    isAnother(held: Line, to: number): boolean {
        const text = this.now.find((line) => line.number === to + 1)?.text
        return text !== undefined && text !== held.text && this.was.some((line) => line.number !== held.number && line.text === text)
    }
}

/**
 * Text left standing where another device took a line, in the page after `change`. A device that
 * deletes a Node deletes the text it knows of. Letters this device wrote on that line and had not
 * yet sent (a word typed in the Node, an id written on it) are not among it, so the merge leaves
 * them standing, against the line that follows: `x  - Leeks`, where Leeks was a Node. The change
 * shows them as text between two parts it took: the first takes the line from its bullet on, the
 * second takes the rest of the line with its line break. The map takes such text out
 * (`MapPage.read`), so the line that follows is a Node again.
 *
 * Letters left at the end of the page's last line, or lines written under a Node as another device
 * deleted it, do not show so, and are left as they are.
 */
export function leftStanding(change: PageChange): { from: number; to: number }[] {
    const parts: Part[] = []
    change.changes.iterChanges((fromA, toA, fromB, toB) => parts.push({ fromA, toA, fromB, toB }), true)
    const standing: { from: number; to: number }[] = []
    for (let i = 0; i + 1 < parts.length; i++) {
        const line = change.before.lineAt(parts[i].toA)
        if (takesFromBullet(parts[i], line)) standing.push(...standingOn(line, parts, i))
    }
    return standing
}

/** Whether `part` takes `line` from its bullet on and stops within it, writing nothing. */
function takesFromBullet(part: Part, line: Line): boolean {
    return part.fromB === part.toB && part.fromA <= line.from && part.toA > line.from && part.toA >= line.from + contentStart(line.text)
}

/**
 * What stands on `line` between `parts[first]`, which took it from its bullet on, and the parts that follow on the line,
 * up to the part that takes the line's break. Nothing where no part takes the break: the line then goes on, joined.
 */
function standingOn(line: Line, parts: readonly Part[], first: number): { from: number; to: number }[] {
    const between: { from: number; to: number }[] = []
    for (let j = first + 1; j < parts.length && parts[j].fromA <= line.to && parts[j].fromB === parts[j].toB; j++) {
        const [left, right] = [parts[j - 1], parts[j]]
        if (right.fromA > left.toA) between.push({ from: left.fromB, to: left.fromB + (right.fromA - left.toA) })
        if (right.toA > line.to) return between
    }
    return []
}

/**
 * The change from the text `before` to the text `after` as one replacement, the smallest: what a
 * page's text tells of a change where no editor heard it, as whole lines. The lines it covers are followed as any
 * replaced part is: by id, or by words where that is certain. A text cannot tell two Nodes of the
 * same words apart where one was written or taken beside the other, so this is for the time before
 * the editor is up, when the map holds no more than the Node it was opened at.
 */
export function replacement(before: string, after: string): PageChange {
    const shortest = Math.min(before.length, after.length)
    let head = 0
    while (head < shortest && before[head] === after[head]) head++
    let tail = 0
    while (tail < shortest - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
    // Widened to whole lines: the letters two lines share at the cut say nothing of which line is which, and a whole line
    // is then taken, or written, or neither.
    head = before.lastIndexOf('\n', head - 1) + 1
    const end = before.indexOf('\n', before.length - tail)
    tail = end === -1 ? 0 : before.length - end
    const changes = ChangeSet.of({ from: head, to: before.length - tail, insert: after.slice(head, after.length - tail) }, before.length)
    return { before: Text.of(before.split('\n')), changes, after: Text.of(after.split('\n')) }
}

/**
 * A key for each line of a page, the same through every change that keeps the line. The Nodes drawn
 * are keyed by it, so each Node's drawing stays its own when lines are written or taken above it: a
 * recording playing in a Node goes on playing in that Node.
 */
export class LineKeys {
    private keys = new Map<number, number>()
    private made = 0

    /** The key of the line on `line`: a new one where the line has none. */
    of(line: number): number {
        let key = this.keys.get(line)
        if (key === undefined) this.keys.set(line, (key = this.made++))
        return key
    }

    follow(after: LineAfter): void {
        const next = new Map<number, number>()
        for (const [line, key] of this.keys) {
            const to = after(line)
            if (to !== null && !next.has(to)) next.set(to, key)
        }
        this.keys = next
    }
}

/** A line a gesture holds from its press to its release: null once a change of the page took the line out. */
export interface HeldLine {
    line: number | null
}

/**
 * The lines gestures hold: a Node being dragged, a Connector being drawn out of a Node. Each is held
 * from the press to the release, and followed with every other line the map holds, so the release
 * acts on the Node that was pressed, or on nothing where that Node is gone.
 */
export class HeldLines {
    private readonly live = new Set<HeldLine>()

    hold(line: number): HeldLine {
        const held = { line }
        this.live.add(held)
        return held
    }

    release(held: HeldLine): void {
        this.live.delete(held)
    }

    follow(after: LineAfter): void {
        for (const held of this.live) if (held.line !== null) held.line = after(held.line)
    }
}
