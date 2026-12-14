import { describe, expect, it } from 'vitest'

import { mapBlockSummary } from './map-block-card'

describe('what a document says its Mind Map Block holds', () => {
    it('counts the positions, the Connectors and the Pen Lines, and leaves the rest out', () => {
        const body = [
            '- {map: 1, layout: right}',
            '- {place: p0q2z, v: 3, px: 620, py: 240}',
            '- {place: p1q2z, v: 1, px: 1, py: 2}',
            '- {link: e4h8s, v: 1, from: b2n6d, to: w9x3f}',
            '- {ink: s5v0g, v: 1, tool: pen, colour: red, width: 2.4, d: "0 0 30 40"}',
            '- {move: s5v0g, v: 2, dx: 14, dy: -6, scale: 1.2, turn: 15}',
            'not a record',
        ]
        expect(mapBlockSummary(body)).toBe('Mind map data: 2 positions, 1 connector and 1 pen line.')
        expect(mapBlockSummary(body.slice(0, 2))).toBe('Mind map data: 1 position.')
        expect(mapBlockSummary(['- {link: e4h8s, v: 1, from: b2n6d, to: w9x3f}', '- {ink: s5v0g, v: 1, tool: pen, colour: red, width: 2, d: "0 0 1 1"}'])).toBe('Mind map data: 1 connector and 1 pen line.')
    })

    it('counts the Nodes given a colour and the Nodes given an icon', () => {
        const body = ['- {fill: k3j9a, v: 1, colour: "#7dd3fc"}', '- {icon: k3j9a, v: 1, name: database}', '- {icon: w9x3f, v: 1, name: an-icon-of-a-later-build}', '- {link: e4h8s, v: 1, from: k3j9a, to: w9x3f}']
        expect(mapBlockSummary(body)).toBe('Mind map data: 1 connector, 1 colour and 2 icons.')
    })

    it('says only what it is when the map keeps nothing beyond its outline', () => {
        expect(mapBlockSummary(['- {map: 1, layout: right}'])).toBe('Mind map data.')
        expect(mapBlockSummary([])).toBe('Mind map data.')
    })
})
