import { describe, expect, it } from 'vitest'

import { inlineMarks } from './markdown'
import { CLOZE_BLANK, scanFlashcards, type FlashcardSource } from './scan'
import { sourcesOf, testAliasKey } from './testing'

const options = { aliasKey: testAliasKey, isProtected: () => false }

/** The Flashcards of one page written as markdown. */
function scan(markdown: string, document = 'Garden') {
    return scanFlashcards(sourcesOf(document, markdown), options)
}

describe('a Flashcard', () => {
    it('is a bullet marked on its first line: the Question is the line, the Answer the Blocks under it', () => {
        const [flashcard, ...rest] = scan(['- What do beans need? [[Flashcard]]', '  - Water', '  - Sun', '    - in the morning'].join('\n'))
        expect(rest).toEqual([])
        expect(flashcard).toMatchObject({
            kind: 'answer',
            line: 0,
            bullet: true,
            cloze: null,
            question: 'What do beans need?',
            revealed: 'What do beans need?',
            answer: [
                { text: 'Water', depth: 1 },
                { text: 'Sun', depth: 1 },
                { text: 'in the morning', depth: 2 },
            ],
        })
    })

    it('keeps its Continuation Lines in the Question, so a picture under the question line stays there', () => {
        const [flashcard] = scan(['- Which bird is this? [[Flashcard]]', '  ![Bird](../assets/robin.png)', '  - Robin'].join('\n'))
        expect(flashcard.question).toBe('Which bird is this?\n![Bird](../assets/robin.png)')
        expect(flashcard.answer).toEqual([{ text: 'Robin', depth: 1 }])
    })

    it('can have only a picture for its Question when the marker stands alone on the first line', () => {
        const [flashcard] = scan(['- [[Flashcard]]', '  ![Bird](../assets/robin.png)', '  - Robin'].join('\n'))
        expect(flashcard.question).toBe('![Bird](../assets/robin.png)')
    })

    it('keeps fenced code in its Answer as written', () => {
        const [flashcard] = scan(['- How do you water the beans in code? [[Flashcard]]', '  - Like this:', '    ```js', '    water(beans)', '    ```'].join('\n'))
        expect(flashcard.answer).toEqual([{ text: 'Like this:\n```js\nwater(beans)\n```', depth: 1 }])
    })

    it('inside another’s Answer is a Flashcard of its own, and shows in the other’s Answer without its marker', () => {
        const flashcards = scan(['- Garden tools [[Flashcard]]', '  - What cuts grass? [[Flashcard]]', '    - A mower'].join('\n'))
        expect(flashcards.map((f) => [f.line, f.question])).toEqual([
            [0, 'Garden tools'],
            [1, 'What cuts grass?'],
        ])
        expect(flashcards[0].answer).toEqual([
            { text: 'What cuts grass?', depth: 1 },
            { text: 'A mower', depth: 2 },
        ])
        expect(flashcards[1].answer).toEqual([{ text: 'A mower', depth: 1 }])
    })

    it('is not made of the children of a marked bullet', () => {
        expect(scan(['- Beans [[Flashcard]]', '  - ==Water== them', '  - Pick them'].join('\n'))).toHaveLength(1)
    })

    it('can be marked with an alias of the Flashcard page, anywhere on the line', () => {
        expect(scan(['- What do [[fc]] beans need?', '  - Water'].join('\n'))[0].question).toBe('What do beans need?')
        expect(scan(['- Are the beans ripe [[Flashcard]]?', '  - Yes'].join('\n'))[0].question).toBe('Are the beans ripe?')
    })

    it('can be a paragraph', () => {
        const [flashcard] = scan('Beans need ==water== to grow [[Flashcard]]')
        expect(flashcard).toMatchObject({ kind: 'cloze', question: `Beans need ${CLOZE_BLANK} to grow` })
    })
})

