/**
 * The Extension Directory in the browser (ADR 0123): its list, as the Client's server read it, and
 * putting a release on this device, staging a newer one, and taking one away.
 *
 * Fetching a release asks the Client's server for its package.json at the release's own address
 * (`/extensions/<id>/<key>/`). That request is what makes the server fetch the release from the
 * package registry and check it against the hash the directory lists, so a release that fails the
 * check is never installed: its message is what the person is told. The package is then read and
 * checked as a built-in is (`admitInstalled`), kept on the device, and started in the open graph.
 *
 * Installing and removing are the person's, so they also go into the person's settings, which
 * follow them to their other devices (installed-sync.ts). What the device does to keep in step with
 * those settings (`installRelease`, `stageRelease`, `removeFromDevice`) touches this device alone.
 */
import type { ExtensionManifest } from '@appsoftwareltd/etherpk-extension-api'

import { extensionDataKey, type PersonSettings } from '#lib/person-settings/person-settings.js'

import { type Catalogue, admitInstalled } from './catalogue'
import { type DirectoryExtension, type DirectoryListing, type DirectoryRelease, releaseBase, releaseKey } from './directory-format'
import type { ExtensionHost } from './host'
import { NeedsAgreement, type ReleaseAsk, addedBy, agreementOf, askOf, recordAgreement } from './consent'
import type { InstalledExtensions, ReleaseRecord } from './installed'
import { INSTALLED_SETTING_VALUE, installedSettingKey } from './installed-sync'
import { installedStoragePrefix } from './scoped-context'

export { NeedsAgreement }

/**
 * A release this Native App cannot run yet, though a browser can: one that signs in to another service
 * (ADR 0243, decision 7). It says so, and there is nothing to try again.
 */
export class NeedsBrowser extends Error {
    override readonly name = 'NeedsBrowser'
}

export type DirectoryState = { state: 'off' } | { state: 'ok'; listing: DirectoryListing } | { state: 'unavailable'; error: string }

export interface ExtensionDirectory {
    readonly clientVersion: string
    /** The list as the Client's server last read it, or, with `fresh`, as it reads it now (Refresh). */
    load(signal?: AbortSignal, options?: { fresh?: boolean }): Promise<DirectoryState>
    /** What a listed release asks for, read from its package before anything of it is installed. Throws, saying why, when it cannot be read. */
    asks(extension: DirectoryExtension, release: DirectoryRelease): Promise<ReleaseAsk>
    /**
     * The person installs a listed release, or agrees to one that asks for more than they agreed
     * to before: on this device, in their settings, and with what it asks for recorded as agreed.
     * Throws, saying why, when it cannot.
     */
    install(extension: DirectoryExtension, release: DirectoryRelease): Promise<void>
    /**
     * The person removes an extension: from this device with what it kept, from their settings, and
     * with the records it kept with them (ADR 0140), which every device of theirs then clears.
     */
    remove(id: string): void
    /**
     * Put a listed release on this device and start it, in place of any other release of it.
     * Throws `NeedsAgreement`, changing nothing, when it asks for more than the person agreed to.
     */
    installRelease(extension: DirectoryExtension, release: DirectoryRelease): Promise<void>
    /**
     * Fetch and check a newer release of an installed extension, to run from the Client's next
     * start. Throws `NeedsAgreement`, as `installRelease` does.
     */
    stageRelease(extension: DirectoryExtension, release: DirectoryRelease): Promise<void>
    /**
     * Stop an extension and take it off this device, and with `clearStorage` what it kept here. A
     * release under the id of one of the Client's own extensions is only forgotten.
     */
    removeFromDevice(id: string, options: { clearStorage: boolean }): void
}

