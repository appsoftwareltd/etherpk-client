/**
 * The catalogue of [[Built-in Extension]]s this Client ships (ADR 0121): every one it found, read
 * and checked, before any of their code runs.
 *
 * Two sources feed it. A compiled-in extension is a package in the repository's `extensions/`
 * folder with a `src/extension.ts`, found by a build-time glob and compiled with the Client
 * (`built-ins.ts`). A loaded extension is a prebuilt bundle the Client's build copied into its own
 * output from a package its package.json names (`extensions-plugin.ts`, beside the Vite config).
 * This module only judges them: a package whose manifest is wrong, whose module cannot start, or
 * which asks for a newer Client, is listed as broken with every reason, so Settings can say why
 * it is missing rather than the Client failing to open a graph.
 *
 * An app may leave a built-in out (`leaveOut`), as an app from a store leaves out Agent Chat
 * (`store-rules.ts`). The catalogue then holds nothing of it, and keeps its id from any other
 * extension.
 */
import { type ExtensionModule, type ExtensionPackage, readExtensionPackage } from '@appsoftwareltd/etherpk-extension-api'

/**
 * The first path segments of the Client's own workspace routes (`/graph/<where>/<name>/d/...` and so on),
 * which no extension may declare as its address. `x` is kept for the Extension Directory's
 * extensions (ADR 0123).
 */
export const RESERVED_SEGMENTS: readonly string[] = ['d', 'a', 't', 'x', 'mindmap']

/**
 * The info words of the fenced blocks the Client and its built-in extensions draw: an App Block
 * (`APP_FENCE_INFO`), Mermaid diagrams and maths (`renderers/register.ts`), a Protected Document's
 * ciphertext (`CIPHER_FENCE_INFO`) and the Maps extension's Map Block. An extension may name a fence by its own id (`registerFence`), so an
 * extension from the Extension Directory may not take one of these as its id, or it could draw and
 * publish those blocks in place of the Client. `mindmap` is the [[Mind Map Block]]'s (`mindmap.map`).
 */
export const CLIENT_FENCE_WORDS: readonly string[] = ['app', 'map', 'math', 'mermaid', 'etherpk-cipher', 'mindmap']

/**
 * Why an extension that does not come with EtherPK is refused when it does not run in frames: every
 * release from the Extension Directory runs in frames (ADR 0236), and only a Built-in Extension may run
 * in the page.
 */
const RUNS_IN_THE_PAGE = 'It runs in the page, and an extension that does not come with EtherPK must run in frames. Its publisher needs to release a version that does.'

/** One extension the catalogue accepted. */
export type CatalogueEntry =
    | { id: string; package: ExtensionPackage; source: 'compiled-in'; module: ExtensionModule; installed?: never }
    | {
          id: string
          package: ExtensionPackage
          source: 'loaded'
          /** The address its package's root is served at, ending in `/`. */
          base: string
          /** Set for a release installed from the Extension Directory (ADR 0123), not a built-in. */
          installed?: { version: string; integrity: string }
          /**
           * A Built-in Extension, which may use the Proposed API (ADR 0120). A dev folder holding an
           * extension that is not one of them is not: it gets what a Directory release gets, so its
           * author meets the Stable API's limits while testing.
           */
          builtIn?: boolean
      }

/** Whether an extension comes with EtherPK, rather than from the Extension Directory or a dev folder. */
export function comesWithEtherpk(entry: CatalogueEntry): boolean {
    return entry.source === 'compiled-in' || entry.builtIn === true
}

/** One package the catalogue refused, and why. */
export interface BrokenExtension {
    /** The folder or package it came from: what someone fixing it looks for. */
    where: string
    errors: string[]
    /**
     * The extension a release installed from the Extension Directory is of, so the entry goes when
     * another release of it starts in its place (`ExtensionHost.add`).
     */
    id?: string
}

export interface Catalogue {
    extensions: CatalogueEntry[]
    broken: BrokenExtension[]
    /**
     * The ids of the Built-in Extensions this app leaves out (`CatalogueInput.leaveOut`). None of
     * them is in `extensions` or `broken`, and no other extension may take one of their ids.
     */
    leftOut?: readonly string[]
}

