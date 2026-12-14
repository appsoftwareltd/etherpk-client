/**
 * A [[Mind Map]]'s outline as OPML 2.0, and OPML as an outline: the file other mind map and outline
 * tools read and write. Each [[Node]] is an `<outline>` whose `text` is the Node's words as written,
 * markdown and all, without its written id, and whose `_note` holds the lines of its body. The [[Mind
 * Map Block]] is not part of it: OPML has no place for a position, a [[Connector]] or a [[Pen Line]].
 *
 * Reading takes any OPML: an `<outline>` with no `text` is read by its `title`, and attributes it
 * does not know are left behind. Pure, with its own small reader, since the files are a few tags and
 * the Client parses no markup it did not write (ADR 0130).
 */

import { type MapNode, nodeTree } from './node-tree'
import { withoutWrittenId } from './written-id'

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '&#10;')

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** An attribute's value with its character references read. One it does not know is left as written. */
function unescape(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
        if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    })
}

/** The body lines of `node`, without the indentation that puts them under it. */
function noteOf(lines: readonly string[], node: MapNode): string {
    const body = node.body.map((i) => lines[i])
    while (body.length > 0 && body.at(-1)!.trim() === '') body.pop()
    const indent = Math.min(...body.filter((line) => line.trim() !== '').map((line) => /^[ \t]*/.exec(line)![0].length))
    return body.map((line) => line.slice(Number.isFinite(indent) ? indent : 0)).join('\n')
}

/** The page whose text is `text` as an OPML document titled `title`. */
export function toOpml(text: string, title: string): string {
    const lines = text.split('\n')
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<opml version="2.0">', '  <head>', `    <title>${escape(title)}</title>`, '  </head>', '  <body>']
    const write = (node: MapNode, depth: number): void => {
        const pad = '  '.repeat(depth + 2)
        // Everything after the bullet's own mark: a task keeps its box, which is part of how it is written.
        const words = withoutWrittenId(lines[node.line]).replace(/^[ \t]*[-*+][ \t]?/, '').trim()
        const note = noteOf(lines, node)
        const attributes = `text="${escape(words)}"${note === '' ? '' : ` _note="${escape(note)}"`}`
        if (node.children.length === 0) return void out.push(`${pad}<outline ${attributes}/>`)
        out.push(`${pad}<outline ${attributes}>`)
        for (const child of node.children) write(child, depth + 1)
        out.push(`${pad}</outline>`)
    }
    for (const root of nodeTree(lines).roots) write(root, 0)
    out.push('  </body>', '</opml>', '')
    return out.join('\n')
}

export interface OpmlOutline {
    /** The file's own title, or '' when it has none. */
    title: string
    /** The outline as a page's body: a bullet for each `<outline>`, nested as they nest, a note as lines under its bullet. */
    body: string
    /** How many bullets it holds. */
    count: number
}

const TAG = /<(\/?)outline\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gi
const ATTRIBUTE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function attributesOf(source: string): Map<string, string> {
    const found = new Map<string, string>()
    for (const match of source.matchAll(ATTRIBUTE)) found.set(match[1].toLowerCase(), unescape(match[2] ?? match[3] ?? ''))
    return found
}

/** A bullet's words on one line: a line break in them would start a line that is no bullet. */
const oneLine = (text: string) => text.replace(/\s*\r?\n\s*/g, ' ').trim()

/** The lines one `<outline>` with `attributes` is, `depth` levels in: its bullet, and its note as lines under it. */
function outlineLines(attributes: ReadonlyMap<string, string>, depth: number): string[] {
    const indent = '  '.repeat(depth)
    const bullet = `${indent}- ${oneLine(attributes.get('text') ?? attributes.get('title') ?? '')}`.trimEnd()
    const note = attributes.get('_note') ?? ''
    if (note.trim() === '') return [bullet]
    return [bullet, ...note.split(/\r?\n/).map((row) => (row === '' ? '' : `${indent}  ${row}`))]
}

/**
 * The outline an OPML document holds, or null when `source` is not one: it has no `<opml>` root.
 * Tags left open at the end of a cut-off file are taken as closed there.
 */
export function fromOpml(source: string): OpmlOutline | null {
    if (!/<opml\b/i.test(source)) return null
    const title = unescape(/<title>([^<]*)<\/title>/i.exec(source)?.[1] ?? '').trim()
    const lines: string[] = []
    let depth = 0
    let count = 0
    for (const [, closing, raw, selfClosing] of source.matchAll(TAG)) {
        if (closing) depth = Math.max(0, depth - 1)
        else {
            lines.push(...outlineLines(attributesOf(raw), depth))
            count++
            if (!selfClosing) depth++
        }
    }
    return { title, body: lines.length > 0 ? `${lines.join('\n')}\n` : '', count }
}
