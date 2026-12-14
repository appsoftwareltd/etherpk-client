/**
 * An extension's manifest: the `etherpk` field of its package.json (ADR 0121), and the one helper
 * that reads and checks it. The Client reads the same field with the same function, so an author
 * and the Client never disagree about what a manifest means.
 */

/**
 * Where a View kind opens when nothing says otherwise.
 *
 * @public
 */
export type ViewRegion = 'main' | 'left-sidebar' | 'right-sidebar'

/**
 * One View kind an extension adds, declared so the Client can show its tabs, titles and loading
 * state before any of the extension's code has run.
 *
 * @public
 */
export interface ViewDeclaration {
    /** The kind, `<extension id>.<name>`: the key every saved Layout stores it under. */
    kind: string
    /**
     * The target of a kind with one View per graph, a Sidebar resident or a whole-graph View
     * (`"whole"`). A kind whose Views differ by target, one board per concept, leaves it out.
     */
    target?: string
    /**
     * The tab's title. `{target}` stands for the View's target, so `"Kanban: {target}"` titles a
     * board by its concept. The text before `{target}` is a fixed label the tab keeps room for.
     */
    title: string
    /** An icon drawn before the title: one of the extension's own icons, or one of the Client's. */
    icon?: string
    /** Where the kind opens when nothing says otherwise. */
    region: ViewRegion
    /**
     * The View lives in a Sidebar from the moment a graph opens, beside the Client's own residents,
     * and the Sidebar's toggle brings it back if it was closed. `desktopOnly` keeps it off a phone.
     *
     * `sidebar` names the Sidebar it starts in: `primary`, whose Views a person chooses from the
     * icons of the Activity Bar, or `secondary`, whose Views are tabs. A person can move it to the
     * other afterwards. A resident in the Primary Sidebar should declare an `icon`, since the icon
     * is all the Activity Bar draws of it: without one the Client draws the first letter of the
     * title. `side` is the earlier way to say the same thing, `left` for primary and `right` for
     * secondary, and is read when `sidebar` is absent. Give both for a Client older than `sidebar`.
     *
     * `command` is the Command that shows the View. Bind a shortcut to it, and the Client names that
     * shortcut when it asks whether to close the View. An older Client ignores it.
     */
    resident?: { side?: 'left' | 'right'; sidebar?: 'primary' | 'secondary'; desktopOnly?: boolean; command?: string }
    /**
     * A short address of the View's own, followed by the target when `target` is `concept`: for an
     * extension from the Extension Directory `/graph/<where>/<name>/x/<extension id>/<segment>`, and for one that
     * comes with EtherPK `/graph/<where>/<name>/<segment>`. A View kind whose address takes a concept follows
     * that concept through a rename.
     */
    address?: { segment: string; target?: 'concept' }
    /**
     * The person can add the View to their Favourites from its tab's menu, and open it again from
     * the Explorer. Only for a `main` View with an `address`, and either a `target` (the one View
     * of its kind) or an address whose target is `concept` (one View per concept, which then
     * follows the concept through a rename). An older Client ignores it.
     */
    favourite?: boolean
}

/**
 * One thing an extension asks the person to set (ADR 0134). The Client draws it under the
 * extension's entry in Settings and Extensions → Extensions, where it can be set while the extension
 * is off, and keeps the answer with the person: on this device, and in their account where it syncs
 * a graph, so it follows them to their other devices. The extension reads it through
 * `context.settings`.
 *
 * @public
 */
export interface SettingDeclaration {
    /** Unique within the extension: lowercase letters, digits and hyphens, such as `mapbox-token`. */
    id: string
    /**
     * `text`; `secret` for a key or a password, which is shown masked until the person asks to see
     * it; or `boolean`, a switch, which `context.settings` reads as `'true'` or `'false'`.
     */
    type: 'text' | 'secret' | 'boolean'
    /** The field's label, or for a switch what it turns on. */
    title: string
    /** A switch's position until the person changes it. Only on a `boolean` setting, and off when left out. */
    default?: boolean
    /** Plain text under the field: what the setting does, and what the person needs for it. */
    description?: string
    /** Example text shown in the empty field. */
    placeholder?: string
    /** A page that explains the setting, linked under its description. An `https` address. */
    link?: { title: string; url: string }
}

