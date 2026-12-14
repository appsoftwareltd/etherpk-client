import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { branchRange } from '../outliner'
import { readMapBlock } from './map-block'
import { namedBullets } from './named-nodes'

import type { TextChange } from '../types'
import { attachToNode, bodyMedia, bodyText, deleteNode, deleteNodes, firstNode, newNodeUnder, pictureWidth, toggleTask } from './map-edits'

const page = ['- Garden', '  - Beans ^b2n6d', '    - Runner', '  - Peas', '- Shed']
const text = page.join('\n')
/** `text` with `changes` (offsets into it, not overlapping) applied, as lines. */
function run(changes: TextChange[]): string[] {
    let out = ''
    let at = 0
    for (const change of [...changes].sort((a, b) => a.from - b.from)) {
        out += text.slice(at, change.from) + change.insert
        at = change.to
    }
    return (out + text.slice(at)).split('\n')
}

describe('what a Mind Map writes into its page', () => {
    it('Tab under a Node, and Enter under its parent: an empty Node as the last child', () => {
        const { changes, line } = newNodeUnder(page, 0)
        expect(run(changes)).toEqual(['- Garden', '  - Beans ^b2n6d', '    - Runner', '  - Peas', '  - ', '- Shed'])
        expect(line).toBe(4)
        expect(run(newNodeUnder(page, 4).changes).at(-1)).toBe('  - ')
    })

    it('deleting a Node takes its branch', () => {
        expect(run(deleteNode(page, 1))).toEqual(['- Garden', '  - Peas', '- Shed'])
        expect(run(deleteNode(page, 4))).toEqual(['- Garden', '  - Beans ^b2n6d', '    - Runner', '  - Peas'])
    })

    it('deleting a Node takes the records that named it and the Nodes under it', () => {
        const lines = ['- Garden', '  - Beans ^b2n6d', '    - Runner ^r1111', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: r1111, v: 1, px: 1, py: 2}', '- {link: l1abc, v: 1, from: b2n6d, to: s2222}', '- {place: s2222, v: 1, px: 3, py: 4}', '```']
        const text = deleteNode(lines, 1).reduceRight((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), lines.join('\n'))
        expect(text.split('\n')).toEqual(['- Garden', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: s2222, v: 1, px: 3, py: 4}', '```'])
    })

    it('a Node left on the page that only a Connector to the deleted Node named keeps its id', () => {
        const lines = ['- Garden', '  - Beans ^b2n6d', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '- {link: l1abc, v: 1, from: b2n6d, to: s2222}', '```']
        const text = deleteNode(lines, 1).reduceRight((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), lines.join('\n'))
        expect(text.split('\n')).toEqual(['- Garden', '- Shed ^s2222', '', '```mindmap.map', '- {map: 1, layout: right}', '```'])
    })

    it('deleting several Nodes at once takes each branch, the records that named them and the Pen Lines asked for', () => {
        const lines = [
            '- Garden',
            '  - Beans ^b2n6d',
            '    - Runner ^r1111',
            '  - Peas ^p3333',
            '- Shed ^s2222',
            '- Pond',
            '',
            '```mindmap.map',
            '- {map: 1, layout: right}',
            '- {place: r1111, v: 1, px: 1, py: 2}',
            '- {link: l1abc, v: 1, from: b2n6d, to: s2222}',
            '- {link: l2abc, v: 1, from: p3333, to: s2222}',
            '- {ink: i1abc, v: 1, tool: pen, colour: red, width: 2, d: "0 0 9 9"}',
            '- {move: i1abc, v: 1, dx: 1, dy: 1, scale: 1, turn: 0}',
            '- {ink: i2abc, v: 1, node: p3333, tool: pen, colour: red, width: 2, d: "0 0 9 9"}',
            '```',
        ]
        // Runner goes with Beans, which is asked for too; Pond is next to nothing; the canvas's Pen Line is asked for by its id.
        const changes = deleteNodes(lines, [2, 1, 5], ['i1abc'])
        const text = [...changes].sort((a, b) => b.from - a.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), lines.join('\n'))
        expect(text.split('\n')).toEqual([
            '- Garden',
            '  - Peas ^p3333',
            '- Shed ^s2222',
            '',
            '```mindmap.map',
            '- {map: 1, layout: right}',
            '- {link: l2abc, v: 1, from: p3333, to: s2222}',
            '- {ink: i2abc, v: 1, node: p3333, tool: pen, colour: red, width: 2, d: "0 0 9 9"}',
            '```',
        ])
    })

    it('deleting any Nodes leaves the other lines as they were, and no record naming a Node that is gone', () => {
        const words = ['Garden', 'Beans', 'Peas', 'Shed', 'Pond', 'Gate']
        const outline = fc.array(fc.tuple(fc.nat(2), fc.constantFrom(...words), fc.boolean()), { minLength: 1, maxLength: 8 }).map((rows) => {
            let depth = 0
            return rows.map(([step, word, named], i) => {
                depth = i === 0 ? 0 : Math.min(depth + 1, step)
                return `${'  '.repeat(depth)}- ${word}${named ? ` ^n${i}abc` : ''}`
            })
        })
        fc.assert(
            fc.property(outline, fc.array(fc.nat(7), { maxLength: 4 }), fc.boolean(), (bullets, picks, endsWithBreak) => {
                const ids = bullets.flatMap((line) => /\^(\w+)$/.exec(line)?.[1] ?? [])
                const records = ids.flatMap((id, i) => [`- {place: ${id}, v: 1, px: 1, py: 2}`, ...(i > 0 ? [`- {link: l${i}abc, v: 1, from: ${ids[i - 1]}, to: ${id}}`] : [])])
                const lines = [...bullets, '', '```mindmap.map', '- {map: 1, layout: right}', ...records, '```', ...(endsWithBreak ? [''] : [])]
                const nodes = [...new Set(picks.filter((line) => line < bullets.length))]
                const gone = new Set(nodes.flatMap((node) => Array.from({ length: branchRange(lines, node).end - node + 1 }, (_, i) => node + i)))
                const changes = deleteNodes(lines, nodes)
                const after = [...changes].sort((a, b) => b.from - a.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), lines.join('\n')).split('\n')
                const kept = bullets.filter((_, i) => !gone.has(i))
                // The bullets left, in order, with or without the ids they gave up.
                expect(after.slice(0, kept.length).map((line) => line.replace(/ \^\w+$/, ''))).toEqual(kept.map((line) => line.replace(/ \^\w+$/, '')))
                const named = new Set(namedBullets(after).keys())
                for (const record of readMapBlock(after)?.records.values() ?? []) {
                    if (record.kind === 'place') expect(named.has(record.id)).toBe(true)
                    if (record.kind === 'link') expect(named.has(record.from) && named.has(record.to)).toBe(true)
                }
                // And no id is left on a bullet that no record names.
                const still = new Set([...(readMapBlock(after)?.records.values() ?? [])].flatMap((record) => (record.kind === 'place' ? [record.id] : record.kind === 'link' ? [record.from, record.to] : [])))
                for (const id of named) expect(still.has(id)).toBe(true)
            }),
            { seed: 20261211, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 300) },
        )
    })


    it('a task Node ticks and unticks; another Node has no box to tick', () => {
        const tasks = ['- Garden', '  - [ ] #P2 Sharpen the spade', '  - [x] Oil the hinge']
        const apply = (changes: TextChange[]) => changes.reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), tasks.join('\n')).split('\n')
        expect(apply(toggleTask(tasks, 1))[1]).toBe('  - [x] #P2 Sharpen the spade')
        expect(apply(toggleTask(tasks, 2))[2]).toBe('  - [ ] Oil the hinge')
        expect(toggleTask(tasks, 0)).toEqual([])
    })

    it('a first Node goes after the frontmatter and above a Mind Map Block', () => {
        const write = (lines: string[]) => {
            const { changes, line } = firstNode(lines)
            const text = changes.reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), lines.join('\n')).split('\n')
            expect(text[line]).toBe('- ')
            return text
        }
        expect(write([''])).toEqual(['- '])
        expect(write(['---', 'mindmap: true', '---', ''])).toEqual(['---', 'mindmap: true', '---', '- '])
        expect(write(['---', 'mindmap: true', '---'])).toEqual(['---', 'mindmap: true', '---', '- '])
        expect(write(['', '```mindmap.map', '- {map: 1, layout: right}', '```'])).toEqual(['- ', '', '```mindmap.map', '- {map: 1, layout: right}', '```'])
        expect(write(['```mindmap.map', '- {map: 1, layout: right}', '```'])).toEqual(['- ', '', '```mindmap.map', '- {map: 1, layout: right}', '```'])
    })
})

