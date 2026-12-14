/**
 * A [[Mind Map]] as a picture drawn from its page's text alone (ADR 0238): the Library's thumbnail,
 * what a published page and a print show. Nothing is measured, since there is no page to measure in:
 * a [[Node]]'s size is reckoned from its words, and the layout, the [[Branch Line]]s, the [[Connector]]s and
 * the [[Pen Line]]s are the map's own. A hand-placed Node stands where its record says. A Node's icon
 * is drawn from the table of icons its caller gives (`icons/node-icons.ts`), which is loaded apart
 * from the map: with none given, a Node with an icon is drawn as a Node of words.
 *
 * Pure: text in, boxes and paths out, and {@link pictureSvg} writes them as an SVG document.
 */

import { inkFor } from '#lib/contrast-ink.js'
import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'
import { parseImageLine } from '../image-line'
import { inlineParts } from '../inline-parts'
import { bulletContent, taskDone } from '../outliner'
import { boundsOf as strokeBounds } from '../pen/pen-geometry'
import { branchLinePaths } from './branch-lines'
import { FILLED_MARK, ICON_BOX, ICON_LINE, iconOf, loadNodeIcons, type NodeIcon, type NodeIconTable, TILE_PAD, TILE_RADIUS } from './icons/node-icons'
import { type Box, layoutMap, type Size } from './layout'
import { readMapBlock } from './map-block'
import { inkOnMap, inkOrigin, readInks } from './map-inks'
import { linkShape, readLinks } from './map-links'
import { namedBullets, nodeFills, nodeIcons, nodePlaces, nodeStack } from './named-nodes'
import { type MapNode, type NodeKind, nodeKind, nodeTree } from './node-tree'
import { layerOf, lineDepth, type StackKind } from './stacking'
import { withoutWrittenId } from './written-id'

export interface PictureNode extends Box {
    /** The map's centre, a Node of the first two levels, or one further out: each is drawn its own way. */
    kind: NodeKind
    /** Its words, wrapped to its width. */
    lines: string[]
    /** Whether it is a task, and done. */
    task?: boolean
    /** Whether its body holds a picture, which is drawn as an empty frame. */
    picture: boolean
    /** Where it stands among what it overlaps (`stacking.ts`): zero unless a `stack` record says. */
    z: number
    /** The colour it is filled with (`#rrggbb`), when a `fill` record gives it one. Behind its icon alone, when it carries one. */
    fill?: string
    /** The icon it carries, when an `icon` record names one the table given has: it is then drawn as the icon, with its words under it. */
    icon?: NodeIcon
}

export interface PictureInk {
    d: string
    /** The SVG transform that puts its path on the map. */
    transform: string
    colour: string
    width: number
    filled: boolean
    highlighter: boolean
    z: number
}

export interface PictureLink {
    d: string
    heads: string[]
    dashed: boolean
    label: string
    at: { x: number; y: number }
    /** The `z` it is drawn at: that of the Node nearer the front of its two (`stacking.ts`). */
    z: number
}

export interface PictureBranchLine {
    d: string
    /** The `z` it is drawn at: that of the Node nearer the front of the two it joins. */
    z: number
}

/** One thing a picture draws, in the order {@link stacked} gives. */
export type PicturePart = { part: 'branch'; line: PictureBranchLine } | { part: 'link'; link: PictureLink } | { part: 'node'; node: PictureNode } | { part: 'ink'; ink: PictureInk }

export interface MapPicture {
    /** The picture's bounds in map units: everything drawn, with room round it. */
    x: number
    y: number
    width: number
    height: number
    nodes: PictureNode[]
    branchLines: PictureBranchLine[]
    links: PictureLink[]
    inks: PictureInk[]
}

/** The sizes a Node is reckoned at: the map's own type, with an average letter's width. */
const FONT = 16
const LETTER = FONT * 0.54
const ROW = 27
const PAD_X = 14
const PAD_Y = 7
const MAX_WORDS_WIDTH = 290
/** A picture in a Node's body, drawn as a frame of this size. */
const FRAME = { w: 200, h: 120 }
const MARGIN = 24
/** A Node with an icon: the room round it, the gap between the icon and its caption, and the width its caption wraps to. */
const ICON_PAD = { x: 8, y: 4 }
const ICON_GAP = 2
const MAX_CAPTION_WIDTH = 192