/**
 * Where a loaded extension's Views and fence widgets mount. `shadow`, the default, puts each in a
 * shadow root holding the extension's stylesheets, so neither side's CSS reaches the other. `page`
 * mounts them in the page and has the document adopt the stylesheets, for a library that cannot work
 * in a shadow root. The Client then checks every rule is scoped under a class whose name starts with
 * the extension's id, and refuses to start the extension otherwise.
 *
 * @public
 */
export type ExtensionIsolation = 'frames' | 'shadow' | 'page'

/**
 * Something an extension in frames asks to do, named in its manifest's `permissions`.
 *
 * - `documents.read`: read the graph's documents, their names and links, and hear which document is
 *   in front and which are renamed or deleted. Never a Protected Document.
 * - `documents.write`: add and change text in the graph's documents.
 * - `clipboard.write`: put text on the clipboard.
 * - `location`: ask where the device is.
 * - `sign-in`: open a sign-in window at an address the extension names.
 *
 * @public
 */
export type ExtensionPermission = 'documents.read' | 'documents.write' | 'clipboard.write' | 'location' | 'sign-in'

/**
 * Every permission a manifest may name, in the order they are shown.
 *
 * @public
 */
export const EXTENSION_PERMISSIONS: readonly ExtensionPermission[] = ['documents.read', 'documents.write', 'clipboard.write', 'location', 'sign-in']

/**
 * The most hosts a manifest may name.
 *
 * @public
 */
export const EXTENSION_HOSTS_LIMIT = 20

/**
 * The `etherpk` field of an extension's package.json.
 *
 * @public
 */
export interface ExtensionManifest {
    /**
     * Lowercase letters, digits and hyphens, starting with a letter. It prefixes every View kind,
     * Command id, icon name and storage key the extension owns, so it is short.
     */
    id: string
    /** The name people see, in Settings and wherever the extension is listed. */
    displayName: string
    /** Who made the extension. */
    publisher: string
    /** The lowest Client version the extension runs on, `x.y.z`. Required of a loaded extension. */
    minClientVersion?: string
    /** The module that exports `activate`, relative to the package's root. */
    main: string
    /**
     * Stylesheets adopted into the shadow root of each of the extension's Views and fence widgets, or
     * by the document with `isolation` `page`, relative to the package's root. Only a loaded extension
     * has them: a compiled-in one shares the Client's.
     */
    styles?: string[]
    /**
     * Where a loaded extension runs. `frames`: in frames that have no origin, reaching the Client only
     * through this API, which is how every extension from the Extension Directory runs. `shadow`
     * (when left out) and `page`: in the Client's page, its Views and fence widgets in a shadow root
     * or in the page itself.
     */
    isolation?: ExtensionIsolation
    /**
     * The hosts an extension in frames may reach, each an https origin with no path, such as
     * `https://api.example.com` or `https://*.example.com`. Its frames reach these and no others. A
     * person is shown the list before they install the extension.
     */
    hosts?: string[]
    /**
     * What an extension in frames asks to do. A member of the API that needs a permission the
     * manifest does not name throws. A person is shown the list before they install the extension.
     */
    permissions?: ExtensionPermission[]
    /** Icons by name: the inner markup of a 16 by 16 SVG drawn with `currentColor` strokes. */
    icons?: Record<string, string>
    /** The View kinds the extension adds. */
    views?: ViewDeclaration[]
    /** What the extension asks the person to set, in the order it is shown. */
    settings?: SettingDeclaration[]
}

/**
 * An extension's package as the Client reads it: the standard package.json fields it uses and the
 * manifest.
 *
 * @public
 */
export interface ExtensionPackage {
    /** The npm package name. */
    name: string
    /** The package version, which is the extension's version. */
    version: string
    /** The package's description, when it has one. */
    description?: string
    /** The package's licence, an SPDX identifier, when it names one. */
    license?: string
    /** The `etherpk` field. */
    manifest: ExtensionManifest
}

/**
 * The answer of {@link readExtensionPackage}: the package, or every way its manifest is wrong.
 *
 * @public
 */
export type ReadExtensionPackageResult = { ok: true; extension: ExtensionPackage } | { ok: false; errors: string[] }