describe('not a Flashcard', () => {
    it('is a task or a heading with the marker', () => {
        expect(scan(['- [ ] Water the beans [[Flashcard]]', '  - daily'].join('\n'))).toEqual([])
        expect(scan(['# Beans [[Flashcard]]', '- How tall do they grow?', '  - Two metres'].join('\n'))).toEqual([])
    })

    it('is a heading written inside a bullet, or a setext heading', () => {
        expect(scan(['- ## Beans [[Flashcard]]', '  - How tall do they grow?'].join('\n'))).toEqual([])
        // The Client gives a setext heading's text lines as one paragraph Block (the test reader reads one-line paragraphs only).
        const paragraph = (text: string): FlashcardSource => ({ document: 'Garden', documentKind: 'page', line: 0, breadcrumb: [], shape: 'paragraph', blocks: [{ text, depth: 0 }] })
        expect(scanFlashcards([paragraph('Beans ==tall== [[Flashcard]]\n======')], options)).toEqual([])
        expect(scanFlashcards([paragraph('Beans ==tall== [[Flashcard]]\n---')], options)).toEqual([])
        expect(scanFlashcards([paragraph('Beans ==tall== [[Flashcard]]\nand sun')], options)).toHaveLength(1)
        // A paragraph's Flashcard is no bullet: the Flashcard Editor opens its document instead.
        expect(scanFlashcards([paragraph('Beans ==tall== [[Flashcard]]\nand sun')], options)[0].bullet).toBe(false)
        // A hash that is not a heading's is only a word.
        expect(scan('- #2 pencils are ==soft== [[Flashcard]]')).toHaveLength(1)
    })

    it('is a page title with the marker', () => {
        const title: FlashcardSource = { document: '[[Flashcard]] Tips', documentKind: 'page', line: 0, breadcrumb: [], shape: 'title', blocks: [{ text: '[[Flashcard]] Tips', depth: 0 }] }
        expect(scanFlashcards([title], options)).toEqual([])
    })

    it('is a Block whose marker is only on a Continuation Line', () => {
        expect(scan(['- Beans need water', '  see [[Flashcard]]', '  - daily'].join('\n'))).toEqual([])
    })

    it('is a Block whose marker is inside inline code, or holds the marker only as a scope', () => {
        const source = (text: string): FlashcardSource => ({ document: 'Garden', documentKind: 'page', line: 0, breadcrumb: [], shape: 'bullet', blocks: [{ text, depth: 0 }, { text: 'Water', depth: 1 }] })
        expect(scanFlashcards([source('Type `[[Flashcard]]` to mark one')], options)).toEqual([])
        expect(scanFlashcards([source('See [[[[Flashcard]] Tips]]')], options)).toEqual([])
    })

    it('is anything in a Protected Document', () => {
        const sources = sourcesOf('Diary', ['- What do beans need? [[Flashcard]]', '  - Water'].join('\n'))
        expect(scanFlashcards(sources, { aliasKey: testAliasKey, isProtected: (name) => name === 'Diary' })).toEqual([])
    })
})

