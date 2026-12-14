/**
 * An App Block (ADR 0219, ADR 0220): a fenced block whose word is `app`, holding an HTML document that
 * EtherPK runs in an App Frame. This module reads the block's text and nothing more: what the app is
 * called, how tall it asks to be, and which libraries it imports. It has no DOM, so the editor, the
 * publisher and the Headless Client read a block the same way.
 *
 * The text is found with patterns, not an HTML parser. A block written to confuse them gains nothing:
 * whatever the patterns miss still runs inside the frame, where it reaches nothing (app-frame-policy.ts).
 */
import { isSafeAssetName } from '../../storage/fs/asset-names'

/** The word after the backticks. */
export const APP_FENCE_INFO = 'app'

/** What an app is called when it has no `<title>`. */
export const APP_DEFAULT_TITLE = 'App'

/** The longest title kept. It is read out, shown on the frame and written into a site's search index. */
export const APP_TITLE_MAX = 120

/** The heights an app may ask for or report, in CSS pixels. */
export const APP_HEIGHT_MIN = 80
export const APP_HEIGHT_MAX = 2000

/** The height a frame has until its app has said how tall it is. */
export const APP_HEIGHT_DEFAULT = 320

/**
 * How a frame follows the height its app reports, where the app names none: at most one change every
 * {@link APP_HEIGHT_EVERY_MS}, and after more than {@link APP_HEIGHT_CHANGES_MAX} changes within
 * {@link APP_HEIGHT_WINDOW_MS} the frame stays as it is until the app starts again. The editor's widget
 * applies the rule, and the Headless Client's `app check` predicts it.
 */
export const APP_HEIGHT_EVERY_MS = 150
export const APP_HEIGHT_CHANGES_MAX = 8
export const APP_HEIGHT_WINDOW_MS = 10_000

/** How many libraries one app may import, and how large each may be. */
export const APP_IMPORTS_MAX = 16
export const APP_IMPORT_MAX_BYTES = 4 * 1024 * 1024

/** One line of an app's import map. */
export type AppImport =
    /** A copy kept in the graph: `reference` is the Asset Reference to read it with. */
    | { specifier: string; address: string; kind: 'asset'; reference: string; name: string }
    /** An `https` address with no copy in the graph. It is never fetched when the app opens. */
    | { specifier: string; address: string; kind: 'remote' }
    /** Anything else, which an app cannot import. */
    | { specifier: string; address: string; kind: 'unsupported' }

export interface AppSource {
    title: string
    /** The height the app asks for, or null to follow its content. */
    height: number | null
    imports: AppImport[]
    /** What is wrong with the import map, in words for the person, or null. */
    importMapProblem: string | null
    /** The block's text with its import map taken out: EtherPK writes the map the frame uses. */
    markup: string
}