export interface CatalogueInput {
    /** The Client's own version, `x.y.z`. */
    clientVersion: string
    /** Each compiled-in package: its folder under `extensions/`, its package.json and its module. */
    compiledIn: { folder: string; packageJson: unknown; module: unknown }[]
    /** Each loaded package: its package.json, the address its root is served at, and whether it is a Built-in Extension. */
    loaded: { packageJson: unknown; base: string; builtIn?: boolean }[]
    /**
     * The ids of extensions this app is built with and leaves out, as an app from a store leaves out
     * Agent Chat (`store-rules.ts`). A package with one of these ids is as if it were not there: it
     * is not started, not listed in Settings and not reported as broken.
     */
    leaveOut?: readonly string[]
}

/** Read and check every built-in extension. Pure, so it is tested without a build. */
export function buildCatalogue(input: CatalogueInput): Catalogue {
    const extensions: CatalogueEntry[] = []
    const broken: BrokenExtension[] = []
    const ids = new Set<string>()
    const segments = new Map<string, string>()
    const leftOut = [...(input.leaveOut ?? [])]

    const admit = (where: string, packageJson: unknown, make: (extension: ExtensionPackage) => CatalogueEntry | string[]) => {
        const read = readExtensionPackage(packageJson)
        if (!read.ok) {
            broken.push({ where, errors: read.errors })
            return
        }
        // Before anything of it is judged or taken: a left-out extension holds no id's place in the
        // order and no address, and a fault in it is not this app's to report.
        if (leftOut.includes(read.extension.manifest.id)) return
        const made = make(read.extension)
        if (Array.isArray(made)) {
            broken.push({ where, errors: made })
            return
        }
        const errors = clashes(made, ids, segments)
        if (errors.length > 0) {
            broken.push({ where, errors })
            return
        }
        ids.add(made.id)
        for (const view of made.package.manifest.views ?? []) if (view.address) segments.set(view.address.segment, made.id)
        extensions.push(made)
    }

    for (const { folder, packageJson, module } of input.compiledIn) {
        admit(`extensions/${folder}`, packageJson, (extension) =>
            isExtensionModule(module)
                ? { id: extension.manifest.id, package: extension, source: 'compiled-in', module }
                : ['src/extension.ts does not export an activate function.'],
        )
    }
    for (const { packageJson, base, builtIn = true } of input.loaded) {
        const where = packageName(packageJson)
        admit(where, packageJson, (extension) => {
            const minimum = extension.manifest.minClientVersion
            if (minimum === undefined) return ['A loaded extension must name its minClientVersion.']
            if (compareVersions(minimum, input.clientVersion) > 0) {
                return [`It needs Client ${minimum} or later, and this Client is ${input.clientVersion}.`]
            }
            // A dev folder that is not a Built-in Extension is held to what a Directory release is (ADR 0236).
            if (!builtIn && extension.manifest.isolation !== 'frames') return [RUNS_IN_THE_PAGE]
            return { id: extension.manifest.id, package: extension, source: 'loaded', base, builtIn }
        })
    }
    return { extensions, broken, leftOut }
}

/**
 * The ids no release from the Extension Directory may take: those of the extensions that come with
 * EtherPK in this app, and of the ones this app leaves out.
 */
export function reservedIds(catalogue: Catalogue): string[] {
    return [...catalogue.extensions.filter(comesWithEtherpk).map((entry) => entry.id), ...(catalogue.leftOut ?? [])]
}

/** A release installed from the Extension Directory, as the device keeps it (installed.ts). */
export interface InstalledPackage {
    id: string
    version: string
    integrity: string
    packageJson: unknown
    /** The address the Client's server serves the release at (`releaseBase`), ending in `/`. */
    base: string
}

/** Why a package is not the release that was installed, under an id it may have, or null when it is. */
function notTheRelease(catalogue: Catalogue, installed: InstalledPackage, extension: ExtensionPackage): string | null {
    const { manifest } = extension
    if (manifest.id !== installed.id) return `Its package is the extension "${manifest.id}", not "${installed.id}".`
    if (catalogue.leftOut?.includes(manifest.id)) return `This app leaves out the extension "${manifest.id}", and no other extension may use its id.`
    if (CLIENT_FENCE_WORDS.includes(manifest.id)) return `Its id "${manifest.id}" names a block the Client draws itself.`
    // Its name heads its dialogs and notices, which must never pass for EtherPK's own.
    if (/etherpk|app\s*software/i.test(manifest.displayName)) return `Its name "${manifest.displayName}" names EtherPK or App Software, which only an extension that comes with EtherPK may.`
    if (extension.version !== installed.version) return `Its package is version ${extension.version}, not the ${installed.version} that was installed.`
    return null
}

