/**
 * Which column each commit of the [[Commit History]] sits in, and the lines between rows. Pure: the
 * same commits always give the same picture.
 *
 * The commits come with no parent before any of its children. A lane is a column waiting for one
 * commit: it runs down the rows until that commit's row, where every lane waiting for it meets.
 *
 * The commit checked out has the first column and the first colour, and its first parents below it
 * keep both. Every other lane takes the next colour as it starts.
 */

export interface LaneCommit {
    oid: string
    parents: readonly string[]
}

/** A line across half a row, between two columns. */
export interface LaneLine {
    from: number
    to: number
    colour: number
}

export interface LaneRow {
    oid: string
    /** The commit's column. */
    lane: number
    colour: number
    /** Lines from the row's top edge to its middle. */
    above: LaneLine[]
    /** Lines from the row's middle to its bottom edge. */
    below: LaneLine[]
}

export interface Lanes {
    rows: LaneRow[]
    /** How many columns the widest row uses. */
    width: number
}

/** How many colours a lane can have. The first is the checked-out branch's alone. */
export const LANE_COLOURS = 7

interface Lane {
    waitsFor: string
    colour: number
    /** The first column is kept for the commit checked out, and nothing is drawn in it until that row. */
    reserved: boolean
}

/** `fromTop` draws the checked-out commit's line from the top edge: the uncommitted changes sit above it. */
export function assignLanes(commits: readonly LaneCommit[], head: string | null, fromTop = false): Lanes {
    const lanes: Array<Lane | null> = []
    let next = 1
    const nextColour = () => {
        const colour = next
        next = next === LANE_COLOURS - 1 ? 1 : next + 1
        return colour
    }
    if (head !== null && commits.some((commit) => commit.oid === head)) lanes.push({ waitsFor: head, colour: 0, reserved: !fromTop })

    const freeColumn = () => {
        const free = lanes.findIndex((lane) => lane === null)
        return free < 0 ? lanes.push(null) - 1 : free
    }
    let width = lanes.length
    const rows = commits.map((commit): LaneRow => {
        const waiting = lanes.flatMap((lane, column) => (lane?.waitsFor === commit.oid ? [column] : []))
        const column = waiting[0] ?? freeColumn()
        const colour = lanes[column]?.colour ?? nextColour()
        const above = lanes.flatMap((lane, from): LaneLine[] =>
            lane === null || lane.reserved ? [] : [{ from, to: lane.waitsFor === commit.oid ? column : from, colour: lane.colour }],
        )
        for (const each of waiting) lanes[each] = null

        const below: LaneLine[] = []
        commit.parents.forEach((parent, index) => {
            // A parent some lane already waits for is joined there, except that a commit's own lane
            // goes on to its first parent, and the two meet at that parent's row.
            const held = index === 0 ? -1 : lanes.findIndex((lane) => lane !== null && lane.waitsFor === parent && !lane.reserved)
            const to = index === 0 ? column : held >= 0 ? held : freeColumn()
            if (held < 0) lanes[to] = { waitsFor: parent, colour: index === 0 ? colour : nextColour(), reserved: false }
            below.push({ from: column, to, colour: lanes[to]!.colour })
        })
        // Every other lane drawn down to this row runs straight on past it.
        for (const line of above) if (line.from === line.to && line.from !== column) below.push(line)
        width = Math.max(width, lanes.length)
        return { oid: commit.oid, lane: column, colour, above, below }
    })
    return { rows, width }
}
