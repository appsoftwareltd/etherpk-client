/**
 * What the home page offers to install, and which of it suits the device a visitor is on.
 *
 * The Native Apps are files the newest release carries, and the Android app is on Google Play as
 * well. The home page's Install button offers the one that suits the visitor's device, read from
 * what the browser says about itself, and its download cards list them all.
 */
import { CLIENT_REPOSITORY_URL, PUBLIC_DOCS_URL } from '../deployment-navigation'

/** The Android app's page on Google Play. Google shows it in the visitor's own language. */
export const GOOGLE_PLAY_URL = 'https://play.google.com/store/apps/details?id=com.etherpk.app'

/** The user docs page with the steps for each installer, a section to a platform. */
const INSTALL_STEPS_URL = `${PUBLIC_DOCS_URL}/etherpk-apps-for-windows-linux-and-android`

/** One file of a release: what it is called, where the newest one is, and how to install it. */
export interface Installer {
    file: string
    href: string
    /** The file's ending, as a label says it: ".exe". */
    format: string
    /** The section of the user docs that installs this file. */
    stepsHref: string
}

const installer = (file: string, format: string, section: string): Installer => ({
    file,
    href: `${CLIENT_REPOSITORY_URL}/releases/latest/download/${file}`,
    format,
    stepsHref: `${INSTALL_STEPS_URL}#${section}`,
})

/** Each installer of the newest release that carries them. */
export const INSTALLERS = {
    windows: installer('EtherPK-windows-x64.exe', '.exe', 'install-on-windows'),
    linux_appimage: installer('EtherPK-linux-x64.AppImage', '.AppImage', 'install-on-linux'),
    linux_deb: installer('EtherPK-linux-x64.deb', '.deb', 'install-on-linux'),
    android_apk: installer('EtherPK-android.apk', '.apk', 'install-on-android'),
} as const satisfies Record<string, Installer>

/** A platform with an app to install. */
export type InstallPlatform = 'windows' | 'linux' | 'android'

/**
 * What a visitor's device is, as far as installing goes: a platform with an app, an Apple device
 * (the web app only, until its apps ship), or anything else, the unknown included.
 */
export type DetectedPlatform = InstallPlatform | 'apple' | 'other'

/** What a press of an install control is counted as, after the row it is in. */
export type InstallAction = 'install_windows' | 'install_linux_appimage' | 'install_linux_deb' | 'install_android_play' | 'install_android_apk'

/** Where an install control leads: a file that downloads, or the app's page in a store. */
export type InstallTarget =
    | { kind: 'file'; action: InstallAction; installer: Installer }
    | { kind: 'store'; action: InstallAction; href: string }

/** One row of the menu beside an Install button. */
export interface InstallChoice {
    label: string
    target: InstallTarget
}

/** What the Install button offers on one platform: where a press leads, and the other choices. */
export interface InstallOffer {
    /** The button's words. Android's button is Google's badge, whose words these also are. */
    label: string
    primary: InstallTarget
    /** The rows of the menu beside the button. None where there is nothing else to choose. */
    more: InstallChoice[]
    /** What the menu's button is called. */
    moreLabel?: string
}

const file = (action: InstallAction, installer: Installer): InstallTarget => ({ kind: 'file', action, installer })

export const INSTALL_OFFERS: Record<InstallPlatform, InstallOffer> = {
    windows: {
        label: 'Install for Windows',
        primary: file('install_windows', INSTALLERS.windows),
        more: [],
    },
    // The AppImage runs on any distribution, so it is what a press downloads. Debian and Ubuntu
    // are better served by the .deb, which the menu offers beside it. The button has no room to
    // name the format beside two others of its width: the menu and the line that follows a press
    // name it.
    linux: {
        label: 'Install for Linux',
        primary: file('install_linux_appimage', INSTALLERS.linux_appimage),
        more: [
            { label: '.AppImage (any distribution)', target: file('install_linux_appimage', INSTALLERS.linux_appimage) },
            { label: '.deb (Debian, Ubuntu)', target: file('install_linux_deb', INSTALLERS.linux_deb) },
        ],
        moreLabel: 'Linux download formats',
    },
    // The app from Google Play leaves out Agent Chat (ADR 0218), which the file still has.
    android: {
        label: 'Get it on Google Play',
        primary: { kind: 'store', action: 'install_android_play', href: GOOGLE_PLAY_URL },
        more: [{ label: 'Download .apk (includes Agent Chat)', target: file('install_android_apk', INSTALLERS.android_apk) }],
        moreLabel: 'Other ways to install on Android',
    },
}