const NAME = /^[a-z][a-z0-9-]*$/
/**
 * The words EtherPK's own Commands begin with. An extension's Commands begin with its id, so an id
 * that is one of these would name Commands of the Client's as its own.
 */
const CLIENT_COMMAND_WORDS: ReadonlySet<string> = new Set(['agents', 'backlinks', 'bookmarks', 'chats', 'document', 'editor', 'etherpk', 'extensions', 'git', 'graph', 'help', 'index', 'input', 'journal', 'layout', 'mirror', 'navigation', 'plain', 'protection', 'publish', 'search', 'settings', 'sidebar', 'spelling', 'tabs', 'tasks', 'theme', 'today', 'workspace'])
const VERSION = /^\d+\.\d+\.\d+$/
const REGIONS: readonly ViewRegion[] = ['main', 'left-sidebar', 'right-sidebar']
/** The longest an icon's markup may be: a 16 by 16 picture needs a few hundred characters. */
const ICON_MARKUP_LIMIT = 4096

/**
 * Read an extension's package.json, already parsed, and check its manifest.
 *
 * Checks what the Client depends on: names it uses as keys, paths it resolves, and declarations
 * it registers before any of the extension's code runs. It does not check that files exist.
 *
 * @public
 */
export function readExtensionPackage(packageJson: unknown): ReadExtensionPackageResult {
    const errors: string[] = []
    const json = isRecord(packageJson) ? packageJson : {}
    const name = json.name
    const version = json.version
    if (typeof name !== 'string' || name === '') errors.push('package.json has no "name".')
    if (typeof version !== 'string' || !VERSION.test(version)) errors.push('package.json\'s "version" is not x.y.z.')
    const field = json.etherpk
    if (!isRecord(field)) {
        errors.push('package.json has no "etherpk" field, so it is not an EtherPK extension.')
        return { ok: false, errors }
    }

    const id = field.id
    if (typeof id !== 'string' || !NAME.test(id)) errors.push('"etherpk.id" must be lowercase letters, digits and hyphens, starting with a letter.')
    else if (CLIENT_COMMAND_WORDS.has(id)) errors.push(`"etherpk.id" is "${id}", which EtherPK's own Commands begin with. Choose another id.`)
    const ownId = typeof id === 'string' ? id : ''
    for (const key of ['displayName', 'publisher', 'main'] as const) {
        if (typeof field[key] !== 'string' || (field[key] as string).trim() === '') errors.push(`"etherpk.${key}" must be a non-empty string.`)
    }
    if (typeof field.main === 'string' && field.main.trim() !== '' && !relativePath(field.main)) errors.push('"etherpk.main" must be a path inside the package.')
    if (field.minClientVersion !== undefined && (typeof field.minClientVersion !== 'string' || !VERSION.test(field.minClientVersion))) {
        errors.push('"etherpk.minClientVersion" must be x.y.z.')
    }
    if (field.styles !== undefined && (!Array.isArray(field.styles) || !field.styles.every((path) => typeof path === 'string' && relativePath(path)))) {
        errors.push('"etherpk.styles" must be a list of paths inside the package.')
    }
    if (field.isolation !== undefined && field.isolation !== 'frames' && field.isolation !== 'shadow' && field.isolation !== 'page') {
        errors.push('"etherpk.isolation" must be "frames", "shadow" or "page".')
    }
    checkHosts(field.hosts, errors)
    checkPermissions(field.permissions, errors)
    if (field.icons !== undefined) {
        if (!isRecord(field.icons)) errors.push('"etherpk.icons" must map names to SVG markup.')
        else
            for (const [iconName, markup] of Object.entries(field.icons)) {
                if (!NAME.test(iconName)) errors.push(`Icon "${iconName}" must be lowercase letters, digits and hyphens.`)
                if (typeof markup !== 'string' || markup.trim() === '') errors.push(`Icon "${iconName}" has no markup.`)
                else if (markup.length > ICON_MARKUP_LIMIT) errors.push(`Icon "${iconName}" is longer than ${ICON_MARKUP_LIMIT} characters.`)
            }
    }
    const views = field.views === undefined ? [] : field.views
    if (!Array.isArray(views)) errors.push('"etherpk.views" must be a list.')
    else {
        const kinds = new Set<string>()
        const segments = new Set<string>()
        views.forEach((view, index) => checkView(view, index, ownId, kinds, segments, errors))
    }
    const settings = field.settings === undefined ? [] : field.settings
    if (!Array.isArray(settings)) errors.push('"etherpk.settings" must be a list.')
    else {
        const ids = new Set<string>()
        settings.forEach((setting, index) => checkSetting(setting, index, ids, errors))
    }

    if (errors.length > 0) return { ok: false, errors }
    return {
        ok: true,
        extension: {
            name: name as string,
            version: version as string,
            ...(typeof json.description === 'string' ? { description: json.description } : {}),
            ...(typeof json.license === 'string' ? { license: json.license } : {}),
            manifest: field as unknown as ExtensionManifest,
        },
    }
}

