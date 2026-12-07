import { describe, expect, it } from 'vitest'

import { backlinksForModel } from './tools'

describe('the backlinks tool', () => {
    it('sends each reference once: its text, without the same subtree again as blocks', () => {
        const sent = backlinksForModel([
            {
                name: 'Garden',
                kind: 'page',
                references: [{ line: 2, breadcrumb: [], text: '- water [[Kitchen]] herbs\n  - basil', shape: 'bullet', blocks: [{ text: 'water [[Kitchen]] herbs', depth: 0, task: false }, { text: 'basil', depth: 1, task: false }] }],
            },
        ])
        expect(sent).toEqual([{ name: 'Garden', kind: 'page', references: [{ line: 2, breadcrumb: [], text: '- water [[Kitchen]] herbs\n  - basil', shape: 'bullet' }] }])
    })
})