/** A Node's words as they read: a link by its label, a wikilink by its concept, a picture by its label. */
export function plainWords(text: string): string {
    return inlineParts(text)
        .map((part) => {
            if (part.kind === 'wikilink') return part.concept
            if (part.kind === 'image') return part.alt.replace(/\|\d+(x\d+)?$/, '')
            return part.kind === 'break' ? ' ' : part.text
        })
        .join('')
        .replace(/\s+/g, ' ')
        .trim()
}

/** `words` broken into rows no wider than a Node's words can be (`width`), at an average letter's width. */
export function wrapWords(words: string, width = MAX_WORDS_WIDTH): string[] {
    const fit = Math.floor(width / LETTER)
    const rows: string[] = []
    let row = ''
    for (const word of words.split(' ')) {
        if (row !== '' && row.length + 1 + word.length > fit) {
            rows.push(row)
            row = word
        } else row = row === '' ? word : `${row} ${word}`
    }
    rows.push(row)
    return rows
}

function titleOf(lines: readonly string[], node: MapNode): { words: string; task: boolean | undefined } {
    const task = taskDone(lines[node.line])
    return { words: plainWords(bulletContent(withoutWrittenId(lines[node.line])).trim()), task }
}

/**
 * The size a Node is reckoned at, from its rows and whether its body holds a picture. The picture's
 * frame ends the Node, as far from its foot as from its sides, as the map draws one (`NodeBox.svelte`).
 */
function sizeOf(rows: readonly string[], task: boolean, picture: boolean): Size {
    const words = Math.max(...rows.map((row) => row.length)) * LETTER + (task ? 24 : 0)
    return { w: Math.round(Math.max(44, words, picture ? FRAME.w : 0) + 2 * PAD_X), h: PAD_Y + rows.length * ROW + (picture ? 4 + FRAME.h + PAD_X : PAD_Y) }
}

/** The side of the square a Node's icon stands in: the icon's own, and the tile's when the Node has a colour. */
const iconSide = (tile: boolean) => ICON_BOX + (tile ? 2 * TILE_PAD : 0)

/** The size a Node with an icon is reckoned at: the icon's square over its caption's rows, when it has words. */
function iconSizeOf(rows: readonly string[], task: boolean, picture: boolean, tile: boolean): Size {
    const worded = rows.some((row) => row !== '') || task
    const words = worded ? Math.max(...rows.map((row) => row.length)) * LETTER + (task ? 24 : 0) : 0
    const h = 2 * ICON_PAD.y + iconSide(tile) + (worded ? ICON_GAP + rows.length * ROW : 0) + (picture ? FRAME.h + 8 : 0)
    return { w: Math.round(Math.max(72, words + 2 * ICON_PAD.x, picture ? FRAME.w + 2 * ICON_PAD.x : 0)), h }
}

/** The bounds of every box and Pen Line of the picture, with room round them. */
function boundsOf(boxes: Iterable<Box>, inks: readonly (readonly number[])[]): Box {
    let [x1, y1, x2, y2] = [Infinity, Infinity, -Infinity, -Infinity]
    const take = (ax: number, ay: number, bx: number, by: number) => {
        ;[x1, y1, x2, y2] = [Math.min(x1, ax), Math.min(y1, ay), Math.max(x2, bx), Math.max(y2, by)]
    }
    for (const box of boxes) take(box.x, box.y, box.x + box.w, box.y + box.h)
    for (const points of inks) take(...strokeBounds(points, 4))
    return { x: x1 - MARGIN, y: y1 - MARGIN, w: x2 - x1 + 2 * MARGIN, h: y2 - y1 + 2 * MARGIN }
}

const matrix = (m: readonly number[]) => `matrix(${m.map((value) => Math.round(value * 1000) / 1000).join(' ')})`

/** Whether the page whose text is `text` has an `icon` record in its Mind Map Block, read as the map reads it. */
export function holdsIcons(text: string): boolean {
    const block = readMapBlock(text.split('\n'))
    return block !== null && [...block.records.values()].some((record) => record.kind === 'icon')
}

/**
 * The table of Node icons for pictures of the pages whose texts are `texts`: loaded when one of them
 * has an `icon` record, and nothing otherwise. Nothing too when the table cannot be loaded: the
 * pictures are then drawn with the Nodes' words alone, and `failed` is told, to say so.
 */