describe('a line that is not a Node', () => {
    // A line number the map held can go stale: a Node that went, with the block's opening fence or a record on its line now.
    const withBlock = ['---', 'mindmap: true', '---', '- Garden', '  - [ ] Beans ^b2n6d', '  - Peas', '', '```mindmap.map', '- {map: 1, layout: right}', '- {place: b2n6d, v: 1, x: 40, y: 80}', '```', '']
    const notNodes = [0, 1, 2, 6, 7, 8, 9, 10, 11, 40]

    it('is never deleted: not the frontmatter, a blank line, the block’s fence or a record, nor a line past the end', () => {
        for (const line of notNodes) expect(deleteNodes(withBlock, [line]), `line ${line}`).toEqual([])
        expect(deleteNode(withBlock, 7)).toEqual([])
    })

    it('goes untouched when it is deleted with Nodes: only the Nodes go', () => {
        expect(deleteNodes(withBlock, [5, 7, 9])).toEqual(deleteNodes(withBlock, [5]))
    })

    it('takes no Node under it, no tick and no file', () => {
        for (const line of notNodes) {
            expect(newNodeUnder(withBlock, line), `line ${line}`).toEqual({ changes: [], line })
            expect(toggleTask(withBlock, line), `line ${line}`).toEqual([])
            expect(attachToNode(withBlock, line, ['![Plan](../assets/plan.png)']), `line ${line}`).toEqual([])
        }
    })

    it('for any lines asked for, a deletion leaves the block’s fence lines, its settings and the frontmatter', () => {
        fc.assert(
            fc.property(fc.array(fc.integer({ min: -2, max: 14 }), { maxLength: 6 }), (lines) => {
                const changes = deleteNodes(withBlock, lines)
                let out = ''
                let at = 0
                const whole = withBlock.join('\n')
                for (const change of [...changes].sort((a, b) => a.from - b.from)) {
                    out += whole.slice(at, change.from) + change.insert
                    at = change.to
                }
                const after = (out + whole.slice(at)).split('\n')
                expect(after.slice(0, 3)).toEqual(['---', 'mindmap: true', '---'])
                expect(after).toContain('```mindmap.map')
                expect(after).toContain('- {map: 1, layout: right}')
                expect(after.filter((line) => line === '```')).toHaveLength(1)
            }),
        )
    })
})

