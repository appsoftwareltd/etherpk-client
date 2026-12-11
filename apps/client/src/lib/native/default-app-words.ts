/**
 * What the setting for opening markdown files says, by what the system lets EtherPK do (ADR 0234):
 * set itself as the default (Linux), open the system's settings for the person to choose (Windows),
 * or only explain the choice the person makes as a file opens (Android).
 */
import type { DefaultAppState, ShellPlatform } from '@appsoftwareltd/etherpk-native-bridge'

/** What the setting shows: a sentence, and a button where there is something to press. */
export interface DefaultAppWords {
    text: string
    action: string | null
}

export const MAKE_DEFAULT = 'Make EtherPK the default for markdown files'

/** Before anything was pressed: where it stands now. */
export function defaultAppWords(platform: ShellPlatform, canSet: boolean, state: DefaultAppState | null): DefaultAppWords | null {
    if (platform === 'android') {
        return { text: 'To open markdown files in EtherPK, open one from your file manager, choose EtherPK, then choose Always.', action: null }
    }
    if (!canSet) return null
    if (state === 'default') return { text: 'Markdown files open in EtherPK on this device.', action: null }
    if (state === 'other') return { text: 'Markdown files open in another app on this device.', action: MAKE_DEFAULT }
    return { text: 'EtherPK can be the app that opens markdown files on this device.', action: MAKE_DEFAULT }
}

/** After the button was pressed. */
export function madeDefaultWords(outcome: 'done' | 'settings'): string {
    if (outcome === 'done') return 'Markdown files open in EtherPK on this device.'
    return 'Windows Settings is open at EtherPK. Choose EtherPK for .md and the other markdown types there, then come back.'
}

/** When it could not be set: what to do instead. */
export function defaultAppFailureWords(platform: ShellPlatform): string {
    if (platform === 'linux') return 'EtherPK could not set itself as the default. Right-click a markdown file in your file manager, choose Open With, then choose EtherPK and set it as the default.'
    return 'EtherPK could not open Windows Settings. Right-click a markdown file, choose Open with, then Choose another app, select EtherPK and tick Always use this app.'
}
