/**
 * Writes the table of icons a [[Node]] can carry (`table.generated.ts`) from the chosen list
 * (`chosen.json`) and the two icon packages' SVG files, read as text. `node-icons.test.ts` holds the
 * committed table to what this writes from the versions the Client's `package.json` pins, and writes
 * it again when the test is run with `--update`.
 *
 * Only path data leaves this file. A Tabler icon whose markup is anything but `<path d="…"/>`
 * elements, a few of them with `fill="currentColor"`, stops the run, and so does a Simple Icons mark
 * that is anything but a title and one path. A change in how either set writes its files is then seen
 * here and not on a Node.
 */

/** The chosen list: `chosen.json`. */
export interface ChosenIcons {
    /** The version of each package the list was chosen from. */
    version: { '@tabler/icons': string; 'simple-icons': string }
    /** The picker's groups, in order, each with its icons in order. */
    groups: Record<string, string[]>
    /** What an icon is called where its name does not read well: a brand as the brand writes it, letters said one by one. */
    labels: Record<string, string>
    /**
     * The icons that are not Tabler's: the set each is drawn from, its file there, and the brand's own
     * name. Where Simple Icons records a licence of the mark's own: that licence, where the mark is
     * published, and whom it is by when the licence asks for the name.
     */
    sources: Record<string, { set: string; slug: string; title: string } & Partial<MarkLicence>>
    /**
     * The brands Tabler draws whose mark carries a licence of its own, as Simple Icons records it
     * under `slug`: the notices name each, since Tabler's licence covers Tabler's drawing alone.
     */
    marks?: Record<string, { slug: string; title: string } & MarkLicence>
    /**
     * Tabler's file for an icon whose name here is no longer Tabler's: a name is written into
     * documents and stays, whatever Tabler calls the icon in a later version.
     */
    files?: Record<string, string>
}

/** The licence a brand's mark carries of its own. */
export interface MarkLicence {
    /** Its SPDX name: one of {@link MARK_LICENCES}. */
    licence: string
    /** Where the brand publishes the mark. */
    source: string
    /** Whom the mark is by, where the licence asks for the name. */
    by?: string
}

/**
 * The licences a mark of the set may carry, each with where its text is. A mark under any other
 * licence is not taken: a share-alike licence would reach the drawings around it, and one that
 * asks for a copyright line needs that line in the notices first.
 */
export const MARK_LICENCES: Readonly<Record<string, string>> = {
    'Apache-2.0': 'https://www.apache.org/licenses/LICENSE-2.0',
    'CC-BY-3.0': 'https://creativecommons.org/licenses/by/3.0/legalcode',
    'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/legalcode',
    'CC0-1.0': 'https://creativecommons.org/publicdomain/zero/1.0/legalcode',
    MIT: 'https://opensource.org/license/mit',
}

/** How the generator reads one icon's SVG file: Tabler's outline icon `name`, or the Simple Icons mark `name`. */
export type ReadIcon = (set: '@tabler/icons' | 'simple-icons', name: string) => string

/** Path data: the letters of the path grammar, digits, and what separates numbers. */
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/
/** The frame Tabler puts first in every icon: a transparent square over the whole grid. */
const FRAME = /^<path stroke="none" d="M0 0h24v24H0z" fill="none" ?\/>$/
/** Tabler's outer element as every outline icon writes it, but for its class. */
const OUTER = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="[a-z0-9 -]+" ?>$/
/** A Simple Icons file whole: a title and one path, filled, on the same 24-unit grid. */
const SIMPLE = /^<svg role="img" viewBox="0 0 24 24" xmlns="http:\/\/www\.w3\.org\/2000\/svg"><title>[^<>]*<\/title><path d="([^"<>&]+)"\/><\/svg>$/
/** A name as a record carries it: lower-case letters and digits, in words joined by single hyphens. */
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/

