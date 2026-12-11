/**
 * Whether markdown files open in EtherPK, and making them (ADR 0234). Neither system lets a program
 * make itself the default without the person: on Linux the person presses the setting, which runs
 * `xdg-mime`; on Windows only the person can choose, in Settings, which this opens at EtherPK's page.
 */
import type { DefaultAppState } from '@appsoftwareltd/etherpk-native-bridge'
import { NativeFailure } from '../failure.ts'
import { ENTRY_NAME } from '../linux/desktop-entry.ts'

/** The media types EtherPK is made the default for. Both names are in use. */
export const MARKDOWN_TYPES = ['text/markdown', 'text/x-markdown'] as const
/** The ProgID the installer registers for markdown (resources/installer.nsh). */
export const MARKDOWN_PROG_ID = 'EtherPK.Markdown'
/** Settings → Default apps, at the page of the app registered under this name (RegisteredApplications). */
export const WINDOWS_DEFAULT_APPS = 'ms-settings:defaultapps?registeredAppUser=EtherPK'
/** Where Windows keeps the person's own choice of app for `.md`. */
const USER_CHOICE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\.md\\UserChoice'

export interface Ran { code: number; stdout: string }

export interface DefaultAppParts {
    platform: NodeJS.Platform
    /** Run a program and answer how it ended. Rejects when it cannot be started. */
    run(program: string, args: readonly string[]): Promise<Ran>
    openExternal(url: string): Promise<void>
    /** Make sure the system has an entry that starts this app (an AppImage writes its own). */
    ensureEntry(): Promise<void>
}

/** What `xdg-mime query default` printed, read. */
export function linuxState(ran: Ran | null): DefaultAppState {
    if (ran === null || ran.code !== 0) return 'unknown'
    const entry = ran.stdout.trim()
    if (entry === '') return 'unknown'
    return entry === ENTRY_NAME ? 'default' : 'other'
}

/** What `reg query … /v ProgId` printed, read. Nothing chosen is a choice Windows makes, so it is not known. */
export function windowsState(ran: Ran | null): DefaultAppState {
    if (ran === null || ran.code !== 0) return 'unknown'
    const found = /^\s*ProgId\s+REG_\w+\s+(.+?)\s*$/m.exec(ran.stdout)
    if (!found) return 'unknown'
    return found[1].toLowerCase() === MARKDOWN_PROG_ID.toLowerCase() ? 'default' : 'other'
}

export async function defaultAppState(parts: DefaultAppParts): Promise<DefaultAppState> {
    const ran = (program: string, args: readonly string[]) => parts.run(program, args).catch(() => null)
    if (parts.platform === 'linux') return linuxState(await ran('xdg-mime', ['query', 'default', MARKDOWN_TYPES[0]]))
    if (parts.platform === 'win32') return windowsState(await ran('reg', ['query', USER_CHOICE, '/v', 'ProgId']))
    return 'unknown'
}

export async function makeDefault(parts: DefaultAppParts): Promise<'done' | 'settings'> {
    if (parts.platform === 'win32') {
        await parts.openExternal(WINDOWS_DEFAULT_APPS)
        return 'settings'
    }
    if (parts.platform !== 'linux') throw new NativeFailure('NotSupportedError', 'This system has no default app to set.')
    await parts.ensureEntry()
    const ran = await parts.run('xdg-mime', ['default', ENTRY_NAME, ...MARKDOWN_TYPES]).catch(() => null)
    // The page says what to do instead. The log has what xdg-mime said.
    if (ran === null) throw new NativeFailure('NotSupportedError', 'xdg-mime could not be started.')
    if (ran.code !== 0) throw new NativeFailure('OperationError', `xdg-mime ended with ${ran.code}.`)
    return 'done'
}