export async function pictureIcons(
    texts: readonly string[],
    load: () => Promise<NodeIconTable> = loadNodeIcons,
    failed: (error: unknown) => void = (error) => console.error('[mind map] could not load the icons for a picture', error),
): Promise<NodeIconTable | undefined> {
    if (!texts.some(holdsIcons)) return undefined
    try {
        return await load()
    } catch (error) {
        failed(error)
        return undefined
    }
}

/**
 * The picture of the Mind Map whose page is `text`, or null when the page has no Node to draw.
 * `measured` gives the Nodes' sizes as a View drew them, by line, where there is one: a Node with
 * none is reckoned from its words. `icons` is the table of Node icons, where the caller has loaded
 * it: without it no icon is drawn.
 */
export function mapPicture(text: string, measured: ReadonlyMap<number, Size> = new Map(), icons?: NodeIconTable): MapPicture | null {
    const lines = text.split('\n')
    const tree = nodeTree(lines)
    if (tree.nodes.length === 0) return null
    const block = readMapBlock(lines)
    const named = namedBullets(lines)
    const told = new Map(tree.nodes.map((node) => [node.line, { ...titleOf(lines, node), picture: node.body.some((line) => parseImageLine(lines[line]) !== null) }]))
    const fills = nodeFills(block, named, lines)
    // The icon of each Node whose record names one the table has: a name it lacks leaves a Node of words.
    const drawn = new Map(
        [...nodeIcons(block, named, lines)].flatMap(([line, name]): [number, NodeIcon][] => {
            const icon = iconOf(icons, name)
            return icon ? [[line, icon]] : []
        }),
    )
    const rows = new Map(tree.nodes.map((node) => [node.line, wrapWords(told.get(node.line)!.words, drawn.has(node.line) ? MAX_CAPTION_WIDTH : MAX_WORDS_WIDTH)]))
    const reckoned = (line: number): Size => {
        const { task, picture } = told.get(line)!
        return drawn.has(line) ? iconSizeOf(rows.get(line)!, task !== undefined, picture, fills.has(line)) : sizeOf(rows.get(line)!, task !== undefined, picture)
    }
    const sizes = new Map(tree.nodes.map((node) => [node.line, measured.get(node.line) ?? reckoned(node.line)]))
    const placed = nodePlaces(block, named, lines)
    const boxes = layoutMap({ tree, sizes, placed })
    const inks = readInks(block, named).inks.filter((ink) => inkOrigin(ink, boxes) !== null)
    const stack = nodeStack(block, named, lines)
    const depth = (line: number) => stack.get(line) ?? 0
    const bounds = boundsOf(boxes.values(), inks.map((ink) => inkOnMap(ink, boxes)!))
    return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.w,
        height: bounds.h,
        nodes: tree.nodes.map((node) => ({ ...boxes.get(node.line)!, z: stack.get(node.line) ?? 0, kind: nodeKind(node, tree.roots[0]), lines: rows.get(node.line)!, picture: told.get(node.line)!.picture, ...(told.get(node.line)!.task === undefined ? {} : { task: told.get(node.line)!.task }), ...(fills.has(node.line) ? { fill: fills.get(node.line) } : {}), ...(drawn.has(node.line) ? { icon: drawn.get(node.line) } : {}) })),
        branchLines: branchLinePaths(tree, boxes).map((path) => ({ d: path.d, z: lineDepth(depth(path.from), depth(path.key)) })),
        links: readLinks(block, named).links.flatMap((link) => {
            const shape = linkShape(link, boxes)
            return shape ? [{ d: shape.d, heads: shape.heads, dashed: link.line === 'dashed', label: link.label, at: shape.label, z: lineDepth(depth(link.from), depth(link.to)) }] : []
        }),
        inks: inks.map((ink) => {
            const origin = inkOrigin(ink, boxes)!
            return { d: ink.path, transform: `translate(${origin[0]} ${origin[1]}) ${matrix(ink.matrix)}`, colour: ink.colour, width: ink.width, filled: ink.filled, z: ink.z, highlighter: ink.tool === 'highlighter' }
        }),
    }
}

