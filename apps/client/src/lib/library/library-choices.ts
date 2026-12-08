/**
 * What the [[Library]] remembers on this device: how each tab is sorted and laid out, and how
 * wide the Files tab's panel is.
 *
 * A device's own setting, not the person's: a phone and a desktop want different layouts, and a
 * sort is a habit of the screen in front of someone. Filters and ticks are never kept, so the
 * Library opens showing everything. Kept in `localStorage`, which is where a setting that must not
 * sync belongs, and read with a fallback, since a browser can refuse storage.
 */

const KEY = 'etherpk.library.choices'

export interface LibraryChoices {
    documentSort?: string
    fileSort?: string
    fileLayout?: string
    /** The share of the Files tab the file's panel takes, in percent, as a string. */
    filePanelShare?: string
}

type Store = Pick<Storage, 'getItem' | 'setItem'>

function storage(): Store | undefined {
    try {
        return typeof localStorage === 'undefined' ? undefined : localStorage
    } catch {
        return undefined
    }
}

/** The remembered choices. Empty when nothing is kept, or what is kept cannot be read. */
export function readLibraryChoices(store: Store | undefined = storage()): LibraryChoices {
    try {
        const parsed: unknown = JSON.parse(store?.getItem(KEY) ?? '{}')
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
        const choices: LibraryChoices = {}
        for (const key of ['documentSort', 'fileSort', 'fileLayout', 'filePanelShare'] as const) {
            const value = (parsed as Record<string, unknown>)[key]
            if (typeof value === 'string') choices[key] = value
        }
        return choices
    } catch {
        return {}
    }
}

/** Remember one choice beside the others. A browser that refuses storage keeps nothing, and the Library still works. */
export function rememberLibraryChoice(key: keyof LibraryChoices, value: string, store: Store | undefined = storage()): void {
    try {
        store?.setItem(KEY, JSON.stringify({ ...readLibraryChoices(store), [key]: value }))
    } catch {
        // Not kept: the choice still holds until the View closes.
    }
}

/** A remembered value where it is one of `allowed`, else `fallback`. A value an older build wrote is never trusted. */
export function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T): T {
    return (allowed as readonly string[]).includes(value ?? '') ? (value as T) : fallback
}

/**
 * The share of the Files tab the file's panel takes beside the list, in percent: wide enough to
 * read a file's name and its uses, narrow enough to leave the list its columns. The default is
 * wider than the fixed 320px the panel had, which cut long names on every screen.
 */
export const PANEL_SHARE = { min: 25, max: 70, default: 42 } as const

/** A remembered share, rounded and kept within the bounds; the default where none is kept or it cannot be read. */
export function panelShareOf(value: string | undefined): number {
    const share = Number.parseFloat(value ?? '')
    if (!Number.isFinite(share)) return PANEL_SHARE.default
    return Math.min(PANEL_SHARE.max, Math.max(PANEL_SHARE.min, Math.round(share)))
}
