/**
 * A library an app imports is a copy kept in the graph as an asset (ADR 0220): fetched once, by a
 * person's own act, and never when the app opens. This module checks a fetched file before it is kept,
 * and reads the kept copies an app needs.
 */
import { APP_IMPORT_MAX_BYTES, type AppImport, type AppSource } from './app-block'

/** Why a file cannot be kept or read, in words for the person. */
export class AppImportError extends Error {}

const STATIC_IMPORT = /\b(?:import|export)\b[^'"`;()]*?\bfrom\s*(["'])([^"']+)\1/g
const BARE_IMPORT = /\bimport\s*(["'])([^"']+)\1/g
const DYNAMIC_IMPORT = /\bimport\s*\(\s*(["'])([^"']+)\1\s*\)/g

/** Whether a module names another file by address, which a kept copy has no way to load. */
function addressedImports(text: string): string[] {
    const found = new Set<string>()
    for (const pattern of [STATIC_IMPORT, BARE_IMPORT, DYNAMIC_IMPORT]) {
        for (const match of text.matchAll(pattern)) {
            const specifier = match[2]
            if (/^(?:\.{0,2}\/|[a-z][a-z0-9+.-]*:)/i.test(specifier)) found.add(specifier)
        }
    }
    return [...found]
}

/**
 * Check a fetched library before it is kept: within the size an import may be, text, and one file with
 * no imports of its own by address. `host` is where it came from, for the words a person reads. Throws
 * {@link AppImportError} saying what to do instead.
 */
export function checkImportFile(bytes: Uint8Array, host: string): string {
    const file = `The file at ${host}`
    if (bytes.byteLength === 0) throw new AppImportError(`${file} is empty.`)
    if (bytes.byteLength > APP_IMPORT_MAX_BYTES) throw new AppImportError(importTooLarge(host))
    let text: string
    try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
        throw new AppImportError(`${file} is not text, so it is not a script.`)
    }
    const others = addressedImports(text)
    if (others.length > 0) {
        throw new AppImportError(`${file} imports other files (${others[0]}), and a copy holds one file. Use a build of the library that is a single file.`)
    }
    return text
}

/** The most an import can be, as a person reads it. */
const IMPORT_LIMIT = `${APP_IMPORT_MAX_BYTES / (1024 * 1024)} MB`

/** What is said of a file past that limit, wherever it is found out. */
export function importTooLarge(host: string): string {
    return `The file at ${host} is larger than ${IMPORT_LIMIT}, the most an import can be.`
}

/**
 * The file name a kept copy starts from: the file's own name and the version in its address, in the
 * letters, digits and hyphens an asset's name keeps, ending in `.js`. For
 * `three@0.170.0/build/three.module.min.js` that is `three-module-min-0-170-0.js`.
 */
export function importFileName(entry: AppImport): string {
    const parts: string[] = []
    try {
        const path = new URL(entry.address).pathname.split('/').filter((part) => part !== '')
        const last = path.at(-1) ?? ''
        // A version in the path says which copy this is.
        const version = /@(\d[^/]*)$/.exec(path.find((part) => /@\d/.test(part)) ?? '')?.[1]
        parts.push(last.replace(/@\d.*$/, '').replace(/\.(?:m?js)$/i, ''), version ?? '')
    } catch {
        // Not an address: the name the app imports it under will do.
    }
    const stem = parts.filter((part) => part !== '').join('-').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    const named = stem === '' ? entry.specifier.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') : stem
    return `${named === '' ? 'import' : named}.js`
}

/** What reading an app's imports found. */
export interface AppModules {
    /** The text of each kept import, by the name the app imports it under. */
    modules: Map<string, string>
    /** Kept imports whose copy could not be read, by name, with why. */
    missing: { specifier: string; name: string; reason: string }[]
}

/** Read an asset's bytes by its Asset Reference, or null when the graph has none by that name. */
export type ReadAssetBytes = (reference: string) => Promise<{ bytes: Uint8Array } | null>

/** Read the kept imports of an app. Never throws: a copy that cannot be read is listed as missing. */
export async function readAppModules(source: AppSource, readAsset: ReadAssetBytes): Promise<AppModules> {
    const modules = new Map<string, string>()
    const missing: AppModules['missing'] = []
    for (const entry of source.imports) {
        if (entry.kind !== 'asset') continue
        try {
            const asset = await readAsset(entry.reference)
            if (!asset) {
                missing.push({ specifier: entry.specifier, name: entry.name, reason: 'The graph has no file by that name.' })
                continue
            }
            if (asset.bytes.byteLength > APP_IMPORT_MAX_BYTES) {
                missing.push({ specifier: entry.specifier, name: entry.name, reason: `The file is larger than ${IMPORT_LIMIT}.` })
                continue
            }
            modules.set(entry.specifier, new TextDecoder('utf-8').decode(asset.bytes))
        } catch (error: unknown) {
            // The fault's own words are for a log. A person is told what it means for the app.
            void error
            missing.push({ specifier: entry.specifier, name: entry.name, reason: 'The file could not be fetched or read just now.' })
        }
    }
    return { modules, missing }
}
