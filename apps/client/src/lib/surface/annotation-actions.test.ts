import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AnnotationSnapshot } from '@appsoftwareltd/etherpk-extension-api'

import {
    ANNOTATION_ACTION_KIND,
    type ClientAnnotationAction,
    annotationActionText,
    annotationActionsFor,
    annotationActionsForPage,
    listAnnotationActions,
    registerAnnotationAction,
    runAnnotationAction,
} from './annotation-actions'
import { createContributionRegistry } from './contribution-registry'

const highlight: AnnotationSnapshot = {
    kind: 'pdf',
    subject: 'annotation',
    quote: 'water the beans',
    note: null,
    file: 'Garden Guide',
    line: 'water the beans [Garden Guide p.3](../assets/garden-guide.pdf#page=3)',
    link: '[Garden Guide p.3](../assets/garden-guide.pdf#page=3)',
    page: 3,
    chapter: null,
}
/** The page in view, which a reader's toolbar button is pressed for. */
const page: AnnotationSnapshot = { ...highlight, subject: 'page', quote: '', line: highlight.link }

function action(overrides: Partial<ClientAnnotationAction> = {}): ClientAnnotationAction {
    return {
        id: 'garden.card',
        title: 'Make a Card',
        icon: 'default',
        extensionName: 'Garden',
        forPage: false,
        appliesTo: () => true,
        lines: (annotation) => [`${annotation.line} #card`],
        done: () => "Card added to today's journal.",
        ...overrides,
    }
}

afterEach(() => {
    vi.restoreAllMocks()
})

describe('the annotation actions registered', () => {
    it('lists each action in the order added, and lets one go', () => {
        const registry = createContributionRegistry()
        const undoCard = registerAnnotationAction(registry, action())
        registerAnnotationAction(registry, action({ id: 'garden.quote', title: 'Quote' }))
        expect(listAnnotationActions(registry).map((one) => one.id)).toEqual(['garden.card', 'garden.quote'])

        undoCard()
        expect(listAnnotationActions(registry).map((one) => one.id)).toEqual(['garden.quote'])
    })

    it('tells a reader drawing the buttons when an action comes or goes', () => {
        const registry = createContributionRegistry()
        const heard = vi.fn()
        registry.subscribe(ANNOTATION_ACTION_KIND, heard)
        const undo = registerAnnotationAction(registry, action())
        undo()
        expect(heard).toHaveBeenCalledTimes(2)
    })
})

describe('which annotations an action applies to', () => {
    it('draws only the actions that apply, and leaves out one that throws, saying why in the console', () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {})
        const words = action({ id: 'garden.words', appliesTo: (annotation) => annotation.quote !== '' })
        const broken = action({
            id: 'garden.broken',
            appliesTo: () => {
                throw new Error('no answer')
            },
        })
        expect(annotationActionsFor([words, broken, action()], highlight).map((one) => one.id)).toEqual(['garden.words', 'garden.card'])
        expect(annotationActionsFor([words], { ...highlight, quote: '', line: '[Garden Guide p.3](../assets/garden-guide.pdf#page=3)' })).toEqual([])
        expect(error).toHaveBeenCalledOnce()
    })
})