/** What a browser says about the device it runs on. */
export interface PlatformHints {
    /** `navigator.userAgent`. */
    userAgent: string
    /** `navigator.userAgentData.platform`, where the browser has one: "Windows", "Linux", "Chrome OS". */
    platform?: string | null
    /** The processor family the browser states: "x86" or "arm". */
    architecture?: string | null
    /** "64" or "32", where the browser states it. */
    bitness?: string | null
}

/** The platforms a browser states by name. A Chromebook installs Android apps from Google Play. */
const STATED_PLATFORMS: Record<string, DetectedPlatform> = {
    Windows: 'windows',
    Linux: 'linux',
    Android: 'android',
    'Chrome OS': 'android',
    'Chromium OS': 'android',
    macOS: 'apple',
    iOS: 'apple',
}

/** The platform a user agent names. Android comes first: its user agent names Linux too. */
function namedPlatform(userAgent: string): DetectedPlatform {
    if (/Android|CrOS/.test(userAgent)) return 'android'
    if (/iPhone|iPad|iPod|Macintosh|Mac OS X/.test(userAgent)) return 'apple'
    if (/Windows/.test(userAgent)) return 'windows'
    if (/Linux/.test(userAgent)) return 'linux'
    return 'other'
}

/** The Windows app needs Windows 10, which is "Windows NT 10.0" in a user agent, as Windows 11 is. */
function windowsTooOld(userAgent: string): boolean {
    const version = /Windows NT (\d+)/.exec(userAgent)
    return version !== null && Number(version[1]) < 10
}

/**
 * The Linux installers are for 64-bit x86 processors. The stated processor decides where there is
 * one: Chrome's user agent says "Linux x86_64" on every Linux device, an ARM one included.
 */
function linuxProcessorUnsupported({ userAgent, architecture, bitness }: PlatformHints): boolean {
    if (architecture === 'arm' || bitness === '32') return true
    if (architecture) return false
    return /aarch64|arm64|armv\d|i[3-6]86/.test(userAgent)
}

/**
 * Which platform's app, if any, suits the device these hints describe. The stated platform is
 * taken where it is one of the known names, and the user agent otherwise.
 */
export function detectPlatform(hints: PlatformHints): DetectedPlatform {
    const platform = STATED_PLATFORMS[hints.platform ?? ''] ?? namedPlatform(hints.userAgent)
    if (platform === 'windows' && windowsTooOld(hints.userAgent)) return 'other'
    if (platform === 'linux' && linuxProcessorUnsupported(hints)) return 'other'
    return platform
}

/** The part of `navigator` the platform is read from. */
export interface PlatformSource {
    userAgent: string
    userAgentData?: {
        platform?: string
        getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string; bitness?: string }>
    }
}

/**
 * Reads the platform from a browser. Chromium browsers state their platform and, when asked,
 * their processor; Firefox and Safari state neither, and their user agent is read instead.
 */
export async function readPlatform(browser: PlatformSource): Promise<DetectedPlatform> {
    const stated = browser.userAgentData
    let processor: { architecture?: string; bitness?: string } = {}
    if (stated?.getHighEntropyValues) {
        try {
            processor = await stated.getHighEntropyValues(['architecture', 'bitness'])
        } catch {
            // A page may be refused these (a permissions policy, a privacy setting). The platform
            // is then read without them, as it is in a browser that never states them.
        }
    }
    return detectPlatform({ userAgent: browser.userAgent, platform: stated?.platform, ...processor })
}