/**
 * A host a manifest may name: `https://`, an optional `*.` for every name under a domain, a host name
 * of at least two lowercase labels, and an optional port. Nothing after it: no path, query or slash.
 */
const HOST = /^https:\/\/(?:\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{1,5})?$/

/**
 * Whether `value` is a host a manifest may name. A lone top-level domain under `*.` is refused.
 *
 * @public
 */
export function isDeclaredHost(value: unknown): value is string {
    if (typeof value !== 'string' || !HOST.test(value)) return false
    const name = value.slice('https://'.length).replace(/:\d+$/, '')
    return !name.startsWith('*.') || name.slice(2).includes('.')
}

function checkHosts(hosts: unknown, errors: string[]): void {
    if (hosts === undefined) return
    if (!Array.isArray(hosts)) {
        errors.push('"etherpk.hosts" must be a list of https origins, such as "https://api.example.com".')
        return
    }
    if (hosts.length > EXTENSION_HOSTS_LIMIT) errors.push(`"etherpk.hosts" names more than ${EXTENSION_HOSTS_LIMIT} hosts.`)
    const seen = new Set<unknown>()
    for (const host of hosts) {
        if (!isDeclaredHost(host)) errors.push(`"etherpk.hosts" names "${String(host)}", which is not an https origin such as "https://api.example.com" or "https://*.example.com".`)
        else if (seen.has(host)) errors.push(`"etherpk.hosts" names "${host}" twice.`)
        seen.add(host)
    }
}

function checkPermissions(permissions: unknown, errors: string[]): void {
    if (permissions === undefined) return
    if (!Array.isArray(permissions)) {
        errors.push('"etherpk.permissions" must be a list.')
        return
    }
    const seen = new Set<unknown>()
    for (const permission of permissions) {
        if (!EXTENSION_PERMISSIONS.includes(permission as ExtensionPermission)) errors.push(`"etherpk.permissions" names "${String(permission)}", which is not one of ${EXTENSION_PERMISSIONS.join(', ')}.`)
        else if (seen.has(permission)) errors.push(`"etherpk.permissions" names "${permission}" twice.`)
        seen.add(permission)
    }
}

const SETTING_TYPES: readonly SettingDeclaration['type'][] = ['text', 'secret', 'boolean']

function checkSetting(setting: unknown, index: number, ids: Set<string>, errors: string[]): void {
    const where = `"etherpk.settings[${index}]"`
    if (!isRecord(setting)) {
        errors.push(`${where} must be an object.`)
        return
    }
    if (typeof setting.id !== 'string' || !NAME.test(setting.id)) errors.push(`${where}.id must be lowercase letters, digits and hyphens, starting with a letter.`)
    else if (ids.has(setting.id)) errors.push(`${where}.id "${setting.id}" is declared twice.`)
    else ids.add(setting.id)
    if (!SETTING_TYPES.includes(setting.type as SettingDeclaration['type'])) errors.push(`${where}.type must be one of ${SETTING_TYPES.join(', ')}.`)
    if (typeof setting.title !== 'string' || setting.title.trim() === '') errors.push(`${where}.title must be a non-empty string.`)
    for (const key of ['description', 'placeholder'] as const) {
        if (setting[key] !== undefined && typeof setting[key] !== 'string') errors.push(`${where}.${key} must be a string.`)
    }
    if (setting.default !== undefined && (setting.type !== 'boolean' || typeof setting.default !== 'boolean')) {
        errors.push(`${where}.default must be true or false, and only on a boolean setting.`)
    }
    if (setting.link !== undefined) {
        const link = setting.link
        if (!isRecord(link) || typeof link.title !== 'string' || link.title.trim() === '' || typeof link.url !== 'string' || !httpsUrl(link.url)) {
            errors.push(`${where}.link must be { title, url }, the url an https address.`)
        }
    }
}