describe('whether a Node’s body starts or ends in a picture or a player', () => {
    const media = (body: string[]) => bodyMedia(['- Beans', ...body.map((line) => `  ${line}`)], body.map((_, i) => i + 1))

    it('a body that ends in a picture, a video or an audio file ends in one, whatever blank lines follow', () => {
        expect(media(['sown in May', '![Rows|200](../assets/rows.svg)']).last).toBe(true)
        expect(media(['![Sowing](../assets/sowing.webm)']).last).toBe(true)
        expect(media(['![Rain](../assets/rain.mp3)', '']).last).toBe(true)
    })

    it('a body that ends in words, a file link or code does not', () => {
        expect(media(['![Rows](../assets/rows.svg)', 'sown in May']).last).toBe(false)
        expect(media(['[Guide](../assets/guide.pdf)']).last).toBe(false)
        expect(media(['```', '![Rows](../assets/rows.svg)', '```']).last).toBe(false)
        expect(media([])).toEqual({ first: false, last: false })
    })

    it('a body starts in one when its first line is a picture: a recording’s line starts with its name', () => {
        expect(media(['![Rows](../assets/rows.svg)', 'sown in May']).first).toBe(true)
        expect(media(['![Sowing](../assets/sowing.webm)']).first).toBe(false)
        expect(media(['sown in May', '![Rows](../assets/rows.svg)']).first).toBe(false)
    })
})

describe('a Node’s body: the lines of its block after its own', () => {
    const lines = ['- Garden', '  - Tomatoes ^k3j9a', '    ![Seedlings|240](../assets/seedlings.webp)', '    grown from seed', '    - Cherry', '- Shed']
    const applied = (changes: TextChange[]) => changes.reduceRight((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), lines.join('\n')).split('\n')

    it('is read without the indentation that puts it under the Node', () => {
        expect(bodyText(lines, [2, 3])).toBe('![Seedlings|240](../assets/seedlings.webp)\ngrown from seed')
    })

    it('a file attached goes on a line of its own after the Node’s last own line, above its child Nodes', () => {
        expect(applied(attachToNode(lines, 1, ['![Rows](../assets/rows.webp)', '[Plan](../assets/plan.pdf)'])).slice(2, 7)).toEqual([
            '    ![Seedlings|240](../assets/seedlings.webp)',
            '    grown from seed',
            '    ![Rows](../assets/rows.webp)',
            '    [Plan](../assets/plan.pdf)',
            '    - Cherry',
        ])
        expect(applied(attachToNode(lines, 5, ['![Rows](../assets/rows.webp)'])).slice(5)).toEqual(['- Shed', '  ![Rows](../assets/rows.webp)'])
    })

    it('a picture’s width is written into its line, in place of the width it had, and its label is kept', () => {
        expect(applied(pictureWidth(lines, 2, 312.6))[2]).toBe('    ![Seedlings|313](../assets/seedlings.webp)')
        const bare = ['- Shed', '  ![Rows](../assets/rows.webp)']
        const text = pictureWidth(bare, 1, 120).reduceRight((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), bare.join('\n'))
        expect(text.split('\n')[1]).toBe('  ![Rows|120](../assets/rows.webp)')
        // A line that is no picture is left alone.
        expect(pictureWidth(lines, 3, 120)).toEqual([])
    })
})
