import { describe, expect, it } from 'vitest'

import { type Box } from './layout'
import { readMapBlock } from './map-block'
import { laneOf, linkShape, readLinks, toggleArrow } from './map-links'
import { namedBullets } from './named-nodes'

/** The Connectors of a page with the Nodes Peas (aaaaa), Beans (bbbbb) and Corn (ccccc), from its block's `records`. */
function linksOf(records: string[]) {
    const lines = ['- Peas ^aaaaa', '- Beans ^bbbbb', '- Corn ^ccccc', '', '```mindmap.map', ...records, '```']
    return readLinks(readMapBlock(lines), namedBullets(lines)).links
}

describe('a Connector’s arrows', () => {
    it('each end’s arrow is put on and taken off by itself', () => {
        expect(toggleArrow('none', 'end')).toBe('end')
        expect(toggleArrow('none', 'start')).toBe('start')
        expect(toggleArrow('end', 'start')).toBe('both')
        expect(toggleArrow('start', 'end')).toBe('both')
        expect(toggleArrow('both', 'end')).toBe('start')
        expect(toggleArrow('both', 'start')).toBe('end')
        expect(toggleArrow('end', 'end')).toBe('none')
        expect(toggleArrow('start', 'start')).toBe('none')
    })
})

describe('the Connectors of a Mind Map', () => {
    it('carry the pins their records give their ends: a side, and its middle where no place is written', () => {
        const [first, second] = linksOf(['- {link: l1abc, v: 1, from: aaaaa, to: bbbbb, fromSide: top, fromAt: 0.25, toSide: left}', '- {link: l2abc, v: 1, from: aaaaa, to: ccccc}'])
        expect(first).toMatchObject({ fromPin: { side: 'top', at: 0.25 }, toPin: { side: 'left', at: 0.5 } })
        expect(second).toMatchObject({ fromPin: null, toPin: null })
    })

    it('of the same two Nodes each have a lane, in the order of their records: the first none, then one to each side of it in turn', () => {
        const links = linksOf([
            '- {link: l1abc, v: 1, from: aaaaa, to: bbbbb}',
            '- {link: l2abc, v: 1, from: aaaaa, to: ccccc}',
            '- {link: l3abc, v: 1, from: aaaaa, to: bbbbb}',
            '- {link: l4abc, v: 1, from: aaaaa, to: bbbbb, bend: 90}',
            '- {link: l5abc, v: 1, from: aaaaa, to: bbbbb}',
        ])
        expect(links.map((each) => [each.id, each.lane])).toEqual([
            ['l1abc', 0],
            ['l2abc', 0],
            ['l3abc', -1],
            // A bent Connector keeps its lane, so bending one moves none of the others.
            ['l4abc', 1],
            ['l5abc', -2],
        ])
    })

    it('pinned alike each have a lane among themselves, and one pinned as no other is drawn where its pins put it', () => {
        const page = ['- Garden ^aaaaa', '- Shed ^bbbbb']
        const link = (id: string, rest: string) => `- {link: ${id}, v: 1, from: aaaaa, to: bbbbb${rest}}`
        const block = readMapBlock([...page, '', '```mindmap.map', '- {map: 1, layout: right}', link('l1', ''), link('l2', ', fromSide: top'), link('l3', ', fromSide: top'), link('l4', ', fromSide: top, toSide: left'), '- {link: l5, v: 1, from: bbbbb, to: aaaaa, toSide: top}', link('l6', ''), '```'])
        const lanes = Object.fromEntries(readLinks(block, namedBullets(page)).links.map((each) => [each.id, each.lane]))
        // l2, l3 and l5 start or end on the middle of Garden's top and are free at Shed: the second and the third take the lanes beside the first. l5 runs the other way, so its lane has the other sign.
        expect(lanes).toMatchObject({ l2: 0, l3: -1, l5: -1, l4: 0 })
        // The Connectors with no pin count every Connector of the two Nodes, as before: pinning one moves none of them.
        expect(lanes).toMatchObject({ l1: 0, l6: laneOf(5, false) })
    })

    it('that runs against the first of its two Nodes has its lane on the other side of its own travel, which is the same side of the map', () => {
        const links = linksOf(['- {link: l1abc, v: 1, from: aaaaa, to: bbbbb}', '- {link: l2abc, v: 1, from: bbbbb, to: aaaaa}', '- {link: l3abc, v: 1, from: bbbbb, to: aaaaa}'])
        expect(links.map((each) => each.lane)).toEqual([0, 1, -1])
        expect([laneOf(0, true), laneOf(1, false), laneOf(1, true), laneOf(2, false), laneOf(3, false), laneOf(4, true)]).toEqual([0, -1, 1, 1, -2, -2])
    })

    it('of the same two Nodes are drawn apart, whichever way each runs, and a Connector of a folded Node is not drawn', () => {
        const boxes = new Map<number, Box>([
            [0, { x: 0, y: 0, w: 100, h: 40 }],
            [1, { x: 300, y: 0, w: 100, h: 40 }],
        ])
        const links = linksOf(['- {link: l1abc, v: 1, from: aaaaa, to: bbbbb}', '- {link: l2abc, v: 1, from: bbbbb, to: aaaaa}', '- {link: l3abc, v: 1, from: aaaaa, to: bbbbb}', '- {link: l4abc, v: 1, from: aaaaa, to: ccccc}'])
        const middles = links.slice(0, 3).map((each) => linkShape(each, boxes)!.label.y)
        for (const [i, a] of middles.entries()) for (const b of middles.slice(i + 1)) expect(Math.abs(a - b)).toBeGreaterThanOrEqual(24)
        expect(linkShape(links[3], boxes)).toBeNull()
    })
})