/** Why a release from the Extension Directory cannot run in this Client, or null when it can. */
function cannotRunHere(manifest: ExtensionPackage['manifest'], clientVersion: string): string | null {
    const minimum = manifest.minClientVersion
    if (minimum === undefined) return 'An extension from the Extension Directory must name its minClientVersion.'
    if (compareVersions(minimum, clientVersion) > 0) return `It needs Client ${minimum} or later, and this Client is ${clientVersion}.`
    if (manifest.isolation !== 'frames') return RUNS_IN_THE_PAGE
    return null
}

/**
 * Admit a release installed from the Extension Directory beside the extensions `catalogue` already
 * holds, read and checked as a loaded built-in is, or say why it cannot run here: its package is
 * not the release that was installed, it needs a newer Client, or its id is taken. Its View
 * addresses are under `/x/<id>/` (ADR 0123, amended 2026-10-12), so no segment it declares can take
 * another's. A release that does not run in frames is refused (ADR 0236).
 */
export function admitInstalled(catalogue: Catalogue, installed: InstalledPackage, clientVersion: string): { ok: true; entry: CatalogueEntry } | { ok: false; errors: string[] } {
    const read = readExtensionPackage(installed.packageJson)
    if (!read.ok) return { ok: false, errors: read.errors }
    const { manifest } = read.extension
    const problem = notTheRelease(catalogue, installed, read.extension) ?? cannotRunHere(manifest, clientVersion)
    if (problem) return { ok: false, errors: [problem] }
    const entry: CatalogueEntry = { id: manifest.id, package: read.extension, source: 'loaded', base: installed.base, installed: { version: installed.version, integrity: installed.integrity } }
    if (catalogue.extensions.some((existing) => existing.id === entry.id)) return { ok: false, errors: [`The id "${entry.id}" is taken by another extension.`] }
    return { ok: true, entry }
}

/**
 * A copy of `catalogue` with the releases this device installed from the Extension Directory
 * admitted after the built-ins, so a built-in keeps its id. One that cannot run here is listed as
 * broken, with why.
 */
export function withInstalled(catalogue: Catalogue, installed: readonly InstalledPackage[], clientVersion: string): Catalogue {
    const result: Catalogue = { extensions: [...catalogue.extensions], broken: [...catalogue.broken], leftOut: catalogue.leftOut ?? [] }
    for (const release of installed) {
        const admitted = admitInstalled(result, release, clientVersion)
        if (admitted.ok) result.extensions.push(admitted.entry)
        else result.broken.push({ where: `${packageName(release.packageJson)} ${release.version}, from the Extension Directory`, errors: admitted.errors, id: release.id })
    }
    return result
}

/** What an accepted entry would take that is already taken. */
function clashes(entry: CatalogueEntry, ids: Set<string>, segments: Map<string, string>): string[] {
    if (ids.has(entry.id)) return [`The id "${entry.id}" is taken by another extension.`]
    const errors: string[] = []
    for (const view of entry.package.manifest.views ?? []) {
        const segment = view.address?.segment
        if (segment === undefined) continue
        if (RESERVED_SEGMENTS.includes(segment)) errors.push(`The address "/${segment}" is the Client's own.`)
        else if (segments.has(segment)) errors.push(`The address "/${segment}" is taken by ${segments.get(segment)}.`)
    }
    return errors
}

function isExtensionModule(module: unknown): module is ExtensionModule {
    return typeof module === 'object' && module !== null && typeof (module as { activate?: unknown }).activate === 'function'
}

function packageName(packageJson: unknown): string {
    const name = (packageJson as { name?: unknown } | null)?.name
    return typeof name === 'string' && name !== '' ? name : 'an unnamed package'
}

/** Compare two `x.y.z` versions by number: negative, zero or positive. */
export function compareVersions(a: string, b: string): number {
    const left = a.split('.').map(Number)
    const right = b.split('.').map(Number)
    for (let part = 0; part < 3; part++) {
        const difference = (left[part] ?? 0) - (right[part] ?? 0)
        if (difference !== 0) return difference
    }
    return 0
}