/** The paths of the Tabler icon `name`, in the file's order, without the frame, and which of them are filled as well as drawn. */
function tablerPaths(name: string, text: string): { paths: string[]; dots: number[] } {
    const flat = text.replace(/\s+/g, ' ').trim()
    const open = flat.indexOf('>') + 1
    const close = flat.lastIndexOf('</svg>')
    if (close < 0 || !OUTER.test(flat.slice(0, open))) throw new Error(`${name}: the outer svg element is not the one expected`)
    const paths: string[] = []
    const dots: number[] = []
    for (const element of flat.slice(open, close).trim().match(/<[^>]+>/g) ?? []) {
        if (FRAME.test(element)) continue
        // A path is drawn as a line. The few that are a dot carry `fill="currentColor"` as well.
        const match = /^<path d="([^"<>&]+)"( fill="currentColor")? ?\/>$/.exec(element)
        if (!match) throw new Error(`${name}: an element that is not a plain path: ${element}`)
        if (!PATH_DATA.test(match[1])) throw new Error(`${name}: path data with a character outside the path grammar`)
        if (match[2]) dots.push(paths.length)
        paths.push(match[1])
    }
    if (paths.length === 0) throw new Error(`${name}: no path`)
    return { paths, dots }
}

/** The one path of a Simple Icons mark. */
function simplePath(name: string, text: string): string {
    const match = SIMPLE.exec(text.trim())
    if (!match) throw new Error(`${name}: the Simple Icons file is not a title and one path`)
    if (!PATH_DATA.test(match[1])) throw new Error(`${name}: path data with a character outside the path grammar`)
    return match[1]
}

const quoted = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** The names of `chosen`, in the groups' order, each checked: a name's spelling, chosen once, and every source in a group. */
export function chosenNames(chosen: ChosenIcons): string[] {
    const all = Object.values(chosen.groups).flat()
    const seen = new Set<string>()
    for (const name of all) {
        if (!NAME.test(name) || name.length > 64) throw new Error(`${name}: not a name of lower-case letters and digits in words joined by hyphens`)
        if (seen.has(name)) throw new Error(`${name}: chosen twice`)
        seen.add(name)
    }
    checkSources(chosen, seen)
    checkMarks(chosen, seen)
    for (const name of Object.keys(chosen.labels)) if (!seen.has(name)) throw new Error(`${name}: has a label and is in no group`)
    return all
}

/** A mark's licence checked: one the set may carry, with where the mark is published. */
function checkLicence(name: string, mark: Partial<MarkLicence>): void {
    if (mark.licence === undefined && mark.source === undefined && mark.by === undefined) return
    if (mark.licence === undefined || !Object.hasOwn(MARK_LICENCES, mark.licence)) throw new Error(`${name}: a licence the set does not take: ${mark.licence}`)
    if (!mark.source || !/^https:\/\/[^\s<>|]+$/.test(mark.source)) throw new Error(`${name}: a licensed mark says where it is published`)
    if (mark.by !== undefined && !/^[^|<>\n]+$/.test(mark.by)) throw new Error(`${name}: whom a mark is by is plain words`)
}

/** Whether `name` is an icon of a group that Tabler draws. */
const tablerDrawn = (chosen: ChosenIcons, grouped: ReadonlySet<string>, name: string) => grouped.has(name) && !Object.hasOwn(chosen.sources, name)

/** Each licensed Tabler brand and each renamed file of `chosen` checked: a name that is in a group and is Tabler's to draw. */
function checkMarks(chosen: ChosenIcons, grouped: ReadonlySet<string>): void {
    for (const [name, mark] of Object.entries(chosen.marks ?? {})) {
        if (!tablerDrawn(chosen, grouped, name)) throw new Error(`${name}: a licensed mark is a Tabler icon of a group`)
        if (!/^[a-z0-9_]+$/.test(mark.slug)) throw new Error(`${name}: a slug that is not a file name: ${mark.slug}`)
        checkLicence(name, mark)
        if (mark.licence === undefined) throw new Error(`${name}: a licensed mark names its licence`)
    }
    checkFiles(chosen, grouped)
}

/** Each renamed file of `chosen` checked: for a Tabler icon of a group, and a name with no path in it. */
function checkFiles(chosen: ChosenIcons, grouped: ReadonlySet<string>): void {
    for (const [name, file] of Object.entries(chosen.files ?? {})) {
        if (!tablerDrawn(chosen, grouped, name)) throw new Error(`${name}: a renamed file is for a Tabler icon of a group`)
        if (!NAME.test(file)) throw new Error(`${name}: Tabler's file is a name and no path: ${file}`)
    }
}

/**
 * The rows of the notices' table of marks with a licence of their own, in the list's order: the
 * Simple Icons marks, then the brands Tabler draws. `node-icons.test.ts` holds the notices to them.
 */
