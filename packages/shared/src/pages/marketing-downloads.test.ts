import { describe, expect, it } from 'vitest'

import {
    GOOGLE_PLAY_URL,
    INSTALLERS,
    INSTALL_OFFERS,
    detectPlatform,
    readPlatform,
    type DetectedPlatform,
} from './marketing-downloads'

const CHROME = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'

describe('the installers a release carries', () => {
    it('links each file of the newest release, and the steps that install it', () => {
        const latest = 'https://github.com/appsoftwareltd/etherpk-client/releases/latest/download'
        const steps = 'https://docs.etherpk.com/etherpk-apps-for-windows-linux-and-android'
        expect(INSTALLERS.windows).toMatchObject({ file: 'EtherPK-windows-x64.exe', href: `${latest}/EtherPK-windows-x64.exe`, stepsHref: `${steps}#install-on-windows` })
        expect(INSTALLERS.linux_appimage).toMatchObject({ file: 'EtherPK-linux-x64.AppImage', href: `${latest}/EtherPK-linux-x64.AppImage`, stepsHref: `${steps}#install-on-linux` })
        expect(INSTALLERS.linux_deb).toMatchObject({ file: 'EtherPK-linux-x64.deb', href: `${latest}/EtherPK-linux-x64.deb`, stepsHref: `${steps}#install-on-linux` })
        expect(INSTALLERS.android_apk).toMatchObject({ file: 'EtherPK-android.apk', href: `${latest}/EtherPK-android.apk`, stepsHref: `${steps}#install-on-android` })
    })

    it('names the app on Google Play by its package', () => {
        expect(GOOGLE_PLAY_URL).toBe('https://play.google.com/store/apps/details?id=com.etherpk.app')
    })
})

describe('what each platform is offered', () => {
    it('Windows gets the installer and nothing to choose', () => {
        expect(INSTALL_OFFERS.windows.primary).toEqual({ kind: 'file', action: 'install_windows', installer: INSTALLERS.windows })
        expect(INSTALL_OFFERS.windows.label).toBe('Install for Windows')
        expect(INSTALL_OFFERS.windows.more).toEqual([])
    })

    it('Linux gets the AppImage, with both formats to choose from', () => {
        expect(INSTALL_OFFERS.linux.primary).toEqual({ kind: 'file', action: 'install_linux_appimage', installer: INSTALLERS.linux_appimage })
        expect(INSTALL_OFFERS.linux.more.map((choice) => [choice.label, choice.target.action])).toEqual([
            ['.AppImage (any distribution)', 'install_linux_appimage'],
            ['.deb (Debian, Ubuntu)', 'install_linux_deb'],
        ])
    })

    it('Android gets Google Play, with the file as the other choice', () => {
        expect(INSTALL_OFFERS.android.primary).toEqual({ kind: 'store', action: 'install_android_play', href: GOOGLE_PLAY_URL })
        expect(INSTALL_OFFERS.android.more.map((choice) => [choice.label, choice.target.action])).toEqual([
            ['Download .apk (includes Agent Chat)', 'install_android_apk'],
        ])
    })
})

