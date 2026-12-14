import { describe, expect, it } from 'vitest'

import { strandedIdChanges } from './stranded-ids'

const block = (...records: string[]) => ['', '```mindmap.map', '- {map: 1, layout: right}', ...records, '```', '']

/** `lines` with `changes` applied, which are in offsets of the text as it was. */
function after(lines: string[]): string[] {
    let text = lines.join('\n')
    for (const change of [...strandedIdChanges(lines)].sort((a, b) => b.from - a.from)) text = text.slice(0, change.from) + change.insert + text.slice(change.to)
    return text.split('\n')
}

describe('a written id a merge left off the end of its line', () => {
    it('is moved to the end of the line, with the words typed after it before it', () => {
        const page = ['- Garden', '  - Peas ^a07eb and carrots', ...block('- {place: a07eb, v: 1, px: 10, py: 20}')]
        expect(after(page)[1]).toBe('  - Peas and carrots ^a07eb')
        expect(strandedIdChanges(after(page))).toEqual([])
    })

    it('is moved from wherever the words closed round it, and joins an id the line already ends with', () => {
        expect(after(['- Peas an ^a07ebd carrots', ...block('- {fill: a07eb, v: 1, colour: "#7dd3fc"}')])[0]).toBe('- Peas and carrots ^a07eb')
        expect(after(['- Peas ^a07eb, sown in May ^w9x3f', ...block('- {link: l1abc, v: 1, from: a07eb, to: w9x3f}')])[0]).toBe('- Peas, sown in May ^w9x3f ^a07eb')
        expect(after(['- [ ] Peas ^a07eb today', ...block('- {icon: a07eb, v: 1, name: leaf}')])[0]).toBe('- [ ] Peas today ^a07eb')
    })

    it('is left alone when no record names it: a person may have written it', () => {
        const page = ['- Peas ^a07eb and carrots', '- Beans ^k3j9a', ...block('- {place: k3j9a, v: 1, px: 1, py: 2}')]
        expect(strandedIdChanges(page)).toEqual([])
    })

    it('is left alone when a bullet carries the id at its end, when two bullets hold it, and in a body line or in code', () => {
        const place = '- {place: a07eb, v: 1, px: 1, py: 2}'
        expect(strandedIdChanges(['- Peas ^a07eb', '- Note ^a07eb is the peas', ...block(place)])).toEqual([])
        expect(strandedIdChanges(['- Peas ^a07eb and carrots', '- Beans ^a07eb and leeks', ...block(place)])).toEqual([])
        expect(strandedIdChanges(['- Peas', '  see ^a07eb for the rest', ...block(place)])).toEqual([])
        expect(strandedIdChanges(['- Peas', '  ```', '  - x ^a07eb y', '  ```', ...block(place)])).toEqual([])
    })

    it('is nothing to do on a page with no block', () => {
        expect(strandedIdChanges(['- Peas ^a07eb and carrots'])).toEqual([])
    })
})

describe('a written id two devices each moved to the end of its line', () => {
    it('is written once, and the last id of the run stays last', () => {
        const page = ['- Peas and carrots ^a07eb ^a07eb', '- Beans ^k3j9a ^w9x3f ^k3j9a', ...block('- {place: a07eb, v: 1, px: 1, py: 2}', '- {fill: k3j9a, v: 1, colour: "#7dd3fc"}')]
        expect(after(page).slice(0, 2)).toEqual(['- Peas and carrots ^a07eb', '- Beans ^w9x3f ^k3j9a'])
        expect(strandedIdChanges(after(page))).toEqual([])
    })

    it('is left as written when no record names it: it may be a person’s own text', () => {
        const page = ['- Peas and carrots ^a07eb ^a07eb', '- Beans ^k3j9a ^w9x3f ^k3j9a', ...block('- {place: a07eb, v: 1, px: 1, py: 2}')]
        expect(after(page).slice(0, 2)).toEqual(['- Peas and carrots ^a07eb', '- Beans ^k3j9a ^w9x3f ^k3j9a'])
        expect(strandedIdChanges(after(page))).toEqual([])
    })
})