describe('what an action writes', () => {
    it('nests a line that starts with two spaces a level under the bullet before it', () => {
        const text = annotationActionText(action(), ['question', '  answer', '    detail', '  more'])
        expect(text).toBe('- question\n  - answer\n    - detail\n  - more\n')
    })

    it('refuses a bullet nested deeper than the one before it allows, or by an odd number of spaces', () => {
        expect(() => annotationActionText(action(), ['question', '    too deep'])).toThrow('deeper than the block before it allows')
        expect(() => annotationActionText(action(), ['  first'])).toThrow('deeper than the block before it allows')
        expect(() => annotationActionText(action(), ['question', ' odd'])).toThrow('deeper than the block before it allows')
    })

    it('writes each line it answers as a bullet of its own, in order', () => {
        const text = annotationActionText(action(), ['first', 'second'])
        expect(text).toBe('- first\n- second\n')
    })

    it('hands the action the annotation as Copy to journal would quote it', async () => {
        const lines = vi.fn(() => ['x'])
        await runAnnotationAction(action({ lines }), highlight, async () => {})
        expect(lines).toHaveBeenCalledWith(highlight)
    })

    it('writes nothing for an action that declines, by null or by no lines', () => {
        expect(annotationActionText(action(), null)).toBeNull()
        expect(annotationActionText(action(), [])).toBeNull()
    })

    it("writes the lines after a block's first as its Continuation Lines, at its content column", () => {
        expect(annotationActionText(action(), ['When do beans want water?\nat dawn or at dusk?', '  at dawn\n![Beans](../assets/beans.png)'])).toBe(
            '- When do beans want water?\n  at dawn or at dusk?\n  - at dawn\n    ![Beans](../assets/beans.png)\n',
        )
        // A code block's lines keep their own indentation inside it, a `- ` in it being code.
        expect(annotationActionText(action(), ['What does this print?', '  ```js\n- 1\n  indented\n```'])).toBe('- What does this print?\n  - ```js\n    - 1\n      indented\n    ```\n')
        // A blank line inside a block keeps the block's indentation, so the block stays one branch.
        expect(annotationActionText(action(), ['first\n\nsecond'])).toBe('- first\n  \n  second\n')
    })

    it('refuses a Continuation Line that would read as a block of its own, or a carriage return', () => {
        expect(() => annotationActionText(action(), ['first\n- second'])).toThrow(
            'Annotation action "garden.card" answered a block whose line "- second" would start a block of its own. Give each block its own line.',
        )
        expect(() => annotationActionText(action(), ['first\r'])).toThrow('a carriage return')
    })

    it('refuses an answer that is not a list of lines', () => {
        expect(() => annotationActionText(action(), 'water the beans')).toThrow('Annotation action "garden.card" answered something other than a list of lines, or null.')
        expect(() => annotationActionText(action(), [3])).toThrow('something other than a list of lines')
    })
})

