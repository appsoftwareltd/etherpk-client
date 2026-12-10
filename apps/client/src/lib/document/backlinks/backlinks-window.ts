/**
 * How much of a [[Backlink]] list is drawn, and how the rest comes in. Shared by the Backlinks
 * panel and the section beneath every document through `BacklinksList.svelte`.
 *
 * A page linked from a thousand journal days has a thousand groups and eight thousand quoted
 * lines. Drawing them all at once held the main thread for seconds (2026-12-09: 1,000 days, the
 * longest task 1.4 s, the first group on screen after 2.6 to 3.6 s). So:
 *
 * - **A page at a time.** The first {@link BACKLINK_PAGE} groups (linking documents) are wanted
 *   at first. **Show 50 more** wants another page, **Show all** every group, and a refresh of the
 *   same answer keeps what was asked for: an edit elsewhere never folds the list back.
 * - **Drawn across frames.** What is wanted is drawn a few groups to a frame, about
 *   {@link REFS_PER_FRAME} quoted lines' worth, so no single frame draws hundreds of lines and the
 *   page keeps answering while Show all fills in. The first frame's worth is drawn at once, so an
 *   answer never shows an empty list for a frame. A group is never split: one group with more
 *   lines than a frame's worth is drawn in one frame.
 *
 * Framework free, with the frame clock injected, so it is Node tested.
 */

/** Groups (linking documents) wanted at first, and added by each Show more. */
export const BACKLINK_PAGE = 50

/** About how many quoted lines are drawn in one frame. */
export const REFS_PER_FRAME = 40

/** What the window needs of a group: how many quoted lines it draws. */
export interface WindowGroup {
    refs: readonly unknown[]
}

export interface BacklinksWindowState {
    /** How many groups, from the first, are drawn now. */
    drawn: number
    /** How many groups are wanted: a whole number of pages, or every group after Show all. */
    wanted: number
    /** How many groups the answer holds. */
    total: number
}

export interface BacklinksWindow {
    state(): BacklinksWindowState
    /** A new answer, or the same one again (ignored). Keeps what was asked for. */
    setGroups(groups: readonly WindowGroup[]): void
    /** Want another page of groups. */
    showMore(): void
    /** Want every group. */
    showAll(): void
    /** Stop drawing; a frame already asked for does nothing. */
    destroy(): void
}

export interface BacklinksWindowOptions {
    /** Hears every change in what is drawn or wanted. */
    onChange(state: BacklinksWindowState): void
    /** The browser's `requestAnimationFrame`, or a test's stand-in. */
    requestFrame(callback: () => void): number
    cancelFrame(handle: number): void
    page?: number
    refsPerFrame?: number
}

export function createBacklinksWindow({
    onChange,
    requestFrame,
    cancelFrame,
    page = BACKLINK_PAGE,
    refsPerFrame = REFS_PER_FRAME,
}: BacklinksWindowOptions): BacklinksWindow {
    let groups: readonly WindowGroup[] = []
    /** Pages asked for, the first included. */
    let pages = 1
    let all = false
    let drawn = 0
    let frame: number | null = null
    let destroyed = false
    let state = compute()

    function wanted(): number {
        return all ? groups.length : Math.min(pages * page, groups.length)
    }

    function compute(): BacklinksWindowState {
        return { drawn, wanted: wanted(), total: groups.length }
    }

    function report(): void {
        const next = compute()
        if (next.drawn === state.drawn && next.wanted === state.wanted && next.total === state.total) return
        state = next
        onChange(state)
    }

    /** Draw one frame's worth more: whole groups until about `refsPerFrame` lines, at least one. */
    function drawSome(): void {
        const target = wanted()
        let lines = 0
        while (drawn < target && (lines === 0 || lines + groups[drawn].refs.length <= refsPerFrame)) {
            lines += Math.max(1, groups[drawn].refs.length)
            drawn += 1
        }
    }

    function schedule(): void {
        if (destroyed || frame !== null || drawn >= wanted()) return
        frame = requestFrame(() => {
            frame = null
            if (destroyed) return
            drawSome()
            report()
            schedule()
        })
    }

    return {
        state: () => state,
        setGroups(next) {
            if (next === groups) return
            const first = groups.length === 0
            groups = next
            drawn = Math.min(drawn, wanted())
            // The first answer draws its first frame's worth now, so the list is never empty for a frame.
            if (first && drawn === 0) drawSome()
            report()
            schedule()
        },
        showMore() {
            if (all) return
            pages = Math.min(pages + 1, Math.max(1, Math.ceil(groups.length / page)))
            report()
            schedule()
        },
        showAll() {
            all = true
            report()
            schedule()
        },
        destroy() {
            destroyed = true
            if (frame !== null) cancelFrame(frame)
            frame = null
        },
    }
}