describe('a Cloze', () => {
    it('is each Highlight of a Flashcard with no Answer, shown as a blank', () => {
        const [cloze, ...rest] = scan('- Beans need ==water== to grow [[Flashcard]]')
        expect(rest).toEqual([])
        expect(cloze).toMatchObject({ kind: 'cloze', cloze: 0, question: 'Beans need ==[…]== to grow', revealed: 'Beans need ==water== to grow', hidden: 'water', answer: [] })
    })

    it('is numbered in order, each showing the other Highlights as plain words, so only its blank stands out', () => {
        const clozes = scan('- ==Beans== need ==water== and ==sun== [[Flashcard]]')
        expect(clozes.map((c) => [c.cloze, c.question, c.revealed, c.hidden])).toEqual([
            [0, '==[…]== need water and sun', '==Beans== need water and sun', 'Beans'],
            [1, 'Beans need ==[…]== and sun', 'Beans need ==water== and sun', 'water'],
            [2, 'Beans need water and ==[…]==', 'Beans need water and ==sun==', 'sun'],
        ])
        expect(new Set(clozes.map((c) => c.key)).size).toBe(3)
    })

    it('has a blank of one length whatever it hides', () => {
        const [short, long] = scan('- ==Peas== and ==runner beans== grow [[Flashcard]]')
        expect(short.question).toBe(`${CLOZE_BLANK} and runner beans grow`)
        expect(long.question).toBe(`Peas and ${CLOZE_BLANK} grow`)
    })

    it('keeps the markdown inside another Highlight when it shows it as plain words', () => {
        const [first] = scan('- ==Basil== sprouts at ==**20 °C** in [[Spring]]== [[Flashcard]]')
        expect(first.question).toBe(`${CLOZE_BLANK} sprouts at **20 °C** in [[Spring]]`)
    })

    it('has a blank that reads as a highlight wherever its Highlight had space or punctuation outside its marks', () => {
        for (const markdown of ['- Beans need ==water== [[Flashcard]]', '- ==Water==, beans need it [[Flashcard]]', '- Beans need (==water==) [[Flashcard]]']) {
            const { question } = scan(markdown)[0]
            expect(inlineMarks(question).highlights.map((h) => question.slice(h.innerFrom, h.innerTo))).toEqual(['[…]'])
        }
        // The known limit: a Highlight inside a word still hides its text, but its blank reads as text.
        const { question } = scan('- Beans are un==believ==able [[Flashcard]]')[0]
        expect(question).toBe(`Beans are un${CLOZE_BLANK}able`)
        expect(inlineMarks(question).highlights).toEqual([])
    })

    it('is not made of a highlight inside inline code or a fence', () => {
        const clozes = scan('- The test `a ==b==` compares, and ==peas== grow [[Flashcard]]')
        expect(clozes.map((c) => c.hidden)).toEqual(['peas'])
        expect(scan(['- Beans in code [[Flashcard]]', '  ```', '  ==water==', '  ```'].join('\n'))[0].kind).toBe('unfinished')
    })

    it('can hide a Highlight on a Continuation Line', () => {
        const [cloze] = scan(['- Beans need [[Flashcard]]', '  plenty of ==water=='].join('\n'))
        expect(cloze.question).toBe(`Beans need\nplenty of ${CLOZE_BLANK}`)
    })

    it('hides every Highlight of the same words, so one never gives another away', () => {
        const clozes = scan('- ==Paris== is the capital of France, and ==paris== has parks [[Flashcard]]')
        expect(clozes.map((c) => c.question)).toEqual([`${CLOZE_BLANK} is the capital of France, and ${CLOZE_BLANK} has parks`])
    })

    it('is made on a Flashcard with an Answer too, whose Blocks come with the hidden words as extra information', () => {
        const clozes = scan(['- Beans need ==water== and ==sun== [[Flashcard]]', '  - daily, at the roots', '    - more in summer'].join('\n'))
        expect(clozes.map((c) => [c.kind, c.cloze, c.question, c.revealed])).toEqual([
            ['cloze', 0, `Beans need ${CLOZE_BLANK} and sun`, 'Beans need ==water== and sun'],
            ['cloze', 1, `Beans need water and ${CLOZE_BLANK}`, 'Beans need water and ==sun=='],
        ])
        for (const cloze of clozes) {
            expect(cloze.answer).toEqual([
                { text: 'daily, at the roots', depth: 1 },
                { text: 'more in summer', depth: 2 },
            ])
        }
    })

    it('keeps a parent in its context that only the extra information holds, since that gives no blank away', () => {
        const [cloze] = scan(['- Watering', '  - Beans need ==water== [[Flashcard]]', '    - Watering at dawn'].join('\n'))
        expect(cloze.context).toEqual(['Watering'])
    })
})

describe('a Flashcard with an Answer and no Highlight', () => {
    it('is still a question and its answer', () => {
        const [flashcard, ...rest] = scan(['- What do beans need? [[Flashcard]]', '  - ==Water== daily'].join('\n'))
        expect(rest).toEqual([])
        expect(flashcard).toMatchObject({ kind: 'answer', cloze: null, question: 'What do beans need?', answer: [{ text: '==Water== daily', depth: 1 }] })
    })
})

