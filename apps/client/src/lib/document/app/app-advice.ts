/**
 * What an App Block's author should know before EtherPK runs the block (ADR 0219, ADR 0220): the
 * things a browser would let a page do that an App Frame refuses, said once, in words, before anyone
 * finds them by trial and error. The Headless Client's `app check` prints this advice beside what it saw
 * when it ran the app.
 *
 * Advice is read from the block's text with patterns, as app-block.ts reads it. It can miss an address
 * a script builds, and it can name a use of `localStorage` that the app already guards. It never
 * decides whether an app runs: the frame's policy does that (app-frame-policy.ts).
 */
import { codeLineText, fencedBlocks, fenceLineInfo } from '../fenced-code'
import { APP_DEFAULT_TITLE, APP_FENCE_INFO, APP_HEIGHT_CHANGES_MAX, APP_HEIGHT_EVERY_MS, APP_HEIGHT_MAX, APP_HEIGHT_MIN, APP_HEIGHT_WINDOW_MS, clampAppHeight, readAppSource } from './app-block'

/** How bad a piece of advice is: the app will not run as written, it will run with a part missing, or it is worth knowing. */
export type AppAdviceLevel = 'error' | 'warning' | 'note'

export interface AppAdvice {
    level: AppAdviceLevel
    /** A stable name for the kind of advice, for a program that reads `--json`. */
    code: string
    message: string
}

/**
 * The size past which typing in a block's code slows down in the editor. Measured on 2026-12-13 in
 * Chromium on a desktop: a key typed inside the code took about 10 ms at 120 KB, 25 ms at 500 KB and
 * 90 ms at 2 MB.
 */
export const APP_BLOCK_COMFORTABLE_BYTES = 500 * 1024

/** At most this many addresses are named one by one; the rest are counted. */
const ADDRESSES_NAMED = 8

