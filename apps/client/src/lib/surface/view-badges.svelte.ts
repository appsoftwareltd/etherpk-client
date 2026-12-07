/**
 * Counts shown on the [[Activity Bar]] icon of a Sidebar View, set by the View's extension
 * (`context.views.setBadge`, Proposed), such as how many Flashcards wait for Review. Keyed by View
 * kind; one graph is open in a page, and an extension's counts go when it stops.
 */
import { SvelteMap } from 'svelte/reactivity'

export interface ViewBadge {
    count: number
    /** What a screen reader says for the count after the title, in brackets, such as "12 to review". */
    label: string
}

const badges = new SvelteMap<string, ViewBadge>()

/** Show `count` on the View kind's icon, or hide it for zero, null or a count that is not a number. */
export function setViewBadge(kind: string, count: number | null, label?: string): void {
    if (count === null || !Number.isFinite(count) || count <= 0) {
        badges.delete(kind)
        return
    }
    const whole = Math.floor(count)
    badges.set(kind, { count: whole, label: label?.trim() || String(whole) })
}

/** The badge on a View kind's icon, if it has one. Reactive. */
export function viewBadge(kind: string): ViewBadge | undefined {
    return badges.get(kind)
}

/** How a count is drawn: up to 99, then "99+", so the badge stays the size of an icon's corner. */
export function badgeText(count: number): string {
    return count > 99 ? '99+' : String(count)
}
