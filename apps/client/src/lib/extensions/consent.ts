/**
 * What a release from the [[Extension Directory]] asks for, what the person agreed to, and what a
 * newer release adds (ADR 0236).
 *
 * A release that runs in frames reaches the network only at the hosts its manifest names, and uses
 * a guarded part of the Extension API only with the permission its manifest names. Install says
 * both before the person agrees. What they agreed to is kept with their settings, so their other
 * devices install the same release without asking, and a release that asks for a host or a
 * permission beyond it waits until they agree again.
 *
 * A release that runs in the page asks for everything: the page's reach is the Client's own.
 */
import { EXTENSION_PERMISSIONS, type ExtensionManifest, type ExtensionPermission } from '@appsoftwareltd/etherpk-extension-api'

import type { PersonSettings } from '#lib/person-settings/person-settings.js'

/** What one release asks for. `framed: false` is a release that runs in the page, which asks for everything. */
export interface ReleaseAsk {
    framed: boolean
    /** The hosts it may reach, as its manifest names them, in order. */
    hosts: string[]
    permissions: ExtensionPermission[]
}

/** What a person agreed an extension may do: the hosts and permissions of a release in frames, or everything. */
export type Agreement = 'everything' | { hosts: string[]; permissions: ExtensionPermission[] }

/** The person setting an agreement is kept under, for the extension `id`. */
export const AGREED_SETTING_PREFIX = 'extensions.agreed.'

/** What a release's manifest asks for. */
export function askOf(manifest: Pick<ExtensionManifest, 'isolation' | 'hosts' | 'permissions'>): ReleaseAsk {
    if (manifest.isolation !== 'frames') return { framed: false, hosts: [], permissions: [] }
    const asked = new Set(manifest.permissions ?? [])
    return { framed: true, hosts: [...(manifest.hosts ?? [])].sort(), permissions: EXTENSION_PERMISSIONS.filter((permission) => asked.has(permission)) }
}

const NOTHING = { hosts: [], permissions: [] }

/** What was recorded, read as an agreement, or nothing agreed when it cannot be read. */
function readAgreement(value: string): Agreement {
    if (value === 'everything') return 'everything'
    try {
        const { hosts, permissions } = JSON.parse(value) as { hosts?: unknown; permissions?: unknown }
        if (!Array.isArray(hosts) || !Array.isArray(permissions) || !hosts.every((host) => typeof host === 'string')) return NOTHING
        return { hosts: hosts as string[], permissions: EXTENSION_PERMISSIONS.filter((permission) => permissions.includes(permission)) }
    } catch {
        return NOTHING
    }
}

/**
 * What the person agreed the extension `id` may do. With nothing recorded it is everything: the
 * extension was installed before agreements were kept, when every release ran in the page and
 * install said it could reach whatever EtherPK can.
 */
export function agreementOf(settings: Pick<PersonSettings, 'get'>, id: string): Agreement {
    const value = settings.get(`${AGREED_SETTING_PREFIX}${id}`)
    return value === undefined ? 'everything' : readAgreement(value)
}

/** Record that the person agreed to what `ask` asks for, in place of what they agreed before, or with null forget it. */
export function recordAgreement(settings: Pick<PersonSettings, 'set'>, id: string, ask: ReleaseAsk | null): void {
    const key = `${AGREED_SETTING_PREFIX}${id}`
    if (ask === null) settings.set(key, null)
    else settings.set(key, ask.framed ? JSON.stringify({ hosts: ask.hosts, permissions: ask.permissions }) : 'everything')
}

/**
 * A release was not brought in because it asks for more than the person agreed to. Settings shows
 * what it adds, and the person's agreement installs it.
 */
export class NeedsAgreement extends Error {
    constructor(
        readonly version: string,
        /** What the release asks for beyond what was agreed. */
        readonly added: ReleaseAsk,
    ) {
        super(`Version ${version} asks for more than you agreed to.`)
        this.name = 'NeedsAgreement'
    }
}