describe('reading the platform from what a browser says', () => {
    const cases: [string, string, DetectedPlatform][] = [
        ['Chrome on Windows', `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`, 'windows'],
        ['Firefox on Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0', 'windows'],
        // The apps need Windows 10: an older Windows has no installer to offer.
        ['Windows 7', `Mozilla/5.0 (Windows NT 6.1; Win64; x64) ${CHROME}`, 'other'],
        ['Chrome on Linux', `Mozilla/5.0 (X11; Linux x86_64) ${CHROME}`, 'linux'],
        ['Firefox on Linux', 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'linux'],
        // The Linux installers are x64 only.
        ['Firefox on ARM Linux', 'Mozilla/5.0 (X11; Linux aarch64; rv:140.0) Gecko/20100101 Firefox/140.0', 'other'],
        ['Firefox on 32-bit Linux', 'Mozilla/5.0 (X11; Linux i686; rv:115.0) Gecko/20100101 Firefox/115.0', 'other'],
        // An Android browser names Linux too, and is not a Linux desktop.
        ['Chrome on Android', `Mozilla/5.0 (Linux; Android 10; K) ${CHROME.replace('Safari', 'Mobile Safari')}`, 'android'],
        ['Firefox on Android', 'Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0', 'android'],
        // A Chromebook installs Android apps from Google Play.
        ['ChromeOS', `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${CHROME}`, 'android'],
        ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 'apple'],
        ['Safari on an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 'apple'],
        ['Safari on an iPad', 'Mozilla/5.0 (iPad; CPU OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 'apple'],
        ['FreeBSD', 'Mozilla/5.0 (X11; FreeBSD amd64; rv:140.0) Gecko/20100101 Firefox/140.0', 'other'],
        ['nothing at all', '', 'other'],
    ]
    for (const [name, userAgent, expected] of cases) {
        it(`${name} is ${expected}`, () => {
            expect(detectPlatform({ userAgent })).toBe(expected)
        })
    }

    it('takes the platform the browser states over the one its user agent names', () => {
        // Chrome's user agent on ARM Linux is the fixed "Linux x86_64": only the hints tell.
        const userAgent = `Mozilla/5.0 (X11; Linux x86_64) ${CHROME}`
        expect(detectPlatform({ userAgent, platform: 'Linux', architecture: 'arm', bitness: '64' })).toBe('other')
        expect(detectPlatform({ userAgent, platform: 'Linux', architecture: 'x86', bitness: '64' })).toBe('linux')
        expect(detectPlatform({ userAgent, platform: 'Linux', architecture: 'x86', bitness: '32' })).toBe('other')
        expect(detectPlatform({ userAgent, platform: 'Chrome OS' })).toBe('android')
        expect(detectPlatform({ userAgent, platform: 'Android' })).toBe('android')
        expect(detectPlatform({ userAgent, platform: 'macOS' })).toBe('apple')
        expect(detectPlatform({ userAgent, platform: 'Windows' })).toBe('windows')
    })

    it('falls back to the user agent when the stated platform is empty or unknown', () => {
        const userAgent = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`
        expect(detectPlatform({ userAgent, platform: '' })).toBe('windows')
        expect(detectPlatform({ userAgent, platform: 'Fuchsia' })).toBe('windows')
    })
})

/**
 * The rules above, checked over every user agent a small grammar can write: each system token,
 * with each processor token, in each browser, with and without each stated platform. This package
 * has no fast-check, and the space is small enough to walk whole, which beats sampling it.
 */
describe('reading the platform, over every combination', () => {
    const SYSTEMS = ['Windows NT 10.0', 'Windows NT 6.1', 'X11; Linux', 'Linux; Android 14', 'Android 15; Mobile', 'X11; CrOS', 'Macintosh; Intel Mac OS X 10_15_7', 'iPhone; CPU iPhone OS 18_5 like Mac OS X', 'iPad; CPU OS 18_5 like Mac OS X', 'X11; FreeBSD', 'PlayStation 5', '']
    const PROCESSORS = ['x86_64', 'Win64; x64', 'aarch64', 'armv7l', 'arm64', 'i686', 'amd64', '']
    const BROWSERS = [CHROME, 'Gecko/20100101 Firefox/140.0', 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', '']
    const STATED = [undefined, '', 'Windows', 'Linux', 'Android', 'Chrome OS', 'macOS', 'iOS', 'Fuchsia']
    const ARCHITECTURES = [undefined, '', 'x86', 'arm']
    const OUTCOMES: DetectedPlatform[] = ['windows', 'linux', 'android', 'apple', 'other']

    function* everyBrowser() {
        for (const system of SYSTEMS) for (const processor of PROCESSORS) for (const browser of BROWSERS) {
            const userAgent = `Mozilla/5.0 (${[system, processor].filter(Boolean).join('; ')}) ${browser}`.trim()
            for (const platform of STATED) for (const architecture of ARCHITECTURES) {
                yield { system, processor, userAgent, platform, architecture }
            }
        }
    }

    it('always answers with one of the five, and the same one each time', () => {
        let walked = 0
        for (const { userAgent, platform, architecture } of everyBrowser()) {
            const answer = detectPlatform({ userAgent, platform, architecture })
            expect(OUTCOMES, userAgent).toContain(answer)
            expect(detectPlatform({ userAgent, platform, architecture }), userAgent).toBe(answer)
            walked++
        }
        expect(walked).toBe(SYSTEMS.length * PROCESSORS.length * BROWSERS.length * STATED.length * ARCHITECTURES.length)
    })

    it('never offers an installer on a Mac, an iPhone or an iPad', () => {
        for (const { system, userAgent, platform, architecture } of everyBrowser()) {
            const statedApple = platform === 'macOS' || platform === 'iOS'
            const namedApple = /Mac OS X|iPhone|iPad/.test(system) && !['Windows', 'Linux', 'Android', 'Chrome OS'].includes(platform ?? '')
            if (statedApple || namedApple) expect(detectPlatform({ userAgent, platform, architecture }), `${userAgent} / ${platform}`).toBe('apple')
        }
    })

    it('never takes an Android device or a Chromebook for a Linux desktop', () => {
        for (const { system, userAgent, platform, architecture } of everyBrowser()) {
            const android = platform === 'Android' || platform === 'Chrome OS'
                || (/Android|CrOS/.test(system) && !['Windows', 'Linux', 'macOS', 'iOS'].includes(platform ?? ''))
            if (android) expect(detectPlatform({ userAgent, platform, architecture }), `${userAgent} / ${platform}`).toBe('android')
        }
    })

    it('never offers the x64 Linux installers to an ARM or a 32-bit processor', () => {
        for (const { processor, userAgent, platform, architecture } of everyBrowser()) {
            const answer = detectPlatform({ userAgent, platform, architecture })
            if (answer !== 'linux') continue
            expect(architecture, userAgent).not.toBe('arm')
            // A stated x86 processor outranks the user agent, which Chrome no longer keeps true.
            if (architecture !== 'x86') expect(processor, userAgent).not.toMatch(/aarch64|arm|i686/)
        }
    })

    it('offers Linux only where Linux is named or stated', () => {
        for (const { system, userAgent, platform, architecture } of everyBrowser()) {
            if (detectPlatform({ userAgent, platform, architecture }) !== 'linux') continue
            expect(platform === 'Linux' || /Linux/.test(system), `${userAgent} / ${platform}`).toBe(true)
        }
    })
})

describe('reading the platform from a browser', () => {
    const userAgent = `Mozilla/5.0 (X11; Linux x86_64) ${CHROME}`

    it('asks the browser for its processor where it can say', async () => {
        const asked: string[][] = []
        const browser = {
            userAgent,
            userAgentData: {
                platform: 'Linux',
                getHighEntropyValues: async (hints: string[]) => {
                    asked.push(hints)
                    return { architecture: 'arm', bitness: '64' }
                },
            },
        }
        expect(await readPlatform(browser)).toBe('other')
        expect(asked).toEqual([['architecture', 'bitness']])
    })

    it('reads the user agent where the browser states nothing more', async () => {
        expect(await readPlatform({ userAgent })).toBe('linux')
    })

    it('still answers when the browser refuses to say its processor', async () => {
        const browser = {
            userAgent,
            userAgentData: { platform: 'Linux', getHighEntropyValues: async () => { throw new Error('refused') } },
        }
        expect(await readPlatform(browser)).toBe('linux')
    })
})
