/**
 * The tab limit: how many tabs a person keeps open in the editor [[Pane]]s, and which close when a
 * new one takes the count over.
 *
 * With the limit on, opening a tab that takes the editor Panes over it closes the tabs used
 * longest ago, down to the limit. Three kinds of tab are never closed this way: a pinned one, the
 * one in front of each Pane (what the person is looking at), and one a View has said holds work
 * that closing would lose. So a workspace can stay over the limit, and then nothing closes. The
 * Sidebars' tabs are not counted and not closed. With the limit off nothing is closed and nothing
 * stops a tab opening.
 *
 * The limit is the person's own, kept with their settings and not with a graph (ADR 0134), so it
 * applies to every graph and Plain Folder they open, and follows them to their other devices where
 * their account syncs a graph. The Layout it acts on is still each device's own (ADR 0013).
 *
 * Framework-free: the [[Layout]] controller asks `tabsOverLimit` as it places a new tab, and the
 * settings row reads and writes the two settings.
 */

import type { PersonSettings } from '#lib/person-settings/person-settings.js'

import type { LayoutModel } from './types'

/** The person setting holding the limit, as digits. Absent at the default. */
export const TAB_LIMIT_SETTING = 'tabs.limit'
/** The person setting that turns the limit off: `off`. Absent while it is on. */
export const TAB_AUTO_CLOSE_SETTING = 'tabs.autoClose'

export const DEFAULT_TAB_LIMIT = 20
/** The least a limit can be: fewer would close tabs a person is still moving between. */
export const MIN_TAB_LIMIT = 5
export const MAX_TAB_LIMIT = 200

/** The person's choice: whether tabs close on their own, and past how many. */
export interface TabLimit {
    on: boolean
    limit: number
}

type SettingsReader = Pick<PersonSettings, 'get'>
type SettingsWriter = Pick<PersonSettings, 'get' | 'set'>

/** The limit `text` says: a whole number from the least to the most allowed, else null. */
export function parseTabLimit(text: string): number | null {
    const trimmed = text.trim()
    if (!/^\d+$/.test(trimmed)) return null
    const value = Number(trimmed)
    return value >= MIN_TAB_LIMIT && value <= MAX_TAB_LIMIT ? value : null
}

/** What the person has chosen. A kept value that is not a limit reads as the default. */
export function readTabLimit(settings: SettingsReader): TabLimit {
    return {
        on: settings.get(TAB_AUTO_CLOSE_SETTING) !== 'off',
        limit: parseTabLimit(settings.get(TAB_LIMIT_SETTING) ?? '') ?? DEFAULT_TAB_LIMIT,
    }
}

/** The limit in force, or null when the person has turned it off. */
export function tabLimitOf(settings: SettingsReader): number | null {
    const { on, limit } = readTabLimit(settings)
    return on ? limit : null
}

/** Keep a limit. The default is kept as no setting, so a person at the defaults holds none. */
export function setTabLimit(settings: SettingsWriter, limit: number): void {
    settings.set(TAB_LIMIT_SETTING, limit === DEFAULT_TAB_LIMIT ? null : String(limit))
}

/** Turn the limit on or off. On is the default, kept as no setting. */
export function setTabAutoClose(settings: SettingsWriter, on: boolean): void {
    settings.set(TAB_AUTO_CLOSE_SETTING, on ? null : 'off')
}

/**
 * The tabs to close so the editor Panes hold no more than `limit`: the ones used longest ago
 * (`LayoutModel.used`), oldest first, as many as the Panes are over by. A tab never recorded as
 * used is older than any that was, and among those the leftmost goes first.
 *
 * Never a pinned tab, the tab in front of a Pane, or one `spared` names: the tab being opened, and
 * a tab holding work that closing would lose. With too few tabs left to close, it names the ones it
 * can and the Panes stay over the limit.
 */
export function tabsOverLimit(model: LayoutModel, limit: number, spared: (panelId: string) => boolean = () => false): string[] {
    const panes = model.regions.main.panes
    const over = panes.reduce((count, pane) => count + pane.views.length, 0) - limit
    if (over <= 0) return []

    const used = model.used ?? []
    const rank = (panelId: string) => {
        const at = used.indexOf(panelId)
        return at === -1 ? Number.POSITIVE_INFINITY : at
    }
    return panes
        .flatMap((pane) => pane.views.filter((view) => !view.pinned && view.panelId !== pane.activePanelId))
        .map((view) => view.panelId)
        .filter((panelId) => !spared(panelId))
        // Oldest first. The sort is stable, so tabs never recorded as used keep their strip order.
        .sort((a, b) => (rank(a) === rank(b) ? 0 : rank(b) - rank(a)))
        .slice(0, over)
}