const WHOLE_DOCUMENT = /<!doctype\b|<html[\s>]|<head[\s>]|<body[\s>]/i
const STORAGE = /\b(localStorage|sessionStorage|indexedDB)\b|\bdocument\.cookie\b/
const NETWORK = /\b(fetch|sendBeacon)\s*\(|\bnew\s+(XMLHttpRequest|WebSocket|EventSource)\b/
const DEVICE_THEME = /(prefers-color-scheme)/
const REFUSED_CALL = /\b(alert|confirm|prompt|window\.open|window\.print)\s*\(|<(form)\b|\b(download)\s*=/
const HEIGHT_META_CONTENT = /<meta\b[^>]*\bname\s*=\s*["']?etherpk:height["']?[^>]*\bcontent\s*=\s*["']?\s*(\d{1,7})|<meta\b[^>]*\bcontent\s*=\s*["']?\s*(\d{1,7})[^>]*\bname\s*=\s*["']?etherpk:height/i

/** An element's opening tag, and its name. */
const TAG = /<([a-zA-Z][\w-]*)\b([^>]*)>/g
/** An attribute that names an address. */
const ADDRESS_ATTRIBUTE = /\b(src|href|poster|data|action|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi
/** A `url(...)` or an `@import` in CSS. */
const CSS_ADDRESS = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)|@import\s+(?:url\()?\s*["']([^"']+)["']/gi

/** An address the frame lets an app use: one it carries in itself, or a place in its own document. */
function isOwnAddress(address: string): boolean {
    return /^(data:|blob:|#|javascript:|about:)/i.test(address.trim()) || address.trim() === ''
}

interface FoundAddress {
    address: string
    /** `link` for a link a person follows, `load` for anything the browser fetches. */
    kind: 'link' | 'load'
}

/** An address and where in the markup it was written. */
interface Placed extends FoundAddress {
    at: number
}

/** The first of a match's groups that matched, or ''. Each pattern above writes one value in several quotings. */
function firstGroup(match: RegExpMatchArray, from: number): string {
    return match.slice(from).find((group) => group !== undefined) ?? ''
}

/**
 * The candidates of a `srcset`. A candidate is an address and a descriptor, and an address runs to
 * whitespace, so a comma inside a data: address stays in it and one at its end separates candidates.
 */
function srcsetAddresses(value: string, at: number): Placed[] {
    return [...value.matchAll(/(\S+)(?:\s+[^,]*)?(?:,|$)/g)].map((candidate) => ({ at: at + (candidate.index ?? 0), address: candidate[1].replace(/,$/, ''), kind: 'load' }))
}

/** The addresses in one opening tag's attributes. */
function tagAddresses(tag: RegExpMatchArray): Placed[] {
    const kind: FoundAddress['kind'] = /^(a|area)$/i.test(tag[1]) ? 'link' : 'load'
    return [...tag[2].matchAll(ADDRESS_ATTRIBUTE)].flatMap((attribute) => {
        const at = (tag.index ?? 0) + (attribute.index ?? 0)
        const value = firstGroup(attribute, 2)
        return attribute[1].toLowerCase() === 'srcset' ? srcsetAddresses(value, at) : [{ at, address: value, kind }]
    })
}

/** The addresses the markup names, each once, in the order they first appear. */
export function addressesIn(markup: string): FoundAddress[] {
    const placed: Placed[] = [
        ...[...markup.matchAll(TAG)].flatMap(tagAddresses),
        ...[...markup.matchAll(CSS_ADDRESS)].map((css): Placed => ({ at: css.index, address: firstGroup(css, 1), kind: 'load' })),
    ]
    const found = new Map<string, FoundAddress>()
    for (const entry of placed.sort((x, y) => x.at - y.at)) {
        const address = entry.address.trim()
        if (!isOwnAddress(address) && !found.has(address)) found.set(address, { address, kind: entry.kind })
    }
    return [...found.values()]
}

function named(addresses: readonly FoundAddress[]): string {
    const shown = addresses.slice(0, ADDRESSES_NAMED).map((entry) => entry.address)
    const more = addresses.length - shown.length
    return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ')
}

function hostOf(address: string): string {
    try {
        return new URL(address).host
    } catch {
        return address
    }
}

function importAdvice(body: string): AppAdvice[] {
    const source = readAppSource(body)
    if (source.importMapProblem !== null) return [{ level: 'error', code: 'import-map', message: `${source.importMapProblem} EtherPK shows this message in place of the app.` }]
    const advice: AppAdvice[] = []
    for (const entry of source.imports) {
        if (entry.kind === 'unsupported') {
            advice.push({ level: 'error', code: 'import-unsupported', message: `"${entry.specifier}" is imported from ${entry.address}, which is neither a file under assets nor an https address. EtherPK does not start the app.` })
        } else if (entry.kind === 'remote') {
            advice.push({
                level: 'warning',
                code: 'import-not-kept',
                message: `"${entry.specifier}" is imported from ${hostOf(entry.address)}, and EtherPK never fetches it when the document opens. Put the file in the graph's assets and name it in the import map, or select Keep a copy in EtherPK.`,
            })
        }
    }
    return advice
}

function addressAdvice(markup: string): AppAdvice[] {
    const addresses = addressesIn(markup)
    const loads = addresses.filter((entry) => entry.kind === 'load')
    const links = addresses.filter((entry) => entry.kind === 'link')
    const advice: AppAdvice[] = []
    if (loads.length > 0) {
        advice.push({
            level: 'warning',
            code: 'load-refused',
            message: `The frame refuses to load ${named(loads)}: an app can load nothing from an address. Put styles in a <style> element, and pictures and fonts in the block as data: addresses.`,
        })
    }
    if (links.length > 0) {
        advice.push({ level: 'warning', code: 'link-refused', message: `In EtherPK, a link in an app goes nowhere: ${named(links)}.` })
    }
    return advice
}

function heightAdvice(body: string): AppAdvice[] {
    const match = HEIGHT_META_CONTENT.exec(body)
    const asked = match ? Number(match[1] ?? match[2]) : null
    if (asked === null || clampAppHeight(asked) === asked) return []
    return [{ level: 'warning', code: 'height-range', message: `The app asks for a height of ${asked} pixels. A frame is ${APP_HEIGHT_MIN} to ${APP_HEIGHT_MAX} pixels tall, so EtherPK makes it ${clampAppHeight(asked)}.` }]
}

/** Each pattern that names something the frame takes away, with what to say. */
const PATTERN_ADVICE: { pattern: RegExp; advice: (found: string) => AppAdvice }[] = [
    // `found` is the pattern's first group that matched: the name of what the app uses.
    {
        pattern: STORAGE,
        advice: (found) => ({
            level: 'warning',
            code: 'storage',
            message: `The app uses ${found}. The frame has no storage: using ${found} throws, and nothing is kept when the app starts again. Keep data a person wants to keep as text in the block.`,
        }),
    },
    {
        pattern: NETWORK,
        advice: (found) => ({ level: 'warning', code: 'network', message: `The app uses ${found}. The frame has no network, so every request fails.` }),
    },
    {
        pattern: DEVICE_THEME,
        advice: () => ({
            level: 'warning',
            code: 'device-theme',
            message: `The app reads prefers-color-scheme, which follows the device. In EtherPK the page's theme can differ from the device's. Use the --app-* colour variables, light-dark() in CSS, or getComputedStyle(document.documentElement).colorScheme.`,
        }),
    },
    {
        pattern: REFUSED_CALL,
        advice: (found) => ({ level: 'warning', code: 'refused-call', message: `The app uses ${found === 'form' ? 'a <form>' : found}. The frame allows no dialogs, windows, forms, printing or downloads.` }),
    },
]

/** Everything worth telling the author of one App Block, given the block's text. Never throws. */
export function adviseOnApp(body: string): AppAdvice[] {
    const source = readAppSource(body)
    const advice: AppAdvice[] = [...importAdvice(body), ...addressAdvice(source.markup), ...heightAdvice(body)]
    for (const { pattern, advice: say } of PATTERN_ADVICE) {
        const found = pattern.exec(source.markup)
        if (found) advice.push(say(found.slice(1).find((group) => group !== undefined) ?? found[0]))
    }
    if (WHOLE_DOCUMENT.test(body)) {
        advice.push({ level: 'note', code: 'whole-document', message: 'The block holds a doctype, <html>, <head> or <body>. EtherPK writes the document around the block and puts the block in its body, so they can be left out.' })
    }
    if (source.title === APP_DEFAULT_TITLE && !/<title\b/i.test(body)) {
        advice.push({ level: 'note', code: 'no-title', message: 'The block has no <title>, so EtherPK calls the app App.' })
    }
    const bytes = new TextEncoder().encode(body).byteLength
    if (bytes > APP_BLOCK_COMFORTABLE_BYTES) {
        advice.push({
            level: 'warning',
            code: 'large',
            message: `The block is ${Math.round(bytes / 1024)} KB. Past about ${APP_BLOCK_COMFORTABLE_BYTES / 1024} KB, typing in its code in EtherPK slows down. Move large data or code into an ES module under assets, and import it.`,
        })
    }
    return advice
}

/** An App Block found in a document: the code between its fences, and the line its opening fence is on (1-based). */
export interface FoundAppBlock {
    line: number
    body: string
}

/** Every App Block in a document's text, in order, with the indentation of its outline block taken off. */
export function appBlocksIn(text: string): FoundAppBlock[] {
    const lines = text.split('\n')
    return fencedBlocks(lines)
        .filter((block) => fenceLineInfo(lines[block.start])?.info === APP_FENCE_INFO)
        .sort((a, b) => a.start - b.start)
        .map((block) => ({ line: block.start + 1, body: lines.slice(block.start + 1, block.end).map((line) => codeLineText(line, block.fenceColumn)).join('\n') }))
}

/** A height an app reported, and when, in milliseconds from any start. */
export interface HeightReport {
    at: number
    height: number
}

export interface HeightFollow {
    /** Each change the frame makes, in order. */
    changes: HeightReport[]
    /** When the frame stopped following, or null when it kept following to the last report. */
    heldAt: number | null
}

/**
 * The heights a frame takes from its app's reports, where the app names no height, as the editor's
 * widget applies them (`takeHeight` in app-fence.ts): at most one change every APP_HEIGHT_EVERY_MS, the
 * last report waiting wins, and the frame stays as it is once it has made more than
 * APP_HEIGHT_CHANGES_MAX changes within APP_HEIGHT_WINDOW_MS.
 */
export function followAppHeights(reports: readonly HeightReport[]): HeightFollow {
    const changes: HeightReport[] = []
    let recent: number[] = []
    let current: number | null = null
    let heldAt: number | null = null
    let pending: HeightReport | null = null
    const apply = (report: HeightReport) => {
        if (heldAt !== null || report.height === current) return
        recent = [...recent.filter((at) => report.at - at < APP_HEIGHT_WINDOW_MS), report.at]
        if (recent.length > APP_HEIGHT_CHANGES_MAX) {
            heldAt = report.at
            return
        }
        current = report.height
        changes.push(report)
    }
    for (const report of [...reports].sort((a, b) => a.at - b.at)) {
        if (pending && pending.at <= report.at) apply(pending)
        pending = null
        const height = clampAppHeight(report.height)
        const wait = APP_HEIGHT_EVERY_MS - (report.at - (recent.at(-1) ?? -Infinity))
        if (wait <= 0) apply({ at: report.at, height })
        else pending = { at: report.at + wait, height }
    }
    if (pending) apply(pending)
    return { changes, heldAt }
}