const TITLE = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i
const HEIGHT_META = /<meta\b[^>]*\bname\s*=\s*["']?etherpk:height["']?[^>]*>/i
const META_CONTENT = /\bcontent\s*=\s*["']?\s*(\d{1,5})/i
const IMPORT_MAP = /<script\b[^>]*\btype\s*=\s*["']?importmap["']?[^>]*>([\s\S]*?)<\/script\s*>/i

/** A document-relative Asset Reference: any number of `../`, `assets/`, the name. */
const ASSET_REF = /^(?:\.\.\/)*assets\/(.+)$/

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&apos;': "'" }

function titleOf(body: string): string {
    const raw = TITLE.exec(body)?.[1] ?? ''
    const text = raw
        .replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (entity) => ENTITIES[entity])
        .replace(/\s+/g, ' ')
        .trim()
    return text === '' ? APP_DEFAULT_TITLE : text.slice(0, APP_TITLE_MAX)
}

/** A height in CSS pixels, held to what a frame may be. */
export function clampAppHeight(height: number): number {
    return Math.min(APP_HEIGHT_MAX, Math.max(APP_HEIGHT_MIN, Math.round(height)))
}

function heightOf(body: string): number | null {
    const meta = HEIGHT_META.exec(body)?.[0]
    const content = meta ? META_CONTENT.exec(meta)?.[1] : undefined
    return content === undefined ? null : clampAppHeight(Number(content))
}

/** The asset a reference names, decoded, or null when it names none (as the publisher reads one). */
function assetNameOf(address: string): string | null {
    const match = ASSET_REF.exec(address)
    if (!match) return null
    const raw = match[1].split(/[?#]/)[0]
    let name: string
    try {
        name = decodeURIComponent(raw)
    } catch {
        name = raw
    }
    return isSafeAssetName(name) ? name : null
}

function isHttpsAddress(address: string): boolean {
    try {
        const url = new URL(address)
        return url.protocol === 'https:' && url.username === '' && url.password === ''
    } catch {
        return false
    }
}

function importOf(specifier: string, address: string): AppImport {
    const name = assetNameOf(address)
    if (name !== null) return { specifier, address, kind: 'asset', name, reference: `../assets/${encodeURIComponent(name)}` }
    if (isHttpsAddress(address)) return { specifier, address, kind: 'remote' }
    return { specifier, address, kind: 'unsupported' }
}

const NOT_A_MAP = 'The import map must be an object with "imports".'

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The `imports` of a parsed import map, or null when it is no import map. */
function importsOf(parsed: unknown): Record<string, unknown> | null {
    return isRecord(parsed) && isRecord(parsed.imports) ? parsed.imports : null
}

function readImportMap(json: string): { imports: AppImport[]; problem: string | null } {
    let parsed: unknown
    try {
        parsed = JSON.parse(json)
    } catch {
        return { imports: [], problem: 'The import map is not valid JSON.' }
    }
    const entries = importsOf(parsed)
    if (entries === null) return { imports: [], problem: NOT_A_MAP }
    const imports: AppImport[] = []
    for (const [specifier, address] of Object.entries(entries)) {
        if (specifier === '' || typeof address !== 'string') return { imports: [], problem: 'Each import needs a name and an address.' }
        imports.push(importOf(specifier, address))
    }
    if (imports.length > APP_IMPORTS_MAX) return { imports: [], problem: `An app can import ${APP_IMPORTS_MAX} libraries at most.` }
    // `scopes` has no meaning here: every address is a copy in the graph.
    if (isRecord(parsed) && 'scopes' in parsed) return { imports, problem: 'An import map\u2019s "scopes" are not used. Put every library under "imports".' }
    return { imports, problem: null }
}

/** Read an App Block's lines. Never throws: a block that cannot be read is an app with no imports. */
export function readAppSource(body: string): AppSource {
    const map = IMPORT_MAP.exec(body)
    const { imports, problem } = map ? readImportMap(map[1]) : { imports: [], problem: null }
    return {
        title: titleOf(body),
        height: heightOf(body),
        imports,
        importMapProblem: problem,
        markup: map ? body.slice(0, map.index) + body.slice(map.index + map[0].length) : body,
    }
}

/** The imports that have no copy in the graph. */
export function importsNotKept(source: AppSource): Extract<AppImport, { kind: 'remote' }>[] {
    return source.imports.filter((entry) => entry.kind === 'remote')
}

/**
 * The block's text with one import's address changed to `reference`, and nothing else touched, so the
 * edit is as small as the change. Null when the address is not written in the block as JSON writes it.
 */
export function withImportAddress(body: string, entry: AppImport, reference: string): string | null {
    const map = IMPORT_MAP.exec(body)
    if (!map) return null
    const written = JSON.stringify(entry.address)
    const start = map.index + map[0].indexOf(map[1])
    const key = new RegExp(`${escapeRegExp(JSON.stringify(entry.specifier))}\\s*:\\s*${escapeRegExp(written)}`)
    const found = key.exec(map[1])
    if (!found) return null
    const at = start + found.index + found[0].length - written.length
    return body.slice(0, at) + JSON.stringify(reference) + body.slice(at + written.length)
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