export interface ExtensionDirectoryOptions {
    host: ExtensionHost
    installed: InstalledExtensions
    /** The person's settings, where the extensions they installed, and the records they keep, are kept. */
    settings: Pick<PersonSettings, 'keys' | 'get' | 'set'>
    clientVersion: string
    fetch?: typeof fetch
    /** Where installed extensions keep their values (`etherpk-<id>:<key>`), cleared on removal. */
    storage?: Storage
    now?: () => number
    /**
     * The origin of the Release Store the list and releases come from (`release-store.ts`): `''`, the
     * default, for the page's own server, or null where this Client has none, as a Native App with no
     * web Client set (ADR 0243).
     */
    releaseStore?: string | null
    /** A Native App: no release that asks to sign in to another service, which the app cannot finish yet (ADR 0243). */
    nativeApp?: boolean
    /** A release's files are no longer needed on this device: kept by a Native App, which forgets them. */
    forgetRelease?: (id: string, key: string) => void
}

/** The message a refusing response carries (`{ message }`), or its status. */
async function refusal(response: Response): Promise<string> {
    try {
        const body = (await response.json()) as { message?: unknown }
        if (typeof body.message === 'string' && body.message !== '') return body.message
    } catch {
        // Not JSON: say what the status says.
    }
    return `the Client's server answered ${response.status}.`
}

