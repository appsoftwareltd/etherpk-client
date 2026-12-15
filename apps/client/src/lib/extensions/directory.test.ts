import { describe, expect, it, vi } from 'vitest'

import { createPersonSettings } from '#lib/person-settings/person-settings.js'

import type { CatalogueEntry } from './catalogue'
import { agreementOf, recordAgreement } from './consent'
import { NeedsAgreement, NeedsBrowser, createExtensionDirectory } from './directory'
import { type DirectoryExtension, type DirectoryRelease, releaseBase } from './directory-format'
import { createExtensionHost } from './host'
import { createInstalledExtensions } from './installed'
import { INSTALLED_SETTING_VALUE, installedIds, installedSettingKey } from './installed-sync'
import { createExtensionSwitches } from './switches'
import { fakeClientServices, fakeGraphServices, memoryStorage } from './testing'

// Installing from the Extension Directory in the browser, over a real host, with the Client's
// server answered by a fake fetch. Every name here is invented.

const integrity = (fill: string) => `sha512-${fill.repeat(86)}==`
const release = (version: string, fill = 'A'): DirectoryRelease => ({ version, integrity: integrity(fill), minClientVersion: '0.9.0' })

const orchard: DirectoryExtension = {
    id: 'orchard',
    displayName: 'Orchard',
    publisher: 'example',
    description: 'Trees in rows.',
    repository: 'https://github.com/example/etherpk-extension-orchard',
    license: 'MIT',
    package: '@example/etherpk-extension-orchard',
    releases: [release('1.1.0', 'B'), release('1.0.0')],
}

/** A release's package.json. It runs in frames, as every first install from the Directory must. */
function packageJson(version: string, id = 'orchard') {
    return { name: '@example/etherpk-extension-orchard', version, etherpk: { id, displayName: 'Orchard', publisher: 'example', minClientVersion: '0.9.0', main: './dist/main.js', isolation: 'frames' } }
}

/** A release's package.json from before extensions ran in frames: it runs in the page. */
function pagePackage(version: string) {
    const { isolation: _frames, ...etherpk } = packageJson(version).etherpk
    return { ...packageJson(version), etherpk }
}

function setUp(answers: Record<string, () => Response> = {}, builtIns: CatalogueEntry[] = []) {
    const storage = memoryStorage()
    const activate = vi.fn()
    const host = createExtensionHost({
        catalogue: { extensions: builtIns, broken: [] },
        client: fakeClientServices(storage),
        switches: createExtensionSwitches(storage),
        importModule: async () => ({ activate }),
        // The Client's own module for frames, standing in: it runs `activate`, and the hidden frame then says the code ran.
        framed: (_entry, report) => ({
            activate(context) {
                activate(context)
                queueMicrotask(() => report.started())
            },
        }),
    })
    const installed = createInstalledExtensions(storage)
    const requests: string[] = []
    const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = String(input)
        requests.push(url)
        const answer = answers[url]
        if (answer) return answer()
        if (url === `${releaseBase('orchard', integrity('A'))}package.json`) return Response.json(packageJson('1.0.0'))
        if (url === `${releaseBase('orchard', integrity('B'))}package.json`) return Response.json(packageJson('1.1.0'))
        return new Response('missing', { status: 404 })
    }) as typeof fetch
    const settings = createPersonSettings(() => storage)
    const directory = createExtensionDirectory({ host, installed, settings, clientVersion: '0.9.6', fetch: fakeFetch, storage, now: () => 5_000 })
    return { host, installed, directory, requests, activate, storage, settings }
}

