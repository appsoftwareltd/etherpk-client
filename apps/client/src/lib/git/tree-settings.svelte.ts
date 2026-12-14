/**
 * How the [[File Explorer]] shows what Git says: its two filters, and whether changed files are
 * coloured. The person's, for every folder on this device, and kept in the browser: in the folder,
 * turning one on would itself be a change.
 */

const KEY = 'etherpk-file-explorer-git'

interface Settings {
    changedOnly: boolean
    hideIgnored: boolean
    colour: boolean
}

const DEFAULTS: Settings = { changedOnly: false, hideIgnored: false, colour: true }

function read(): Settings {
    try {
        const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>
        return {
            changedOnly: kept.changedOnly === true,
            hideIgnored: kept.hideIgnored === true,
            colour: kept.colour !== false,
        }
    } catch {
        return DEFAULTS
    }
}

let settings = $state.raw<Settings | null>(null)
/** Read on first use, not as the module loads: a server has no `localStorage`. */
const current = () => settings ?? read()

function set(change: Partial<Settings>): void {
    settings = { ...current(), ...change }
    try {
        localStorage.setItem(KEY, JSON.stringify(settings))
    } catch {
        // Private mode: for this visit only.
    }
}

export const treeGitSettings = {
    get changedOnly(): boolean {
        return current().changedOnly
    },
    get hideIgnored(): boolean {
        return current().hideIgnored
    },
    get colour(): boolean {
        return current().colour
    },
    setChangedOnly: (value: boolean) => set({ changedOnly: value }),
    setHideIgnored: (value: boolean) => set({ hideIgnored: value }),
    setColour: (value: boolean) => set({ colour: value }),
}