describe('an Unfinished Flashcard', () => {
    it('is a marked bullet with no Answer and no Highlight', () => {
        const [flashcard] = scan('- Beans need water [[Flashcard]]')
        expect(flashcard).toMatchObject({ kind: 'unfinished', cloze: null, question: 'Beans need water', answer: [] })
    })

    it('includes one whose only Highlight has spaces inside its marks', () => {
        expect(scan('- Beans need == water == [[Flashcard]]')[0].kind).toBe('unfinished')
    })

    it('is never one with a Highlight, answer or not', () => {
        expect(scan('- Beans need ==water== [[Flashcard]]').map((f) => f.kind)).toEqual(['cloze'])
        expect(scan(['- Beans need ==water== [[Flashcard]]', '  - '].join('\n')).map((f) => f.kind)).toEqual(['cloze'])
        expect(scan(['- Beans need ==water== [[Flashcard]]', '  - at dawn'].join('\n')).map((f) => f.kind)).toEqual(['cloze'])
    })
})

describe('the Block Concept', () => {
    it('is the concepts on its own line and every line above, the document and its Scopes, never the marker', () => {
        const markdown = ['# Plans for [[Garden]]', '- [[Beans]] notes [[Flashcard]]', '  - How tall do [[Peas]] grow? [[Flashcard]] [[veg]]', '    - Two metres'].join('\n')
        const flashcard = scanFlashcards(sourcesOf('[[Acme]] Website', markdown), options).find((f) => f.line === 2)!
        expect(new Set(flashcard.concepts)).toEqual(new Set(['peas', 'vegetables', 'beans', 'garden', '[[acme]] website', 'acme']))
    })

    it('counts a link on a Continuation Line of the Question', () => {
        const [flashcard] = scan(['- Which bird is this? [[Flashcard]]', '  A visitor to [[Kitchen]] windows', '  - Robin'].join('\n'))
        expect(flashcard.concepts).toContain('kitchen')
    })
})

describe('the context', () => {
    it('is the breadcrumb, without the marker', () => {
        const [, flashcard] = scan(['- France [[Flashcard]]', '  - What is its capital? [[Flashcard]]', '    - Paris'].join('\n'))
        expect(flashcard.context).toEqual(['France'])
    })

    it('leaves out a parent whose words appear in the Answer', () => {
        const [flashcard] = scan(['- Paris', '  - Which city is the capital of France? [[Flashcard]]', '    - Paris, on the Seine'].join('\n'))
        expect(flashcard.context).toEqual([])
    })

    it('leaves out a parent that holds the whole Answer', () => {
        const [flashcard] = scan(['- Paris and its parks', '  - Which city is the capital of France? [[Flashcard]]', '    - Paris'].join('\n'))
        expect(flashcard.context).toEqual([])
    })

    it('leaves out a parent that would give a Cloze away, and keeps the rest', () => {
        const [cloze] = scan(['- Europe', '  - Paris', '    - ==Paris== is in France [[Flashcard]]'].join('\n'))
        expect(cloze.context).toEqual(['Europe'])
    })
})

describe('the words', () => {
    it('are the Question’s, formatting and marker off, and the parent’s', () => {
        const [, flashcard] = scan(['- Garden [[Flashcard]]', '  - **Water** the ==beans== [[Flashcard]]'].join('\n'))
        expect(flashcard.words).toBe('water the beans')
        expect(flashcard.parentWords).toBe('garden')
    })
})

describe('the scan', () => {
    it('gives one Flashcard for a Block reported twice (two markers, two backlinks)', () => {
        const sources = sourcesOf('Garden', ['- Beans [[Flashcard]] [[fc]]', '  - grow'].join('\n'))
        expect(scanFlashcards([...sources, ...sources], options)).toHaveLength(1)
    })

    it('keeps a journal entry’s kind', () => {
        const flashcards = scanFlashcards(sourcesOf('2026-12-04', '- Beans need ==water== [[Flashcard]]', 'journal'), options)
        expect(flashcards[0]).toMatchObject({ document: '2026-12-04', documentKind: 'journal' })
    })
})