describe('pressing an action', () => {
    it('writes its bullets and answers its own notice', async () => {
        const write = vi.fn(async () => {})
        const outcome = await runAnnotationAction(action(), highlight, write)
        expect(write).toHaveBeenCalledWith(`- ${highlight.line} #card\n`, null)
        expect(outcome).toEqual({ kind: 'written', notice: "Card added to today's journal." })
    })

    it('writes its bullets under the concept its answer names, and tells its notice the blocks', async () => {
        const write = vi.fn(async () => {})
        const done = vi.fn(() => 'Card added under Garden.')
        const outcome = await runAnnotationAction(action({ lines: () => ({ blocks: ['when to water?', '  at dawn'], concept: 'Garden' }), done }), highlight, write)
        expect(write).toHaveBeenCalledWith('- when to water?\n  - at dawn\n', 'Garden')
        expect(done).toHaveBeenCalledWith(highlight, ['when to water?', '  at dawn'])
        expect(outcome).toEqual({ kind: 'written', notice: 'Card added under Garden.' })
    })

    it('refuses an answer naming a concept that is not words, and writes nothing', async () => {
        const write = vi.fn(async () => {})
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const outcome = await runAnnotationAction(action({ lines: () => ({ blocks: ['x'], concept: 3 }) as never }), highlight, write)
        expect(write).not.toHaveBeenCalled()
        expect(outcome.kind).toBe('failed')
    })

    it('writes nothing and says nothing when the action declines', async () => {
        const write = vi.fn(async () => {})
        const outcome = await runAnnotationAction(action({ lines: () => null }), highlight, write)
        expect(write).not.toHaveBeenCalled()
        expect(outcome).toEqual({ kind: 'nothing' })
    })

    it('waits while the action asks the person something, then writes what it answered', async () => {
        let answer!: (lines: string[] | null) => void
        const write = vi.fn(async () => {})
        const pressed = runAnnotationAction(action({ lines: () => new Promise((resolve) => (answer = resolve)) }), highlight, write)
        await Promise.resolve()
        expect(write).not.toHaveBeenCalled()
        answer(['question', '  the answer typed'])
        expect(await pressed).toEqual({ kind: 'written', notice: "Card added to today's journal." })
        expect(write).toHaveBeenCalledWith('- question\n  - the answer typed\n', null)
    })

    it('writes nothing when the person cancels what the action asked', async () => {
        const write = vi.fn(async () => {})
        const outcome = await runAnnotationAction(action({ lines: async () => null }), highlight, write)
        expect(write).not.toHaveBeenCalled()
        expect(outcome).toEqual({ kind: 'nothing' })
    })

    it('gives the notice the lines that were written, so it can say what the entry still needs', async () => {
        const done = vi.fn((_annotation: AnnotationSnapshot, lines: readonly string[]) => (lines.length === 1 ? 'Added, with no answer yet.' : 'Added, with its answer.'))
        expect(await runAnnotationAction(action({ lines: async () => ['question'], done }), highlight, async () => {})).toEqual({ kind: 'written', notice: 'Added, with no answer yet.' })
        expect(done).toHaveBeenCalledWith(highlight, ['question'])
    })

    it('tells a failing action twice: the detail to the console, plain words to the person', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const fault = new TypeError('beds is undefined')
        const write = vi.fn(async () => {})
        const outcome = await runAnnotationAction(
            action({
                lines: () => {
                    throw fault
                },
            }),
            highlight,
            write,
        )
        expect(write).not.toHaveBeenCalled()
        expect(outcome).toEqual({ kind: 'failed', notice: "Garden could not finish “Make a Card”. Nothing was added to today's journal." })
        expect(logged).toHaveBeenCalledWith('[annotation-actions] Garden: "garden.card" failed', fault)
    })

    it('tells a journal that could not be written twice, and asks for another try', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const fault = new Error('QuotaExceededError')
        const outcome = await runAnnotationAction(action(), highlight, async () => {
            throw fault
        })
        expect(outcome).toEqual({ kind: 'failed', notice: "“Make a Card” could not write to today's journal. Try again." })
        expect(logged).toHaveBeenCalledWith(`[annotation-actions] Garden: "garden.card" could not write to today's journal`, fault)
    })

    it('says the bullets were added when the action cannot give its notice, since by then they are written', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const fault = new TypeError('beds is undefined')
        const write = vi.fn(async () => {})
        const outcome = await runAnnotationAction(
            action({
                done: () => {
                    throw fault
                },
            }),
            highlight,
            write,
        )
        expect(write).toHaveBeenCalledOnce()
        expect(outcome).toEqual({ kind: 'written', notice: "Added to today's journal." })
        expect(logged).toHaveBeenCalledWith('[annotation-actions] Garden: "garden.card" wrote its blocks and could not give its notice', fault)
    })

    it('says the bullets were added when the action answers a notice that is not words', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const outcome = await runAnnotationAction(action({ done: () => undefined as never }), highlight, async () => {})
        expect(outcome).toEqual({ kind: 'written', notice: "Added to today's journal." })
    })
})

describe("an action on a reader's toolbar, for the page in view", () => {
    it('is drawn only for an action that asks to be, and that applies to the page', () => {
        const card = action({ id: 'garden.card', forPage: true })
        const quoteOnly = action({ id: 'garden.quote', forPage: true, appliesTo: (annotation) => annotation.quote !== '' })
        const rowsOnly = action({ id: 'garden.row' })
        expect(annotationActionsForPage([card, quoteOnly, rowsOnly], page).map((one) => one.id)).toEqual(['garden.card'])
        // On an annotation's row every action that applies is drawn, whether or not it is on the toolbar too.
        expect(annotationActionsFor([card, quoteOnly, rowsOnly], highlight).map((one) => one.id)).toEqual(['garden.card', 'garden.quote', 'garden.row'])
    })

    it('leaves out an action that throws when asked, saying why in the console', () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const broken = action({
            forPage: true,
            appliesTo: () => {
                throw new Error('beds is undefined')
            },
        })
        expect(annotationActionsForPage([broken], page)).toEqual([])
        expect(logged).toHaveBeenCalled()
    })

    it('writes what the action answers for the page, as for an annotation', async () => {
        const write = vi.fn(async () => {})
        const outcome = await runAnnotationAction(action({ forPage: true, lines: (one) => [`when to water? ${one.link} #card`] }), page, write)
        expect(write).toHaveBeenCalledWith('- when to water? [Garden Guide p.3](../assets/garden-guide.pdf#page=3) #card\n', null)
        expect(outcome.kind).toBe('written')
    })
})
