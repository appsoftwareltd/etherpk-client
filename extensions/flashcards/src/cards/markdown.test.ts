import { describe, expect, it } from 'vitest'

import { codeSpans, containsWords, fencedLineFlags, inlineMarks, normaliseWords, removeMarkers } from './markdown'

const isFlashcard = (concept: string) => ['flashcard', 'fc'].includes(concept.toLowerCase())
const highlighted = (text: string) => inlineMarks(text).highlights.map((h) => text.slice(h.innerFrom, h.innerTo))

describe('fenced code', () => {
    it('is a run of backticks to a bare run of the same length at the same column', () => {
        expect(fencedLineFlags(['before', '```js', 'water(beans)', '```', 'after'])).toEqual([false, true, true, true, false])
    })

    it('is no fence when the opener has no closer', () => {
        expect(fencedLineFlags(['```js', 'water(beans)'])).toEqual([false, false])
    })

    it('closes only on a run of exactly the opener’s length', () => {
        expect(fencedLineFlags(['````', '```', 'x', '```', '````'])).toEqual([true, true, true, true, true])
        expect(fencedLineFlags(['```', '````'])).toEqual([false, false])
    })
})

describe('code spans', () => {
    it('run from a run of backticks to the next run of exactly as many', () => {
        const text = 'a `b` c ``d ` e`` f'
        expect(codeSpans(text).map((s) => text.slice(s.from, s.to))).toEqual(['`b`', '``d ` e``'])
    })

    it('leave a backtick with no partner as text, and an escaped one opens nothing', () => {
        expect(codeSpans('a `b')).toEqual([])
        expect(codeSpans('a \\`b` c').map((s) => s.from)).toEqual([])
    })
})

describe('highlights', () => {
    it('are ==text== with no space just inside the marks', () => {
        expect(highlighted('Beans need ==water== and ==sun==')).toEqual(['water', 'sun'])
        expect(highlighted('Beans need == water == daily')).toEqual([])
    })

    it('are never read inside inline code or a fence', () => {
        expect(highlighted('The test `a ==b==` and ==peas==')).toEqual(['peas'])
        expect(highlighted('Beans\n```\n==water==\n```\n==sun==')).toEqual(['sun'])
    })

    it('take punctuation inside only with space or punctuation outside', () => {
        expect(highlighted('(==[[Paris]]==)')).toEqual(['[[Paris]]'])
        expect(highlighted('a==[x]==b')).toEqual([])
    })

    it('read a run of three marks, or an escaped mark, as text', () => {
        expect(highlighted('===water===')).toEqual([])
        expect(highlighted('\\==water==')).toEqual([])
    })

    it('never cross a blank line', () => {
        expect(highlighted('==water\n\nbeans==')).toEqual([])
    })
})

describe('wikilinks', () => {
    it('are read at every level, the outermost marked top level', () => {
        const links = inlineMarks('See [[[[Garden]] Tools]] and [[Beans]]').wikilinks
        expect(links.map((l) => [l.concept, l.topLevel])).toEqual([
            ['[[Garden]] Tools', true],
            ['Garden', false],
            ['Beans', true],
        ])
    })

    it('are plain text inside inline code', () => {
        expect(inlineMarks('See `[[Garden]]` and [[Beans]]').wikilinks.map((l) => l.concept)).toEqual(['Beans'])
    })
})

describe('removing the marker', () => {
    it.each([
        ['[[Flashcard]] What do beans need?', 'What do beans need?'],
        ['What do [[Flashcard]] beans need?', 'What do beans need?'],
        ['What do beans need? [[Flashcard]]', 'What do beans need?'],
        ['What do beans need [[Flashcard]]?', 'What do beans need?'],
        ['What do beans need?  [[Flashcard]]  ', 'What do beans need?'],
        ['Beans:[[fc]] water', 'Beans: water'],
        ['[[Flashcard]] [[fc]] Beans', 'Beans'],
        ['[[Flashcard]]', ''],
        ['Beans [[FLASHCARD]] grow', 'Beans grow'],
    ])('reads %j as %j', (line, question) => {
        expect(removeMarkers(line, isFlashcard)).toBe(question)
    })

    it('keeps a marker written inside inline code, and a scoped link that holds the marker', () => {
        expect(removeMarkers('Type `[[Flashcard]]` to mark one', isFlashcard)).toBe('Type `[[Flashcard]]` to mark one')
        expect(removeMarkers('See [[[[Flashcard]] Tips]]', isFlashcard)).toBe('See [[[[Flashcard]] Tips]]')
    })

    it('works on each line of a multi-line text', () => {
        expect(removeMarkers('Beans [[Flashcard]]\n![Beans](../assets/beans.png) [[fc]]', isFlashcard)).toBe('Beans\n![Beans](../assets/beans.png)')
    })
})

describe('words', () => {
    it('take off formatting, so a reformatted Question has the same words', () => {
        expect(normaliseWords('**Water**  the ==beans== in `the` [[Garden]]')).toBe('water the beans in the garden')
        expect(normaliseWords('See [the guide](../assets/guide.pdf)')).toBe('see the guide ../assets/guide.pdf')
        // A Mind Map's written id (ADR 0238) is no part of a Question's words.
        expect(normaliseWords('What do beans need? ^k3j9a')).toBe(normaliseWords('What do beans need?'))
    })

    it('match as whole words', () => {
        expect(containsWords('water the beans', 'the beans')).toBe(true)
        expect(containsWords('water the beans', 'bean')).toBe(false)
        expect(containsWords('paris, france', 'paris')).toBe(true)
    })
})