/** A host's name and port, without its scheme. */
const nameOf = (host: string) => host.slice('https://'.length)

/**
 * Whether `host`, an https origin, is one of `agreed`, or a site under a wildcard of them
 * (`https://*.example.com`). Also how a manifest's hosts are read where the Client acts for an
 * extension, such as opening a link.
 */
export function hostCovered(host: string, agreed: readonly string[]): boolean {
    if (agreed.includes(host)) return true
    const name = nameOf(host)
    // A wildcard asked for is never under another host: it must be agreed as written.
    if (name.startsWith('*.')) return false
    return agreed.some((entry) => nameOf(entry).startsWith('*.') && name.endsWith(nameOf(entry).slice(1)))
}

/**
 * What `ask` asks for beyond `agreement`, or null when it asks for nothing more. A release that
 * runs in the page adds everything, unless everything was agreed to.
 */
export function addedBy(ask: ReleaseAsk, agreement: Agreement): ReleaseAsk | null {
    if (agreement === 'everything') return null
    if (!ask.framed) return ask
    const hosts = ask.hosts.filter((host) => !hostCovered(host, agreement.hosts))
    const permissions = ask.permissions.filter((permission) => !agreement.permissions.includes(permission))
    return hosts.length === 0 && permissions.length === 0 ? null : { framed: true, hosts, permissions }
}

/** "a", "a and b", "a, b and c". */
function listed(items: readonly string[]): string {
    return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** A host as a person reads it: its name, or "any site under example.com" for a wildcard. */
function hostWords(host: string): string {
    const name = nameOf(host)
    return name.startsWith('*.') ? `any site under ${name.slice(2)}` : name
}

/** What a release in frames may do with documents, or null when it asks for neither permission. */
function documentsLine(permissions: readonly ExtensionPermission[]): string | null {
    const reads = permissions.includes('documents.read')
    const writes = permissions.includes('documents.write')
    if (reads && writes) return 'Read and change the documents in the graphs you open, except protected ones'
    if (reads) return 'Read the documents in the graphs you open, except protected ones'
    if (writes) return 'Add and change text in the documents in the graphs you open, except protected ones'
    return null
}

/** The line for each permission that is not about documents (`documentsLine`): a new permission without one fails the type check. */
const PERMISSION_LINES: Record<Exclude<ExtensionPermission, 'documents.read' | 'documents.write'>, string> = {
    'sign-in': 'Ask you to sign in to another service',
    'clipboard.write': 'Copy text to your clipboard',
    location: 'Ask where you are',
}

/** What a release in the page can do: the page's reach, which includes the Git Bridge while the person runs it (ADR 0202). */
const PAGE_LINES = ['Read and change the documents in the graphs you open, protected ones included', "Read every extension's settings, keys included", 'Send what it reads to other websites', 'Run Git as you, in the folders you gave the Git Bridge, while the Git Bridge is running']

/**
 * What a release can do, one line for each thing, as install and an update's review list them.
 * `own` is left out of an update's review, which lists only what a release adds.
 */
export function consentLines(ask: ReleaseAsk, { own = true }: { own?: boolean } = {}): string[] {
    if (!ask.framed) return [...PAGE_LINES]
    const documents = documentsLine(ask.permissions)
    const reads = ask.permissions.includes('documents.read')
    return [
        ...(own ? ['Add its own views, commands and menu rows'] : []),
        ...(documents ? [documents] : []),
        ...(ask.hosts.length > 0 ? [`Connect to ${listed(ask.hosts.map(hostWords))}${reads ? `, and send ${ask.hosts.length === 1 ? 'it' : 'them'} what it reads` : ''}`] : []),
        ...(Object.keys(PERMISSION_LINES) as (keyof typeof PERMISSION_LINES)[]).filter((permission) => ask.permissions.includes(permission)).map((permission) => PERMISSION_LINES[permission]),
    ]
}
