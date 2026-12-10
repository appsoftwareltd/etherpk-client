import { IterMode, type Tree } from '@lezer/common'
import { GFM, parser } from '@lezer/markdown'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { Frontmatter } from './frontmatter/frontmatter-block'
import { inlineHtmlInTree } from './inline-html'
import { documentMarkdownExtensions } from './markdown-syntax'
import { editorMarkdownExtensions, FrontmatterYaml } from './view/augmentations/frontmatter-parse'
import { Highlight } from './view/augmentations/highlight-mark'
import { SchemeUrlAutolink } from './view/augmentations/scheme-url-autolink'

/**
 * Search, the index, the read-only line and the Headless Client read a document with
 * `documentMarkdownExtensions`; the editor reads it with the same list plus YAML colouring of
 * Frontmatter. The colouring needs a YAML grammar the Headless Client does not ship, so it stays
 * in the editor. Until it moved there, every reader parsed with the editor's list, YAML included.
 * These properties hold that leaving it out changes nothing any of those readers sees: the markdown
 * tree is the same node for node, and so are the inline HTML elements search strips, whatever the
 * document holds above, in or below its Frontmatter. And the editor still parses as it did.
 */

function fuzz(runs: number): fc.Parameters<unknown> {
    const seed = process.env.DOCUMENT_FUZZ_SEED
    return { numRuns: Number(process.env.DOCUMENT_FUZZ_RUNS ?? runs), seed: seed === undefined ? 20261210 : Number(seed) }
}

const documentParser = parser.configure(documentMarkdownExtensions)
const editorParser = parser.configure(editorMarkdownExtensions)
/** The one list every reader parsed with before the YAML colouring moved into the editor: the oracle. */
const sharedParser = parser.configure([...GFM, Highlight, SchemeUrlAutolink, Frontmatter, FrontmatterYaml])

/** A line of metadata: YAML, and the markdown and HTML that used to be read inside it. */
const metadataLine = fc.constantFrom(
    'title: Garden',
    'tags: [a, b]',
    'title: *draft*',
    'note: <b>water</b> the beans',
    'aliases:',
    '  - Kitchen',
    '# not a heading',
    'url: http://localhost:5285/x',
    '',
    '----',
    '--- trailing words',
)

/** A line of the body: the constructs the readers look for, and the ones that look like a delimiter. */
const bodyLine = fc.oneof(
    fc.constantFrom(
        '- <b>water</b> the beans',
        '- [[Garden]] notes',
        '- [ ] #P1 water the beans',
        '---',
        '--- ',
        'Kitchen',
        '# Heading',
        '`<i>code</i>` and <i>text</i>',
        'see http://localhost:5285/graph and https://example.com',
        '==marked== text',
        '| a | b |',
        '| --- | --- |',
        '```',
        '<div>block</div>',
        '<span style="color: red">red</span> words',
        '',
    ),
    fc.stringMatching(/^[a-z <>/[\]*`=#:-]{0,20}$/),
)

/** A document that may open with Frontmatter, closed or not, with any body after it. */
const document = fc
    .tuple(
        fc.option(fc.tuple(fc.constantFrom('---', '--- ', '---\t'), fc.array(metadataLine, { maxLength: 5 }), fc.option(fc.constantFrom('---', '---  '), { nil: null })), {
            nil: null,
        }),
        fc.array(bodyLine, { maxLength: 8 }),
    )
    .map(([frontmatter, body]) => {
        const head = frontmatter === null ? [] : [frontmatter[0], ...frontmatter[1], ...(frontmatter[2] === null ? [] : [frontmatter[2]])]
        return [...head, ...body].join('\n')
    })

/** Every node of a tree, in order, with its range; with `mounts`, the YAML mounted in the metadata too. */
function nodes(tree: Tree, mounts = false): string[] {
    const out: string[] = []
    tree.iterate({ mode: mounts ? undefined : IterMode.IgnoreMounts, enter: (node) => void out.push(`${node.name}@${node.from}-${node.to}`) })
    return out
}

describe('the markdown every reader outside the editor uses', () => {
    it('gives the same tree as before, apart from the YAML the editor colours', () => {
        fc.assert(
            fc.property(document, (text) => {
                expect(nodes(documentParser.parse(text))).toEqual(nodes(sharedParser.parse(text)))
            }),
            fuzz(400),
        )
    })

    it('finds the same inline HTML for search to strip as before', () => {
        fc.assert(
            fc.property(document, (text) => {
                const slice = (from: number, to: number) => text.slice(from, to)
                expect(inlineHtmlInTree(documentParser.parse(text), slice)).toEqual(inlineHtmlInTree(sharedParser.parse(text), slice))
            }),
            fuzz(400),
        )
    })

    it('leaves the editor parsing as before, YAML included', () => {
        fc.assert(
            fc.property(document, (text) => {
                expect(nodes(editorParser.parse(text), true)).toEqual(nodes(sharedParser.parse(text), true))
            }),
            fuzz(400),
        )
    })

    it('reads Frontmatter as one block, whose metadata no reader takes for markdown', () => {
        const names = nodes(documentParser.parse('---\ntags: [a]\nnote: <b>water</b>\n---\n- <b>water</b> the beans')).map((n) => n.split('@')[0])
        expect(names.slice(0, 5)).toEqual(['Document', 'Frontmatter', 'FrontmatterMark', 'FrontmatterContent', 'FrontmatterMark'])
        expect(names.filter((n) => n === 'HTMLTag')).toHaveLength(2)
        expect(names).not.toContain('Link')
    })
})