export function createExtensionDirectory(options: ExtensionDirectoryOptions): ExtensionDirectory {
    const { host, installed, clientVersion, settings } = options
    const fetcher = options.fetch ?? ((input, init) => fetch(input, init))
    const now = options.now ?? Date.now
    const origin = options.releaseStore === undefined ? '' : options.releaseStore
    const nativeApp = options.nativeApp === true

    /** Forget the files of the release of `id` this device holds, when a Native App keeps them. */
    function forgetHeld(id: string) {
        const held = installed.list().find((kept) => kept.id === id)
        if (held && options.forgetRelease) options.forgetRelease(id, releaseKey(held.integrity))
    }

    /** The package.json at a release's address, from the Release Store, or why it cannot be had. */
    async function readPackageJson(base: string): Promise<unknown> {
        let response: Response
        try {
            response = await fetcher(`${origin ?? ''}${base}package.json`, { cache: 'no-cache' })
        } catch {
            throw new Error(nativeApp ? 'The Release Store could not be reached. Check your connection and try again.' : "The Client's server could not be reached. Check your connection and try again.")
        }
        if (!response.ok) throw new Error(await refusal(response))
        try {
            return await response.json()
        } catch {
            throw new Error('Its package.json could not be read.')
        }
    }

    /**
     * A sign-in window returns to the deployment's own page, which in an app has nothing to come back
     * into yet: an extension that needs one is for a browser for now (ADR 0243, decision 7).
     */
    function refuseWhatAnAppCannotRun(manifest: ExtensionManifest): void {
        if (nativeApp && (manifest.permissions ?? []).includes('sign-in')) {
            throw new NeedsBrowser(`${manifest.displayName} signs in to another service, which the EtherPK apps can\u2019t do yet. Use it in EtherPK in a browser.`)
        }
    }

    /** A listed release's package.json from the Release Store, read and checked as this Client would run it. */
    async function fetchRelease(extension: DirectoryExtension, release: DirectoryRelease) {
        const base = releaseBase(extension.id, release.integrity)
        const packageJson = await readPackageJson(base)
        const record: ReleaseRecord & { id: string } = { id: extension.id, version: release.version, integrity: release.integrity, packageJson }
        const current = host.catalogue.extensions.find((entry) => entry.id === extension.id)
        if (current && !current.installed) throw new Error(`An extension that comes with EtherPK has the id "${extension.id}".`)
        // An update is checked against the other extensions, as the release it replaces would be.
        const others: Catalogue = { extensions: host.catalogue.extensions.filter((entry) => entry.id !== extension.id), broken: [], leftOut: host.catalogue.leftOut ?? [] }
        const admitted = admitInstalled(others, { ...record, base }, clientVersion)
        if (!admitted.ok) throw new Error(admitted.errors.join(' '))
        const manifest = admitted.entry.package.manifest
        refuseWhatAnAppCannotRun(manifest)
        return { record, entry: admitted.entry, current, ask: askOf(manifest) }
    }

    /**
     * Hold a release the Client brings in by itself to what the person agreed to: throw when it
     * asks for more. A person who agreed to everything, as install said of a release in the page
     * before every Directory release ran in frames, is taken to agree to the release in frames that
     * replaces it, and later releases are held to what that one asks for.
     */
    function withinAgreement(id: string, version: string, ask: ReleaseAsk): void {
        const agreement = agreementOf(settings, id)
        const added = addedBy(ask, agreement)
        if (added) throw new NeedsAgreement(version, added)
        if (agreement === 'everything') recordAgreement(settings, id, ask)
    }

    function clearStorageOf(id: string) {
        const storage = options.storage
        if (!storage) return
        try {
            const keys: string[] = []
            for (let i = 0; i < storage.length; i++) {
                const key = storage.key(i)
                if (key?.startsWith(installedStoragePrefix(id))) keys.push(key)
            }
            for (const key of keys) storage.removeItem(key)
        } catch {
            // A browser refusing storage has nothing of it to clear.
        }
    }

    /** Keep a fetched release on this device and start it, in place of any other release of the extension. */
    async function put(id: string, { record, entry, current }: Awaited<ReturnType<typeof fetchRelease>>): Promise<void> {
        const before = installed.list().find((kept) => kept.id === id)
        if (before && before.integrity !== record.integrity) forgetHeld(id)
        if (current) host.remove(id)
        installed.put({ ...record, ...(before && before.integrity !== record.integrity ? { updatedAt: now() } : {}) })
        await host.add(entry)
    }

    const directory: ExtensionDirectory = {
        clientVersion,
        async load(signal, { fresh = false } = {}) {
            // A Native App with no Release Store to read from has no Directory.
            if (origin === null) return { state: 'off' }
            const response = await fetcher(`${origin}${fresh ? '/api/extensions/directory?fresh=1' : '/api/extensions/directory'}`, { signal, cache: 'no-store' })
            if (!response.ok) return { state: 'unavailable', error: await refusal(response) }
            return (await response.json()) as DirectoryState
        },
        async asks(extension, release) {
            return (await fetchRelease(extension, release)).ask
        },
        async install(extension, release) {
            const fetched = await fetchRelease(extension, release)
            await put(extension.id, fetched)
            // After it is on the device, so keeping in step finds nothing left to do. What the
            // release asks for is what the person agreed to by pressing Install.
            recordAgreement(settings, extension.id, fetched.ask)
            settings.set(installedSettingKey(extension.id), INSTALLED_SETTING_VALUE)
        },
        remove(id) {
            directory.removeFromDevice(id, { clearStorage: true })
            settings.set(installedSettingKey(id), null)
            recordAgreement(settings, id, null)
            // What it kept with the person, such as a sign-in to another service: no use to anyone
            // once it is gone. The person's answers to its settings stay, for a reinstall.
            for (const key of settings.keys(extensionDataKey(id, ''))) settings.set(key, null)
        },
        async installRelease(extension, release) {
            const fetched = await fetchRelease(extension, release)
            withinAgreement(extension.id, release.version, fetched.ask)
            await put(extension.id, fetched)
        },
        async stageRelease(extension, release) {
            const { record, ask } = await fetchRelease(extension, release)
            withinAgreement(extension.id, release.version, ask)
            installed.stage(extension.id, { version: record.version, integrity: record.integrity, packageJson: record.packageJson })
        },
        removeFromDevice(id, { clearStorage }) {
            forgetHeld(id)
            installed.remove(id)
            // A release whose id is now one of the Client's own extensions (one the Directory once
            // listed, since built in) is only forgotten: the built-in under that id keeps running,
            // and what is kept under the id is now the built-in's.
            const running = host.catalogue.extensions.find((entry) => entry.id === id)
            if (running && !running.installed) return
            host.remove(id)
            if (clearStorage) clearStorageOf(id)
        },
    }
    return directory
}
