/**
 * A [[Mind Map]] through every importer (ADR 0238). A page whose frontmatter says `mindmap: true`
 * names its Nodes by the written ids that end their bullets (` ^w9x3f`, or a run of them), and its
 * Mind Map Block's records name Nodes by those ids. An import carries all three across: the mark
 * stays a key of the frontmatter, every id stays at the end of its line, and the block comes across
 * byte for byte, so the map opens as it was drawn.
 */

import { describe, expect, it } from 'vitest'

import { parseFrontmatter } from '#lib/storage/fs/frontmatter.js'
import { readMapBlock } from '#lib/document/mind-map/map-block.js'
import { isMindMapText } from '#lib/document/mind-map/map-picture.js'
import { namedBullets } from '#lib/document/mind-map/named-nodes.js'

import { convertSource } from './convert'
import type { ImportFormat, SourceFile } from './types'

const src = (path: string, content: string): SourceFile => ({ path, data: new Blob([content]) })

const OUTLINE = [
    '- Garden ^k3j9a',
    '  - [ ] #P2 Sharpen the spade ^w9x3f',
    '  - Beans ^b2n6d ^c4d5e',
    '  -  ^e5f6g',
    '  - Shed',
]

const BLOCK = [
    '```mindmap.map',
    '- {map: 1, layout: right}',
    '- {place: w9x3f, v: 1, px: 620, py: 240}',
    '- {place: e5f6g, v: 1, px: 40, py: -80}',
    '- {link: e4h8s, v: 1, from: c4d5e, to: w9x3f, label: "carry #P1 [[Shed]] ^zzzzz"}',
    '- {ink: s5v0g, v: 1, node: k3j9a, tool: pen, colour: red, width: 2.4, d: "0 0 30 40 52 -11"}',
    '```',
]

const BODY = [...OUTLINE, '', ...BLOCK, ''].join('\n')
const MAP = `---\ntitle: Garden\nmindmap: true\n---\n${BODY}`

/** The Garden page of the graph an import of `files` gives. */
async function imported(format: ImportFormat, files: SourceFile[]): Promise<string> {
    const graph = await convertSource(files, format)
    const doc = graph.documents.find((each) => each.concept === 'Garden')
    if (!doc) throw new Error('no Garden page')
    return doc.text
}

/** The text after the frontmatter. */
const bodyOf = (text: string) => parseFrontmatter(text).body

const SOURCES: Array<{ name: string; format: ImportFormat; files: SourceFile[] }> = [
    { name: 'an Obsidian vault', format: 'obsidian', files: [src('.obsidian/app.json', '{}'), src('Garden.md', MAP)] },
    { name: 'a folder of markdown', format: 'markdown', files: [src('Garden.md', MAP)] },
    { name: 'an EtherPK folder', format: 'etherpk', files: [src('etherpk/settings.json', '{}'), src('pages/Garden.md', MAP)] },
    { name: 'an AS Notes folder', format: 'asnotes', files: [src('.asnotes/index.json', '{}'), src('Garden.md', MAP)] },
    { name: 'a Logseq graph', format: 'logseq', files: [src('logseq/config.edn', '{}'), src('pages/Garden.md', MAP)] },
]

describe('a Mind Map page through an import', () => {
    for (const { name, format, files } of SOURCES) {
        describe(`from ${name}`, () => {
            it('is still a Mind Map', async () => {
                const text = await imported(format, files)
                expect(isMindMapText(text)).toBe(true)
                expect(parseFrontmatter(text).data).toMatchObject({ title: 'Garden', mindmap: true })
            })

            it('keeps every written id at the end of its line', async () => {
                const lines = bodyOf(await imported(format, files)).split('\n')
                const named = namedBullets(lines)
                expect([...named.keys()].sort()).toEqual(['b2n6d', 'c4d5e', 'e5f6g', 'k3j9a', 'w9x3f'])
                expect(lines[0]).toBe('- Garden ^k3j9a')
                expect(lines[2]).toBe('  - Beans ^b2n6d ^c4d5e')
                expect(lines[1]).toMatch(/Sharpen the spade \^w9x3f$/)
            })

            it('carries the Mind Map Block byte for byte, its records naming the same Nodes', async () => {
                const body = bodyOf(await imported(format, files))
                expect(body.slice(body.indexOf('```mindmap.map'))).toBe([...BLOCK, ''].join('\n'))
                const block = readMapBlock(body.split('\n'))
                expect(block?.damaged).toEqual([])
                expect([...(block?.records.keys() ?? [])]).toEqual(['map:map', 'place:w9x3f', 'place:e5f6g', 'link:e4h8s', 'ink:s5v0g'])
            })
        })
    }

    it('comes from an EtherPK folder as it was written, the whole page', async () => {
        expect(await imported('etherpk', SOURCES[2].files)).toBe(MAP)
    })

    it('comes from Obsidian and from AS Notes with its body as it was written', async () => {
        expect(bodyOf(await imported('obsidian', SOURCES[0].files))).toBe(BODY)
        expect(bodyOf(await imported('markdown', SOURCES[1].files))).toBe(BODY)
        expect(bodyOf(await imported('asnotes', SOURCES[3].files))).toBe(BODY)
    })
})

describe('an Obsidian page that is no Mind Map', () => {
    it('still loses the block id that ends a line, which only Obsidian reads', async () => {
        const text = await imported('obsidian', [src('Garden.md', '- Sharpen the spade ^w9x3f\n- Beans ^bed-1\n')])
        expect(bodyOf(text)).toBe('- Sharpen the spade\n- Beans\n')
    })

    it('is not made a Mind Map by a mark of another value', async () => {
        const text = await imported('obsidian', [src('Garden.md', '---\nmindmap: "true"\n---\n- Sharpen the spade ^w9x3f\n')])
        expect(bodyOf(text)).toBe('- Sharpen the spade\n')
    })
})

describe('a Logseq page that is no Mind Map', () => {
    it('keeps a YAML block as the text it was, as before', async () => {
        const text = await imported('logseq', [src('logseq/config.edn', '{}'), src('pages/Garden.md', '---\ntags: [beans]\n---\n- Shed\n')])
        expect(bodyOf(text)).toBe('---\ntags: [beans]\n---\n- Shed\n')
    })
})
