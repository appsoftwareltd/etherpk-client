import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { inkFor } from '#lib/contrast-ink.js'

import { loadNodeIcons } from './icons/node-icons'
import { holdsIcons, isMindMapText, mapPicture, pictureIcons, pictureSvg, plainWords, stacked, wrapWords } from './map-picture'

const PAGE = [
    '---',
    'mindmap: true',
    '---',
    '- Garden plan',
    '  - Vegetables',
    '    - Beans, sown in [[May]] ^b2n6d',
    '    - Tomatoes ^k3j9a',
    '      ![Seedlings|240](../assets/seedlings.webp)',
    '  - Tools',
    '    - [[Wheelbarrow]] ^w9x3f',
    '    - [ ] #P2 Sharpen the <spade> & fork',
    '- Ideas for next year ^p0q2z',
    '',
    '```mindmap.map',
    '- {map: 1, layout: right}',
    '- {place: p0q2z, v: 3, px: 620, py: 240}',
    '- {link: e4h8s, v: 1, from: b2n6d, to: w9x3f, label: carry}',
    '- {ink: s5v0g, v: 1, node: k3j9a, tool: pen, colour: red, width: 2.4, d: "0 0 30 40 52 -11"}',
    '- {move: s5v0g, v: 2, dx: 14, dy: -6, scale: 1.2, turn: 15}',
    '```',
].join('\n')

describe('a Mind Map as a picture, drawn from its page’s text', () => {
    const picture = mapPicture(PAGE)!

    it('has a box for every Node, the first root as the centre and a hand-placed Node where its record puts it', () => {
        expect(picture.nodes).toHaveLength(8)
        expect(picture.nodes[0]).toMatchObject({ kind: 'centre', lines: ['Garden plan'], x: 0 })
        expect(picture.nodes.map((node) => node.kind)).toEqual(['centre', 'main', 'leaf', 'leaf', 'main', 'leaf', 'leaf', 'main'])
        expect(picture.nodes.at(-1)).toMatchObject({ x: 620, y: 240, lines: ['Ideas for next year'] })
    })

    it('reads a Node’s words as they read: a wikilink by its page, without its id, a task without its box', () => {
        expect(picture.nodes[2].lines).toEqual(['Beans, sown in May'])
        expect(picture.nodes[5].lines).toEqual(['Wheelbarrow'])
        expect(picture.nodes[6]).toMatchObject({ task: false, lines: ['#P2 Sharpen the <spade> & fork'] })
        expect(picture.nodes[3]).toMatchObject({ picture: true })
        expect(picture.nodes[3].h).toBeGreaterThan(picture.nodes[2].h + 100)
    })

    it('a picture’s frame ends its Node, as far from the Node’s foot as from its sides', () => {
        const picture = mapPicture(PAGE)!
        const node = picture.nodes[3]
        const frame = /<rect x="([\d.-]+)" y="([\d.-]+)" width="200" height="120"/.exec(pictureSvg(picture, 'Garden plan'))!
        const [x, y] = [Number(frame[1]), Number(frame[2])]
        expect(node.y + node.h - (y + 120)).toBe(x - node.x)
    })

    // A card, a print and a published page draw what the map draws: a Node's lines go with it to the front and the back.
    it('draws a Branch Line and a Connector just under the Node nearer the front of its two, over what that Node covers', () => {
        const front = mapPicture(PAGE.replace('```mindmap.map\n- {map: 1, layout: right}', '```mindmap.map\n- {map: 1, layout: right}\n- {stack: b2n6d, v: 1, z: 2}'))!
        const order = stacked(front)
        const at = (find: (part: (typeof order)[number]) => boolean) => order.findIndex(find)
        const beans = at((each) => each.part === 'node' && each.node.z === 2)
        const others = order.flatMap((each, i) => (each.part === 'node' && each.node.z === 0 ? [i] : []))
        const inks = order.flatMap((each, i) => (each.part === 'ink' ? [i] : []))
        // Beans' own Branch Line and its Connector: after every Node and Pen Line it is in front of, and just before Beans.
        const lines = order.flatMap((each, i) => ((each.part === 'branch' && each.line.z === 2) || (each.part === 'link' && each.link.z === 2) ? [i] : []))
        expect(lines).toHaveLength(2)
        expect(Math.min(...lines)).toBeGreaterThan(Math.max(...others, ...inks))
        expect(Math.max(...lines)).toBe(beans - 1)
        // The other Branch Lines stay under every Node.
        const rest = order.flatMap((each, i) => (each.part === 'branch' && each.line.z === 0 ? [i] : []))
        expect(rest).toHaveLength(5)
        expect(Math.max(...rest)).toBeLessThan(Math.min(...others))
        // And the SVG is written in that order: Beans' line after the last Node it covers.
        const svg = pictureSvg(front, 'Garden plan')
        const line = front.branchLines.find((each) => each.z === 2)!
        expect(svg.indexOf(`d="${line.d}"`)).toBeGreaterThan(svg.lastIndexOf('Wheelbarrow'))

        // Sent to the back, Beans leaves its lines with the Nodes in front of it, under them all.
        const back = stacked(mapPicture(PAGE.replace('```mindmap.map\n- {map: 1, layout: right}', '```mindmap.map\n- {map: 1, layout: right}\n- {stack: b2n6d, v: 1, z: -1}'))!)
        expect(back[0]).toMatchObject({ part: 'node', node: { z: -1 } })
        expect(back.filter((each) => each.part === 'branch' || each.part === 'link').every((each) => (each.part === 'branch' ? each.line.z : each.part === 'link' ? each.link.z : 1) === 0)).toBe(true)
    })

    it('draws the tree’s Branch Lines, the Connector with its label, and the Pen Line on its Node under its move', () => {
        expect(picture.branchLines).toHaveLength(6)
        expect(picture.links).toEqual([expect.objectContaining({ dashed: true, label: 'carry' })])
        const tomatoes = picture.nodes[3]
        expect(picture.inks).toEqual([expect.objectContaining({ colour: 'red', width: 2.4, highlighter: false })])
        expect(picture.inks[0].transform.startsWith(`translate(${tomatoes.x} ${tomatoes.y}) matrix(`)).toBe(true)
    })

    it('bounds everything it draws, with room round it', () => {
        for (const node of picture.nodes) {
            expect(node.x).toBeGreaterThanOrEqual(picture.x + 24)
            expect(node.x + node.w).toBeLessThanOrEqual(picture.x + picture.width - 24)
            expect(node.y).toBeGreaterThanOrEqual(picture.y + 24)
            expect(node.y + node.h).toBeLessThanOrEqual(picture.y + picture.height - 24)
        }
    })

    it('no two Nodes stand on each other', () => {
        for (const a of picture.nodes) for (const b of picture.nodes) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
    })

    it('is nothing for a page with no Node', () => {
        expect(mapPicture('---\nmindmap: true\n---\nsome prose')).toBeNull()
    })

    it('as SVG, is one document that names itself and carries the words escaped', () => {
        const svg = pictureSvg(picture, 'Mind map of Garden "plan"')
        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="')).toBe(true)
        expect(svg.endsWith('</svg>')).toBe(true)
        expect(svg).toContain('aria-label="Mind map of Garden &quot;plan&quot;"')
        expect(svg).toContain('#P2 Sharpen the &lt;spade&gt; &amp; fork')
        expect(svg).not.toContain('<spade>')
        expect(svg).toContain('>carry</text>')
        // It takes the colour of the page it is put in.
        expect(svg).toContain('currentColor')
    })
})

