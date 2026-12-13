import { describe, expect, it } from 'vitest'

import { declaredCondition, declaredText } from './conditions'

const facts = { kind: 'wikilink', task: true, concept: 'Garden', 'garden.beds': 3, 'garden.hidden': false, empty: '', zero: 0 }

describe('a declared condition', () => {
    it.each([
        ['task', true],
        ['!task', false],
        ['missing', false],
        ['!missing', true],
        ['empty', false],
        ['zero', false],
        ['garden.beds', true],
        ["kind == 'wikilink'", true],
        ['kind == "tab"', false],
        ["kind != 'tab'", true],
        ['garden.beds == 3', true],
        ['garden.beds == "3"', false],
        ['garden.hidden == false', true],
        ['missing == false', false],
        ["kind == 'wikilink' && !garden.hidden", true],
        ["kind == 'tab' || task", true],
        ["kind == 'tab' || task && garden.hidden", false],
        ["(kind == 'tab' || task) && garden.beds != 0", true],
        ['!(task && garden.hidden)', true],
        ['true', true],
        ['false || false', false],
        ['  task  ', true],
        ['-1 == -1', true],
    ])('%s is %s', (text, expected) => {
        expect(declaredCondition(text)(facts)).toBe(expected)
    })

    it.each([
        ['', 'A declared condition is empty.'],
        ['task &&', 'it ends where a name or a value should be'],
        ['task && && kind', '"&&" is where a name or a value should be'],
        ['(task', 'a bracket is not closed'],
        ['task kind', '"kind" is where "&&", "||" or the end should be'],
        ["kind == 'tab", 'the text that starts at character 9 is not closed'],
        ['task; alert(1)', '";" at character 5 is not part of a condition'],
        ['task ? 1 : 2', '"?" at character 6 is not part of a condition'],
        ['a = b', '"=" at character 3 is not part of a condition'],
        ['x'.repeat(501), 'at most 500 characters'],
    ])('refuses %j: %s', (text, why) => {
        expect(() => declaredCondition(text)).toThrow(why)
    })

    it('reads a fact as the Client set it, never one from an object’s prototype', () => {
        expect(declaredCondition('constructor')({})).toBe(false)
        expect(declaredCondition('toString || __proto__')({})).toBe(false)
    })
})

describe('declared words', () => {
    it('put each fact where its name stands in braces', () => {
        expect(declaredText('Show {concept} in Graph View')(facts)).toBe('Show Garden in Graph View')
        expect(declaredText('{garden.beds} beds, {missing}.')(facts)).toBe('3 beds, .')
        expect(declaredText('No facts here')(facts)).toBe('No facts here')
        expect(declaredText('A brace { that opens no name, and {}')(facts)).toBe('A brace { that opens no name, and {}')
        expect(declaredText('{constructor}')({})).toBe('')
    })
})