export function markNoticeRows(chosen: ChosenIcons): string[] {
    const row = (title: string, mark: Partial<MarkLicence>, change: string) => `| ${title} | [${mark.licence}](${MARK_LICENCES[mark.licence!]})${mark.by ? `, by ${mark.by}` : ''}${change} | <${mark.source}> |`
    const simple = Object.values(chosen.sources)
        .filter((source) => source.licence !== undefined)
        // A licence that asks for the name asks for the change to be said too.
        .map((source) => row(source.title, source, source.by ? ', reduced to one colour' : ''))
    const tabler = Object.values(chosen.marks ?? {}).map((mark) => row(mark.title, mark, ', drawn again as a line icon by Tabler Icons'))
    return [...simple, ...tabler]
}

/** Each source of `chosen` checked: a set the generator knows, a slug that is a file's name and no path, and a name that is in a group. */
function checkSources(chosen: ChosenIcons, grouped: ReadonlySet<string>): void {
    for (const [name, source] of Object.entries(chosen.sources)) {
        if (source.set !== 'simple-icons') throw new Error(`${name}: a source this generator does not know: ${source.set}`)
        if (!/^[a-z0-9_]+$/.test(source.slug)) throw new Error(`${name}: a slug that is not a file name: ${source.slug}`)
        if (!grouped.has(name)) throw new Error(`${name}: has a source and is in no group`)
        checkLicence(name, source)
    }
}

/** The text of `table.generated.ts` for `chosen`, with each icon's file read by `read`. */
export function nodeIconsModule(chosen: ChosenIcons, read: ReadIcon): string {
    const all = chosenNames(chosen)
    const filled = all.filter((name) => chosen.sources[name])
    const lines: string[] = [
        '/**',
        ` * The icons a [[Node]] of a [[Mind Map]] can carry, ${all.length} of them, each as path data on a 24-unit grid:`,
        ' *',
        ` * - ${all.length - filled.length} of Tabler Icons ${chosen.version['@tabler/icons']} (MIT, Copyright (c) 2020-2026 Paweł Kuna), outline style, under Tabler's`,
        " *   own names. `draw: 'line'`: the paths in the file's order, without Tabler's transparent frame, drawn",
        ' *   as a line. A path listed in `dots` is filled as well.',
        ` * - ${filled.length} brand marks of Simple Icons ${chosen.version['simple-icons']} (CC0-1.0 for the collection: a mark may carry a licence`,
        " *   of its own, and every mark is its brand's trademark), for brands Tabler has no icon for, under names",
        " *   EtherPK gives them in Tabler's brand spelling. `draw: 'fill'`: one path, filled, with no line.",
        ' *',
        ' * The licences are in `THIRD-PARTY-NOTICES.md`, which the Client serves at `/third-party-notices.txt`.',
        ' *',
        ' * Generated by `generate.ts` from `chosen.json`: do not edit. A name here is written into documents,',
        ' * so one that a release has shipped is never removed or respelled.',
        ' */',
        '',
        "import type { NodeIcon } from './node-icons'",
        '',
        `export const NODE_ICON_SET_VERSIONS = { '@tabler/icons': ${quoted(chosen.version['@tabler/icons'])}, 'simple-icons': ${quoted(chosen.version['simple-icons'])} } as const`,
        '',
        '/** The groups the picker shows, in order, each with its icons in order. */',
        'export const NODE_ICON_GROUPS: readonly { name: string; icons: readonly string[] }[] = [',
        ...Object.entries(chosen.groups).map(([group, names]) => `    { name: ${quoted(group)}, icons: [${names.map(quoted).join(', ')}] },`),
        ']',
        '',
        "/** Each icon by its name. Constant text from the two packages, never a document's or a person's. */",
        'export const NODE_ICONS: Readonly<Record<string, NodeIcon>> = {',
    ]
    for (const name of all) {
        const source = chosen.sources[name]
        const label = chosen.labels[name] ?? source?.title
        const said = label === undefined ? '' : `, label: ${quoted(label)}`
        if (source) {
            lines.push(`    ${quoted(name)}: { draw: 'fill', paths: [${quoted(simplePath(name, read('simple-icons', source.slug)))}]${said} },`)
            continue
        }
        const { paths, dots } = tablerPaths(name, read('@tabler/icons', chosen.files?.[name] ?? name))
        lines.push(`    ${quoted(name)}: { draw: 'line', paths: [${paths.map(quoted).join(', ')}]${dots.length > 0 ? `, dots: [${dots.join(', ')}]` : ''}${said} },`)
    }
    lines.push('}', '')
    return lines.join('\n')
}