describe('reckoning a Node’s words', () => {
    it('wraps them into rows a Node can hold, never breaking a word', () => {
        const rows = wrapWords('Tomatoes with bold words that run on for a while to wrap the line and then some more words')
        expect(rows.length).toBeGreaterThan(1)
        expect(rows.join(' ')).toBe('Tomatoes with bold words that run on for a while to wrap the line and then some more words')
        expect(wrapWords('')).toEqual([''])
    })

    it('reads the marks out of them', () => {
        expect(plainWords('**Bold** and [a link](https://example.com) to [[Shed|the shed]]')).toMatch(/^Bold and a link to /)
    })
})

describe('the mark', () => {
    it('is `mindmap: true` in the frontmatter', () => {
        expect(isMindMapText(PAGE)).toBe(true)
        expect(isMindMapText('- Garden')).toBe(false)
        expect(isMindMapText('---\nmindmap: false\n---\n- Garden')).toBe(false)
    })
})

describe('a Node with a colour of its own in the picture', () => {
    const coloured = PAGE.replace('```mindmap.map\n', '```mindmap.map\n- {fill: b2n6d, v: 1, colour: "#7dd3fc"}\n- {fill: p0q2z, v: 1, colour: "#1f2937"}\n')

    it('is drawn in its colour, with the ink that reads on it', () => {
        const picture = mapPicture(coloured)!
        expect(picture.nodes.filter((node) => node.fill).map((node) => node.fill)).toEqual(['#7dd3fc', '#1f2937'])
        const svg = pictureSvg(picture, 'Garden plan')
        // Dark words on the pastel, light words on the dark colour, whatever the page's own ink is.
        expect(svg).toMatch(/<rect[^>]*fill="#7dd3fc"\/>.*?<text[^>]*fill="#0a0a0a">/)
        expect(svg).toMatch(/<rect[^>]*fill="#1f2937"\/>.*?<text[^>]*fill="#ffffff">/)
    })

    it('a Node with none is drawn as its place in the tree has it', () => {
        expect(mapPicture(PAGE)!.nodes.every((node) => node.fill === undefined)).toBe(true)
    })
})