describe('the Extension Directory in a Native App', () => {
    const STORE = 'https://app.example.test'

    /** A directory as a Native App has it: releases from a Release Store on another origin, in frames only, with no sign-in. */
    function inApp(answers: Record<string, () => Response> = {}, extra: { forgetRelease?: (id: string, key: string) => void } = {}) {
        const base = setUp()
        const requests: string[] = []
        const fakeFetch = (async (input: RequestInfo | URL) => {
            const url = String(input)
            requests.push(url)
            const answer = answers[url]
            if (answer) return answer()
            if (url === `${STORE}/api/extensions/directory`) return Response.json({ state: 'ok', listing: { version: 1, extensions: [orchard] } })
            if (url === `${STORE}${releaseBase('orchard', integrity('A'))}package.json`) return Response.json(packageJson('1.0.0'))
            if (url === `${STORE}${releaseBase('orchard', integrity('B'))}package.json`) return Response.json(packageJson('1.1.0'))
            return new Response('missing', { status: 404 })
        }) as typeof fetch
        const directory = createExtensionDirectory({
            host: base.host, installed: base.installed, settings: base.settings, clientVersion: '0.9.6', fetch: fakeFetch, storage: base.storage,
            releaseStore: STORE, nativeApp: true, ...extra,
        })
        return { ...base, directory, requests }
    }

    it('is off with no Release Store, and asks no server for a list', async () => {
        const { host, installed, settings, requests } = setUp()
        const fetchNothing = (async (input: RequestInfo | URL) => {
            requests.push(String(input))
            return new Response(null, { status: 404 })
        }) as typeof fetch
        const directory = createExtensionDirectory({ host, installed, settings, clientVersion: '0.9.6', fetch: fetchNothing, releaseStore: null, nativeApp: true })
        expect(await directory.load()).toEqual({ state: 'off' })
        expect(await directory.load(undefined, { fresh: true })).toEqual({ state: 'off' })
        expect(requests).toEqual([])
    })

    it('reads the list and a release from its deployment\u2019s Release Store', async () => {
        const { directory, requests, installed, activate, host } = inApp()
        await host.start(fakeGraphServices().services)
        expect(await directory.load()).toEqual({ state: 'ok', listing: { version: 1, extensions: [orchard] } })
        await directory.install(orchard, release('1.0.0'))
        expect(requests).toEqual([`${STORE}/api/extensions/directory`, `${STORE}${releaseBase('orchard', integrity('A'))}package.json`])
        expect(installed.list().map((kept) => kept.version)).toEqual(['1.0.0'])
        expect(activate).toHaveBeenCalledTimes(1)
    })

    it('says the Release Store could not be reached when the app is offline', async () => {
        const { directory, host, installed, settings } = inApp()
        const offline = createExtensionDirectory({ host, installed, settings, clientVersion: '0.9.6', fetch: (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch, releaseStore: STORE, nativeApp: true })
        await expect(offline.install(orchard, release('1.0.0'))).rejects.toThrow(/could not be reached/)
        expect(directory).toBeDefined()
    })

    it('refuses a release that asks to sign in to another service, saying it needs EtherPK in a browser', async () => {
        const first = `${STORE}${releaseBase('orchard', integrity('A'))}package.json`
        const signsIn = { ...packageJson('1.0.0'), etherpk: { ...packageJson('1.0.0').etherpk, permissions: ['sign-in'], hosts: ['https://accounts.example.com'] } }
        const { directory, installed } = inApp({ [first]: () => Response.json(signsIn) })
        await expect(directory.asks(orchard, release('1.0.0'))).rejects.toThrow('Orchard signs in to another service, which the EtherPK apps can\u2019t do yet. Use it in EtherPK in a browser.')
        await expect(directory.install(orchard, release('1.0.0'))).rejects.toThrow(NeedsBrowser)
        expect(installed.list()).toEqual([])
    })

    it('forgets the files of a release it replaces or removes, and no other', async () => {
        const forgotten: string[] = []
        const { directory } = inApp({}, { forgetRelease: (id, key) => forgotten.push(`${id}/${key}`) })
        await directory.install(orchard, release('1.0.0'))
        expect(forgotten).toEqual([])
        await directory.installRelease(orchard, release('1.1.0', 'B'))
        expect(forgotten).toEqual([`orchard/${releaseBase('orchard', integrity('A')).split('/')[3]}`])
        directory.remove('orchard')
        expect(forgotten).toEqual([`orchard/${releaseBase('orchard', integrity('A')).split('/')[3]}`, `orchard/${releaseBase('orchard', integrity('B')).split('/')[3]}`])
    })
})

describe('the Extension Directory in the browser', () => {
    it("reads the list as the Client's server gives it, or says why it cannot", async () => {
        const listing = { state: 'ok', listing: { version: 1, extensions: [orchard] } }
        const { directory } = setUp({ '/api/extensions/directory': () => Response.json(listing) })
        expect(await directory.load()).toEqual(listing)
        const down = setUp({ '/api/extensions/directory': () => Response.json({ message: 'The server is restarting.' }, { status: 503 }) })
        expect(await down.directory.load()).toEqual({ state: 'unavailable', error: 'The server is restarting.' })
    })

    it('asks the server to read the list again now, for Refresh', async () => {
        const listing = { state: 'ok', listing: { version: 1, extensions: [orchard] } }
        const { directory, requests } = setUp({ '/api/extensions/directory?fresh=1': () => Response.json(listing) })
        expect(await directory.load(undefined, { fresh: true })).toEqual(listing)
        expect(requests).toEqual(['/api/extensions/directory?fresh=1'])
    })

    it('installs a listed release: fetched from its own address, kept on the device, started in the open graph, and the person’s', async () => {
        const { host, installed, directory, requests, activate, settings } = setUp()
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        expect(requests).toContain(`${releaseBase('orchard', integrity('A'))}package.json`)
        expect(installed.list()).toEqual([{ id: 'orchard', version: '1.0.0', integrity: integrity('A'), packageJson: packageJson('1.0.0') }])
        expect(host.status('orchard')).toEqual({ state: 'running' })
        expect(activate).toHaveBeenCalledTimes(1)
        // In the person's settings, so it follows them to their other devices.
        expect(installedIds(settings)).toEqual(['orchard'])
    })

    it("says why, and keeps nothing, when the Client's server refuses the release", async () => {
        const refused = `${releaseBase('orchard', integrity('A'))}package.json`
        const { installed, directory, settings } = setUp({ [refused]: () => Response.json({ message: 'The package downloaded for it is not the one the Extension Directory lists.' }, { status: 502 }) })
        await expect(directory.install(orchard, release('1.0.0'))).rejects.toThrow('The package downloaded for it is not the one the Extension Directory lists.')
        expect(installed.list()).toEqual([])
        expect(installedIds(settings)).toEqual([])
    })

    it('refuses a package that is not the release listed, and an id an extension that comes with EtherPK has', async () => {
        const wrong = `${releaseBase('orchard', integrity('A'))}package.json`
        const { directory, installed } = setUp({ [wrong]: () => Response.json(packageJson('1.0.0', 'garden')) })
        await expect(directory.install(orchard, release('1.0.0'))).rejects.toThrow(/"garden", not "orchard"/)
        expect(installed.list()).toEqual([])

        const builtIn: CatalogueEntry = { id: 'orchard', source: 'compiled-in', module: { activate: () => {} }, package: { name: 'orchard', version: '0.9.6', manifest: { id: 'orchard', displayName: 'Orchard', publisher: 'App Software', main: './src/extension.ts' } } }
        await expect(setUp({}, [builtIn]).directory.install(orchard, release('1.0.0'))).rejects.toThrow(/comes with EtherPK/)
    })

    it('replaces an installed release with another at once, saying when', async () => {
        const { host, installed, directory } = setUp()
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        await directory.installRelease(orchard, release('1.1.0', 'B'))
        expect(installed.list()).toMatchObject([{ version: '1.1.0', updatedAt: 5_000 }])
        expect(host.catalogue.extensions.find((entry) => entry.id === 'orchard')?.installed?.version).toBe('1.1.0')
        expect(host.status('orchard')).toEqual({ state: 'running' })
    })

    it('stages a newer release, checked and fetched, leaving the running one running', async () => {
        const { host, installed, directory, requests } = setUp()
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        await directory.stageRelease(orchard, release('1.1.0', 'B'))
        expect(requests).toContain(`${releaseBase('orchard', integrity('B'))}package.json`)
        expect(installed.list()).toMatchObject([{ version: '1.0.0', next: { version: '1.1.0', integrity: integrity('B') } }])
        expect(host.catalogue.extensions.find((entry) => entry.id === 'orchard')?.installed?.version).toBe('1.0.0')
    })

    it('removes an extension: stopped, forgotten, what it kept on the device cleared, and no longer the person’s', async () => {
        const { host, installed, directory, storage, settings } = setUp()
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        storage.setItem('etherpk-extension-data:orchard:trees', '12')
        storage.setItem('etherpk-extension-data:garden:beds', '3')
        // A key of the Client's own of the same shape as an older extension key is never the extension's.
        storage.setItem('etherpk-orchard:trees', '7')
        directory.remove('orchard')
        expect(installed.list()).toEqual([])
        expect(host.catalogue.extensions.map((entry) => entry.id)).not.toContain('orchard')
        expect(storage.getItem('etherpk-extension-data:orchard:trees')).toBeNull()
        expect(storage.getItem('etherpk-extension-data:garden:beds')).toBe('3')
        expect(storage.getItem('etherpk-orchard:trees')).toBe('7')
        expect(installedIds(settings)).toEqual([])
    })

    it('clears the records the extension kept with the person, on every device, and keeps the person’s answers to its settings', async () => {
        const { host, directory, settings } = setUp()
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        settings.set('extension-data.orchard.accounts', '["gardener@example.com"]')
        settings.set('extension-data.orchard.calendars', '{}')
        settings.set('extension-data.garden.beds', '3')
        settings.set('extension.orchard.client-id', 'orchard-client')
        directory.remove('orchard')
        expect(settings.keys('extension-data.')).toEqual(['extension-data.garden.beds'])
        expect(settings.get('extension.orchard.client-id')).toBe('orchard-client')
        // Cleared rather than forgotten, so the clearing reaches the person's other devices.
        expect(settings.merge('https://sync.example a1', {})).toMatchObject({ 'extension-data.orchard.accounts': { value: null } })
    })

    it('stops an extension on this device alone, keeping what it holds when asked to', async () => {
        const { host, installed, directory, storage, settings } = setUp()
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        storage.setItem('etherpk-orchard:trees', '12')
        directory.removeFromDevice('orchard', { clearStorage: false })
        expect(installed.list()).toEqual([])
        expect(host.catalogue.extensions.map((entry) => entry.id)).not.toContain('orchard')
        expect(storage.getItem('etherpk-orchard:trees')).toBe('12')
        // Still the person's: it comes back when a release this Client can run is listed.
        expect(installedIds(settings)).toEqual(['orchard'])
    })

    it('only forgets a release whose id is now one of the Client’s own extensions, which keeps running with what it holds', async () => {
        // An extension the Directory listed that later came with EtherPK: the device still holds
        // the release it installed, and taking that off the device must not stop the built-in.
        const builtIn: CatalogueEntry = { id: 'orchard', source: 'compiled-in', module: { activate: () => {} }, package: { name: 'orchard', version: '0.9.6', manifest: { id: 'orchard', displayName: 'Orchard', publisher: 'App Software', main: './src/extension.ts' } } }
        const { host, installed, directory, storage } = setUp({}, [builtIn])
        await host.start(fakeGraphServices().services)
        installed.put({ id: 'orchard', version: '1.0.0', integrity: integrity('A'), packageJson: packageJson('1.0.0') })
        storage.setItem('etherpk-orchard:trees', '12')
        directory.removeFromDevice('orchard', { clearStorage: true })
        expect(installed.list()).toEqual([])
        expect(host.catalogue.extensions).toEqual([builtIn])
        expect(storage.getItem('etherpk-orchard:trees')).toBe('12')
    })
})

describe('what a person agrees to when they install', () => {
    /** A package that runs in frames, naming `hosts` and `permissions`. */
    const framed = (version: string, hosts: string[] = [], permissions: string[] = []) => {
        const made = packageJson(version)
        return { ...made, etherpk: { ...made.etherpk, isolation: 'frames', hosts, permissions } }
    }
    const first = `${releaseBase('orchard', integrity('A'))}package.json`
    const second = `${releaseBase('orchard', integrity('B'))}package.json`

    it('says what a listed release asks for, before anything of it is installed', async () => {
        const { directory, installed, settings } = setUp({ [first]: () => Response.json(framed('1.0.0', ['https://a.example.com'], ['documents.read'])) })
        expect(await directory.asks(orchard, release('1.0.0'))).toEqual({ hosts: ['https://a.example.com'], permissions: ['documents.read'] })
        expect(installed.list()).toEqual([])
        expect(installedIds(settings)).toEqual([])
        // A release that runs in the page asks for nothing it could be given, whoever holds the extension.
        const inPage = setUp({ [first]: () => Response.json(pagePackage('1.0.0')) })
        await expect(inPage.directory.asks(orchard, release('1.0.0'))).rejects.toThrow('must run in frames')
        inPage.settings.set(installedSettingKey('orchard'), INSTALLED_SETTING_VALUE)
        await expect(inPage.directory.asks(orchard, release('1.0.0'))).rejects.toThrow('must run in frames')
    })

    it('says why, when what a release asks for cannot be read', async () => {
        const { directory } = setUp({ [first]: () => Response.json({ message: 'The package registry could not be reached.' }, { status: 502 }) })
        await expect(directory.asks(orchard, release('1.0.0'))).rejects.toThrow('The package registry could not be reached.')
    })

    it('records what the installed release asks for as what the person agreed to', async () => {
        const { directory, settings } = setUp({ [first]: () => Response.json(framed('1.0.0', ['https://a.example.com'], ['documents.read'])) })
        await directory.install(orchard, release('1.0.0'))
        expect(agreementOf(settings, 'orchard')).toEqual({ hosts: ['https://a.example.com'], permissions: ['documents.read'] })
    })

    it('records nothing when the install fails', async () => {
        const { directory, settings } = setUp({ [first]: () => new Response('down', { status: 500 }) })
        await expect(directory.install(orchard, release('1.0.0'))).rejects.toThrow()
        expect(settings.get('extensions.agreed.orchard')).toBeUndefined()
    })

    it('brings in a newer release that asks for the same or less, without asking', async () => {
        const { directory, installed, settings } = setUp({
            [first]: () => Response.json(framed('1.0.0', ['https://a.example.com', 'https://b.example.com'], ['documents.read'])),
            [second]: () => Response.json(framed('1.1.0', ['https://a.example.com'], ['documents.read'])),
        })
        await directory.install(orchard, release('1.0.0'))
        await directory.stageRelease(orchard, release('1.1.0', 'B'))
        expect(installed.list()[0].next?.version).toBe('1.1.0')
        // What was agreed stays as it was: a later release may ask for the second host again.
        expect(agreementOf(settings, 'orchard')).toEqual({ hosts: ['https://a.example.com', 'https://b.example.com'], permissions: ['documents.read'] })
    })

    it('neither stages nor installs a release that asks for more, and says what it adds', async () => {
        const { host, directory, installed } = setUp({
            [first]: () => Response.json(framed('1.0.0', ['https://a.example.com'], ['documents.read'])),
            [second]: () => Response.json(framed('1.1.0', ['https://a.example.com', 'https://b.example.com'], ['documents.read', 'sign-in'])),
        })
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        for (const attempt of [() => directory.stageRelease(orchard, release('1.1.0', 'B')), () => directory.installRelease(orchard, release('1.1.0', 'B'))]) {
            const refused = await attempt().then(
                () => null,
                (error: unknown) => error,
            )
            expect(refused).toBeInstanceOf(NeedsAgreement)
            expect((refused as NeedsAgreement).version).toBe('1.1.0')
            expect((refused as NeedsAgreement).added).toEqual({ hosts: ['https://b.example.com'], permissions: ['sign-in'] })
        }
        expect(installed.list()).toMatchObject([{ version: '1.0.0' }])
        expect(installed.list()[0].next).toBeUndefined()
        expect(host.catalogue.extensions.find((entry) => entry.id === 'orchard')?.installed?.version).toBe('1.0.0')
    })

    it('installs the release that asks for more once the person agrees, and records it', async () => {
        const { host, directory, installed, settings } = setUp({
            [first]: () => Response.json(framed('1.0.0', ['https://a.example.com'])),
            [second]: () => Response.json(framed('1.1.0', ['https://a.example.com', 'https://b.example.com'])),
        })
        await host.start(fakeGraphServices().services)
        await directory.install(orchard, release('1.0.0'))
        await directory.install(orchard, release('1.1.0', 'B'))
        expect(installed.list()).toMatchObject([{ version: '1.1.0' }])
        expect(agreementOf(settings, 'orchard')).toEqual({ hosts: ['https://a.example.com', 'https://b.example.com'], permissions: [] })
    })

    it('asks before a release in frames takes the place of one that ran in the page, whatever that one was agreed under', async () => {
        const { directory, settings, installed, host } = setUp({ [second]: () => Response.json(framed('1.1.0', ['https://a.example.com'], ['documents.read'])) })
        // Installed when every release ran in the page, on a Client that recorded no agreement or "everything". The
        // device still holds that release, which this Client refused as it started.
        settings.set(installedSettingKey('orchard'), INSTALLED_SETTING_VALUE)
        installed.put({ id: 'orchard', version: '1.0.0', integrity: integrity('A'), packageJson: pagePackage('1.0.0') })
        await host.start(fakeGraphServices().services)
        for (const recorded of [undefined, 'everything']) {
            if (recorded) settings.set('extensions.agreed.orchard', recorded)
            const refused = await directory.installRelease(orchard, release('1.1.0', 'B')).then(
                () => null,
                (error: unknown) => error,
            )
            expect((refused as NeedsAgreement).added).toEqual({ hosts: ['https://a.example.com'], permissions: ['documents.read'] })
            expect(installed.list().map((kept) => kept.version)).toEqual(['1.0.0'])
        }
        // The person agrees, as Update in Settings does: it runs, and what it asks for is what was agreed.
        await directory.install(orchard, release('1.1.0', 'B'))
        expect(host.status('orchard')).toEqual({ state: 'running' })
        expect(agreementOf(settings, 'orchard')).toEqual({ hosts: ['https://a.example.com'], permissions: ['documents.read'] })
    })

    it('takes a release in frames that asks for nothing in place of one that ran in the page, without asking', async () => {
        const { directory, settings, installed } = setUp({ [second]: () => Response.json(framed('1.1.0')) })
        settings.set(installedSettingKey('orchard'), INSTALLED_SETTING_VALUE)
        installed.put({ id: 'orchard', version: '1.0.0', integrity: integrity('A'), packageJson: pagePackage('1.0.0') })
        await directory.installRelease(orchard, release('1.1.0', 'B'))
        expect(installed.list().map((kept) => kept.version)).toEqual(['1.1.0'])
    })

    it('never takes a release in the page in place of one in frames, even when the person agrees', async () => {
        const { directory, settings, installed } = setUp({ [first]: () => Response.json(framed('1.0.0')), [second]: () => Response.json(pagePackage('1.1.0')) })
        await directory.install(orchard, release('1.0.0'))
        await expect(directory.installRelease(orchard, release('1.1.0', 'B'))).rejects.toThrow('must run in frames')
        await expect(directory.install(orchard, release('1.1.0', 'B'))).rejects.toThrow('must run in frames')
        expect(agreementOf(settings, 'orchard')).toEqual({ hosts: [], permissions: [] })
        expect(installed.list().map((kept) => kept.version)).toEqual(['1.0.0'])
    })

    it('installs no release that runs in the page, for a person who does not hold the extension or one who does', async () => {
        const { directory, installed, settings } = setUp({ [first]: () => Response.json(pagePackage('1.0.0')) })
        await expect(directory.install(orchard, release('1.0.0'))).rejects.toThrow('an extension that does not come with EtherPK must run in frames')
        expect(installed.list()).toEqual([])
        expect(installedIds(settings)).toEqual([])
        // Installed on another device when its releases ran in the page: this device does not bring that release in.
        settings.set(installedSettingKey('orchard'), INSTALLED_SETTING_VALUE)
        await expect(directory.installRelease(orchard, release('1.0.0'))).rejects.toThrow('must run in frames')
        await expect(directory.stageRelease(orchard, release('1.0.0'))).rejects.toThrow('must run in frames')
        expect(installed.list()).toEqual([])
    })

    it('forgets what was agreed when the person removes the extension', async () => {
        const { directory, settings } = setUp({ [first]: () => Response.json(framed('1.0.0', ['https://a.example.com'])) })
        await directory.install(orchard, release('1.0.0'))
        directory.remove('orchard')
        expect(settings.get('extensions.agreed.orchard')).toBeUndefined()
        // Installed again, it is asked for again: nothing agreed before counts.
        recordAgreement(settings, 'orchard', null)
        expect(agreementOf(settings, 'orchard')).toEqual({ hosts: [], permissions: [] })
    })
})