/** Whether the page whose text is `text` is marked as a Mind Map. */
export function isMindMapText(text: string): boolean {
    return parseFrontmatter(text).data?.mindmap === true
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The colours and washes a picture is written with. The default follows the text colour of whatever page it is put in. */
export interface PictureInkSet {
    /** Lines, borders and words. */
    ink: string
    /** How strongly the Branch Lines, the borders and the Connectors are drawn, from 0 to 1. */
    line: number
}

const FOLLOWS_PAGE: PictureInkSet = { ink: 'currentColor', line: 0.55 }

/** A Node's box as SVG: its own colour, or the wash its place in the tree gives it, outlined where it has none. */
function nodeBoxSvg(node: PictureNode, ink: PictureInkSet, wash: number): string {
    const at = `x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="10"`
    if (node.fill) return `<rect ${at} fill="${escape(node.fill)}"/>`
    return `<rect ${at} fill="${ink.ink}" fill-opacity="${wash}" stroke="${ink.ink}" stroke-opacity="${wash > 0 ? 0 : 0.35}"/>`
}

/** An icon's paths as SVG, in `ink`, with its top left corner at `x`, `y`: a line icon at 48 units, a filled mark at 40 inside the same square. */
function iconPathsSvg(icon: NodeIcon, x: number, y: number, ink: string): string {
    const size = icon.draw === 'fill' ? FILLED_MARK : ICON_BOX
    const inset = (ICON_BOX - size) / 2
    const paint = icon.draw === 'fill' ? `fill="${ink}" stroke="none"` : `fill="none" stroke="${ink}" stroke-width="${ICON_LINE}" stroke-linecap="round" stroke-linejoin="round"`
    // Path data is the table's own constant text, of the path grammar alone (`icons/generate.ts`).
    const paths = icon.paths.map((d, at) => `<path d="${d}"${icon.dots?.includes(at) ? ` fill="${ink}"` : ''}/>`).join('')
    return `<g transform="translate(${x + inset} ${y + inset}) scale(${size / 24})" ${paint}>${paths}</g>`
}

/** A Node with an icon as SVG: the icon with no box, on a tile of the Node's colour when it has one, and its words centred under it. */
function iconNodeSvg(node: PictureNode, icon: NodeIcon, page: PictureInkSet): string {
    const side = iconSide(node.fill !== undefined)
    const [middle, top] = [node.x + node.w / 2, node.y + ICON_PAD.y]
    const tile = node.fill ? `<rect x="${middle - side / 2}" y="${top}" width="${side}" height="${side}" rx="${TILE_RADIUS}" fill="${escape(node.fill)}"/>` : ''
    // On its tile the icon takes the ink that reads on the colour, whatever the page's.
    const mark = iconPathsSvg(icon, middle - ICON_BOX / 2, top + (side - ICON_BOX) / 2, node.fill ? inkFor(node.fill) : page.ink)
    const weight = node.kind === 'leaf' ? 400 : 600
    const under = top + side + ICON_GAP
    const worded = node.lines.some((row) => row !== '')
    const box = node.task === undefined ? '' : `<rect x="${node.x + ICON_PAD.x}" y="${under + 6}" width="15" height="15" rx="3" fill="${node.task ? page.ink : 'none'}" fill-opacity="${page.line}" stroke="${page.ink}" stroke-opacity="${page.line}"/>`
    const words = worded ? `<text font-size="${FONT}" font-weight="${weight}" fill="${page.ink}" text-anchor="middle">${node.lines.map((row, i) => `<tspan x="${middle + (node.task === undefined ? 0 : 12)}" y="${under + ROW * i + 19}">${escape(row)}</tspan>`).join('')}</text>` : ''
    const frame = node.picture ? `<rect x="${middle - FRAME.w / 2}" y="${under + (worded ? node.lines.length * ROW : 0) + 4}" width="${FRAME.w}" height="${FRAME.h}" rx="6" fill="${page.ink}" fill-opacity="0.08" stroke="${page.ink}" stroke-opacity="0.3"/>` : ''
    return `${tile}${mark}${box}${frame}${words}`
}

/** A Node as SVG: its box, its words, a tick box for a task and a frame for a picture. */
function nodeSvg(node: PictureNode, page: PictureInkSet): string {
    if (node.icon) return iconNodeSvg(node, node.icon, page)
    // A Node with a colour of its own is drawn in it, with the ink that reads on it, whatever the page's.
    const ink: PictureInkSet = node.fill ? { ink: inkFor(node.fill), line: page.line } : page
    const wash = node.kind === 'centre' ? 0.16 : node.kind === 'main' ? 0.08 : 0
    const weight = node.kind === 'leaf' ? 400 : 600
    const left = node.x + PAD_X + (node.task === undefined ? 0 : 24)
    const words = node.lines.map((row, i) => `<tspan x="${left}" y="${node.y + PAD_Y + ROW * i + 19}">${escape(row)}</tspan>`).join('')
    const box = node.task === undefined ? '' : `<rect x="${node.x + PAD_X}" y="${node.y + PAD_Y + 6}" width="15" height="15" rx="3" fill="${node.task ? ink.ink : 'none'}" fill-opacity="${ink.line}" stroke="${ink.ink}" stroke-opacity="${ink.line}"/>`
    const frame = node.picture ? `<rect x="${node.x + PAD_X}" y="${node.y + PAD_Y + node.lines.length * ROW + 4}" width="${FRAME.w}" height="${FRAME.h}" rx="6" fill="${ink.ink}" fill-opacity="0.08" stroke="${ink.ink}" stroke-opacity="0.3"/>` : ''
    return `${nodeBoxSvg(node, ink, wash)}${box}${frame}<text font-size="${FONT}" font-weight="${weight}" fill="${ink.ink}">${words}</text>`
}

function linkSvg(link: PictureLink, ink: PictureInkSet): string {
    const stroke = `fill="none" stroke="${ink.ink}" stroke-opacity="${ink.line}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"`
    const label = link.label ? `<text x="${link.at.x}" y="${link.at.y - 6}" font-size="14" text-anchor="middle" fill="${ink.ink}" fill-opacity="0.8">${escape(link.label)}</text>` : ''
    return `<path d="${link.d}" ${stroke}${link.dashed ? ' stroke-dasharray="6 5"' : ''}/>${link.heads.map((d) => `<path d="${d}" ${stroke}/>`).join('')}${label}`
}

/**
 * Everything the picture draws, from what is furthest back to what is in front (`stacking.ts`): at
 * each `z` the Branch Lines, then the Connectors, the Nodes and the Pen Lines.
 */
export function stacked(picture: MapPicture): PicturePart[] {
    const parts: [PicturePart, number, StackKind][] = [
        ...picture.branchLines.map((line): [PicturePart, number, StackKind] => [{ part: 'branch', line }, line.z, 'line']),
        ...picture.links.map((link): [PicturePart, number, StackKind] => [{ part: 'link', link }, link.z, 'line']),
        ...picture.nodes.map((node): [PicturePart, number, StackKind] => [{ part: 'node', node }, node.z, 'node']),
        ...picture.inks.map((ink): [PicturePart, number, StackKind] => [{ part: 'ink', ink }, ink.z, 'ink']),
    ]
    // A stable sort: each layer keeps the order above, and within a kind the page's own.
    return parts.sort((a, b) => layerOf(a[1], a[2]) - layerOf(b[1], b[2])).map(([part]) => part)
}

function inkSvg(line: PictureInk): string {
    const paint = line.filled ? `fill="${escape(line.colour)}"` : `fill="none" stroke="${escape(line.colour)}" stroke-width="${line.width}" stroke-linecap="round" stroke-linejoin="round"`
    return `<path d="${line.d}" transform="${line.transform}" ${paint}${line.highlighter ? ' stroke-opacity="0.4"' : ''}/>`
}

/**
 * `picture` as an SVG document: for a published page and a print. `title` is what a screen reader
 * says the picture is. It is as wide as the map, and shrinks to the width it is given.
 */
export function pictureSvg(picture: MapPicture, title: string, ink: PictureInkSet = FOLLOWS_PAGE): string {
    const [x, y, w, h] = [picture.x, picture.y, picture.width, picture.height].map(Math.round)
    const branchLine = (line: PictureBranchLine) => `<path d="${line.d}" fill="none" stroke="${ink.ink}" stroke-opacity="${ink.line}" stroke-width="1.5" stroke-linecap="round"/>`
    const drawn = (each: PicturePart) => (each.part === 'branch' ? branchLine(each.line) : each.part === 'link' ? linkSvg(each.link, ink) : each.part === 'node' ? nodeSvg(each.node, ink) : inkSvg(each.ink))
    return [
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escape(title)}" style="max-width:100%;height:auto" font-family="system-ui, sans-serif">`,
        `<title>${escape(title)}</title>`,
        stacked(picture).map(drawn).join(''),
        '</svg>',
    ].join('')
}