describe('a Node with an icon in the picture', async () => {
    const table = await loadNodeIcons()
    const ICONS = [
        '---',
        'mindmap: true',
        '---',
        '- Shop ^s1111',
        '  - Orders ^d1111',
        '  - Gateway for every request of the shop ^g1111',
        '  -  ^e1111',
        '  - Later ^l1111',
        '  - Plain',
        '',
        '```mindmap.map',
        '- {map: 1, layout: right}',
        '- {icon: d1111, v: 1, name: brand-postgresql}',
        '- {icon: g1111, v: 1, name: api}',
        '- {fill: g1111, v: 1, colour: "#7dd3fc"}',
        '- {icon: e1111, v: 1, name: accessible}',
        '- {icon: l1111, v: 1, name: an-icon-of-a-later-build}',
        '```',
    ].join('\n')
    const picture = mapPicture(ICONS, new Map(), table)!
    const [shop, orders, gateway, wordless, later, plain] = picture.nodes

    it('carries the icon’s drawing, and none for a Node without a record or under a name the table does not have', () => {
        expect(orders.icon).toBe(table.icons['brand-postgresql'])
        expect(gateway.icon).toBe(table.icons.api)
        expect(wordless.icon).toBe(table.icons.accessible)
        expect(shop.icon).toBeUndefined()
        expect(plain.icon).toBeUndefined()
        // A name of a later build: an ordinary Node with its words, sized as one.
        expect(later.icon).toBeUndefined()
        expect(later.lines).toEqual(['Later'])
        expect(later.h).toBe(plain.h)
    })

    it('is sized as the icon with its caption under it: taller than a Node of words, a tile round the icon where it has a colour, and the icon alone with no words', () => {
        expect(orders.h).toBeGreaterThan(plain.h)
        expect(gateway.h).toBe(orders.h + 12 + 27)
        // The caption wraps sooner than a Node's words do.
        expect(gateway.lines.length).toBe(2)
        expect(wordless.lines).toEqual([''])
        expect(wordless.h).toBe(orders.h - 27 - 2)
    })

    it('lays Nodes out clear of each other, each icon Node at least as large as its icon, for any mix of icons, colours and words', () => {
        const nodeArb = fc.record({
            step: fc.constantFrom(-1, 0, 1),
            words: fc.constantFrom('', 'Orders', 'A much longer caption for one small picture', '[ ] Sow the beans'),
            // `constructor` is a name a record can carry and one every object answers to: it is no icon.
            icon: fc.constantFrom(null, 'database', 'brand-postgresql', 'api', 'an-icon-of-a-later-build', 'constructor'),
            filled: fc.boolean(),
        })
        fc.assert(
            fc.property(fc.array(nodeArb, { minLength: 1, maxLength: 10 }), (nodes) => {
                let depth = -1
                const id = (at: number) => `n${String(at).padStart(4, '0')}`
                const outline = nodes.map(({ step, words }, at) => {
                    depth = depth < 0 ? 0 : Math.max(0, Math.min(depth + 1, depth + step))
                    return `${'  '.repeat(depth)}- ${words} ^${id(at)}`
                })
                const records = nodes.flatMap(({ icon, filled }, at) => [...(icon ? [`- {icon: ${id(at)}, v: 1, name: ${icon}}`] : []), ...(filled ? [`- {fill: ${id(at)}, v: 1, colour: "#7dd3fc"}`] : [])])
                const drawn = mapPicture(['---', 'mindmap: true', '---', ...outline, '', '```mindmap.map', ...records, '```'].join('\n'), new Map(), table)!
                expect(drawn.nodes).toHaveLength(nodes.length)
                for (const a of drawn.nodes) for (const b of drawn.nodes) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true)
                drawn.nodes.forEach((node, at) => {
                    const { icon, filled } = nodes[at]
                    // An icon the table has is drawn, and its Node has room for it and for its tile.
                    expect(node.icon !== undefined).toBe(icon !== null && icon !== 'an-icon-of-a-later-build' && icon !== 'constructor')
                    if (node.icon) expect(node.h).toBeGreaterThanOrEqual(48 + 8 + (filled ? 12 : 0))
                    if (node.icon) expect(node.w).toBeGreaterThanOrEqual(48 + (filled ? 12 : 0) + 8)
                })
                // The picture is one SVG document whatever the mix, with nothing in it but shapes and words.
                expect(pictureSvg(drawn, 'Mind map')).not.toMatch(/<script|undefined|NaN/)
            }),
            { seed: 20261212, numRuns: Number(process.env.EDITOR_FUZZ_RUNS ?? 200) },
        )
    })

    it('with no table given, draws every Node as a Node of words', () => {
        const plainly = mapPicture(ICONS)!
        expect(plainly.nodes.every((node) => node.icon === undefined)).toBe(true)
        expect(plainly.nodes[1].h).toBe(plainly.nodes[5].h)
    })

    it('as SVG, draws the icon’s paths and no box, a filled mark filled and a line icon as a line, with the caption centred under it', () => {
        const svg = pictureSvg(picture, 'Mind map of Shop')
        // The brand's mark, filled in the page's ink, at 40 of the 48 units: no line.
        expect(svg).toContain(`<g transform="translate(${orders.x + orders.w / 2 - 20} ${orders.y + 4 + 4}) scale(${40 / 24})" fill="currentColor" stroke="none"><path d="${table.icons['brand-postgresql'].paths[0]}"/></g>`)
        // A line icon on its tile, in the ink that reads on the colour.
        expect(svg).toContain(`<rect x="${gateway.x + gateway.w / 2 - 30}" y="${gateway.y + 4}" width="60" height="60" rx="12" fill="#7dd3fc"/>`)
        expect(svg).toContain(`<g transform="translate(${gateway.x + gateway.w / 2 - 24} ${gateway.y + 4 + 6}) scale(2)" fill="none" stroke="${inkFor('#7dd3fc')}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">`)
        // A path that is a dot is filled as well as drawn.
        expect(svg).toMatch(/<path d="[^"]+" fill="currentColor"\/>/)
        expect(svg).toContain(`text-anchor="middle"`)
        // An icon Node has no box of its own: one rect for each Node of words, and one for the tile.
        expect(svg.match(/<rect /g)).toHaveLength(4)
        expect(svg).not.toMatch(/<script|onload|href=/)
    })
})