function httpsUrl(value: string): boolean {
    try {
        return new URL(value).protocol === 'https:'
    } catch {
        return false
    }
}

function checkView(view: unknown, index: number, id: string, kinds: Set<string>, segments: Set<string>, errors: string[]): void {
    const where = `"etherpk.views[${index}]"`
    if (!isRecord(view)) {
        errors.push(`${where} must be an object.`)
        return
    }
    const kind = view.kind
    const prefix = `${id}.`
    if (typeof kind !== 'string' || !kind.startsWith(prefix) || !NAME.test(kind.slice(prefix.length))) {
        errors.push(`${where}.kind must be "${prefix}<name>", the name in lowercase letters, digits and hyphens.`)
    } else if (kinds.has(kind)) errors.push(`${where}.kind "${kind}" is declared twice.`)
    else kinds.add(kind)
    if (view.target !== undefined && (typeof view.target !== 'string' || view.target === '')) errors.push(`${where}.target must be a non-empty string.`)
    if (typeof view.title !== 'string' || view.title.trim() === '') errors.push(`${where}.title must be a non-empty string.`)
    if (view.icon !== undefined && typeof view.icon !== 'string') errors.push(`${where}.icon must be an icon's name.`)
    if (!REGIONS.includes(view.region as ViewRegion)) errors.push(`${where}.region must be one of ${REGIONS.join(', ')}.`)
    if (view.resident !== undefined) {
        const resident = view.resident
        const sideGiven = isRecord(resident) && resident.side !== undefined
        const sidebarGiven = isRecord(resident) && resident.sidebar !== undefined
        if (
            !isRecord(resident) ||
            (!sideGiven && !sidebarGiven) ||
            (sideGiven && resident.side !== 'left' && resident.side !== 'right') ||
            (sidebarGiven && resident.sidebar !== 'primary' && resident.sidebar !== 'secondary') ||
            (resident.desktopOnly !== undefined && typeof resident.desktopOnly !== 'boolean') ||
            (resident.command !== undefined && typeof resident.command !== 'string')
        ) {
            errors.push(`${where}.resident must be { sidebar: "primary" | "secondary", desktopOnly?: boolean, command?: string }, or the earlier { side: "left" | "right" }.`)
        }
    }
    if (view.address !== undefined) {
        const address = view.address
        if (!isRecord(address) || typeof address.segment !== 'string' || !NAME.test(address.segment)) {
            errors.push(`${where}.address.segment must be lowercase letters, digits and hyphens.`)
        } else if (segments.has(address.segment)) errors.push(`${where}.address.segment "${address.segment}" is declared twice.`)
        else segments.add(address.segment)
        if (isRecord(address) && address.target !== undefined && address.target !== 'concept') errors.push(`${where}.address.target may only be "concept".`)
    }
    checkFavourite(view, where, errors)
}

/**
 * A View kind that can be a Favourite must be one the Favourites list can open again by itself:
 * a main-region View with an address, and a target it can name, the kind's one View or a concept.
 */
function checkFavourite(view: Record<string, unknown>, where: string, errors: string[]): void {
    if (view.favourite === undefined || view.favourite === false) return
    if (view.favourite !== true) {
        errors.push(`${where}.favourite must be true or false.`)
        return
    }
    const address = isRecord(view.address) ? view.address : undefined
    if (!address) errors.push(`${where}.favourite needs an address, so the Favourites list can open the View.`)
    else if (view.region !== 'main') errors.push(`${where}.favourite is only for a View that opens in the main region.`)
    else if (view.target === undefined && address.target !== 'concept') errors.push(`${where}.favourite needs a target, or an address whose target is "concept".`)
}

/**
 * A path that stays inside the package: relative, never climbing out of it, and never an address or
 * a drive (`https:`, `data:`, `C:`), which a URL would read as somewhere else.
 */
function relativePath(path: string): boolean {
    return path !== '' && !path.startsWith('/') && !path.includes('\\') && !/^[a-z][a-z0-9+.-]*:/i.test(path) && !path.split('/').includes('..')
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
