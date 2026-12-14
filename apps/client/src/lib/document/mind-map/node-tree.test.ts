import { describe, expect, it } from 'vitest'

import { readMapBlock } from './map-block'
import { nodeKind, nodeTree } from './node-tree'

const PAGE = [
    '---',
    'mindmap: true',
    '---',
    '# Garden',
    '- Garden plan',
    '  - Vegetables',
    '    - Beans, sown in [[May]] ^b2n6d',
    '    - Tomatoes ^k3j9a',
    '      ![Seedlings|240](../assets/seedlings.webp)',
    '      Keep them warm.',
    '  - Tools',
    '    ```',
    '    - not a node',
    '    ```',
    '- Ideas for next year ^p0q2z',
    '',
    'A note under the map.',
    '',
    '```mindmap.map',
    '- {place: p0q2z, v: 1, px: 620, py: 240}',
    '```',
]

describe('a Mind Map’s Nodes, read from its outline (ADR 0238)', () => {
    const tree = nodeTree(PAGE)

    it('each top-level bullet is a root, the first the centre', () => {
        expect(tree.roots.map((n) => PAGE[n.line].trim())).toEqual(['- Garden plan', '- Ideas for next year ^p0q2z'])
    })

    it('nested bullets are child Nodes, in order', () => {
        const [garden] = tree.roots
        expect(garden.children.map((n) => n.line)).toEqual([5, 10])
        expect(garden.children[0].children.map((n) => n.id)).toEqual(['b2n6d', 'k3j9a'])
        expect(garden.children[0].children[0].parent).toBe(garden.children[0])
    })

    it('a Node’s other lines are its body: a picture, a paragraph, code', () => {
        expect(tree.byLine.get(7)!.body).toEqual([8, 9])
        expect(tree.byLine.get(10)!.body).toEqual([11, 12, 13])
    })

    it('prose, headings, the frontmatter, code and the Mind Map Block are no Nodes', () => {
        expect(tree.nodes.map((n) => n.line)).toEqual([4, 5, 6, 7, 10, 14])
    })
})

describe('a bullet whose words open a code block that nothing closes', () => {
    const BLOCK = ['', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 1, py: 2}', '```']

    it('is a Node with those words, and the Nodes and the block after it read as they did', () => {
        for (const words of ['~~~', '```', '~~~js', '````', '```mindmap.map']) {
            const page = ['- Garden', `  - ${words}`, '  - Peas', '- Shed ^s2222', ...BLOCK]
            expect(nodeTree(page).nodes.map((n) => n.line), words).toEqual([0, 1, 2, 3])
            expect(readMapBlock(page)!.records.has('place:s2222'), words).toBe(true)
        }
    })

    it('two of them hold nothing between them as code', () => {
        const page = ['- Garden', '  - ~~~', '  - Peas', '  - ~~~', '- Shed ^s2222', ...BLOCK]
        expect(nodeTree(page).nodes.map((n) => n.line)).toEqual([0, 1, 2, 3, 4])
    })
})

describe('how a Node is drawn by its place in the tree', () => {
    const tree = nodeTree(['- Garden', '  - Beans', '    - Runner', '- Shed', '  - Tools', '    - Spade'])
    const kind = (line: number) => nodeKind(tree.byLine.get(line)!, tree.roots[0])

    it('the first top Node is the centre, the Nodes next to it are main Nodes and the rest are leaves', () => {
        expect([0, 1, 2].map(kind)).toEqual(['centre', 'main', 'leaf'])
    })

    it('another top Node is a main Node, and every Node under it is a leaf: a main Node is never under a main Node', () => {
        expect([3, 4, 5].map(kind)).toEqual(['main', 'leaf', 'leaf'])
    })
})