describe('the icons a picture is drawn with', () => {
    const page = (record: string) => ['- Orders ^d1111', '', '```mindmap.map', '- {map: 1}', record, '```', ''].join('\n')

    it('are asked for by a page whose block has an icon record, however the record is spaced', () => {
        expect(holdsIcons(page('- {icon: d1111, v: 1, name: database}'))).toBe(true)
        expect(holdsIcons(page('- { icon: d1111, v: 1, name: database }'))).toBe(true)
        expect(holdsIcons(page('- {fill: d1111, v: 1, colour: "#7dd3fc"}'))).toBe(false)
        // The words of a record in a Node's own text are that Node's words.
        expect(holdsIcons('- Write {icon: d1111, v: 1, name: database} here\n')).toBe(false)
    })

    it('are the table for such a page and nothing for any other', async () => {
        expect(await pictureIcons([page('- {fill: d1111, v: 1, colour: "#7dd3fc"}')])).toBeUndefined()
        expect((await pictureIcons([page('- { icon: d1111, v: 1, name: database }')]))?.icons.database).toBeDefined()
    })

    it('are nothing when the table cannot be loaded: the picture is drawn with words, and the failure is told', async () => {
        const told: unknown[] = []
        const icons = await pictureIcons([page('- {icon: d1111, v: 1, name: database}')], () => Promise.reject(new Error('offline')), (error) => told.push(error))
        expect(icons).toBeUndefined()
        expect(told).toHaveLength(1)
    })

    it('a record named as something every object answers to draws no icon', async () => {
        const table = await loadNodeIcons()
        for (const name of ['constructor', 'valueof', 'tostring']) {
            const picture = mapPicture(page(`- {icon: d1111, v: 1, name: ${name}}`), new Map(), table)!
            expect(picture.nodes[0].icon, name).toBeUndefined()
            expect(() => pictureSvg(picture, 'Orders')).not.toThrow()
        }
    })
})
